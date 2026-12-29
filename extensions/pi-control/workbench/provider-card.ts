import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { stripVTControlCharacters } from "node:util";

// This is a local, display-only adapter. A provider owns credentials and fetches.
export function readProviderCard(pi: ExtensionAPI, provider?: string) {
  if (!provider) return;
  let card: string | undefined;
  const off = pi.events.on("pi-control:provider-card", (value: unknown) => {
    if (!value || typeof value !== "object") return;
    const {
      version,
      provider: id,
      title,
      lines,
    } = value as Record<string, unknown>;
    if (
      version !== 1 ||
      id !== provider ||
      typeof title !== "string" ||
      !Array.isArray(lines) ||
      lines.length > 10 ||
      !lines.every((line) => typeof line === "string")
    )
      return;
    const clean = (line: string) =>
      stripVTControlCharacters(line.slice(0, 256)).replace(
        /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,
        " "
      );
    card = [title, ...lines].map(clean).join("\n");
  });
  try {
    pi.events.emit("pi-control:provider-card:request", {});
    return card;
  } finally {
    off();
  }
}
