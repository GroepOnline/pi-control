import { describe, expect, it, vi } from "vitest";
import { getKeybindings, visibleWidth } from "@earendil-works/pi-tui";
import { createMockPi, createMockContext } from "./helpers";
import { registerWorkbench } from "../workbench";

async function setup() {
  let panel: any;
  const render = vi.fn();
  const events = new Map<string, Set<() => void>>();
  const pi = createMockPi({
    getSettings: () => ({}),
    getCommands: () => [
      { name: "skill:jupyter-notebook" },
      { name: "bad\nname" },
    ],
    events: {
      emit: vi.fn(),
      on: (name: string, fn: () => void) => {
        const listeners = events.get(name) ?? new Set();
        events.set(name, listeners);
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
          if (!listeners.size) events.delete(name);
        };
      },
    },
  });
  const terminal = { rows: 22 };
  const notify = vi.fn(),
    setEditorText = vi.fn(),
    getEditorText = vi.fn(() => "");
  const custom = vi.fn(
    (make: any) =>
      new Promise((resolve) => {
        panel = make(
          { terminal, requestRender: render },
          { fg: (_: string, s: string) => s },
          getKeybindings(),
          (result: any) => {
            panel.dispose();
            resolve(result);
          }
        );
      })
  );
  const ctx = createMockContext({
    mode: "tui",
    hasUI: true,
    ui: { custom, notify, getEditorText, setEditorText },
    getContextUsage: () => ({ tokens: 1234, contextWindow: 8192 }),
  });
  registerWorkbench(pi);
  const emit = (key: string, data = {}) => pi._emit(key, data, ctx);
  await emit("session_start");
  const command = (name: string, args = "") =>
    pi.registerCommand.mock.calls
      .find(([key]: string[]) => key === name)[1]
      .handler(args, ctx);
  const open = () =>
    pi.registerShortcut.mock.calls
      .find(([key]: string[]) => key === "f6")[1]
      .handler(ctx);
  return {
    open,
    custom,
    command,
    notify,
    ctx,
    getEditorText,
    setEditorText,
    events,
    render,
    terminal,
    emit,
    lines: (width = 88) => panel.render(width) as string[],
    hit: (...keys: string[]) => keys.forEach((k) => panel.handleInput(k)),
  };
}

describe("Workbench overlay", () => {
  it("uses one overlay, refreshes from events, measures and never sends input", async () => {
    const t = await setup();
    const closed = t.open();
    expect(t.lines().join(" ")).toContain("1234/8192");
    expect(t.custom).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ overlay: true })
    );
    const second = t.command("workbench");
    expect(t.custom).toHaveBeenCalledTimes(1);
    t.hit("m");
    await t.emit("message_end", {
      message: {
        role: "assistant",
        stopReason: "stop",
        provider: "fixture",
        model: "m",
        usage: { input: 80, output: 20, cacheRead: 0, cacheWrite: 0 },
      },
    });
    expect(t.lines().join(" ")).toContain("Since mark · 100 tokens");
    t.render.mockClear();
    for (const listener of t.events.get("pi-control:job")!) listener();
    expect(t.render).toHaveBeenCalled();
    t.hit("\x1b");
    await Promise.all([closed, second]);
    expect(t.events.has("pi-control:job")).toBe(false);
    expect(t.notify).not.toHaveBeenCalled();
    expect(t.setEditorText).not.toHaveBeenCalled();
  });

  it("refreshes cached Tools reports on subagent events and detaches on close", async () => {
    const t = await setup();
    const closed = t.open();
    t.hit("/", ..."tools", "\r");
    expect(t.lines(110).join(" ")).not.toContain("Subagents");
    const counters = [
      ["started", "1 started"],
      ["completed", "1 completed"],
      ["failed", "1 failed/stopped"],
      ["compacted", "1 compactions"],
    ];
    for (const [event, count] of counters) {
      t.render.mockClear();
      for (const listener of t.events.get("subagents:" + event) ?? [])
        listener();
      expect(t.render).toHaveBeenCalledOnce();
      expect(t.lines(110).join(" ")).toContain(count);
    }

    t.hit("\x1b");
    await closed;
    t.render.mockClear();
    for (const [event] of counters)
      for (const listener of t.events.get("subagents:" + event) ?? [])
        listener();
    expect(t.render).not.toHaveBeenCalled();
  });

  it("finds registered workflows, only stages a command in an empty editor", async () => {
    const t = await setup();
    for (const draft of ["keep me", ""]) {
      t.getEditorText.mockReturnValue(draft);
      const closed = t.open();
      t.hit("/", ..."jupyter");
      expect(t.lines().join(" ")).toContain("/skill:jupyter-notebook");
      t.hit("\r");
      if (draft) {
        expect(t.setEditorText).not.toHaveBeenCalled();
        t.hit("\x1b[17~");
      }
      await closed;
    }
    expect(t.setEditorText).toHaveBeenCalledExactlyOnceWith(
      "/skill:jupyter-notebook "
    );
  });

  it("keeps reports in bounds after resizing and detaches on shutdown", async () => {
    const t = await setup();
    const closed = t.command("workbench");
    t.hit("\x1b[B");
    expect(t.lines().join(" ")).toContain("No jobs.");
    for (const [width, height] of [
      [88, 24],
      [41, 11],
      [19, 6],
      [4, 2],
    ]) {
      t.terminal.rows = height;
      t.hit("\x1b[6~");
      expect(t.lines(width).every((l) => visibleWidth(l) <= width)).toBe(true);
      expect(t.lines(width).length).toBeLessThanOrEqual(height);
    }
    await t.emit("session_shutdown");
    await closed;
    expect(t.events.has("pi-control:job")).toBe(false);
  });

  it("keeps adjustments session-local and can reset the configured defaults", async () => {
    const t = await setup();
    const closed = t.open();
    t.hit("/", ..."settings", "\r", "\r", "\x1b[C");
    expect(t.lines().join(" ")).toContain("○ Off");
    await t.command("context", "settings");
    expect(
      JSON.parse(t.notify.mock.calls.at(-1)![0].slice(11)).housekeeping
    ).toBe(false);
    t.hit("r");
    expect(t.lines().join(" ")).not.toContain("○ Off");
    t.hit("\x1b[17~");
    await closed;
  });

  it("keeps text and JSON for RPC and explicit subcommands", async () => {
    const t = await setup();
    await t.command("context", "json");
    expect(JSON.parse(t.notify.mock.calls.at(-1)![0])).toHaveProperty("usage");
    t.ctx.mode = "rpc";
    await t.command("workbench");
    expect(t.notify.mock.calls.at(-1)![0]).toContain("active tools");
    expect(t.custom).not.toHaveBeenCalled();
  });
});
