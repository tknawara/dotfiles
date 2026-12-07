// Presentation only. Pi still executes the tools and owns errors, images and expansion.
import { diff as diffTokens } from "node:util";
import { getLanguageFromPath, highlightCode, type EditToolDetails, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { backgroundAnsi, Box, Container, parseColor, replaceControlCharacters, sliceByColumn, Text, TruncatedText, visibleWidth, type Color } from "@earendil-works/pi-tui";

const verbs = { bash: "Bash", read: "Read", write: "Write", edit: "Edit" } as const;
// Claude dark roles without Pi theme tokens (Pi's toolDiffAdded/Removed are foregrounds).
const added = parseColor("#022800"), removed = parseColor("#3d0100");
const addedWord = parseColor("#044700"), removedWord = parseColor("#5c0200");
const addedGutter = parseColor("#50c850"), removedGutter = parseColor("#dc5a5a");
const words = new Intl.Segmenter("en", { granularity: "word" });
const previewLines = 16;

function toolArgs(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

function toolPath(args: Record<string, unknown>) {
  const path = args.path ?? args.file_path;
  return typeof path === "string" ? path : "";
}

function heading(verb: string, arg: string, theme: Theme, partial: boolean, error: boolean, expanded: boolean) {
  const label = theme.fg("text", theme.bold(verb) + `(${arg || "…"})`);
  let last = "", lastWidth = -1, lines: readonly string[] = [];
  return {
    invalidate() { lastWidth = -1; },
    render(width: number) {
      // The working-row widget already requests a frame every 500 ms while the agent runs.
      // Animate only the heading; don't invalidate and re-highlight the entire tool result.
      const dot = partial && !error && Math.floor(Date.now() / 500) % 2 ? " " : "●";
      if (dot !== last || width !== lastWidth) {
        const text = theme.fg(error ? "error" : partial ? "dim" : "success", dot) + " " + label;
        lines = (expanded ? new Text(text, 0, 0) : new TruncatedText(text)).render(width);
        last = dot;
        lastWidth = width;
      }
      return lines;
    },
  };
}

// Write and Edit share gutter geometry, full-width tints and wrapping. A written
// row has the addition palette but no '+' sign: it may have replaced identical text.
function codeRow(theme: Theme, kind: "written" | "+" | "-" | " ", number: string, code: string) {
  const positive = kind === "written" || kind === "+";
  const bg = positive ? added : kind === "-" ? removed : undefined;
  const gutter = theme.style(`${kind === "written" ? " " : kind}${number} `,
    { fg: positive ? addedGutter : kind === "-" ? removedGutter : "dim" });
  // Text tints after wrapping. Resume the line color after any nested word tint.
  const resume = bg && backgroundAnsi(bg, theme.getColorMode());
  return new Text(gutter + code, 0, 0, bg && resume
    ? text => theme.style(text.replaceAll("\x1b[49m", resume), { bg }) : undefined);
}

function writePreview(view: Box | Container, content: string, path: string, theme: Theme, expanded: boolean, success: boolean, hint: string) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop(); // A final newline terminates a line, it isn't an extra one.
  if (!lines.length) return;
  const visible = expanded ? lines : lines.slice(0, previewLines);
  const source = visible.map(line => replaceControlCharacters(line.replace(/\t/g, "   "))).join("\n");
  const code = highlightCode(source, getLanguageFromPath(path));
  view.addChild(new Text(theme.fg(success ? "toolDiffAdded" : "dim",
    `${lines.length} line${lines.length === 1 ? "" : "s"} ${success ? "written" : "in preview"}`), 0, 0));
  for (const [i, line] of visible.entries()) {
    view.addChild(codeRow(theme, success ? "written" : " ", String(i + 1).padStart(String(lines.length).length), code[i] ?? replaceControlCharacters(line)));
  }
  if (visible.length < lines.length) view.addChild(new Text(theme.fg("muted", `… (${lines.length - visible.length} more lines, ${hint})`), 0, 0));
}

type Span = { start: number; end: number };

// Offsets are terminal columns, not UTF-16 indices: sliceByColumn preserves the syntax ANSI.
function wordChanges(before: string, after: string): [Span[], Span[]] {
  const spans: [Span[], Span[]] = [[], []];
  // Avoid quadratic work on minified/generated lines; the full line tint still applies.
  if (before === after || Math.max(before.length, after.length) > 1500) return spans;
  const tokens = (line: string) => Array.from(words.segment(line), s => s.segment);
  const a = tokens(before), b = tokens(after);
  if (a.length + b.length > 400) return spans;
  const columns = [0, 0];
  for (const [op, token] of diffTokens(a, b)) {
    const width = visibleWidth(token);
    // node:util uses +1 for actual (before), -1 for expected (after), 0 for both.
    for (const side of [0, 1] as const) {
      if (side === 0 ? op < 0 : op > 0) continue;
      const start = columns[side];
      columns[side] += width;
      if (!op || !width) continue;
      const previous = spans[side].at(-1);
      if (previous?.end === start) previous.end += width;
      else spans[side].push({ start, end: start + width });
    }
  }
  return spans;
}

function markWords(line: string, spans: Span[], bg: Color, theme: Theme) {
  if (!spans.length) return line;
  let out = "", col = 0;
  for (const { start, end } of spans) {
    out += sliceByColumn(line, col, start - col) + theme.style(sliceByColumn(line, start, end - start), { bg });
    col = end;
  }
  return out + sliceByColumn(line, col, Infinity);
}

function editPreview(view: Box | Container, diff: string, path: string, theme: Theme, expanded: boolean, hint: string) {
  const lang = getLanguageFromPath(path);
  let plus = 0, minus = 0;
  const counts = new Text("", 0, 0);
  view.addChild(counts);
  const lines = diff.split("\n");
  const visible = expanded ? lines : lines.slice(0, previewLines);
  for (const line of lines) {
    if (line.startsWith("+")) plus++;
    if (line.startsWith("-")) minus++;
  }
  const rows = visible.map(raw => {
    const match = /^([+ -])( *\d+) (.*)$/s.exec(raw);
    return { sign: match?.[1], number: match?.[2], source: replaceControlCharacters((match?.[3] ?? raw).replace(/\t/g, "   ")), spans: [] as Span[] };
  });
  // Pair replacement lines only when the hunk aligns; don't imply a word correspondence
  // between unrelated insertions/deletions or across context/omission markers.
  for (let i = 0; i < rows.length;) {
    if (rows[i].sign !== "-") { i++; continue; }
    const first = i;
    while (rows[i]?.sign === "-") i++;
    const middle = i;
    while (rows[i]?.sign === "+") i++;
    if (middle - first === i - middle) {
      for (let j = 0; j < i - middle; j++) {
        const a = rows[first + j], b = rows[middle + j];
        [a.spans, b.spans] = wordChanges(a.source, b.source);
      }
    }
  }
  for (const { sign, number, source, spans } of rows) {
    if (!sign) {
      view.addChild(new Text(theme.fg("dim", source), 0, 0));
      continue;
    }
    const code = highlightCode(source, lang)[0] ?? source;
    const marked = markWords(code, spans, sign === "+" ? addedWord : removedWord, theme);
    view.addChild(codeRow(theme, sign === "+" || sign === "-" ? sign : " ", number ?? "", marked));
  }
  counts.setText([plus && theme.fg("toolDiffAdded", `+${plus}`), minus && theme.fg("toolDiffRemoved", `-${minus}`)].filter(Boolean).join(" "));
  if (visible.length < lines.length) view.addChild(new Text(theme.fg("muted", `… (${lines.length - visible.length} more lines, ${hint})`), 0, 0));
  return view;
}

export default function (pi: ExtensionAPI) {
  pi.registerToolRenderer((name, next) => {
    const base = next();
    if (!Object.hasOwn(verbs, name) || !base?.renderCall || !base.renderResult) return base;
    const nativeCall = base.renderCall, nativeResult = base.renderResult;
    // Preserve the native shell for other themes. Only self-framed tools (Edit) need our padding.
    const frame = (pad: number) => base.renderShell === "self" ? new Box(pad, 0) : new Container();
    return {
      ...base,
      renderCall(rawArgs, theme, ctx) {
        // Keep native renderer components separate: Pi hands us our previous component, not theirs.
        if (theme.name !== "claude-code" || name === "bash") {
          const original = nativeCall(rawArgs, theme, { ...ctx, lastComponent: ctx.state.nativeCall });
          ctx.state.nativeCall = original;
          if (theme.name !== "claude-code") return original;
        }
        const args = toolArgs(rawArgs);
        const path = toolPath(args);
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
        const view = frame(ctx.outputPad);
        view.addChild(heading(verbs[name as keyof typeof verbs], arg, theme, ctx.isPartial, ctx.isError, ctx.expanded));
        if (name === "write" && typeof args?.content === "string") {
          writePreview(view, args.content, path, theme, ctx.expanded, !ctx.isPartial && !ctx.isError, ctx.keyHint("app.tools.expand", "to expand"));
        }
        return view;
      },
      renderResult(result, options, theme, ctx) {
        const diff = (result.details as EditToolDetails | undefined)?.diff;
        if (theme.name === "claude-code" && name === "edit" && !ctx.isError && diff) {
          return editPreview(frame(ctx.outputPad), diff, toolPath(toolArgs(ctx.args)), theme,
            options.expanded, ctx.keyHint("app.tools.expand", "to expand"));
        }
        const original = nativeResult(result, options, theme, { ...ctx, lastComponent: ctx.state.nativeResult });
        ctx.state.nativeResult = original;
        return original;
      },
    };
  });
}
