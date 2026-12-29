import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { stripVTControlCharacters } from "node:util";
import { Type, type Static } from "typebox";
import type { WorkbenchSettings } from "./settings";
import { answer, available } from "./native";
import { documentRequest, previewDocument } from "./documents";
import {
  createTaskList,
  capacity,
  byteLimit,
  utf8Tail,
  type Outcome,
} from "./tasks";

export function registerJobs(
  pi: ExtensionAPI,
  settings: () => WorkbenchSettings
) {
  const tasks = createTaskList(pi);
  const hosts = (process.env.PI_CONTROL_DOC_HOSTS ?? "")
    .toLowerCase()
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const parameters = Type.Object(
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
      until: Type.Optional(
        Type.Union([Type.Literal("all"), Type.Literal("any")])
      ),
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
          description: "wait: estimated text tokens per job within 8 KiB total",
        })
      ),
      tailBytes: Type.Optional(
        Type.Integer({ minimum: 1, maximum: byteLimit })
      ),
    },
    { additionalProperties: false }
  );
  pi.registerTool({
    name: "bash_job",
    label: "Bash jobs",
    description:
      "Native Bash permissions. auto returns a quick result or pending ID; start returns an ID. " +
      (hosts.length
        ? "fetch requests Markdown via curl for approved HTTPS docs; returns an ID. "
        : "") +
      'Wait once by id or ordered ids (any failure fails batch), or {"action":"wait","until":"any"} for the first unread job. No polling. Three jobs, 120s default; reload cancels.',
    parameters,
    prepareArguments(input) {
      // Pi validates the returned object before hooks or execution.
      const args = input as Static<typeof parameters>;
      if (
        !settings().repair ||
        args?.action !== "wait" ||
        args.id !== undefined ||
        typeof args.ids !== "string"
      )
        return args;
      const raw: string = String(args.ids).trim();
      if (raw.length > 256) return args;
      if (/^bash-[0-9a-f]{12}$/.test(raw)) return { ...args, ids: [raw] };
      try {
        const ids = JSON.parse(raw);
        if (Array.isArray(ids) && ids.every((id) => typeof id === "string"))
          return { ...args, ids };
      } catch {
        /* Keep the native validation error. */
      }
      return args;
    },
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
        (!wait &&
          (args.until ||
            args.ids ||
            tailTokens ||
            tailBytes ||
            args.contains)) ||
        (args.timeout !== undefined &&
          !["auto", "start", "fetch"].includes(action)) ||
        (tailTokens && tailBytes) ||
        (args.id !== undefined && !wait && action !== "cancel") ||
        (args.url !== undefined && !fetching) ||
        (args.command !== undefined && action !== "start" && action !== "auto")
      ) {
        return answer("Unexpected arguments for " + action, true);
      }
      if (action === "list") return answer(tasks.list());
      if (action === "cancel") return tasks.cancel(args.id);
      if (wait) {
        const any = args.until === "any";
        if (
          (args.id !== undefined && args.ids) ||
          (!any && args.id === undefined && !args.ids)
        )
          return answer(
            'Wait with one id, ids:[…], or until:"any" for the first unread job.',
            true
          );
        const requested =
          args.ids ?? (args.id === undefined ? tasks.ids() : [args.id]);
        const ids = requested.map((id) => (cfg.repair ? id.trim() : id));
        if (
          new Set(ids).size !== ids.length ||
          ids.some((id) => !tasks.has(id))
        )
          return answer(
            'Unknown or duplicate job ID. Use action:"list" for IDs; do not restart jobs.',
            true
          );
        return (
          (await tasks.receive(
            ids,
            any,
            tailBytes ?? (tailTokens ?? cfg.jobTokens) * 4,
            signal,
            args.contains
          )) ??
          answer(
            tasks.closed
              ? "Session ended."
              : "Wait interrupted. Jobs remain available.",
            true
          )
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
      if (tasks.closed || signal?.aborted || !available(pi, ctx, "bash")) {
        return answer("Start cancelled or native Bash unavailable.", true);
      }
      const task = tasks.startTask(fetching ? "fetch" : "bash");
      if (task.error !== undefined) return answer(task.error, true);
      const { id, start } = task;
      const timeout = args.timeout ?? 120;
      const deadline = AbortSignal.timeout(timeout * 1000);
      const run = AbortSignal.any(
        signal ? [task.signal, deadline, signal] : [task.signal, deadline]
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
      void Promise.resolve()
        .then(() => {
          run.throwIfAborted();
          return ctx.executeTool("bash", { command, timeout }, { signal: run });
        })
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
        .catch(() => finish("Bash did not complete.", true))
        .then(task.settle);
      if (action === "auto" && cfg.autoMs) {
        const grace = AbortSignal.timeout(cfg.autoMs);
        const result = await tasks.receive(
          [id],
          false,
          cfg.jobTokens * 4,
          signal ? AbortSignal.any([signal, grace]) : grace
        );
        if (result) return result;
      }
      return answer(id + ": pending");
    },
  });
  return { summary: tasks.summary, list: tasks.list, failures: tasks.failures };
}
