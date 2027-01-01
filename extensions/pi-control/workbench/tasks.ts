import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { randomBytes } from "node:crypto";
import { statusSurfaceFor } from "../motion/status";
import { answer } from "./native";

export const capacity = 3;
const retention = 16;
export const byteLimit = 8192;
export type Outcome = {
  status: "finished" | "failed" | "timed-out" | "cancelled";
  exit?: number;
  elapsed: number;
  tail: Buffer;
  size: number;
};
type Job = {
  start: number;
  cancel: AbortController;
  kind: "bash" | "fetch";
  outcome?: Outcome;
  read?: boolean;
};

export function utf8Tail(buffer: Buffer, limit: number) {
  let offset = Math.max(0, buffer.length - limit);
  while (offset < buffer.length && (buffer[offset] & 192) === 128) offset++;
  return buffer.subarray(offset);
}

function describe(id: string, job: Job) {
  const end = job.outcome;
  const exit = end?.exit === undefined ? "" : ", exit " + end.exit;
  const elapsed = end?.elapsed ?? Math.round(performance.now() - job.start);
  return `${id}: ${end?.status ?? "pending"}${exit}, ${elapsed} ms`;
}

function collect(
  jobs: Map<string, Job>,
  ids: string[],
  outcomes: Outcome[],
  budget: number,
  contains?: string
) {
  const bytes = Math.min(budget, Math.floor(byteLimit / ids.length));
  let truncated = false;
  const lines = outcomes.map(({ tail, size }, i) => {
    const id = ids[i];
    const job = jobs.get(id);
    if (!job) return id + ": expired";
    const label = describe(id, job);
    const kept = contains
      ? Buffer.from(
          tail
            .toString()
            .split("\n")
            .filter((line) => line.includes(contains))
            .join("\n")
        )
      : tail;
    if (size > tail.length || kept.length > bytes) truncated = true;
    const omitted =
      (contains ? "[filtered retained tail]\n" : "") +
      (size > tail.length || kept.length > bytes
        ? `[truncated: ≤${bytes} bytes of ${size}]\n`
        : "");
    // Keep an early compiler/linter failure when a long footer would hide it.
    const tailBytes = utf8Tail(kept, bytes);
    if (!contains && outcomes[i].status === "failed" && kept.length > bytes) {
      const prefix = kept
        .subarray(0, kept.length - tailBytes.length)
        .toString();
      const error = prefix
        .split("\n")
        .slice(0, -1)
        .find((line) => /\b(error|failed|fatal|fail)\b/i.test(line));
      if (error && Buffer.byteLength(error) + 1 <= bytes / 2) {
        const lead = error + "\n";
        return (
          label +
          "\n" +
          omitted +
          lead +
          utf8Tail(kept, bytes - Buffer.byteLength(lead)).toString()
        );
      }
    }
    return label + "\n" + omitted + tailBytes.toString();
  });
  const result = answer(
    lines.join("\n"),
    outcomes.some((r) => r.status !== "finished") ||
      ids.some((id) => !jobs.has(id))
  );
  return truncated ? { ...result, details: { truncated: true } } : result;
}

const channel = "pi-control:job";

