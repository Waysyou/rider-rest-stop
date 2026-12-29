import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { addAbortListener } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import type { Journey, Place, Point, Route, Station } from '../shared/model.ts';
import { stations } from './stations.ts';

const coordinate = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const regeocodeSchema = z.object({ results: z.array(z.object({ address: z.object({
  city: z.string().trim().optional(), province: z.string().trim().optional(),
}) })) });
const poiSchema = z.object({
  id: z.string(), name: z.string(), location: z.string(),
  address: z.unknown().optional(), typecode: z.unknown().optional(),
});
type PoiFilter = (poi: z.infer<typeof poiSchema>) => boolean;
const nonnegative = z.union([z.string().regex(/^\d+(\.\d+)?$/), z.number().min(0)]).transform(Number);
const routeSchema = z.object({
  status: z.union([z.literal('1'), z.literal(1)]),
  route: z.object({ paths: z.array(z.object({
    distance: nonnegative,
    cost: z.object({ duration: nonnegative }).optional(),
    duration: nonnegative.optional(),
    steps: z.array(z.object({ polyline: z.string().optional() })).optional(),
  })) }),
});
const electricResponseSchema = z.object({
  infocode: z.union([z.string(), z.number()]).transform(String).optional(),
}).passthrough();
const electricQuotaCodes = new Set(['10003', '10044', '10019', '10020', '10029']);
const electricQuotaCooldown = 15 * 60_000;
const isElectricQuotaError = ({ infocode, info }: z.infer<typeof electricResponseSchema>) =>
  infocode !== '10021' && (electricQuotaCodes.has(infocode ?? '') || (typeof info === 'string' && /LIMIT/i.test(info)));

export function createTtlCache<T>(limit: number) {
  const entries = new Map<string, { value: T; expiresAt: number }>();
  return async (key: string, load: () => Promise<T>): Promise<T> => {
    const cached = entries.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    const value = await load();
    entries.delete(key);
    entries.set(key, { value, expiresAt: Date.now() + 20 * 60_000 });
    if (entries.size > limit) entries.delete(entries.keys().next().value!);
    return value;
  };
}

function pointFrom(value: string): Point | undefined {
  const parts = value.split(',');
  if (parts.some((part) => !part.trim())) return undefined;
  const result = coordinate.safeParse(parts.map(Number));
  return result.success ? result.data : undefined;
}

function decodePoiResults(value: unknown, filter?: PoiFilter): Place[] | undefined {
  if (!value || typeof value !== 'object') return undefined;
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const result = poiSchema.safeParse(item);
      if (!result.success || (filter && !filter(result.data))) return [];
      const poi = result.data;
      const position = pointFrom(poi.location);
      if (!position) return [];
      return [{ id: poi.id, name: poi.name, address: typeof poi.address === 'string' ? poi.address : '', position }];
    });
  }
  if ('status' in value && !['1', 1].includes(value.status as string | number)) {
    throw new Error('高德地点搜索未成功。请检查 Key 权限和配额。');
  }
  if ('pois' in value) return decodePoiResults(value.pois, filter);
  if ('result' in value) return decodePoiResults(value.result, filter);
  if ('data' in value) return decodePoiResults(value.data, filter);
  return undefined;
}

export function readSearchResult(result: Awaited<ReturnType<Client['callTool']>>, filter?: PoiFilter): Place[] {
  if (result.isError) throw new Error('高德地点搜索暂时不可用。');
  const structured = 'structuredContent' in result && decodePoiResults(result.structuredContent, filter);
  if (structured) return structured;
  if ('content' in result && Array.isArray(result.content)) {
    for (const item of result.content) {
      if (item.type !== 'text' || typeof item.text !== 'string') continue;
      let parsed: unknown;
      try { parsed = JSON.parse(item.text); } catch { continue; }
      const places = decodePoiResults(parsed, filter);
      if (places) return places;
    }
  }
  throw new Error('高德地点搜索返回了无法读取的结果。');
}

export function readRoute(body: unknown): Route {
  const result = routeSchema.safeParse(body);
  const route = result.success ? result.data.route.paths[0] : undefined;
  const seconds = route?.cost?.duration ?? route?.duration;
  if (!route || seconds === undefined) throw new Error('高德未返回可用的骑行路线。');
  const path = (route.steps ?? []).flatMap(({ polyline }) =>
    (polyline ?? '').split(';').flatMap((pair) => {
      const point = pointFrom(pair);
      return point ? [point] : [];
    }),
  );
  return { seconds, meters: route.distance, path };
}

