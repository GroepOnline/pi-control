import { createHash } from "node:crypto";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { answer as response, available } from "./native";

function snapshot(path: string, raw: string) {
  const source = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!source || /[\0\r\uFFFD]/.test(source)) return;
  const lines = source.split("\n");
  if (source.endsWith("\n")) lines.pop();
  const revision = createHash("sha256")
    .update(JSON.stringify([path, raw]))
    .digest("hex")
    .slice(0, 12);
  return { source, lines, revision };
}

export function registerHashline(pi: ExtensionAPI) {
  pi.on("tool_result", (event) => {
    if (event.isError || event.parentToolCallId || event.content.length !== 1)
      return;
    if (event.toolName !== "read" && event.toolName !== "write") return;
    const block = event.content[0];
    const input = event.input;
    if (block?.type !== "text" || typeof input.path !== "string") return;
    const write = event.toolName === "write";
    if (
      !write &&
      (input.offset != null ||
        input.limit != null ||
        (event.details &&
          typeof event.details === "object" &&
          "truncation" in event.details &&
          event.details.truncation) ||
        block.text !== event.structuredContent)
    )
      return;
    const raw = write ? input.content : block.text;
    if (typeof raw !== "string" || raw.length > 50000) return;
    const file = snapshot(input.path, raw);
    if (!file || file.lines.length > 2000) return;
    const count = write ? 8 : 80;
    const preview = file.lines
      .slice(0, count)
      .map((line, i) => `${i + 1}#${file.revision}${write ? "" : "|" + line}`)
      .join("\n");
    if (preview.length > 8000 || (!write && file.lines.length > count)) return;
    const text = write
      ? block.text + "\nWritten anchors (rechecked before edit):\n" + preview
      : preview;
    return { content: [{ ...block, text }] };
  });
  pi.registerTool({
    name: "pi_hashline",
    label: "Hashline",
    description:
      "Read or grep a numbered page with file revision anchors. For small text files only. Replace one line or insert before/after an anchor with text. Stale or ambiguous targets fail; reread. Uses native read and edit.",
    parameters: Type.Object(
      {
        action: Type.Union([
          Type.Literal("read"),
          Type.Literal("grep"),
          Type.Literal("replace"),
          Type.Literal("before"),
          Type.Literal("after"),
        ]),
        path: Type.String({ minLength: 1 }),
        pattern: Type.Optional(
          Type.String({
            minLength: 1,
            maxLength: 256,
            description: "grep only: literal substring",
          })
        ),
        offset: Type.Optional(Type.Integer({ minimum: 1 })),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
        anchor: Type.Optional(
          Type.String({ pattern: "^[1-9][0-9]{0,5}#[0-9a-f]{12}$" })
        ),
        text: Type.Optional(Type.String({ maxLength: 16384 })),
      },
      { additionalProperties: false }
    ),
    reachesTools: (args) =>
      args.action === "read" || args.action === "grep"
        ? ["read"]
        : ["read", "edit"],
    async execute(_id, args, signal, _update, ctx) {
      const reading = args.action === "read" || args.action === "grep";
      if ((args.action === "grep") !== (args.pattern !== undefined))
        return response("Only grep requires a literal pattern.", true);
      if (
        reading
          ? args.anchor !== undefined || args.text !== undefined
          : !args.anchor ||
            args.text === undefined ||
            args.offset !== undefined ||
            args.limit !== undefined
      ) {
        return response(
          "Read with path and optional offset/limit. Edits require path, anchor and text.",
          true
        );
      }
      const enabled = (name: string) => available(pi, ctx, name);
      if (signal?.aborted || !enabled("read") || (!reading && !enabled("edit")))
        return response("Cancelled or native tool unavailable.", true);
      const { isError, result } = await ctx.executeTool(
        "read",
        { path: args.path },
        { signal }
      );
      const block = result.content[0];
      if (
        isError ||
        result.content.length !== 1 ||
        block?.type !== "text" ||
        result.details?.truncation ||
        block.text !== result.structuredContent ||
        /[\0\uFFFD]/.test(block.text)
      ) {
        return response(
          "Need a complete, unmodified native text read. Use read/edit directly.",
          true
        );
      }
      const file = snapshot(args.path, block.text);
      if (!file)
        return response("Unsupported or empty file. Use native edit.", true);
      const { source, lines, revision } = file;
      if (reading) {
        const first = (args.offset ?? 1) - 1;
        if (first >= lines.length) return response("Offset beyond file.", true);
        const page: string[] = [];
        let size = 0;
        let i = first;
        for (; i < lines.length && page.length < (args.limit ?? 40); i++) {
          if (args.pattern && !lines[i].includes(args.pattern)) continue;
          const line = `${i + 1}#${revision}|${lines[i]}`;
          if (size + line.length > 8000) break;
          page.push(line);
          size += line.length + 1;
        }
        if (!page.length)
          return i === lines.length
            ? response("No matches.")
            : response("Line too long. Use native read.", true);
        if (i < lines.length) page.push("Continue: offset=" + (i + 1));
        return response(page.join("\n"));
      }
      const [number, expected] = args.anchor!.split("#");
      const at = Number(number) - 1;
      if (revision !== expected || at >= lines.length)
        return response("Stale anchor. Read again before editing.", true);
      const original = lines[at];
      const text = args.text!;
      const replacement =
        args.action === "before"
          ? text + "\n" + original
          : args.action === "after"
            ? original + "\n" + text
            : text;
      // Anchor both boundaries and give the native mutation queue a unique exact preimage.
      const prefix = at ? lines[at - 1] + "\n" : "";
      const suffix =
        at + 1 < lines.length
          ? "\n" + lines[at + 1]
          : source.endsWith("\n")
            ? "\n"
            : "";
      const oldText = prefix + original + suffix;
      if (!oldText || source.indexOf(oldText) !== source.lastIndexOf(oldText))
        return response("Ambiguous context. Use native edit.", true);
      if (signal?.aborted || !enabled("edit"))
        return response("Edit unavailable.", true);
      const outcome = await ctx.executeTool(
        "edit",
        {
          path: args.path,
          edits: [{ oldText, newText: prefix + replacement + suffix }],
        },
        { signal }
      );
      return {
        content: outcome.result.content,
        details: outcome.result.details,
        isError: outcome.isError,
      };
    },
  });
}
