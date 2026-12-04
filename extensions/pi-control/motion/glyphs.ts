/**
 * Sub-cel glyphs — de terminalresolutie die we hebben, gebruiken we.
 *
 * Eén rij tekens is grof; braille geeft 2 dots per cel horizontaal (2x4 per
 * cel), blokken geven achtsten. Daardoor lezen voortgang en beweging als
 * continu in plaats van als stappen.
 */

import { GLYPHS, LAYOUT, MOTION } from "./tokens";

/** Zichtbare breedte in terminalcellen; al onze glyphs zijn één cel breed. */
export function cellWidth(text: string): number {
  return Array.from(text).length;
}

/** Klem naar 0..1 inclusief de bovenrand (phase 1 is hetzelfde als phase 0). */
export function normalisePhase(phase: number): number {
  if (!Number.isFinite(phase) || phase <= 0) return 0;
  if (phase >= 1) return 0;
  return phase;
}

function fraction(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * Maak tekst exact `width` cellen breed: korter wordt aangevuld, langer wordt
 * afgekapt met een ellipsis. Hierdoor verspringt een regel nooit van breedte
 * wanneer de inhoud verandert.
 */
export function fit(text: string, width: number): string {
  if (width <= 0) return "";
  const current = cellWidth(text);
  if (current === width) return text;
  if (current < width) return text + " ".repeat(width - current);
  return (
    Array.from(text)
      .slice(0, width - 1)
      .join("") + GLYPHS.ellipsis
  );
}

/** Phase 0..1 uit verstreken tijd sinds een anker, gewrapt per periode. */
export function phaseOf(
  nowMs: number,
  anchorMs: number,
  periodMs: number
): number {
  if (!Number.isFinite(periodMs) || periodMs <= 0) return 0;
  const elapsed = nowMs - anchorMs;
  if (!Number.isFinite(elapsed)) return 0;
  const wrapped = ((elapsed % periodMs) + periodMs) % periodMs;
  return wrapped / periodMs;
}

/**
 * Voortgangsbalk met braille: elke cel heeft twee dots horizontaal, dus
 * `cells * 2` tussenstanden in plaats van `cells`. Een half gevulde cel is een
 * linker kolom (`⡇`), een volle cel `⣿`.
 */
export function brailleBar(
  progress: number,
  cells: number = LAYOUT.meter
): string {
  if (cells <= 0) return "";
  const dots = Math.round(fraction(progress) * cells * 2);
  const full = Math.floor(dots / 2);
  const half = dots % 2;
  const empty = Math.max(0, cells - full - half);
  return (
    GLYPHS.braille.full.repeat(full) +
    (half === 1 ? GLYPHS.braille.left : "") +
    GLYPHS.braille.empty.repeat(empty)
  );
}

/**
 * Onbepaalde voortgang: één braille-parel reist over de meter en sleept een
 * korte staart mee. Zelfde breedte als `brailleBar`, dus een overgang van
 * onbepaald naar begrensd verschuift de rest van de regel niet.
 */
export function travellingPulse(
  phase: number,
  cells: number = LAYOUT.meter,
  trail: number = MOTION.amplitude.trail
): string {
  if (cells <= 0) return "";
  const head = Math.floor(normalisePhase(phase) * cells) % cells;
  let out = "";
  for (let column = 0; column < cells; column += 1) {
    const behind = (head - column + cells) % cells;
    if (behind === 0) out += GLYPHS.braille.bead;
    else if (behind === 1) out += GLYPHS.braille.dim;
    else if (behind <= trail) out += GLYPHS.braille.faint;
    else out += GLYPHS.braille.empty;
  }
  return out;
}

/**
 * Verstreken tijd als vaste kolom: `  0s` … `999s`. De breedte verandert nooit
 * en de waarde is geklemd, zodat een langere sessie de regel niet oprekt.
 */
export function formatElapsed(
  elapsedMs: number,
  width: number = LAYOUT.elapsed
): string {
  const safe = Number.isFinite(elapsedMs) ? Math.floor(elapsedMs / 1000) : 0;
  const seconds = Math.max(0, Math.min(999, safe));
  return `${seconds}s`.padStart(width, " ").slice(-width);
}
