import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { adminHint } from "./catalog";
import { stripVTControlCharacters } from "node:util";
import type { WorkbenchSettings } from "./settings";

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

export function registerOutput(
  pi: ExtensionAPI,
  settings: () => WorkbenchSettings
) {
  pi.on("before_agent_start", (event) => {
    const options = event.systemPromptOptions;
    if (
      options.forceSystemPrompt ||
      !options.selectedTools.includes("codemode")
    )
      return;
    const tip =
      (adminHint(options.selectedTools) ??
        "Codemode: return await api({query:'…'}) first.") +
      " JSON: JS in code; grammar: raw JS. Return selected fields.";
    if (!options.promptGuidelines.includes(tip))
      options.promptGuidelines.push(tip);
  });
  pi.on("tool_result", (event) => {
    if (
      !settings().stripAnsi ||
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
  pi.on("session_before_compact", ({ preparation }) => {
    if (!settings().compactLogs) return;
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
    const cfg = settings();
    if (event.toolName === "codemode" && typeof event.input.code === "string") {
      const limit =
        (ctx.model?.contextWindow ?? Infinity) <= 32768
          ? Math.min(1024, cfg.codeTokens)
          : cfg.codeTokens;
      let code = event.input.code;
      // Only unwrap a single complete JS fence. Never retry a failed script.
      if (cfg.repair) {
        const fenced =
          /^\s*`{3}(?:js|javascript)[ \t]*\r?\n([\s\S]+?)\r?\n`{3}\s*$/i.exec(
            code
          );
        if (fenced && !fenced[1].includes("```")) code = fenced[1];
      }
      event.input.code = budgetCode(code, limit);
    }
  });
}
