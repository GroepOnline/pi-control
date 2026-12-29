import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { WorkbenchSettings } from "./settings";

export function truncated(details: unknown) {
  if (!details || typeof details !== "object") return false;
  const d = details as Record<string, unknown>;
  return (
    d.truncated === true ||
    d.linesTruncated === true ||
    (!!d.truncation &&
      typeof d.truncation === "object" &&
      "truncated" in d.truncation &&
      d.truncation.truncated === true) ||
    [d.entryLimitReached, d.matchLimitReached, d.resultLimitReached].some(
      (v) => typeof v === "number" && v > 0
    )
  );
}

const helpers = new Map([
  ["read", "read with offset/limit"],
  ["grep", "narrow the pattern or path"],
  ["ffgrep", "narrow the pattern or path"],
  ["bash", "select fields before printing"],
  ["bash_job", "filter retained tails with contains"],
  ["codemode", "return selected fields only"],
]);

// Extract flags while Pi owns the input. No file reads, project scripts or stored source.
export function registerHousekeeping(
  pi: ExtensionAPI,
  settings: () => WorkbenchSettings,
  failures: () => string[]
) {
  const changes = new Map<string, { json: boolean; conflict: boolean }>();
  const cuts = new Map<string, number>();
  let cold = false,
    pending = "",
    last = "";
  let announced = new Set<string>();
  let armed = false;
  function reset() {
    changes.clear();
    cuts.clear();
    cold = false;
    pending = "";
    last = "";
    announced.clear();
    armed = false;
  }
  pi.on("session_start", reset);
  pi.on("session_tree", reset);
  pi.on("session_shutdown", reset);
  pi.on("tool_result", ({ toolName, input, isError }) => {
    if (
      isError ||
      !settings().housekeeping ||
      (toolName !== "write" && toolName !== "edit")
    )
      return;
    const path = input?.path;
    if (typeof path !== "string" || path.length > 1024) return;
    changes.delete(path);
    const write = toolName === "write";
    const edits = input.edits;
    const parts = write
      ? [input.content]
      : Array.isArray(edits) && edits.length <= 32
        ? edits.map((e) => e?.newText)
        : [];
    let size = 0,
      conflict = false,
      json = false;
    for (const text of parts) {
      if (typeof text !== "string" || (size += text.length) > 65536) return;
      if (/^<<<<<<< .+$/m.test(text) && /^>>>>>>> .+$/m.test(text))
        conflict = true;
      if (write && path.endsWith(".json")) {
        try {
          JSON.parse(text);
        } catch {
          json = true;
        }
      }
    }
    if (!parts.length) return;
    if (changes.size === 16) changes.delete(changes.keys().next().value!);
    changes.set(path, { json, conflict });
  });

  pi.on("agent_end", () => {
    armed = false;
    if (!cold || !settings().housekeeping) return;
    cold = false;
    const flags = [...changes.values()];
    const invalidJson = flags.filter((f) => f.json).length;
    const conflicts = flags.filter((f) => f.conflict).length;
    const repeated = [...cuts]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => b[1] - a[1])[0];
    const count = flags.length;
    cuts.clear();
    changes.clear();
    if (!count && !repeated) return;
    pending = [
      invalidJson && invalidJson + " invalid JSON write(s)",
      conflicts && conflicts + " conflict marker pair(s)",
      repeated && repeated[1] + " truncations: " + helpers.get(repeated[0]),
    ]
      .filter(Boolean)
      .join(" · ");
    last =
      "Cold cache · " +
      count +
      " recent changes checked\n" +
      (pending || "No flags in sampled changes.");
    pi.events.emit(
      "pi-control:housekeeping",
      Object.freeze({
        version: 1,
        checked: count,
        invalidJson,
        conflicts,
        truncated: repeated?.[1] ?? 0,
      })
    );
  });
  pi.on("before_agent_start", (event) => {
    if (!settings().housekeeping) {
      reset();
      return;
    }
    armed = !event.systemPromptOptions.forceSystemPrompt;
  });
  pi.on("context", ({ messages }) => {
    if (!armed || !settings().housekeeping) return;
    armed = false;
    const unread = failures();
    const fresh = unread.filter((id) => !announced.has(id)).slice(0, 3);
    announced = new Set([
      ...unread.filter((id) => announced.has(id)),
      ...fresh,
    ]);
    const note = [
      pending,
      fresh.length && "Unread failed jobs: " + fresh.join(", "),
    ]
      .filter(Boolean)
      .join(" · ");
    pending = "";
    if (note)
      return {
        messages: [
          ...messages,
          {
            role: "custom",
            customType: "pi-control:checks",
            content: "Local signals, if relevant: " + note,
            display: false,
            timestamp: Date.now(),
          },
        ],
      };
  });
  return {
    reset,
    dropped() {
      if (settings().housekeeping) cold = true;
    },
    cut(name: string) {
      if (settings().housekeeping && helpers.has(name))
        cuts.set(name, (cuts.get(name) ?? 0) + 1);
    },
    status: () => last,
  };
}
