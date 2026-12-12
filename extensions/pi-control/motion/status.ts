/**
 * StatusSurface — de enige plek waar de extensie de statusregel tekent.
 *
 * Eén layout voor elk bericht: labelkolom, meterkolom (12 cellen), berichtkolom
 * en een vaste tijdkolom. Omdat elke kolom zijn breedte houdt, verschuift de
 * regel niet wanneer een surface van onbepaald naar begrensd gaat of wanneer de
 * tekst langer wordt.
 *
 * Surfaces stapelen op owner: de laatst gezette owner staat boven. Zodra de
 * bovenste verdwijnt, valt de regel terug op de vorige; is er niets meer, dan
 * wordt de regel leeggemaakt. Stilstand kost niets: geen lease, geen frame,
 * geen `setStatus`-aanroep bij een gelijk beeld.
 */

import { MotionClock, motionClock } from "./clock";
import {
  brailleBar,
  fit,
  formatElapsed,
  phaseOf,
  travellingPulse,
} from "./glyphs";
import { progressAt, rampState, type Ramp, type RampState } from "./progress";
import { LAYOUT, MOTION } from "./tokens";

export interface StatusHost {
  setStatus(key: string, text: string | undefined): void;
}

export interface StatusView {
  label: string;
  message: string;
  /** 0..1 begrensde voortgang; undefined = onbepaald of statisch. */
  progress?: number;
  /** Phase 0..1 van het reizende pulse-glyph. */
  phase?: number;
  /** Verstreken tijd in ms; undefined = geen teller. */
  elapsedMs?: number;
}

interface SurfaceEntry {
  view: StatusView;
  release?: () => void;
}

/** Teken één statusregel van vaste breedte. Puur: geen klok, geen state. */
export function renderStatus(view: StatusView): string {
  const meter =
    view.progress !== undefined
      ? brailleBar(view.progress, LAYOUT.meter)
      : view.phase !== undefined
        ? travellingPulse(view.phase, LAYOUT.meter)
        : " ".repeat(LAYOUT.meter);
  const elapsed =
    view.elapsedMs === undefined
      ? " ".repeat(LAYOUT.elapsed)
      : formatElapsed(view.elapsedMs, LAYOUT.elapsed);
  return [
    fit(view.label, LAYOUT.label),
    meter,
    fit(view.message, LAYOUT.message),
    elapsed,
  ].join(LAYOUT.gap);
}

let nextSurfaceId = 0;

export class StatusSurface {
  #host: StatusHost;
  #clock: MotionClock;
  #key: string;
  // Twee surfaces op dezelfde klok en key mogen elkaars lease nooit vervangen.
  #leasePrefix: string;
  #entries = new Map<string, SurfaceEntry>();
  #lastText: string | undefined;

  constructor(
    host: StatusHost,
    options: { clock?: MotionClock; key?: string } = {}
  ) {
    this.#host = host;
    this.#clock = options.clock ?? motionClock;
    this.#key = options.key ?? "pi-control";
    this.#leasePrefix = `${this.#key}#${(nextSurfaceId += 1)}`;
  }

  get owners(): string[] {
    return [...this.#entries.keys()];
  }

  get top(): StatusView | null {
    return this.#lastEntry()?.view ?? null;
  }

  /** Laatst getekende regel; leeg wanneer de surface in rust is. */
  get text(): string {
    return this.#lastText ?? "";
  }

  /** Statische status of begrensde voortgang; geen frames, alleen bij wijziging. */
  set(owner: string, view: StatusView): void {
    this.#entries.get(owner)?.release?.();
    // Opnieuw zetten brengt de owner naar boven.
    this.#entries.delete(owner);
    this.#entries.set(owner, { view });
    this.#render();
  }

  /** Onbepaalde activiteit: leent frames tot `clear(owner)`. */
  activity(
    owner: string,
    view: Omit<StatusView, "phase" | "elapsedMs"> & { startedAt?: number }
  ): void {
    this.#entries.get(owner)?.release?.();
    this.#entries.delete(owner);

    const anchor = view.startedAt ?? this.#clock.now();
    const entry: SurfaceEntry = {
      view: {
        label: view.label,
        message: view.message,
        progress: view.progress,
        phase: 0,
        elapsedMs: 0,
      },
    };
    entry.release = this.#clock.lease({
      id: `${this.#leasePrefix}:${owner}`,
      render: (now) => {
        if (!this.#entries.has(owner)) return;
        entry.view = {
          ...entry.view,
          phase: phaseOf(now, anchor, MOTION.periods.travel),
          elapsedMs: now - anchor,
        };
        this.#render();
      },
    });

    this.#entries.set(owner, entry);
    this.#render();
  }

