import assert from 'node:assert/strict';
import test from 'node:test';
import { slidingLimit } from './limit.js';

test('slidingLimit allows up to max hits within windowMs and resets after expiry', () => {
  let t = 1000;
  const allow = slidingLimit(() => t, 2, 100);
  assert.equal(allow('k'), true);
  assert.equal(allow('k'), true);
  assert.equal(allow('k'), false);
  t += 100;
  assert.equal(allow('k'), true);
});

test('slidingLimit does not retain empty entries when max <= 0', () => {
  let t = 1000;
  const origSet = Map.prototype.set;
  let emptySets = 0;
  Map.prototype.set = function (this: Map<unknown, unknown>, k: unknown, v: unknown) {
    if (Array.isArray(v) && v.length === 0) emptySets++;
    return origSet.call(this, k, v);
  };
  try {
    const allow = slidingLimit(() => t, 0, 100);
    for (let i = 0; i < 300; i++) {
      assert.equal(allow(`key-${i}`), false);
      t += 1;
    }
    assert.equal(emptySets, 0);
  } finally {
    Map.prototype.set = origSet;
  }
});
