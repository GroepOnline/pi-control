// Offline Pi 1.12 with a synthetic model stream and real guarded tools.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createCodemodeExtension,
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
const dir = await mkdtemp(join(tmpdir(), "pi-bash-jobs-test-"));
process.env.TMPDIR = dir;
process.env.PI_CONTROL_WORKBENCH = "1";
process.env.PI_CONTROL_HASHLINE = "1";
delete process.env.PI_CONTROL_FOCUS;
process.env.HOME = dir; // Never read a real machine marker or start a usage service.
const model = {
  id: "offline-fixture",
  name: "Offline fixture",
  provider: "anthropic",
  api: "anthropic-messages",
  baseUrl: "http://127.0.0.1:1",
  reasoning: false,
  input: ["text"],
  contextWindow: 32_000,
  maxTokens: 4096,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};
const settingsManager = SettingsManager.inMemory({
  workbench: { autoMs: 800, jobTokens: 1024, codeTokens: 400 },
  cacheWarming: "off",
  retry: { enabled: false },
});
let identicalNativeHooks = 0;
let onFailed;
const advisories = [];

const loader = new DefaultResourceLoader({
  cwd: dir,
  agentDir: dir,
  settingsManager,
  noExtensions: true,
  additionalExtensionPaths: [
    fileURLToPath(
      new URL("../extensions/pi-control/index.ts", import.meta.url)
    ),
  ],
  extensionFactories: [
    createCodemodeExtension(),
    (pi) => {
      pi.events.on("pi-control:job", (event) => {
        if (event.phase === "settled" && event.status === "failed")
          onFailed?.(event.id);
      });
      pi.on("tool_call", (event) => {
        if (event.toolName !== "bash") return;
        identicalNativeHooks++;
        if (event.input.command === ": > denied")
          return { block: true, reason: "fixture guard denied Bash" };
      });
    },
  ],
});
await loader.reload();
const modelRuntime = await ModelRuntime.create({
  authPath: join(dir, "auth.json"),
  modelsPath: join(dir, "models.json"),
});
await modelRuntime.setRuntimeApiKey(
  model.provider,
  "offline-fixture-not-a-credential"
);
const { session } = await createAgentSession({
  model,
  modelRuntime,
  cwd: dir,
  agentDir: dir,
  settingsManager,
  resourceLoader: loader,
  sessionManager: SessionManager.inMemory(dir),
  tools: [
    "pi_session",
    "pi_tool",
    "pi_verify",
    "pi_state",
    "pi_model",
    "bash",
    "bash_job",
    "codemode",
    "read",
    "edit",
    "pi_hashline",
    "outline",
    "grep",
  ],
});

