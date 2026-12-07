import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DoorLedger, type OfferSnapshot } from './ledger.js';

const OFFER: OfferSnapshot = {
  id: 'offer-1',
  hostId: 'h'.repeat(64),
  url: 'https://host.example',
  payTo: '0x0000000000000000000000000000000000000001',
  cpu: 1,
  memoryMiB: 512,
  intervalSeconds: 3600,
  firstTickGraceSeconds: 60,
  tickPrice: '1000',
  openPrice: '0',
  statusPrice: '0',
  images: ['alpine:latest'],
  hiddenHost: false,
  hiddenEgress: false,
  expiresAt: 2_000_000_000_000,
};

const AT = Date.UTC(2026, 11, 7, 12, 0, 0);

describe('DoorLedger persistence-before-mutation', () => {
  it('keeps in-memory leases unchanged when open() or update() fails to persist', () => {
    const dir = mkdtempSync(join(tmpdir(), 'charter-ledger-'));
    try {
      const file = join(dir, 'door-ledger.json');
      const ledger = new DoorLedger(file);

      mkdirSync(`${file}.tmp`);
      assert.throws(() => ledger.open({ leaseId: 'lease-1', offerId: 'h:1', createdAt: AT, offer: OFFER }));
      assert.equal(ledger.get('lease-1'), undefined);
      assert.equal(ledger.all().length, 0);

      rmSync(`${file}.tmp`, { recursive: true, force: true });
      ledger.open({ leaseId: 'lease-1', offerId: 'h:1', createdAt: AT, offer: OFFER });
      assert.equal(ledger.get('lease-1')?.ticksPaidToHost, 0);

      mkdirSync(`${file}.tmp`);
      assert.throws(() => ledger.hostTick('lease-1', AT));
      assert.equal(ledger.get('lease-1')?.ticksPaidToHost, 0);
      assert.equal(ledger.get('lease-1')?.nextIndex, 0);

      const payer = '0x00000000000000000000000000000000000000aa';
      assert.throws(() => ledger.loss('lease-1', 100n, 'settle_failed', AT, payer));
      assert.equal(ledger.get('lease-1')?.losses, 0n);
      assert.equal(ledger.payerHasLoss(payer, AT), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps unpaid, deposit-timeout, host-loss, and payment state unchanged when disk writes fail', () => {
    const dir = mkdtempSync(join(tmpdir(), 'charter-ledger-sidecars-'));
    try {
      const file = join(dir, 'door-ledger.json');
      const ledger = new DoorLedger(file);
      ledger.open({ leaseId: 'lease-1', offerId: 'h:1', createdAt: AT, offer: OFFER });

      mkdirSync(`${file}.unpaid.tmp`);
      assert.throws(() => ledger.addUnpaid(500n, AT));
      assert.equal(ledger.unpaidToday(AT), 0n);

      mkdirSync(`${file}.deposittimeouts.tmp`);
      assert.throws(() => ledger.countDepositTimeout(OFFER.hostId, AT));
      assert.equal(ledger.depositTimeoutsToday(OFFER.hostId, AT), 0);

      mkdirSync(`${file}.hostloss.tmp`);
      assert.throws(() => ledger.loss('lease-1', 250n, 'host_refused', AT));
      assert.equal(ledger.hostLossToday(OFFER.hostId, AT), 0n);
      assert.equal(ledger.get('lease-1')?.losses, 0n);

      const hash = 'a'.repeat(64);
      mkdirSync(`${file}.payments`);
      assert.throws(() => ledger.addPayment(hash));
      assert.equal(ledger.hasPayment(hash), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
