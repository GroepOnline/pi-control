/**
 * Motion — sub-cel glyphs
 *
 * De resolutie-claims zijn meetbaar: braille geeft twee tussenstanden per cel,
 * blokken acht, en een regel van vaste breedte verspringt nooit.
 */

import { describe, it, expect } from "vitest";
import {
  brailleBar,
  cellWidth,
  fit,
  formatElapsed,
  normalisePhase,
  phaseOf,
  travellingPulse,
} from "../../motion/glyphs";
import { GLYPHS, LAYOUT, MOTION, STATUS_WIDTH } from "../../motion/tokens";

/** Aantal gevulde braille-punten in een balk. */
function brailleDots(bar: string): number {
  return Array.from(bar).reduce((sum, glyph) => {
    if (glyph === GLYPHS.braille.full) return sum + 2;
    if (glyph === GLYPHS.braille.left) return sum + 1;
    return sum;
  }, 0);
}

describe("cellWidth en fit", () => {
  it("telt glyphs, niet bytes", () => {
    expect(cellWidth("abc")).toBe(3);
    expect(cellWidth("⣿⣿")).toBe(2);
    expect(cellWidth("")).toBe(0);
  });

  it("geeft altijd exact de gevraagde breedte", () => {
    for (const text of ["", "kort", "een veel te lange zin voor de kolom"]) {
      expect(cellWidth(fit(text, LAYOUT.message))).toBe(LAYOUT.message);
    }
  });

  it("kapt af met een ellipsis en vult aan met spaties", () => {
    const short = fit("ab", 4);
    expect(short).toBe("ab  ");
    const long = fit("abcdef", 4);
    expect(long).toBe("abc" + GLYPHS.ellipsis);
    expect(cellWidth(long)).toBe(4);
  });

  it("levert een lege string bij breedte 0", () => {
    expect(fit("abc", 0)).toBe("");
  });
});

describe("phaseOf", () => {
  it("wrapt per periode en anker op verstreken tijd", () => {
    expect(phaseOf(0, 0, 1000)).toBe(0);
    expect(phaseOf(250, 0, 1000)).toBeCloseTo(0.25, 10);
    expect(phaseOf(1000, 0, 1000)).toBeCloseTo(0, 10);
    expect(phaseOf(1250, 1000, 1000)).toBeCloseTo(0.25, 10);
  });

  it("wrapt ook voor tijd vóór het anker", () => {
    expect(phaseOf(-250, 0, 1000)).toBeCloseTo(0.75, 10);
  });

  it("valt terug op 0 bij een onbruikbare periode", () => {
    expect(phaseOf(500, 0, 0)).toBe(0);
    expect(phaseOf(500, 0, -10)).toBe(0);
    expect(phaseOf(Number.NaN, 0, 1000)).toBe(0);
  });

  it("normaliseert phase 1 naar 0", () => {
    expect(normalisePhase(1)).toBe(0);
    expect(normalisePhase(1.25)).toBe(0);
    expect(normalisePhase(-0.5)).toBe(0);
    expect(normalisePhase(0.5)).toBe(0.5);
  });
});

describe("brailleBar", () => {
  it("begint leeg en eindigt vol", () => {
    expect(brailleBar(0)).toBe(" ".repeat(LAYOUT.meter));
    expect(brailleBar(1)).toBe(GLYPHS.braille.full.repeat(LAYOUT.meter));
  });

  it("houdt de breedte vast op elke stand", () => {
    for (let step = 0; step <= 80; step += 1) {
      expect(cellWidth(brailleBar(step / 80))).toBe(LAYOUT.meter);
    }
  });

  it("heeft twee tussenstanden per cel", () => {
    const states = new Set<string>();
    for (let step = 0; step <= LAYOUT.meter * 2; step += 1) {
      states.add(brailleBar(step / (LAYOUT.meter * 2)));
    }
    expect(states.size).toBe(LAYOUT.meter * 2 + 1);
  });

  it("loopt monotoon in gevulde dots", () => {
    let previous = -1;
    for (let step = 0; step <= 120; step += 1) {
      const dots = brailleDots(brailleBar(step / 120));
      expect(dots).toBeGreaterThanOrEqual(previous);
      previous = dots;
    }
  });

  it("rendert een halve cel als één dot-kolom", () => {
    expect(brailleBar(1 / (LAYOUT.meter * 2))).toBe(
      GLYPHS.braille.left + " ".repeat(LAYOUT.meter - 1)
    );
  });
});

describe("travellingPulse", () => {
  it("toont precies één parel en houdt de breedte vast", () => {
    for (let step = 0; step < 40; step += 1) {
      const pulse = travellingPulse(step / 40);
      expect(cellWidth(pulse)).toBe(LAYOUT.meter);
      expect(
        Array.from(pulse).filter((glyph) => glyph === GLYPHS.braille.bead)
      ).toHaveLength(1);
    }
  });

  it("beweegt met hooguit één cel per frame bij de standaardcadans", () => {
    const frameMs = 1000 / MOTION.cadence.defaultHz;
    const period = MOTION.periods.travel;
    const head = (phase: number) =>
      Array.from(travellingPulse(phase)).indexOf(GLYPHS.braille.bead);

    let previous = head(0);
    for (let now = frameMs; now <= period; now += frameMs) {
      const current = head(phaseOf(now, 0, period));
      const delta = Math.min(
        Math.abs(current - previous),
        LAYOUT.meter - Math.abs(current - previous)
      );
      expect(delta).toBeLessThanOrEqual(1);
      previous = current;
    }
  });

  it("wrapt: phase 1 tekent hetzelfde als phase 0", () => {
    expect(travellingPulse(1)).toBe(travellingPulse(0));
  });

  it("volgt de tijd en niet het aantal frames", () => {
    const period = MOTION.periods.travel;
    // Eén laat frame halverwege de periode zet de parel halverwege de meter,
    // ook al was dit pas het tweede frame.
    expect(travellingPulse(phaseOf(period / 2, 0, period))).toBe(
      travellingPulse(0.5)
    );
  });
});

describe("formatElapsed", () => {
  it("houdt een vaste kolombreedte", () => {
    for (const ms of [0, 999, 12_400, 59_999, 999_000, 5_000_000]) {
      expect(cellWidth(formatElapsed(ms))).toBe(LAYOUT.elapsed);
    }
    expect(formatElapsed(0)).toBe("  0s");
    expect(formatElapsed(12_400)).toBe(" 12s");
  });

  it("klemt op 999s en behandelt NaN als 0", () => {
    expect(formatElapsed(5_000_000)).toBe("999s");
    expect(formatElapsed(Number.NaN)).toBe("  0s");
    expect(formatElapsed(-1000)).toBe("  0s");
  });
});

describe("statusbreedte", () => {
  it("past de layout exact op de tokenbreedte", () => {
    expect(STATUS_WIDTH).toBe(
      LAYOUT.label + LAYOUT.meter + LAYOUT.message + LAYOUT.elapsed + 3
    );
  });
});
