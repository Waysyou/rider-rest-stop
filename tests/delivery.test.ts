import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { arrivalLabel, evaluate, nextBudget } from '../shared/model.ts';
import { reverseSample, sampleCriteria, sampleJourney } from '../shared/sample.ts';

test('按秒核对配送时限，刚好送达仍可入选，停留也计算在内', () => {
  const criteria = { ...sampleCriteria, remainingMinutes: 22 };
  const result = evaluate(sampleJourney, criteria);
  assert.deepEqual(result.filter(stop => stop.status === 'eligible').map(stop => stop.station.id), ['sample-green']);
  const second = result.find(stop => stop.station.id === 'sample-south')!;
  assert.equal(second.total, 22 * 60 + 30);
  assert.ok(second.conditions.includes('late'));
  assert.equal(evaluate(sampleJourney, { ...criteria, stopMinutes: 5 }).some(stop => stop.status === 'eligible'), false);
});

test('只有放宽上限就能解决时才提示新预算，半分钟向上取整', () => {
  const criteria = { ...sampleCriteria, budget: 3 };
  assert.equal(nextBudget(evaluate(sampleJourney, criteria), 15), 4);
  assert.equal(nextBudget(evaluate(sampleJourney, { ...criteria, needs: ['phone'] }), 15), 5);
  assert.equal(nextBudget(evaluate(sampleJourney, { ...criteria, remainingMinutes: 20 }), 15), undefined);
  assert.equal(nextBudget(evaluate(sampleJourney, sampleCriteria), 15), undefined);
});

test('交换行程同时反转经停路径，出发时间清空不显示错误推荐', () => {
  assert.equal(reverseSample.origin.id, sampleJourney.destination.id);
  for (const stop of reverseSample.stops) {
    assert.deepEqual(stop.approach.path.at(0), reverseSample.origin.position);
    assert.deepEqual(stop.approach.path.at(-1), stop.position);
    assert.deepEqual(stop.onward.path.at(0), stop.position);
    assert.deepEqual(stop.onward.path.at(-1), reverseSample.destination.position);
  }
  assert.deepEqual(evaluate(reverseSample, { ...sampleCriteria, departure: '' }), []);
});

test('跨日到达带次日标记，精确到秒的出发时间也可计算', () => {
  const departure = '2026-12-08T23:50:10';
  const stop = evaluate(sampleJourney, { ...sampleCriteria, departure }).find(s => s.station.id === 'sample-green')!;
  assert.equal(arrivalLabel(stop.arrival, departure), '23:58');
  assert.equal(arrivalLabel(stop.destinationArrival, departure), '次日 00:12');
});
