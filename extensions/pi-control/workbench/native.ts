import type {
  ExtensionAPI,
  ExtensionToolContext,
} from "@earendil-works/pi-coding-agent";

// A callable-only tool is not permission to widen the active tool set.
export function available(
  pi: ExtensionAPI,
  ctx: ExtensionToolContext,
  name: string
) {
  return (
    pi.getActiveTools().includes(name) &&
    ctx.tools.some((tool) => tool.name === name)
  );
}

export function answer(text: string, isError = false) {
  return {
    content: [{ type: "text" as const, text }],
    isError,
    details: undefined,
  };
}