export function createTaskList(pi: ExtensionAPI) {
  const jobs = new Map<string, Job>();
  const pending = () =>
    Array.from(jobs.values()).filter((job) => !job.outcome).length;
  let surface: ReturnType<typeof statusSurfaceFor> = null;
  let closed = false;
  const snapshot = () =>
    Array.from(jobs, ([id, job]) => ({
      id,
      kind: job.kind,
      status: job.outcome?.status ?? "pending",
      exit: job.outcome?.exit,
      elapsedMs:
        job.outcome?.elapsed ?? Math.round(performance.now() - job.start),
      collected: Boolean(job.read),
    }));
  function list(view = "") {
    if (view === "json") return JSON.stringify(snapshot());
    const rows = [];
    for (const [id, job] of jobs) {
      if (view === "pending" && job.outcome) continue;
      if (view === "ready" && (!job.outcome || job.read)) continue;
      if (
        view === "failed" &&
        (!job.outcome || job.outcome.status === "finished")
      )
        continue;
      rows.push(
        describe(id, job) +
          (job.read ? " · collected" : job.outcome ? " · ready" : "")
      );
    }
    return rows.join("\n") || "No jobs.";
  }
  const failures = () =>
    [...jobs]
      .filter(
        ([, job]) =>
          !job.read &&
          (job.outcome?.status === "failed" ||
            job.outcome?.status === "timed-out")
      )
      .map(([id]) => id);
  function summary() {
    const ready = Array.from(jobs.values()).filter(
      (job) => job.outcome && !job.read
    ).length;
    return { pending: pending(), ready, retained: jobs.size, capacity };
  }
  function publish(
    phase: "started" | "settled" | "collected" | "cleared",
    id?: string
  ) {
    const counts = summary();
    const job = id ? jobs.get(id) : undefined;
    pi.events.emit(
      channel,
      Object.freeze({
        version: 1,
        phase,
        id,
        kind: job?.kind,
        status: job?.outcome?.status ?? (job ? "pending" : undefined),
        exit: job?.outcome?.exit,
        elapsedMs: job?.outcome?.elapsed,
        ...counts,
      })
    );
    if (counts.pending || counts.ready)
      surface?.set("jobs", {
        label: "tasks",
        message:
          `${counts.pending} running · ${counts.ready} ready` +
          (failures().length ? " · failed" : ""),
      });
    else surface?.clear("jobs");
  }

  // Events only wake waiters. Never trust results or identifiers from other extensions.
  function receive(
    ids: string[],
    any: boolean,
    budget: number,
    signal?: AbortSignal,
    contains?: string
  ) {
    return new Promise<ReturnType<typeof collect> | undefined>((resolve) => {
      let done = false;
      const stop = () => finish(undefined);
      const finish = (result: ReturnType<typeof collect> | undefined) => {
        done = true;
        unsubscribe();
        signal?.removeEventListener("abort", stop);
        resolve(result);
      };
      const check = () => {
        if (done) return;
        if (closed || signal?.aborted) return stop();
        if (!any && ids.some((id) => !jobs.has(id)))
          return finish(answer("Job expired.", true));
        // Retention only evicts collected jobs, which first-ready waits ignore.
        const candidates = any
          ? ids.filter((id) => jobs.has(id) && !jobs.get(id)!.read)
          : ids;
        if (!candidates.length)
          return finish(answer("No uncollected jobs.", true));
        const selected = any
          ? candidates.filter((id) => jobs.get(id)!.outcome).slice(0, 1)
          : candidates;
        if (!selected.length || selected.some((id) => !jobs.get(id)!.outcome))
          return;
        const outcomes = selected.map((id) => jobs.get(id)!.outcome!);
        const firstReads = selected.filter((id) => !jobs.get(id)!.read);
        for (const id of firstReads) jobs.get(id)!.read = true;
        finish(collect(jobs, selected, outcomes, budget, contains));
        for (const id of firstReads) publish("collected", id);
      };
      const unsubscribe = pi.events.on(channel, () => queueMicrotask(check));
      signal?.addEventListener("abort", stop, { once: true });
      check();
    });
  }
  pi.on("session_start", (_event, ctx) => {
    if (ctx.hasUI) surface = statusSurfaceFor(ctx.ui);
  });
  pi.on("session_shutdown", () => {
    closed = true;
    for (const job of jobs.values()) if (!job.outcome) job.cancel.abort();
    jobs.clear();
    publish("cleared");
    surface = null;
  });
  pi.registerCommand("bash-jobs", {
    description: "Task list [pending|ready|failed|json] or cancel <id>",
    handler: async (args, ctx) => {
      if (["", "pending", "ready", "failed", "json"].includes(args.trim()))
        return ctx.ui.notify(list(args.trim()), "info");
      const match = /^cancel\s+(\S+)$/.exec(args.trim());
      if (!match)
        return ctx.ui.notify("Use /bash-jobs [cancel <id>]", "warning");
      const result = cancel(match[1]);
      ctx.ui.notify(
        result.content[0].text,
        result.isError ? "warning" : "info"
      );
    },
  });

  function cancel(id?: string) {
    const job = id && jobs.get(id);
    if (!job) return answer("Unknown job ID.", true);
    if (job.outcome)
      return answer(describe(id!, job), job.outcome.status !== "finished");
    job.cancel.abort();
    return answer("Cancellation requested. Wait once for final status.");
  }

  function startTask(kind: Job["kind"]) {
    if (closed) return { error: "Session ended." } as const;
    if (pending() >= capacity)
      return { error: "Three Bash jobs are pending." } as const;
    if (jobs.size >= retention) {
      const oldest = Array.from(jobs).find(([, job]) => job.read);
      if (!oldest)
        return {
          error: "Collect an existing result before starting more jobs.",
        } as const;
      jobs.delete(oldest[0]);
    }
    const id = "bash-" + randomBytes(6).toString("hex");
    const start = performance.now();
    const cancel = new AbortController();
    const job: Job = { start, cancel, kind };
    jobs.set(id, job);
    publish("started", id);
    function settle(outcome: Outcome) {
      if (closed || jobs.get(id) !== job) return;
      job.outcome = outcome;
      publish("settled", id);
    }
    return { id, start, signal: cancel.signal, settle };
  }

  return {
    summary,
    list,
    failures,
    cancel,
    startTask,
    receive,
    ids: () => [...jobs.keys()],
    has: (id: string) => jobs.has(id),
    get closed() {
      return closed;
    },
  };
}
