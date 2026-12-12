/**
 * Motion — status-surface
 *
 * De regel houdt zijn breedte bij elke toestandsovergang, tekent alleen bij een
 * ander beeld en valt terug op de vorige owner als de bovenste verdwijnt.
 */

import { describe, it, expect, vi } from "vitest";
import { MotionClock, frameIntervalMs } from "../../motion/clock";
import {
  StatusSurface,
  renderStatus,
  resetMotion,
  statusSurfaceFor,
  type StatusView,
} from "../../motion/status";
import { LAYOUT, STATUS_WIDTH } from "../../motion/tokens";
import { cellWidth } from "../../motion/glyphs";

function testClock() {
  let now = 0;
  const pending: { callback: () => void }[] = [];
  const clock = new MotionClock({
    now: () => now,
    schedule: (callback) => {
      const handle = { callback };
      pending.push(handle);
      return handle;
    },
    cancel: (handle) => {
      const index = pending.indexOf(handle as { callback: () => void });
      if (index >= 0) pending.splice(index, 1);
    },
  });
  return {
    clock,
    pending,
    advance(ms: number) {
      now += ms;
      return now;
    },
    tick() {
      clock.tick(now);
    },
  };
}

function testHost() {
  const setStatus = vi.fn();
  return { host: { setStatus }, setStatus };
}

const VIEWS: StatusView[] = [
  { label: "turn", message: "Turn 3 gestart" },
  {
    label: "compact",
    message: "Sessie compacteren",
    phase: 0.42,
    elapsedMs: 1400,
  },
  { label: "verify", message: "Bezig", progress: 0.5 },
  {
    label: "x".repeat(20),
    message: "y".repeat(80),
    progress: 1,
    elapsedMs: 999_000,
  },
  { label: "", message: "", progress: 0 },
];

describe("renderStatus", () => {
  it("houdt dezelfde breedte voor elke toestand", () => {
    for (const view of VIEWS) {
      expect(cellWidth(renderStatus(view))).toBe(STATUS_WIDTH);
    }
  });

  it("houdt de meterkolom even breed van onbepaald naar begrensd", () => {
    const indeterminate = renderStatus({
      label: "a",
      message: "b",
      phase: 0.3,
    });
    const determinate = renderStatus({
      label: "a",
      message: "b",
      progress: 0.3,
    });
    const idle = renderStatus({ label: "a", message: "b" });
    expect(cellWidth(indeterminate)).toBe(STATUS_WIDTH);
    expect(cellWidth(determinate)).toBe(STATUS_WIDTH);
    expect(cellWidth(idle)).toBe(STATUS_WIDTH);
    expect(indeterminate.slice(LAYOUT.label + 1)).not.toBe(
      determinate.slice(LAYOUT.label + 1)
    );
  });

  it("kapt lange tekst af en vult korte aan", () => {
    const line = renderStatus({ label: "turn", message: "kort" });
    expect(line).toContain("kort");
    expect(cellWidth(line)).toBe(STATUS_WIDTH);
    expect(renderStatus({ label: "turn", message: "z".repeat(100) })).toContain(
      "…"
    );
  });
});

