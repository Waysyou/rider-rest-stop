import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { chinaTime, evaluate, openDuring, type Place, type Point } from '../shared/model.ts';
import { sampleCriteria, sampleJourney } from '../shared/sample.ts';
import { createAmap, createTtlCache, planJourney, readRoute, readSearchResult } from '../server/amap.ts';
import { stations } from '../server/stations.ts';
import { countPickupHeadings, extractOrderPlaces } from '../shared/order-text.ts';
import { locateOrderCards, splitAddressRows } from '../shared/order-layout.ts';
import { requestSchema, staticMapUrl } from '../server/static-map.ts';

test('将直达作为基准，收紧预算后不再推荐额外骑行四分钟的驿站', () => {
  const initial = evaluate(sampleJourney, sampleCriteria);
  const station = initial.find(({ station }) => station.id === 'sample-green')!;
  assert.equal(station.status, 'eligible');
  assert.equal(station.extra, 240);
  assert.equal(chinaTime(station.arrival), '14:38');
  assert.equal(chinaTime(station.destinationArrival), '14:52');
  const tighter = evaluate(sampleJourney, { ...sampleCriteria, budget: 3 });
  assert.equal(tighter.find(({ station }) => station.id === 'sample-green')?.status, 'over-budget');
  assert.equal(tighter.filter(({ status }) => status === 'eligible').length, 0);
});

test('跨日开放时间归属前一天，且停留全程需要落在开放窗口内', () => {
  const nightShift = [{ days: [1], from: '21:00', until: '02:00' }];
  const time = (hhmm: string) => Date.parse(`2026-12-08T${hhmm}:00+08:00`);
  assert.equal(openDuring(nightShift, time('01:55'), 5), 'open');
  assert.equal(openDuring(nightShift, time('01:55'), 6), 'closed');
  assert.equal(openDuring(nightShift, time('02:00'), 0), 'closed');
  assert.equal(openDuring([], time('01:55'), 3), 'unknown');
});

test('需要同时满足所选设施，营业时间待核实的站点不计入推荐', () => {
  const scenario = structuredClone(sampleJourney);
  scenario.stops[0].station.hours = [];
  assert.equal(evaluate(scenario, sampleCriteria).find(({ station }) => station.id === 'sample-green')?.status, 'unknown');
  assert.equal(evaluate(scenario, { ...sampleCriteria, needs: ['water', 'phone'] })
    .find(({ station }) => station.id === 'sample-green')?.status, 'missing');
});

test('解析千舆普通骑行和高德电动车路线的耗时字段，拒绝无耗时结果', () => {
  const upstream = (routeFields: Record<string, unknown>) => ({ status: '1', route: { paths: [{
    distance: '1260', steps: [{ polyline: '113.55,34.8;113.56,34.81' }], ...routeFields,
  }] } });
  assert.equal(readRoute(upstream({ duration: 300 })).seconds, 300);
  const electric = readRoute(upstream({ cost: { duration: '230' } }));
  assert.equal(electric.seconds, 230);
  assert.deepEqual(electric.path, [[113.55, 34.8], [113.56, 34.81]]);
  assert.throws(() => readRoute(upstream({})), /未返回/);
});

test('解析千舆结构化地点返回，API 错误不可被识别成无匹配', () => {
  assert.deepEqual(readSearchResult({
    content: [], structuredContent: { result: { status: '1', pois: [
      { id: 'a', name: '示例地标', location: '113.55,34.81', address: '示例地址' },
      { id: 'b', name: '无坐标', location: ',' },
      { id: 'sh', name: '陆家嘴', location: '121.505,31.237', pname: '上海市', cityname: '上海市' },
      { id: 'bj', name: '国贸', location: '116.461,39.909', pname: '北京市', cityname: '北京市' },
      { id: 'hz', name: '西湖', location: '120.148,30.235', pname: '浙江省', cityname: '杭州市' },
    ] } },
  }).map(({ id }) => id), ['a', 'sh', 'bj', 'hz']);
  assert.throws(() => readSearchResult({
    content: [{ type: 'text', text: JSON.stringify({ status: '0', pois: [] }) }],
  }), /未成功/);
});

const place = (id: string, name: string, position: Point): Place => ({ id, name, position, address: '' });
const routeBody = { status: '1', route: { paths: [{
  distance: '1260', duration: '300', steps: [{ polyline: '116.4,39.9;116.42,39.91' }],
}] } };

