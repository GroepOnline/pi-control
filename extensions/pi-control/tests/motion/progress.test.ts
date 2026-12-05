/**
 * Motion — begrensde voortgang
 *
 * Voortgang komt uit tijd en is monotoon: laat aankomende frames mogen de meter
 * vertragen, nooit terugzetten.
 */

import { describe, it, expect } from "vitest";
import { progressAt, rampState } from "../../motion/progress";
import { MOTION } from "../../motion/tokens";

const DEFAULTS = {
  durationMs: MOTION.durations.progress,
  easing: MOTION.easing.progress,
};

const ramp = { anchorMs: 1000, durationMs: 400 };

describe("progressAt", () => {
  const state = rampState(ramp, DEFAULTS);

  it("begint op 0 en eindigt exact op 1", () => {
    expect(progressAt(1000, ramp, state)).toBe(0);
    expect(progressAt(1400, ramp, state)).toBeCloseTo(1, 10);
    expect(progressAt(900, ramp, state)).toBe(0);
  });

  it("klemt na het einde", () => {
    expect(progressAt(99_999, ramp, state)).toBeCloseTo(1, 10);
  });

  it("loopt monotoon over de virtuele klok", () => {
    let previous = -1;
    for (let now = 1000; now <= 1400; now += 400 / 240) {
      const value = progressAt(now, ramp, state);
      expect(value).toBeGreaterThanOrEqual(previous - 1e-12);
      expect(value).toBeLessThanOrEqual(1);
      previous = value;
    }
  });

  it("is deterministisch voor dezelfde tijd", () => {
    expect(progressAt(1234, ramp, state)).toBe(progressAt(1234, ramp, state));
  });

  it("ondersteunt een eigen bereik", () => {
    const custom = rampState(
      { anchorMs: 0, durationMs: 100, from: 10, to: 20 },
      DEFAULTS
    );
    expect(
      progressAt(0, { anchorMs: 0, durationMs: 100, from: 10, to: 20 }, custom)
    ).toBe(10);
    expect(
      progressAt(
        100,
        { anchorMs: 0, durationMs: 100, from: 10, to: 20 },
        custom
      )
    ).toBeCloseTo(20, 10);
  });

  it("valt terug op de token-duur bij een onbruikbare duur", () => {
    const broken = rampState({ anchorMs: 0, durationMs: 0 }, DEFAULTS);
    expect(broken.durationMs).toBe(MOTION.durations.progress);
    const negative = rampState({ anchorMs: 0, durationMs: -5 }, DEFAULTS);
    expect(negative.durationMs).toBe(MOTION.durations.progress);
  });

  it("valt terug op de rol-easing wanneer de ramp niet-monotoon is", () => {
    const sprung = rampState(
      { anchorMs: 0, durationMs: 400, easing: "spring" },
      DEFAULTS
    );
    expect(sprung.easing).toBe(MOTION.easing.progress);
    let previous = -1;
    for (let now = 0; now <= 400; now += 40) {
      const value = progressAt(now, { anchorMs: 0, durationMs: 400 }, sprung);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it("normaliseert niet-eindige eindpunten", () => {
    const broken = rampState(
      {
        anchorMs: 0,
        durationMs: 400,
        from: Number.NaN,
        to: Number.POSITIVE_INFINITY,
      },
      DEFAULTS
    );
    expect(broken.from).toBe(0);
    expect(broken.to).toBe(1);
  });

  it("behandelt een omgekeerd bereik als opklimmend", () => {
    const reversed = rampState(
      { anchorMs: 0, durationMs: 100, from: 20, to: 10 },
      DEFAULTS
    );
    expect(reversed.from).toBe(10);
    expect(reversed.to).toBe(20);
    expect(
      progressAt(
        50,
        { anchorMs: 0, durationMs: 100, from: 20, to: 10 },
        reversed
      )
    ).toBeGreaterThan(10);
  });
});
