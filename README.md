<p align="center">
  <img src="https://raw.githubusercontent.com/GroepOnline/pi-control/main/docs/images/pi-control-hero.svg" alt="Pi Control: inspect, change, verify" width="100%">
</p>

<h1 align="center">Pi Control</h1>

<p align="center"><strong>Control Pi from inside the Pi process you are already running.</strong><br>Inspect sessions, models, tools and saved state, make one bounded change, then verify the live result against the same runtime.</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@groeponline/pi-control"><img src="https://img.shields.io/npm/v/@groeponline/pi-control.svg" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/@groeponline/pi-control"><img src="https://img.shields.io/npm/dm/@groeponline/pi-control.svg?label=downloads" alt="npm downloads"></a>
  <a href="https://pi.dev/packages/@groeponline/pi-control"><img src="https://img.shields.io/badge/Pi-package-9b59b6.svg" alt="Pi package"></a>
  <a href="https://github.com/GroepOnline/pi-control/actions/workflows/publish-npm.yml"><img src="https://github.com/GroepOnline/pi-control/actions/workflows/publish-npm.yml/badge.svg" alt="verify"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green.svg" alt="MIT license"></a>
</p>

## Start in 10 seconds

```bash
pi install npm:@groeponline/pi-control
```

Try it for one session first:

```bash
pi -e npm:@groeponline/pi-control
```

Pi loads the extension and its packaged operating skill automatically.

The hero above is the operating contract: capture current state, change the smallest surface possible, verify what Pi is actually running, and keep the evidence. There is no sidecar daemon or shadow state store.

## Local workbench (Pi 1.12, opt in)

Start a fresh session with `PI_CONTROL_WORKBENCH=1 pi --tools +codemode`. First drain old jobs and disable any competing `bash_job`, `/bash-jobs`, `outline`, `/focus` or `/context` registration unless its adapter explicitly yields to Workbench. Unset the variable and restart the previous profile to go back. Native Bash, read and edit must already be available; the workbench never enables them. It does not choose providers, retry commands, start servers or alter account settings.

