import { registerHousekeeping } from "./housekeeping";
import { registerPanel } from "./panel";
import { readProviderCard } from "./provider-card";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { workbenchSettings, adjust } from "./settings";
import { registerJobs } from "./jobs";
import { registerHashline } from "./hashline";
import { registerSearch } from "./search";
import { registerContext } from "./context";
import { registerOutput } from "./output";

export function registerWorkbench(pi: ExtensionAPI) {
  let cfg = workbenchSettings({});
  const settings = () => cfg;
  pi.on("session_start", () => {
    cfg = workbenchSettings(pi.getSettings());
  });
  const focus = process.env.PI_CONTROL_FOCUS === "1";
  registerSearch(pi, focus);
  const jobs = registerJobs(pi, settings);
  const checks = registerHousekeeping(pi, settings, jobs.failures);
  const report = registerContext(pi, settings, jobs.summary, checks);
  registerOutput(pi, settings);
  if (process.env.PI_CONTROL_HASHLINE === "1") registerHashline(pi);

  function overview(check = false) {
    const { pending, capacity, ready, retained } = jobs.summary();
    const active = new Set(pi.getActiveTools());
    const commands = new Set(pi.getCommands().map((command) => command.name));
    const names = (...tools: string[]) =>
      tools.filter((name) => active.has(name)).join(", ") || "none active";
    if (check) {
      const issues: string[] = [];
      if (focus && !active.has("fffind") && !active.has("ffgrep"))
        issues.push("Index focus without an active index");
      if (!focus && active.has("bash_job") && !active.has("bash"))
        issues.push("Cannot start jobs: native Bash inactive");
      if (
        active.has("outline") &&
        !active.has("ffgrep") &&
        (focus || !active.has("grep"))
      )
        issues.push("No active outline backend");
      if (
        !focus &&
        active.has("pi_hashline") &&
        (!active.has("read") || !active.has("edit"))
      )
        issues.push("Hashline needs active read and edit for changes");
      if (pending >= capacity)
        issues.push("All slots in use: wait with until:any");
      if (ready) issues.push(ready + " uncollected: /workbench tasks ready");
      return issues.join("\n");
    }
    const lines = [
      focus ? "Workbench · index focus only" : "Workbench · active tools",
      "Search · " + names("fffind", "ffgrep", "outline", "find", "grep"),
      "Files · " + names("read", "edit", "write", "pi_hashline"),
      "Run · " + names("bash", "bash_job", "codemode"),
      `Jobs · ${pending}/${capacity} pending · ${ready} ready · ${retained} retained`,
    ];
    const diagnostics = [
      "provider-usage",
      "provider-insights",
      "codex-usage",
      "zai-cache",
      "zai-usage",
    ].filter((name) => commands.has(name));
    if (diagnostics.length)
      lines.push("Provider commands · /" + diagnostics.join(" · /"));
    for (const skill of ["cli-search-tools", "jupyter-notebook"]) {
      if (commands.has("skill:" + skill)) lines.push("Skill · /skill:" + skill);
    }
    return lines.join("\n");
  }
  const clean =
    "No active-tool conflicts detected. Permissions and provider health not tested.";
  const open = registerPanel(
    pi,
    (view, ctx) => {
      if (view === "overview")
        return [report("summary", ctx), overview(true)]
          .filter(Boolean)
          .join("\n\n");
      if (view === "tasks") return jobs.list();
      if (view === "checks")
        return [checks.status(), overview(true) || clean]
          .filter(Boolean)
          .join("\n\n");
      if (view === "search") return overview();
      if (view === "sessions")
        return [
          "Current · " + (pi.getSessionName() || "Unnamed"),
          ctx.sessionManager.getSessionFile()
            ? "Saved in Pi"
            : "Ephemeral · export before closing",
          "",
          "R   Resume a saved session",
          "N   Name this run for later",
          "T   Browse the session tree",
          "E   Export a full evaluation",
          "",
          "Stages a command for review. Exports may include sensitive data.",
        ].join("\n");
      if (view === "providers") {
        const card = readProviderCard(pi, ctx.model?.provider);
        return [card, "Pi session timings", report(view, ctx)]
          .filter(Boolean)
          .join("\n\n");
      }
      if (view === "tokens")
        return report("tokens", ctx) + "\n\n" + report("delta", ctx);
      return report(view, ctx);
    },
    settings,
    (key, step) => {
      cfg = key ? adjust(cfg, key, step) : workbenchSettings(pi.getSettings());
      if (!cfg.housekeeping) checks.reset();
    }
  );
  const interactive = (ctx: ExtensionContext) =>
    ctx.mode === "tui" && ctx.hasUI;
  pi.registerCommand("context", {
    description: "Usage and cache · F6 for all views",
    handler: async (args, ctx) => {
      const view = args.trim();
      if (!view && interactive(ctx)) return open(ctx, "tokens");
      ctx.ui.notify(report(view, ctx), "info");
    },
  });
  pi.registerCommand("workbench", {
    description: "Pi Control · F6 to open · / to find tools and commands",
    handler: async (args, ctx) => {
      const view = args.trim();
      if (!view && interactive(ctx)) return open(ctx);
      const tasks = /^tasks(?:\s+(pending|ready|failed|json))?$/.exec(view);
      if (tasks) return ctx.ui.notify(jobs.list(tasks[1]), "info");
      if (view === "check") {
        const issues = overview(true);
        return ctx.ui.notify(issues || clean, issues ? "warning" : "info");
      }
      ctx.ui.notify(overview(), "info");
    },
  });
}
