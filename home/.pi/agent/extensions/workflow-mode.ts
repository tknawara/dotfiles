// A branch-local policy for Pi's tool-call pipeline, not a sandbox for extensions or user commands.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const key = "dotfiles-workflow-mode";
const modes = ["normal", "ask", "plan"] as const;
type Mode = typeof modes[number];
function isMode(value: unknown): value is Mode { return modes.some(m => m === value); }
const inspection = new Set(["read", "ls", "find", "grep"]);

export default function (pi: ExtensionAPI) {
  let mode: Mode = "normal";
  function apply(next: Mode, ctx: ExtensionContext) {
    mode = next;
    if (ctx.hasUI) ctx.ui.setStatus(key, mode === "normal" ? undefined : mode);
  }
  function restore(_: unknown, ctx: ExtensionContext) {
    const entry = ctx.sessionManager.getBranch().findLast(e => e.type === "custom" && e.customType === key);
    apply(entry?.type === "custom" ? (isMode(entry.data) ? entry.data : "plan") : "normal", ctx);
  }
  pi.on("session_start", restore);
  pi.on("session_tree", restore);

  pi.registerCommand("mode", {
    description: "Choose tool permissions: normal, ask before non-read-only calls, or read-only plan",
    getArgumentCompletions: prefix => modes.filter(m => m.startsWith(prefix)).map(value => ({ value, label: value })),
    handler: async (args, ctx) => {
      if (!ctx.hasUI) return;
      const next = args.trim() || await ctx.ui.select(`Tool permissions (current: ${mode})`, [mode, ...modes.filter(m => m !== mode)]);
      if (!next) return;
      if (!isMode(next)) return ctx.ui.notify("Usage: /mode normal | ask | plan", "warning");
      if (!ctx.isIdle()) return ctx.ui.notify("Stop the current run or wait until Pi is ready before changing mode.", "warning");
      if (next !== mode) { pi.appendEntry(key, next); apply(next, ctx); }
      ctx.ui.notify(`Tool permissions: ${mode}`, "info");
    },
  });

  pi.on("before_agent_start", event => {
    if (mode === "plan") event.systemPromptOptions.promptGuidelines.push(
      "Plan mode: inspect with available built-in read, ls, find and grep tools only, then propose a plan. Do not execute changes or delegate.");
    if (mode === "ask") event.systemPromptOptions.promptGuidelines.push(
      "Ask mode: the user approves each non-inspection tool call separately. Respect denials; do not retry via another tool.");
  });

  pi.on("tool_call", async (event, ctx) => {
    if (mode === "normal") return;
    // Check the registered implementation, not just its name or self-reported readOnlyHint.
    if (inspection.has(event.toolName) && pi.getAllTools().some(t => t.name === event.toolName && t.sourceInfo.source === "builtin")) return;
    if (mode === "plan") return { block: true, reason: "Plan mode is read-only. Propose the change instead." };
    const denied = { block: true, reason: "Ask mode: this call was not approved." };
    if (!ctx.hasUI || ctx.signal?.aborted) return denied;
    // Use escaped JSON, not terminal markup. Keep large Write/Edit payloads from displacing the selector.
    const args = JSON.stringify(event.input).replace(/[\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,
      c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
    const preview = args.length <= 1200 ? args : args.slice(0, 1200) + "… [preview truncated]";
    const choice = await ctx.ui.select(`Allow ${event.toolName} once?\n${preview}`, ["Deny", "Allow once"],
      { signal: ctx.signal, blockedKind: "permission" });
    return choice === "Allow once" && !ctx.signal?.aborted ? undefined : denied;
  });
}