type Find = (keyword: string, signal?: AbortSignal) => Promise<Place[]>;
type Calculate = (from: Point, to: Point, signal?: AbortSignal) => Promise<Route>;
export type AroundSearch = (center: Point, radius: number, keywords: string, signal?: AbortSignal) => Promise<Place[]>;
type Category = 'union' | 'swap' | 'store';
const poiCategories: Record<Category, {
  keywords: string; facilities: Station['facilities']; notes: string; filter: PoiFilter;
}> = {
  union: {
    keywords: '工会驿站|爱心驿站|户外劳动者驿站|骑手驿站', facilities: ['water', 'rest', 'phone'],
    notes: '按驿站类别推测设施，开放时间及服务需现场确认。',
    filter: ({ name }) => /(?:工会|爱心|户外劳动者|骑手).*驿站/.test(name),
  },
  swap: {
    keywords: '换电柜|美团换电|哈啰换电|小哈换电|铁塔换电', facilities: ['swap'],
    notes: '请确认换电品牌、电池规格和可用时段。',
    filter: ({ name }) => /换电/.test(name),
  },
  store: {
    keywords: '便利店', facilities: ['water', 'rest'],
    notes: '便利店可能需要消费，座位和营业时间需现场确认。',
    filter: ({ name, typecode }) => /便利|罗森|7[- ]?(?:11|eleven)|美宜佳|悦来|全家便利/i.test(name)
      || (typeof typecode === 'string' && typecode.split('|').includes('060200')),
  },
};
const categories = Object.keys(poiCategories) as Category[];
const corridorRadius = 2500;
const candidateLimit = 4;
// The Zhengzhou High-tech Zone records have lookup keywords instead of surveyed coordinates.
const officialAreaCenter: Point = [113.56, 34.82];
const officialAreaRadius = 15_000;
const daily = [0, 1, 2, 3, 4, 5, 6];
export const coordinateText = (point: Point, digits = 6) => point.map((n) => n.toFixed(digits)).join(',');
const metersPerDegree = 111_195;
const longitudeScale = (latitude: number) => metersPerDegree * Math.cos(latitude * Math.PI / 180);
const distanceBetween = (a: Point, b: Point) => Math.hypot(
  (a[0] - b[0]) * longitudeScale((a[1] + b[1]) / 2), (a[1] - b[1]) * metersPerDegree,
);
const nearOfficialArea = (position: Point) => distanceBetween(position, officialAreaCenter) <= officialAreaRadius;

async function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let subscription: ReturnType<typeof addAbortListener> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      subscription = addAbortListener(signal, () => reject(signal.reason));
    })]);
  } finally {
    subscription?.[Symbol.dispose]();
  }
}

