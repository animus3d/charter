import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';
import { microToUsdc, settleTxOf } from './seller.js';

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64');
const res = (h: unknown) => ({ getHeader: () => h }) as unknown as Response;
const TX = '0x' + 'ab'.repeat(32);

test('settleTxOf returns the hash from a successful PAYMENT-RESPONSE', () => {
  assert.equal(settleTxOf(res(b64({ success: true, transaction: TX, network: 'eip155:8453' }))), TX);
});

test('settleTxOf ignores a failed or malformed response', () => {
  assert.equal(settleTxOf(res(b64({ success: false, transaction: TX }))), undefined);
  assert.equal(settleTxOf(res(b64({ success: true, transaction: '' }))), undefined);
  assert.equal(settleTxOf(res(b64({ success: true, transaction: '0x1234' }))), undefined);
  assert.equal(settleTxOf(res(b64({ success: true }))), undefined);
  assert.equal(settleTxOf(res('not base64!')), undefined);
  assert.equal(settleTxOf(res(['a'])), undefined);
  assert.equal(settleTxOf(res(undefined)), undefined);
});

test('microToUsdc formats non-negative amounts and rejects negative amounts', () => {
  assert.equal(microToUsdc(0n), '0.000000');
  assert.equal(microToUsdc(5000n), '0.005000');
  assert.equal(microToUsdc(1_234_567n), '1.234567');
  assert.throws(() => microToUsdc(-1n), RangeError);
  assert.throws(() => microToUsdc(-5000n), RangeError);
});
