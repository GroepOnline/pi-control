import { randomUUID } from "node:crypto";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const MAX_RUNNING = 3;
const MAX_RETAINED = 16;
const DEFAULT_TIMEOUT = 120;
const MAX_TIMEOUT = 600;
const OUTPUT_BYTES = 8192;

type Result = {
  state: "finished" | "failed" | "cancelled" | "timed-out";
  exitCode: number | null;
  elapsed: number;
  output: Buffer;
  bytes: number;
};
type Job = { controller: AbortController; done: Promise<Result>; started: number; result?: Result; collected?: boolean };

function reply(text: string, isError = false) {
  return { content: [{ type: "text" as const, text }], details: undefined, isError };
}

function resultStatus(id: string, r: Result) {
  return `${id}: ${r.state}${r.exitCode === null ? "" : `, exit ${r.exitCode}`}, ${r.elapsed} ms`;
}

function status(id: string, job: Job) {
  return job.result
    ? resultStatus(id, job.result)
    : `${id}: pending, ${Math.round(performance.now() - job.started)} ms`;
}

function tail({ output, bytes }: Result, limit: number) {
  if (bytes <= limit) return output.toString();
  let start = Math.max(0, output.length - limit);
  // The byte budget may cut through the first code point.
  while (start < output.length && (output[start] & 0xc0) === 0x80) start++;
  return `[truncated: last ≤${limit} bytes of ${bytes}]\n${output.toString("utf8", start)}`;
}

async function untilAborted<T>(task: Promise<T>, signal: AbortSignal | undefined): Promise<T | undefined> {
  if (!signal) return task;
  if (signal.aborted) return undefined;
  let stop: (() => void) | undefined;
  try {
    return await Promise.race([task, new Promise<undefined>((resolve) => {
      stop = () => resolve(undefined);
      signal.addEventListener("abort", stop, { once: true });
    })]);
  } finally {
    if (stop) signal.removeEventListener("abort", stop);
  }
}

