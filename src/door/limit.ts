const DEFAULT_MAX_KEYS = 4096;

/** At most `max` hits per key within `windowMs`. Counts the attempt it allows. */
export function slidingLimit(
  now: () => number,
  max: number,
  windowMs: number,
  maxKeys = DEFAULT_MAX_KEYS,
): (key: string) => boolean {
  const hits = new Map<string, number[]>();
  const cap = Number.isInteger(maxKeys) && maxKeys >= 1 ? maxKeys : DEFAULT_MAX_KEYS;
  let lastSweep = Number.NEGATIVE_INFINITY;
  const sweep = (t: number): void => {
    for (const [k, v] of hits) {
      if (v.length === 0 || v[v.length - 1]! <= t - windowMs) hits.delete(k);
    }
    lastSweep = t;
  };
  return (key) => {
    const t = now();
    if (hits.size > 256 && t - lastSweep >= Math.max(1, windowMs / 4)) {
      sweep(t);
    }
    const recent = (hits.get(key) ?? []).filter((x) => x > t - windowMs);
    const ok = recent.length < max;
    if (ok) recent.push(t);
    if (recent.length === 0) {
      hits.delete(key);
    } else {
      hits.delete(key);
      if (hits.size >= cap) {
        if (t - lastSweep >= Math.max(1, windowMs / 4)) sweep(t);
        while (hits.size >= cap) {
          const oldest = hits.keys().next().value;
          if (oldest === undefined) break;
          hits.delete(oldest);
        }
      }
      hits.set(key, recent);
    }
    return ok;
  };
}
