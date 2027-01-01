import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const COMPLETION_GUIDELINE =
  "Before reporting completion, verify changed behavior with the owner's available checks. " +
  "State VERIFIED, PARTIAL, BLOCKED or UNKNOWN and the smallest remaining gap; " +
  "a lifecycle event, tool success or generated artifact alone is not runtime proof.";

export default function agentContract(pi: ExtensionAPI) {
  pi.on("before_agent_start", (event) => {
    const guidelines = event.systemPromptOptions.promptGuidelines;
    if (!guidelines.includes(COMPLETION_GUIDELINE)) {
      guidelines.push(COMPLETION_GUIDELINE);
    }
  });

  pi.registerCommand("agent-status", {
    description: "Show local model/tool/context metadata, not task completion or transcripts",
    handler: async (_args, ctx) => {
      ctx.ui.notify(
        JSON.stringify({
          model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : null,
          activeTools: pi.getActiveTools().length,
          contextPercent: ctx.getContextUsage()?.percent ?? null,
          idle: ctx.isIdle(),
          pending: ctx.hasPendingMessages(),
          verification: "not inferred",
        }),
        "info",
      );
    },
  });
}
