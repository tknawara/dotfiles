# Which prompt belongs at the top of scrollback?

The [original scout report](../research/sticky-prompt.md) describes the bug and candidate fixes. These are the implementation notes for the managed **Pi 1.8.0** profile.

The old widget saved the latest branch user message and checked only `isFollowingOutput`. That distinguishes live output from scrollback, but not turn A from turn B. A new message could relabel old history without the reader moving at all.

## Selection rule

Use the top **document row before overlay composition**. Index the real user cards by their rendered `[start, end)` rows. Take the last one that starts at or above the top; show its preview only if the whole original card has passed above the viewport. For example, if A occupies rows `[3,6)` and B `[23,26)`, row 4 has no pin, row 12 pins A even if B is visible below, rows 23–25 have no pin, and row 26 pins B. Moving in either direction uses the same rule. Appending C does not displace A. No pin before the first card, at live end, in regular mode, or when the layout cannot be identified. A skill-only block is a boundary, not an excuse to show the previous user. No lookup by message text or by ordinal in session history.

The strip is one shaded row so it cannot obscure a later card further down. It is non-capturing and suppressed during transcript selection. The actual user card still has Pi’s original vertical space; only the text rows (not the blank padding) need a background.

## Evidence and compatibility

* `pi-tui/dist/tui-alt-screen.js`: `viewportTop` is the primary scroll view’s `scrollTop`. `getScreenLines()` includes overlays and the input dock; it is not a transcript. `isFollowingOutput` alone is not an anchor.
* `pi-coding-agent/dist/modes/interactive/{chat-viewport,interactive-mode}.js`: the first mounted child is the transcript document with header, resource list and chat, separate from the fixed input dock. `UserMessageComponent` and `SkillInvocationMessageComponent` are exported. Assistant and user components **both** emit OSC 133 markers; counting markers or looking for a literal `❯` in output misidentifies turns.
* `pi-tui/dist/tui.js`: `Container.render()` retains a `childLines` snapshot of child identities, per-child rendered rows, width and joined rows. `lib/prompt-viewport.ts` reads these existing snapshots at the actual wrapping width; it neither calls private renderer methods nor re-renders every message while scrolling. The row index is reused until chat layout changes. Resizing, expanding tools and replacing the branch produce new layouts.
* There is no stable semantic viewport-to-entry API in 1.8. The document composition, cached layout shape and Markdown instance style are **version-specific**. Keep those accesses in the adapter. On a Pi upgrade test header offsets, duplicate prompts, wrapping, tool expansion, resume and scroll-only frames; unsupported shapes must leave the pin hidden, not fall back to the newest message.
* [Claude Code changelog, 2.1.326](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md#21326) mentions fixing a fullscreen pinned prompt showing an older question during streaming and leaking into copied selections. It does not specify the handoff row. The rules above are this profile’s UX contract, not a claim of pixel-for-pixel Claude behavior.
