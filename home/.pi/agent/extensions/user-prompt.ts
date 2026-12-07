// Style user messages and pin the turn at the top of the fullscreen transcript.
import { CustomEditor, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type OverlayHandle, truncateToWidth } from "@earendil-works/pi-tui";
import { createPromptViewport } from "../lib/prompt-viewport.ts";

export default function (pi: ExtensionAPI) {
  const key = "claude-last-prompt";
  let ui: ExtensionContext["ui"] | undefined;
  pi.registerMarkdownTransformer(markdown => {
    if (!markdown || ui?.theme.name !== "claude-code") return markdown;
    // Put the marker on its own line before structured Markdown so lists, tables and fences still parse.
    return /^[\p{L}]/u.test(markdown) && !markdown.includes("\n") ? `❯ ${markdown}` : `❯\n\n${markdown}`;
  }, { messageTypes: ["user"] });

  let enabled = true;
  let redraw: (() => void) | undefined;
  pi.on("session_start", (_, ctx) => {
    if (ctx.mode !== "tui") return;
    ui = ctx.ui;
    // Decorate the native editor gutter, never the buffer (history, paste, slash commands
    // and Fleet's empty-prompt navigation must all see exactly what the user typed).
    // Leave another extension's custom editor alone; its layout is not ours to decorate.
    if (!ctx.ui.getEditorComponent()) {
      class PromptEditor extends CustomEditor {
        private requestedPadding = 0;
        override setPaddingX(padding: number) {
          this.requestedPadding = padding;
          super.setPaddingX(ctx.ui.theme.name === "claude-code" ? Math.max(2, padding) : padding);
        }
        override render(width: number) {
          const active = ctx.ui.theme.name === "claude-code";
          super.setPaddingX(active ? Math.max(2, this.requestedPadding) : this.requestedPadding);
          const lines = super.render(width);
          // Row 0 is Pi's border. On very narrow terminals Pi clamps away the gutter.
          if (!active || width < 5 || !lines[1]?.startsWith("  ")) return lines;
          const decorated = [...lines];
          decorated[1] = "❯" + lines[1].slice(1); // Same terminal foreground as the input.
          return decorated;
        }
      }
      ctx.ui.setEditorComponent((tui, theme, keys) => new PromptEditor(tui, theme, keys, { embedWorkingStatus: true }));
    }
    // A zero-height widget supplies the session's TUI and owns the overlay lifetime.
    ctx.ui.setWidget(key, tui => {
      let overlay: OverlayHandle | undefined;
      const viewport = createPromptViewport();
      const selected = () => {
        if (!enabled || ctx.ui.theme.name !== "claude-code" || tui.mode !== "fullscreen" ||
          !("isFollowingOutput" in tui) || tui.isFollowingOutput !== false ||
          !("viewportTop" in tui) || typeof tui.viewportTop !== "number") return;
        if ("hasActiveSelection" in tui && typeof tui.hasActiveSelection === "function" && tui.hasActiveSelection()) return;
        return viewport.at(tui.children, tui.viewportTop, tui.terminal.rows);
      };
      const sync = () => {
        if (viewport.slim(tui.children, ctx.ui.theme.name === "claude-code")) tui.requestRender();
        if (!selected()) {
          overlay?.hide();
          overlay = undefined;
        } else if (!overlay && !tui.hasOverlay()) {
          overlay = tui.showOverlay({
            invalidate() {},
            render(width) {
              const text = selected(); // A scroll-only frame can change the turn without running the widget.
              if (!text || width < 1) return [];
              const pad = width >= 4 ? " " : "";
              const line = pad + truncateToWidth(`❯ ${text}`, width - 2 * pad.length, "…", true) + pad;
              return [ctx.ui.theme.style(line, { fg: "userMessageText", bg: "userMessageBg" })];
            },
          }, { anchor: "top-left", width: "100%", maxHeight: 1, nonCapturing: true, visible: () => Boolean(selected()) });
        }
      };
      // Scroll-only frames reuse widget output. Sample the viewport to mount/unmount
      // the strip without intercepting input; an existing overlay follows each paint.
      const timer = setInterval(sync, 200);
      timer.unref();
      redraw = () => { sync(); if (overlay) tui.requestRender(); };
      return {
        render: () => [], invalidate() {},
        dispose() { clearInterval(timer); overlay?.hide(); viewport.slim(tui.children, false); redraw = undefined; },
      };
    });
  });
  pi.registerCommand("pin-prompt", {
    description: "Toggle the pinned prompt preview for this session",
    handler: async (_args, ctx) => {
      if (ctx.mode !== "tui") return;
      enabled = !enabled;
      redraw?.();
      ctx.ui.notify(`Scrollback pin ${enabled ? "enabled" : "disabled"}.`, "info");
    },
  });
}
