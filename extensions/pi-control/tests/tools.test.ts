/**
 * E2E tests — pi_* tools
 * Test alle 5 custom tools: pi_session, pi_model, pi_tool, pi_state, pi_verify
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { resetMotion } from "../motion/status";
import { createMockPi, createMockContext } from "./helpers";

// Mock externe dependencies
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

const listSessions = vi.hoisted(() =>
  vi.fn(async (): Promise<Record<string, unknown>[]> => [])
);
vi.mock("@earendil-works/pi-coding-agent", () => ({
  SessionManager: { list: listSessions },
}));

type MockTool = {
  name: string;
  label?: string;
  parameters?: unknown;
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

const { registerPiTools } = await import("../tools");

afterEach(() => {
  resetMotion();
});

describe("pi_session", () => {
  let pi: ReturnType<typeof createMockPi>;
  let tool: MockTool;

  beforeEach(() => {
    pi = createMockPi();
    registerPiTools(pi);
    tool = pi._tools.find((t: MockTool) => t.name === "pi_session");
  });

  it("registreert pi_session tool", () => {
    expect(tool).toBeDefined();
    expect(tool.label).toBe("Pi Session");
    expect(tool.parameters).toBeDefined();
  });

  it("list retourneert beschikbare sessies", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "list" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Beschikbare sessies");
    expect(result.details.sessions).toBeDefined();
  });

  it("previous skips the current session without copying any messages", async () => {
    const ctx = createMockContext();
    const signal = new AbortController().signal;
    const rows = ["session", "prior", "older"].map((id) => ({
      id,
      path: `/tmp/test/${id}.json`,
      cwd: ctx.cwd,
      modified: new Date(0),
      firstMessage: "private-prompt",
      allMessagesText: "private-output",
    }));
    listSessions.mockResolvedValueOnce([
      { ...rows[2], cwd: "/different/project" },
      ...rows,
    ]);
    const result = await tool.execute(
      "tc",
      { action: "previous" },
      signal,
      undefined,
      ctx
    );
    expect(listSessions).toHaveBeenLastCalledWith(
      ctx.cwd,
      "/tmp/test",
      undefined,
      signal
    );
    expect(result.content[0].text).toContain("/tmp/test/prior.json");
    expect(JSON.stringify(result)).not.toMatch(
      /private-|undefined|older.json|session.json/
    );
    expect(pi.sendUserMessage).not.toHaveBeenCalled();
  });

  it("list paginates scoped metadata and marks the active session", async () => {
    const ctx = createMockContext();
    const rows = Array.from({ length: 25 }, (_, i) => ({
      id: String(i),
      path: i === 0 ? "/tmp/test/session.json" : `/${i}.json`,
      cwd: ctx.cwd,
      modified: new Date(0),
      allMessagesText: "private-output",
    }));
    listSessions.mockResolvedValueOnce(rows).mockResolvedValueOnce(rows);
    const run = (offset: number) =>
      tool.execute(
        "tc",
        { action: "list", offset },
        new AbortController().signal,
        undefined,
        ctx
      );
    const first = await run(0);
    expect(first.details.sessions).toHaveLength(20);
    expect(first.content[0].text).toContain("/tmp/test/session.json");
    expect(first.details.nextOffset).toBe(20);
    expect(JSON.stringify(first)).not.toMatch(/private-|undefined/);
    expect((await run(20)).details.sessions).toHaveLength(5);
  });

  it("inspect retourneert sessie details", async () => {
    const ctx = createMockContext();
    const entries = [{ id: "leaf-1", message: "private-prompt" }];
    ctx.sessionManager.getEntries = () => entries;
    ctx.sessionManager.getBranch = () => entries;
    const result = await tool.execute(
      "tc-1",
      { action: "inspect" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Huidige sessie");
    expect(result.content[0].text).toContain("Totale entries");
    expect(result.details.entries).toBe(1);
    expect(result.details.branch).toBe(1);
    expect(result.details.activeTools).toContain("pi_session");
    expect(JSON.stringify(result)).not.toContain("private-prompt");
    expect(result.details.leafId).toBeDefined();
  });

  it("fork vereist entryId", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "fork" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("entryId is required");
  });

  it("fork met entryId triggert /fork", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "fork", entryId: "entry-5" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Fork gestart");
    expect(pi.sendUserMessage).toHaveBeenCalledWith("/fork entry-5", {
      deliverAs: "followUp",
    });
  });

  it("switch vereist sessionPath", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "switch" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("sessionPath is required");
  });

  it("switch met sessionPath triggert /resume", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "switch", sessionPath: "/tmp/s.json" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Sessie wissel gestart");
    expect(pi.sendUserMessage).toHaveBeenCalledWith("/resume /tmp/s.json", {
      deliverAs: "followUp",
    });
  });

  it("compact start compressie", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "compact" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Compressie gestart");
    expect(ctx.compact).toHaveBeenCalled();
  });

  it("compact met custom instructions", async () => {
    const ctx = createMockContext();
    await tool.execute(
      "tc-1",
      { action: "compact", compactInstructions: "Focus on errors" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(ctx.compact).toHaveBeenCalledWith(
      expect.objectContaining({
        customInstructions: "Focus on errors",
      })
    );
  });

  it("navigate vereist entryId", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "navigate" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("entryId is required");
  });

  it("navigate retourneert instructies", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "navigate", entryId: "entry-3" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Navigeren naar entry entry-3");
  });

  it("label vereist entryId", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "label" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
  });

  it("label zet label op entry", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "label", entryId: "e1", label: "important" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain('Label "important" gezet');
    expect(pi.setLabel).toHaveBeenCalledWith("e1", "important");
  });

  it("label wist label zonder param", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "label", entryId: "e1" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Label gewist");
  });

  it("rename vereist name", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "rename" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
  });

  it("rename hernoemt sessie", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "rename", name: "my-session" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Sessie hernoemd naar");
    expect(pi.setSessionName).toHaveBeenCalledWith("my-session");
  });

  it("vangt errors op", async () => {
    const ctx = createMockContext();
    ctx.compact = () => {
      throw new Error("compact failed");
    };
    const result = await tool.execute(
      "tc-1",
      { action: "compact" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("pi_session error");
  });
});

describe("pi_model", () => {
  let pi: ReturnType<typeof createMockPi>;
  let tool: MockTool;

  beforeEach(() => {
    pi = createMockPi();
    registerPiTools(pi);
    tool = pi._tools.find((t: MockTool) => t.name === "pi_model");
  });

  it("registreert pi_model tool", () => {
    expect(tool).toBeDefined();
    expect(tool.label).toBe("Pi Model");
  });

  it("list retourneert modellen", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "list" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Beschikbare modellen");
    expect(result.details.models).toHaveLength(2);
    expect(result.details.current).toBeDefined();
  });

  it("filters before paging and omits private model configuration", async () => {
    const models = Array.from({ length: 1678 }, (_, i) => ({
      provider: i % 2 ? "zai" : "openai",
      id: "model-" + i,
      name: "Fixture",
      headers: { test: "not-for-the-model" },
    }));
    const ctx = createMockContext({
      model: models[1677],
      modelRegistry: { getAll: () => models },
    });
    const run = (args: object) =>
      tool.execute(
        "page",
        { action: "list", ...args },
        new AbortController().signal,
        undefined,
        ctx
      );
    const page = await run({});
    expect(page.details.models).toHaveLength(20);
    expect(page.details.nextOffset).toBe(20);
    expect(page.content[0].text).toContain("zai/model-1677");
    expect(JSON.stringify(page)).not.toContain("not-for-the-model");
    const filtered = await run({
      provider: "zai",
      modelId: "MODEL-1",
      offset: 20,
    });
    expect(filtered.details.models[0].id).toBe(
      models.filter(
        (m) => m.provider === "zai" && m.id.startsWith("model-1")
      )[20].id
    );
    expect((await run({ provider: "none" })).details.nextOffset).toBeNull();
  });

  it("set vereist modelId", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "set" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("modelId is required");
  });

  it("set wisselt naar bestaand model", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "set", modelId: "claude-sonnet-4-20250514" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Model gewisseld");
    expect(pi.setModel).toHaveBeenCalled();
  });

  it("set faalt bij onbekend model", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "set", modelId: "unknown" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("niet gevonden");
  });

  it("set faalt als setModel false retourneert", async () => {
    pi.setModel = async () => false;
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "set", modelId: "claude-sonnet-4-20250514" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Geen API key");
  });

  it("thinking vereist level", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "thinking" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
  });

  it("thinking wijzigt level", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "thinking", level: "high" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Thinking level gewijzigd");
    expect(pi.setThinkingLevel).toHaveBeenCalledWith("high");
  });

  it("providers retourneert info", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "providers" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Providers");
  });
});

describe("pi_tool", () => {
  let pi: ReturnType<typeof createMockPi>;
  let tool: MockTool;

  beforeEach(() => {
    pi = createMockPi();
    registerPiTools(pi);
    tool = pi._tools.find((t: MockTool) => t.name === "pi_tool");
  });

  it("registreert pi_tool tool", () => {
    expect(tool).toBeDefined();
    expect(tool.label).toBe("Pi Tool");
  });

  it("list retourneert alle tools", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "list" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Tools");
    expect(result.content[0].text).toContain("actief");
  });

  it("filters before paginating and bounds tool descriptions", async () => {
    for (let i = 0; i < 24; i++) {
      pi.registerTool({ name: `demo_${i}`, description: "x".repeat(9000) });
    }
    const result = await tool.execute(
      "tc",
      { action: "list", prefix: "demo_", offset: 20 },
      new AbortController().signal,
      undefined,
      createMockContext()
    );
    expect(result.details.total).toBe(24);
    expect(result.details.all).toHaveLength(4);
    expect(result.content[0].text).toContain("✅ actief — **demo_20**");
    expect(result.content[0].text).not.toContain("pi_session");
    expect(JSON.stringify(result)).not.toContain("x".repeat(161));
  });

  it("list details zijn klonbaar, ook met functie-velden op tools", async () => {
    const ctx = createMockContext();
    // Tools zoals codemode dragen een reachesTools-functie. Pi kloont
    // berichten per beurt; een functie in details laat elke request falen.
    pi._tools.push({
      name: "codemode",
      description: "Run JavaScript",
      reachesTools: (input: { code?: string }) => input.code,
    });
    const result = await tool.execute(
      "tc-1",
      { action: "list" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(() => structuredClone(result.details)).not.toThrow();
    const codemode = result.details.all.find(
      (t: { name?: string }) => t.name === "codemode"
    );
    expect(codemode).toBeDefined();
    expect(codemode).not.toHaveProperty("reachesTools");
    expect(codemode).not.toHaveProperty("defaultActive");
  });

  it("set_active vereist toolNames", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "set_active" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
  });

  it("set_active stelt tools in", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "set_active", toolNames: ["pi_session"] },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Actieve tools ingesteld");
    expect(pi.setActiveTools).toHaveBeenCalledWith(["pi_session"]);
    expect(result.details.active).toEqual(["pi_session"]);
  });

  it("inspect vereist toolName", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "inspect" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
  });

  it("inspect retourneert details", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "inspect", toolName: "pi_session" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Tool: pi_session");
    expect(result.details.isActive).toBe(true);
    expect(result.details.tool).toBeDefined();
  });

  it("inspect details zijn klonbaar, ook met functie-velden op tools", async () => {
    const ctx = createMockContext();
    pi._tools.push({
      name: "codemode",
      description: "Run JavaScript",
      parameters: {
        type: "object",
        properties: { code: { type: "string" } },
        compile: () => ({}),
      },
      reachesTools: (input: { code?: string }) => input.code,
    });
    const result = await tool.execute(
      "tc-1",
      { action: "inspect", toolName: "codemode" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(() => structuredClone(result.details)).not.toThrow();
    expect(result.details.tool.name).toBe("codemode");
    expect(result.details.tool.parameters).toBeUndefined();
    expect(result.details.tool).not.toHaveProperty("defaultActive");
  });

  it("inspect faalt bij onbekende tool", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "inspect", toolName: "unknown" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("niet gevonden");
  });
});

describe("pi_state", () => {
  let pi: ReturnType<typeof createMockPi>;
  let tool: MockTool;

  beforeEach(() => {
    pi = createMockPi();
    registerPiTools(pi);
    tool = pi._tools.find((t: MockTool) => t.name === "pi_state");
  });

  it("registreert pi_state tool", () => {
    expect(tool).toBeDefined();
    expect(tool.label).toBe("Pi State");
  });

  it("save bewaart toestand", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "save", key: "ckpt-1", data: { foo: "bar" } },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain('Toestand "ckpt-1" opgeslagen');
    expect(pi.appendEntry).toHaveBeenCalledWith("ckpt-1", { foo: "bar" });
  });

  it("save genereert key zonder param", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "save" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("opgeslagen");
    expect(pi.appendEntry).toHaveBeenCalledWith(
      expect.stringMatching(/^state-/),
      expect.any(Object)
    );
  });

  it("restore vereist key", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "restore" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
  });

  it("restore vindt opgeslagen state", async () => {
    const ctx = createMockContext({
      sessionManager: {
        ...createMockContext().sessionManager,
        getEntries: () => [
          { type: "custom", customType: "ckpt-1", data: { foo: "bar" } },
        ],
      },
    });
    const result = await tool.execute(
      "tc-1",
      { action: "restore", key: "ckpt-1" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("gevonden");
    expect(result.details.data).toEqual({ foo: "bar" });
  });

  it("restore faalt bij onbekende key", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "restore", key: "x" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("niet gevonden");
  });

  it("diff vergelijkt huidige staat", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "diff" },
      new AbortController().signal,
      undefined,
      ctx
    );
    // Returns either "Huidige sessie staat" or "Geen entry om te vergelijken" depending on entries
    expect(result.content[0].text).toBeDefined();
    expect(result.details).toBeDefined();
  });

  it("diff met key zoekt opgeslagen state", async () => {
    const ctx = createMockContext({
      sessionManager: {
        ...createMockContext().sessionManager,
        getEntries: () => [{ type: "custom", customType: "ckpt-1", data: {} }],
      },
    });
    const result = await tool.execute(
      "tc-1",
      { action: "diff", key: "ckpt-1" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain('Diff met "ckpt-1"');
  });

  it("diff faalt bij onbekende key", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "diff", key: "x" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.isError).toBe(true);
  });

  it("history retourneert state entries", async () => {
    const ctx = createMockContext({
      sessionManager: {
        ...createMockContext().sessionManager,
        getEntries: () => [
          { type: "custom", customType: "state-1", data: {} },
          { type: "custom", customType: "other", data: {} },
        ],
      },
    });
    const result = await tool.execute(
      "tc-1",
      { action: "history" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("State geschiedenis");
    expect(result.content[0].text).toContain("state-1");
  });

  it("history toont bericht bij geen entries", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "history" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("nog geen state");
  });
});

describe("pi_verify", () => {
  let pi: ReturnType<typeof createMockPi>;
  let tool: MockTool;

  beforeEach(() => {
    pi = createMockPi();
    registerPiTools(pi);
    tool = pi._tools.find((t: MockTool) => t.name === "pi_verify");
  });

  it("registreert pi_verify tool", () => {
    expect(tool).toBeDefined();
    expect(tool.label).toBe("Pi Verify");
  });

  it("session rapporteert observaties zonder geslaagde checks", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "session" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Entries");
    expect(result.content[1].text).toContain("Geen checks uitgevoerd");
    expect(result.details).toEqual({
      action: "session",
      checks: [],
      failures: [],
      passed: false,
    });
  });

  it("session met correcte expectations passeert", async () => {
    const ctx = createMockContext({
      sessionManager: {
        ...createMockContext().sessionManager,
        getEntries: () => [{ id: "e1" }, { id: "e2" }],
      },
    });
    const result = await tool.execute(
      "tc-1",
      {
        action: "session",
        expectations: { entries: 2, "entries.gt": 0, "entries.lt": 3 },
      },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.details.passed).toBe(true);
    expect(result.details.checks).toEqual([
      "✅ Entries: verwacht 2, werkelijk 2",
      "✅ Entries: verwacht > 0, werkelijk 2",
      "✅ Entries: verwacht < 3, werkelijk 2",
    ]);
  });

  it("session met foute expectations faalt", async () => {
    const ctx = createMockContext({
      sessionManager: {
        ...createMockContext().sessionManager,
        getEntries: () => [{ id: "e1" }],
      },
    });
    const result = await tool.execute(
      "tc-1",
      { action: "session", expectations: { entries: 5 } },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.details.passed).toBe(false);
    expect(result.details.checks).toEqual([]);
    expect(result.details.failures).toEqual([
      "Entries: verwacht 5, werkelijk 1",
    ]);
  });

  it("session met niet-numerieke grens faalt in plaats van te slagen", async () => {
    for (const bound of ["abc", null, true, []]) {
      const ctx = createMockContext();
      const result = await tool.execute(
        "tc-1",
        { action: "session", expectations: { "entries.gt": bound } },
        new AbortController().signal,
        undefined,
        ctx
      );
      expect(result.details.passed).toBe(false);
      expect(result.details.checks).toEqual([]);
      expect(result.details.failures).toEqual([
        `Entries: verwacht > ${bound}, werkelijk 0`,
      ]);
    }
  });

  it("session met entries.gt expectation", async () => {
    const ctx = createMockContext({
      sessionManager: {
        ...createMockContext().sessionManager,
        getEntries: () => [{ id: "e1" }, { id: "e2" }, { id: "e3" }],
      },
    });
    const passed = await tool.execute(
      "tc-1",
      { action: "session", expectations: { "entries.gt": 2 } },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(passed.details.passed).toBe(true);
  });

  it("session met entries.lt expectation", async () => {
    const ctx = createMockContext({
      sessionManager: {
        ...createMockContext().sessionManager,
        getEntries: () => [{ id: "e1" }],
      },
    });
    const result = await tool.execute(
      "tc-1",
      { action: "session", expectations: { "entries.lt": 5 } },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.details.passed).toBe(true);
  });

  it("model verifieert configuratie", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "model" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Huidig model");
    expect(result.details.passed).toBe(false);
    expect(result.details.checks).toEqual([]);
  });

  it("model met correcte expectations", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      {
        action: "model",
        expectations: {
          modelId: "claude-sonnet-4-20250514",
          provider: "anthropic",
          thinkingLevel: "medium",
        },
      },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.details.passed).toBe(true);
    expect(result.details.checks).toHaveLength(3);
  });

  it("model met foute expectations faalt", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      {
        action: "model",
        expectations: { modelId: "gpt-4o", provider: "anthropic" },
      },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.details.passed).toBe(false);
    expect(result.details.checks).toEqual([
      '✅ Provider: verwacht "anthropic", werkelijk "anthropic"',
    ]);
    expect(result.details.failures).toHaveLength(1);
  });

  it("tool verifieert actieve tools", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "tool" },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.content[0].text).toContain("Tools");
    expect(result.details.passed).toBe(false);
    expect(result.details.checks).toEqual([]);
  });

  it("tool met activeTools expectation", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "tool", expectations: { activeTools: ["pi_session"] } },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.details.passed).toBe(true);
    expect(result.details.checks).toEqual(['✅ Tool "pi_session" is actief']);
  });

  it("tool met inactiveTools expectation", async () => {
    pi.getActiveTools = () => [];
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "tool", expectations: { inactiveTools: ["pi_session"] } },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.details.passed).toBe(true);
    expect(result.details.checks).toEqual([
      '✅ Tool "pi_session" is inactief (zoals verwacht)',
    ]);
  });

  it("state verifieert custom entries", async () => {
    const ctx = createMockContext({
      sessionManager: {
        ...createMockContext().sessionManager,
        getEntries: () => [{ type: "custom", customType: "ckpt-1", data: {} }],
      },
    });
    const result = await tool.execute(
      "tc-1",
      { action: "state", expectations: { "ckpt-1": true } },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.details.passed).toBe(true);
    expect(result.details.checks).toEqual(['✅ State "ckpt-1": gevonden']);
  });

  it("state telt een niet-booleaanse waarde niet als check", async () => {
    const result = await tool.execute(
      "tc-1",
      { action: "state", expectations: { "ckpt-1": "present" } },
      new AbortController().signal,
      undefined,
      createMockContext()
    );
    expect(result.content[0].text).toContain("Custom entries");
    expect(result.content[1].text).toContain("Geen checks uitgevoerd");
    expect(result.details.checks).toEqual([]);
    expect(result.details.failures).toEqual([]);
    expect(result.details.passed).toBe(false);
  });

  it("state faalt als state niet bestaat", async () => {
    const ctx = createMockContext();
    const result = await tool.execute(
      "tc-1",
      { action: "state", expectations: { nonexistent: true } },
      new AbortController().signal,
      undefined,
      ctx
    );
    expect(result.details.passed).toBe(false);
  });
});