  /**
   * Begrensde voortgang: de meter loopt in `MOTION.durations.progress` naar
   * `progress`, blijft `holdMs` staan en ruimt zichzelf daarna op.
   */
  ramp(
    owner: string,
    options: {
      label: string;
      message: string;
      progress: number;
      durationMs?: number;
      holdMs?: number;
    }
  ): void {
    this.#entries.get(owner)?.release?.();
    this.#entries.delete(owner);

    const target = Number.isFinite(options.progress)
      ? Math.min(1, Math.max(0, options.progress))
      : 0;
    const spec: Ramp = {
      anchorMs: this.#clock.now(),
      durationMs: options.durationMs ?? MOTION.durations.progress,
      from: 0,
      to: target,
    };
    const state: RampState = rampState(spec, {
      durationMs: MOTION.durations.progress,
      easing: MOTION.easing.progress,
    });
    const holdMs = Math.max(
      0,
      Number.isFinite(options.holdMs)
        ? (options.holdMs ?? 0)
        : MOTION.durations.settle
    );

    const entry: SurfaceEntry = {
      view: { label: options.label, message: options.message, progress: 0 },
    };
    entry.release = this.#clock.lease({
      id: `${this.#leasePrefix}:${owner}`,
      render: (now) => {
        if (!this.#entries.has(owner)) return;
        entry.view = { ...entry.view, progress: progressAt(now, spec, state) };
        this.#render();
        if (now - spec.anchorMs >= state.durationMs + holdMs) this.clear(owner);
      },
    });

    this.#entries.set(owner, entry);
    this.#render();
  }

  clear(owner: string): void {
    const entry = this.#entries.get(owner);
    if (!entry) return;
    entry.release?.();
    this.#entries.delete(owner);
    this.#render();
  }

  clearAll(): void {
    for (const entry of this.#entries.values()) entry.release?.();
    this.#entries.clear();
    this.#render();
  }

  get host(): StatusHost {
    return this.#host;
  }

  /** Alle frames terug en de regel leeg; de surface is daarna herbruikbaar. */
  dispose(): void {
    this.clearAll();
  }

  #lastEntry(): SurfaceEntry | undefined {
    let last: SurfaceEntry | undefined;
    for (const entry of this.#entries.values()) last = entry;
    return last;
  }

  #render(): void {
    const view = this.top;
    const text = view ? renderStatus(view) : undefined;
    if (text === this.#lastText) return;
    this.#lastText = text;
    this.#host.setStatus(this.#key, text);
  }
}

const surfaces = new WeakMap<StatusHost, StatusSurface>();
const live = new Set<StatusSurface>();

/**
 * De surface voor deze host. Geeft null wanneer de host geen statusregel heeft,
 * zodat een kale context geen crash geeft.
 */
export function statusSurfaceFor(
  host: StatusHost | null | undefined
): StatusSurface | null {
  if (!host || typeof host.setStatus !== "function") return null;
  let surface = surfaces.get(host);
  if (!surface) {
    surface = new StatusSurface(host);
    surfaces.set(host, surface);
    live.add(surface);
  }
  return surface;
}

/** Alle surfaces leegmaken en de klok stilzetten (session shutdown en tests). */
export function resetMotion(): void {
  for (const surface of live) {
    surfaces.delete(surface.host);
    surface.dispose();
  }
  live.clear();
  motionClock.stop();
}
