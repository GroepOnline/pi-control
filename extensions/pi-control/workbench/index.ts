import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { workbenchSettings } from "./settings";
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
  registerContext(pi, settings, jobs.summary);
  registerOutput(pi, settings);
  if (process.env.PI_CONTROL_HASHLINE === "1") registerHashline(pi);

  pi.registerCommand("workbench", {
    description:
      "Active tools, checks and tasks. /workbench [check|tasks [pending|ready|failed|json]]",
    handler: async (args, ctx) => {
      const tasks = /^tasks(?:\s+(pending|ready|failed|json))?$/.exec(
        args.trim()
      );
      if (tasks) return ctx.ui.notify(jobs.list(tasks[1]), "info");
      const { pending, capacity, ready, retained } = jobs.summary();
      const active = new Set(pi.getActiveTools());
      const commands = new Set(pi.getCommands().map((command) => command.name));
      const names = (...tools: string[]) =>
        tools.filter((name) => active.has(name)).join(", ") || "none active";
      if (args.trim() === "check") {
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
        return ctx.ui.notify(
          issues.join("\n") ||
            "No active-tool conflicts detected. Permissions and provider health not tested.",
          issues.length ? "warning" : "info"
        );
      }
      const lines = [
        focus ? "Workbench · index focus only" : "Workbench · active tools",
        "Search · " + names("fffind", "ffgrep", "outline", "find", "grep"),
        "Files · " + names("read", "edit", "write", "pi_hashline"),
        "Run · " + names("bash", "bash_job", "codemode"),
        `Jobs · ${pending}/${capacity} pending · ${ready} ready · ${retained} retained`,
        "Tasks · /workbench tasks [pending|ready|failed|json]",
        "Checks · /workbench check · /context providers",
        "Window · /context compact | summary | cache",
        "Model tokens · /context tokens | mark | delta",
        "Usage · /context files | tools | find <name> | json",
        "Policy · /focus · /context settings",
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
        if (commands.has("skill:" + skill))
          lines.push("Skill · /skill:" + skill);
      }
      ctx.ui.notify(lines.join("\n"), "info");
    },
  });
}
