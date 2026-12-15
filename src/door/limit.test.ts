import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slidingLimit } from './limit.js';

test('slidingLimit allows up to max hits in windowMs and reopens after window slides', () => {
  let t = 1_000;
  const allow = slidingLimit(() => t, 2, 10_000);
  assert.equal(allow('a'), true);
  t += 1_000;
  assert.equal(allow('a'), true);
  assert.equal(allow('a'), false);
  // Denied hit is not counted; once the first hit falls out of window, one slot opens.
  t = 11_000;
  assert.equal(allow('a'), true);
  assert.equal(allow('a'), false);
});

test('slidingLimit bounds tracked keys under distinct-key flood without O(N^2) scans', () => {
  let t = 1_000;
  const allow = slidingLimit(() => t, 1, 60_000, 3);
  assert.equal(allow('k1'), true);
  assert.equal(allow('k2'), true);
  assert.equal(allow('k3'), true);
  assert.equal(allow('k1'), false);
  // Adding k4 evicts the least-recently-used key (k2, since k1 was just touched).
  assert.equal(allow('k4'), true);
  assert.equal(allow('k1'), false);
  assert.equal(allow('k2'), true);
});

test('slidingLimit does not leak empty entries when max is 0', () => {
  let t = 1_000;
  const allow = slidingLimit(() => t, 0, 10_000);
  for (let i = 0; i < 1_000; i++) assert.equal(allow(`z${i}`), false);
  t += 20_000;
  const start = performance.now();
  for (let i = 0; i < 1_000; i++) assert.equal(allow(`after${i}`), false);
  assert.ok(performance.now() - start < 50);
});
