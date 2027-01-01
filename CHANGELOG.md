# Changelog

## 0.2.0

- `/new` no longer asks about compaction or labels when Pi has saved the previous session. Unsaved conversations still require confirmation before they can be discarded.
- Add a native F6 overlay with search, live task metadata, session links, per-session settings and provider-owned quota cards. Keep existing report commands for noninteractive use.
- Project management schemas out of Code Mode requests, preserve direct calls otherwise, and offer a small recovery hint for missing tool names. Handoff bounded cold-cache checks and unread job failures without launching a model or auto-continuing.

- Add event-driven task status, first-ready waits, preflight checks and provider-neutral token measurement with explicit baselines. Page and filter model discovery without returning provider configuration.

- Consolidate Workbench discovery under `/workbench`, with segmented cache comparisons, compact context and file-tool views, indexed outlines, optional index focus and a single async path for CLI and notebook workflows.
- Preserve UTF-8 boundaries when filtering job tails. Limit Code Mode fence repair to a single complete block.

- Add an opt-in workbench for Pi 1.12 with guarded background jobs, per-tool and provider token accounting, Code Mode budgets, native compaction previews and local discovery. Existing users keep their current tool set.
- Add optional revision-checked hashline edits, retained-output filtering and allowlisted Markdown requests. Require confirmation before expanding the active tool set.

## 0.1.4

- Match the Pi SDK session paths and active tool names. Add a read-only `pi_session previous` lookup for the current project.
- Page session and tool listings in groups of 20. Filter tools by `prefix` before applying `offset`.
- Return session metadata and counts instead of duplicating messages and branch contents in tool results. Session inspect details now use numeric `entries` and `branch` counts.

- Add a motion layer for the terminal surface (`extensions/pi-control/motion/`): one shared frame clock with leases instead of per-widget timers, time-based phases so motion speed is independent of repaint jitter, and a single token module for cadence, durations, easings, amplitudes, column widths and glyph sets.
- Render progress sub-cell with braille density (two states per cell) and a travelling pulse for indeterminate work, on a status line whose label, meter, message and elapsed-time columns keep a fixed width so an update never shifts the line.
- Wire the turn status and `pi_session compact` onto the shared clock: the turn line is cleared at `turn_end`, compaction animates until Pi reports completion or failure, and `session_shutdown` releases every lease so idle costs nothing and no stale status stays on screen.
- Fix `pi_verify tool` reporting `Tools: undefined/N actief` (`active.length` instead of the array's nonexistent `.size`).
- Document the motion model and the render-path audit in [docs/motion.md](docs/motion.md); ship the motion modules in the npm tarball and pin the model with deterministic virtual-clock tests.

## 0.1.3

- Rewrite README, architecture, and packaged skill documentation; align the skill with the current tool surface (`pi_state restore`, `pi_verify session|model|tool|state`) and make all operator documentation English-only for the Pi catalog.
- Sharpen npm/Pi catalog metadata (description, keywords) for discoverability on pi.dev and npm search.

## 0.1.2 - 2026-08-30

- Document concrete structured tool calls and package ownership boundaries.
- Add architecture documentation and run extension tests before npm publication.
- Keep 1.0 reserved for a separately gated stable-contract release.

## 0.1.1

- Public npm/Pi package metadata, MIT licensing, clean install, and package-content verification.

## 0.1.0

- Initial release: session, model, tool, and state tools; `/pi-demo`, `/pi-verify`, `/pi-qa` commands; guardrails; packaged `pi-control` skill.
