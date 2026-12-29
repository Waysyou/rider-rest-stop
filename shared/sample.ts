import type { Criteria, Journey, Place, Point, Route, Station } from './model.ts';

// A fictional district. All geometry and travel times are fixtures, never sent to a provider.
const origin: Place = { id: 'sample-a', name: '科创街地铁站', address: '科创街南口', position: [113.536, 34.813] };
const destination: Place = { id: 'sample-b', name: '湖畔街区', address: '湖畔路东口', position: [113.574, 34.826] };

function route(seconds: number, meters: number, path: Point[]): Route {
  return { seconds, meters, path, vehicle: 'ebike' };
}
function station(id: string, name: string, address: string, facilities: Station['facilities'], until: string): Station {
  return {
    id, name, address, facilities,
    hours: [{ days: [0, 1, 2, 3, 4, 5, 6], from: '08:00', until }],
  };
}

const plaza: Point = [113.554, 34.823];
const corner: Point = [113.544, 34.824];
const north: Point = [113.564, 34.83];
const middle: Point = [113.549, 34.817];
const east: Point = [113.565, 34.823];
const south: Point = [113.566, 34.815];
const first: Point[] = [origin.position, [113.54, 34.813], [113.54, 34.817], middle];
const last: Point[] = [[113.571, 34.820], [113.571, 34.826], destination.position];

export const sampleCriteria: Criteria = { departure: '2026-12-08T14:30', budget: 5, stopMinutes: 3, needs: ['water'] };
export const sampleJourney: Journey = {
  mode: 'sample', origin, destination,
  direct: route(900, 4100, [...first, [113.559, 34.817], [113.559, 34.820], ...last]),
  stops: [
    { station: station('sample-green', '绿廊驿站', '中央公园南门西侧', ['water', 'rest'], '20:00'), position: plaza,
      approach: route(500, 2210, [...first, [113.554, 34.817], plaza]),
      onward: route(640, 2850, [plaza, east, [113.565, 34.826], destination.position]) },
    { station: station('sample-south', '滨河驿站', '滨河路与松林街交叉口', ['water', 'rest', 'phone'], '21:30'), position: south,
      approach: route(740, 3200, [...first, [113.559, 34.817], [113.559, 34.815], south]),
      onward: route(430, 1970, [south, [113.571, 34.815], ...last]) },
    { station: station('sample-west', '街角驿站', '科创街西段公交站旁', ['water', 'swap'], '22:00'), position: corner,
      approach: route(300, 1350, [origin.position, [113.54, 34.813], [113.54, 34.824], corner]),
      onward: route(960, 4090, [corner, [113.544, 34.820], [113.551, 34.820], [113.551, 34.823], east, [113.565, 34.826], destination.position]) },
    { station: station('sample-north', '北街驿站', '湖畔公园北门', ['water', 'rest', 'swap'], '14:35'), position: north,
      approach: route(670, 2900, [...first, [113.558, 34.817], [113.558, 34.83], north]),
      onward: route(410, 1680, [north, [113.573, 34.83], [113.573, 34.826], destination.position]) },
  ], incomplete: [],
};

function reverseRoute(leg: Route): Route {
  return { ...leg, path: leg.path.toReversed() };
}

export const reverseSample: Journey = {
  ...sampleJourney, origin: destination, destination: origin, direct: reverseRoute(sampleJourney.direct),
  stops: sampleJourney.stops.map(stop => ({
    ...stop, approach: reverseRoute(stop.onward), onward: reverseRoute(stop.approach),
  })),
};

export const liveExample = { origin: '郑州大学地铁站E口', destination: '郑州美术馆瑞达馆' };
