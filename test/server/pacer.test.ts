// the call pacer (src/server/pacer.ts) on a fake clock.
import { describe, expect, it } from "vitest";
import { createPacer, PacerBusy, type Clock } from "../../src/server/pacer";

/** a clock whose sleeps move time forward at once, recording each. */
function fakeClock(start = 1_000_000): Clock & { slept: number[] } {
  let now = start;
  const slept: number[] = [];
  return {
    slept,
    now: () => now,
    sleep: async (ms) => {
      slept.push(ms);
      now += ms;
    },
  };
}

describe("createPacer", () => {
  it("lets the first call go at once and spaces the rest a gap apart", async () => {
    const clock = fakeClock();
    const pacer = createPacer(1000, clock);
    await pacer.slot(5000);
    await pacer.slot(5000);
    await pacer.slot(5000);
    expect(clock.slept).toEqual([1000, 1000]);
  });

  it("does not wait when the gap has already passed", async () => {
    const clock = fakeClock();
    const pacer = createPacer(1000, clock);
    await pacer.slot(5000);
    await clock.sleep(1500);
    await pacer.slot(5000);
    expect(clock.slept).toEqual([1500]);
  });

  it("books slots in order for calls that arrive together", async () => {
    const clock = fakeClock();
    // a clock whose sleeps never end on their own, so the bookings are all made first.
    const waits: number[] = [];
    const stuck: Clock = { now: clock.now, sleep: (ms) => (waits.push(ms), new Promise(() => {})) };
    const pacer = createPacer(1000, stuck);
    void pacer.slot(5000);
    void pacer.slot(5000);
    void pacer.slot(5000);
    await Promise.resolve();
    expect(waits).toEqual([1000, 2000]);
  });

  it("turns away a call that would wait too long, booking nothing", async () => {
    const clock = fakeClock();
    const pacer = createPacer(1000, clock);
    await pacer.slot(5000);
    await expect(pacer.slot(500)).rejects.toBeInstanceOf(PacerBusy);
    // the refused call took no slot: the next still waits one gap.
    await pacer.slot(5000);
    expect(clock.slept).toEqual([1000]);
  });

  it("holds every call until a reset, keeping the later of two holds", async () => {
    const clock = fakeClock();
    const pacer = createPacer(1000, clock);
    pacer.holdUntil(clock.now() + 3000);
    pacer.holdUntil(clock.now() + 2000);
    await pacer.slot(5000);
    expect(clock.slept).toEqual([3000]);
    await expect(createPacerHeld(clock, 9000).slot(5000)).rejects.toThrow("would wait 9s for a free slot");
  });
});

function createPacerHeld(clock: Clock, ms: number) {
  const pacer = createPacer(1000, clock);
  pacer.holdUntil(clock.now() + ms);
  return pacer;
}