Press **F6** (or open `/workbench`) for the Pi Control panel. Use **↑/↓** to change views, **/** to find tools and commands, **M** to mark token usage, and **Esc** to close. The panel never sends a prompt. It preserves any draft. Without a TUI the existing command arguments and JSON reports still work.

- **Tasks** updates on job events; **Tools** separates failures, confirmed truncation and estimated result tokens. **Checks** shows inactive prerequisites and recent housekeeping findings.
- **Tokens, Cache and Providers** separate Pi's context window from measured input, cache, output and reasoning. With a compatible OpenAI extension, Providers shows quota, remaining capacity, reset and reading source for the active account. **R** drafts an explicit refresh where available. Fresh reading and local usage are separate.
- **Settings** adjusts Workbench limits for this session; it does not change policy, auth, model selection or files. **Sessions** opens Pi's native resume, naming, tree and export workflows; no second transcript store.
- Workbench checks a bounded batch of recent successful writes/edits after a measured cold-cache transition. It can flag JSON syntax, conflict markers and repeated truncation. It never runs project scripts, LSP or a model. Only a short finding is passed to the next normal model run. Unread failed jobs are surfaced once.

See [architecture](ARCHITECTURE.md) and [agent recipes](skills/pi-control/references/workbench.md).

- `bash_job`: `{"action":"auto","command":"rg -l 'TODO' src"}` returns the result or a pending ID. Use `start` for immediate background work. Collect once with `{"action":"wait","ids":["bash-…"],"contains":"test","tailTokens":256}`. This filters retained lines literally, not through a shell. Status and failures survive filtering. Up to three concurrent jobs, 16 retained, 8 KiB per tail and per batch. Re-read a tail without rerunning the command. `/bash-jobs [cancel <id>]` shows status or requests cancellation. Shutdown cancels pending jobs.
- To unblock the next task early, wait with `{"action":"wait","until":"any","ids":["bash-…","bash-…"]}`. Omit IDs for any uncollected job. Only the returned job is collected; other jobs keep running. If several are ready, input order wins. Normal waits still return the entire ordered batch. Explicit IDs can reread collected tails.
- For public docs only, optionally set `PI_CONTROL_DOC_HOSTS=docs.example.org` (comma-separated exact trusted hosts). `{"action":"fetch","url":"https://docs.example.org/guide"}` runs curl through guarded Bash, requests Markdown, accepts text/plain, and omits HTML and redirects. Never put credentials in the URL. This is content negotiation, not HTML conversion.
- `outline` uses active `ffgrep` or, if absent, native `grep`. Supply a workspace-relative `path` and optional `limit` (1–80). No retry after denial. `/focus` shows the launch policy; additionally set `PI_CONTROL_FOCUS=1` for index-only model calls. This restricts tool calls to `fffind`, `ffgrep` and `outline`, rejects external paths and cursors and disables the grep fallback. It is not an OS sandbox or a restriction on operator commands.
- For anchored edits also set `PI_CONTROL_HASHLINE=1`. Call `pi_hashline` with `{"action":"read","path":"file.ts"}`, then `{"action":"after","path":"file.ts","anchor":"2#0123456789ab","text":"new line"}` using the returned anchor. Also supports `before`, `replace` and `grep` with a literal `pattern`. Complete short text reads show anchors; writes return up to eight anchors without repeating the written text. A changed revision, ambiguous context or incomplete native read fails closed. Native edit still owns the mutation queue and matching. Use normal read/edit for large files.
- Code Mode uses Pi's own truncation, including its full-output location. Explicit script budgets win. Smaller windows (≤32k) default to at most 1,024 estimated tokens. Native compaction retains both ends of long text logs, without altering session messages. No custom summarizer.

Optional `settings.json` defaults, applied at session start:

```json
{
  "workbench": {
    "autoMs": 300,
    "jobTokens": 1024,
    "codeTokens": 2048,
    "warnTokens": 2048,
    "stripAnsi": true,
    "compactLogs": true,
    "hints": true,
    "housekeeping": true,
    "repair": true
  }
}
```

`autoMs`: 0–5000 (0 always returns an ID). `jobTokens`: 1–2048, still subject to the UTF-8 byte limit. Code and warning budgets: 0–10000 (0 disables that override). Repair trims wait IDs and removes a single enclosing JavaScript fence before validation by the sandbox; it never retries a side effect. ANSI cleanup affects outer Bash and Code Mode text, not file reads or nested data. Native tool activation, retry and cache notice settings remain independent.

## Three useful things to do first

### Verify what Pi is actually running

```json
{
  "tool": "pi_verify",
  "action": "session",
  "expectations": { "entries.gt": 5 }
}
```

### Change thinking level and prove it stuck

```json
{"tool":"pi_model","action":"thinking","level":"high"}
{"tool":"pi_verify","action":"model","expectations":{"thinkingLevel":"high"}}
```

### Gate the toolset for a bounded run

```json
{ "tool": "pi_tool", "action": "set_active", "tools": ["read", "bash"] }
```

`set_active` replaces the full active tool set, so inspect first and keep the set as small as the task allows.

## What it controls

- **Sessions** — inspect, fork, switch, compact, navigate, label and rename.
- **Models** — list providers, switch model and change thinking level.
- **Tools** — inspect and replace the active tool set.
- **State** — save, diff and restore named runtime snapshots.
- **Verification** — assert session, model, tool and state expectations against the live process.
- **Guardrails** — block destructive shell and unsafe mutation patterns before execution.

There is no daemon and no second state store. Pi Control works against Pi's own session tree, model registry, tool inventory and runtime state.

## The terminal surface

The status line is part of the product, so it moves like one instrument instead of a set of strings that change between states.

- **One clock.** Every animation leases frames from a single scheduler and releases them; no component owns a timer. When all surfaces are cleared, the clock stops and the status key is empty.
- **Time-based phase.** A movement's phase comes from elapsed wall-clock time, not from a frame counter, so a late frame skips ahead to the right phase instead of drifting behind.
- **Design tokens.** Durations, easing curves, amplitudes, cadence, column widths and glyph sets live in `extensions/pi-control/motion/tokens.ts`. Renderers pick a name, never a number.
- **Sub-cell glyphs.** Progress uses braille density (2 dots per cell), so a meter reads as continuous rather than stepped.
- **Steady width.** Label, meter, message and elapsed-time columns keep their width, so a line never shifts when progress becomes determinate or a message gets longer.

The full model, including the audit of every render entry point, is in [docs/motion.md](docs/motion.md).

## Commands

| Command      | Purpose                                                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `/pi-demo`   | Demonstrate a concrete Pi workflow or feature with explicit scope, model, and verification commitments.                     |
| `/pi-verify` | Test a claim about Pi runtime behavior and report evidence. A well-evidenced "this does not work" is as valuable as a pass. |
| `/pi-qa`     | Run a structured QA flow step by step and report PASS/FAIL with evidence.                                                   |

## Agent tools

### `pi_session` — manage sessions

| Action     | Description                                                                         |
| ---------- | ----------------------------------------------------------------------------------- |
| `list`     | List session metadata for this cwd, 20 per page (`offset`).                         |
| `previous` | Find the last modified other session here, without switching or returning messages. |
| `inspect`  | Show counts, leaf ID and active tool names, not session entries.                    |
| `fork`     | Fork from an entry into a new session.                                              |
| `switch`   | Switch to another session.                                                          |
| `compact`  | Compact the current session.                                                        |
| `navigate` | Move through the session tree.                                                      |
| `label`    | Set or clear a label on an entry.                                                   |
| `rename`   | Rename the session.                                                                 |

### `pi_model` — control model and thinking

| Action      | Description                |
| ----------- | -------------------------- |
| `list`      | List available models.     |
| `providers` | Show registered providers. |
| `set`       | Switch the active model.   |
| `thinking`  | Change the thinking level. |

### `pi_tool` — gate the active toolset

| Action       | Description                                                                     |
| ------------ | ------------------------------------------------------------------------------- |
| `list`       | Show tool status, 20 per page. Optional `prefix` filters names before `offset`. |
| `inspect`    | Show details for a specific tool.                                               |
| `set_active` | Replace the complete active tool set.                                           |

> `set_active` is a **replacement**, not a toggle: it defines the full set of active tools. Inspect first, then set the smallest set you need.

### `pi_state` — snapshot, diff, restore

| Action    | Description                                                    |
| --------- | -------------------------------------------------------------- |
| `save`    | Save a named snapshot of runtime state (label, summary, data). |
| `restore` | Restore a saved snapshot.                                      |
| `diff`    | Compare two state snapshots.                                   |
| `history` | Show the change history.                                       |

### `pi_verify` — assert runtime expectations

| Action    | Description                                                |
| --------- | ---------------------------------------------------------- |
| `session` | Assert session properties (entry counts, model, settings). |
| `model`   | Assert the active model and thinking level.                |
| `tool`    | Assert tool output matched expectations.                   |
| `state`   | Assert state snapshot properties.                          |

## Guardrails

Lifecycle and tool-call hooks deny unsafe control patterns **before execution**, including:

- destructive filesystem operations (`rm -rf /`, `rm -rf ~`, `mkfs`, `dd if=`)
- fork-bomb patterns and remote-to-shell piping (`curl … | sh`, `wget … | sh`)
- unsafe session mutations, gated behind explicit confirmation hooks

The operating rule the skill enforces: **inspect first, make the smallest change, then verify.**

## The operating loop

```text
capture (pi_session inspect / pi_state save)
  → change (fork / switch / set / thinking / set_active)
    → verify (pi_verify)
      → report (evidence from the same Pi process)
```

Every state-changing action is deliberate: switching models, replacing tools, restoring state, or moving between sessions affects the current Pi process. The packaged `pi-control` skill documents this discipline for agents.

## Where it fits

`pi-control` owns **runtime control and verification**. The wider GroepOnline Pi suite:

| Package                                                                                                | Role                                                                             |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| [`@groeponline/pi-wishcraft`](https://github.com/GroepOnline/pi-wishcraft)                             | Operator cockpit: powerline status bar, session queue, Skill Studio, ideas inbox |
| [`@groeponline/pi-missions`](https://github.com/GroepOnline/pi-missions)                               | Durable missions that survive context resets                                     |
| [`@groeponline/pi-agent-control-extension`](https://github.com/GroepOnline/pi-agent-control-extension) | Browser/terminal capture, QA evidence recipes, showcase rendering                |
| [`@groeponline/pi-tools`](https://github.com/GroepOnline/pi-tools)                                     | Shared Pi tooling                                                                |

The flow: `idea (pi-wishcraft) → durable mission (pi-missions) → execution → runtime & evidence verification (pi-control / pi-agent-control-extension)`.

## Package layout

```text
extensions/pi-control/
  index.ts        extension entrypoint — registers commands, tools, guardrails
  tools.ts        the five structured agent tools
  guardrails.ts   lifecycle and tool-call safety hooks
  commands/       /pi-demo, /pi-verify, /pi-qa
  motion/         one clock, design tokens, sub-cell glyphs, status surface
skills/pi-control/
  SKILL.md        packaged operating guidance
```

## Development

```bash
# package contract (manifest, resources, Pi peer rules, tarball contents)
npm run verify:package

# extension unit tests
npm ci --prefix extensions/pi-control
npm test --prefix extensions/pi-control
```

The `verify:pi-package` gate validates the npm/Pi package contract end to end: manifest, declared resources, public metadata, gallery preview format, Pi core peer-dependency rules, and the final packed tarball. CI runs it on every PR and before every publish.

## Privacy and telemetry

`pi-control` collects no telemetry and sends nothing to external services. It operates on the local Pi process; all state and evidence stays under the operator's control.

## FAQ

**Does it change how Pi works by default?**
No. It adds commands, tools, and guardrails on top of the standard runtime. Anything that mutates state happens only when a tool call or command asks for it.

**Can I use the tools without the commands?**
Yes. The commands are operator workflows on top of the same five tools; agents can call the tools directly.

**Does it work with any model?**
`pi_model` operates on whatever models and providers your Pi installation has registered. It switches and verifies; it does not bundle providers.

**Where does state live?**
In Pi's own runtime state, managed through `pi_state` snapshots. There is no external database or sidecar.

## Links

- Pi catalog: <https://pi.dev/packages/@groeponline/pi-control>
- npm: <https://www.npmjs.com/package/@groeponline/pi-control>
- Source: <https://github.com/GroepOnline/pi-control>
- Issues: <https://github.com/GroepOnline/pi-control/issues>
- Architecture: [ARCHITECTURE.md](ARCHITECTURE.md) · Changelog: [CHANGELOG.md](CHANGELOG.md)

## License

MIT © [GroepOnline](https://github.com/GroepOnline)
