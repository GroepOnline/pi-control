/**
 * Motion — integratie met de extensie
 *
 * De statusregel van guardrails en de compact-tool hangen aan dezelfde klok en
 * dezelfde layout; niets in de extensie start zijn eigen timer of gebruikt
 * toeval in rendering.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createMockPi, createMockContext } from "../helpers";
import { registerGuardrails } from "../../guardrails";
import { frameIntervalMs } from "../../motion/clock";
import { cellWidth } from "../../motion/glyphs";
import { resetMotion, statusSurfaceFor } from "../../motion/status";
import { STATUS_WIDTH } from "../../motion/tokens";

vi.mock("typebox", () => ({
  Type: {
    Integer: (opts?: Record<string, unknown>) => ({ type: "integer", ...opts }),
    Object: (props: Record<string, unknown>) => ({
      type: "object",
      properties: props,
    }),
    Optional: (schema: Record<string, unknown>) => ({
      ...schema,
      optional: true,
    }),
    String: (opts?: Record<string, unknown>) => ({ type: "string", ...opts }),
    Array: (items: unknown, opts?: Record<string, unknown>) => ({
      type: "array",
      items,
      ...opts,
    }),
    Record: (
      keys: unknown,
      values: unknown,
      opts?: Record<string, unknown>
    ) => ({
      type: "record",
      keys,
      values,
      ...opts,
    }),
    Any: () => ({ type: "any" }),
  },
}));

vi.mock("@sinclair/typebox", () => ({
  Type: {
    Integer: (opts?: Record<string, unknown>) => ({ type: "integer", ...opts }),
    Object: (props: Record<string, unknown>) => ({
      type: "object",
      properties: props,
    }),
    Optional: (schema: Record<string, unknown>) => ({
      ...schema,
      optional: true,
    }),
    String: (opts?: Record<string, unknown>) => ({ type: "string", ...opts }),
    Array: (items: unknown, opts?: Record<string, unknown>) => ({
      type: "array",
      items,
      ...opts,
    }),
    Record: (
      keys: unknown,
      values: unknown,
      opts?: Record<string, unknown>
    ) => ({
      type: "record",
      keys,
      values,
      ...opts,
    }),
    Any: () => ({ type: "any" }),
  },
}));

vi.mock("@earendil-works/pi-ai", () => ({
  StringEnum: (values: readonly string[]) => ({ type: "string", enum: values }),
}));

vi.mock("@earendil-works/pi-coding-agent", () => ({
  SessionManager: { list: async () => [] },
  isToolCallEventType: (type: string, event: { toolName?: string } | null) =>
    event?.toolName === type,
}));

const SOURCE_ROOT = fileURLToPath(new URL("../..", import.meta.url));

function extensionSources(dir = SOURCE_ROOT): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (entry === "node_modules" || entry === "tests") continue;
    if (statSync(full).isDirectory()) files.push(...extensionSources(full));
    else if (full.endsWith(".ts")) files.push(full);
  }
  return files;
}

beforeEach(() => {
  resetMotion();
});

afterEach(() => {
  vi.useRealTimers();
  resetMotion();
});

describe("turn-status op de gedeelde surface", () => {
  it("tekent een regel van vaste breedte bij turn_start", async () => {
    const pi = createMockPi();
    registerGuardrails(pi);
    const ctx = createMockContext();

    await pi._emit("turn_start", { turnIndex: 3 }, ctx);

    expect(ctx.ui.setStatus).toHaveBeenCalledTimes(1);
    const [key, line] = ctx.ui.setStatus.mock.calls[0]!;
    expect(key).toBe("pi-control");
    expect(line).toContain("Turn 3 gestart");
    expect(cellWidth(line)).toBe(STATUS_WIDTH);
  });

  it("houdt dezelfde breedte voor een langere turn-index", async () => {
    const pi = createMockPi();
    registerGuardrails(pi);
    const first = createMockContext();
    const second = createMockContext();

    await pi._emit("turn_start", { turnIndex: 9 }, first);
    await pi._emit("turn_start", { turnIndex: 1000 }, second);

    expect(cellWidth(first.ui.setStatus.mock.calls[0]![1])).toBe(STATUS_WIDTH);
    expect(cellWidth(second.ui.setStatus.mock.calls[0]![1])).toBe(STATUS_WIDTH);
  });

  it("ruimt de regel op aan het einde van de turn", async () => {
    const pi = createMockPi();
    registerGuardrails(pi);
    const ctx = createMockContext();

    await pi._emit("turn_start", { turnIndex: 1 }, ctx);
    await pi._emit("turn_end", { turnIndex: 1, toolResults: [] }, ctx);

    expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("pi-control", undefined);
  });

  it("stopt de klok bij session_shutdown", async () => {
    vi.useFakeTimers();
    const pi = createMockPi();
    registerGuardrails(pi);
    const ctx = createMockContext();
    await pi._emit("turn_start", { turnIndex: 1 }, ctx);
    statusSurfaceFor(ctx.ui)?.activity("compact", {
      label: "compact",
      message: "Sessie compacteren",
    });
    expect(vi.getTimerCount()).toBe(1);

    await pi._emit("session_shutdown", {}, ctx);

    expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("pi-control", undefined);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("compact-tool op de gedeelde klok", () => {
  let pi: ReturnType<typeof createMockPi>;
  let tool: {
    name: string;
    execute: (
      ...args: [
        toolCallId: string,
        params: Record<string, unknown>,
        signal: AbortSignal,
        onUpdate: unknown,
        ctx: ReturnType<typeof createMockContext>,
      ]
    ) => Promise<{
      content: { type: string; text: string }[];
      details: Record<string, unknown>;
      isError?: boolean;
    }>;
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    const { registerPiTools } = await import("../../tools");
    pi = createMockPi();
    registerPiTools(pi);
    tool = pi._tools.find(
      (candidate: { name: string }) => candidate.name === "pi_session"
    );
  });

  it("animeert zolang Pi compact en stopt daarna", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "compact" },
      new AbortController().signal,
      undefined,
      ctx
    );

    expect(result.details.action).toBe("compact");
    expect(ctx.ui.setStatus).toHaveBeenCalledTimes(1);
    expect(ctx.ui.setStatus.mock.calls[0]![1]).toContain("Sessie compacteren");
    expect(cellWidth(ctx.ui.setStatus.mock.calls[0]![1])).toBe(STATUS_WIDTH);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(frameIntervalMs() * 4);
    expect(ctx.ui.setStatus.mock.calls.length).toBeGreaterThan(1);

    const options = ctx.compact.mock.calls[0]![0];
    options.onComplete({});
    expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("pi-control", undefined);
    expect(vi.getTimerCount()).toBe(0);
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      "Compressie voltooid",
      "success"
    );
  });

  it("ruimt de status op wanneer compact synchroon faalt", async () => {
    const ctx = createMockContext({
      compact: vi.fn(() => {
        throw new Error("boom");
      }),
    });
    const result = await tool.execute(
      "tc-1",
      { action: "compact" },
      new AbortController().signal,
      undefined,
      ctx
    );

    expect(result.isError).toBe(true);
    expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("pi-control", undefined);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("laat een verouderde callback de nieuwe compact-indicator staan", async () => {
    const ctx = createMockContext();
    await tool.execute(
      "tc-1",
      { action: "compact" },
      new AbortController().signal,
      undefined,
      ctx
    );
    await tool.execute(
      "tc-2",
      { action: "compact" },
      new AbortController().signal,
      undefined,
      ctx
    );

    const first = ctx.compact.mock.calls[0]![0];
    const second = ctx.compact.mock.calls[1]![0];
    first.onComplete({});
    expect(vi.getTimerCount()).toBe(1);
    expect(ctx.ui.setStatus.mock.calls.at(-1)![1]).toEqual(expect.any(String));

    second.onComplete({});
    expect(vi.getTimerCount()).toBe(0);
    expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("pi-control", undefined);
  });

  it("laat de meter vallen wanneer compacten faalt", async () => {
    const ctx = createMockContext();
    await tool.execute(
      "tc-1",
      { action: "compact" },
      new AbortController().signal,
      undefined,
      ctx
    );

    const options = ctx.compact.mock.calls[0]![0];
    options.onError(new Error("boom"));

    expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("pi-control", undefined);
    expect(vi.getTimerCount()).toBe(0);
    expect(ctx.ui.notify).toHaveBeenCalledWith(
      expect.stringContaining("Compressie mislukt"),
      "error"
    );
  });
});

describe("verify-uitslag op de statusregel", () => {
  it.each([
    [{ entries: 0 }, "1/1 checks geslaagd"],
    [{ entries: 0, "entries.gt": 0 }, "1/2 checks geslaagd"],
    [{ entries: 1 }, "0/1 checks geslaagd"],
    [{ "entries.gt": "abc" }, "0/1 checks geslaagd"],
    [undefined, "Geen checks uitgevoerd"],
    [{}, "Geen checks uitgevoerd"],
    [{ unknown: true }, "Geen checks uitgevoerd"],
  ])("telt checks voor %j", async (expectations, message) => {
    vi.useFakeTimers();
    const { registerPiTools } = await import("../../tools");
    const pi = createMockPi();
    registerPiTools(pi);
    const tool = pi._tools.find(
      (candidate: { name: string }) => candidate.name === "pi_verify"
    );
    const ctx = createMockContext();

    await tool.execute(
      "tc-1",
      { action: "session", expectations },
      new AbortController().signal,
      undefined,
      ctx
    );

    const first = ctx.ui.setStatus.mock.calls[0]![1] as string;
    expect(first).toContain(message);
    expect(cellWidth(first)).toBe(STATUS_WIDTH);

    vi.advanceTimersByTime(1000);
    expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("pi-control", undefined);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("determinisme en één klok", () => {
  it("start geen eigen timers en gebruikt geen toeval in rendering", () => {
    const offenders: string[] = [];
    for (const file of extensionSources()) {
      const source = readFileSync(file, "utf8");
      // Commentaar noemt deze namen juist om ze te verbieden.
      const code = source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|\s)\/\/.*$/gm, "$1");
      if (
        /\bset(Interval|Timeout)\s*\(/.test(code) &&
        !file.endsWith(join("motion", "clock.ts")) &&
        !file.endsWith("bash-jobs.ts") &&
        !file.endsWith(join("search", "index.ts"))
      ) {
        offenders.push(`${relative(SOURCE_ROOT, file)}: timer`);
      }
      if (/Math\.random\s*\(/.test(code)) {
        offenders.push(`${relative(SOURCE_ROOT, file)}: Math.random`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("rendert hetzelfde beeld voor dezelfde tijd", async () => {
    const { renderStatus } = await import("../../motion/status");
    const view = {
      label: "compact",
      message: "Sessie compacteren",
      phase: 0.31,
      elapsedMs: 2400,
    };
    expect(renderStatus(view)).toBe(renderStatus({ ...view }));
  });
});
