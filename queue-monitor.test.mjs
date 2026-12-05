import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createQueueMonitor } from './queue-monitor.mjs';

function fixture() {
  let clock = 1000000;
  const monitor = createQueueMonitor({ now: () => clock });
  return {
    monitor,
    advance: (ms) => { clock += ms; },
    observe: (players = 1, inRooms = 0, timestamp = clock) => monitor.observe({ timestamp, regions: [{ code: 'eu', players, inRooms }] }),
  };
}

test('requires thirty seconds and a new source observation, then alerts once', () => {
  const f = fixture();
  f.observe();
  f.advance(30000);
  assert.equal(f.monitor.alerts().length, 0);
  f.observe();
  assert.deepEqual(f.monitor.alerts(), [{ code: 'eu', players: 1, outsideRooms: 1, seconds: 30 }]);
  f.monitor.markAlerted('eu');
  f.advance(60000);
  f.observe();
  assert.equal(f.monitor.alerts().length, 0);
});

test('even or zero outside-room counts clear the timer and allow a new episode', () => {
  const f = fixture();
  for (const [players, inRooms] of [[2, 0], [1, 1], [0, 0]]) {
    f.observe();
    f.advance(30000);
    f.observe(players, inRooms);
    assert.equal(f.monitor.waiting().length, 0);
    f.observe();
    assert.equal(f.monitor.waiting()[0].seconds, 0);
  }
});

test('a changed odd count restarts the timer instead of implying the same player', () => {
  const f = fixture();
  f.observe();
  f.advance(40000);
  f.observe(3);
  assert.equal(f.monitor.alerts().length, 0);
  assert.equal(f.monitor.waiting()[0].seconds, 0);
});

test('stale data, missing room counts and missing regions produce no queue alerts', () => {
  const f = fixture();
  f.observe();
  f.advance(120001);
  assert.equal(f.monitor.alerts().length, 0);
  f.observe(1, 0, 1000000);
  assert.equal(f.monitor.waiting().length, 0);
  f.observe(1, null);
  assert.equal(f.monitor.waiting().length, 0);
  f.observe();
  f.monitor.observe({ timestamp: 1120001, regions: [] });
  assert.equal(f.monitor.waiting().length, 0);
});

test('three online with two in a room leaves one possible waiting player', () => {
  const f = fixture();
  f.observe(3, 2);
  f.advance(30000);
  f.observe(3, 2);
  assert.deepEqual(f.monitor.alerts(), [{ code: 'eu', players: 3, outsideRooms: 1, seconds: 30 }]);
});

test('uses actual room occupancy and preserves the timer when only room players change', () => {
  const f = fixture();
  f.observe(5, 4);
  f.advance(30000);
  f.observe(7, 6);
  assert.equal(f.monitor.alerts()[0].seconds, 30);
  assert.equal(f.monitor.alerts()[0].outsideRooms, 1);
  f.observe(7, 3);
  assert.equal(f.monitor.waiting().length, 0);
});
