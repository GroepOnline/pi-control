import { createHash } from "node:crypto";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const response = (text: string, isError = false) => ({
  content: [{ type: "text" as const, text }],
  details: undefined,
  isError,
});

export function registerHashline(pi: ExtensionAPI) {
  pi.registerTool({
    name: "pi_hashline",
    label: "Hashline",
    description:
      "Read a numbered page with file revision anchors. For small text files only. Replace one line or insert before/after an anchor with text. Stale or ambiguous targets fail; reread. Uses native read and edit.",
    parameters: Type.Object(
      {
        action: Type.Union([
          Type.Literal("read"),
          Type.Literal("replace"),
          Type.Literal("before"),
          Type.Literal("after"),
        ]),
        path: Type.String({ minLength: 1 }),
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
      args.action === "read" ? ["read"] : ["read", "edit"],
    async execute(_id, args, signal, _update, ctx) {
      const reading = args.action === "read";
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
      const enabled = (name: string) =>
        pi.getActiveTools().includes(name) &&
        ctx.tools.some((t) => t.name === name);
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
      const source = block.text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
      if (!source || source.includes("\r"))
        return response("Unsupported or empty file. Use native edit.", true);
      const lines = source.split("\n");
      if (source.endsWith("\n")) lines.pop();
      const revision = createHash("sha256")
        .update(JSON.stringify([args.path, block.text]))
        .digest("hex")
        .slice(0, 12);
      if (reading) {
        const first = (args.offset ?? 1) - 1;
        if (first >= lines.length) return response("Offset beyond file.", true);
        const page: string[] = [];
        let size = 0;
        for (
          let i = first;
          i < Math.min(lines.length, first + (args.limit ?? 40));
          i++
        ) {
          const line = `${i + 1}#${revision}|${lines[i]}`;
          if (size + line.length > 8000) break;
          page.push(line);
          size += line.length + 1;
        }
        if (!page.length)
          return response("Line too long. Use native read.", true);
        if (first + page.length < lines.length)
          page.push("Continue: offset=" + (first + page.length + 1));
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
