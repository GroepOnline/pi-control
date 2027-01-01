---
name: pi-control
description: Inspect and control Pi sessions, models, tools and state. Use Workbench for context pressure, token reporting, guarded async Bash jobs, productive gate waits, scoped search and anchored edits.
---

# Pi Control

Start with the active runtime, not the package manifest. Capture only relevant metadata, make the smallest authorized change, and check its result. Do not retry side effects, widen permissions or switch accounts to get a green result.

| Need                                          | Use                                                                |
| --------------------------------------------- | ------------------------------------------------------------------ |
| Sessions, model and tools                     | `pi_session inspect`, `pi_model`, `pi_tool`                        |
| Named state and assertions                    | `pi_state`, `pi_verify`                                            |
| Available Workbench capabilities              | F6 or `/workbench`; explicit arguments remain for reports          |
| Current pressure vs cumulative usage          | `/context compact`, `summary`, `tokens`, `cache`, `files`, `tools` |
| Search, edits, concurrent shell work, Jupyter | [Workbench procedures](references/workbench.md)                    |

Use only the relevant route. Workbench is optional on Pi 1.12. Missing tools are not permission to activate them. A session change can replace the runtime; use the operator command context where required. Keep evidence scoped to a run ID and never include credentials, transcripts or raw job logs.

## While a gate runs

1. Start independent work with `bash_job` when available. Keep the job ID and exact tested revision. Dependent commands stay together; a failed prerequisite stops its consumers.
2. Before blocking, verify the next step on fixtures or a private copy. Then take a small in-scope task outside the tested tree: clean up your own temporary files, check a stale runbook or turn a reproduced failure into a skill example. Do not invent busywork, inspect private conversations or start watchers.
3. Collect ready jobs together with one `wait` using `ids`. If interrupted, check the original job before retrying. Never infer success from cancellation, a short log or an artifact alone.
4. Return the exit status, first diagnostic and relevant path. Filter locally before returning output. For approved logs, use `chef-brief gate` if installed, with `pipefail` or on a saved result after capturing the original status. It is not a secret filter.
5. Measure before/after tokens on the same input with the same named tokenizer. Report the sample, not a whole-session saving. If no tokenizer is available, mark counts unknown.

Example: while release checks run, verify the build context against local module replacements. Test the metadata reader against a previous immutable asset without reserving or publishing a tag.

## Commands

### `/pi-demo`

Demonstrate a Pi workflow or feature. Accepts a session reference, a model switch, or a free-text description.

**Commitments:**

- [ ] **Scope**: which Pi aspect is demonstrated? (sessions, models, tools, workflows)
- [ ] **Model**: which model is used?
- [ ] **Verification**: how is success demonstrated?

### `/pi-verify`

Test a claim about Pi's behavior. You are a researcher, not an advocate. A conclusion of "this does not work" with clear evidence is as valuable as "this works".

**Commitments:**

- [ ] **Claim**: what is being tested?
- [ ] **Evidence type**: session state | tool output | model response
- [ ] **Comparison**: before/after or single state

### `/pi-qa`

Systematic QA test of Pi functionality. Walk the steps and report PASS/FAIL with evidence.

## Tool reference

### `pi_session` — manage sessions

| Action     | Description                                                |
| ---------- | ---------------------------------------------------------- |
| `list`     | List available sessions.                                   |
| `inspect`  | Show current session details (entry count, branch, model). |
| `fork`     | Fork from an entry into a new session.                     |
| `switch`   | Switch to another session.                                 |
| `compact`  | Compact the current session.                               |
| `navigate` | Move through the session tree.                             |
| `label`    | Set or clear a label on an entry.                          |
| `rename`   | Rename the session.                                        |

### `pi_model` — control model and thinking

| Action      | Description                                                                   |
| ----------- | ----------------------------------------------------------------------------- |
| `list`      | Filter by exact provider and modelId substring before paging (20 per offset). |
| `providers` | Show registered providers.                                                    |
| `set`       | Switch the active model.                                                      |
| `thinking`  | Change the thinking level.                                                    |

### `pi_tool` — gate the active toolset

| Action       | Description                                      |
| ------------ | ------------------------------------------------ |
| `list`       | Show all tools and their active/inactive status. |
| `inspect`    | Show details for a specific tool.                |
| `set_active` | Replace the complete active tool set.            |

### `pi_state` — snapshot, diff, restore

| Action    | Description                                   |
| --------- | --------------------------------------------- |
| `save`    | Save a named snapshot (label, summary, data). |
| `restore` | Restore a saved snapshot.                     |
| `diff`    | Compare two state snapshots.                  |
| `history` | Show the change history.                      |

### `pi_verify` — assert runtime expectations

| Action    | Description                                           |
| --------- | ----------------------------------------------------- |
| `session` | Assert session properties (entries, model, settings). |
| `model`   | Assert the active model and thinking level.           |
| `tool`    | Assert tool output matched expectations.              |
| `state`   | Assert state snapshot properties.                     |

## Reporting

After every workflow, report:

- What happened (steps taken)
- What the evidence is (scoped metadata and checks, never session dumps)
- Whether the commitments were met
- Any issues or deviations

## Do not

- Continue past a fatal error without a clear recovery strategy
- Ignore evidence that contradicts the claim
- Use hardcoded paths; always scope to `RUN_DIR`/`RUN_ID`
