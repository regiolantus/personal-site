// spaces out calls to an api that asks for at most one call per `gapMs`, and
// holds them back while the api says its window is spent. per worker isolate:
// isolates do not share memory, so each paces its own calls.

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** a call that would have waited longer than its caller allows. */
export class PacerBusy extends Error {
  constructor(readonly waitMs: number) {
    super(`would wait ${Math.ceil(waitMs / 1000)}s for a free slot`);
  }
}

export interface Pacer {
  /**
   * resolves when the next call may start, and books that slot. rejects with
   * PacerBusy, booking nothing, when that is more than `maxWaitMs` away.
   */
  slot(maxWaitMs: number): Promise<void>;
  /** no call starts before `untilMs` (epoch ms); an earlier hold is kept if later. */
  holdUntil(untilMs: number): void;
}

export function createPacer(gapMs: number, clock: Clock = realClock): Pacer {
  // the earliest time the next call may start.
  let next = 0;
  return {
    async slot(maxWaitMs) {
      const now = clock.now();
      const start = Math.max(now, next);
      if (start - now > maxWaitMs) throw new PacerBusy(start - now);
      next = start + gapMs;
      if (start > now) await clock.sleep(start - now);
    },
    holdUntil(untilMs) {
      next = Math.max(next, untilMs);
    },
  };
}