test('重复算路和 POI 检索使用缓存，坐标微差不触发外部请求', async (t) => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: URL) => {
    requests.push(input.pathname);
    if (input.pathname === '/v5/direction/electrobike') return Response.json(routeBody);
    return Response.json({ status: '1', pois: [{ id: 'poi', name: '测试地点', location: '116.4,39.9' }] });
  });
  const amap = createAmap(undefined, 'test-web-key');
  const route = await amap.route([116.4, 39.9], [116.42, 39.91]);
  const places = await amap.search('测试地点');
  const nearby = await amap.around([116.4, 39.9], 2200, '测试地点');
  assert.equal(route.seconds, 300);
  assert.equal(route.vehicle, 'ebike');
  assert.equal(places[0].id, 'poi');
  assert.equal(nearby[0].id, 'poi');
  assert.deepEqual(await amap.route([116.40001, 39.90001], [116.42001, 39.91001]), route);
  assert.deepEqual(await amap.search('测试地点'), places);
  assert.deepEqual(await amap.around([116.400001, 39.900001], 2200, '测试地点'), nearby);
  assert.deepEqual(requests, ['/v5/direction/electrobike', '/v3/place/text', '/v3/place/around']);

  await amap.around([116.4, 39.9], 1200, '测试地点');
  await amap.around([116.4, 39.9], 2200, '其他地点');
  assert.deepEqual(requests.slice(3), ['/v3/place/around', '/v3/place/around']);
});

test('缓存到期重新加载，容量满时淘汰最早写入的条目', async (t) => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const cached = createTtlCache<number>(2);
  await assert.rejects(cached('a', async () => { throw new Error('请求失败'); }), /请求失败/);
  assert.equal(await cached('a', async () => 1), 1);
  now += 20 * 60_000 - 1;
  assert.equal(await cached('a', async () => 2), 1);
  now += 1;
  assert.equal(await cached('a', async () => 2), 2);
  await cached('b', async () => 3);
  await cached('c', async () => 4);
  assert.equal(await cached('b', async () => 5), 3);
  assert.equal(await cached('a', async () => 6), 6);
});

for (const { body, status } of [
  { body: { status: '0', infocode: '10003' }, status: 200 },
  { body: { status: '0', infocode: 10044 }, status: 429 },
  { body: { status: '0', info: 'DAILY_QUERY_OVER_LIMIT' }, status: 200 },
]) {
  test(`电动车配额用尽后切换千舆骑行并跳过熔断期内的电动车请求 (${body.infocode ?? body.info})`, async (t) => {
    t.mock.method(Client.prototype, 'connect', async () => {});
    const requests: Parameters<Client['callTool']>[0][] = [];
    t.mock.method(Client.prototype, 'callTool', async (request: Parameters<Client['callTool']>[0]) => {
      requests.push(request);
      return { content: [], structuredContent: routeBody };
    });
    const fetch = t.mock.method(globalThis, 'fetch', async (input: URL) => {
      assert.equal(input.pathname, '/v5/direction/electrobike');
      return Response.json(body, { status });
    });
    const amap = createAmap('test-qianyu-key', 'test-web-key');
    const route = await amap.route([116.4, 39.9], [116.42, 39.91]);
    assert.deepEqual(route, { seconds: 300, meters: 1260, path: [[116.4, 39.9], [116.42, 39.91]], vehicle: 'bicycle' });
    assert.deepEqual(await amap.route([116.4, 39.9], [116.42, 39.91]), route);
    assert.equal((await amap.route([116.41, 39.9], [116.42, 39.91])).seconds, 300);
    assert.equal(fetch.mock.callCount(), 1);
    assert.deepEqual(requests, ['116.400000,39.900000', '116.410000,39.900000'].map((origin) => ({
      name: 'direction', arguments: { mode: 'bicycling', origin, destination: '116.420000,39.910000' },
    })));
  });
}

