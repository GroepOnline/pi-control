import { describe, expect, it, vi } from "vitest";
import { createMockPi, createMockContext } from "./helpers";
import { registerGuardrails } from "../guardrails";
import { registerHashline } from "../workbench/hashline";
import { registerWorkbench } from "../workbench";
import { documentRequest, previewDocument } from "../workbench/documents";
import { workbenchSettings } from "../workbench/settings";

async function setup(config = {}) {
  const events = new Map<string, () => void>();
  const pi = createMockPi({
    getSettings: () => ({ workbench: config }),
    events: {
      emit: (name: string) => events.get(name)?.(),
      on: (name: string, fn: () => void) => {
        events.set(name, fn);
        return () => events.delete(name);
      },
    },
  });
  const notify = vi.fn();
  const ctx = createMockContext({
    ui: { notify },
    getContextUsage: () => ({ tokens: 1234, contextWindow: 8192 }),
    model: { provider: "zai", contextWindow: 32000 },
  });
  registerWorkbench(pi);
  const emit = (event: string, data = {}) => pi._emit(event, data, ctx);
  await emit("session_start");
  const report = async (args = "") => {
    const [, cmd] = pi.registerCommand.mock.calls.find(
      ([key]: string[]) => key === "context"
    );
    await cmd.handler(args, ctx);
    return notify.mock.calls.at(-1)?.[0];
  };
  return { pi, events, ctx, report, emit };
}

