// Match the Claude Code statusline using the same shell renderer.
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

export default function (pi: ExtensionAPI) {
  let dispose: (() => void) | undefined;
  let refreshFooter: (() => void) | undefined;

  function install(ctx: ExtensionContext) {
    if (ctx.mode !== "tui") return;
    ctx.ui.setFooter((tui, theme, footerData) => {
      const controller = new AbortController();
      let pending = false;
      let line = "";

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
          refreshFooter = undefined;
          dispose = undefined;
        }
      };
      dispose = stop;
      void refresh();

      return {
        dispose: stop,
        invalidate() {},
        render(width: number): string[] {
          if (width < 1) return [];
          const fallback = theme.fg("dim", `${ctx.model?.id ?? "pi"} :: ${ctx.cwd}`);
          const lines = wrapTextWithAnsi(line || fallback, width);
          const statuses = [...footerData.getExtensionStatuses().entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([, text]) => text.replace(/[\r\n\t]/g, " ").trim());
          if (statuses.length) lines.push(truncateToWidth(statuses.join(" "), width));
          return lines.map((text) => truncateToWidth(text, width));
        },
      };
    });
  }

  pi.on("session_start", (_event, ctx) => install(ctx));
  pi.on("session_shutdown", () => dispose?.());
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
