/**
 * Begrensde voortgang op tijd, niet op frames.
 *
 * `progressAt` is puur: dezelfde virtuele tijd geeft altijd dezelfde waarde.
 * De uitkomst is monotoon en geklemd tussen `from` en `to`, zodat een meter
 * nooit terugloopt wanneer een frame laat aankomt.
 */

import { ease, clamp01 } from "./easing";
import type { EasingName } from "./tokens";

export interface Ramp {
  /** Startpunt op de wandklok (ms). */
  anchorMs: number;
  /** Duur van de ramp (ms); 0 of negatief valt terug op het token. */
  durationMs: number;
  from?: number;
  to?: number;
  easing?: EasingName;
}

export interface RampState {
  durationMs: number;
  from: number;
  to: number;
  easing: EasingName;
}

/** Normaliseer een ramp één keer, zodat elke frame-render hetzelfde leest. */
export function rampState(
  ramp: Ramp,
  defaults: { durationMs: number; easing: EasingName }
): RampState {
  const from =
    typeof ramp.from === "number" && Number.isFinite(ramp.from) ? ramp.from : 0;
  const to =
    typeof ramp.to === "number" && Number.isFinite(ramp.to) ? ramp.to : 1;
  const durationMs =
    Number.isFinite(ramp.durationMs) && ramp.durationMs > 0
      ? ramp.durationMs
      : defaults.durationMs;
  return {
    durationMs,
    from: Math.min(from, to),
    to: Math.max(from, to),
    // Begrensde voortgang loopt monotoon; spring mag terugveren en valt daarom
    // terug op de rol-default.
    easing:
      ramp.easing === undefined || ramp.easing === "spring"
        ? defaults.easing
        : ramp.easing,
  };
}

/** Voortgang 0..1 (of tussen `from` en `to`) op tijdstip `nowMs`. */
export function progressAt(
  nowMs: number,
  ramp: Ramp,
  state: RampState
): number {
  const elapsed = nowMs - ramp.anchorMs;
  if (!Number.isFinite(elapsed) || elapsed <= 0) return state.from;
  const t = clamp01(elapsed / state.durationMs);
  const value = state.from + (state.to - state.from) * ease(state.easing, t);
  return Math.min(state.to, Math.max(state.from, value));
}
