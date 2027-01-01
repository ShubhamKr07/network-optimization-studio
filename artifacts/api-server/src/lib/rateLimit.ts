type Entry = { count: number; windowStart: number };

/**
 * Fixed-window counter, per process, with key eviction — needed because keys
 * are caller-controlled (login: client IP; forgot-password: email).
 *
 * Per-process and restart-resettable, which is acceptable only while nos-api
 * runs a single instance. Scaled out, each limit loosens per instance and this
 * needs to move to shared storage.
 */
export function makeRateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, Entry>();

  return {
    /** True when this key is OVER the limit. */
    check(key: string): boolean {
      const now = Date.now();
      // ponytail: O(n) sweep per call — fine at tens of keys; switch to a
      // timer or a bounded LRU if this ever serves real traffic.
      for (const [k, entry] of hits) {
        if (now - entry.windowStart > windowMs) hits.delete(k);
      }

      const entry = hits.get(key);
      if (!entry || now - entry.windowStart > windowMs) {
        hits.set(key, { count: 1, windowStart: now });
        return false;
      }
      entry.count += 1;
      return entry.count > limit;
    },
    reset(): void {
      hits.clear();
    },
    /** Live key count. Exported so the eviction test can be non-vacuous. */
    size(): number {
      return hits.size;
    },
  };
}

// SEC-4 review — an IPv6 client is normally handed a whole /64, so a full
// address is no caller identity there: key IPv6 by its /64 prefix. IPv4 and
// IPv4-mapped (`::ffff:a.b.c.d`) addresses are keyed as they are.
export function clientKey(ip: string): string {
  if (!ip.includes(":") || ip.toLowerCase().startsWith("::ffff:")) return ip;
  const [head, tail] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  return `${groups.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
