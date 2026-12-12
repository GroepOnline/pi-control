/**
 * Motion — easing-curves
 *
 * Elke curve is puur: dezelfde input geeft altijd dezelfde output. Deze tests
 * pinnen de randen, de montonie en de amplitude uit de tokens.
 */

import { describe, it, expect } from "vitest";
import {
  clamp01,
  ease,
  easeCubicInOut,
  easeExpoOut,
  easeLinear,
  easeSineInOut,
  easeSpring,
} from "../../motion/easing";
import { MOTION, type EasingName } from "../../motion/tokens";

const ALL: EasingName[] = [
  "linear",
  "sineInOut",
  "cubicInOut",
  "expoOut",
  "spring",
];
const MONOTONE: EasingName[] = ["linear", "sineInOut", "cubicInOut", "expoOut"];

function samples(fn: (t: number) => number, count = 256): number[] {
  return Array.from({ length: count + 1 }, (_, index) => fn(index / count));
}

describe("clamp01", () => {
  it("klemt naar 0..1 en behandelt NaN als 0", () => {
    expect(clamp01(-4)).toBe(0);
    expect(clamp01(0.42)).toBe(0.42);
    expect(clamp01(9)).toBe(1);
    expect(clamp01(Number.NaN)).toBe(0);
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe("easing-curves", () => {
  it("start op 0 en landt exact op 1", () => {
    for (const name of ALL) {
      expect(ease(name, 0)).toBeCloseTo(0, 10);
      expect(ease(name, 1)).toBeCloseTo(1, 10);
    }
  });

  it("is begrensd buiten het bereik", () => {
    for (const name of ALL) {
      expect(ease(name, -2)).toBeCloseTo(0, 10);
      expect(ease(name, 3)).toBeCloseTo(1, 10);
      expect(ease(name, Number.NaN)).toBeCloseTo(0, 10);
    }
  });

  it("loopt monotoon voor voortgangs-curves", () => {
    for (const name of MONOTONE) {
      const values = samples((t) => ease(name, t));
      for (let index = 1; index < values.length; index += 1) {
        expect(values[index]!).toBeGreaterThanOrEqual(
          values[index - 1]! - 1e-12
        );
      }
    }
  });

  it("blijft binnen 0..1 voor voortgangs-curves", () => {
    for (const name of MONOTONE) {
      for (const value of samples((t) => ease(name, t))) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });

  it("houdt de veer-overshoot binnen de amplitude uit de tokens", () => {
    const values = samples(easeSpring, 400);
    const peak = Math.max(...values);
    expect(peak).toBeGreaterThan(1);
    expect(peak - 1).toBeLessThanOrEqual(MOTION.amplitude.overshoot + 1e-9);
  });

  it("settelt de veer voordat de phase eindigt", () => {
    for (const t of [0.9, 0.95, 0.99]) {
      expect(Math.abs(1 - easeSpring(t))).toBeLessThan(0.02);
    }
    expect(easeSpring(1)).toBe(1);
  });

  it("is deterministisch", () => {
    for (const name of ALL) {
      expect(ease(name, 0.371)).toBe(ease(name, 0.371));
    }
    expect(easeSpring(0.2)).toBe(easeSpring(0.2));
  });

  it("verschilt per curve", () => {
    expect(easeLinear(0.25)).toBeCloseTo(0.25, 10);
    expect(easeSineInOut(0.25)).not.toBeCloseTo(0.25, 3);
    expect(easeCubicInOut(0.25)).not.toBeCloseTo(easeLinear(0.25), 3);
    expect(easeExpoOut(0.25)).not.toBeCloseTo(easeLinear(0.25), 3);
  });

  it("valt terug op de token-amplitude bij een onbruikbare overshoot", () => {
    for (const bad of [0, 1, -0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(easeSpring(0.5, bad)).toBe(easeSpring(0.5));
      expect(Number.isFinite(easeSpring(0.5, bad))).toBe(true);
    }
  });

  it("faalt hard op een onbekende curve", () => {
    expect(() => ease("bounce" as EasingName, 0.5)).toThrow(/Onbekende easing/);
    expect(() => ease("toString" as EasingName, 0.5)).toThrow(
      /Onbekende easing/
    );
    expect(() => ease("constructor" as EasingName, 0.5)).toThrow(
      /Onbekende easing/
    );
  });
});
