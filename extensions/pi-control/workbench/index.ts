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
  const jobStatus = registerJobs(pi, settings);
  registerContext(pi, settings);
  registerOutput(pi, settings);
  if (process.env.PI_CONTROL_HASHLINE === "1") registerHashline(pi);

  pi.registerCommand("workbench", {
    description:
      "Current tools, jobs and context commands. No probes or changes.",
    handler: async (_args, ctx) => {
      const active = new Set(pi.getActiveTools());
      const commands = new Set(pi.getCommands().map((command) => command.name));
      const names = (...tools: string[]) =>
        tools.filter((name) => active.has(name)).join(", ") || "none active";
      const lines = [
        focus ? "Workbench · index focus only" : "Workbench · active tools",
        "Search · " + names("fffind", "ffgrep", "outline", "find", "grep"),
        "Files · " + names("read", "edit", "write", "pi_hashline"),
        "Run · " + names("bash", "bash_job", "codemode"),
        "Jobs · " + jobStatus() + " · /bash-jobs",
        "Window · /context compact | summary | tokens | cache",
        "Usage · /context files | tools | find <name> | json",
        "Policy · /focus · /context settings",
      ];
      if (commands.has("zai-cache"))
        lines.push("Provider diagnostics · /zai-cache");
      for (const skill of ["cli-search-tools", "jupyter-notebook"]) {
        if (commands.has("skill:" + skill))
          lines.push("Skill · /skill:" + skill);
      }
      ctx.ui.notify(lines.join("\n"), "info");
    },
  });
}