test('电动车接口 10021 临时限流等待后重试原接口', async (t) => {
  const connect = t.mock.method(Client.prototype, 'connect', async () => {});
  const fetch = t.mock.method(globalThis, 'fetch', async (input: URL) => {
    assert.equal(input.pathname, '/v5/direction/electrobike');
    return Response.json(fetch.mock.callCount() === 0
      ? { status: '0', infocode: '10021', info: 'CUQPS_HAS_EXCEEDED_THE_LIMIT' }
      : routeBody);
  });
  const amap = createAmap('test-qianyu-key', 'test-web-key');
  assert.equal((await amap.route([116.4, 39.9], [116.42, 39.91])).seconds, 300);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(connect.mock.callCount(), 0);
});

test('排队中的电动车请求遵守熔断，十五分钟后新路线恢复尝试原接口', async (t) => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(Client.prototype, 'connect', async () => {});
  const call = t.mock.method(Client.prototype, 'callTool', async () => ({ content: [], structuredContent: routeBody }));
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(fetch.mock.callCount() === 0
    ? { status: '0', infocode: '10003' }
    : routeBody));
  const amap = createAmap('test-qianyu-key', 'test-web-key');
  const destination: Point = [116.42, 39.91];
  const results = await Promise.all([
    amap.route([116.4, 39.9], destination),
    amap.route([116.41, 39.9], destination),
  ]);
  assert.deepEqual(results.map(({ seconds }) => seconds), [300, 300]);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(call.mock.callCount(), 2);

  now += 15 * 60_000;
  assert.equal((await amap.route([116.43, 39.9], destination)).seconds, 300);
  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(call.mock.callCount(), 2);
});

test('全国关键词搜索不向千舆或 Web 服务发送城市限制', async (t) => {
  const keywords = ['上海陆家嘴', '北京国贸', '杭州西湖', '郑州高新万科广场'];
  const poi = { id: 'sh', name: '陆家嘴', address: '上海市浦东新区', location: '121.505,31.237' };
  t.mock.method(Client.prototype, 'connect', async () => {});
  const call = t.mock.method(Client.prototype, 'callTool', async (request: Parameters<Client['callTool']>[0]) => {
    assert.deepEqual(request, { name: 'text_search', arguments: { keywords: keywords[call.mock.callCount()], offset: 8 } });
    return { content: [], structuredContent: { status: '1', pois: [poi] } };
  });
  const qianyu = createAmap('test-qianyu-key');
  for (const keyword of keywords) assert.deepEqual((await qianyu.search(keyword))[0].position, [121.505, 31.237]);
  assert.equal(call.mock.callCount(), keywords.length);

  const fetch = t.mock.method(globalThis, 'fetch', async (input: URL) => {
    assert.equal(input.pathname, '/v3/place/text');
    assert.equal(input.searchParams.get('keywords'), keywords[0]);
    assert.equal(input.searchParams.has('city'), false);
    assert.equal(input.searchParams.has('citylimit'), false);
    return Response.json({ status: '1', pois: [poi] });
  });
  const web = createAmap(undefined, 'test-web-key');
  assert.equal((await web.search(keywords[0]))[0].id, 'sh');
  assert.equal(fetch.mock.callCount(), 1);
});

test('千舆周边备用检索按采样点所在城市检索，排除半径外结果', async (t) => {
  t.mock.method(Client.prototype, 'connect', async () => {});
  const requests: Parameters<Client['callTool']>[0][] = [];
  t.mock.method(Client.prototype, 'callTool', async (request: Parameters<Client['callTool']>[0]) => {
    requests.push(request);
    if (request.name === 'regeocode') {
      assert.deepEqual(request.arguments, { longitude: 121.505, latitude: 31.237 });
      return { content: [], structuredContent: { results: [{ address: { city: '', province: '上海市' } }] } };
    }
    assert.deepEqual(request, { name: 'text_search', arguments: { keywords: '便利店', offset: 25, city: '上海市', cityLimit: true } });
    return { content: [], structuredContent: { status: '1', pois: [
      { id: 'near', name: '近处便利店', location: '121.506,31.237' },
      { id: 'far', name: '远处便利店', location: '121.605,31.237' },
    ] } };
  });
  const amap = createAmap('test-qianyu-key');
  const center: Point = [121.505, 31.237];
  const results = await Promise.all([amap.around(center, 2500, '便利店'), amap.around(center, 2500, '便利店')]);
  assert.deepEqual(results.map((places) => places.map(({ id }) => id)), [['near'], ['near']]);
  assert.deepEqual(requests.map(({ name }) => name), ['regeocode', 'text_search']);
});

