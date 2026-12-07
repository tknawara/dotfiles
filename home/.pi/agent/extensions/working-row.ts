// A transient status above the editor, not a message in the model's transcript.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";

// Playful labels, not claims about what the model is doing.
const verbs = ["Metamorphosing", "Percolating", "Untangling", "Simmering", "Tinkering", "Ruminating", "Spelunking", "Noodling"];
const verbIntervalMs = 12_000;

export default function (pi: ExtensionAPI) {
  const key = "claude-working-row";
  let nextVerb = Math.floor(Math.random() * verbs.length);
  let active = false;
  let output = 0;
  let thinkingSince: number | undefined;
  let thinkingMs = 0;

  function finishThinking() {
    if (thinkingSince !== undefined) thinkingMs += performance.now() - thinkingSince;
    thinkingSince = undefined;
  }

  pi.on("agent_start", (_event, ctx) => {
    if (active || ctx.mode !== "tui" || ctx.ui.theme.name !== "claude-code") return;
    active = true;
    output = thinkingMs = 0;
    thinkingSince = undefined;
    const start = performance.now();
    const firstVerb = nextVerb;
    ctx.ui.setWorkingVisible(false);
    ctx.ui.setWidget(key, (tui, theme) => {
      const timer = setInterval(() => tui.requestRender(), 500);
      return {
        render(width) {
          const now = performance.now();
          const elapsed = now - start;
          const stats = [`${Math.floor(elapsed / 1000)}s`];
          if (output > 0) stats.push(`↓ ${output.toLocaleString("en-US")} tokens`);
          const thought = thinkingMs + (thinkingSince === undefined ? 0 : now - thinkingSince);
          if (thought >= 1000) stats.push(`thought for ${Math.floor(thought / 1000)}s`);
          const star = Math.floor(elapsed / 500) % 2 ? "✶" : "✽";
          const index = (firstVerb + Math.floor(elapsed / verbIntervalMs)) % verbs.length;
          nextVerb = (index + 1) % verbs.length;
          const status = theme.fg("accent", `${star} ${verbs[index]}…`) + theme.fg("muted", ` (${stats.join(" · ")})`);
          return [status, theme.fg("dim", "Tip: Use /usage to check your provider limits.")]
            .map(line => truncateToWidth(` ${line}`, width));
        },
        invalidate() {},
        dispose() { clearInterval(timer); },
      };
    });
  });

  pi.on("message_update", ({ assistantMessageEvent: event }) => {
    if (!active) return;
    if (event.type === "thinking_start") thinkingSince ??= performance.now();
    if (event.type === "thinking_end") finishThinking();
  });
  pi.on("message_end", ({ message }) => {
    if (!active || message.role !== "assistant") return;
    finishThinking();
    output += message.usage.output; // Actual reported output, not a character-based estimate.
  });

  function clear(_event: unknown, ctx: ExtensionContext) {
    if (!active) return;
    active = false;
    ctx.ui.setWidget(key, undefined);
    ctx.ui.setWorkingVisible(true);
  }
  pi.on("agent_settled", clear);
  pi.on("session_shutdown", clear);
}
