// A transient status above the editor, not a message in the model's transcript.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { parseColor, truncateToWidth } from "@earendil-works/pi-tui";

// Playful labels, not claims about what the model is doing.
const verbs = ["Metamorphosing", "Percolating", "Untangling", "Simmering", "Tinkering", "Ruminating", "Spelunking", "Noodling"];
const tips = [
  "/tree lets you revisit an earlier turn.",
  "/hotkeys shows your active shortcuts.",
  "/copy copies the last reply.",
  "/session shows token use and session stats.",
  "/name makes a session easier to find in /resume.",
  "/fork starts a new session from an earlier prompt.",
  "/reload picks up changes to skills, themes, and extensions.",
];
const rotationMs = 12_000;
const tokenCount = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

function duration(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
const shimmer = parseColor("#eb9f7f"); // Claude dark's claudeShimmer; no native Pi role.

export default function (pi: ExtensionAPI) {
  const key = "claude-working-row";
  let nextVerb = Math.floor(Math.random() * verbs.length);
  let nextTip = Math.floor(Math.random() * tips.length);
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
    const firstTip = nextTip;
    ctx.ui.setWorkingVisible(false);
    ctx.ui.setWidget(key, (tui, theme) => {
      const timer = setInterval(() => tui.requestRender(), 500);
      return {
        render(width) {
          const now = performance.now();
          const elapsed = now - start;
          const stats = [duration(elapsed)];
          if (output > 0) stats.push(`↓ ${tokenCount.format(output).toLowerCase()} tokens`);
          const thought = thinkingMs + (thinkingSince === undefined ? 0 : now - thinkingSince);
          if (thought >= 1000) stats.push(`thought for ${duration(thought)}`);
          const star = Math.floor(elapsed / 500) % 2 ? "✶" : "✽";
          const slot = Math.floor(elapsed / rotationMs);
          const index = (firstVerb + slot) % verbs.length;
          const tip = (firstTip + slot) % tips.length;
          nextVerb = (index + 1) % verbs.length;
          nextTip = (tip + 1) % tips.length;
          const label = `${star} ${verbs[index]}…`;
          // Sweep a short highlight across the brand-colored label, then rest for two frames.
          const i = Math.floor(elapsed / 500) % (label.length + 2);
          const status = theme.fg("customMessageLabel", label.slice(0, i)) +
            theme.style(label.slice(i, i + 3), { fg: shimmer }) +
            theme.fg("customMessageLabel", label.slice(i + 3)) + theme.fg("muted", ` (${stats.join(" · ")})`);
          const hint = theme.fg("muted", `  ⎿  Tip: ${tips[tip]}`);
          return [truncateToWidth(status, width), truncateToWidth(hint, width), ""];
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
