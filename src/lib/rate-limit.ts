type Options = {
  perAddress: number;
  overall: number;
  windowMs: number;
  maxAddresses?: number;
};

type Count = { used: number; resetAt: number };

/**
 * Counts requests in memory, for one server process. An unknown address (null)
 * counts only towards the overall limit, so that strangers never share one
 * allowance.
 */
export function createRateLimiter({
  perAddress,
  overall,
  windowMs,
  maxAddresses = 5000,
}: Options) {
  const addresses = new Map<string, Count>();
  let total: Count = { used: 0, resetAt: 0 };

  /** Returns 0 when the request may go on, or the seconds to wait. */
  return function check(address: string | null) {
    const now = Date.now();
    const current = (count?: Count): Count =>
      count && count.resetAt > now ? count : { used: 0, resetAt: now + windowMs };
    const wait = (count: Count) => Math.ceil((count.resetAt - now) / 1000);

    const own = address ? current(addresses.get(address)) : null;
    if (own && own.used >= perAddress) return wait(own);

    total = current(total);
    if (total.used >= overall) return wait(total);

    total.used += 1;
    if (total.used === overall) {
      console.warn("[rate-limit] The overall limit is reached. New requests wait.");
    }
    if (address && own) {
      own.used += 1;
      // Move it to the end, so that the first key is the least recent one.
      addresses.delete(address);
      if (addresses.size >= maxAddresses) {
        addresses.delete(addresses.keys().next().value!);
      }
      addresses.set(address, own);
    }
    return 0;
  };
}
