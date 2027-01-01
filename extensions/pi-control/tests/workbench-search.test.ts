import { describe, expect, it, vi } from "vitest";
import { createMockPi, createMockContext } from "./helpers";
import { registerSearch } from "../workbench/search";
import { registerHashline } from "../workbench/hashline";

function search(names: string[], focus = false) {
  const pi = createMockPi();
  registerSearch(pi, focus);
  for (const name of names) pi._activeToolNames.add(name);
  const executeTool = vi.fn(async () => ({
    isError: false,
    result: { content: [{ type: "text", text: "export function example()" }] },
  }));
  const ctx = createMockContext({
    tools: names.map((name) => ({ name })),
    executeTool,
  });
  const run = (path?: string) =>
    pi._tools[0].execute("id", { path }, undefined, undefined, ctx);
  return { pi, ctx, executeTool, run };
}

describe("workbench search", () => {
  it("uses the active index once; never retries a denial on native grep", async () => {
    const { executeTool, run } = search(["ffgrep", "grep"]);
    executeTool.mockResolvedValueOnce({
      isError: true,
      result: { content: [{ type: "text", text: "blocked" }] },
    });
    expect((await run("src/")).isError).toBe(true);
    expect(executeTool).toHaveBeenCalledTimes(1);
    expect(executeTool).toHaveBeenCalledWith(
      "ffgrep",
      expect.objectContaining({ compact: true, path: "src/" }),
      expect.anything()
    );
  });

  it("uses native grep only when callable and active; constrains glob and output", async () => {
    const { pi, executeTool, run } = search(["grep"]);
    executeTool.mockResolvedValueOnce({
      isError: false,
      result: { content: [{ type: "text", text: "x".repeat(9000) }] },
    });
    const result = await run("*.ts");
    expect(result.content[0].text.length).toBeLessThan(8000);
    expect(executeTool).toHaveBeenCalledWith(
      "grep",
      expect.objectContaining({ glob: "*.ts" }),
      expect.anything()
    );
    for (const path of ["../outside", "a/../b", "~/x", " /etc", "C:\\file"])
      expect((await run(path)).isError).toBe(true);
    pi._activeToolNames.clear();
    expect((await run()).isError).toBe(true);
    expect(executeTool).toHaveBeenCalledTimes(1);
  });

  it("index focus only reduces active tools, blocks external paths and fails closed without an index", async () => {
    const { pi, ctx, executeTool, run } = search(
      ["grep", "fffind", "bash"],
      true
    );
    await pi._emit(
      "before_agent_start",
      { systemPromptOptions: { promptGuidelines: [] } },
      ctx
    );
    expect(pi.getActiveTools()).toEqual(["outline", "fffind"]);
    const gate = (toolName: string, input: object) =>
      pi._emit("tool_call", { toolName, input }, ctx);
    expect(await gate("fffind", { path: "src/" })).toEqual([undefined]);
    for (const data of [
      { path: "../external" },
      { cursor: "saved" },
      { path: "/tmp" },
    ]) {
      expect(await gate("fffind", data)).toMatchObject([{ block: true }]);
    }
    expect(await gate("bash", {})).toMatchObject([{ block: true }]);
    expect((await run()).isError).toBe(true);
    expect(executeTool).not.toHaveBeenCalled();
  });

  it("adds anchors to complete reads only, never echoes write content or rewrites nested reads", async () => {
    const pi = createMockPi();
    registerHashline(pi);
    const input = { path: "example" };
    const read = {
      toolName: "read",
      input,
      content: [{ type: "text", text: "one\ntwo" }],
      structuredContent: "one\ntwo",
    };
    const emit = async (patch: object) =>
      (await pi._emit("tool_result", { ...read, ...patch }))[0];
    const page = await emit({});
    expect(page.content[0].text).toMatch(/2#[0-9a-f]{12}\|two/);
    for (const patch of [
      { parentToolCallId: "nested" },
      { details: { truncation: {} } },
      { input: { ...input, limit: 1 } },
      { structuredContent: "redacted" },
      { isError: true },
    ])
      expect(await emit(patch)).toBeUndefined();
    const write = await emit({
      toolName: "write",
      input: { ...input, content: "private" },
      content: [{ type: "text", text: "ok" }],
    });
    expect(write.content[0].text).toMatch(/1#/);
    expect(write.content[0].text).not.toContain("private");
  });
});