describe("workbench", () => {
  it("requires approval to expand the active tool set, not to reduce it", async () => {
    const pi = createMockPi();
    registerGuardrails(pi);
    pi._activeToolNames.add("read");
    const activate = (toolNames: string[]) =>
      pi._emit(
        "tool_call",
        {
          toolName: "pi_tool",
          input: { action: "set_active", toolNames },
        },
        createMockContext({ ui: {} })
      );
    expect(await activate(["read"])).toEqual([undefined]);
    expect(await activate(["read", "bash"])).toMatchObject([{ block: true }]);
  });

  it("checks the revision and uses only guarded native reads and edits", async () => {
    const pi = createMockPi();
    registerHashline(pi);
    pi._activeToolNames.add("read");
    pi._activeToolNames.add("edit");
    let source = "alpha\r\nbeta\r\ngamma\r\n";
    const edit = vi.fn();
    const ctx = {
      tools: [{ name: "read" }, { name: "edit" }],
      executeTool: async (name: string, args: unknown) => {
        if (name === "edit") edit(args);
        return {
          isError: false,
          result: {
            content: [{ type: "text", text: source }],
            structuredContent: source,
          },
        };
      },
    };
    const run = (args: object) =>
      pi._tools[0].execute(
        "id",
        { path: "f", ...args },
        undefined,
        undefined,
        ctx
      );
    const page = await run({ action: "read" });
    const anchor = page.content[0].text.split("\n")[1].split("|")[0];
    expect(anchor).toMatch(/^2#/);
    await run({ action: "after", anchor, text: "inserted" });
    expect(edit).toHaveBeenCalledWith({
      path: "f",
      edits: [
        {
          oldText: "alpha\nbeta\ngamma",
          newText: "alpha\nbeta\ninserted\ngamma",
        },
      ],
    });
    source = "modified\nbeta\ngamma";
    expect(
      (await run({ action: "replace", anchor, text: "wrong" })).isError
    ).toBe(true);
    expect(edit).toHaveBeenCalledTimes(1);
  });

  it("distinguishes live pressure from cumulative use, without reading history", async () => {
    const { ctx, report, emit } = await setup();
    ctx.getContextUsage = () => ({ tokens: 7500, contextWindow: 10000 });
    const compact = await report("compact");
    expect(compact).toContain("75%");
    expect(compact).toContain("2500 free");
    expect(compact).not.toContain("Assistant");
    expect(await report("summary")).toContain("/context tools");
    ctx.getContextUsage = () => ({ tokens: null, contextWindow: 10000 });
    expect(await report("compact")).toBe("Window unknown");
    await emit("tool_execution_end", {
      toolName: "read",
      result: { content: [{ type: "text", text: "private!" }] },
    });
    await emit("tool_execution_end", { toolName: "bash", isError: true });
    expect(await report("files")).toMatch(/read:.*~2/);
    expect(await report("files")).not.toMatch(/bash|private/);
    expect(await report("tokens")).not.toContain("bash:");
    expect(ctx.sessionManager.getBranch).not.toHaveBeenCalled();
  });

  it("does not attribute cache misses or warm samples to a new provider", async () => {
    const { report, emit } = await setup();
    for (const provider of ["zai", "other", "other"])
      await emit("message_end", {
        message: {
          role: "assistant",
          model: "fixture",
          provider,
          timestamp: 1000,
          stopReason: "stop",
          usage: {
            input: 4000,
            output: 1,
            cacheWrite: 0,
            cacheRead: provider === "zai" ? 4000 : 0,
          },
        },
      });
    expect(JSON.parse(await report("json")).assistant).toMatchObject({
      requests: 3,
      misses: 0,
      warmPrompt: 4000,
      warmRead: 0,
    });
    expect(await report("cache")).not.toContain("Warm reuse");
  });

  it("segments warm usage on selected tool changes while preserving request totals", async () => {
    const { report, emit } = await setup();
    const turn = async (selectedTools: string[]) => {
      await emit("before_agent_start", {
        systemPromptOptions: { selectedTools, promptGuidelines: [] },
      });
      await emit("message_end", {
        message: {
          role: "assistant",
          model: "m",
          provider: "fixture",
          timestamp: 1000,
          stopReason: "stop",
          usage: { input: 4000, output: 1, cacheWrite: 0, cacheRead: 4000 },
        },
      });
    };
    await turn(["read"]);
    await turn(["read"]);
    expect(await report("cache")).toContain("Warm reuse 50%");
    await turn(["read", "write"]);
    expect(JSON.parse(await report("json")).assistant).toMatchObject({
      requests: 3,
      warmPrompt: 0,
    });
  });

  it("separates provider timing, cost provenance and reasoning, with no request bodies", async () => {
    const { emit, report } = await setup();
    const send = (provider: string, stopReason: string, durationMs?: number) =>
      emit("message_end", {
        message: {
          role: "assistant",
          provider,
          model: "fixture",
          timestamp: 100,
          stopReason,
          durationMs,
          content: [{ type: "text", text: "private" }],
          usage: {
            input: 4000,
            output: 100,
            reasoning: 30,
            cacheWrite: 0,
            cacheRead: 1000,
            cost: { total: 0.03, totalFromProvider: provider === "openai" },
          },
        },
      });
    await send("openai", "stop", 500);
    await send("openai", "stop");
    await send("openai", "error", 100);
    await send("zai", "stop", 2000);
    await send("zai", "aborted", 500);
    await send("zai", "pending", 200);
    const json = await report("json");
    expect(json).not.toContain("private");
    const { providers, assistant } = JSON.parse(json);
    expect(assistant.requests).toBe(3);
    expect(providers).toEqual([
      expect.objectContaining({
        provider: "openai",
        requests: 2,
        errors: 1,
        output: 200,
        reasoning: 60,
        meanDurationMs: 500,
        outputTokensPerSecond: 200,
        reportedCost: 0.06,
        estimatedCost: null,
      }),
      expect.objectContaining({
        provider: "zai",
        requests: 1,
        aborted: 1,
        meanDurationMs: 2000,
        outputTokensPerSecond: 50,
        reportedCost: null,
        estimatedCost: 0.03,
      }),
    ]);
    const comparison = await report("providers");
    expect(comparison).toContain("openai/fixture · 10200 tokens");
    expect(comparison).toContain("zai/fixture · 5100 tokens");
    expect(comparison).toContain("Successful requests only");
    expect(await report("tokens")).toContain("Session · 25500 tokens");
    await emit("session_start");
    expect(JSON.parse(await report("json")).providers).toEqual([]);
  });

  it("distinguishes partial spend from missing usage when all requests were interrupted", async () => {
    const { emit, report } = await setup();
    for (const stopReason of ["error", "aborted"]) {
      await emit("message_end", {
        message: {
          role: "assistant",
          provider: "fixture",
          model: "interrupted",
          stopReason,
          durationMs: 200,
          usage: {
            input: 10,
            cacheRead: 0,
            cacheWrite: 0,
            output: 2,
            cost: { total: 0.01, totalFromProvider: true },
          },
        },
      });
    }
    const comparison = await report("providers");
    expect(comparison).toContain("fixture/interrupted · no successful samples");
    expect(comparison).toContain("1 errors · 1 aborted");
    expect(comparison).toContain("/context tokens");
    expect(comparison).not.toContain("no reported usage");
    const { providers, usage } = JSON.parse(await report("json"));
    expect(providers[0]).toMatchObject({
      requests: 0,
      timedRequests: 0,
      total: 0,
    });
    expect(usage.session).toMatchObject({ total: 24, reportedCost: 0.02 });
  });

  it("meters actual requests, not tool text, including partial usage, run and mark boundaries", async () => {
    const { report, emit } = await setup();
    const turn = () =>
      emit("before_agent_start", {
        systemPromptOptions: { selectedTools: [], promptGuidelines: [] },
      });
    const send = (stopReason: string) =>
      emit("message_end", {
        message: {
          role: "assistant",
          model: "m",
          provider: "fixture",
          timestamp: 100,
          stopReason,
          usage: {
            input: 120,
            cacheRead: 30,
            cacheWrite: 10,
            output: 40,
            reasoning: 20,
            totalTokens: 200,
          },
        },
      });
    expect(await report("delta")).toContain("/context mark");
    await turn();
    await send("stop");
    await report("mark");
    await emit("tool_execution_end", {
      toolName: "read",
      result: { content: [{ type: "text", text: "x".repeat(9000) }] },
    });
    expect(await report("delta")).toContain("no reported usage");
    await send("error");
    await turn();
    await send("stop");
    const { usage, assistant } = JSON.parse(await report("json"));
    expect(usage.session).toMatchObject({
      total: 600,
      reasoning: 60,
      requests: 3,
    });
    expect(usage.run.total).toBe(200);
    expect(usage.segment.total).toBe(400);
    expect(assistant.requests).toBe(2);
    expect(await report("delta")).toContain("400 tokens");
    expect(await report("tokens")).not.toContain("$");
    await emit("session_start");
    expect(await report("delta")).toContain("/context mark");
  });

  it("hands off one bounded cold-cache check on the next prompt, never triggering a turn", async () => {
    const { pi, emit, report, events } = await setup();
    const seen = vi.fn();
    events.set("pi-control:housekeeping", seen);
    const turn = () =>
      emit("before_agent_start", {
        systemPromptOptions: { selectedTools: ["read"], promptGuidelines: [] },
      });
    const message = (cacheRead: number) =>
      emit("message_end", {
        message: {
          role: "assistant",
          model: "m",
          provider: "fixture",
          timestamp: 100,
          stopReason: "stop",
          usage: {
            input: 4000 - cacheRead,
            output: 20,
            cacheRead,
            cacheWrite: 0,
          },
        },
      });
    const write = (path: string, content: string, isError = false) =>
      emit("tool_result", {
        toolName: "write",
        isError,
        input: { path, content },
      });
    await turn();
    await message(0);
    await write("private.json", "{private");
    await message(0);
    await emit("agent_end");
    expect(seen).not.toHaveBeenCalled();
    await message(3800);
    await message(0);
    await write("fixed.json", "{");
    await write("fixed.json", "{}");
    await write("denied.json", "{", true);
    await emit("tool_result", {
      toolName: "edit",
      input: {
        path: "private.ts",
        edits: [{ newText: "<<<<<<< private\n=======\n>>>>>>> private" }],
      },
    });
    for (let i = 0; i < 2; i++)
      await emit("tool_execution_end", {
        toolName: "read",
        result: { details: { truncation: { truncated: true } }, content: [] },
      });
    await message(0);
    await emit("agent_end");
    expect(seen).toHaveBeenCalledTimes(1);
    expect(pi.sendUserMessage).not.toHaveBeenCalled();
    expect(JSON.parse(await report("json")).tools[0].truncated).toBe(2);
    const request = () => emit("context", { messages: [] });
    expect((await request()).filter(Boolean)).toHaveLength(0);
    expect((await turn()).filter(Boolean)).toHaveLength(0);
    const tip = (await request()).find(Boolean).messages[0];
    expect(tip.display).toBe(false);
    expect(tip.content).toMatch(/1 invalid JSON.*1 conflict.*offset/);
    expect(tip.content).not.toContain("private");
    expect((await request()).filter(Boolean)).toHaveLength(0);
    await emit("agent_end");
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("counts failed and nested calls, without adding nested text or storing payloads", async () => {
    const { events, report, emit } = await setup();
    const result = { content: [{ type: "text", text: "sensitive".repeat(4) }] };
    await emit("tool_execution_end", { toolName: "codemode", result });
    await emit("tool_execution_end", {
      toolName: "bash",
      parentToolCallId: "a",
      isError: true,
      result,
    });
    await emit("tool_execution_end", { toolName: "blocked", isError: true });
    events.get("subagents:failed")?.();
    expect(await report()).toContain("3 calls · 2 errors · ~9");
    const json = await report("json");
    expect(json).not.toContain("sensitive");
    expect(JSON.parse(json).agents.failed).toBe(1);
    expect(await report("tools")).toContain("bash: 1/1");
    await emit("session_start");
    expect(await report()).toContain("0 calls");
  });

  it("counts warm requests but excludes failed responses and compaction boundaries", async () => {
    const { report, emit } = await setup();
    const request = (
      input: number,
      cacheRead: number,
      timestamp: number,
      stopReason = "stop"
    ) =>
      emit("message_end", {
        message: {
          role: "assistant",
          model: "test",
          provider: "zai",
          timestamp,
          stopReason,
          usage: { input, output: 100, cacheRead, cacheWrite: 0 },
        },
      });
    await request(8000, 0, 0);
    await request(2000, 7000, 1000);
    await request(8000, 0, 2000, "error");
    await request(9000, 0, 361000);
    expect(await report("cache")).toContain("Warm reuse 39%");
    await emit("session_compact");
    await request(4000, 0, 362000);
    const text = await report("cache");
    expect(text).toContain("30400 tokens");
    expect(text).not.toContain("Warm reuse");
    expect(text).toMatch(/1 miss.*9000.*6m/);
    expect(text).not.toMatch(/NaN|\$/);
  });

  it("repairs only whole JS fences and respects Code Mode directives", async () => {
    const { emit } = await setup();
    const run = async (code: string) => {
      const input = { code };
      await emit("tool_call", { toolName: "codemode", input });
      return input.code;
    };
    expect(await run("```js\nreturn 42\n```")).toMatch(/1024.*\nreturn 42$/);
    expect(await run('// @options: {"timeout_ms":500}\nreturn 1')).toMatch(
      /500.*1024/
    );
    for (const code of [
      '// @options: {"max_output_tokens":4000}\nreturn 1',
      "// @options: broken\nreturn 1",
      " ",
    ]) {
      expect(await run(code)).toBe(code);
    }
    const incomplete = "```js" + "\n".repeat(64000) + "return 1";
    expect((await run(incomplete)).endsWith(incomplete)).toBe(true);
    const off = await setup({ codeTokens: 0, repair: false });
    const input = { code: "```js\nreturn 1\n```" };
    await off.emit("tool_call", { toolName: "codemode", input });
    expect(input.code).toMatch(/^```/);
    expect(workbenchSettings({ workbench: { jobTokens: -1 } }).jobTokens).toBe(
      1024
    );
  });

  it("keeps the end of multi-block logs in native compaction, not live messages", async () => {
    const { emit } = await setup();
    const msg = {
      role: "toolResult",
      toolName: "bash_job",
      content: [
        { type: "text", text: "head" },
        { type: "text", text: "💡".repeat(3000) + "exit 7" },
      ],
    };
    const preparation = {
      messagesToSummarize: [msg],
      turnPrefixMessages: [msg],
    };
    await emit("session_before_compact", { preparation });
    for (const [item] of Object.values(preparation)) {
      expect(item.content[0].text).toMatch(/^head.*omitted.*exit 7$/s);
      expect(item.content[0].text.length).toBeLessThan(2000);
    }
    expect(msg.content).toHaveLength(2);
  });

  it("rejects unapproved hosts and commands and withholds HTML and redirects", () => {
    const hosts = ["docs.example.org"];
    expect(documentRequest("https://docs.example.org/path", hosts)).toContain(
      "Accept: text/markdown"
    );
    for (const url of [
      "https://docs.example.org.evil.test/",
      "http://docs.example.org/",
      "https://docs.example.org/'",
      "https://x@docs.example.org/",
      "file:///tmp/x",
    ]) {
      expect(documentRequest(url, hosts)).toBeUndefined();
    }
    expect(
      previewDocument("# Title\n200 text/markdown; charset=utf-8", 40)
    ).toBe("# Title");
    expect(previewDocument("<html>\n200 text/html", 40)).toBeUndefined();
    expect(previewDocument("data\n302 text/plain", 40)).toBeUndefined();
  });

  it("runs through native permissions once, removes ANSI and retains failure status", async () => {
    const { pi, ctx, emit, events } = await setup({ autoMs: 500 });
    const job = pi._tools.find((t: { name: string }) => t.name === "bash_job");
    const executeTool = vi.fn(async () => ({
      isError: true,
      result: {
        content: [{ type: "text", text: "\x1b[31mfailed\x1b[0m" }],
        structuredContent: { exit_code: 4 },
      },
    }));
    const run = (args: object) =>
      job.execute("id", args, undefined, undefined, {
        ...ctx,
        tools: [{ name: "bash" }],
        executeTool,
      });
    const args = { action: "auto", command: "false" };
    expect((await run(args)).isError).toBe(true);
    expect(executeTool).not.toHaveBeenCalled();
    pi._activeToolNames.add("bash");
    const result = await run(args);
    expect(result.isError).toBe(true);
    const text = result.content[0].text;
    expect(text).toMatch(/exit 4.*\nfailed$/);
    const id = text.split(":")[0];
    expect(
      (await run({ action: "wait", id: " " + id + " " })).content[0].text
    ).toBe(text);
    const filtered = await run({ action: "wait", id, contains: "absent" });
    expect(filtered.isError).toBe(true);
    expect(filtered.content[0].text).not.toContain("\nfailed");
    expect(executeTool).toHaveBeenCalledTimes(1);
    executeTool.mockResolvedValueOnce({
      isError: false,
      result: {
        content: [{ type: "text", text: "💡".repeat(2048) + "x" }],
        structuredContent: { exit_code: 0 },
      },
    });
    const big = await run(args);
    const tail = await run({
      action: "wait",
      id: big.content[0].text.split(":")[0],
      contains: "💡",
      tailBytes: 8192,
    });
    expect(tail.content[0].text).toContain("💡x");
    expect(tail.content[0].text).not.toContain("�");
    await emit("session_shutdown");
    expect(events.size).toBe(0);
    expect((await run({ action: "wait", id })).isError).toBe(true);
  });
});
