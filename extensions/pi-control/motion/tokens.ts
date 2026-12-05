/**
 * Motion design tokens — één bron voor cadans, duur, easing en glyph-resolutie.
 *
 * Renderers kiezen een token bij naam. Een los getal in een renderer is een bug:
 * dan dwaalt de cadans per widget af en gaat beweging steppen in plaats van
 * stromen.
 */

export type EasingName =
  "linear" | "sineInOut" | "cubicInOut" | "expoOut" | "spring";

export interface MotionTokens {
  /** Eén cadans voor elke surface. */
  cadence: {
    /** Standaard frames per seconde voor een bewegende surface. */
    defaultHz: number;
    /** Bovengrens: sneller leest niet als vloeiender, alleen als drukker. */
    maxHz: number;
    /** Ondergrens: langzamer leest niet meer als beweging. */
    minHz: number;
  };
  /** Periode (ms) per bewegingsrol: één ronde van de phase. */
  periods: {
    /** Onbepaalde voortgang: het pulse-glyph reist over de meter. */
    travel: number;
    /** Laatste correctie voordat een surface stilvalt. */
    settle: number;
  };
  /** Duur (ms) van begrensde overgangen. */
  durations: {
    enter: number;
    progress: number;
    settle: number;
  };
  /** Easing per rol; lees de naam, niet de curve. */
  easing: {
    enter: EasingName;
    progress: EasingName;
    settle: EasingName;
  };
  /** Amplitude: hoeveel beweging er in een phase zit. */
  amplitude: {
    /** Cellen staart achter de reizende parel. */
    trail: number;
    /** Maximale overshoot van de spring-curve. */
    overshoot: number;
  };
}

export const MOTION: MotionTokens = {
  cadence: {
    defaultHz: 12,
    maxHz: 30,
    minHz: 4,
  },
  periods: {
    travel: 1200,
    settle: 240,
  },
  durations: {
    enter: 120,
    progress: 400,
    settle: 240,
  },
  easing: {
    enter: "expoOut",
    progress: "cubicInOut",
    settle: "sineInOut",
  },
  amplitude: {
    trail: 3,
    overshoot: 0.07,
  },
};

/**
 * Glyphs. Elke teken is één terminalcel breed, zodat een meter nooit van
 * breedte verspringt wanneer de vulling verandert.
 */
export const GLYPHS = {
  braille: {
    empty: " ",
    /** Linkerkolom vol: halve cel, dus 2 dots per cel horizontale resolutie. */
    left: "⡇",
    /** Alle 8 dots: volle cel. */
    full: "⣿",
    /** De reizende parel en zijn staart. */
    bead: "⠿",
    dim: "⠢",
    faint: "⠂",
  },
  // "…" is EAW Ambiguous: één cel in Latin-profielen, twee in CJK-profielen.
  // De vaste-breedte-garantie gaat uit van het eerste; CJK-terminals kunnen
  // afwijken.
  ellipsis: "…",
} as const;

/**
 * Vaste kolombreedtes van de statusregel. De meterkolom is even breed voor
 * onbepaalde activiteit (reizende parel) en begrensde voortgang (vulling),
 * zodat de regel niet verspringt wanneer een fase overgaat.
 */
export const LAYOUT = {
  label: 8,
  meter: 12,
  message: 34,
  elapsed: 4,
  gap: " ",
};

/** Totale zichtbare breedte van elke statusregel. */
export const STATUS_WIDTH =
  LAYOUT.label + LAYOUT.meter + LAYOUT.message + LAYOUT.elapsed + 3;
