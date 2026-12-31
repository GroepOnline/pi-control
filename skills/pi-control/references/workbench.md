# Workbench procedures

Use `/workbench` to check available tools and jobs. This lists registrations, not credentials or health. Do not change the active set to make a task pass.

Start with `/workbench check` for inactive prerequisites. Measure a comparable task with `/context mark` and `/context delta`. Compare reported model tokens and result quality, not tool characters. Use `/context providers` to compare successful requests. It counts errors and cancellations separately. Use `/context tokens` for session and run totals including reported partial usage. Do not mix catalog estimates with reported charges.

## Search before reading

1. Find candidate files with `fffind`, then use `outline` for declarations or headings, or `ffgrep` for a symbol. Scope to a directory or glob. Outline is a heuristic, not a parser.
2. In index focus stay within the workspace index. No shell, external paths, saved cursors or retries through another tool.
3. Otherwise, when shell work is appropriate and permitted, filter at source. Use literal patterns for user strings, quote arguments, and keep filenames NUL-delimited when piping to another command. Examples:
   - `rg -l -F -- 'registerWorkbench' extensions/` for paths only.
   - `rg --files src | fzf --filter 'cache'` for non-interactive ranking, if installed.
   - `jq -r '.items[] | [.name,.state] | @tsv' report.json` for selected metadata.
   - `awk -F, 'NR>1 {counts[$1]++} END {for(k in counts) print k,counts[k]}' counts.csv` for simple unquoted data.
   - `find src -type f -name '*.ts' -print0 | xargs -0 -r wc -l` for line counts.
     Set `set -o pipefail` when failures matter. A no-match result is different from a search error. For extra CLI patterns consult `cli-search-tools` if installed. Never search private session logs as a side effect.
4. Read the selected range. Use exact native edits. When hashline is enabled, `pi_hashline` action `grep` takes a literal substring and returns revision anchors; re-read on a stale anchor.

## One asynchronous job path

Use `bash_job` with `{"action":"start","command":"rg -l -F -- 'TODO' src/"}`. Do independent work, then wait once with `{"action":"wait","id":"<returned id>"}`. Use `ids` for an ordered batch of up to three. If the first completion unlocks work, set `until:"any"` to collect one unread job. Continue with the remaining jobs; do not poll. `/workbench tasks ready` shows uncollected results without exposing output. Check the exit status even if filtering leaves no text. Re-read retained output with `contains` or `tailTokens`; do not rerun a side effect. For a dependent chain inside Code Mode, await its native Bash call instead.

## Jupyter: reuse the existing runner

Requires a reviewed `jupyter-notebook` skill and its pinned Python environment. The operator sets `JUPYTER_NOTEBOOK_SKILL` to that directory. Use the same guarded Bash path for the following commands. Do not install a server, generate a second runner or infer execution from a notebook file.

```sh
python3 "$JUPYTER_NOTEBOOK_SKILL/scripts/new_notebook.py" --kind experiment --title "Study" --out study.ipynb
python3 "$JUPYTER_NOTEBOOK_SKILL/scripts/validate_notebook.py" study.ipynb
```

Only in an authorized isolated worker, with reviewed code and independent SHA-256 pins for both notebook and aggregate JSON input, use the skill's `references/runtime-jobs.md` contract. Never pass session text, keys or raw tool output. Choose a new private job directory. The job deadline must cover the entire run, not just one cell.

```sh
python3 "$JUPYTER_NOTEBOOK_SKILL/scripts/run_job.py" run \
  --notebook study.ipynb --notebook-sha256 "$NOTEBOOK_SHA" \
  --data input.json --data-sha256 "$DATA_SHA" --job-dir "$JOB_DIR" --timeout 30
```

Require exit 0 and a complete verified receipt. Keep its manifest digest outside the job directory. Independently recheck before reporting execution:

```sh
python3 "$JUPYTER_NOTEBOOK_SKILL/scripts/run_job.py" verify \
  --job-dir "$JOB_DIR" --notebook-sha256 "$NOTEBOOK_SHA" \
  --data-sha256 "$DATA_SHA" --manifest-sha256 "$MANIFEST_SHA"
```

Missing dependencies, stale digests, truncation or a failed check are not success. Report the stage reached; never substitute a local kernel or retry in the same directory.

### Optional scheduling experiment

For three independent jobs, start them directly. For a larger plan with known durations and dependencies, compare FIFO against [OR-Tools CP-SAT](https://github.com/google/or-tools/blob/main/ortools/sat/docs/scheduling.md) in a reviewed notebook, not the Pi process. Model fixed intervals, capacity three, and prerequisite finish ≤ successor start. Minimize the last finish with a time limit. Check capacity and dependencies independently; report FEASIBLE separately from OPTIMAL. A plan does not authorize or launch jobs.

Regression example: durations `[3,3,3,1,6]`, job 5 depends on job 4 (one-based). FIFO finishes at 10. Starts `[0,0,3,0,1]` finish at 7, meeting the lower bound of the 1+6 chain. These are synthetic units, not measured speedups.
