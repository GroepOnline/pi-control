# Pi Control: package map

One extension factory, one packaged skill. No separate daemon, model client, index, kernel or telemetry store. Pi owns sessions, permissions, native execution and compaction.

```text
package.json                       public npm manifest, Pi resources, packed allowlist
package-lock.json                  host SDK and packaging checks
extensions/pi-control/
  index.ts                         base registration; workbench is opt-in
  tools.ts                         pi_session, pi_model, pi_tool, pi_state, pi_verify
  guardrails.ts                    approvals, session lifecycle, turn status
  commands/                        pi-demo, pi-verify, pi-qa
  motion/                          clock, tokens, easing, progress, glyphs, status, index
  workbench/
    index.ts                       composition and /workbench discovery
    panel.ts                       native F6 overlay and quick command search
    settings.ts                    bounded per-session options
    catalog.ts                     slim tool discovery and missing-name guidance
    housekeeping.ts                one-shot local checks and agent handoff
    provider-card.ts               read-only adapter for provider-owned quota views
    context.ts                     /context, cache segments, tool and subagent counters
    usage.ts                       model token meters and per-provider observations
    output.ts                      Code Mode budgets, ANSI and native log compaction
    jobs.ts                        bash_job schema, native execution and output limits
    tasks.ts                       /bash-jobs, task state, waits and events
    documents.ts                   approved HTTPS request and response checks
    search.ts                      /focus and outline; delegates to ffgrep or grep
    hashline.ts                    optional revision anchors over native read/edit
    native.ts                      shared active + callable check and text replies
  package{,-lock}.json             private Vitest project, not a second release
  vitest.config.ts, tests/         unit, integration, lifecycle, motion and E2E fixtures
skills/pi-control/
  SKILL.md                         task routing and runtime contract
  references/workbench.md          bounded CLI search and notebook job recipes
scripts/
  workbench.smoke.mjs              isolated Pi SDK, synthetic stream, real tools
  *contract*                       package traversal and workflow regression checks
docs/                              motion.md and images/
.github/workflows/publish-npm.yml  package gate and release
```

## One owner per operation

| Input             | Owner and boundary                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Context           | Pi supplies the current window. Workbench keeps session totals, not session text. The compact meter uses the same [motion glyphs](docs/motion.md) as status. [Context-UI](https://github.com/GroepOnline/Context-UI) informed the views; do not register another `/context`.                                                                                                                       |
| Provider usage    | Workbench compares successful requests within a stable provider/model/tool segment. [pi-zai](https://github.com/GroepOnline/pi-zai) owns GLM endpoints, plan-specific billing, payload checks and its own history. No provider dependency, endpoint probe or extra persistence here.                                                                                                               |
| Search            | [pi-tools](https://github.com/GroepOnline/pi-tools) owns the FFF index. Outline asks one active, callable backend and propagates denials. [pi-cli-search-tools](https://github.com/GroepOnline/pi-cli-search-tools) is optional guidance, not an engine.                                                                                                                                           |
| Execution         | Jobs call native Bash once. Fetch adds URL checks, not another transport. A reviewed notebook runner uses the same job path in an authorized worker; it alone owns the kernel and manifest.                                                                                                                                                                                                        |
| External adapters | Keep machine policy, skill discovery and usage integration separate. A legacy jobs/context adapter must stand down **before** registration when Workbench is selected. Do not rely on load order.                                                                                                                                                                                                  |
| Orchestration     | [pi-agent-orchestrator](https://github.com/GroepOnline/pi-agent-orchestrator) owns workers. Workbench counts public lifecycle events only. [pi-missions](https://github.com/GroepOnline/pi-missions) owns durable plans, [pi-wishcraft](https://github.com/GroepOnline/pi-wishcraft) the cockpit, [pi-agent-control-extension](https://github.com/GroepOnline/pi-agent-control-extension) capture. |

## Panel and agent hints

The overlay is a Pi TUI component, not a second terminal or a model call. It uses existing reports, does not submit editor text, and detaches event listeners on close. Pi owns saved sessions and exports. Settings in the panel are session-local.

With Code Mode active, Pi's native loadout projection omits the schemas of five active Pi management tools. The prompt keeps their names and a short lookup example. Without Code Mode the same tools remain direct. Nothing silently activates tools or changes guards.

When a previously warm request on the same model and toolset drops below 10% reuse and more than 1,024 overlapping tokens miss, the next run boundary can process one batch of up to 16 recorded edit/write flags. The `pi-control:housekeeping` event contains counts only. Findings and new unread failures are advisory on the next ordinary turn; no extra prompt, file read, renderer polling, or execution from an event.

Provider quota stays with the provider extension. On rendering Providers, Workbench emits `pi-control:provider-card:request`. A compatible extension can synchronously reply on `pi-control:provider-card` with `{version:1,provider,title,lines}` for the active model. This snapshot is display-only, bounded and sanitized. Responders must not fetch, change auth or emit account identifiers or credentials. Refresh remains an explicit provider command.

## Task events

The session job map is authoritative. Both `/workbench tasks` and `/bash-jobs` read it. Listeners can observe `pi.events.on("pi-control:job", handler)` and unsubscribe at shutdown. Version 1 sends frozen metadata: phase (`started`, `settled`, first `collected`, or session `cleared`), job ID, kind, status, exit and elapsed time where known, plus pending/ready/retained counts and capacity. No commands, arguments, URLs or output. A job ID is session-local. A cleared job is not evidence that the process exited successfully.

Events wake waiting readers, never supply their results or authorize an action. A cancelled wait unsubscribes; the jobs survive. Explicit cancellation and shutdown abort the native operation. Late completions cannot repopulate cleared state. No polling, conversation injection, auto-continuation or durable queue.

## Lifecycle and checks

Launch flags choose capabilities, never project settings. Session start reads limits. A branch change, compaction, provider/model or selected-tool change resets warm comparison, not cumulative totals. Shutdown cancels pending jobs, drops tails, unsubscribes counters and releases motion leases. Reload is a fresh instance, not a job migration.

```sh
npm ci --ignore-scripts
npm ci --prefix extensions/pi-control
npm test --prefix extensions/pi-control
npm run verify:package
node scripts/workbench.smoke.mjs
```

The smoke test uses the locked Pi SDK. Optionally point `JUPYTER_NOTEBOOK_SKILL` at a trusted, reviewed skill directory and run `npm run test:workbench -- --notebook` to exercise scaffolding, validation and digest rejection through the job tool. Neither check contacts a model or runs arbitrary notebook cells. For kernel evidence use the runner's own isolated test and signed-off inputs.
