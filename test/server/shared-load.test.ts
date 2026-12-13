// sharedLoad (src/server/shared-load.ts): the per-isolate cache behind /api/now-playing
// and /api/github-activity, including a visitor leaving mid-load. on workers that
// cancels their request and its fetches, which once failed every other visitor
// waiting on the same load.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pendingWaitUntil, resetEnv, settleWaitUntil, takeWaitUntilResults } from "../helpers/cloudflare-workers";
import type { TestEnv } from "../helpers/cloudflare-workers";
import { sharedLoad } from "../../src/server/shared-load";

const TTL = 30_000;

/** a promise the test settles by hand, standing in for an upstream fetch. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** a load whose every call waits for the test; `calls[i]` settles call i. */
function manualLoad<T>() {
  const calls: ReturnType<typeof deferred<T>>[] = [];
  const load = vi.fn(() => {
    const d = deferred<T>();
    calls.push(d);
    return d.promise;
  });
  return { load, calls };
}

/** what workerd rejects a cancelled request's fetches with. */
const cancelled = () => new Error("Network connection lost.");

beforeEach(() => {
  resetEnv({} as TestEnv);
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-15T12:00:00Z") });
});
afterEach(() => vi.useRealTimers());

describe("sharedLoad", () => {
  it("loads once and reuses the answer until it expires", async () => {
    const load = vi.fn(async () => Date.now());
    const cache = sharedLoad(TTL, load);
    const first = await cache.get();
    vi.setSystemTime(Date.now() + TTL - 1);
    expect(await cache.get()).toBe(first);
    expect(load).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 1);
    expect(await cache.get()).not.toBe(first);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("shares one load between concurrent callers", async () => {
    const { load, calls } = manualLoad<string>();
    const cache = sharedLoad(TTL, load);
    const waiting = [cache.get(), cache.get(), cache.get()];
    calls[0].resolve("song");
    expect(await Promise.all(waiting)).toEqual(["song", "song", "song"]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("hands the load to waitUntil, so it outlives the request that started it", async () => {
    const { load, calls } = manualLoad<string>();
    const cache = sharedLoad(TTL, load);
    // the starting visitor leaves: nobody awaits get() any more.
    void cache.get();
    expect(pendingWaitUntil()).toBe(1);

    calls[0].resolve("song");
    await settleWaitUntil();
    // the answer was cached by the load itself, not by a waiting request.
    expect(cache.last()).toBe("song");
    expect(await cache.get()).toBe("song");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("never leaves a rejected load unhandled in waitUntil", async () => {
    const { load, calls } = manualLoad<string>();
    const cache = sharedLoad(TTL, load);
    const started = cache.get();
    calls[0].reject(new Error("upstream down"));
    await expect(started).rejects.toThrow("upstream down");
    // workerd logs a rejected waitUntil promise as uncaught; the failure is logged by the route instead.
    expect((await takeWaitUntilResults()).map((r) => r.status)).toEqual(["fulfilled"]);
  });

  it("recovers a joiner whose shared load died with the request that started it", async () => {
    const { load, calls } = manualLoad<string>();
    const cache = sharedLoad(TTL, load);
    const starter = cache.get();
    const joiner = cache.get();

    // the starting visitor's request is cancelled, and its fetch with it.
    calls[0].reject(cancelled());
    await expect(starter).rejects.toThrow("Network connection lost.");

    // the joiner loads again on its own account instead of failing.
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    calls[1].resolve("song");
    expect(await joiner).toBe("song");
    expect(cache.last()).toBe("song");
  });

  it("lets every joiner share the one retry", async () => {
    const { load, calls } = manualLoad<string>();
    const cache = sharedLoad(TTL, load);
    const starter = cache.get();
    const joiners = [cache.get(), cache.get(), cache.get()];
    calls[0].reject(cancelled());
    await expect(starter).rejects.toThrow();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    calls[1].resolve("song");
    expect(await Promise.all(joiners)).toEqual(["song", "song", "song"]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("does not retry the load a caller started itself", async () => {
    const { load, calls } = manualLoad<string>();
    const cache = sharedLoad(TTL, load);
    const only = cache.get();
    calls[0].reject(new Error("upstream down"));
    await expect(only).rejects.toThrow("upstream down");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("fails a joiner whose own retry fails too", async () => {
    const { load, calls } = manualLoad<string>();
    const cache = sharedLoad(TTL, load);
    const starter = cache.get();
    const joiner = cache.get();
    calls[0].reject(new Error("upstream down"));
    await expect(starter).rejects.toThrow();
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    calls[1].reject(new Error("still down"));
    await expect(joiner).rejects.toThrow("still down");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("starts a fresh load after a failed one", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("blip")).mockResolvedValueOnce("song");
    const cache = sharedLoad(TTL, load);
    await expect(cache.get()).rejects.toThrow("blip");
    expect(await cache.get()).toBe("song");
  });

  it("keeps the last answer for stale fallbacks", async () => {
    const load = vi.fn().mockResolvedValueOnce("old").mockRejectedValueOnce(new Error("down"));
    const cache = sharedLoad(TTL, load);
    expect(cache.last()).toBeNull();
    await cache.get();
    vi.setSystemTime(Date.now() + TTL * 10);
    await expect(cache.get()).rejects.toThrow("down");
    expect(cache.last()).toBe("old");
  });

  it("keeps separate caches apart", async () => {
    const a = sharedLoad(TTL, async () => "a");
    const b = sharedLoad(TTL, async () => "b");
    expect([await a.get(), await b.get()]).toEqual(["a", "b"]);
  });
});
