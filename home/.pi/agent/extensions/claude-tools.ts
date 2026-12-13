// Presentation only. Pi still executes the tools and owns errors, images and expansion.
import { diff as diffTokens } from "node:util";
import { getLanguageFromPath, highlightCode, VERSION, truncateToVisualLines, type BashToolDetails, type EditToolDetails, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";
import { backgroundAnsi, Box, type Component, Container, parseColor, replaceControlCharacters, sliceByColumn, stripTerminalSequences, Text, TruncatedText, truncateToWidth, visibleWidth, type Color } from "@earendil-works/pi-tui";

// These renderers read Pi's Edit diff text and Bash details and pi-subagents' progress details;
// prompt-marker.ts decorates the editor's first row. None of this is a documented contract.
// After an upgrade, check them in a live session, then bump these (tests/pi-presentation.mjs checks them).
export const testedPi = "1.10.0", testedSubagents = "0.90.0";

const verbs = { bash: "Bash", read: "Read", write: "Write", edit: "Edit" } as const;
// Claude dark roles without Pi theme tokens (Pi's toolDiffAdded/Removed are foregrounds).
const added = parseColor("#022800"), removed = parseColor("#3d0100");
const addedWord = parseColor("#044700"), removedWord = parseColor("#5c0200");
const addedGutter = parseColor("#50c850"), removedGutter = parseColor("#dc5a5a");
const words = new Intl.Segmenter("en", { granularity: "word" });
const writePreviewLines = 10, editPreviewLines = 16;

function toolArgs(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

function toolPath(args: Record<string, unknown>) {
  const path = args.path ?? args.file_path;
  return typeof path === "string" ? path : "";
}

function expandedReadRange(args: Record<string, unknown>) {
  const positive = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n > 0;
  const { offset, limit } = args;
  if ((offset != null && !positive(offset)) || (limit != null && !positive(limit))) return "";
  const first = positive(offset) ? offset : 1;
  if (!positive(limit)) return positive(offset) ? ` · from line ${first}` : "";
  const last = first + (limit - 1);
  return Number.isSafeInteger(last) ? ` · lines ${first}-${last}` : "";
}

// A completed command shows its head; Pi still owns live output, diagnostics,
// attachments and the full expanded result. Count terminal rows, not newlines.
function bashPreview(raw: string, theme: Theme, hint: string) {
  const plain = stripTerminalSequences(raw).replace(/\r\n/g, "\n").replace(/\n$/, "")
    .split("\n").map(line => replaceControlCharacters(line.replace(/\t/g, "   "))).join("\n");
  const text = !plain.trim() || raw === "(no output)" ? "(No output)" : plain;
  let lastWidth = -1, rows: string[] = [];
  return {
    invalidate() { lastWidth = -1; },
    render(width: number) {
      if (width <= 0) return [];
      if (lastWidth === width) return rows;
      const lead = width >= 7 ? "  ⎿  " : "", indent = " ".repeat(lead.length);
      const { visualLines, skippedCount } = truncateToVisualLines(text, 3, width - lead.length, 0, "start");
      rows = visualLines.map((line, i) => (i ? indent : lead) + theme.fg("toolOutput", truncateToWidth(line, width - lead.length, "…")));
      if (skippedCount) rows.push(truncateToWidth(theme.fg("muted", `${indent}… +${skippedCount} lines (${hint})`), width, "…"));
      lastWidth = width;
      return rows;
    },
  };
}

function heading(verb: string, arg: string | undefined, theme: Theme, partial: boolean, error: boolean, expanded: boolean) {
  // Without an argument the verb is a whole label, e.g. "Running 3 agents…".
  const label = theme.fg("text", theme.bold(verb) + (arg === undefined ? "" : `(${arg || "…"})`));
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
  const visible = expanded ? lines : lines.slice(0, writePreviewLines);
  const source = visible.map(line => replaceControlCharacters(line.replace(/\t/g, "   "))).join("\n");
  const code = highlightCode(source, getLanguageFromPath(path));
  view.addChild(new Text(theme.fg(success ? "toolDiffAdded" : "dim",
    `${lines.length} line${lines.length === 1 ? "" : "s"} ${success ? "written" : "in preview"}`), 0, 0));
  for (const [i, line] of visible.entries()) {
    view.addChild(codeRow(theme, success ? "written" : " ", String(i + 1).padStart(String(lines.length).length), code[i] ?? replaceControlCharacters(line)));
  }
  if (visible.length < lines.length) view.addChild(new Text(theme.fg("muted", `… +${lines.length - visible.length} lines (${hint})`), 0, 0));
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
  let shared = 0;
  for (const [op, token] of diffTokens(a, b)) {
    const width = visibleWidth(token);
    if (!op) shared += width;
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
  // For a mostly rewritten line, the line tint is clearer than two solid word tints.
  return shared >= 0.6 * Math.max(...columns) ? spans : [[], []];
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
  const visible = expanded ? lines : lines.slice(0, editPreviewLines);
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

// ── Subagents ─────────────────────────────────────────────────────────────
// pi-subagents streams each child's progress in the tool result's details. Read only
// the fields its public Details/SingleResult/AgentProgress types document, and fall
// back to the package's own renderer for anything else (management actions, workflows).
type Progress = {
  index?: number; status?: string; currentTool?: string; currentToolArgs?: string; error?: string;
  recentTools?: { tool: string; args: string }[]; toolCount?: number; tokens?: number; durationMs?: number;
};
type ChildResult = {
  index?: number; agent?: string; task?: string; exitCode?: number; error?: string;
  stopped?: boolean; interrupted?: boolean; detached?: boolean;
  usage?: { totalTokens?: number }; progress?: Progress; progressSummary?: Progress;
};
type SubagentDetails = { mode?: string; asyncId?: string; background?: boolean; results?: ChildResult[]; progress?: Progress[] };
type AgentState = "pending" | "running" | "done" | "failed" | "stopped";
type AgentRow = { agent: string; task: string; state: AgentState; tool?: string; recent: string[]; error?: string; stats: string };

const tokenCount = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const oneLine = (text: unknown) => typeof text === "string" ? replaceControlCharacters(text.replace(/\s+/g, " ").trim()) : "";
function elapsed(ms: number) {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
// Child tool calls in the same Verb(argument) form as our own headings.
const childCall = (tool: string, args?: string) => `${tool.charAt(0).toUpperCase()}${tool.slice(1)}(${oneLine(args)})`;

function agentRows(details: SubagentDetails | undefined): AgentRow[] {
  const results = Array.isArray(details?.results) ? details.results : [];
  const live = Array.isArray(details?.progress) ? details.progress : [];
  return Array.from({ length: Math.max(results.length, live.length) }, (_, i) => {
    const r: ChildResult | undefined = results[i];
    const index = r?.index ?? live[i]?.index ?? i;
    const p = r?.progress ?? live.find(x => x?.index === index) ?? live[i] ?? r?.progressSummary;
    const status = p?.status;
    const state: AgentState = r?.stopped || r?.interrupted || r?.detached ? "stopped"
      : status === "running" || status === "pending" ? status
      : status === "failed" || (r?.exitCode !== undefined && (r.exitCode !== 0 || r.error)) ? "failed"
      : status === "completed" || r?.exitCode === 0 ? "done" : "running";
    const tokens = p?.tokens ?? r?.usage?.totalTokens ?? 0;
    const stats = [p?.toolCount ? plural(p.toolCount, "tool use") : "",
      tokens ? `${tokenCount.format(tokens).toLowerCase()} tokens` : "",
      p?.durationMs ? elapsed(p.durationMs) : ""].filter(Boolean).join(" · ");
    return {
      agent: oneLine(r?.agent) || "agent", task: oneLine(r?.task), state, stats,
      tool: p?.currentTool ? childCall(p.currentTool, p.currentToolArgs) : undefined,
      recent: (p?.recentTools ?? []).map(t => childCall(t.tool, t.args)),
      error: oneLine(r?.error ?? p?.error) || undefined,
    };
  });
}

// One row per call: "⎿  Grep(login)" while running, "⎿  Done (…)" once finished.
function agentStatus(row: AgentRow, theme: Theme, withStats: boolean) {
  const stats = withStats && row.stats ? ` (${row.stats})` : "";
  if (row.state === "running") return theme.fg("muted", row.tool ?? "Starting…");
  if (row.state === "pending") return theme.fg("muted", "Waiting…");
  if (row.state === "done") return theme.fg("muted", `Done${stats}`);
  if (row.state === "stopped") return theme.fg("warning", "Stopped") + theme.fg("muted", stats);
  return theme.fg("error", `Failed${row.error ? `: ${row.error}` : ""}`) + theme.fg("muted", stats);
}

function padded(pad: number, child: Component) {
  const box = new Box(pad, 0);
  box.addChild(child);
  return box;
}

function agentPreview(details: SubagentDetails | undefined, output: string, theme: Theme, expanded: boolean, hint: string) {
  const rows = agentRows(details);
  const view = new Container();
  const line = (text: string) => view.addChild(expanded ? new Text(text, 0, 0) : new TruncatedText(text));
  if (!rows.length) {
    line(theme.fg("muted", "  ⎿  Running in the background · /tasks to watch"));
    return view;
  }
  if (rows.length === 1 && details?.mode === "single") {
    const [row] = rows;
    line("  ⎿  " + agentStatus(row, theme, true));
    if (row.state === "running" && row.stats) line(theme.fg("muted", `     ${row.stats}`));
    if (expanded) {
      for (const call of row.recent) line(theme.fg("muted", `     ${call}`));
      if (output.trim() && row.state !== "running") view.addChild(padded(5, new Text(theme.fg("toolOutput", output.trim()), 0, 0)));
    } else if (row.state !== "running" && output.trim()) {
      line(theme.fg("muted", `     ${hint}`));
    }
    return view;
  }
  // Parallel and chain runs: Claude's tree, one summary row and one status row per child.
  for (const [i, row] of rows.entries()) {
    const last = i === rows.length - 1;
    line(`  ${last ? "└─" : "├─"} ${theme.fg("text", theme.bold(row.agent))}` +
      (row.task ? theme.fg("text", ` · ${row.task}`) : "") + (row.stats ? theme.fg("muted", ` · ${row.stats}`) : ""));
    const stem = `  ${last ? " " : "│"}  `;
    line(`${stem}⎿  ` + agentStatus(row, theme, false));
    if (expanded) for (const call of row.recent) line(theme.fg("muted", `${stem}   ${call}`));
  }
  return view;
}

function agentHeading(args: Record<string, unknown>, details: SubagentDetails | undefined, partial: boolean): [string, string | undefined] | undefined {
  if (args.action !== undefined || args.workflow !== undefined) return undefined;
  if (typeof args.agent === "string" && typeof args.task === "string") return [oneLine(args.agent) || "Agent", oneLine(args.task)];
  const many = Array.isArray(args.tasks) ? args.tasks : Array.isArray(args.chain) ? args.chain : undefined;
  if (!many?.length) return undefined;
  const n = Math.max(many.length, agentRows(details).length);
  const noun = Array.isArray(args.tasks) ? "agent" : "chain step";
  return [partial ? `Running ${plural(n, noun)}…` : `${plural(n, noun)} finished`, undefined];
}

export default function (pi: ExtensionAPI) {
  // The theme that is active when Pi builds a tool card decides its shell; see renderShell below.
  let ui: { theme: Theme } | undefined;
  pi.on("session_start", (event, ctx) => {
    ui = ctx.mode === "tui" ? ctx.ui : undefined;
    // `pi update` can move past the version these renderers were checked against. Say so once per start.
    if (ui && event.reason !== "reload" && VERSION !== testedPi) ui.notify(
      `Pi ${VERSION}: claude-tools and prompt-marker were checked against ${testedPi}. Re-check tool cards, subagent rows and the prompt marker.`, "warning");
  });
  pi.on("session_shutdown", () => { ui = undefined; });

  pi.registerToolRenderer((name, next) => {
    const base = next();
    const subagent = name === "subagent";
    if ((!Object.hasOwn(verbs, name) && !subagent) || !base?.renderCall || !base.renderResult) return base;
    const nativeCall = base.renderCall, nativeResult = base.renderResult;
    // Pi's default shell pads every card above and below and adds a spacer: three blank rows
    // between consecutive calls, where Claude has one. Under claude-code, render self-framed
    // (Pi keeps the single spacer) and apply only horizontal padding. Pi fixes a card's shell
    // when it builds the card, so a card made before a theme switch keeps its old spacing.
    const compact = ui?.theme.name === "claude-code";
    const shell = compact ? "self" : base.renderShell;
    const frame = (pad: number) => shell === "self" ? new Box(pad, 0) : new Container();
    // A native component written for the default shell needs the padding it expected.
    const own = (component: Component, pad: number) =>
      compact && base.renderShell !== "self" ? padded(pad, component) : component;
    return {
      ...base,
      renderShell: shell,
      renderCall(rawArgs, theme, ctx) {
        const args = toolArgs(rawArgs);
        const agents = subagent && theme.name === "claude-code" ? agentHeading(args, undefined, ctx.isPartial) : undefined;
        // Keep native renderer components separate: Pi hands us our previous component, not theirs.
        if (theme.name !== "claude-code" || name === "bash" || (subagent && !agents)) {
          const original = nativeCall(rawArgs, theme, { ...ctx, lastComponent: ctx.state.nativeCall });
          ctx.state.nativeCall = original;
          if (theme.name !== "claude-code" || (subagent && !agents)) return own(original, ctx.outputPad);
        }
        const view = frame(ctx.outputPad);
        if (agents) {
          view.addChild(heading(agents[0], agents[1], theme, ctx.isPartial, ctx.isError, ctx.expanded));
          return view;
        }
        const path = toolPath(args);
        let arg = replaceControlCharacters(path);
        if (name === "bash") {
          const command = typeof args?.command === "string" ? args.command.trim() : "";
          const lines = command.split(/\r?\n/);
          arg = ctx.expanded ? lines.map(replaceControlCharacters).join("\n") : replaceControlCharacters(lines[0]) + (lines.length > 1 ? "…" : "");
          if (typeof args?.timeout === "number") arg += `, timeout=${args.timeout}s`;
        } else if (name === "read" && ctx.expanded) {
          arg += expandedReadRange(args);
        } else if (name === "read") {
          if (typeof args?.offset === "number") arg += `, offset=${args.offset}`;
          if (typeof args?.limit === "number") arg += `, limit=${args.limit}`;
        }
        view.addChild(heading(verbs[name as keyof typeof verbs], arg, theme, ctx.isPartial, ctx.isError, ctx.expanded));
        if (name === "write" && typeof args?.content === "string") {
          writePreview(view, args.content, path, theme, ctx.expanded, !ctx.isPartial && !ctx.isError, ctx.keyHint("app.tools.expand", "to expand"));
        }
        return view;
      },
      renderResult(result, options, theme, ctx) {
        const hint = () => ctx.keyHint("app.tools.expand", "to expand");
        if (subagent && theme.name === "claude-code") {
          const details = result.details as SubagentDetails | undefined;
          const children = agentRows(details).length;
          const background = Boolean(details?.asyncId || details?.background);
          if (agentHeading(toolArgs(ctx.args), details, false) && !ctx.isError && (children || background)) {
            const text = result.content.map(c => c.type === "text" ? c.text : "").join("\n");
            const view = frame(ctx.outputPad);
            view.addChild(agentPreview(details, text, theme, options.expanded, hint()));
            return view;
          }
        }
        const diff = (result.details as EditToolDetails | undefined)?.diff;
        if (theme.name === "claude-code" && name === "edit" && !ctx.isError && diff) {
          return editPreview(frame(ctx.outputPad), diff, toolPath(toolArgs(ctx.args)), theme, options.expanded, hint());
        }
        const original = nativeResult(result, options, theme, { ...ctx, lastComponent: ctx.state.nativeResult });
        ctx.state.nativeResult = original; // Bash's final native render also stops its live timer.
        if (name === "bash" && theme.name === "claude-code" && !options.expanded && !options.isPartial && !ctx.isError) {
          const details = result.details as BashToolDetails | undefined;
          const block = result.content[0];
          if (result.content.length === 1 && block?.type === "text" && !details?.truncation?.truncated &&
              !details?.fullOutputPath && !details?.fullOutputError) {
            return own(bashPreview(block.text, theme, hint()), ctx.outputPad);
          }
        }
        return own(original, ctx.outputPad);
      },
    };
  });
}
