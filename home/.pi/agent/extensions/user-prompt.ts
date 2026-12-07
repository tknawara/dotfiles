// Style user messages and show the latest prompt at the top only when browsing fullscreen history.
import type { UserMessage } from "@earendil-works/pi-ai";
import { CustomEditor, parseSkillBlock, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type OverlayHandle, replaceControlCharacters, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";

function preview(message: UserMessage): string {
  const content = message.content;
  const text = typeof content === "string" ? content : content.filter(part => part.type === "text").map(part => part.text).join(" ");
  const skill = parseSkillBlock(text);
  const label = skill ? `/skill:${skill.name}${skill.userMessage ? ` ${skill.userMessage}` : ""}` : text;
  const plain = replaceControlCharacters(stripTerminalSequences(label)).replace(/\s+/gu, " ").trim();
  if (!plain && Array.isArray(content) && content.some(part => part.type === "image")) return "[image]";
  return truncateToWidth(plain, 512, "…");
}

export default function (pi: ExtensionAPI) {
  const key = "claude-last-prompt";
  let ui: ExtensionContext["ui"] | undefined;
  pi.registerMarkdownTransformer(markdown => {
    if (!markdown || ui?.theme.name !== "claude-code") return markdown;
    // Put the marker on its own line before structured Markdown so lists, tables and fences still parse.
    return /^[\p{L}]/u.test(markdown) && !markdown.includes("\n") ? `❯ ${markdown}` : `❯\n\n${markdown}`;
  }, { messageTypes: ["user"] });

  let text = "";
  let enabled = true;
  let redraw: (() => void) | undefined;
  function pin(message?: UserMessage) {
    text = message ? preview(message) : "";
    redraw?.();
  }
  function restore(_event: unknown, ctx: ExtensionContext) {
    if (ctx.mode !== "tui") return;
    for (const entry of ctx.sessionManager.getBranch().reverse()) {
      if (entry.type === "message" && entry.message.role === "user") return pin(entry.message);
    }
    pin();
  }
  pi.on("session_start", (event, ctx) => {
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
      const shouldShow = () => enabled && text !== "" && ctx.ui.theme.name === "claude-code" &&
        tui.mode === "fullscreen" && "isFollowingOutput" in tui && tui.isFollowingOutput === false;
      const sync = () => {
        if (!shouldShow()) {
          overlay?.hide();
          overlay = undefined;
        } else if (!overlay && !tui.hasOverlay()) {
          overlay = tui.showOverlay({
            invalidate() {},
            render(width) {
              if (width < 1) return [];
              // Match the transcript's shaded user card: one cell on either side
              // and a blank row above and below the single-line preview.
              const pad = width >= 4 ? " " : "";
              const line = pad + truncateToWidth(`❯ ${text}`, width - 2 * pad.length, "…", true) + pad;
              const blank = " ".repeat(width);
              return [blank, line, blank].map(row => ctx.ui.theme.style(row, { fg: "userMessageText", bg: "userMessageBg" }));
            },
          }, { anchor: "top-left", width: "100%", maxHeight: 3, nonCapturing: true, visible: shouldShow });
        }
      };
      // Scroll-only frames reuse widget output. Sample the public follow flag instead
      // of intercepting wheel/keyboard input; unchanged state doesn't request a frame.
      const timer = setInterval(sync, 200);
      timer.unref();
      redraw = () => { sync(); if (overlay) tui.requestRender(); };
      return {
        render: () => [], invalidate() {},
        dispose() { clearInterval(timer); overlay?.hide(); redraw = undefined; },
      };
    });
    restore(event, ctx);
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
  pi.on("session_tree", restore);
  pi.on("message_start", ({ message }, ctx) => {
    if (ctx.mode === "tui" && message.role === "user") pin(message);
  });
}
