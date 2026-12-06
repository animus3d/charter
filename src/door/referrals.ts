import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { isAddress } from 'viem';

/**
 * Reads the `referral` a renter named. undefined: none named (null counts as none). 'bad_referral': malformed, a mixed-case address
 * failing its checksum, the zero address, or one of `refuse` (lower case). Else the address in lower case.
 */
export function parseReferral(v: unknown, refuse: ReadonlyArray<string | undefined>): string | undefined | 'bad_referral' {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || !isAddress(v)) return 'bad_referral';
  const a = v.toLowerCase();
  if (a === '0x' + '0'.repeat(40)) return 'bad_referral';
  if (refuse.includes(a)) return 'bad_referral';
  return a;
}

/** floor(paid * bps / 10000); on a host that is not listed, at most `fee`. */
export function shareOf(a: { paid: bigint; fee: bigint; bps: number; hostListed: boolean }): bigint {
  const share = (a.paid * BigInt(a.bps)) / 10_000n;
  return a.hostListed || share <= a.fee ? share : a.fee;
}

/** The referral store's file, in the data dir beside the ledger. */
export const REFERRALS_FILE = 'referrals.json';

export interface ReferrerRecord {
  earned: bigint;
  paid: bigint;
  hours: number;
  /** why payouts are held */
  held?: string;
  /** epoch ms owed last rose from 0 */
  owedSince?: number;
  /** the payout markPaid last counted; a second call for it changes nothing */
  lastPayoutId?: string;
}

interface StoredRecord {
  earned: string;
  paid: string;
  hours: number;
  held?: string;
  owedSince?: number;
  lastPayoutId?: string;
}

/** Per-address earned and paid totals, and which referrer each home is bound to. bigints are decimal strings on disk. */
export class ReferralStore {
  private readonly referrers = new Map<string, ReferrerRecord>();
  private readonly homes = new Map<string, string>();

  constructor(private readonly file: string) {
    const raw = readIfThere(file);
    if (raw === undefined) return;
    const j = JSON.parse(raw) as { referrers?: Record<string, StoredRecord>; homes?: Record<string, string> };
    for (const [a, r] of Object.entries(j.referrers ?? {})) {
      const rec: ReferrerRecord = { earned: BigInt(r.earned), paid: BigInt(r.paid), hours: r.hours };
      if (r.held !== undefined) rec.held = r.held;
      if (r.owedSince !== undefined) rec.owedSince = r.owedSince;
      if (r.lastPayoutId !== undefined) rec.lastPayoutId = r.lastPayoutId;
      this.referrers.set(a, rec);
    }
    for (const [h, a] of Object.entries(j.homes ?? {})) this.homes.set(h, a);
  }

  accrue(address: string, micro: bigint, at: number): void {
    const a = address.toLowerCase();
    const cur = this.referrers.get(a);
    const r: ReferrerRecord = cur ? { ...cur } : { earned: 0n, paid: 0n, hours: 0 };
    if (r.earned === r.paid) delete r.owedSince;
    r.hours += 1;
    r.earned += micro;
    if (r.earned > r.paid && r.owedSince === undefined) r.owedSince = at;
    const nextReferrers = new Map(this.referrers);
    nextReferrers.set(a, r);
    this.saveWith(nextReferrers, this.homes);
    this.referrers.set(a, r);
  }

  get(address: string): ReferrerRecord | undefined {
    const r = this.referrers.get(address.toLowerCase());
    return r && { ...r };
  }

  all(): Array<{ address: string } & ReferrerRecord> {
    return [...this.referrers].map(([address, r]) => ({ address, ...r }));
  }

  owed(address: string): bigint {
    const r = this.referrers.get(address.toLowerCase());
    return r ? r.earned - r.paid : 0n;
  }

  totalOwed(): bigint {
    let t = 0n;
    for (const r of this.referrers.values()) t += r.earned - r.paid;
    return t;
  }

  /**
   * Adds a payout to the paid total once: a call whose payoutId is the last one counted changes nothing.
   * One id is enough because an address with an open payout is held, so its payouts never overlap.
   */
  markPaid(address: string, micro: bigint, payoutId: string): void {
    const a = address.toLowerCase();
    const cur = this.referrers.get(a);
    if (!cur || cur.lastPayoutId === payoutId) return;
    const r: ReferrerRecord = { ...cur };
    r.paid += micro;
    r.lastPayoutId = payoutId;
    if (r.earned - r.paid <= 0n) delete r.owedSince;
    const nextReferrers = new Map(this.referrers);
    nextReferrers.set(a, r);
    this.saveWith(nextReferrers, this.homes);
    this.referrers.set(a, r);
  }

  /** An address never seen gets a record with nothing earned, so an open payout to it is still held. */
  hold(address: string, reason: string): void {
    const a = address.toLowerCase();
    const cur = this.referrers.get(a);
    const r: ReferrerRecord = cur ? { ...cur } : { earned: 0n, paid: 0n, hours: 0 };
    r.held = reason;
    const nextReferrers = new Map(this.referrers);
    nextReferrers.set(a, r);
    this.saveWith(nextReferrers, this.homes);
    this.referrers.set(a, r);
  }

  release(address: string): void {
    const a = address.toLowerCase();
    const cur = this.referrers.get(a);
    if (!cur) return;
    const r: ReferrerRecord = { ...cur };
    delete r.held;
    const nextReferrers = new Map(this.referrers);
    nextReferrers.set(a, r);
    this.saveWith(nextReferrers, this.homes);
    this.referrers.set(a, r);
  }

  homeReferrer(homeId: string): string | undefined {
    return this.homes.get(homeId);
  }

  /** False, and nothing changes, when the home is already bound. */
  bindHome(homeId: string, address: string): boolean {
    if (this.homes.has(homeId)) return false;
    const a = address.toLowerCase();
    const nextHomes = new Map(this.homes);
    nextHomes.set(homeId, a);
    this.saveWith(this.referrers, nextHomes);
    this.homes.set(homeId, a);
    return true;
  }

  /** Operator only: sets or replaces. */
  setHome(homeId: string, address: string | undefined): void {
    const nextHomes = new Map(this.homes);
    if (address === undefined) nextHomes.delete(homeId);
    else nextHomes.set(homeId, address.toLowerCase());
    this.saveWith(this.referrers, nextHomes);
    if (address === undefined) this.homes.delete(homeId);
    else this.homes.set(homeId, address.toLowerCase());
  }

  private saveWith(referrersMap: ReadonlyMap<string, ReferrerRecord>, homesMap: ReadonlyMap<string, string>): void {
    const referrers: Record<string, StoredRecord> = {};
    for (const [a, r] of referrersMap) {
      const s: StoredRecord = { earned: r.earned.toString(), paid: r.paid.toString(), hours: r.hours };
      if (r.held !== undefined) s.held = r.held;
      if (r.owedSince !== undefined) s.owedSince = r.owedSince;
      if (r.lastPayoutId !== undefined) s.lastPayoutId = r.lastPayoutId;
      referrers[a] = s;
    }
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.tmp`;
    // fsync before the rename: a payout counts on markPaid being on disk before its log line closes the intent.
    const fd = openSync(tmp, 'w', 0o600);
    try {
      writeSync(fd, JSON.stringify({ referrers, homes: Object.fromEntries(homesMap) }));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, this.file);
  }
}

function readIfThere(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}
