import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { stripVTControlCharacters } from "node:util";
import { workbenchSettings } from "./settings";
import { registerJobs } from "./jobs";
import { registerHashline } from "./hashline";

// Same text estimate as Pi's Code Mode; provider usage is measured separately.
const tokens = (chars: number) => Math.ceil(chars / 4);
const percent = (n: number, total: number) =>
  total ? Math.round((100 * n) / total) + "%" : "n/a";
const totals = () => ({
  input: 0,
  output: 0,
  read: 0,
  write: 0,
  requests: 0,
  misses: 0,
  missed: 0,
  lastMiss: "",
  compacted: 0,
  warmRead: 0,
  warmPrompt: 0,
});
type ToolStats = { calls: number; errors: number; tokens: number; ms: number };

function budgetCode(code: string, limit: number) {
  if (!limit || !code.trim()) return code;
  const first = code.split("\n", 1)[0].trimStart();
  const prefix = "// @options:";
  if (!first.startsWith(prefix))
    return `${prefix} {"max_output_tokens":${limit}}\n${code}`;
  // Leave invalid directives to Pi, and never override explicit budgets.
  if (!code.includes("\n")) return code;
  try {
    const options = JSON.parse(first.slice(prefix.length));
    if (
      options &&
      typeof options === "object" &&
      Object.keys(options).every((k) => k === "timeout_ms") &&
      !Array.isArray(options)
    ) {
      return `${prefix} ${JSON.stringify({ ...options, max_output_tokens: limit })}${code.slice(code.indexOf("\n"))}`;
    }
  } catch {
    /* Native validator reports the original error. */
  }
  return code;
}

