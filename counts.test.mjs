import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRegionSource, parseStats, statsUrl } from './counts.mjs';

const now = Date.UTC(2026, 11, 5, 9);
const data = () => ({ timestamp: new Date(now).toISOString(), regions: {
  eu: { players: 0, inRooms: 0 }, us: { players: 8, inRooms: 5 },
} });
const response = (value) => ({ ok: true, text: async () => JSON.stringify(value) });

test('uses public API fields directly, preserving zero and all-region totals', async () => {
  const source = createRegionSource({ now: () => now, fetchImpl: async (url) => {
    assert.equal(url, statsUrl);
    return response(data());
  } });
  assert.deepEqual(await source.readCounts(), { status: 'ready', description: [
    '**All regions** · Total online **8** · In rooms **5**', '',
    '**EU** · Total online **0** · In rooms **0**',
    '**US** · Total online **8** · In rooms **5**',
  ].join('\n') });
});

test('filters one region and reports absent regions without fabricating zero', async () => {
  const source = createRegionSource({ now: () => now, fetchImpl: async () => response(data()) });
  assert.equal((await source.readCounts('us')).description, '**US** · Total online **8** · In rooms **5**');
  assert.equal((await source.readCounts('jp')).status, 'unknown');
  assert.equal((await source.readCounts('@everyone')).status, 'unknown');
});

test('concurrent commands share a request and cache expires after one minute', async () => {
  let calls = 0, clock = now;
  const source = createRegionSource({ now: () => clock, fetchImpl: async () => { calls++; return response(data()); } });
  await Promise.all([source.readCounts(), source.readCounts('eu'), source.readCounts('us')]);
  assert.equal(calls, 1);
  clock += 59999;
  await source.readCounts();
  assert.equal(calls, 1);
  clock += 1;
  await source.readCounts();
  assert.equal(calls, 2);
});

test('rejects missing values, invalid totals, unsafe labels and future timestamps', () => {
  for (const value of [
    null, { timestamp: 'invalid', regions: {} },
    { ...data(), regions: { eu: { players: 1 } } },
    { ...data(), regions: { eu: { players: 1, inRooms: 2 } } },
    { ...data(), regions: { '@everyone': { players: 1, inRooms: 0 } } },
    { ...data(), timestamp: new Date(now + 60001).toISOString() },
  ]) assert.throws(() => parseStats(value, now));
});

test('stale readings are errors, while failures can recover on the next command', async () => {
  const stale = createRegionSource({ now: () => now + 600001, fetchImpl: async () => response(data()) });
  assert.match((await stale.readCounts()).description, /outdated/);
  let calls = 0;
  const source = createRegionSource({ now: () => now, fetchImpl: async () => {
    calls++;
    return calls === 1 ? { ok: false } : response(data());
  } });
  assert.equal((await source.readCounts()).status, 'error');
  assert.equal((await source.readCounts()).status, 'ready');
});

test('autocomplete uses fallback codes and then the feed roster without network calls', async () => {
  let calls = 0;
  const source = createRegionSource({ now: () => now, fetchImpl: async () => { calls++; return response(data()); } });
  assert.deepEqual(source.choices('u'), [{ name: 'US', value: 'us' }, { name: 'USW', value: 'usw' }]);
  assert.equal(calls, 0);
  await source.readCounts();
  assert.deepEqual(source.choices('u'), [{ name: 'US', value: 'us' }]);
  assert.equal(calls, 1);
});
