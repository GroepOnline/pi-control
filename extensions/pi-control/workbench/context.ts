import type {
  ExtensionAPI,
  ContextUsage,
} from "@earendil-works/pi-coding-agent";
import { usageMeter, usageLine } from "./usage";
import { brailleBar } from "../motion/glyphs";
import type { WorkbenchSettings } from "./settings";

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

const fileTools = new Set([
  "read",
  "write",
  "edit",
  "find",
  "grep",
  "ls",
  "fffind",
  "ffgrep",
  "outline",
  "pi_hashline",
]);
function pressure(usage: ContextUsage | undefined) {
  if (usage?.tokens == null || usage.contextWindow <= 0) return;
  const { tokens, contextWindow } = usage;
  const fill = tokens / contextWindow;
  const level =
    tokens >= 150000 || fill >= 0.9
      ? 3
      : tokens >= 100000 || fill >= 0.75
        ? 2
        : tokens >= 80000 || fill >= 0.6
          ? 1
          : 0;
  return {
    level,
    fill,
    advice: [
      "",
      "Narrow searches",
      "Review /context tools",
      "Consider /compact",
    ][level],
  };
}

export function registerContext(
  pi: ExtensionAPI,
  settings: () => WorkbenchSettings,
  jobs: () => {
    pending: number;
    ready: number;
    retained: number;
    capacity: number;
  }
) {
  let toolset: string | undefined;
  let warned = 0;
  let notified = false;
  let stats = totals();
  let meter = usageMeter();
  let previous:
    | { prompt: number; model: string; time: number; hasCache: boolean }
    | undefined;
  const tools = new Map<string, ToolStats>();
  const agents = { started: 0, completed: 0, failed: 0, compacted: 0 };
  const subscriptions = (
    ["started", "completed", "failed", "compacted"] as const
  ).map((key) =>
    pi.events.on("subagents:" + key, () => {
      agents[key]++;
    })
  );
  pi.on("session_shutdown", () => {
    for (const unsubscribe of subscriptions) unsubscribe();
  });
  pi.on("session_start", () => {
    warned = 0;
    notified = false;
    previous = undefined;
    stats = totals();
    meter = usageMeter();
    toolset = undefined;
    agents.started = 0;
    agents.completed = 0;
    agents.failed = 0;
    agents.compacted = 0;
    tools.clear();
  });
  function resetComparison() {
    previous = undefined;
    stats.warmRead = 0;
    stats.warmPrompt = 0;
  }
  pi.on("session_tree", () => {
    resetComparison();
    warned = 0;
  });
  pi.on("session_compact", () => {
    resetComparison();
    warned = 0;
    stats.compacted++;
  });
  pi.on("message_end", ({ message: m }) => {
    if (m.role !== "assistant") return;
    const prompt = meter.record(m);
    if (!prompt) return;
    const { input, output, cacheRead, cacheWrite } = m.usage;
    stats.input += input;
    stats.output += output;
    stats.read += cacheRead;
    stats.write += cacheWrite;
    stats.requests++;
    const model = JSON.stringify([
      m.provider,
      m.model,
      m.responseModel ?? m.model,
    ]);
    if (previous && previous.model !== model) resetComparison();
    const hasCache = Boolean(previous?.hasCache || cacheRead || cacheWrite);
    // Like Pi notices.cacheMisses: compare only overlapping prompts above the noise floor.
    if (previous) {
      stats.warmRead += cacheRead;
      stats.warmPrompt += prompt;
    }
    if (previous && hasCache) {
      const missed = Math.min(previous.prompt, prompt) - cacheRead;
      if (missed > 1024) {
        stats.misses++;
        stats.missed += missed;
        const gap = Math.max(
          0,
          Math.round((m.timestamp - previous.time) / 60000)
        );
        stats.lastMiss = `${gap}m between requests`;
      }
    }
    previous = { prompt, model, time: m.timestamp, hasCache };
  });

  pi.registerCommand("context", {
    description:
      "Window, token use, cache and tool errors since start. /context [compact|summary|tokens|mark|delta|providers|files|tools|cache|find <name>|settings|json]",
    handler: async (args, ctx) => {
      const view = args.trim();
      if (view === "mark") {
        meter.mark();
        return ctx.ui.notify(
          "Token baseline set. Use /context delta after the work.",
          "info"
        );
      }
      const measured = meter.snapshot();
      if (view === "delta")
        return ctx.ui.notify(
          measured.segment
            ? usageLine("Since mark", measured.segment)
            : "Use /context mark before measuring.",
          "info"
        );
      if (view === "tokens")
        return ctx.ui.notify(
          [
            usageLine("Session", measured.session),
            usageLine("Latest run", measured.run),
          ].join("\n\n"),
          "info"
        );
      if (view === "providers") {
        const rows = meter.rows();
        const lines = rows.slice(-10).map((row) => {
          const prompt = row.input + row.read + row.write;
          const speed =
            row.outputTokensPerSecond === null
              ? "unknown"
              : row.outputTokensPerSecond + " output tok/s";
          return [
            usageLine(row.provider + "/" + row.model, row),
            `Cache ${percent(row.read, prompt)} · ${row.errors} errors · ${row.aborted} aborted`,
            `Mean ${row.meanDurationMs === null ? "unknown" : row.meanDurationMs + " ms"} · ${speed} (${row.timedRequests} timed)`,
          ].join("\n");
        });
        if (rows.length > 10)
          lines.push("Showing 10 providers/models. See /context json for all.");
        return ctx.ui.notify(
          lines.join("\n\n") || "No provider samples.",
          "info"
        );
      }
      if (view === "settings")
        return ctx.ui.notify(
          "workbench: " + JSON.stringify(settings()),
          "info"
        );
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
      const p = pressure(usage);
      const window =
        p && usage?.tokens != null
          ? `Window ${brailleBar(p.fill, 12)} ${percent(p.fill, 1)} · ${usage.tokens}/${usage.contextWindow} · ${Math.max(0, usage.contextWindow - usage.tokens)} free`
          : "Window unknown";
      if (view === "compact") return ctx.ui.notify(window, "info");
      const rows = [...tools]
        .filter(([name]) => view !== "files" || fileTools.has(name))
        .map(([name, row]) => ({ name, ...row }));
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
            usage: measured,
            providers: meter.rows(),
            jobs: jobs(),
            agents,
            tools: rows,
          }),
          "info"
        );
        return;
      }
      const lines = [
        window,
        ...(p?.advice ? [p.advice] : []),
        `Assistant · ${prompt + stats.output} tokens · ${stats.requests} requests · ${stats.compacted} compactions`,
        `Input ${stats.input} fresh + ${stats.write} written + ${stats.read} reused (${percent(stats.read, prompt)}) · output ${stats.output}`,
      ];
      if (view === "summary") {
        lines.push(
          `Tools · ${total.calls} calls · ${total.errors} errors · ~${total.tokens} result tokens`
        );
        return ctx.ui.notify(lines.join("\n"), "info");
      }
      if (stats.warmPrompt && previous?.hasCache)
        lines.push(
          `Warm reuse ${percent(stats.warmRead, stats.warmPrompt)} · ${stats.warmRead}/${stats.warmPrompt} tokens`
        );
      if (stats.misses)
        lines.push(
          `${stats.misses} miss(es) · ~${stats.missed} reprocessed · last: ${stats.lastMiss}`
        );
      if (view === "cache" || stats.misses)
        lines.push(
          !previous?.hasCache
            ? "No current cache activity reported; no savings assumed."
            : !stats.warmPrompt
              ? "Waiting for a second request on this model."
              : stats.warmRead / stats.warmPrompt < 0.3
                ? "Low warm reuse. Keep the model, tools and prompt prefix stable."
                : "Reuse is not a reduction in window size."
        );
      if (Object.values(agents).some(Boolean)) {
        lines.push(
          `Subagents · ${agents.started} started · ${agents.completed} completed · ${agents.failed} failed/stopped · ${agents.compacted} compactions`
        );
      }
      rows.sort((a, b) => b.errors - a.errors || b.tokens - a.tokens);
      lines.push(
        `${view === "files" ? "File tools" : "Tools"} · ${total.calls} calls · ${total.errors} errors · ~${total.tokens} result tokens (outer text only)`
      );
      if (view !== "cache") {
        const top = rows.reduce<(typeof rows)[number] | undefined>(
          (a, r) => (!a || r.tokens > a.tokens ? r : a),
          undefined
        );
        if (top?.tokens)
          lines.push(`Largest: ${top.name} ~${top.tokens} tokens`);
        for (const r of rows.slice(
          0,
          view === "tools" || view === "files" ? rows.length : 4
        )) {
          lines.push(
            `${r.name}: ${r.errors}/${r.calls} errors · ~${r.tokens} tokens · ${r.ms} ms`
          );
        }
      }
      ctx.ui.notify(lines.join("\n"), "info");
    },
  });

  pi.on("before_agent_start", (event, ctx) => {
    meter.startRun();
    const next = JSON.stringify(event.systemPromptOptions.selectedTools);
    if (toolset !== undefined && toolset !== next) resetComparison();
    toolset = next;
    notified = false;
    const usage =
      ctx.hasUI && settings().hints ? ctx.getContextUsage() : undefined;
    const p = pressure(usage);
    if (!p) return;
    if (p.level > warned)
      ctx.ui.notify(`Window ${percent(p.fill, 1)} · ${p.advice}`, "warning");
    warned = p.level;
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
    const cfg = settings();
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
}