test('外地路线保留沿途补给点，不查询郑州官方库或为其额外算路', async () => {
  const origin = place('from', '上海陆家嘴', [121.505, 31.237]);
  const destination = place('to', '上海东方明珠', [121.496, 31.237]);
  const nearby = place('store', '街角便利店', [121.501, 31.237]);
  const routeCalls: Point[][] = [];
  const officialSearches: string[] = [];
  const journey = await planJourney(origin, destination,
    async (keyword) => { officialSearches.push(keyword); return []; },
    async (from, to) => {
      routeCalls.push([from, to]);
      return { seconds: 180, meters: 800, path: [from, to] };
    },
    async (_center, _radius, keywords) => keywords === '便利店' ? [nearby] : []);

  assert.deepEqual(officialSearches, []);
  assert.deepEqual(journey.incomplete, []);
  assert.deepEqual(journey.stops.map(({ station }) => station.id), ['amap-store']);
  assert.deepEqual(routeCalls, [
    [origin.position, destination.position], [origin.position, nearby.position], [nearby.position, destination.position],
  ]);
});

test('沿累计路程插值抽样，覆盖稀疏线段并跳过重复路点', async () => {
  const origin = place('from', '起点', [113.5, 34.8]);
  const destination = place('to', '终点', [113.5, 34.84]);
  const path: Point[] = [origin.position, [113.5, 34.801], [113.5, 34.801], destination.position];
  const searches: { center: Point; radius: number; keywords: string }[] = [];
  await planJourney(origin, destination, async () => [], async () => ({ seconds: 800, meters: 4450, path }),
    async (center, radius, keywords) => { searches.push({ center, radius, keywords }); return []; });

  assert.equal(searches.length, 9);
  for (const [index, latitude] of [34.81, 34.82, 34.83].entries()) {
    const group = searches.slice(index * 3, index * 3 + 3);
    assert.ok(group.every(({ center, radius }) => center[0] === 113.5 && Math.abs(center[1] - latitude) < 1e-8 && radius === 2500));
    assert.ok(group.some(({ keywords }) => keywords.includes('户外劳动者驿站')));
    assert.ok(group.some(({ keywords }) => keywords.includes('小哈换电')));
    assert.ok(group.some(({ keywords }) => keywords === '便利店'));
  }
});

test('按折线走廊和类别筛出四站，官方记录覆盖八十米内的动态副本', async () => {
  const origin = place('from', '起点', [113.5, 34.8]);
  const destination = place('to', '终点', [113.54, 34.86]);
  const path: Point[] = [origin.position, [113.5, 34.86], destination.position];
  const official = place('official-poi', '百家姓爱心粥屋工会驿站', [113.5005, 34.827]);
  const union = [
    place('copy', '百家姓 · 爱心粥屋工会驿站', [113.5, 34.827]),
    place('near', '北门工会驿站', [113.501, 34.822]),
    place('third', '西街工会驿站', [113.506, 34.826]),
    place('far', '斜对角工会驿站', [113.532, 34.829]),
  ];
  const swap = [
    place('swap-a', '小哈换电', [113.5, 34.829]),
    place('swap-b', '小哈换电', [113.521, 34.861]),
    place('swap-c', '铁塔换电柜', [113.51, 34.864]),
  ];
  const stores = [
    place('store-a', '悦来悦喜便利店', [113.5001, 34.827]),
    place('store-b', '南街便利店', [113.518, 34.859]),
    place('store-c', '西街便利店', [113.502, 34.833]),
    place('extension', '走廊延长线便利店', [113.5, 34.772]),
  ];
  const routeCalls: Point[][] = [];
  const journey = await planJourney(origin, destination,
    async (keyword) => keyword.includes('百家姓') ? [official] : [],
    async (from, to) => {
      routeCalls.push([from, to]);
      return { seconds: 400, meters: 1600, path: routeCalls.length === 1 ? path : [from, to] };
    },
    async (_center, _radius, keywords) => keywords === '便利店' ? stores : keywords.includes('小哈') ? swap : union);

  assert.equal(routeCalls.length, 1 + 2 * 4);
  const selected = new Map(journey.stops.map(({ station, position }) => [station.id, { station, position }]));
  assert.deepEqual([...selected.keys()].sort(), ['porridge', 'amap-near', 'amap-swap-a', 'amap-store-a'].sort());
  assert.deepEqual(journey.stops.slice(0, 3).map(({ station }) => station.id).sort(),
    ['amap-store-a', 'amap-swap-a', 'porridge'].sort());
  const { location: _location, ...record } = stations.find(({ id }) => id === 'porridge')!;
  assert.deepEqual(selected.get('porridge'), { station: record, position: official.position });
  assert.deepEqual(selected.get('amap-near')?.station.hours, []);
  assert.deepEqual(selected.get('amap-swap-a')?.station.facilities, ['swap']);
  assert.equal(selected.get('amap-swap-a')?.station.hours[0].until, '24:00');
  assert.equal(selected.get('amap-store-a')?.station.hours[0].from, '00:00');
});

