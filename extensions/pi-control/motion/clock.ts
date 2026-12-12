/**
 * MotionClock — de enige klok van de extensie.
 *
 * Eén scheduler, één cadansbeleid. Een surface leent frames (`lease`) en geeft
 * ze terug (`release`); de klok plant hooguit één timer en stopt volledig zodra
 * er niets meer tekenen valt. De phase van een beweging komt uit verstreken
 * tijd, nooit uit het aantal frames: een traag frame springt naar de juiste
 * phase in plaats van achter de klok aan te hikken.
 */

import { MOTION } from "./tokens";

export interface MotionLeaseRequest {
  /** Stabiel per surface; een tweede lease met dezelfde id vervangt de eerste. */
  id: string;
  /** Aangeroepen met de wandklok-tijd van dat frame. */
  render: (now: number) => void;
  /** Gewenste cadans; wordt geklemd tussen minHz en maxHz. */
  hz?: number;
}

export interface MotionClockOptions {
  /** Injecteerbaar voor tests; standaard de wandklok. */
  now?: () => number;
  schedule?: (callback: () => void, delayMs: number) => unknown;
  cancel?: (handle: unknown) => void;
  /** Eén melding per kapotte lease; daarna zwijgt de klok over die lease. */
  onError?: (error: unknown, leaseId: string) => void;
}

interface Lease {
  id: string;
  render: (now: number) => void;
  intervalMs: number;
  nextAt: number;
  hasFailed?: boolean;
}

/** Cadans in ms, geklemd op het beleid in de tokens. */
export function frameIntervalMs(hz: number = MOTION.cadence.defaultHz): number {
  const usable = Number.isFinite(hz) ? hz : MOTION.cadence.defaultHz;
  const clamped = Math.min(
    MOTION.cadence.maxHz,
    Math.max(MOTION.cadence.minHz, usable)
  );
  return Math.round(1000 / clamped);
}

function defaultSchedule(callback: () => void, delayMs: number): unknown {
  const handle = setTimeout(callback, delayMs);
  // Een hangend frame mag het proces nooit open houden.
  (handle as { unref?: () => void }).unref?.();
  return handle;
}

export class MotionClock {
  #leases = new Map<string, Lease>();
  #timer: unknown = null;
  #now: () => number;
  #schedule: (callback: () => void, delayMs: number) => unknown;
  #cancel: (handle: unknown) => void;
  #onError?: (error: unknown, leaseId: string) => void;

  constructor(options: MotionClockOptions = {}) {
    this.#now = options.now ?? (() => Date.now());
    this.#schedule = options.schedule ?? defaultSchedule;
    this.#cancel =
      options.cancel ??
      ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.#onError = options.onError;
  }

  now(): number {
    return this.#now();
  }

  get idle(): boolean {
    return this.#leases.size === 0;
  }

  get size(): number {
    return this.#leases.size;
  }

  get leaseIds(): string[] {
    return [...this.#leases.keys()];
  }

  /** Leen frames van de klok. De retourwaarde geeft ze meteen vrij. */
  lease(request: MotionLeaseRequest): () => void {
    const intervalMs = frameIntervalMs(request.hz);
    const now = this.#now();
    const lease: Lease = {
      id: request.id,
      render: request.render,
      intervalMs,
      nextAt: now + intervalMs,
    };
    this.#leases.set(request.id, lease);
    this.#plan();
    // Een verouderde release mag nooit een nieuwere lease met dezelfde id
    // weghalen; alleen de lease die deze closure teruggaf valt weg.
    return () => {
      if (this.#leases.get(request.id) === lease) this.release(request.id);
    };
  }

  release(id: string): void {
    if (!this.#leases.delete(id)) return;
    this.#plan();
  }

  /**
   * Eén frame: render elke lease die aan de beurt is en plan daarna het
   * volgende. Publiek zodat een test de klok met een virtuele tijd kan
   * aandrijven zonder echte timers.
   */
  tick(now: number = this.#now()): void {
    this.#clearTimer();
    for (const lease of this.#leases.values()) {
      if (now < lease.nextAt) continue;
      // Anker op de wandklok: een laat frame slaat geen fase over.
      lease.nextAt = now + lease.intervalMs;
      try {
        lease.render(now);
      } catch (error) {
        // Een kapotte surface mag de klok van de andere surfaces niet stoppen;
        // de eerste mislukte frame per lease wordt wel gemeld.
        if (!lease.hasFailed) {
          lease.hasFailed = true;
          try {
            this.#onError?.(error, lease.id);
          } catch {
            // A reporting failure must also stay isolated to this lease.
          }
        }
      }
    }
    this.#plan();
  }

  /** Laat alle frames vallen; de klok valt stil zonder timer. */
  stop(): void {
    this.#leases.clear();
    this.#clearTimer();
  }

  #clearTimer(): void {
    if (this.#timer === null) return;
    this.#cancel(this.#timer);
    this.#timer = null;
  }

  #plan(): void {
    this.#clearTimer();
    if (this.#leases.size === 0) return;

    let nextAt = Number.POSITIVE_INFINITY;
    for (const lease of this.#leases.values()) {
      if (lease.nextAt < nextAt) nextAt = lease.nextAt;
    }
    // Een frame dat langer duurt dan de cadans mag de klok niet op 0ms laten
    // rondtollen; de phase haalt de verloren tijd toch in.
    const delayMs = Math.max(1, nextAt - this.#now());
    this.#timer = this.#schedule(() => {
      this.#timer = null;
      this.tick();
    }, delayMs);
  }
}

/** De ene klok die alle surfaces in dit proces delen. */
export const motionClock = new MotionClock({
  onError: (error, leaseId) => {
    const detail =
      error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(
      `[pi-control] motion frame faalde (${leaseId}): ${detail}\n`
    );
  },
});
