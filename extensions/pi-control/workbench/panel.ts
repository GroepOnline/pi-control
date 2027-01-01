import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  decodePrintableKey,
  matchesKey,
  truncateToWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";

import { preferences, type WorkbenchSettings } from "./settings";
const keysList = Object.keys(preferences) as (keyof WorkbenchSettings)[];
const pages = [
  "overview",
  "tasks",
  "tokens",
  "cache",
  "providers",
  "tools",
  "files",
  "search",
  "checks",
  "sessions",
  "settings",
];
const title = (name: string) => name[0].toUpperCase() + name.slice(1);
const safeName = /^[a-zA-Z0-9._:-]{1,128}$/;
type Choice = { label: string; page?: string; command?: string };

export function registerPanel(
  pi: ExtensionAPI,
  report: (view: string, ctx: ExtensionContext) => string,
  settings: () => WorkbenchSettings,
  change: (key: keyof WorkbenchSettings | undefined, step: number) => void
) {
  let active: { close: () => void; refresh: () => void } | undefined;
  pi.on("session_shutdown", () => active?.close());
  const refreshPanel = () => active?.refresh();
  pi.on("message_end", refreshPanel);
  pi.on("tool_execution_end", refreshPanel);
  pi.on("session_compact", refreshPanel);
  pi.on("before_agent_start", refreshPanel);

  async function open(ctx: ExtensionContext, initial = "overview") {
    if (active || !ctx.hasUI || ctx.mode !== "tui") return;
    await ctx.ui.custom<void>(
      (tui, theme, keys, done) => {
        let page = pages.indexOf(initial),
          scroll = 0,
          height = 1;
        let query: string | undefined,
          selection = 0;
        let choices: Choice[] = [];
        let note = "",
          editing = false,
          setting = 0;
        function draft(command: string) {
          if (ctx.ui.getEditorText())
            note = "Draft preserved · clear editor first";
          else {
            ctx.ui.setEditorText("/" + command + " ");
            close();
          }
        }
        let cached: { width: number; lines: string[] } | undefined;
        const refresh = () => {
          cached = undefined;
          tui.requestRender();
        };
        const close = () => done();
        active = { close, refresh };
        const subscriptions = [
          "pi-control:job",
          "subagents:started",
          "subagents:completed",
          "subagents:failed",
          "subagents:compacted",
        ].map((event) => pi.events.on(event, refresh));

        function find() {
          const activeTools = new Set(pi.getActiveTools());
          const options: Choice[] = [
            ...pages.map((page) => ({ label: title(page), page })),
            ...pi
              .getCommands()
              .filter((c) => safeName.test(c.name))
              .map((c) => ({ label: "/" + c.name, command: c.name })),
            ...pi
              .getAllTools()
              .filter((t) => t.exposure !== "hidden" && safeName.test(t.name))
              .map((t) => ({
                label:
                  t.name +
                  " · " +
                  (activeTools.has(t.name) ? "active" : "inactive"),
              })),
          ];
          selection = 0;
          choices = options.filter((c) =>
            c.label.toLowerCase().includes(query!.toLowerCase())
          );
        }
        function handleInput(data: string) {
          note = "";
          if (matchesKey(data, "f6")) return close();
          if (editing) {
            if (
              keys.matches(data, "tui.select.cancel") ||
              keys.matches(data, "tui.select.confirm")
            )
              editing = false;
            else if (keys.matches(data, "tui.select.up"))
              setting = Math.max(0, setting - 1);
            else if (keys.matches(data, "tui.select.down"))
              setting = Math.min(keysList.length - 1, setting + 1);
            else if (matchesKey(data, "left") || matchesKey(data, "right"))
              change(keysList[setting], matchesKey(data, "left") ? -1 : 1);
            else if (matchesKey(data, "r")) change(undefined, 0);
          } else if (keys.matches(data, "tui.select.cancel")) {
            if (query === undefined) return close();
            query = undefined;
          } else if (
            keys.matches(data, "tui.select.up") ||
            keys.matches(data, "tui.select.down")
          ) {
            const step = keys.matches(data, "tui.select.up") ? -1 : 1;
            if (query !== undefined)
              selection = Math.max(
                0,
                Math.min(choices.length - 1, selection + step)
              );
            else {
              page = (page + step + pages.length) % pages.length;
              scroll = 0;
            }
          } else if (query !== undefined) {
            if (keys.matches(data, "tui.select.confirm")) {
              const choice = choices[selection];
              if (choice?.page) {
                page = pages.indexOf(choice.page);
                scroll = 0;
                query = undefined;
              } else if (choice?.command) {
                draft(choice.command);
              }
            } else if (matchesKey(data, "backspace")) {
              query = query.slice(0, -1);
              find();
            } else {
              const char = decodePrintableKey(data) ?? data;
              if (char && /^[\w.:-]$/.test(char) && query.length < 64) {
                query += char;
                find();
              }
            }
          } else if (
            pages[page] === "settings" &&
            keys.matches(data, "tui.select.confirm")
          ) {
            editing = true;
          } else if (
            pages[page] === "sessions" &&
            ["r", "n", "t", "e"].some((k) =>
              matchesKey(data, k as "r" | "n" | "t" | "e")
            )
          ) {
            draft(
              matchesKey(data, "r")
                ? "resume"
                : matchesKey(data, "n")
                  ? "name"
                  : matchesKey(data, "e")
                    ? "export"
                    : "tree"
            );
          } else if (
            pages[page] === "providers" &&
            matchesKey(data, "r") &&
            ctx.model?.provider?.startsWith("openai-codex") &&
            pi.getCommands().some((c) => c.name === "codex-usage")
          ) {
            draft("codex-usage live");
          } else if (matchesKey(data, "/")) {
            query = "";
            find();
          } else if (matchesKey(data, "m")) {
            report("mark", ctx);
            page = pages.indexOf("tokens");
            scroll = 0;
            note = "Baseline set · M resets";
          } else if (keys.matches(data, "tui.select.pageDown"))
            scroll += height;
          else if (keys.matches(data, "tui.select.pageUp"))
            scroll = Math.max(0, scroll - height);
          refresh();
        }

        return {
          handleInput,
          dispose() {
            for (const unsubscribe of subscriptions) unsubscribe();
            active = undefined;
          },
          invalidate() {
            cached = undefined;
          },
          render(width) {
            const rows = Math.min(19, Math.max(1, tui.terminal.rows - 2));
            const wide =
              width >= 68 && rows >= pages.length + 2 && query === undefined;
            height = Math.max(1, rows - 2);
            const inner = Math.max(1, width - (wide ? 16 : 2));
            const fit = (s: string) => truncateToWidth(s, width);
            const accent = (s: string) => theme.fg("accent", s);
            const muted = (s: string) => theme.fg("dim", s);
            const lines: string[] = [];
            let footer: string, heading: string;
            if (query !== undefined) {
              heading = " Find /" + query + " · " + choices.length;
              const start = Math.max(0, selection - height + 1);
              for (const [i, c] of choices
                .slice(start, start + height)
                .entries()) {
                lines.push(
                  fit(
                    start + i === selection
                      ? accent(" › " + c.label)
                      : "   " + c.label
                  )
                );
              }
              if (!choices.length) lines.push(" No matches");
              footer = " ↑↓ Pick · Enter open / draft · Esc back";
            } else if (pages[page] === "settings") {
              heading = " Settings · this session";
              footer = editing
                ? " ↑↓ Pick  ←→ Change  R Reset  Esc Back"
                : " Enter Adjust · ↑↓ Views · Esc Close";
              const start = Math.max(0, setting - height + 1);
              const cfg = settings();
              for (const [i, key] of keysList
                .slice(start, start + height)
                .entries()) {
                const value = cfg[key];
                const line =
                  preferences[key].padEnd(25) +
                  "  " +
                  (typeof value === "boolean"
                    ? value
                      ? "● On"
                      : "○ Off"
                    : value);
                lines.push(
                  editing && start + i === setting
                    ? accent(" › " + line)
                    : "   " + line
                );
              }
            } else {
              if (!cached || cached.width !== inner) {
                cached = {
                  width: inner,
                  lines: wrapTextWithAnsi(report(pages[page], ctx), inner),
                };
              }
              const content = cached.lines;
              scroll = Math.min(scroll, Math.max(0, content.length - height));
              heading =
                " " +
                title(pages[page]) +
                " · Pi Control" +
                (content.length > height
                  ? " · " + (scroll + 1) + "/" + content.length
                  : "");
              for (let i = 0; i < height; i++) {
                const tab = i < pages.length ? title(pages[i]) : "";
                const nav =
                  i === page
                    ? accent(" › " + tab.padEnd(10))
                    : muted("   " + tab.padEnd(10));
                lines.push(
                  fit(
                    (wide ? nav + muted("│ ") : " ") +
                      (content[i + scroll] ?? "")
                  )
                );
              }
              footer =
                pages[page] === "providers" &&
                ctx.model?.provider?.startsWith("openai-codex") &&
                pi.getCommands().some((c) => c.name === "codex-usage")
                  ? " R Refresh OpenAI quota · ↑↓ Views · Esc Close"
                  : width < 56
                    ? " ↑↓ · / Find · M Mark · Esc"
                    : " ↑↓ Views  / Find  M Mark  PgUp/Dn Scroll  Esc Close";
            }
            const rule = "─".repeat(Math.max(0, width - 3 - heading.length));
            return [
              accent(fit(heading + "  " + rule)),
              ...lines.map(fit),
              muted(fit(note || footer)),
            ].slice(0, rows);
          },
        };
      },
      {
        overlay: true,
        overlayOptions: () => ({
          anchor: "center",
          width: "94%",
          maxHeight: "100%",
        }),
      }
    );
  }
  pi.registerShortcut("f6", {
    description: "Pi Control · Workbench",
    handler: (ctx) => open(ctx),
  });
  return open;
}
