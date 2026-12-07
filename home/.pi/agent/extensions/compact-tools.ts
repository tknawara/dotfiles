// Claude-style short shell headings, retaining Pi's original output and expansion.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { replaceControlCharacters, truncateToWidth } from "@earendil-works/pi-tui";

export default function (pi: ExtensionAPI) {
  pi.registerToolRenderer((name, next) => {
    const base = next();
    if (name !== "bash" || !base?.renderCall) return base;
    const renderOriginal = base.renderCall;
    return {
      ...base,
      renderCall(args, theme, context) {
        // Let the built-in renderer maintain its execution timer and full command view.
        const original = renderOriginal(args, theme, { ...context, lastComponent: undefined });
        if (context.expanded || typeof args?.command !== "string") return original;
        const command = args.command.trim();
        const newline = command.search(/[\r\n]/);
        const preview = replaceControlCharacters(newline < 0 ? command : command.slice(0, newline)) + (newline < 0 ? "" : "…");
        const prefix = theme.fg("dim", "⎿  ") + theme.bold("$ ");
        return {
          invalidate() {},
          render(width: number): string[] {
            return [truncateToWidth(prefix + preview, width, "…")];
          },
        };
      },
    };
  });
}