export function registerWorkbench(pi: ExtensionAPI) {
  let warned = 0;
  let notified = false;
  let cfg = workbenchSettings({});
  registerJobs(pi, () => cfg);
  if (process.env.PI_CONTROL_HASHLINE === "1") registerHashline(pi);
  let stats = totals();
  let previous:
    | { prompt: number; model: string; time: number; cached: boolean }
    | undefined;
  const tools = new Map<string, ToolStats>();
  const agents = { started: 0, completed: 0, failed: 0, compacted: 0 };
  for (const key of ["started", "completed", "failed", "compacted"] as const) {
    pi.events.on("subagents:" + key, () => {
      agents[key]++;
    });
  }
  pi.on("session_start", () => {
    cfg = workbenchSettings(pi.getSettings());
    warned = 0;
    notified = false;
    previous = undefined;
    stats = totals();
    agents.started = agents.completed = agents.failed = agents.compacted = 0;
    tools.clear();
  });
  pi.on("session_tree", () => {
    previous = undefined;
  });
  pi.on("session_compact", () => {
    previous = undefined;
    warned = 0;
    stats.compacted++;
  });
  pi.on("message_end", ({ message: m }) => {
    if (
      m.role !== "assistant" ||
      m.stopReason === "error" ||
      m.stopReason === "aborted"
    )
      return;
    const { input, output, cacheRead, cacheWrite } = m.usage;
    const prompt = input + cacheRead + cacheWrite;
    if (
      prompt <= 0 ||
      ![input, output, cacheRead, cacheWrite].every(
        (n) => Number.isSafeInteger(n) && n >= 0
      )
    )
      return;
    stats.input += input;
    stats.output += output;
    stats.read += cacheRead;
    stats.write += cacheWrite;
    stats.requests++;
    const model = m.provider + "/" + (m.responseModel ?? m.model);
    const cached = Boolean(previous?.cached || cacheRead || cacheWrite);
    // Like Pi notices.cacheMisses: compare only overlapping prompts above the noise floor.
    if (previous?.model === model) {
      stats.warmRead += cacheRead;
      stats.warmPrompt += prompt;
    }
    if (previous && cached) {
      const missed = Math.min(previous.prompt, prompt) - cacheRead;
      if (missed > 1024) {
        stats.misses++;
        stats.missed += missed;
        const gap = Math.max(
          0,
          Math.round((m.timestamp - previous.time) / 60000)
        );
        stats.lastMiss =
          model !== previous.model
            ? "model switch"
            : `${gap}m between requests`;
      }
    }
    previous = { prompt, model, time: m.timestamp, cached };
  });

  pi.registerCommand("context", {
    description:
      "Window, token use, cache and tool errors since start. /context [tools|cache|find <name>|settings|json]",
    handler: async (args, ctx) => {
      const view = args.trim();
      if (view.startsWith("find ")) {
        const part = view.slice(5).trim().toLowerCase();
        const active = new Set(pi.getActiveTools());
        const hits = pi
          .getAllTools()
          .filter(
            (t) =>
              t.exposure !== "hidden" && t.name.toLowerCase().includes(part)
          );
        ctx.ui.notify(
          [
            hits.length + " matches (first 20)",
            ...hits
              .slice(0, 20)
              .map(
                (t) =>
                  t.name +
                  " · " +
                  (active.has(t.name) ? "active" : (t.exposure ?? "inactive"))
              ),
          ].join("\n"),
          "info"
        );
        return;
      }
      const usage = ctx.getContextUsage();
      const rows = [...tools].map(([name, row]) => ({ name, ...row }));
      const prompt = stats.input + stats.read + stats.write;
      const total = rows.reduce(
        (a, r) => ({
          calls: a.calls + r.calls,
          errors: a.errors + r.errors,
          tokens: a.tokens + r.tokens,
        }),
        { calls: 0, errors: 0, tokens: 0 }
      );
      if (view === "json") {
        ctx.ui.notify(
          JSON.stringify({
            window: usage,
            assistant: stats,
            agents,
            tools: rows,
          }),
          "info"
        );
        return;
      }
      if (view === "settings") {
        ctx.ui.notify("workbench: " + JSON.stringify(cfg), "info");
        return;
      }
      const lines = [
        usage?.tokens == null
          ? "Window unknown"
          : `Window ${usage.tokens} / ${usage.contextWindow} tokens (${percent(usage.tokens, usage.contextWindow)})`,
        `Assistant · ${prompt + stats.output} tokens · ${stats.requests} requests · ${stats.compacted} compactions`,
        `Input ${stats.input} fresh + ${stats.write} written + ${stats.read} reused (${percent(stats.read, prompt)}) · output ${stats.output}`,
      ];
      if (stats.warmPrompt && (stats.read || stats.write))
        lines.push(
          `Warm reuse ${percent(stats.warmRead, stats.warmPrompt)} · ${stats.warmRead}/${stats.warmPrompt} tokens`
        );
      if (stats.misses)
        lines.push(
          `${stats.misses} miss(es) · ~${stats.missed} reprocessed · last: ${stats.lastMiss}`
        );
      if (view === "cache" || stats.misses)
        lines.push(
          stats.read || stats.write
            ? "Keep the model, tools and prompt prefix stable. Reuse is not a reduction in window size."
            : "No cache activity reported; no savings assumed."
        );
      if (Object.values(agents).some(Boolean)) {
        lines.push(
          `Subagents · ${agents.started} started · ${agents.completed} completed · ${agents.failed} failed/stopped · ${agents.compacted} compactions`
        );
      }
      rows.sort((a, b) => b.errors - a.errors || b.tokens - a.tokens);
      lines.push(
        `Tools · ${total.calls} calls · ${total.errors} errors · ~${total.tokens} result tokens (outer text only)`
      );
      if (view !== "cache") {
        const top = rows.reduce<(typeof rows)[number] | undefined>(
          (a, r) => (!a || r.tokens > a.tokens ? r : a),
          undefined
        );
        if (top?.tokens)
          lines.push(`Largest: ${top.name} ~${top.tokens} tokens`);
        for (const r of rows.slice(0, view === "tools" ? rows.length : 4)) {
          lines.push(
            `${r.name}: ${r.errors}/${r.calls} errors · ~${r.tokens} tokens · ${r.ms} ms`
          );
        }
      }
      ctx.ui.notify(lines.join("\n"), "info");
    },
  });

  pi.on("before_agent_start", (event, ctx) => {
    notified = false;
    const window = ctx.hasUI && cfg.hints ? ctx.getContextUsage() : undefined;
    if (window?.tokens != null && window.contextWindow > 0) {
      const fraction = window.tokens / window.contextWindow;
      const level =
        fraction >= 0.9 ? 3 : fraction >= 0.75 ? 2 : fraction >= 0.6 ? 1 : 0;
      if (level > warned) {
        const advice = [
          "",
          "Narrow searches",
          "Review /context tools",
          "Consider /compact",
        ][level];
        ctx.ui.notify(
          `Window ${percent(window.tokens, window.contextWindow)} · ${advice}`,
          "warning"
        );
      }
      warned = level;
    }
    const options = event.systemPromptOptions;
    if (
      options.forceSystemPrompt ||
      !options.selectedTools.includes("codemode")
    )
      return;
    const tip =
      "Codemode: use code for JSON tools or raw JS for grammar tools. Check api() first and project only needed fields. For paths use rg -l; for web docs ask curl for text/markdown.";
    if (!options.promptGuidelines.includes(tip))
      options.promptGuidelines.push(tip);
  });
  pi.on("tool_result", (event) => {
    if (
      !cfg.stripAnsi ||
      event.parentToolCallId ||
      !["codemode", "bash"].includes(event.toolName)
    )
      return;
    if (
      !event.content.some((p) => p.type === "text" && /[\x1b\x9b]/.test(p.text))
    )
      return;
    return {
      content: event.content.map((p) =>
        p.type === "text" ? { ...p, text: stripVTControlCharacters(p.text) } : p
      ),
    };
  });
  pi.on("tool_execution_end", (event, ctx) => {
    const key = /^[a-zA-Z0-9_.:-]{1,128}$/.test(event.toolName)
      ? event.toolName
      : "other";
    const name = tools.size < 512 || tools.has(key) ? key : "other";
    const row = tools.get(name) ?? { calls: 0, errors: 0, tokens: 0, ms: 0 };
    row.calls++;
    if (event.isError) row.errors++;
    row.ms += Math.round(event.durationMs ?? 0);
    tools.set(name, row);
    if (event.parentToolCallId || !Array.isArray(event.result?.content)) return;
    let chars = 0;
    for (const item of event.result.content) {
      if (item?.type === "text" && typeof item.text === "string")
        chars += item.text.length;
    }
    const size = tokens(chars);
    row.tokens += size;
    if (
      !ctx.hasUI ||
      !cfg.hints ||
      notified ||
      !cfg.warnTokens ||
      size < cfg.warnTokens
    )
      return;
    notified = true;
    ctx.ui.notify(
      `Tool result ~${size} tokens. Select fields or narrow the search. /context tools`,
      "warning"
    );
  });
  pi.on("session_before_compact", ({ preparation }) => {
    if (!cfg.compactLogs) return;
    // Pi serializes only the first 2000 characters. Preserve exit summaries too.
    const shorten = (messages: typeof preparation.messagesToSummarize) =>
      messages.map((m) => {
        if (
          m.role !== "toolResult" ||
          !["bash", "bash_job", "codemode"].includes(m.toolName)
        )
          return m;
        if (!m.content.every((p) => p.type === "text")) return m;
        const original = m.content.map((p) => p.text).join("");
        if (original.length <= 2000) return m;
        const text =
          original.slice(0, 900).replace(/[\uD800-\uDBFF]$/, "") +
          "\n[… middle omitted …]\n" +
          original.slice(-1000).replace(/^[\uDC00-\uDFFF]/, "");
        return { ...m, content: [{ type: "text" as const, text }] };
      });
    preparation.messagesToSummarize = shorten(preparation.messagesToSummarize);
    preparation.turnPrefixMessages = shorten(preparation.turnPrefixMessages);
  });
  pi.on("tool_call", (event, ctx) => {
    if (event.toolName === "codemode" && typeof event.input.code === "string") {
      const limit =
        (ctx.model?.contextWindow ?? Infinity) <= 32768
          ? Math.min(1024, cfg.codeTokens)
          : cfg.codeTokens;
      let code = event.input.code;
      // Only unwrap a single complete JS fence. Never retry a failed script.
      if (cfg.repair) {
        const fenced =
          /^\s*`{3}(?:js|javascript)\s*\r?\n([\s\S]+?)\r?\n`{3}\s*$/i.exec(
            code
          );
        if (fenced && !fenced[1].includes("```")) code = fenced[1];
      }
      event.input.code = budgetCode(code, limit);
    }
  });
}
