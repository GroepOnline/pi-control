/**
 * Motion — de klok
 *
 * Eén timer voor alle surfaces, phase uit verstreken tijd, en stilte zodra er
 * niets meer tekenen valt.
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import { MotionClock, frameIntervalMs } from "../../motion/clock";
import { MOTION } from "../../motion/tokens";

interface Pending {
  callback: () => void;
  at: number;
}

function virtualClock(onError?: (error: unknown, leaseId: string) => void) {
  let now = 0;
  const pending: Pending[] = [];
  const clock = new MotionClock({
    now: () => now,
    onError,
    schedule: (callback, delayMs) => {
      const handle: Pending = { callback, at: now + delayMs };
      pending.push(handle);
      return handle;
    },
    cancel: (handle) => {
      const index = pending.indexOf(handle as Pending);
      if (index >= 0) pending.splice(index, 1);
    },
  });
  return {
    clock,
    pending,
    advance(ms: number) {
      now += ms;
      return now;
    },
    get now() {
      return now;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("frameIntervalMs", () => {
  it("klemt de cadans tussen de tokens", () => {
    expect(frameIntervalMs(undefined)).toBe(
      Math.round(1000 / MOTION.cadence.defaultHz)
    );
    expect(frameIntervalMs(1000)).toBe(Math.round(1000 / MOTION.cadence.maxHz));
    expect(frameIntervalMs(0.1)).toBe(Math.round(1000 / MOTION.cadence.minHz));
    expect(frameIntervalMs(Number.NaN)).toBe(
      Math.round(1000 / MOTION.cadence.defaultHz)
    );
  });
});

describe("MotionClock", () => {
  it("plant één timer voor meerdere leases", () => {
    const { clock, pending } = virtualClock();
    const first = vi.fn();
    const second = vi.fn();

    clock.lease({ id: "a", render: first });
    clock.lease({ id: "b", render: second });

    expect(pending).toHaveLength(1);
    expect(clock.size).toBe(2);
    expect(clock.idle).toBe(false);
  });

  it("rendert elke lease met de wandklok-tijd van dat frame", () => {
    const { clock, advance } = virtualClock();
    const first = vi.fn();
    const second = vi.fn();
    clock.lease({ id: "a", render: first });
    clock.lease({ id: "b", render: second });

    const now = advance(frameIntervalMs());
    clock.tick(now);

    expect(first).toHaveBeenCalledWith(now);
    expect(second).toHaveBeenCalledWith(now);
  });

  it("rendert niet wanneer de tijd niet is opgeschoten", () => {
    const { clock, advance } = virtualClock();
    const render = vi.fn();
    clock.lease({ id: "a", render });
    advance(frameIntervalMs());
    clock.tick();
    render.mockClear();

    clock.tick();
    expect(render).not.toHaveBeenCalled();
  });

  it("laat een traag frame de phase inhalen in plaats van stappen tellen", () => {
    const { clock, advance } = virtualClock();
    const renders: number[] = [];
    clock.lease({ id: "a", render: (now) => renders.push(now) });

    // Drie cadans-periodes in één keer: de renderer krijgt de nieuwe tijd,
    // dus de phase is drie stappen opgeschoven zonder drie frames.
    const late = advance(frameIntervalMs() * 3);
    clock.tick(late);

    expect(renders).toEqual([late]);
  });

  it("houdt de cadans van de overgebleven lease na release", () => {
    const { clock, pending, advance } = virtualClock();
    const first = vi.fn();
    const second = vi.fn();
    const releaseFirst = clock.lease({ id: "a", render: first });
    clock.lease({ id: "b", render: second });

    releaseFirst();
    expect(clock.leaseIds).toEqual(["b"]);
    expect(pending).toHaveLength(1);

    advance(frameIntervalMs());
    clock.tick();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("valt stil zonder leases: geen timer, geen frames", () => {
    const { clock, pending, advance } = virtualClock();
    const render = vi.fn();
    const release = clock.lease({ id: "a", render });
    expect(pending).toHaveLength(1);

    release();
    expect(clock.idle).toBe(true);
    expect(pending).toHaveLength(0);

    advance(10_000);
    clock.tick();
    expect(render).not.toHaveBeenCalled();
  });

  it("vervangt een lease met dezelfde id", () => {
    const { clock } = virtualClock();
    const first = vi.fn();
    const second = vi.fn();
    clock.lease({ id: "a", render: first });
    clock.lease({ id: "a", render: second });

    expect(clock.size).toBe(1);
    clock.tick(frameIntervalMs());
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("laat een vervangen lease staan bij een verouderde release", () => {
    const { clock } = virtualClock();
    const first = vi.fn();
    const second = vi.fn();
    const releaseFirst = clock.lease({ id: "a", render: first });
    clock.lease({ id: "a", render: second });

    releaseFirst();
    expect(clock.size).toBe(1);
    clock.tick(frameIntervalMs());
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("blijft frames plannen wanneer de foutmelder zelf faalt", () => {
    const { clock, pending, advance } = virtualClock(() => {
      throw new Error("reporting failed");
    });
    const render = vi.fn();
    clock.lease({ id: "kapot", render: () => { throw new Error("render failed"); } });
    clock.lease({ id: "gezond", render });

    clock.tick(advance(frameIntervalMs()));

    expect(render).toHaveBeenCalledTimes(1);
    expect(pending).toHaveLength(1);
  });

  it("meldt een render-fout een keer per lease via onError", () => {
    const onError = vi.fn();
    const clock = new MotionClock({ now: () => 0, onError });
    clock.lease({
      id: "kapot",
      render: () => {
        throw new Error("kapot");
      },
    });

    const interval = frameIntervalMs();
    clock.tick(interval);
    clock.tick(interval * 2);
    clock.stop();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0]![0]).toBeInstanceOf(Error);
    expect(onError.mock.calls[0]![1]).toBe("kapot");
  });

  it("laat een kapotte surface de andere leases niet stoppen", () => {
    const { clock, pending, advance } = virtualClock();
    const healthy = vi.fn();
    clock.lease({
      id: "kapot",
      render: () => {
        throw new Error("render faalde");
      },
    });
    clock.lease({ id: "gezond", render: healthy });

    advance(frameIntervalMs());
    expect(() => clock.tick()).not.toThrow();
    expect(healthy).toHaveBeenCalledTimes(1);
    expect(pending).toHaveLength(1);
  });

  it("tolt niet rond wanneer een frame langer duurt dan de cadans", () => {
    let now = 0;
    const pending: Pending[] = [];
    const clock = new MotionClock({
      now: () => now,
      schedule: (callback, delayMs) => {
        const handle: Pending = { callback, at: now + delayMs };
        pending.push(handle);
        return handle;
      },
      cancel: (handle) => {
        const index = pending.indexOf(handle as Pending);
        if (index >= 0) pending.splice(index, 1);
      },
    });

    const release = clock.lease({
      id: "traag",
      render: () => {
        now += 500;
      },
    });

    now += frameIntervalMs();
    clock.tick();
    expect(pending).toHaveLength(1);
    expect(pending[0]!.at - now).toBeGreaterThanOrEqual(1);

    release();
  });

  it("stopt alle leases met stop()", () => {
    const { clock, pending } = virtualClock();
    clock.lease({ id: "a", render: vi.fn() });
    clock.lease({ id: "b", render: vi.fn() });

    clock.stop();
    expect(clock.idle).toBe(true);
    expect(pending).toHaveLength(0);
  });

  it("houdt het proces niet open en tikt op echte tijd", () => {
    vi.useFakeTimers();
    const scheduled = vi.spyOn(globalThis, "setTimeout");
    const clock = new MotionClock();
    const render = vi.fn();
    const release = clock.lease({ id: "a", render });

    expect(vi.getTimerCount()).toBe(1);
    const handle = scheduled.mock.results[0]?.value as NodeJS.Timeout;
    expect(handle.hasRef()).toBe(false);
    vi.advanceTimersByTime(frameIntervalMs());
    expect(render).toHaveBeenCalledTimes(1);

    release();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(frameIntervalMs() * 5);
    expect(render).toHaveBeenCalledTimes(1);
  });
});
