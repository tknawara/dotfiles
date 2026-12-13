// The retro statusline, rendered by the same shell script as the Claude Code one.
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { replaceControlCharacters, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

// pi-usage owns quota data, window ordering and reset countdowns. Decorate only
// its known ChatGPT plan format; pass other providers, errors and hints through.
function statusRows(left: string, usage: string, width: number, theme: Theme): string[] {
  const leftWidth = visibleWidth(left);
  const align = (s: string) => " ".repeat(Math.max(0, width - visibleWidth(s))) + s;
  let right = usage;
  if (/^chatgpt plan /i.test(usage)) {
    const bars = usage.replace(/\b(100|[1-9]?\d)%/g, (label, pct) => {
      const filled = Math.round(Number(pct) * 8 / 100);
      return theme.fg("accent", "▰".repeat(filled)) + theme.fg("dim", "▱".repeat(8 - filled)) + ` ${label}`;
    });
    if (leftWidth + 2 + visibleWidth(bars) <= width) right = bars;
  }
  if (right && leftWidth + 2 + visibleWidth(right) <= width) {
    return [left + " ".repeat(width - leftWidth - visibleWidth(right)) + right];
  }
  // On narrow screens omit the meter before dropping any quota/reset information.
  return [...wrapTextWithAnsi(left, width), ...(right ? wrapTextWithAnsi(right, width).map(align) : [])];
}

// pi-subagents' public v1 fleet snapshot already selects active children (including
// parallel steps) in this session. Never try to join its opaque keys to run IDs.
type FleetEntry = { agent: string; role?: string; goal?: string; startedAt: number; tokens: { total: number } };
type Fleet = { version: 1; entries: FleetEntry[]; totalActive: number };
const tokenCount = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const oneLine = (s: unknown) => typeof s === "string"
  ? replaceControlCharacters(stripTerminalSequences(s)).replace(/\s+/g, " ").trim() : "";

function rosterSnapshot(fleet?: Fleet) {
  if (fleet?.version !== 1 || !Number.isSafeInteger(fleet.totalActive) || fleet.totalActive <= 0
      || !Array.isArray(fleet.entries)) return;
  const entries = fleet.entries.slice(0, 4);
  if (!entries.every(e => typeof e?.agent === "string" && Number.isFinite(e.startedAt) && Number.isFinite(e.tokens?.total))) return;
  const children = entries.map(e => ({
    agent: oneLine(e.agent) || "agent",
    label: oneLine(e.role) || oneLine(e.goal),
    startedAt: e.startedAt,
    tokens: tokenCount.format(e.tokens.total).toLowerCase().padStart(5),
  }));
  // totalActive includes entries omitted by the API itself.
  return { children, more: fleet.totalActive - children.length };
}

function fleetRows(snapshot: NonNullable<ReturnType<typeof rosterSnapshot>>, width: number, theme: Theme): string[] {
  const { children, more } = snapshot;
  const nameWidth = Math.min(16, Math.floor(width / 4), Math.max(0, ...children.map(c => visibleWidth(c.agent))));
  const now = Date.now();
  const rows = children.map(({ agent, label, startedAt, tokens }) => {
    const padding = " ".repeat(Math.max(0, nameWidth - visibleWidth(agent)));
    const name = `  ${theme.fg("accent", "●")} ${theme.fg("toolTitle", agent)}`;
    const left = label && label !== agent ? `${name}${padding}  ${theme.fg("muted", label)}` : name;
    const seconds = Math.max(0, Math.floor((now - startedAt) / 1000));
    const elapsed = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
    // Reserve space for stats before clipping a long label. On tiny terminals prefer the name.
    const right = width >= 32 ? `${elapsed}  ${tokens} tok` : width >= 20 ? elapsed : "";
    if (!right || width < right.length + 6) return left;
    const clipped = truncateToWidth(left, width - right.length - 2, "…");
    return clipped + " ".repeat(width - visibleWidth(clipped) - right.length) + theme.fg("dim", right);
  });
  if (more > 0) rows.push(theme.fg("dim", `  └ +${more} more`));
  return rows;
}

function watchFleet(events: ExtensionAPI["events"], redraw: () => void) {
  let snapshot: ReturnType<typeof rosterSnapshot>;
  let clock: NodeJS.Timeout | undefined;
  let scheduled: NodeJS.Timeout | undefined;
  let cancelRequest: (() => void) | undefined;
  let again = false;

  // Coalesce bursts of activity. One untargeted status request at a time, with
  // one trailing refresh if a child changed while we were waiting for a reply.
  function refresh() {
    if (cancelRequest) { again = true; return; }
    scheduled ??= setTimeout(read, 200).unref();
  }
  function read() {
    scheduled = undefined;
    const requestId = randomUUID();
    const off = events.on(`subagents:rpc:v1:reply:${requestId}`, raw => {
      const reply = raw as { version: number; requestId: string; success: boolean; data?: { fleet?: Fleet } };
      if (reply?.requestId !== requestId) return;
      finish(reply.version === 1 && reply.success ? reply.data?.fleet : undefined);
    });
    const timeout = setTimeout(() => finish(), 3000).unref();
    cancelRequest = () => { off(); clearTimeout(timeout); };
    function finish(fleet?: Fleet) {
      cancelRequest?.();
      cancelRequest = undefined;
      snapshot = rosterSnapshot(fleet);
      // Only repaint elapsed time while busy. This timer never queries the plugin or git.
      if (snapshot) clock ??= setInterval(redraw, 1000).unref();
      else { clearInterval(clock); clock = undefined; }
      redraw();
      if (again) { again = false; refresh(); }
    }
    events.emit("subagents:rpc:v1:request", { version: 1, requestId, method: "status" });
  }
  const unsubscribe = ["subagents:rpc:v1:ready", "subagent:jobs-changed", "subagent:async-started",
    "subagent:child-status", "subagent:async-complete", "subagent:process-terminal"].map(name => events.on(name, refresh));
  refresh(); // Also pick up children already running at /reload or /retro-footer.
  return {
    refresh,
    render: (width: number, theme: Theme) => snapshot ? fleetRows(snapshot, width, theme) : [],
    dispose() {
      for (const off of unsubscribe) off();
      clearTimeout(scheduled);
      cancelRequest?.();
      clearInterval(clock);
    },
  };
}

const fallbackRefreshMs = 15_000;

export default function (pi: ExtensionAPI) {
  let dispose: (() => void) | undefined;
  let refreshFooter: (() => void) | undefined;
  let redraw: (() => void) | undefined;
  let roster: ReturnType<typeof watchFleet> | undefined;
  const shells = new Set<string>();

  // Pi's footer slot puts the roster after the status lines, not above them like a widget.
  function install(ctx: ExtensionContext) {
    if (ctx.mode !== "tui") return;
    ctx.ui.setFooter((tui, theme, footerData) => {
      const controller = new AbortController();
      let pending = false, again = false;
      let line = "";
      redraw = () => tui.requestRender();
      const commands = new Set(pi.getCommands().filter(c => c.source === "extension").map(c => c.name));
      const hasFleet = commands.has("subagents-fleet");
      const agents = hasFleet ? watchFleet(pi.events, redraw) : undefined;
      roster = agents;

      // Git status invokes a subprocess; keep it off the synchronous render path. Refresh on
      // events, plus a slow timer for changes made outside Pi (an editor, another terminal).
      // A request during a refresh runs once more when it finishes, never in parallel.
      async function refresh() {
        if (controller.signal.aborted) return;
        if (pending) { again = true; return; }
        pending = true;
        try {
          const model = ctx.model;
          const name = model?.name || model?.id || "pi";
          const label = model?.reasoning ? `${name} (${ctx.thinkingLevel})` : name;
          const percent = ctx.getContextUsage()?.percent;
          const pct = percent != null && Number.isFinite(percent) ? String(Math.floor(percent)) : "";
          const result = await pi.exec("bash", [
            join(homedir(), ".config/retro-prompt/statusline.sh"), label, ctx.cwd, pct,
          ], { cwd: ctx.cwd, signal: controller.signal, timeout: 2000, maxBuffer: 16384 });
          if (!controller.signal.aborted) {
            line = result.code === 0 && result.stdout ? result.stdout.replace(/[\r\n\t]/g, " ") : "";
          }
        } catch {
          // Keep a usable footer if git or the shared renderer is unavailable.
          line = "";
        } finally {
          pending = false;
          if (!controller.signal.aborted) tui.requestRender();
          if (again) { again = false; void refresh(); }
        }
      }

      refreshFooter = () => { void refresh(); };
      const unsubscribe = footerData.onBranchChange(refreshFooter);
      const timer = setInterval(refreshFooter, fallbackRefreshMs);
      timer.unref();
      const stop = () => {
        if (controller.signal.aborted) return;
        controller.abort();
        clearInterval(timer);
        unsubscribe();
        agents?.dispose();
        if (dispose === stop) {
          roster = undefined;
          redraw = undefined;
          refreshFooter = undefined;
          dispose = undefined;
        }
      };
      dispose = stop;
      void refresh();

      return {
        invalidate() {},
        dispose: stop,
        render(width: number): string[] {
          if (width < 1) return [];
          const fallback = theme.fg("dim", `${ctx.model?.id ?? "pi"} :: ${ctx.cwd}`);
          const lines = wrapTextWithAnsi(line || fallback, width);
          const statuses = footerData.getExtensionStatuses();
          const clean = (s: string) => s.replace(/[\r\n\t]/g, " ").trim();
          const working = !ctx.isIdle() || shells.size > 0;
          // Mirror Pi's editor prefix, not an inferred permission mode. An agent-run
          // bash tool affects the shell count, not what the user's next input means.
          const draft = ctx.ui.getEditorText().trimStart();
          const shell = draft.startsWith("!!") ? "shell (no context)" : draft.startsWith("!") ? "shell" : undefined;
          const policy = statuses.get("dotfiles-workflow-mode");
          const activity = [policy && theme.fg("warning", policy), shell && theme.fg("bashMode", shell),
            theme.fg(working ? "accent" : "dim", working ? "⏵⏵ working" : "ready"),
            shells.size && `${shells.size} shell${shells.size === 1 ? "" : "s"}`,
            hasFleet && commands.has("tasks") && theme.fg("dim", "/tasks for agents")].filter(Boolean).join(" · ");
          lines.push(...statusRows(activity, clean(statuses.get("usage") ?? ""), width, theme));
          const others = [...statuses].filter(([key]) => key !== "usage" && key !== "dotfiles-workflow-mode").sort(([a], [b]) => a.localeCompare(b));
          if (others.length) lines.push(truncateToWidth(others.map(([, s]) => clean(s)).join(" "), width));
          if (agents) lines.push(...agents.render(width, theme));
          return lines.map((text) => truncateToWidth(text, width));
        },
      };
    });
  }

  const refresh = () => refreshFooter?.();
  pi.on("session_start", (_event, ctx) => { shells.clear(); install(ctx); });
  pi.on("session_shutdown", () => { shells.clear(); dispose?.(); });
  pi.on("agent_start", () => redraw?.());
  pi.on("agent_settled", () => { shells.clear(); redraw?.(); refresh(); });
  // Foreground progress arrives on Pi tool events, not the background jobs channel.
  pi.on("tool_execution_update", e => { if (e.toolName === "subagent") roster?.refresh(); });
  pi.on("tool_execution_start", e => {
    if (e.toolName === "subagent") roster?.refresh();
    if (e.toolName !== "bash" && e.toolName !== "powershell") return;
    shells.add(e.toolCallId);
    redraw?.();
  });
  // A finished tool may have changed the working tree; the context percentage moves per turn.
  pi.on("tool_execution_end", e => {
    if (e.toolName === "subagent") roster?.refresh();
    if (shells.delete(e.toolCallId)) redraw?.();
    refresh();
  });
  pi.on("input", () => refresh()); // Covers the user's own !commands at their next submission.
  for (const event of ["model_select", "thinking_level_select", "turn_end", "session_compact", "session_tree"] as const) {
    pi.on(event, refresh);
  }

  pi.registerCommand("retro-footer", {
    description: "Toggle the retro statusline and Pi's default footer",
    handler: async (_args, ctx) => {
      if (ctx.mode !== "tui") return;
      if (dispose) ctx.ui.setFooter(undefined);
      else install(ctx);
    },
  });
}
