// A branch-local policy for Pi's tool-call pipeline, not a sandbox for extensions or user commands.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const key = "dotfiles-workflow-mode";
const modes = ["normal", "ask", "plan"] as const;
type Mode = typeof modes[number];
// Entries were a bare mode string before plan mode recorded the tools it replaced.
type State = { mode: Mode; tools?: string[] };
function isMode(value: unknown): value is Mode { return modes.some(m => m === value); }
const inspection = new Set(["read", "ls", "find", "grep"]);
// Pi's built-in default loadout, for a branch that is left in plan mode without a record of its tools.
const defaultTools = ["read", "bash", "edit", "write"];

function parse(data: unknown): State {
  if (isMode(data)) return { mode: data };
  if (data !== null && typeof data === "object" && isMode((data as State).mode)) {
    const { mode, tools } = data as State;
    return Array.isArray(tools) && tools.every(t => typeof t === "string") ? { mode, tools } : { mode };
  }
  return { mode: "plan" }; // Unreadable state fails closed.
}

export default function (pi: ExtensionAPI) {
  let mode: Mode = "normal";
  let toolsBeforePlan: string[] | undefined;
  // "Allow until the mode changes" approvals, by tool name. Never persisted.
  const allowed = new Set<string>();

  // Pi enables only read, bash, edit and write by default, so plan mode must turn the
  // inspection tools on, and hide the rest so the model does not keep calling blocked tools.
  const planTools = () => pi.getAllTools()
    .filter(t => inspection.has(t.name) && t.sourceInfo.source === "builtin").map(t => t.name);
  function enterPlan(before: string[]) {
    toolsBeforePlan = before;
    pi.setActiveTools(planTools());
  }
  function leavePlan() {
    const active = pi.getActiveTools();
    if (toolsBeforePlan) pi.setActiveTools(toolsBeforePlan);
    // Pi keeps each branch's loadout. Only repair one that still looks like plan mode's.
    else if (active.every(t => inspection.has(t))) pi.setActiveTools([...new Set([...active, ...defaultTools])]);
    toolsBeforePlan = undefined;
  }
  function apply(next: Mode, ctx: ExtensionContext) {
    mode = next;
    allowed.clear();
    if (ctx.hasUI) ctx.ui.setStatus(key, mode === "normal" ? undefined : mode);
  }
  function restore(_: unknown, ctx: ExtensionContext) {
    const states = ctx.sessionManager.getBranch()
      .flatMap(e => e.type === "custom" && e.customType === key ? [parse(e.data)] : []);
    const state = states.at(-1) ?? { mode: "normal" };
    if (state.mode === "plan") {
      enterPlan(state.tools ?? toolsBeforePlan ?? [...new Set([...defaultTools, ...pi.getActiveTools().filter(t => !inspection.has(t))])]);
    } else if (mode === "plan" || states.some(s => s.mode === "plan")) {
      // Leave a deliberately read-only `pi --tools` session alone unless plan mode changed its tools.
      leavePlan();
    }
    apply(state.mode, ctx);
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
      if (next !== mode) {
        if (next === "plan") enterPlan(pi.getActiveTools());
        else if (mode === "plan") leavePlan();
        pi.appendEntry(key, next === "plan" ? { mode: next, tools: toolsBeforePlan } : { mode: next });
        apply(next, ctx);
      }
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
    // Hiding tools is not enough: a tool can still be called from codemode or by a stale model.
    if (mode === "plan") return { block: true, reason: "Plan mode is read-only. Propose the change instead." };
    const denied = { block: true, reason: "Ask mode: this call was not approved." };
    if (!ctx.hasUI || ctx.signal?.aborted) return denied;
    if (allowed.has(event.toolName)) return;
    // Use escaped JSON, not terminal markup. Keep large Write/Edit payloads from displacing the selector.
    const args = JSON.stringify(event.input).replace(/[\u007f-\u009f‪-‮⁦-⁩]/gu,
      c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
    const preview = args.length <= 1200 ? args : args.slice(0, 1200) + "… [preview truncated]";
    const always = `Allow ${event.toolName} until the mode changes`;
    const choice = await ctx.ui.select(`Allow ${event.toolName} once?\n${preview}`, ["Deny", "Allow once", always],
      { signal: ctx.signal, blockedKind: "permission" });
    if (ctx.signal?.aborted || (choice !== "Allow once" && choice !== always)) return denied;
    if (choice === always) allowed.add(event.toolName);
    return undefined;
  });
}
