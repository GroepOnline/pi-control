/**
 * Motion layer — één klok, één set tokens, sub-cel rendering.
 *
 * Gebruik in een surface:
 *   const surface = statusSurfaceFor(ctx.ui);
 *   surface?.activity("compact", { label: "compact", message: "Sessie compacteren" });
 *   …
 *   surface?.clear("compact");
 *
 * Nooit zelf een timer starten; leen frames van de klok via de surface.
 */

export { MotionClock, frameIntervalMs, motionClock } from "./clock";
export type { MotionClockOptions, MotionLeaseRequest } from "./clock";
export {
  clamp01,
  ease,
  easeCubicInOut,
  easeExpoOut,
  easeLinear,
  easeSineInOut,
  easeSpring,
} from "./easing";
export {
  brailleBar,
  cellWidth,
  fit,
  formatElapsed,
  normalisePhase,
  phaseOf,
  travellingPulse,
} from "./glyphs";
export { progressAt, rampState, type Ramp, type RampState } from "./progress";
export {
  renderStatus,
  resetMotion,
  StatusSurface,
  statusSurfaceFor,
  type StatusHost,
  type StatusView,
} from "./status";
export {
  GLYPHS,
  LAYOUT,
  MOTION,
  STATUS_WIDTH,
  type EasingName,
  type MotionTokens,
} from "./tokens";
