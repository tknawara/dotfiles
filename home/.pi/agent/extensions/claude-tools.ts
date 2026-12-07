// Presentation only. Pi still executes the tools and owns errors, images and expansion.
import { getLanguageFromPath, highlightCode, type EditToolDetails, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { Container, parseColor, replaceControlCharacters, Spacer, Text, TruncatedText } from "@earendil-works/pi-tui";

const verbs = { bash: "Bash", read: "Read", write: "Write", edit: "Edit" } as const;
const added = parseColor("#09532a"), removed = parseColor("#812435");
const written = parseColor("#173d28"); // Quieter than actual edit additions: Write can overwrite a file.

function heading(verb: string, arg: string, theme: Theme, partial: boolean, error: boolean, expanded: boolean) {
  const label = theme.fg("text", theme.bold(verb) + `(${arg || "…"})`);
  let last = "", lastWidth = -1, lines: string[] = [];
  return {
    invalidate() { lastWidth = -1; },
    render(width: number) {
      // The working-row widget already requests a frame every 500 ms while the agent runs.
      // Animate only the heading; don't invalidate and re-highlight the entire tool result.
      const dot = partial ? (Math.floor(Date.now() / 500) % 2 ? "◉" : "○") : error ? "⊗" : "●";
      if (dot !== last || width !== lastWidth) {
        const text = theme.fg(partial ? "warning" : error ? "error" : "success", dot) + " " + label;
        lines = (expanded ? new Text(text, 0, 0) : new TruncatedText(text)).render(width);
        last = dot;
        lastWidth = width;
      }
      return lines;
    },
  };
}

function writePreview(view: Container, content: string, path: string, theme: Theme, expanded: boolean, success: boolean, hint: string) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop(); // A final newline terminates a line, it isn't an extra one.
  if (!lines.length) return;
  const visible = expanded ? lines : lines.slice(0, 10);
  const source = visible.map(line => replaceControlCharacters(line.replace(/\t/g, "   "))).join("\n");
  const code = highlightCode(source, getLanguageFromPath(path));
  view.addChild(new Spacer(1));
  for (const [i, line] of visible.entries()) {
    const number = theme.fg("dim", String(i + 1).padStart(String(lines.length).length) + " │ ");
    view.addChild(new Text(number + (code[i] ?? replaceControlCharacters(line)), 0, 0,
      success ? text => theme.style(text, { bg: written }) : undefined));
  }
  if (visible.length < lines.length) view.addChild(new Text(theme.fg("muted", `… (${lines.length - visible.length} more lines, ${lines.length} total, ${hint})`), 0, 0));
}

function editPreview(diff: string, path: string, theme: Theme) {
  const view = new Container();
  const lang = getLanguageFromPath(path);
  let plus = 0, minus = 0;
  const counts = new Text("", 0, 0);
  view.addChild(counts);
  for (const raw of diff.split("\n")) {
    const match = /^([+ -])( *\d+) (.*)$/.exec(raw);
    if (!match) {
      view.addChild(new Text(theme.fg("dim", replaceControlCharacters(raw)), 0, 0));
      continue;
    }
    const [, sign, number, code] = match;
    if (sign === "+") plus++;
    if (sign === "-") minus++;
    const source = replaceControlCharacters(code.replace(/\t/g, "   "));
    const gutter = theme.fg(sign === "+" ? "toolDiffAdded" : sign === "-" ? "toolDiffRemoved" : "dim", `${sign}${number} `);
    const bg = sign === "+" ? added : sign === "-" ? removed : undefined;
    view.addChild(new Text(gutter + (highlightCode(source, lang)[0] ?? source), 0, 0, bg ? text => theme.style(text, { bg }) : undefined));
  }
  counts.setText([plus && theme.fg("toolDiffAdded", `+${plus}`), minus && theme.fg("toolDiffRemoved", `-${minus}`)].filter(Boolean).join(" "));
  return view;
}

export default function (pi: ExtensionAPI) {
  pi.registerToolRenderer((name, next) => {
    const base = next();
    if (!Object.hasOwn(verbs, name) || !base?.renderCall || !base.renderResult) return base;
    const nativeCall = base.renderCall, nativeResult = base.renderResult;
    return {
      ...base,
      renderShell: "default", // Same outer box and outputPad for all four verbs, including Edit.
      renderCall(args, theme, ctx) {
        // Keep native renderer components separate: Pi hands us our previous component, not theirs.
        if (theme.name !== "claude-code" || name === "bash") {
          const original = nativeCall(args, theme, { ...ctx, outputPad: 0, lastComponent: ctx.state.nativeCall });
          ctx.state.nativeCall = original;
          if (theme.name !== "claude-code") return original;
        }
        const path = typeof (args?.path ?? args?.file_path) === "string" ? (args.path ?? args.file_path) : "";
        let arg = replaceControlCharacters(path);
        if (name === "bash") {
          const command = typeof args?.command === "string" ? args.command.trim() : "";
          const lines = command.split(/\r?\n/);
          arg = ctx.expanded ? lines.map(replaceControlCharacters).join("\n") : replaceControlCharacters(lines[0]) + (lines.length > 1 ? "…" : "");
          if (typeof args?.timeout === "number") arg += `, timeout=${args.timeout}s`;
        } else if (name === "read") {
          if (typeof args?.offset === "number") arg += `, offset=${args.offset}`;
          if (typeof args?.limit === "number") arg += `, limit=${args.limit}`;
        }
        const view = new Container();
        view.addChild(heading(verbs[name as keyof typeof verbs], arg, theme, ctx.isPartial, ctx.isError, ctx.expanded));
        if (name === "write" && typeof args?.content === "string") {
          writePreview(view, args.content, path, theme, ctx.expanded, !ctx.isPartial && !ctx.isError, ctx.keyHint("app.tools.expand", "to expand"));
        }
        return view;
      },
      renderResult(result, options, theme, ctx) {
        const diff = (result.details as EditToolDetails | undefined)?.diff;
        if (theme.name === "claude-code" && name === "edit" && !ctx.isError && diff) {
          return editPreview(diff, String(ctx.args?.path ?? ctx.args?.file_path ?? ""), theme);
        }
        const original = nativeResult(result, options, theme, { ...ctx, outputPad: 0, lastComponent: ctx.state.nativeResult });
        ctx.state.nativeResult = original;
        return original;
      },
    };
  });
}
