import { CustomEditor, type ExtensionAPI, type Theme } from "@earendil-works/pi-coding-agent";

// A first line that opens with block syntax would change meaning (or stop rendering) behind a prefix.
const blockStart = /^(?: {4}|\t|[#>|<]|```|~~~|[-*+] |\d+[.)] |[-*_]{3,}\s*$)/;

// Decorate the live input gutter, and mark submitted prompts the way Claude does.
export default function (pi: ExtensionAPI) {
  let ui: { theme: Theme } | undefined;

  // Pi's Markdown transformer changes only what the transcript paints. The session, /copy,
  // /tree and the model still see the prompt exactly as typed.
  pi.registerMarkdownTransformer(markdown => {
    if (ui?.theme.name !== "claude-code") return markdown;
    const text = markdown.replace(/^\s*\n/, "");
    return blockStart.test(text) ? markdown : `❯ ${text}`;
  }, { messageTypes: ["user"] });

  pi.on("session_shutdown", () => { ui = undefined; });
  pi.on("session_start", (_, ctx) => {
    ui = ctx.mode === "tui" ? ctx.ui : undefined;
    if (ctx.mode !== "tui" || ctx.ui.getEditorComponent()) return;
    class PromptEditor extends CustomEditor {
      private requestedPadding = 0;
      override setPaddingX(padding: number) {
        this.requestedPadding = padding;
        super.setPaddingX(padding);
      }
      override render(width: number) {
        const active = ctx.ui.theme.name === "claude-code";
        const padding = active ? Math.max(2, this.requestedPadding) : this.requestedPadding;
        if (this.getPaddingX() !== padding) super.setPaddingX(padding);
        const lines = super.render(width);
        // Row zero is the border; at very narrow widths Pi clamps the gutter.
        if (!active || width < 5 || !lines[1]?.startsWith("  ")) return lines;
        const decorated = [...lines];
        decorated[1] = "❯" + lines[1].slice(1);
        return decorated;
      }
    }
    ctx.ui.setEditorComponent((tui, theme, keys) => new PromptEditor(tui, theme, keys, { embedWorkingStatus: true }));
  });
}