describe("StatusSurface", () => {
  it("tekent een statische status en dedupliceert gelijke beelden", () => {
    const { clock } = testClock();
    const { host, setStatus } = testHost();
    const surface = new StatusSurface(host, { clock });

    surface.set("turn", { label: "turn", message: "Turn 1 gestart" });
    expect(setStatus).toHaveBeenCalledTimes(1);
    expect(setStatus.mock.calls[0]![1]).toContain("Turn 1 gestart");

    surface.set("turn", { label: "turn", message: "Turn 1 gestart" });
    expect(setStatus).toHaveBeenCalledTimes(1);
  });

  it("leent frames voor onbepaalde activiteit en geeft ze vrij bij clear", () => {
    const { clock, pending, advance, tick } = testClock();
    const { host, setStatus } = testHost();
    const surface = new StatusSurface(host, { clock });

    surface.activity("compact", {
      label: "compact",
      message: "Sessie compacteren",
    });
    expect(clock.size).toBe(1);
    expect(pending).toHaveLength(1);
    expect(setStatus).toHaveBeenCalledTimes(1);

    advance(1000);
    tick();
    const after = setStatus.mock.calls.at(-1)![1] as string;
    expect(after).toContain(" 1s");
    expect(cellWidth(after)).toBe(STATUS_WIDTH);

    surface.clear("compact");
    expect(clock.idle).toBe(true);
    expect(pending).toHaveLength(0);
    expect(setStatus).toHaveBeenLastCalledWith("pi-control", undefined);
  });

  it("stopt met tekenen wanneer de surface in rust is", () => {
    const { clock, advance, tick } = testClock();
    const { host, setStatus } = testHost();
    const surface = new StatusSurface(host, { clock });

    surface.activity("compact", { label: "compact", message: "Bezig" });
    surface.clear("compact");
    setStatus.mockClear();

    advance(5000);
    tick();
    expect(setStatus).not.toHaveBeenCalled();
  });

  it("valt terug op de vorige owner als de bovenste verdwijnt", () => {
    const { clock } = testClock();
    const { host, setStatus } = testHost();
    const surface = new StatusSurface(host, { clock });

    surface.set("turn", { label: "turn", message: "Turn 2 gestart" });
    surface.set("verify", { label: "verify", message: "Claim getest" });
    expect(surface.owners).toEqual(["turn", "verify"]);
    expect(setStatus.mock.calls.at(-1)![1]).toContain("Claim getest");

    surface.clear("verify");
    expect(surface.owners).toEqual(["turn"]);
    expect(setStatus.mock.calls.at(-1)![1]).toContain("Turn 2 gestart");
  });

  it("zet een opnieuw gezette owner weer bovenop", () => {
    const { clock } = testClock();
    const { host } = testHost();
    const surface = new StatusSurface(host, { clock });

    surface.set("a", { label: "a", message: "eerste" });
    surface.set("b", { label: "b", message: "tweede" });
    surface.set("a", { label: "a", message: "derde" });
    expect(surface.owners).toEqual(["b", "a"]);
    expect(surface.top?.message).toBe("derde");
  });

  it("vervangt een lopende activiteit van dezelfde owner zonder te lekken", () => {
    const { clock } = testClock();
    const { host } = testHost();
    const surface = new StatusSurface(host, { clock });

    surface.activity("compact", { label: "compact", message: "eerste" });
    surface.activity("compact", { label: "compact", message: "tweede" });
    expect(clock.size).toBe(1);

    surface.clearAll();
    expect(clock.idle).toBe(true);
    expect(surface.owners).toEqual([]);
    expect(surface.text).toBe("");
  });

  it("laat een begrensde ramp vollopen en ruimt zichzelf daarna op", () => {
    const { clock, pending, advance, tick } = testClock();
    const { host, setStatus } = testHost();
    const surface = new StatusSurface(host, { clock });

    surface.ramp("verify", {
      label: "verify",
      message: "3/4 checks geslaagd",
      progress: 0.75,
      durationMs: 300,
      holdMs: 200,
    });
    expect(clock.size).toBe(1);
    expect(setStatus.mock.calls[0]![1]).toContain("3/4 checks geslaagd");

    advance(200);
    tick();
    const mid = setStatus.mock.calls.at(-1)![1] as string;
    expect(mid).not.toBe(setStatus.mock.calls[0]![1]);

    // durationMs (300) + holdMs (200) is voorbij op het eerste frame na
    // 500ms; met de defaults (400 + 240) zou de regel dan nog staan.
    advance(299);
    tick();
    expect(clock.size).toBe(1);
    expect(surface.top?.progress).toBeCloseTo(0.75, 10);

    advance(83);
    tick();
    expect(clock.idle).toBe(true);
    expect(pending).toHaveLength(0);
    expect(setStatus).toHaveBeenLastCalledWith("pi-control", undefined);
  });

  it("geeft elke surface een eigen lease bij dezelfde owner en key", () => {
    const { clock, advance, tick } = testClock();
    const first = testHost();
    const second = testHost();
    const surfaceA = new StatusSurface(first.host, { clock });
    const surfaceB = new StatusSurface(second.host, { clock });

    surfaceA.activity("compact", { label: "compact", message: "A" });
    surfaceB.activity("compact", { label: "compact", message: "B" });
    expect(clock.size).toBe(2);

    surfaceA.clear("compact");
    expect(clock.size).toBe(1);

    advance(1000);
    tick();
    const last = second.setStatus.mock.calls.at(-1)![1] as string;
    expect(last).toContain(" 1s");
  });

  it("houdt de cadans van de klok aan", () => {
    const { clock, advance, tick } = testClock();
    const { host, setStatus } = testHost();
    const surface = new StatusSurface(host, { clock });
    surface.activity("compact", { label: "compact", message: "Bezig" });
    setStatus.mockClear();

    // Een frame van 83ms verschuift de parel nog geen cel; na 400ms wel.
    advance(frameIntervalMs());
    tick();
    expect(setStatus).not.toHaveBeenCalled();

    advance(400);
    tick();
    expect(setStatus).toHaveBeenCalledTimes(1);
  });
});

describe("statusSurfaceFor", () => {
  it("geeft null zonder bruikbare host", () => {
    expect(statusSurfaceFor(null)).toBeNull();
    expect(statusSurfaceFor(undefined)).toBeNull();
    expect(statusSurfaceFor({} as never)).toBeNull();
  });

  it("hergebruikt één surface per host", () => {
    const { host } = testHost();
    const first = statusSurfaceFor(host);
    const second = statusSurfaceFor(host);
    expect(first).toBe(second);
    resetMotion();
  });

  it("maakt alle surfaces leeg en stopt de klok", () => {
    const { host, setStatus } = testHost();
    const surface = statusSurfaceFor(host);
    surface?.activity("compact", { label: "compact", message: "Bezig" });

    resetMotion();
    expect(surface?.owners).toEqual([]);
    expect(setStatus).toHaveBeenLastCalledWith("pi-control", undefined);
  });
});