export function createAmap(qianyuKey?: string, webKey?: string) {
  const client = new Client({ name: 'rider-rest-stop', version: '1.0.0' });
  const endpoint = new URL('https://aicloud.amap.com/rest/api/qianyu/mcp');
  let connection: Promise<void> | undefined;
  let electricQuotaUntil = 0;
  let nextElectricRequest = 0;
  let electricQueue = Promise.resolve();
  const cachedPlaces = createTtlCache<Place[]>(200);
  const cachedRoute = createTtlCache<Route>(200);
  const pendingCities = new Map<string, Promise<string | undefined>>();
  const pendingTextSearches = new Map<string, Promise<Place[]>>();

  function connect() {
    if (!qianyuKey) return Promise.reject(new Error('高德千舆 MCP 尚未配置。'));
    connection ??= client.connect(new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: { key: qianyuKey } },
    }), { timeout: 12000 })
      .catch(async () => {
        await client.close().catch(() => {});
        connection = undefined;
        throw new Error('高德 MCP 连接失败。请确认接口权限或稍后重试。');
      });
    return connection;
  }

  async function call(name: string, args: Record<string, unknown>, signal: AbortSignal) {
    signal.throwIfAborted();
    await untilAborted(connect(), signal);
    try {
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 10000, signal });
      if (result.isError) throw new Error('Tool error');
      return result;
    } catch {
      throw new Error('高德千舆 MCP 请求失败。请检查 Key 权限和配额。');
    }
  }

  async function webPlaces(path: string, params: Record<string, string>, signal: AbortSignal, filter?: PoiFilter) {
    const url = new URL(path, 'https://restapi.amap.com');
    url.search = new URLSearchParams({ key: webKey ?? '', ...params }).toString();
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error('高德地点搜索暂时不可用。');
    const places = decodePoiResults(await response.json(), filter);
    if (!places) throw new Error('高德地点搜索返回了无法读取的结果。');
    return places;
  }

  function textSearch(keywords: string, city: string | undefined, offset: number, signal: AbortSignal, filter?: PoiFilter) {
    if (qianyuKey) {
      return call('text_search', { keywords, offset, ...(city && { city, cityLimit: true }) }, signal)
        .then((result) => readSearchResult(result, filter));
    }
    return webPlaces('/v3/place/text', {
      keywords, offset: String(offset), ...(city && { city, citylimit: 'true' }),
    }, signal, filter);
  }

  const search: Find = async (keyword, signal = AbortSignal.timeout(12_000)) => {
    signal.throwIfAborted();
    return cachedPlaces(`text:${keyword}`, async () => (await textSearch(keyword, undefined, 8, signal)).slice(0, 8));
  };

  async function cityAt([longitude, latitude]: Point) {
    const result = await call('regeocode', { longitude, latitude }, AbortSignal.timeout(3500));
    const block = Array.isArray(result.content) && result.content.find((item) => item.type === 'text');
    const body = result.structuredContent ?? (block ? JSON.parse(block.text) : undefined);
    const decoded = regeocodeSchema.safeParse(body);
    const address = decoded.success ? decoded.data.results[0]?.address : undefined;
    return address?.city || address?.province;
  }

  async function findAround(center: Point, radius: number, keywords: string, signal: AbortSignal) {
    const filter = Object.values(poiCategories).find((category) => category.keywords === keywords)?.filter;
    if (webKey) {
      return webPlaces('/v3/place/around', {
        location: coordinateText(center), radius: String(radius), keywords, sortrule: 'distance', offset: '25',
      }, signal, filter);
    }
    // With Qianyu alone, search in the anchor's city and keep only nearby results.
    const location = coordinateText(center, 5);
    let pendingCity = pendingCities.get(location);
    if (!pendingCity) {
      pendingCity = cityAt(center).finally(() => pendingCities.delete(location));
      pendingCities.set(location, pendingCity);
    }
    const city = await untilAborted(pendingCity, signal);
    if (!city) return [];
    const query = `${city}\n${keywords}`;
    let pending = pendingTextSearches.get(query);
    if (!pending) {
      pending = textSearch(keywords, city, 25, AbortSignal.timeout(3500), filter)
        .finally(() => pendingTextSearches.delete(query));
      pendingTextSearches.set(query, pending);
    }
    return (await untilAborted(pending, signal)).filter((place) => distanceBetween(center, place.position) <= radius);
  }

  const around: AroundSearch = async (center, radius, keywords, signal = AbortSignal.timeout(3500)) => {
    signal.throwIfAborted();
    const key = JSON.stringify([coordinateText(center, 5), radius, keywords]);
    return cachedPlaces(key, () => findAround(center, radius, keywords, signal));
  };

  async function electricRoute(url: URL, signal: AbortSignal) {
    let response: Response;
    try {
      const turn = electricQueue.then(async () => {
        signal.throwIfAborted();
        if (Date.now() < electricQuotaUntil) return false;
        const wait = nextElectricRequest - performance.now();
        if (wait > 0) await delay(Math.ceil(wait), undefined, { signal });
        if (Date.now() < electricQuotaUntil) return false;
        nextElectricRequest = performance.now() + 1100;
        return true;
      });
      electricQueue = turn.then(() => {}, () => {});
      if (!(await untilAborted(turn, signal))) return undefined;
      response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]) });
    } catch {
      throw new Error('高德电动车路线服务连接超时。');
    }
    if (response.ok) return electricResponseSchema.parse(await response.json());
    const failure = electricResponseSchema.safeParse(await response.json().catch(() => undefined));
    if (failure.success && (failure.data.infocode === '10021' || isElectricQuotaError(failure.data))) return failure.data;
    throw new Error('高德电动车路线服务暂时不可用。');
  }

  async function calculateRoute(from: Point, to: Point, signal: AbortSignal) {
    const params = { origin: coordinateText(from), destination: coordinateText(to) };
    if (webKey && Date.now() >= electricQuotaUntil) {
      const url = new URL('https://restapi.amap.com/v5/direction/electrobike');
      url.search = new URLSearchParams({ key: webKey, ...params, show_fields: 'cost,polyline' }).toString();
      let body = await electricRoute(url, signal);
      if (body?.infocode === '10021') {
        await delay(1150, undefined, { signal });
        body = await electricRoute(url, signal);
      }
      if (body?.infocode === '10021') throw new Error('高德电动车算路繁忙，请稍后重试。');
      if (body) {
        if (!qianyuKey || !isElectricQuotaError(body)) return { ...readRoute(body), vehicle: 'ebike' as const };
        electricQuotaUntil = Date.now() + electricQuotaCooldown;
      }
    }
    const result = await call('direction', { mode: 'bicycling', ...params }, signal);
    if (result.structuredContent) return { ...readRoute(result.structuredContent), vehicle: 'bicycle' as const };
    const block = Array.isArray(result.content) && result.content.find((item) => item.type === 'text');
    if (!block) throw new Error('高德千舆未返回骑行路线。');
    return { ...readRoute(JSON.parse(block.text)), vehicle: 'bicycle' as const };
  }

  const route: Calculate = async (from, to, signal = AbortSignal.timeout(15_000)) => {
    if (from[0] === to[0] && from[1] === to[1]) return { seconds: 0, meters: 0, path: [] };
    signal.throwIfAborted();
    const key = `${coordinateText(from, 4)};${coordinateText(to, 4)}`;
    return cachedRoute(key, () => calculateRoute(from, to, signal));
  };

  return { search, route, around };
}

