import type { ToolLoadout } from "@earendil-works/pi-coding-agent";

const labels = {
  pi_session: "history/fork",
  pi_model: "providers/thinking",
  pi_tool: "list/inspect",
  pi_state: "snapshot/diff",
  pi_verify: "checks",
};
type Name = keyof typeof labels;
export function adminHint(active: readonly string[]) {
  const names = (Object.keys(labels) as Name[]).filter((n) =>
    active.includes(n)
  );
  if (!names.length) return;
  return (
    "Pi via codemode: " +
    names.map((n) => n + " " + labels[n]).join(", ") +
    `. Schema: return await api("${names[0]}").`
  );
}

// Only project schemas; permissions, activation and the underlying tools are unchanged.
export function presentation(name: Name) {
  if (process.env.PI_CONTROL_WORKBENCH !== "1") return {};
  return {
    prepareLoadout({ declared, callable }: ToolLoadout) {
      if (
        declared.some((t) => t.name === "codemode") &&
        callable.some((t) => t.name === name)
      )
        return { hiddenDeclarations: [name] };
    },
    directCallError(attempt: string, { declared, registered }: ToolLoadout) {
      // Missing names only, never a denied call or a tool registered by someone else.
      if (
        attempt.length > 32 ||
        attempt.toLowerCase().replace("-", "_").replace(/s$/, "") !== name ||
        registered.some((t) => t.name === attempt) ||
        !declared.some((t) => t.name === name)
      )
        return;
      const hint = declared.some((t) => t.name === "codemode")
        ? `codemode: return await api("${name}")`
        : name;
      return `Unknown Pi tool. ${labels[name]} → ${hint}. Nothing ran.`;
    },
  };
}
