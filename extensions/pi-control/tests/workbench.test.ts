import { describe, expect, it, vi } from "vitest";
import { createMockPi, createMockContext } from "./helpers";
import { registerGuardrails } from "../guardrails";
import { registerHashline } from "../workbench/hashline";
import { registerWorkbench } from "../workbench";
import { documentRequest, previewDocument } from "../workbench/jobs";
import { workbenchSettings } from "../workbench/settings";

async function setup(config = {}) {
  const events = new Map<string, () => void>();
  const pi = createMockPi({
    getSettings: () => ({ workbench: config }),
    events: { on: (name: string, fn: () => void) => events.set(name, fn) },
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
    await emit("session_compact");
    await request(4000, 0, 362000);
    const text = await report("cache");
    expect(text).toContain("30400 tokens");
    expect(text).toContain("Warm reuse 39%");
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
    const { pi, ctx, emit } = await setup({ autoMs: 500 });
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
    await emit("session_shutdown");
    expect((await run({ action: "wait", id })).isError).toBe(true);
  });
});
