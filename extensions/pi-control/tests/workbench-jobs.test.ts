import { describe, expect, it, vi } from "vitest";
import { createMockPi, createMockContext } from "./helpers";
import { registerJobs } from "../workbench/jobs";
import { workbenchSettings } from "../workbench/settings";

async function setup(output = "private output") {
  const handlers = new Set<() => void>();
  const events = {
    on: vi.fn((_key: string, fn: () => void) => {
      handlers.add(fn);
      return () => handlers.delete(fn);
    }),
    emit: vi.fn((_key: string, _data: unknown) => {
      for (const fn of [...handlers]) fn();
    }),
  };
  const pi = createMockPi({ events });
  const tasks = registerJobs(pi, () => workbenchSettings({}));
  pi._activeToolNames.add("bash");
  const finishes: Array<(exit: number) => void> = [];
  const executeTool = vi.fn(
    (_name: string, _input: unknown, { signal }: { signal: AbortSignal }) =>
      new Promise((resolve) => {
        const finish = (exit: number) =>
          resolve({
            isError: exit !== 0,
            result: {
              content: [{ type: "text", text: output }],
              structuredContent: { exit_code: exit },
            },
          });
        finishes.push(finish);
        signal.addEventListener("abort", () => finish(130), { once: true });
      })
  );
  const ctx = createMockContext({
    hasUI: true,
    tools: [{ name: "bash" }],
    executeTool,
  });
  await pi._emit("session_start", {}, ctx);
  const run = (args: object, signal?: AbortSignal) =>
    pi._tools[0].execute("id", args, signal, undefined, ctx);
  const start = async (signal?: AbortSignal) =>
    (
      await run({ action: "start", command: "private command" }, signal)
    ).content[0].text.split(":")[0];
  return {
    start,
    run,
    pi,
    events,
    handlers,
    finishes,
    executeTool,
    ctx,
    tasks,
  };
}

describe("Workbench async jobs", () => {
  it("supports direct calls without Code Mode, preserving a diagnostic inside a small tail", async () => {
    const { pi, run, start, finishes, executeTool } = await setup(
      "x.ts:2 error TS1234\n" + ".".repeat(900) + "END"
    );
    const id = await start();
    finishes[0](1);
    const prepare = pi._tools[0].prepareArguments;
    expect(prepare({ action: "wait", ids: id }).ids).toEqual([id]);
    const wrong = { action: "start", ids: id };
    expect(prepare(wrong)).toBe(wrong);
    const result = await run(
      prepare({ action: "wait", ids: JSON.stringify([id]), tailBytes: 64 })
    );
    expect(result.details.truncated).toBe(true);
    expect(result.content[0].text).toMatch(/TS1234\n\.*END$/);
    expect(executeTool).toHaveBeenCalledTimes(1);
  });

  it("collects one ready result without polling, replaying or exposing job payloads", async () => {
    const { start, run, events, handlers, finishes, executeTool, ctx } =
      await setup();
    const a = await start(),
      b = await start();
    const first = run({ action: "wait", until: "any", ids: [a, b] });
    expect(handlers.size).toBe(1);
    // The public event bus cannot manufacture results.
    for (const fn of handlers) fn();
    finishes[1](7);
    const failed = await first;
    expect(failed.isError).toBe(true);
    expect(failed.content[0].text).toContain(b + ": failed, exit 7");
    expect(handlers.size).toBe(0);
    const list = await run({ action: "list" });
    expect(list.content[0].text).toContain("collected");
    expect(list.content[0].text).not.toContain("private");
    const next = run({ action: "wait", until: "any" });
    finishes[0](0);
    expect((await next).content[0].text).toContain(a + ": finished");
    expect((await run({ action: "wait", until: "any" })).isError).toBe(true);
    expect(executeTool).toHaveBeenCalledTimes(2);
    expect(
      events.emit.mock.calls.map(([key, data]) => [
        key,
        (data as { phase: string }).phase,
      ])
    ).toEqual(
      [
        "started",
        "started",
        "settled",
        "collected",
        "settled",
        "collected",
      ].map((phase) => ["pi-control:job", phase])
    );
    expect(JSON.stringify(events.emit.mock.calls)).not.toMatch(
      /private|command|tail/
    );
    expect(ctx.ui.setStatus).toHaveBeenLastCalledWith("pi-control", undefined);
  });
  it("skips evicted collected jobs only when waiting for the first unread job", async () => {
    const { start, run, finishes, handlers } = await setup();
    const collected = [];
    for (let i = 0; i < 15; i++) {
      const id = await start();
      finishes.at(-1)!(0);
      expect((await run({ action: "wait", id })).content[0].text).toContain(
        id + ": finished"
      );
      collected.push(id);
    }
    const pending = await start();
    const settlePending = finishes.at(-1)!;
    const ids = [collected[0], pending];
    const first = run({ action: "wait", until: "any", ids });
    const batch = run({ action: "wait", ids });

    await start();
    expect(await batch).toMatchObject({
      isError: true,
      content: [{ text: "Job expired." }],
    });
    expect(handlers.size).toBe(1);

    settlePending(0);
    expect((await first).content[0].text).toContain(pending + ": finished");
    expect(handlers.size).toBe(0);
  });

  it("interrupts waits, not jobs, and releases subscriptions at shutdown", async () => {
    const { start, run, pi, ctx, handlers, finishes, events } = await setup();
    const ctrl = new AbortController();
    const id = await start(ctrl.signal);
    const wait = run({ action: "wait", until: "any" }, ctrl.signal);
    ctrl.abort();
    expect((await wait).isError).toBe(true);
    expect(handlers.size).toBe(0);
    expect((await run({ action: "list" })).content[0].text).toContain(
      "pending"
    );
    const pending = run({ action: "wait", id });
    await pi._emit("session_shutdown", {}, ctx);
    expect((await pending).isError).toBe(true);
    expect(handlers.size).toBe(0);
    finishes[0](0);
    await new Promise((resolve) => setImmediate(resolve));
    expect(events.emit.mock.calls).toHaveLength(2);
    expect(events.emit.mock.calls[1][1]).toMatchObject({ phase: "cleared" });
  });
  it("rejects invalid work before spending a slot and marks cancellations as failures", async () => {
    const { start, run, executeTool } = await setup();
    expect(
      (await run({ action: "start", command: "secret", until: "any" })).isError
    ).toBe(true);
    expect(executeTool).not.toHaveBeenCalled();
    const id = await start();
    await run({ action: "cancel", id });
    const result = await run({ action: "wait", until: "any" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("cancelled");
  });
});