test('为走廊内的郑州核实站点保留名额，同时选取每类最顺路站点', async () => {
  const origin = place('from', '起点', [113.5, 34.82]);
  const destination = place('to', '终点', [113.51, 34.82]);
  const official = place('official', '百家姓爱心粥屋工会驿站', [113.506, 34.825]);
  const union = [
    place('union-a', '工会驿站甲', [113.502, 34.82]),
    place('union-b', '工会驿站乙', [113.508, 34.8201]),
  ];
  const swap = place('swap', '小哈换电', [113.504, 34.82]);
  const store = place('store', '便利店', [113.506, 34.82]);
  const journey = await planJourney(origin, destination,
    async (keyword) => keyword.includes('百家姓') ? [official] : [],
    async (from, to) => ({ seconds: 180, meters: 800, path: [from, to] }),
    async (_center, _radius, keywords) => keywords === '便利店' ? [store] : keywords.includes('小哈') ? [swap] : union);
  assert.deepEqual(journey.stops.map(({ station }) => station.id).sort(),
    ['amap-store', 'amap-swap', 'amap-union-a', 'porridge']);
});

test('短路线无折线时搜索起终点的中点，保留其他类别及已完成算路', async () => {
  const origin = place('from', '起点', [113.54, 34.8]);
  const destination = place('to', '终点', [113.55, 34.8]);
  const official = place('union', '王屋路工会驿站', [113.544, 34.8]);
  const store = place('store', '街角便利店', [113.546, 34.8]);
  const anchors: Point[] = [];
  const journey = await planJourney(origin, destination, async () => { throw new Error('搜索失败'); },
    async (from, to) => {
      if (to === store.position) throw new Error('其中一段算路失败');
      return { seconds: 200, meters: 1000, path: from === origin.position && to === destination.position ? [] : [from, to] };
    },
    async (center, _radius, keywords) => {
      anchors.push(center);
      if (keywords.includes('小哈')) throw new Error('其中一类 POI 搜索失败');
      return keywords === '便利店' ? [store] : [official];
    });

  assert.equal(anchors.length, 3);
  assert.ok(anchors.every(([lng, lat]) => Math.abs(lng - 113.545) < 1e-8 && lat === 34.8));
  assert.deepEqual(journey.stops.map(({ station }) => station.id), ['wangwu']);
  assert.ok(journey.stops[0].station.hoursSource);
  assert.ok(journey.incomplete.some(({ station, reason }) => station.id === 'amap-store' && reason === 'route'));
});

test('高德周边请求使用 Web Key 和中心坐标，过滤宽泛匹配出的非换电点', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (input: URL) => {
    assert.equal(input.origin + input.pathname, 'https://restapi.amap.com/v3/place/around');
    assert.equal(input.searchParams.get('key'), 'test-web-key');
    assert.equal(input.searchParams.get('location'), '116.400000,39.900000');
    assert.equal(input.searchParams.get('radius'), '2200');
    assert.equal(input.searchParams.get('city'), null);
    return Response.json({ status: '1', pois: [
      { id: 'swap', name: '小哈换电柜', location: '116.41,39.90', region: { city: '北京' } },
      { id: 'shop', name: '电动车商行', location: '116.41,39.90' },
      { id: 'broken', name: '铁塔换电柜', location: ',' },
    ] });
  });
  const amap = createAmap(undefined, 'test-web-key');
  const found = await amap.around([116.4, 39.9], 2200, '换电柜|美团换电|哈啰换电|小哈换电|铁塔换电');
  assert.deepEqual(found.map(({ id }) => id), ['swap']);
  assert.equal(fetch.mock.callCount(), 1);
});

