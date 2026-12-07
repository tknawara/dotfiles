import { CustomEditor, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Decorate the live input gutter only. Never prefix the draft or the transcript.
export default function (pi: ExtensionAPI) {
  pi.on("session_start", (_, ctx) => {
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
