import { expect, it, vi } from "vitest";
import { createMockPi } from "./helpers";
import { readProviderCard } from "../workbench/provider-card";

it("uses the current provider's local snapshot, not another account or terminal escape", () => {
  const receive = vi.fn();
  const off = vi.fn();
  const emit = vi.fn(() => {
    receive.mock.lastCall![1]({
      version: 1,
      provider: "other",
      title: "Wrong",
      lines: ["foreign"],
    });
    receive.mock.lastCall![1]({
      version: 1,
      provider: "openai-codex",
      title: "OpenAI\x1b[2J",
      lines: ["5h 95% left\nSource: OpenAI"],
    });
  });
  const pi = createMockPi({
    events: { on: receive.mockReturnValue(off), emit },
  });
  expect(readProviderCard(pi, "openai-codex")).toBe(
    "OpenAI\n5h 95% left Source: OpenAI"
  );
  expect(emit).toHaveBeenCalledExactlyOnceWith(
    "pi-control:provider-card:request",
    {}
  );
  expect(off).toHaveBeenCalledTimes(1);
  expect(pi.sendUserMessage).not.toHaveBeenCalled();
});
