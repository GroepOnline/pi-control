import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { available, answer } from "./native";

const indexed = new Set(["fffind", "ffgrep", "outline"]);
const declarations = String.raw`^\s*(?:(?:export|default|declare|public|private|static|abstract|async|pub)\s+)*(?:(?:class|interface|enum|type|function|def|struct|trait|fn|func|module|namespace|impl|record)\s+|const\s+\w+\s*=\s*(?:async\s*)?\(|#{1,6}\s+)`;

export function localConstraint(path: unknown) {
  if (path === undefined) return true;
  if (typeof path !== "string") return false;
  const scoped = path.trim();
  return (
    !/^(?:[~\/]|[a-z]:)/i.test(scoped) &&
    !scoped.includes("\\") &&
    !scoped.split("/").includes("..")
  );
}

export function registerSearch(pi: ExtensionAPI, focus: boolean) {
  if (focus) {
    pi.on("tool_call", (event) => {
      if (
        !indexed.has(event.toolName) ||
        ("path" in event.input && !localConstraint(event.input.path)) ||
        ("cursor" in event.input && event.input.cursor != null)
      ) {
        return {
          block: true,
          reason:
            "Index focus: only workspace fffind, ffgrep and indexed outline; no external paths or saved cursors.",
        };
      }
    });
    pi.on("before_agent_start", (event, ctx) => {
      const active = pi.getActiveTools();
      const names = active.filter((name) => indexed.has(name));
      if (names.length !== active.length) pi.setActiveTools(names);
      if (!names.includes("ffgrep") && !names.includes("fffind")) {
        if (ctx.hasUI)
          ctx.ui.notify(
            "Index focus: no active pi-tools index. Other tools stay blocked.",
            "warning"
          );
      }
      const options = event.systemPromptOptions;
      const tip =
        "Index focus: search the workspace with fffind, ffgrep and outline only. Do not retry blocked tools.";
      if (!options.forceSystemPrompt && !options.promptGuidelines.includes(tip))
        options.promptGuidelines.push(tip);
    });
  }
  pi.registerCommand("focus", {
    description: "Show the current indexed tool policy",
    handler: async (_args, ctx) => {
      const names = pi.getActiveTools().filter((name) => indexed.has(name));
      ctx.ui.notify(
        `Index focus: ${focus ? "on" : "off"} · ${names.join(", ") || "no index tools"}. Set PI_CONTROL_FOCUS=1 at launch for index-only calls.`,
        "info"
      );
    },
  });
  pi.registerTool({
    name: "outline",
    label: "Outline",
    description:
      "Declaration and heading lines for a file, directory (src/) or glob (*.ts). Heuristic, not a syntax tree. Prefers the active FFF index, otherwise native grep for paths.",
    promptGuidelines: focus
      ? []
      : [
          "Use fffind for paths, outline for structure and ffgrep for identifiers when active. With Bash, filter before returning: rg -l for paths, jq for JSON, fzf --filter for noninteractive matches.",
        ],
    parameters: Type.Object(
      {
        path: Type.Optional(Type.String({ maxLength: 1024 })),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 80 })),
      },
      { additionalProperties: false }
    ),
    reachesTools: () => (focus ? ["ffgrep"] : ["ffgrep", "grep"]),
    async execute(_id, args, signal, _update, ctx) {
      const fff = available(pi, ctx, "ffgrep");
      const fail = (text: string) => answer(text, true);
      if (signal?.aborted || !localConstraint(args.path))
        return fail("Use a workspace-relative path.");
      if (!fff && (focus || !available(pi, ctx, "grep")))
        return fail(
          "Index unavailable. Enable pi-tools ffgrep before starting."
        );
      const base = { pattern: declarations, limit: args.limit ?? 30 };
      const path = args.path?.trim();
      const query = fff
        ? { ...base, compact: true, ...(path ? { path } : {}) }
        : {
            ...base,
            ...(path && /[*?{\[]/.test(path)
              ? { glob: path }
              : path
                ? { path }
                : {}),
          };
      const outcome = await ctx.executeTool(fff ? "ffgrep" : "grep", query, {
        signal,
      });
      const text = outcome.result.content
        .flatMap((p) => (p.type === "text" ? [p.text] : []))
        .join("\n");
      const preview =
        text.length <= 8000
          ? text
          : text.slice(0, 7960).replace(/[\uD800-\uDBFF]$/, "") +
            "\n[truncated; narrow path]";
      const result = answer(preview, outcome.isError);
      return text.length > 8000
        ? { ...result, details: { truncated: true } }
        : result;
    },
  });
}
