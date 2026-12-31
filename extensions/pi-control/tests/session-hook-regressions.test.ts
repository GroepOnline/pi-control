import { expect, it, vi } from "vitest";
import registerBashJobs from "../bash-jobs";
import registerChefUsage from "../chef-usage";
import { createMockContext, createMockPi } from "./helpers";

it("reports a cancelled Bash result to a waiter when the session shuts down", async () => {
  const pi = createMockPi({ getActiveTools: () => ["bash"] });
  registerBashJobs(pi);
  const ctx = createMockContext({
    tools: [{ name: "bash" }],
    executeTool: vi.fn((_tool, _args, { signal }) => new Promise((resolve) => {
      signal.addEventListener("abort", () => resolve({
        isError: true,
        result: { content: [{ type: "text", text: "Stopped by shutdown" }] },
      }), { once: true });
    })),
  });
  const job = pi._tools[0];
  const started = await job.execute("start", { action: "start", command: "echo test" }, undefined, undefined, ctx);
  const id = started.content[0].text.split(":")[0];
  const waiting = job.execute("wait", { action: "wait", id }, undefined, undefined, ctx);
  await pi._emit("session_shutdown", {}, ctx);

  const result = await waiting;
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toMatch(/: cancelled, \d+ ms\nStopped by shutdown/);
  expect((await job.execute("list", { action: "list" })).content[0].text).toBe("No Bash jobs in this session.");
});

it("accepts a prompt event without systemPromptOptions", async () => {
  const pi = createMockPi();
  registerChefUsage(pi);
  const restore = process.env.CHEF_PI_FULL_SKILLS;
  delete process.env.CHEF_PI_FULL_SKILLS;
  try {
    await expect(pi._emit("before_agent_start", {}, createMockContext())).resolves.toEqual([undefined]);
  } finally {
    if (restore !== undefined) process.env.CHEF_PI_FULL_SKILLS = restore;
  }
});
