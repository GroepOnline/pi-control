import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { randomBytes } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import { Type } from "typebox";
import type { WorkbenchSettings } from "./settings";
import { answer, available } from "./native";
import { documentRequest, previewDocument } from "./documents";

const capacity = 3;
const retention = 16;
const byteLimit = 8192;
type Outcome = {
  status: "finished" | "failed" | "timed-out" | "cancelled";
  exit?: number;
  elapsed: number;
  tail: Buffer;
  size: number;
};
type Job = {
  start: number;
  cancel: AbortController;
  ready: Promise<Outcome>;
  outcome?: Outcome;
  read?: boolean;
};

function utf8Tail(buffer: Buffer, limit: number) {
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
  const lines = outcomes.map(({ tail, size }, i) => {
    const id = ids[i];
    const job = jobs.get(id);
    if (!job) return id + ": expired";
    job.read = true;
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
    const omitted =
      (contains ? "[filtered retained tail]\n" : "") +
      (size > tail.length || kept.length > bytes
        ? `[truncated: ≤${bytes} bytes of ${size}]\n`
        : "");
    return label + "\n" + omitted + utf8Tail(kept, bytes).toString();
  });
  return answer(
    lines.join("\n"),
    outcomes.some((r) => r.status !== "finished") ||
      ids.some((id) => !jobs.has(id))
  );
}

