import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import type { ExtensionAPI, Skill } from "@earendil-works/pi-coding-agent";

const largeResult = 8192;
const kib = (bytes: number) => `${Math.ceil(bytes / 1024)} KiB`;

function family(name: string) {
  if (name.startsWith("mcp__")) return "MCP";
  if (name === "bash_job" || name === "bash") return "Bash";
  if (name === "codemode") return "Code Mode";
  if (name === "read" || name === "grep" || name === "ffgrep") return "files";
  return "other";
}

// Change only discovery text. Pi still owns /skill commands, paths and invocation policy.
export function compactCatalog(skills: Skill[], home: string) {
  const roots = [join(home, ".agents/skills"), join(home, ".pi/agent/skills")];
  const names = new Map<string, string[]>();
  const full = skills.filter((skill) => {
    if (skill.disableModelInvocation) return true;
    if (skill.filePath.startsWith(roots[0] + "/_archived/")) return false;
    if (!/^[a-z0-9-]+$/.test(skill.name)) return true;
    const root = roots.find((dir) => skill.filePath === join(dir, skill.name, "SKILL.md"));
    if (!root) return true;
    const group = names.get(root) ?? [];
    group.push(skill.name);
    names.set(root, group);
    return false;
  });
  const lines = [...names].map(([dir, group]) => `${dir}: ${group.join(" ")}`);
  if (lines.length) lines.unshift(
    "For a matching local skill, read <directory>/<name>/SKILL.md before acting. Resolve references relative to it. Search descriptions only if ambiguous.",
  );
  return { full, index: lines.join("\n") };
}

export default function chefUsage(pi: ExtensionAPI) {
  const root = join(homedir(), ".local/lib/chef-usage");
  const local = (file: string) => existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8").trim() : "";
  const policy = local("agent-policy.txt");
  const host = local("machine");
  let warned = 0;
  let notified = false;
  let count = 0;
  let total = 0;
  const sizes = new Map<string, number>();
  pi.on("session_start", () => {
    warned = 0;
    count = 0;
    total = 0;
    notified = false;
    sizes.clear();
  });
  pi.registerCommand("chef-context", {
    description: "Context window and top-level tool text by family since session start (no content stored)",
    handler: async (_args, ctx) => {
      const usage = ctx.getContextUsage();
      const window = usage?.tokens == null ? "Context unknown" : `${usage.tokens} / ${usage.contextWindow} tokens`;
      const breakdown = [...sizes].sort((a, b) => b[1] - a[1]).map(([key, n]) => `${key}: ${kib(n)}`);
      ctx.ui.notify([window, `${count} results: ${kib(total)}`, ...breakdown].join(" · "), "info");
    },
  });
  pi.on("before_agent_start", (event, ctx) => {
    const usage = ctx.hasUI ? ctx.getContextUsage() : undefined;
    if (usage?.tokens != null) {
      const { tokens, contextWindow } = usage;
      const fill = contextWindow > 0 ? tokens / contextWindow : 0;
      const level = tokens >= 150000 || fill >= 0.9 ? 3 : tokens >= 100000 || fill >= 0.75 ? 2 : tokens >= 80000 || fill >= 0.6 ? 1 : 0;
      if (level > warned) {
        const tip = ["", "narrow scope", "compact context", "hand off to a fresh session"][level];
        ctx.ui.notify(`${tokens} tokens (${Math.round(fill * 100)}%): ${tip}. /chef-context for details.`, "warning");
      }
      warned = level;
    }
    notified = false;
    const options = event.systemPromptOptions;
    if (!options) return;
    if (policy && !options.promptGuidelines.includes(policy)) options.promptGuidelines.push(policy);
    if (process.env.CHEF_PI_FULL_SKILLS === "1" || options.forceSystemPrompt ||
        !options.selectedTools.some((name) => name === "read" || name === "bash")) return;
    const { full, index } = compactCatalog(options.skills, homedir());
    options.skills = full;
    if (index) options.sections.chef_skills = index;
  });
  pi.on("tool_result", (event, ctx) => {
    if (!ctx.hasUI || event.parentToolCallId) return;
    const bytes = event.content.reduce((n, item) =>
      item.type === "text" ? n + Buffer.byteLength(item.text) : n, 0);
    const key = family(event.toolName);
    count++;
    total += bytes;
    sizes.set(key, (sizes.get(key) ?? 0) + bytes);
    if (notified || bytes < largeResult) return;
    notified = true;
    ctx.ui.notify(`Tool output: ${kib(bytes)}. Limit rows or select fields in Code Mode. /chef-context for totals.`, "warning");
  });
  pi.on("tool_call", async (event) => {
    const name = event.toolName.toLowerCase().split("__").pop();
    if (name === "read_board" || name === "swarm_wait") {
      return { block: true, reason: "Use a completion event instead of LLM polling." };
    }
  });
  pi.on("agent_settled", () => {
    if (host === "jan" || host === "probook") {
      execFile("systemctl", ["--user","start","--no-block","chef-usage@" + host + ".service"], {timeout: 2000}, () => {});
    }
  });
}
