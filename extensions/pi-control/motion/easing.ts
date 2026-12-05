/**
 * Pure easing-curves. Geen state, geen tijd, geen Math.random(): dezelfde
 * input geeft altijd dezelfde output, dus elke beweging is in een test vast te
 * pinnen.
 */

import { MOTION, type EasingName } from "./tokens";

/** Klem naar 0..1; NaN telt als 0 zodat een kapotte meting geen beweging geeft. */
export function clamp01(value: number): number {
  if (Number.isNaN(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function easeLinear(t: number): number {
  return clamp01(t);
}

export function easeSineInOut(t: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * clamp01(t));
}

export function easeCubicInOut(t: number): number {
  const p = clamp01(t);
  return p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2;
}

export function easeExpoOut(t: number): number {
  const p = clamp01(t);
  return p >= 1 ? 1 : 1 - 2 ** (-10 * p);
}

/**
 * Gedempte veer. De eerste overshoot is exact `MOTION.amplitude.overshoot`,
 * daarna settelt de curve; op t=1 landt hij hard op 1 zodat een renderer nooit
 * op een restwaarde blijft hangen.
 */
export function easeSpring(
  t: number,
  overshoot = MOTION.amplitude.overshoot
): number {
  const p = clamp01(t);
  if (p >= 1) return 1;
  const frequency = 2 * Math.PI;
  // Alleen 0 < amplitude < 1 geeft een eindige curve; anders valt de veer
  // terug op de token.
  const amplitude =
    Number.isFinite(overshoot) && overshoot > 0 && overshoot < 1
      ? overshoot
      : MOTION.amplitude.overshoot;
  // λ = -ln(amplitude) · ω / π maakt de eerste piek exact de amplitude.
  const decay = (-Math.log(amplitude) * frequency) / Math.PI;
  const settle =
    Math.cos(frequency * p) + (decay / frequency) * Math.sin(frequency * p);
  return 1 - Math.exp(-decay * p) * settle;
}

const EASINGS: Record<EasingName, (t: number) => number> = {
  linear: easeLinear,
  sineInOut: easeSineInOut,
  cubicInOut: easeCubicInOut,
  expoOut: easeExpoOut,
  spring: (t) => easeSpring(t),
};

/** Easing bij naam. Onbekende namen falen hard in plaats van stil te vallen. */
export function ease(name: EasingName, t: number): number {
  // Eigen sleutels alleen: "toString" en "constructor" zijn geen curves.
  if (!Object.prototype.hasOwnProperty.call(EASINGS, name)) {
    throw new Error(`Onbekende easing: ${String(name)}`);
  }
  return EASINGS[name](t);
}