function sampleAnchors(path: Point[]): Point[] {
  const cumulative = [0];
  for (let i = 1; i < path.length; i++) {
    cumulative.push(cumulative[i - 1] + distanceBetween(path[i - 1], path[i]));
  }
  const length = cumulative[cumulative.length - 1];
  if (length === 0) return [path[0]];
  const fractions = length < 1800 ? [0.5] : length < 3500 ? [1 / 3, 2 / 3] : [0.25, 0.5, 0.75];
  return fractions.map((fraction) => {
    const target = length * fraction;
    const i = cumulative.findIndex((meters) => meters >= target);
    const weight = (target - cumulative[i - 1]) / (cumulative[i] - cumulative[i - 1]);
    const [a, b] = [path[i - 1], path[i]];
    return [a[0] + weight * (b[0] - a[0]), a[1] + weight * (b[1] - a[1])];
  });
}

function distanceToPath(point: Point, path: Point[]) {
  const lngScale = longitudeScale(point[1]);
  let nearest = Infinity;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const x = (a[0] - point[0]) * lngScale;
    const y = (a[1] - point[1]) * metersPerDegree;
    const dx = (b[0] - a[0]) * lngScale;
    const dy = (b[1] - a[1]) * metersPerDegree;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared ? Math.max(0, Math.min(1, -(x * dx + y * dy) / lengthSquared)) : 0;
    nearest = Math.min(nearest, Math.hypot(x + t * dx, y + t * dy));
  }
  return nearest;
}

type Candidate = { station: Station; position: Point; category: Category };
const normalizeName = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]/gu, '');

function dynamicCandidate(place: Place, category: Category): Candidate {
  const { id, position, ...details } = place;
  const { facilities, notes } = poiCategories[category];
  const allDay = category === 'swap' || /24\s*小时|罗森|7[- ]?(?:11|eleven)|美宜佳|悦来/i.test(place.name);
  const hours = category === 'union' ? [] : [{ days: daily, from: allDay ? '00:00' : '07:00', until: allDay ? '24:00' : '23:00' }];
  return { station: { ...details, id: 'amap-' + id, facilities, notes, hours, estimated: true }, position, category };
}

