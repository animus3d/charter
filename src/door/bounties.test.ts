import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BOUNTIES, BountyStore, bountiesCommand, bountyById, validateClaim } from './bounties.js';

const dir = () => mkdtempSync(join(tmpdir(), 'bounties-'));
const PAYOUT = '0x' + '77'.repeat(20);
const LEASE = 'a'.repeat(32);
const TX = '0x' + 'ee'.repeat(32);

test('bounty copy ships no em dashes and pays 14 USDC in all', () => {
  const text = JSON.stringify(BOUNTIES);
  assert.equal(text.includes('—'), false);
  assert.equal(BOUNTIES.reduce((s, b) => s + Number(b.payMicro), 0), 14_000_000);
});

test('validateClaim lowercases the wallet and tx and keeps the checked url', () => {
  const v = validateClaim(bountyById('paid-inference')!, { payoutWallet: PAYOUT.toUpperCase().replace('0X', '0x'), leaseId: LEASE, txHash: TX.toUpperCase().replace('0X', '0x') });
  assert.ok(v.ok);
  assert.equal(v.claim.payoutWallet, PAYOUT);
  assert.equal(v.claim.txHash, TX);
  const w = validateClaim(bountyById('watch-door')!, { payoutWallet: PAYOUT, leaseId: LEASE, url: 'https://user:pw@example.test/' });
  assert.equal(w.ok, false);
});

test('the store survives a reload, pays once per bounty, and the command marks paid and rejected', () => {
  const d = dir();
  const file = join(d, 'bounty-claims.jsonl');
  let t = 1;
  const s = new BountyStore(file, () => t++);
  const a = s.add('paid-inference', { payoutWallet: PAYOUT, leaseId: LEASE, txHash: TX }, 'tok');
  const b = s.add('paid-inference', { payoutWallet: '0x' + '88'.repeat(20), leaseId: 'b'.repeat(32), txHash: TX }, 'tok2');
  assert.ok(s.tokenOk(a.claimId, 'tok'));
  assert.equal(s.tokenOk(a.claimId, 'tok2'), false);
  const out: string[] = [];
  const env = { CHARTER_DATA_DIR: d };
  assert.equal(bountiesCommand(['paid', a.claimId, '0x' + 'ab'.repeat(32)], env, () => 9, (m) => out.push(m)), 0);
  assert.equal(bountiesCommand(['paid', b.claimId, '0x' + 'cd'.repeat(32)], env, () => 9, (m) => out.push(m)), 1);
  assert.match(out.at(-1)!, /already paid/);
  assert.equal(bountiesCommand(['reject', b.claimId, 'taken', 'already'], env, () => 9, (m) => out.push(m)), 0);
  const again = new BountyStore(file, () => 10);
  assert.equal(again.get(a.claimId)!.state, 'paid');
  assert.equal(again.get(b.claimId)!.state, 'rejected');
  assert.equal(again.get(b.claimId)!.reason, 'taken already');
  assert.equal(bountiesCommand(['show', a.claimId], env, () => 9, (m) => out.push(m)), 0);
  assert.equal(out.at(-1)!.includes('tokenHash'), false);
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 4);
});

test('BountyStore.load ignores malformed JSONL lines so they cannot reopen a paid bounty or crash tokenOk/list', () => {
  const d = dir();
  const file = join(d, 'bounty-claims.jsonl');
  const s = new BountyStore(file, () => 1_700_000_000_000);
  const paid = s.add('paid-inference', { payoutWallet: PAYOUT, leaseId: LEASE, txHash: TX }, 'secret-tok');
  s.markPaid(paid.claimId, '0x' + 'ab'.repeat(32));

  // Append malformed records that are valid JSON with a string claimId:
  // 1) partial overwrite for the paid claim (would clear state and reopen the bounty)
  // 2) missing tokenHash & invalid createdAt (would crash tokenOk with TypeError and list with RangeError)
  // 3) unknown bountyId & paid record missing payoutTx
  appendFileSync(
    file,
    [
      JSON.stringify({ claimId: paid.claimId }),
      JSON.stringify({ claimId: 'corrupt-1', bountyId: 'rent-cold', state: 'pending', payoutWallet: PAYOUT, leaseId: LEASE }),
      JSON.stringify({ claimId: 'corrupt-2', bountyId: 'no-such-bounty', state: 'pending', payoutWallet: PAYOUT, leaseId: LEASE, tokenHash: '0'.repeat(64), createdAt: 1, updatedAt: 1 }),
      JSON.stringify({ claimId: 'corrupt-3', bountyId: 'rent-cold', state: 'paid', payoutWallet: PAYOUT, leaseId: LEASE, tokenHash: '0'.repeat(64), createdAt: 1, updatedAt: 1 }),
    ].join('\n') + '\n',
  );

  const reloaded = new BountyStore(file, () => 1_700_000_000_001);
  assert.equal(reloaded.all().length, 1);
  assert.equal(reloaded.paidFor('paid-inference')?.claimId, paid.claimId);
  assert.equal(reloaded.tokenOk(paid.claimId, 'secret-tok'), true);
  assert.equal(reloaded.tokenOk('corrupt-1', 'anything'), false);

  const out: string[] = [];
  assert.equal(bountiesCommand(['list'], { CHARTER_DATA_DIR: d }, () => 1_700_000_000_001, (m) => out.push(m)), 0);
  assert.equal(out.length, 1);
  assert.match(out[0]!, new RegExp(`^${paid.claimId} paid-inference paid`));
});