// A cancelled wait must not cancel the underlying process.
async function receive<T>(promise: Promise<T>, signal?: AbortSignal) {
  if (!signal) return promise;
  if (signal.aborted) return;
  let stop = () => {};
  const interrupted = new Promise<undefined>((resolve) => {
    stop = () => {
      resolve(undefined);
    };
    signal.addEventListener("abort", stop, { once: true });
  });
  try {
    return await Promise.race([promise, interrupted]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

export function registerJobs(
  pi: ExtensionAPI,
  settings: () => WorkbenchSettings
) {
  const jobs = new Map<string, Job>();
  const hosts = (process.env.PI_CONTROL_DOC_HOSTS ?? "")
    .toLowerCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const pending = () =>
    Array.from(jobs.values()).filter((job) => !job.outcome).length;
  const list = () =>
    Array.from(jobs, ([id, job]) => describe(id, job)).join("\n") || "No jobs.";
  pi.on("session_shutdown", () => {
    for (const job of jobs.values()) if (!job.outcome) job.cancel.abort();
    jobs.clear();
  });
  pi.registerCommand("bash-jobs", {
    description: "Job status, or cancel <id>",
    handler: async (args, ctx) => {
      if (!args.trim()) return ctx.ui.notify(list(), "info");
      const match = /^cancel\s+(\S+)$/.exec(args.trim());
      const job = match && jobs.get(match[1]);
      if (!job) return ctx.ui.notify("Use /bash-jobs [cancel <id>]", "warning");
      if (!job.outcome) job.cancel.abort();
      ctx.ui.notify(job.outcome?.status ?? "Cancellation requested", "info");
    },
  });
  pi.registerTool({
    name: "bash_job",
    label: "Bash jobs",
    description:
      "Native Bash permissions. auto returns a quick result or pending ID; start returns an ID. " +
      (hosts.length
        ? "fetch requests Markdown via curl for approved HTTPS docs; returns an ID. "
        : "") +
      "Work independently, then wait once by id or ordered ids. Any failure fails the batch. " +
      "List or cancel by ID. Three jobs, 120s default, stopped on reload. For paths only use rg -l.",
    parameters: Type.Object(
      {
        action: Type.Union([
          Type.Literal("auto"),
          Type.Literal("start"),
          Type.Literal("wait"),
          Type.Literal("list"),
          Type.Literal("cancel"),
          Type.Literal("fetch"),
        ]),
        command: Type.Optional(
          Type.String({ minLength: 1, description: "auto/start only" })
        ),
        url: Type.Optional(
          Type.String({
            maxLength: 2048,
            description: "fetch only, approved public documentation",
          })
        ),
        timeout: Type.Optional(Type.Integer({ minimum: 1, maximum: 600 })),
        id: Type.Optional(Type.String()),
        ids: Type.Optional(
          Type.Array(Type.String(), {
            minItems: 1,
            maxItems: capacity,
            uniqueItems: true,
          })
        ),
        contains: Type.Optional(
          Type.String({
            minLength: 1,
            maxLength: 256,
            description:
              "wait only: literal line filter on retained tail; never re-executes",
          })
        ),
        tailTokens: Type.Optional(
          Type.Integer({
            minimum: 1,
            maximum: 2048,
            description:
              "wait: estimated text tokens per job within 8 KiB total",
          })
        ),
        tailBytes: Type.Optional(
          Type.Integer({ minimum: 1, maximum: byteLimit })
        ),
      },
      { additionalProperties: false }
    ),
    reachesTools(input) {
      return input.action === "auto" ||
        input.action === "start" ||
        input.action === "fetch"
        ? ["bash"]
        : [];
    },
    async execute(_callId, args, signal, _update, ctx) {
      const cfg = settings();
      const { action, tailTokens, tailBytes } = args;
      const wait = action === "wait";
      const fetching = action === "fetch";
      if (
        (!wait && (args.ids || tailTokens || tailBytes || args.contains)) ||
        (args.timeout !== undefined &&
          !["auto", "start", "fetch"].includes(action)) ||
        (tailTokens && tailBytes) ||
        (args.id !== undefined && !wait && action !== "cancel") ||
        (args.url !== undefined && !fetching) ||
        (args.command !== undefined && action !== "start" && action !== "auto")
      ) {
        return answer("Unexpected arguments for " + action, true);
      }
      if (action === "list") return answer(list());
      if (action === "cancel") {
        const job = args.id && jobs.get(args.id);
        if (!job) return answer("Unknown job ID.", true);
        if (job.outcome)
          return answer(
            describe(args.id!, job),
            job.outcome.status !== "finished"
          );
        job.cancel.abort();
        return answer("Cancellation requested. Wait once for final status.");
      }
      if (wait) {
        if ((args.id !== undefined) === Boolean(args.ids))
          return answer("Specify id or ids.", true);
        const ids = (args.ids ?? [args.id!]).map((id) =>
          cfg.repair ? id.trim() : id
        );
        if (new Set(ids).size !== ids.length || ids.some((id) => !jobs.has(id)))
          return answer("Unknown or duplicate job ID.", true);
        const results = await receive(
          Promise.all(ids.map((id) => jobs.get(id)!.ready)),
          signal
        );
        if (!results)
          return answer("Wait interrupted. Jobs remain available.", true);
        return collect(
          jobs,
          ids,
          results,
          tailBytes ?? (tailTokens ?? cfg.jobTokens) * 4,
          args.contains
        );
      }
      const command = fetching
        ? documentRequest(args.url ?? "", hosts)
        : args.command;
      if (!command?.trim())
        return answer(
          fetching
            ? "Expected an approved HTTPS documentation URL."
            : "Missing command.",
          true
        );
      if (signal?.aborted || !available(pi, ctx, "bash")) {
        return answer("Start cancelled or native Bash unavailable.", true);
      }
      if (pending() >= capacity)
        return answer("Three Bash jobs are pending.", true);
      if (jobs.size >= retention) {
        const oldest = Array.from(jobs).find(([, job]) => job.read);
        if (!oldest)
          return answer(
            "Collect an existing result before starting more jobs.",
            true
          );
        jobs.delete(oldest[0]);
      }

      const id = "bash-" + randomBytes(6).toString("hex");
      const start = performance.now();
      const cancel = new AbortController();
      const timeout = args.timeout ?? 120;
      const deadline = AbortSignal.timeout(timeout * 1000);
      const run = AbortSignal.any(
        signal ? [cancel.signal, deadline, signal] : [cancel.signal, deadline]
      );
      function finish(text: string, failed: boolean, exit?: number): Outcome {
        const bytes = Buffer.from(
          cfg.stripAnsi ? stripVTControlCharacters(text) : text
        );
        return {
          status: run.aborted
            ? deadline.aborted && run.reason === deadline.reason
              ? "timed-out"
              : "cancelled"
            : failed
              ? "failed"
              : "finished",
          elapsed: Math.round(performance.now() - start),
          exit,
          tail: Buffer.from(utf8Tail(bytes, byteLimit)),
          size: bytes.length,
        };
      }
      const ready = Promise.resolve()
        .then(() =>
          ctx.executeTool("bash", { command, timeout }, { signal: run })
        )
        .then(({ isError, result }) => {
          const info = result.structuredContent;
          const exit =
            info &&
            typeof info === "object" &&
            "exit_code" in info &&
            typeof info.exit_code === "number"
              ? info.exit_code
              : undefined;
          const failed = isError || (exit !== undefined && exit !== 0);
          if (fetching) {
            const preview =
              !failed &&
              info &&
              typeof info === "object" &&
              "output" in info &&
              typeof info.output === "string"
                ? previewDocument(info.output, cfg.jobTokens * 4)
                : undefined;
            return finish(
              preview ??
                "Request failed or not Markdown/plain text. Body omitted.",
              preview === undefined,
              exit
            );
          }
          return finish(
            result.content
              .flatMap((p) => (p.type === "text" ? [p.text] : []))
              .join("\n"),
            failed,
            exit
          );
        })
        .catch(() => finish("Bash did not complete.", true));
      const job: Job = { start, cancel, ready };
      jobs.set(id, job);
      void ready.then((value) => {
        job.outcome = value;
      });
      if (action === "auto" && cfg.autoMs) {
        const grace = AbortSignal.timeout(cfg.autoMs);
        const result = await receive(
          ready,
          signal ? AbortSignal.any([signal, grace]) : grace
        );
        if (result) return collect(jobs, [id], [result], cfg.jobTokens * 4);
      }
      return answer(id + ": pending");
    },
  });
  return () => `${pending()}/${capacity} pending · ${jobs.size} retained`;
}