let next;
let callIndex = 0;
const results = [];
const notifications = [];
await session.bindExtensions({
  uiContext: {
    notify(text) {
      notifications.push(text);
    },
  },
});
session.subscribe((event) => {
  if (
    event.type === "tool_execution_end" &&
    ["bash_job", "codemode", "pi_hashline", "outline", "pi_sessions"].includes(
      event.toolName
    )
  )
    results.push(event);
});
session.agent.streamFunction = (_model, context) => {
  const tools = new Set();
  advisories.push(
    context.messages.flatMap((m) =>
      m.role === "user" && Array.isArray(m.content)
        ? m.content
            .filter(
              (p) =>
                p.type === "text" &&
                p.text.startsWith("Local signals, if relevant:")
            )
            .map((p) => p.text)
        : []
    )
  );
  for (const entry of context.messages)
    if (entry.role === "system") {
      for (const tool of entry.toolsRemoved ?? []) tools.delete(tool.name);
      for (const tool of entry.toolsAdded ?? []) tools.add(tool.name);
    }
  for (const name of [
    "pi_session",
    "pi_tool",
    "pi_verify",
    "pi_state",
    "pi_model",
  ]) {
    if (session.getActiveToolNames().includes(name))
      assert.equal(
        tools.has(name),
        !tools.has("codemode"),
        "Unexpected declaration: " + name
      );
  }
  if (
    tools.has("codemode") &&
    session.getActiveToolNames().includes("pi_session")
  ) {
    const prompt = JSON.stringify(
      context.messages
        .filter((m) => m.role === "system")
        .map(({ content, sections }) => ({ content, sections }))
    );
    assert(
      prompt.includes(
        "Pi via codemode: pi_session history/fork, pi_model providers/thinking, pi_tool list/inspect, pi_state snapshot/diff, pi_verify checks"
      ),
      "Admin index missing"
    );
  }
  assert(tools.has("bash_job"));
  assert(tools.has("bash"), "Bash should remain declared");
  const args = next;
  next = undefined;
  const stopReason = args ? "toolUse" : "stop";
  const message = {
    role: "assistant",
    provider: model.provider,
    model: model.id,
    api: model.api,
    timestamp: Date.now(),
    stopReason,
    content: [
      args
        ? {
            type: "toolCall",
            id: `toolu_fixture${++callIndex}`,
            name: args.typo
              ? "pi_sessions"
              : args.path
                ? args.action
                  ? "pi_hashline"
                  : "outline"
                : args.code
                  ? "codemode"
                  : "bash_job",
            arguments: args,
          }
        : { type: "text", text: "done" },
    ],
    usage: {
      // Synthetic accounting fixture, not a savings benchmark.
      input: 100,
      output: 20,
      reasoning: 5,
      cacheRead: 10,
      cacheWrite: 2,
      totalTokens: 132,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
  const stream = createAssistantMessageEventStream();
  stream.push({ type: "start", partial: { ...message, content: [] } });
  stream.push({ type: "done", reason: stopReason, message });
  return stream;
};

async function call(args) {
  next = args;
  await session.prompt("Offline test fixture");
  const event = results.shift();
  const diagnostic = () =>
    JSON.stringify({
      tools: session.getActiveToolNames(),
      assistant: session.messages
        .filter((entry) => entry.role === "assistant")
        .map(({ stopReason, errorMessage }) => ({ stopReason, errorMessage })),
    });
  assert(
    event,
    event ? undefined : `expected a Bash job result: ${diagnostic()}`
  );
  return {
    text: event.result.content
      .filter((x) => x.type === "text")
      .map((x) => x.text)
      .join(""),
    error: event.isError,
  };
}
async function start(command, timeout) {
  const { text, error } = await call({
    action: "start",
    command,
    ...(timeout === undefined ? {} : { timeout }),
  });
  assert(!error, text);
  return text.match(/^bash-[0-9a-f-]+/)[0];
}

try {
  await session.prompt("/workbench");
  assert.match(
    notifications.at(-1),
    /outline[\s\S]*bash_job[\s\S]*0\/3 pending/
  );
  assert.doesNotMatch(notifications.at(-1), /zai-cache|jupyter-notebook/);
  await session.prompt("/context compact");
  assert.match(notifications.at(-1), /^Window /);
  await writeFile(join(dir, "probe.ts"), "export function demo() {}\n");
  await session.prompt("/context mark");
  const outline = await call({ path: "probe.ts" });
  await session.prompt("/context delta");
  assert.match(notifications.at(-1), /264 tokens · 2 samples/);
  assert.match(notifications.at(-1), /Output 40 .*10 reported reasoning/);
  await session.prompt("/context providers");
  assert.match(notifications.at(-1), /Successful requests only/);
  assert.match(notifications.at(-1), /264 tokens · 2 samples/);
  assert(!outline.error, outline.text);
  assert.match(outline.text, /function demo/);
  const pathName = join(dir, "text");
  await writeFile(pathName, "alpha\r\nbeta\r\ngamma\r\n");
  const read = await call({ action: "read", path: pathName });
  const anchor = read.text.match(/(2#[a-f0-9]{12})\|beta/)?.[1];
  assert(anchor, read.text.slice(0, 100));
  const insert = await call({
    action: "before",
    path: pathName,
    anchor,
    text: "inserted",
  });
  assert(!insert.error, insert.text);
  assert.equal(
    await readFile(pathName, "utf8"),
    "alpha\r\ninserted\r\nbeta\r\ngamma\r\n"
  );
  assert(
    (await call({ action: "replace", path: pathName, anchor, text: "stale" }))
      .error
  );
  console.log("Hashline CRLF insert + stale revision rejected");
  const admins = session.getActiveToolNames();
  assert(admins.includes("pi_session"));
  const typo = await call({ typo: true });
  assert(
    typo.error && typo.text.includes('api("pi_session")'),
    "Missing schema hint for a typo"
  );
  const discover = await call({ code: 'return await api("pi_session")' });
  assert(
    !discover.error && discover.text.includes("previous"),
    "Session schema unreachable"
  );
  const direct = await call({
    code: 'return (await tools.pi_model({action:"list",provider:"offline-fixture"})).slice(0,40)',
  });
  assert(
    !direct.error && direct.text.includes("Beschikbare modellen"),
    "Hidden declaration not callable"
  );
  session.setActiveToolsByName(admins.filter((n) => n !== "codemode"));
  assert(!(await call({ action: "list" })).error);
  session.setActiveToolsByName(admins);
  console.log(
    "Admin schemas: 5 direct, 0 with Code Mode; lookup and nested call verified"
  );
  const sample = 'return "HEAD" + "x".repeat(24000) + "TAIL"';
  const compact = await call({ code: sample });
  assert(!compact.error, compact.text.slice(0, 150));
  assert.match(compact.text, /HEAD.*tokens truncated.*TAIL/s);
  assert(compact.text.length < 2100);
  const path = compact.text.match(/Full output: (.+) \(read with offset/)[1];
  assert.equal(
    await readFile(path, "utf8").then((text) =>
      text.includes("x".repeat(24000))
    ),
    true
  );
  assert(path.startsWith(dir + "/"));
  const explicit = await call({
    code: '// @options: {"max_output_tokens":10000}\n' + sample,
  });
  assert(!explicit.error && explicit.text.includes("x".repeat(24000)));
  assert(compact.text.length < explicit.text.length);
  const fast = await call({
    action: "auto",
    command: "printf '\\033[31mred\\033[0m'; exit 3",
  });
  assert(
    fast.error &&
      /exit 3.*\nred\n/.test(fast.text) &&
      !fast.text.includes("\x1b"),
    fast.text
  );
  const slow = await call({
    action: "auto",
    command: "sleep 2; printf ran-once",
  });
  assert.match(slow.text, /^bash-[0-9a-f]{12}: pending$/);
  await session.prompt("/workbench");
  assert.match(notifications.at(-1), /1\/3 pending/);
  assert.doesNotMatch(notifications.at(-1), /ran-once/);
  const slowId = slow.text.split(":")[0];
  const repaired = await call({
    action: "wait",
    id: " " + slowId + " ",
    tailTokens: 1,
  });
  assert.match(repaired.text, /truncated.*4 bytes[\s\S]*once$/);
  assert(
    (await call({ action: "wait", id: slowId, tailBytes: 10, tailTokens: 1 }))
      .error
  );
  assert((await call({ action: "wait", ids: [slowId, slowId + " "] })).error);
  const blocked = await start(": > denied");
  assert.match(
    (await call({ action: "wait", id: blocked })).text,
    /fixture guard denied Bash/
  );
  assert(!existsSync(join(dir, "denied")));

  assert.equal(
    identicalNativeHooks,
    3,
    "auto and start use native guards exactly once"
  );
  await session.prompt("/context json");
  const usage = JSON.parse(notifications.at(-1));
  assert(usage.tools.find((t) => t.name === "bash_job").errors > 0);
  assert(!notifications.at(-1).includes("fixture guard denied"));
  // Optional external skill: exercise the canonical scaffold and checks, never execute a user notebook.
  if (process.argv.includes("--notebook")) {
    assert(
      process.env.JUPYTER_NOTEBOOK_SKILL,
      "Set JUPYTER_NOTEBOOK_SKILL to the reviewed runner directory"
    );
    const scaffold = await start(
      'python3 -B "$JUPYTER_NOTEBOOK_SKILL/scripts/new_notebook.py" --kind experiment --title "Offline probe" --out probe.ipynb && python3 -B "$JUPYTER_NOTEBOOK_SKILL/scripts/validate_notebook.py" probe.ipynb'
    );
    const checked = await call({ action: "wait", id: scaffold });
    assert(!checked.error, checked.text);
    assert.match(checked.text, /raw-schema: pass/);
    const rejected = await start(
      'python3 -B "$JUPYTER_NOTEBOOK_SKILL/scripts/run_job.py" run --notebook probe.ipynb --notebook-sha256 invalid --data absent.json --data-sha256 invalid --job-dir rejected'
    );
    const result = await call({ action: "wait", id: rejected });
    assert(result.error && result.text.includes('"blocked"'), result.text);
    assert(!existsSync(join(dir, "rejected")));
    console.log(
      "Notebook scaffold, schema and rejected digest verified through bash_job"
    );
  }
  await session.prompt("/workbench check");
  assert.match(notifications.at(-1), /No active-tool conflicts/);
  const a = await start("sleep 2; printf delayed");
  const b = await start("printf first; exit 6");
  const early = await call({ action: "wait", ids: [a, b], until: "any" });
  assert(
    early.error &&
      early.text.startsWith(b + ": failed") &&
      early.text.includes("first"),
    early.text
  );
  await session.prompt("/workbench tasks json");
  const tasks = JSON.parse(notifications.at(-1));
  assert.equal(tasks.find((t) => t.id === b).collected, true);
  assert(!notifications.at(-1).includes("printf"));
  const remaining = await call({ action: "wait", until: "any" });
  assert(
    !remaining.error &&
      remaining.text.startsWith(a + ": finished") &&
      remaining.text.includes("delayed"),
    remaining.text
  );
  console.log(
    "Workbench: preflight, event-driven first result and remaining task verified"
  );
  const failedReady = new Promise((resolve) => {
    onFailed = resolve;
  });
  const failed = await start("sleep 1; exit 9");
  assert.equal(await failedReady, failed);
  onFailed = undefined;
  await session.prompt("Read the advisory, normally");
  assert.equal(
    advisories.at(-1)?.[0],
    "Local signals, if relevant: Unread failed jobs: " + failed
  );
  assert(
    !session.messages.some((m) => m.customType === "pi-control:checks"),
    "Advisory must not linger in session history"
  );
  await session.prompt("A subsequent prompt");
  assert.deepEqual(advisories.at(-1), []);
  assert((await call({ action: "wait", id: failed })).error);
  const deniedAuto = await call({ action: "auto", command: "printf mkfs" });
  assert(deniedAuto.error, "pi-control guard should block its fixture pattern");
  await start("sleep 1; : > reload-leak");
  await session.reload();
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert(!existsSync(join(dir, "reload-leak")), "reload did not stop the job");
  console.log(
    "Pi offline SDK: context, outline, guarded jobs, reload cleanup verified"
  );
} finally {
  session.dispose();
  await modelRuntime.dispose();
  await rm(dir, { recursive: true, force: true });
}
