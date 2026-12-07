// Match the Claude Code statusline using the same shell renderer.
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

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

export default function (pi: ExtensionAPI) {
  let dispose: (() => void) | undefined;
  let refreshFooter: (() => void) | undefined;
  let redraw: (() => void) | undefined;
  const shells = new Set<string>();
  let renderDock: ((width: number) => string[]) | undefined;

  function install(ctx: ExtensionContext) {
    if (ctx.mode !== "tui") return;
    ctx.ui.setFooter((tui, theme, footerData) => {
      const controller = new AbortController();
      let pending = false;
      let line = "";
      redraw = () => tui.requestRender();
      const commands = new Set(pi.getCommands().filter(c => c.source === "extension").map(c => c.name));
      const fleet = commands.has("tasks") && commands.has("subagents-fleet");

      // Git status invokes a subprocess; keep it off the synchronous render path.
      async function refresh() {
        if (pending || controller.signal.aborted) return;
        pending = true;
        try {
          const model = ctx.model;
          const name = model?.name || model?.id || "pi";
          const label = model?.reasoning ? `${name} (${ctx.thinkingLevel})` : name;
          const percent = ctx.getContextUsage()?.percent;
          const pct = percent != null && Number.isFinite(percent) ? String(Math.floor(percent)) : "";
          const result = await pi.exec("bash", [
            join(homedir(), ".claude/statusline.sh"), "--render", label, ctx.cwd, pct,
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
        }
      }

      refreshFooter = () => { void refresh(); };
      const unsubscribe = footerData.onBranchChange(refreshFooter);
      const timer = setInterval(refreshFooter, 3000);
      timer.unref();
      const stop = () => {
        if (controller.signal.aborted) return;
        controller.abort();
        clearInterval(timer);
        unsubscribe();
        if (dispose === stop) {
          renderDock = undefined;
          redraw = undefined;
          refreshFooter = undefined;
          dispose = undefined;
        }
      };
      dispose = stop;
      void refresh();

      renderDock = (width: number): string[] => {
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
          fleet && theme.fg("dim", "/tasks for agents")].filter(Boolean).join(" · ");
        lines.push(...statusRows(activity, clean(statuses.get("usage") ?? ""), width, theme));
        const others = [...statuses].filter(([key]) => key !== "usage" && key !== "dotfiles-workflow-mode").sort(([a], [b]) => a.localeCompare(b));
        if (others.length) lines.push(truncateToWidth(others.map(([, s]) => clean(s)).join(" "), width));
        return lines.map((text) => truncateToWidth(text, width));
      };
      // Pi's footer slot is always *after* all widgets. Keep its data/disposal
      // here but paint in our reserved below-editor slot, ahead of active FleetView.
      return { render: () => [], invalidate() {}, dispose: stop };
    });
  }

  pi.on("session_start", (_event, ctx) => {
    shells.clear();
    if (ctx.mode !== "tui") return;
    // Pi loads user-file extensions before package extensions (including Fleet).
    // Reserve once, not on every refresh/toggle: replacing a widget moves it to the end.
    ctx.ui.setWidget("retro-status-dock", () => ({ render: width => renderDock?.(width) ?? [], invalidate() {} }),
      { placement: "belowEditor" });
    install(ctx);
  });
  pi.on("session_shutdown", () => { shells.clear(); dispose?.(); });
  pi.on("agent_start", () => redraw?.());
  pi.on("agent_settled", () => { shells.clear(); redraw?.(); });
  pi.on("tool_execution_start", e => {
    if (e.toolName !== "bash" && e.toolName !== "powershell") return;
    shells.add(e.toolCallId);
    redraw?.();
  });
  pi.on("tool_execution_end", e => { if (shells.delete(e.toolCallId)) redraw?.(); });
  pi.on("model_select", () => refreshFooter?.());
  pi.on("thinking_level_select", () => refreshFooter?.());
  pi.on("turn_end", () => refreshFooter?.());
  pi.on("session_compact", () => refreshFooter?.());
  pi.on("session_tree", () => refreshFooter?.());

  pi.registerCommand("retro-footer", {
    description: "Toggle the retro statusline and Pi's default footer",
    handler: async (_args, ctx) => {
      if (ctx.mode !== "tui") return;
      if (dispose) ctx.ui.setFooter(undefined);
      else install(ctx);
    },
  });
}
