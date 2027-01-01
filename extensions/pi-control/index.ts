/**
 * pi-control — Pi agent CLI extension
 *
 * Beheer Pi's eigen runtime: sessies, modellen, tools, zoeken, achtergrondtaken en workflows.
 *
 * Capabilities:
 *   /pi-demo        — Demonstreer een Pi workflow of feature
 *   /pi-verify      — Test een claim over Pi's gedrag
 *   /pi-qa          — Systematische QA van Pi functionaliteit
 *   /agent-status   — Lokale model/tool/context metadata
 *   /bash-jobs      — Achtergrond Bash-taken bekijken of stoppen
 *   /chef-context   — Contextgebruik en tool-output per categorie
 *   pi_session      — Pi sessiebeheer (list, inspect, fork, switch, compact, label)
 *   pi_model        — Pi model configuratie (list, set, thinking, providers)
 *   pi_tool         — Pi toolbeheer (list, set_active, inspect)
 *   pi_state        — Pi toestandsbeheer (save, restore, diff, history)
 *   pi_verify       — Pi verificatie (session, model, tool, state)
 *   bash_job        — Achtergrond Bash-taken (start, wait, list, cancel)
 *   search (fff)    — Snelle lokale file- en content-search (geconsolideerd uit pi-tools)
 *
 * Guardrails:
 *   - session lifecycle hooks
 *   - turn monitoring
 *   - (tool_call approval prompts uitgeschakeld)
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerPiDemoCommand } from "./commands/pi-demo";
import { registerPiVerifyCommand } from "./commands/pi-verify";
import { registerPiQaCommand } from "./commands/pi-qa";
import { registerPiTools } from "./tools";
import { registerGuardrails } from "./guardrails";
import agentContract from "./agent-contract";
import bashJobs from "./bash-jobs";
import chefUsage from "./chef-usage";
import piTools from "./search";

export default function (pi: ExtensionAPI) {
  // ── Slash commands ─────────────────────────────────────────────────
  registerPiDemoCommand(pi);       // /pi-demo
  registerPiVerifyCommand(pi);     // /pi-verify
  registerPiQaCommand(pi);         // /pi-qa

  // ── Custom tools voor de LLM ────────────────────────────────────────
  registerPiTools(pi);

  // ── Geconsolideerde modules ─────────────────────────────────────────
  agentContract(pi);               // before_agent_start + /agent-status
  bashJobs(pi);                    // bash_job + /bash-jobs
  chefUsage(pi);                   // skill catalog compaction + /chef-context
  piTools(pi);                     // fff fast local search (pi-tools)

  // ── Event guardrails ────────────────────────────────────────────────
  registerGuardrails(pi);

  // ── Startup melding ─────────────────────────────────────────────────
  pi.on("session_start", async (_event, ctx) => {
    ctx.ui.notify(
      "pi-control geladen — /pi-demo, /pi-verify, /pi-qa, /agent-status, /bash-jobs, /chef-context, pi_* & search tools beschikbaar",
      "info",
    );
  });
}