function shortlist(candidates: Candidate[], path: Point[]) {
  const ranked = candidates.map((candidate) => ({ ...candidate, distance: distanceToPath(candidate.position, path) }))
    .filter(({ distance }) => distance <= corridorRadius).sort((a, b) => a.distance - b.distance);
  const unique: typeof ranked = [];
  // Visit verified entries first so a nearby map label cannot replace their sources or hours.
  for (const candidate of [...ranked.filter(({ station }) => station.source), ...ranked.filter(({ station }) => !station.source)]) {
    if (unique.some((other) => other.station.id === candidate.station.id || (
      (other.category === candidate.category || normalizeName(other.station.name) === normalizeName(candidate.station.name))
      && distanceBetween(other.position, candidate.position) < 80
    ))) continue;
    unique.push(candidate);
  }
  const counts: Record<Category, number> = { union: 0, swap: 0, store: 0 };
  const rounds: Candidate[][] = [[], [], []];
  for (const candidate of unique.sort((a, b) => a.distance - b.distance)) {
    rounds[Math.min(2, counts[candidate.category]++)].push(candidate);
  }
  const selected = rounds.flat().slice(0, candidateLimit);
  const nearestVerified = unique.find(({ station }) => station.source);
  // Keep the best of each category and use the final slot for a verified station if needed.
  if (nearestVerified && !selected.some(({ station }) => station.source)) {
    selected[selected.length - 1] = nearestVerified;
  }
  return selected;
}

export async function planJourney(
  origin: Place, destination: Place, search: Find, route: Calculate, around?: AroundSearch,
): Promise<Journey> {
  const signal = AbortSignal.timeout(14_800);
  const direct = await untilAborted(route(origin.position, destination.position, signal), signal).catch((error) => {
    if (signal.aborted) throw new Error('高德查询超时，请稍后重试。');
    throw error;
  });
  const path = direct.path.length >= 2 ? direct.path : [origin.position, destination.position];
  const lookup = AbortSignal.any([signal, AbortSignal.timeout(2_500)]);
  const incomplete: Journey['incomplete'] = [];
  const localStations = nearOfficialArea(origin.position) && nearOfficialArea(destination.position) ? stations : [];
  const findOfficial = Promise.all(localStations.map(async ({ location, ...station }) => ({
    station, location,
    matches: Array.isArray(location) ? [] : await untilAborted(search(location.keyword, lookup), lookup).catch(() => []),
  })));
  const findDynamic = Promise.all(around ? sampleAnchors(path).flatMap((anchor) =>
    categories.map(async (category) => {
      const places = await untilAborted(around(anchor, corridorRadius, poiCategories[category].keywords, lookup), lookup)
        .catch(() => []);
      return places.map((place) => dynamicCandidate(place, category));
    }),
  ) : []);
  const [official, found] = await Promise.all([findOfficial, findDynamic]);
  const dynamic = found.flat();
  const verified: Candidate[] = [];
  for (const { location, station, matches } of official) {
    let position: Point | undefined;
    if (Array.isArray(location)) {
      position = location;
    } else {
      const matchingPositions = (places: { name: string; address: string; position: Point }[]) => places
        .filter((place) => nearOfficialArea(place.position)
          && location.tokens.every((token) => normalizeName(place.name + place.address).includes(normalizeName(token))))
        .map((place) => place.position);
      const officialPositions = matchingPositions(matches);
      const positions = officialPositions.length ? officialPositions : matchingPositions(
        dynamic.filter(({ category }) => category === 'union').map((candidate) => ({ ...candidate.station, position: candidate.position })),
      );
      // IDs can differ at one entrance. Distinct locations require an unambiguous match.
      if (positions.length && positions.every((point) => distanceBetween(point, positions[0]) < 16)) position = positions[0];
    }
    if (position) verified.push({ station, position, category: 'union' });
    else incomplete.push({ station, reason: 'location' });
  }

  const stops = (await Promise.all(shortlist([...verified, ...dynamic], path).map(async ({ station, position }) => {
    try {
      const [approach, onward] = await untilAborted(Promise.all([
        route(origin.position, position, signal), route(position, destination.position, signal),
      ]), signal);
      if ([approach, onward].some(leg => leg.vehicle && direct.vehicle && leg.vehicle !== direct.vehicle)) {
        incomplete.push({ station, reason: 'vehicle' });
        return [];
      }
      return [{ station, position, approach, onward }];
    } catch {
      incomplete.push({ station, reason: 'route' });
      return [];
    }
  }))).flat();
  return { mode: 'live', origin, destination, direct, stops, incomplete };
}
