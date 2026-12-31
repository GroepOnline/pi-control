/**
 * E2E tests — Full extension lifecycle
 *
 * Tests the complete pi-control extension registration and interaction flow:
 * - Extension registers all components (tools, commands, guardrails, events)
 * - Tools produce correct outputs for all actions
 * - Guardrails intercept dangerous operations
 * - Commands generate proper LLM prompts
 * - Cross-component interactions work correctly
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { STATUS_WIDTH } from "../../motion/tokens";
import { resetMotion } from "../../motion/status";
import {
  createMockPi,
  createMockContext,
  createToolCallEvent,
} from "../helpers";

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
    Literal: (value: unknown) => ({ const: value }),
    Union: (items: unknown[]) => ({ anyOf: items }),
    Number: (opts?: Record<string, unknown>) => ({ type: "number", ...opts }),
    Boolean: (opts?: Record<string, unknown>) => ({ type: "boolean", ...opts }),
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

vi.mock("../../commands/pi-demo", () => ({
  registerPiDemoCommand: (pi: {
    registerCommand: (name: string, command: object) => void;
  }) => {
    pi.registerCommand("pi-demo", {});
  },
}));

vi.mock("../../commands/pi-verify", () => ({
  registerPiVerifyCommand: (pi: {
    registerCommand: (name: string, command: object) => void;
  }) => {
    pi.registerCommand("pi-verify", {});
  },
}));

vi.mock("../../commands/pi-qa", () => ({
  registerPiQaCommand: (pi: {
    registerCommand: (name: string, command: object) => void;
  }) => {
    pi.registerCommand("pi-qa", {});
  },
}));

describe("E2E: Full pi-control extension lifecycle", () => {
  let pi: ReturnType<typeof createMockPi>;

  beforeEach(async () => {
    pi = createMockPi();
    const { default: registerExtension } = await import("../../index");
    registerExtension(pi);
  });

  describe("Extension registration", () => {
    it("registers all 5 pi_* tools", () => {
      const toolNames = pi._tools.map((t: any) => t.name);
      expect(toolNames).toEqual([
        "pi_session",
        "pi_model",
        "pi_tool",
        "pi_state",
        "pi_verify",
        "bash_job",
      ]);
    });

    it("registers all slash commands", () => {
      const commands = pi.registerCommand.mock.calls.map(
        (c: unknown[]) => c[0]
      );
      expect(commands).toEqual([
        "pi-demo",
        "pi-verify",
        "pi-qa",
        "agent-status",
        "bash-jobs",
        "chef-context",
        "fff-mode",
        "fff-health",
        "fff-rescan",
      ]);
    });

    it("registers guardrail event handlers", () => {
      const events = pi.on.mock.calls.map((c: unknown[]) => c[0]);
      expect(events).toContain("tool_call");
      expect(events).toContain("session_before_switch");
      expect(events).toContain("session_before_fork");
      expect(events).toContain("turn_start");
      expect(events).toContain("turn_end");
      expect(events).toContain("session_shutdown");
    });

    it("registers session_start handler for startup notification", () => {
      const events = pi.on.mock.calls.map((c: unknown[]) => c[0]);
      expect(events).toContain("session_start");
    });
  });

  describe("E2E: Tool ↔ Guardrail interaction", () => {
    it("bash tool_call approval prompts are disabled across all handlers", async () => {
      const confirmSpy = vi.fn(async () => false);
      const ctx = createMockContext({
        ui: { confirm: confirmSpy, notify: vi.fn(), setStatus: vi.fn() },
      });
      const results = await pi._emit(
        "tool_call",
        createToolCallEvent("bash", { command: "rm -rf /" }),
        ctx
      );
      expect(results.every((r: unknown) => r === undefined)).toBe(true);
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it("safe bash commands pass through all tool_call handlers", async () => {
      const results = await pi._emit(
        "tool_call",
        createToolCallEvent("bash", { command: "ls -la" }),
        createMockContext()
      );
      expect(results.every((r: unknown) => r === undefined)).toBe(true);
    });

    it("pi_session switch does not trigger tool_call approval prompt", async () => {
      const confirmSpy = vi.fn(async () => true);
      const ctx = createMockContext({
        ui: { confirm: confirmSpy, notify: vi.fn(), setStatus: vi.fn() },
      });
      await pi._emit(
        "tool_call",
        createToolCallEvent("pi_session", { action: "switch" }),
        ctx
      );
      expect(confirmSpy).not.toHaveBeenCalled();
    });

    it("model set does not trigger tool_call approval prompt", async () => {
      const confirmSpy = vi.fn(async () => true);
      const ctx = createMockContext({
        ui: { confirm: confirmSpy, notify: vi.fn(), setStatus: vi.fn() },
      });
      await pi._emit(
        "tool_call",
        createToolCallEvent("pi_model", {
          action: "set",
          provider: "anthropic",
          modelId: "claude-sonnet-4-20250514",
        }),
        ctx
      );
      expect(confirmSpy).not.toHaveBeenCalled();
    });
  });

  describe("E2E: Tool execution after full registration", () => {
    it("pi_session list works", async () => {
      const ctx = createMockContext();
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_session"
      );
      const result = await tool.execute(
        "tc-1",
        { action: "list" },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.content[0].text).toContain("Beschikbare sessies");
    });

    it("pi_model list works", async () => {
      const ctx = createMockContext();
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_model"
      );
      const result = await tool.execute(
        "tc-1",
        { action: "list" },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.content[0].text).toContain("Beschikbare modellen");
    });

    it("pi_tool list works", async () => {
      const ctx = createMockContext();
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_tool"
      );
      const result = await tool.execute(
        "tc-1",
        { action: "list" },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.content[0].text).toContain("Tools");
    });

    it("pi_state save works", async () => {
      const ctx = createMockContext();
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_state"
      );
      const result = await tool.execute(
        "tc-1",
        { action: "save", key: "test-ckpt", data: { x: 1 } },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.content[0].text).toContain("opgeslagen");
    });

    it("pi_verify session works", async () => {
      const ctx = createMockContext();
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_verify"
      );
      const result = await tool.execute(
        "tc-1",
        { action: "session", expectations: { entries: 0 } },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.content[0].text).toContain("Entries");
      expect(result.details.passed).toBe(true);
      expect(result.details.checks).toHaveLength(1);
    });
  });

  describe("E2E: Turn monitoring flow", () => {
    it("logs tool usage per turn", async () => {
      await pi._emit("turn_end", {
        turnIndex: 1,
        toolResults: [
          { toolName: "pi_session" },
          { toolName: "bash" },
          { toolName: "pi_model" },
        ],
      });
      expect(pi.appendEntry).toHaveBeenCalledWith(
        "turn-1",
        expect.objectContaining({
          tools: ["pi_session", "bash", "pi_model"],
        })
      );
    });

    it("sets status on turn_start", async () => {
      const ctx = createMockContext();
      await pi._emit("turn_start", { turnIndex: 3 }, ctx);

      // Golden bewust bijgewerkt: de statusregel komt nu uit de motion-layer en
      // heeft vaste kolombreedtes in plaats van een losse string.
      const [key, line] = ctx.ui.setStatus.mock.calls[0]!;
      expect(key).toBe("pi-control");
      expect(line).toContain("Turn 3 gestart");
      expect(line).toHaveLength(STATUS_WIDTH);
      resetMotion();
    });
  });

  describe("E2E: Session lifecycle with guardrails", () => {
    it("switch large session requires confirmation", async () => {
      const confirmSpy = vi.fn(async () => true);
      const ctx = createMockContext({
        sessionManager: {
          ...createMockContext().sessionManager,
          getEntries: () => Array(30).fill({ id: "e" }),
        },
        ui: { confirm: confirmSpy, notify: vi.fn(), setStatus: vi.fn() },
      });
      await pi._emit("session_before_switch", { reason: "new" }, ctx);
      expect(confirmSpy).toHaveBeenCalled();
    });

    it("switch large session cancelled by user", async () => {
      const ctx = createMockContext({
        sessionManager: {
          ...createMockContext().sessionManager,
          getEntries: () => Array(30).fill({ id: "e" }),
        },
        ui: { confirm: async () => false, notify: vi.fn(), setStatus: vi.fn() },
      });
      const results = await pi._emit(
        "session_before_switch",
        { reason: "new" },
        ctx
      );
      expect(results[0]).toEqual({ cancel: true });
    });

    it("fork large session requires confirmation", async () => {
      const confirmSpy = vi.fn(async () => true);
      const ctx = createMockContext({
        sessionManager: {
          ...createMockContext().sessionManager,
          getEntries: () => Array(60).fill({ id: "e" }),
        },
        ui: { confirm: confirmSpy, notify: vi.fn(), setStatus: vi.fn() },
      });
      await pi._emit("session_before_fork", {}, ctx);
      expect(confirmSpy).toHaveBeenCalled();
    });
  });

  describe("E2E: Tool parameter validation", () => {
    it("all tools have required metadata", () => {
      for (const tool of pi._tools) {
        expect(tool.name).toBeDefined();
        expect(typeof tool.name).toBe("string");
        expect(tool.label).toBeDefined();
        expect(typeof tool.label).toBe("string");
        expect(tool.description).toBeDefined();
        expect(typeof tool.description).toBe("string");
        expect(tool.parameters).toBeDefined();
        expect(typeof tool.execute).toBe("function");
      }
    });

    it("pi_session rejects missing entryId for fork", async () => {
      const ctx = createMockContext();
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_session"
      );
      const result = await tool.execute(
        "tc",
        { action: "fork" },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.isError).toBe(true);
    });

    it("pi_session rejects missing sessionPath for switch", async () => {
      const ctx = createMockContext();
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_session"
      );
      const result = await tool.execute(
        "tc",
        { action: "switch" },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.isError).toBe(true);
    });

    it("pi_model rejects missing modelId for set", async () => {
      const ctx = createMockContext();
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_model"
      );
      const result = await tool.execute(
        "tc",
        { action: "set" },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.isError).toBe(true);
    });

    it("pi_model rejects unknown model", async () => {
      const ctx = createMockContext();
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_model"
      );
      const result = await tool.execute(
        "tc",
        { action: "set", modelId: "nonexistent-model" },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.isError).toBe(true);
    });

    it("pi_tool rejects missing toolNames for set_active", async () => {
      const ctx = createMockContext();
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_tool"
      );
      const result = await tool.execute(
        "tc",
        { action: "set_active" },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.isError).toBe(true);
    });

    it("pi_state rejects missing key for restore", async () => {
      const ctx = createMockContext();
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_state"
      );
      const result = await tool.execute(
        "tc",
        { action: "restore" },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.isError).toBe(true);
    });
  });

  describe("E2E: Error handling", () => {
    it("pi_session handles tool errors gracefully", async () => {
      const ctx = createMockContext();
      ctx.compact = () => {
        throw new Error("compact failed");
      };
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_session"
      );
      const result = await tool.execute(
        "tc",
        { action: "compact" },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("pi_session error");
      expect(ctx.ui.setStatus).toHaveBeenLastCalledWith(
        "pi-control",
        undefined
      );
    });

    it("pi_model handles setModel failure", async () => {
      pi.setModel = async () => false;
      const ctx = createMockContext();
      const tool = pi._tools.find(
        (t: { name: string }) => t.name === "pi_model"
      );
      const result = await tool.execute(
        "tc",
        { action: "set", modelId: "claude-sonnet-4-20250514" },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.isError).toBe(true);
    });
  });

  describe("E2E: Startup notification", () => {
    it("session_start sends notification", async () => {
      const ctx = createMockContext();
      await pi._emit("session_start", {}, ctx);
      expect(ctx.ui.notify).toHaveBeenCalledWith(
        expect.stringContaining("pi-control geladen"),
        "info"
      );
    });
  });
});
