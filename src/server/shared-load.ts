// a per-isolate cache of one upstream answer, loaded once for all concurrent requests.
//
// on workers, a fetch belongs to the request that started it. when that visitor
// leaves mid-load, the runtime cancels their request and its fetches with it, and every
// other request awaiting the same promise fails too. this cache guards against that in two ways:
// - waitUntil keeps the shared load alive past the request that started it.
// - a request that joined someone else's load and saw it fail loads once more by itself.
import { waitUntil } from "cloudflare:workers";

export interface SharedLoad<T> {
  /** the cached answer while fresh, else a load (shared with concurrent callers). */
  get(): Promise<T>;
  /** the last answer loaded, however old, or null before the first. */
  last(): T | null;
}

export function sharedLoad<T>(ttlMs: number, load: () => Promise<T>): SharedLoad<T> {
  let cached: { at: number; value: T } | null = null;
  let inflight: Promise<T> | null = null;

  function start(): Promise<T> {
    const running: Promise<T> = load()
      .then((value) => {
        // cached here, not by a waiting request, so it lands even if every waiter is gone.
        cached = { at: Date.now(), value };
        return value;
      })
      .finally(() => {
        if (inflight === running) inflight = null;
      });
    inflight = running;
    waitUntil(running.catch(() => {}));
    return running;
  }

  return {
    async get() {
      if (cached && Date.now() - cached.at < ttlMs) return cached.value;
      if (!inflight) return start();
      try {
        return await inflight;
      } catch {
        // the load this request joined may have died with the request that started it.
        // a load that this request starts itself can only fail on its own account.
        return inflight ?? start();
      }
    },
    last: () => cached?.value ?? null,
  };
}