export default function bashJobs(pi: ExtensionAPI) {
  const jobs = new Map<string, Job>();
  const list = () => [...jobs].map(([id, job]) => status(id, job)).join("\n") || "No Bash jobs in this session.";

  pi.on("session_shutdown", () => {
    for (const job of jobs.values()) if (!job.result) job.controller.abort();
    jobs.clear();
  });

  pi.registerCommand("bash-jobs", {
    description: "List Bash jobs or stop one: /bash-jobs cancel <id>",
    handler: async (args, ctx) => {
      if (!args.trim()) { ctx.ui.notify(list(), "info"); return; }
      const match = /^cancel\s+(\S+)$/.exec(args.trim());
      const job = match && jobs.get(match[1]);
      if (!job) { ctx.ui.notify("Usage: /bash-jobs [cancel <job ID>]", "warning"); return; }
      if (!job.result) job.controller.abort();
      ctx.ui.notify(`${match[1]}: ${job.result?.state ?? "stop requested"}`, "info");
    },
  });

  pi.registerTool({
    name: "bash_job",
    label: "Bash job",
    promptSnippet: "Start, wait for or cancel Bash jobs through Pi's native Bash tool",
    description: "Start Bash asynchronously with its existing permissions. Returns a job ID, not an exit code. " +
      "Do independent work, then wait once with id or ids (up to three, in order); don't poll. " +
      "Wait shares an 8 KiB output budget; use tailBytes for shorter tails. Any job failure marks the batch failed. " +
      "Use list for job IDs or cancel to stop a job. Three running jobs, 120s default timeout (600s max). " +
      "Jobs end on session shutdown/reload. For a dependent chain inside codemode, await its native Bash call instead.",
    parameters: Type.Object({
      action: Type.Union([Type.Literal("start"), Type.Literal("wait"), Type.Literal("cancel"), Type.Literal("list")]),
      command: Type.Optional(Type.String({ minLength: 1, description: "Native Bash command, required on start" })),
      timeout: Type.Optional(Type.Integer({ minimum: 1, maximum: MAX_TIMEOUT, description: "Job deadline in seconds, for start" })),
      id: Type.Optional(Type.String({ description: "Single job ID for wait or cancel" })),
      ids: Type.Optional(Type.Array(Type.String(), { minItems: 1, maxItems: MAX_RUNNING, uniqueItems: true, description: "Wait only, instead of id" })),
      tailBytes: Type.Optional(Type.Integer({ minimum: 1, maximum: OUTPUT_BYTES, description: "Wait only: maximum output bytes per job within the shared budget" })),
    }, { additionalProperties: false }),
    reachesTools(input) {
      return input.action === "start" ? ["bash"] : [];
    },
    prepareLoadout(loadout) {
      if (loadout.declared.some((tool) => tool.name === "bash") && loadout.callable.some((tool) => tool.name === "bash")) {
        return { hiddenDeclarations: ["bash"] };
      }
      return undefined;
    },
    async execute(_id, args, signal, _onUpdate, ctx) {
      if (args.action !== "wait" && (args.ids || args.tailBytes !== undefined)) {
        return reply("ids and tailBytes are only supported by wait.", true);
      }
      if (args.action === "list") return reply(list());
      if (args.action === "cancel") {
        if (!args.id) return reply("A Bash job ID is required.", true);
        const job = jobs.get(args.id);
        if (!job) return reply("Unknown Bash job in this session.", true);
        if (job.result) return reply(status(args.id, job), job.result.state !== "finished");
        job.controller.abort();
        return reply(`${args.id}: stop requested. Use wait once to collect the result.`);
      }
      if (args.action === "wait") {
        const ids = args.id === undefined ? args.ids : [args.id];
        if (!ids?.length || (args.id !== undefined && args.ids)) return reply("Supply either id or ids.", true);
        const selected: Job[] = [];
        for (const id of ids) {
          const job = jobs.get(id);
          if (!job) return reply("Unknown Bash job in this session.", true);
          selected.push(job);
        }
        const results = await untilAborted(Promise.all(selected.map(job => job.done)), signal);
        if (!results) return reply("Wait cancelled; jobs were not stopped.");
        const limit = Math.min(args.tailBytes ?? OUTPUT_BYTES, Math.floor(OUTPUT_BYTES / ids.length));
        const lines = results.map((result, i) => {
          selected[i].collected = true;
          return `${resultStatus(ids[i], result)}\n${tail(result, limit)}`;
        });
        return reply(lines.join("\n"), results.some(result => result.state !== "finished"));
      }

      if (!args.command?.trim()) return reply("A Bash command is required.", true);
      if (!pi.getActiveTools().includes("bash") || !ctx.tools.some((tool) => tool.name === "bash")) {
        return reply("Native Bash is not enabled for this session.", true);
      }
      if (signal?.aborted) return reply("Start cancelled.", true);
      if ([...jobs.values()].filter((job) => !job.result).length >= MAX_RUNNING) {
        return reply("Three Bash jobs are pending. Collect or cancel one before starting another.", true);
      }
      if (jobs.size >= MAX_RETAINED) {
        const collected = [...jobs].find(([, job]) => job.result && job.collected);
        if (!collected) {
          return reply(
            "All retained Bash job slots hold uncollected results. Collect a finished job with wait before starting another.",
            true,
          );
        }
        jobs.delete(collected[0]);
      }

      const id = `bash-${randomUUID()}`;
      const controller = new AbortController();
      const runSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      const timeout = args.timeout ?? DEFAULT_TIMEOUT;
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout * 1000);
      timer.unref();
      function state(failed: boolean): Result["state"] {
        return timedOut ? "timed-out" : runSignal.aborted ? "cancelled" : failed ? "failed" : "finished";
      }
      const started = performance.now();
      function finish(failed: boolean, exitCode: number | null, text: string): Result {
        const bytes = Buffer.from(text);
        // Copy the retained tail so no large backing buffer stays reachable.
        const output = bytes.length > OUTPUT_BYTES ? Buffer.from(bytes.subarray(-OUTPUT_BYTES)) : bytes;
        return { state: state(failed), exitCode, elapsed: Math.round(performance.now() - started), output, bytes: bytes.length };
      }
      const done = ctx.executeTool("bash", { command: args.command, timeout }, { signal: runSignal })
        .then(({ isError, result }): Result => {
          const info = result.structuredContent;
          const exitCode = info && typeof info === "object" && "exit_code" in info && typeof info.exit_code === "number"
            ? info.exit_code
            : null;
          const text = result.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n");
          return finish(isError || (exitCode !== null && exitCode !== 0), exitCode, text);
        })
        .catch(() => finish(true, null, "Native Bash call did not complete."))
        .then((result) => {
          clearTimeout(timer);
          const job = jobs.get(id);
          if (job) job.result = result;
          return result;
        });
      jobs.set(id, { controller, done, started });
      return reply(`${id}: scheduled through native Bash (permissions still apply).`);
    },
  });
}