test('订单文字识别拆分取餐和送达，不将联系电话和订单文本带入查询', () => {
  assert.deepEqual(extractOrderPlaces([
    '订单详情', '取 餐 地 点：郑州大学地铁站E口', '联系电话：13800000000',
    '送 达 地 点', '郑州美术馆瑞达馆', '收货人姓名与电话：测试 138****1234', '备注：请放在门口',
  ].join('\n')), { origin: '郑州大学地铁站E口', destination: '郑州美术馆瑞达馆' });
  assert.deepEqual(extractOrderPlaces('订单详情\n郑州美术馆瑞达馆'), { origin: '', destination: '' });
  assert.equal(countPickupHeadings('取餐地点：街角餐厅\n取 餐 地 址：新区面馆'), 2);
});

test('并排截图、同列多笔订单与各自截止时间形成独立区域', () => {
  const line = (text: string, x: number, y: number) => ({ text, bbox: { x0: x, y0: y, x1: x + 170, y1: y + 20 } });
  const cards = locateOrderCards([
    line('32 分钟内（09:06 前）送达', 20, 210),
    line('剩余 20 分钟（09:06 前送达）', 421, 480),
    line('31 分钟内（09:06 前）送达', 22, 568),
    line('商品清单', 421, 710),
  ], 800, 890);
  assert.equal(cards.length, 3);
  assert.equal(cards[0].y1, 546);
  assert.equal(cards[1].heading.y0, 568);
  assert.equal(cards[2].y1, 710);
  assert.ok(cards[0].x1 <= cards[2].x0 + 20);
});

test('无文字标签时按两段地址分组，单地址保持待补填', () => {
  const line = (text: string, y: number, size: number) =>
    ({ text, bbox: { x0: 0, y0: y, x1: 180, y1: y + size } });
  const origin = [line('科创街·便民超市（高新店）', 25, 24), line('科学大道号', 66, 13)];
  const destination = [line('湖畔花园北门', 97, 23), line('顾客备注：请电联', 125, 14)];
  assert.deepEqual(splitAddressRows([...origin, ...destination]), {
    origin: '科创街·便民超市(高新店) 科学大道号', destination: '湖畔花园北门',
  });
  assert.equal(splitAddressRows(origin).destination, '');
  assert.equal(splitAddressRows([line('荐 热 门路线', 5, 15), ...origin, ...destination]).origin,
    '科创街·便民超市(高新店) 科学大道号');
});

test('底图只接受合法视口，并使用同一中心点与缩放级别', () => {
  const viewport = { width: 630, height: 375, center: [113.56, 34.82], zoom: 13 };
  const url = staticMapUrl(requestSchema.parse(viewport), 'test');
  assert.equal(url.searchParams.get('size'), '630*375');
  assert.equal(url.searchParams.get('zoom'), '13');
  assert.equal(url.searchParams.get('location'), '113.560000,34.820000');
  assert.equal(requestSchema.safeParse({ ...viewport, zoom: 19 }).success, false);
  assert.equal(requestSchema.safeParse({ ...viewport, width: 99999 }).success, false);
  assert.equal(requestSchema.safeParse({ ...viewport, url: 'unused' }).success, false);
});

test('不将自行车的经停时间和电动车直达时间混作推荐', async () => {
  const origin = place('a', '起点', [116.4, 39.9]);
  const dest = place('b', '终点', [116.42, 39.9]);
  const stop = place('c', '工会驿站', [116.41, 39.9]);
  const journey = await planJourney(origin, dest, async () => [],
    async (a,b) => ({ seconds: 100, meters: 500, path: [a,b], vehicle: b === dest.position && a === origin.position ? 'ebike' : 'bicycle' }),
    async (_center,_radius,keywords) => keywords.includes('工会') ? [stop] : []);
  assert.equal(journey.stops.length, 0);
  assert.equal(journey.incomplete[0]?.reason, 'vehicle');
});

test('按类别估算的营业时段只作参考，不据此判定营业', () => {
  const input = structuredClone(sampleJourney);
  input.stops[0].station.estimated = true;
  assert.equal(evaluate(input, sampleCriteria).find(stop => stop.station.id === 'sample-green')?.status, 'unknown');
});
