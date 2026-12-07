// Claude Code muscle memory: use the package's live inspector, not a second run tracker.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  pi.registerCommand("tasks", {
    description: "Inspect subagents (alias for /subagents-fleet)",
    handler: async (_args, ctx) => {
      // Never submit a missing slash command as a prompt to the model.
      if (!pi.getCommands().some(c => c.name === "subagents-fleet" && c.source === "extension")) {
        ctx.ui.notify("The pi-subagents fleet inspector is not loaded.", "warning");
        return;
      }
      pi.sendUserMessage("/subagents-fleet", { expandPromptTemplates: true, deliverAs: "followUp" });
    },
  });
}
