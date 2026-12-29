export type Point = [number, number];
export type Place = { id: string; name: string; address: string; position: Point };
export type Facility = 'water' | 'rest' | 'phone' | 'swap';
export const facilities: Record<Facility, string> = { water: '饮水', rest: '歇脚', phone: '手机充电', swap: '电动车换电' };

export type Hours = { days: number[]; from: string; until: string };
export type Station = {
  id: string;
  name: string;
  address: string;
  facilities: Facility[];
  hours: Hours[];
  source?: { title: string; url: string; date: string };
  hoursSource?: { title: string; url: string; date: string };
  notes?: string;
  estimated?: boolean;
};
export type Route = { seconds: number; meters: number; path: Point[]; vehicle?: 'ebike' | 'bicycle' };
export type Journey = {
  mode: 'live' | 'sample';
  origin: Place;
  destination: Place;
  direct: Route;
  stops: { station: Station; position: Point; approach: Route; onward: Route }[];
  incomplete: { station: Station; reason: 'location' | 'route' | 'vehicle' }[];
};
export type Criteria = {
  departure: string;
  budget: number;
  stopMinutes: number;
  remainingMinutes?: number;
  needs: Facility[];
};
export type StopStatus = 'eligible' | 'unknown' | 'closed' | 'over-budget' | 'missing' | 'late';
export const statusLabels: Record<StopStatus, string> = {
  eligible: '符合条件', unknown: '开放时间待核实', closed: '停留时段未开放',
  'over-budget': '超过绕行上限', missing: '设施不符',
  late: '预计超时',
};

const chinaOffset = 8 * 60 * 60 * 1000;
const minuteOfDay = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function localDeparture(now = new Date()) {
  return new Date(now.getTime() + chinaOffset).toISOString().slice(0, 16);
}
export function chinaTime(epoch: number) {
  return new Date(epoch + chinaOffset).toISOString().slice(11, 16);
}

export function openDuring(hours: Hours[], arrival: number, stopMinutes: number) {
  if (!hours.length) return 'unknown';
  const local = new Date(arrival + chinaOffset);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes() + local.getUTCSeconds() / 60;
  const weekday = local.getUTCDay();
  const yesterday = (weekday + 6) % 7;
  const finish = minute + stopMinutes;
  return hours.some(({ days, from, until }) => {
    const start = minuteOfDay(from);
    const end = minuteOfDay(until);
    const overnight = end <= start;
    if (days.includes(weekday) && minute >= start && minute < end + (overnight ? 1440 : 0)
      && finish <= end + (overnight ? 1440 : 0)) return true;
    return overnight && days.includes(yesterday) && minute < end && finish <= end;
  }) ? 'open' : 'closed';
}

export function evaluate(journey: Journey, criteria: Criteria) {
  const departure = Date.parse(`${criteria.departure}+08:00`);
  if (!Number.isFinite(departure)) return [];
  return journey.stops.map((stop) => {
    const extra = stop.approach.seconds + stop.onward.seconds - journey.direct.seconds;
    const arrival = departure + stop.approach.seconds * 1000;
    const conditions: StopStatus[] = [];
    const total = stop.approach.seconds + stop.onward.seconds + criteria.stopMinutes * 60;
    if (criteria.remainingMinutes !== undefined && total > criteria.remainingMinutes * 60) conditions.push('late');
    if (!criteria.needs.every((need) => stop.station.facilities.includes(need))) conditions.push('missing');
    if (extra > criteria.budget * 60) conditions.push('over-budget');
    const availability = stop.station.estimated ? 'unknown' : openDuring(stop.station.hours, arrival, criteria.stopMinutes);
    if (availability !== 'open') conditions.push(availability);
    return {
      ...stop, arrival, extra, total, conditions, status: conditions[0] ?? 'eligible' as const,
      destinationArrival: arrival + (criteria.stopMinutes * 60 + stop.onward.seconds) * 1000,
    };
  }).sort((a, b) => a.extra - b.extra || a.station.name.localeCompare(b.station.name, 'zh-CN'));
}

// Suggest a new limit only when it would actually make a stop eligible.
export function nextBudget(stops: ReturnType<typeof evaluate>, maxMinutes: number) {
  if (stops.some(stop => stop.status === 'eligible')) return;
  const next = stops.find(({ conditions, extra }) =>
    conditions.length === 1 && conditions[0] === 'over-budget' && extra <= maxMinutes * 60);
  return next && Math.ceil(next.extra / 60);
}

export function arrivalLabel(epoch: number, departure: string) {
  const tomorrow = localDeparture(new Date(epoch)).slice(0, 10) !== departure.slice(0, 10);
  return (tomorrow ? '次日 ' : '') + chinaTime(epoch);
}

export function duration(seconds: number) {
  const whole = Math.round(Math.abs(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  if (!minutes) return `${rest} 秒`;
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
}
