import { SkillInvocationMessageComponent, UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { replaceControlCharacters, stripTerminalSequences, truncateToWidth, type Component } from "@earendil-works/pi-tui";

// Pi 1.8 has a public viewportTop, but no public row-to-message lookup. Isolate the
// two implementation details here: the mounted document tree and its last painted
// child layout. Never re-render the transcript at a guessed width to measure it.
type Layout = { width: number; children: Component[]; parts: readonly (readonly string[])[]; lines: readonly string[] };
function layout(component: unknown): Layout | undefined {
  const c = component as { children?: Component[]; childLines?: Layout } | undefined;
  const l = c?.childLines;
  if (l && Array.isArray(c?.children) && Array.isArray(l.lines) && Array.isArray(l.parts) && Array.isArray(l.children) &&
    l.children.length === c.children.length && l.parts.length === l.children.length && l.children.at(-1) === c.children.at(-1)) return l;
}
function documentAt(roots: Component[]) {
  if (!Array.isArray(roots)) return;
  const doc = layout(roots[0]);
  if (!doc || doc.parts.length !== 3) return;
  const chat = layout(doc.children[2]);
  if (chat && chat.lines === doc.parts[2] && chat.width === doc.width) return { doc, chat };
}
// The managed binary and an extension can resolve different copies of Pi's classes.
const user = (c: Component) => c instanceof UserMessageComponent || c.constructor?.name === "UserMessageComponent";
const skill = (c: Component) => c instanceof SkillInvocationMessageComponent || c.constructor?.name === "SkillInvocationMessageComponent";

export function createPromptViewport() {
  type Card = { start: number; end: number; rows?: readonly string[]; preview?: string };
  let indexed: Layout | undefined, cards: Card[] = [];
  let styled: Layout | undefined, styledActive = false;
  type Bg = (line: string) => string;
  const changed = new WeakMap<Component, { original: Bg; slim: Bg }>();
  return {
    // Leave blank padding unpainted, not deleted: prompt jumps, scroll offsets,
    // wrapping and copy must still see Pi's original rows and OSC 133 boundaries.
    slim(roots: Component[], active: boolean) {
      const chat = documentAt(roots)?.chat;
      if (!chat || (styled === chat && styledActive === active)) return false;
      styled = chat; styledActive = active;
      let dirty = false;
      for (const c of chat.children) {
        if (!user(c)) continue;
        const md = (c as { children?: (Component & { defaultTextStyle?: { bgColor?: Bg } })[] }).children?.[0];
        const style = md?.defaultTextStyle;
        if (!md || typeof md.invalidate !== "function" || typeof style?.bgColor !== "function") continue;
        const previous = changed.get(md);
        if (active && !previous) {
          const original = style.bgColor, slim: Bg = line => line.trim() ? original(line) : line;
          changed.set(md, { original, slim }); style.bgColor = slim;
        } else if (!active && previous && style.bgColor === previous.slim) {
          style.bgColor = previous.original; changed.delete(md);
        } else continue;
        md.invalidate(); dirty = true;
      }
      return dirty;
    },
    at(roots: Component[], top: number, terminalRows: number) {
      const document = documentAt(roots);
      if (!document || !Number.isInteger(top) || top < 0 || !Number.isFinite(terminalRows)) return;
      const { doc, chat } = document;
      // Don't consume the only available transcript row in a very small terminal.
      if (roots.slice(1).reduce((h, root) => h - (layout(root)?.lines.length ?? 0), terminalRows) < 2) return;
      const pos = top - doc.parts[0].length - doc.parts[1].length;
      if (pos < 0 || pos >= chat.lines.length) return;
      if (chat !== indexed) {
        indexed = chat; cards = [];
        let start = 0;
        for (const [i, c] of chat.children.entries()) {
          const rows = chat.parts[i], end = start + rows.length;
          if (rows.length && (user(c) || skill(c))) cards.push({ start, end, rows: user(c) ? rows : undefined });
          start = end;
        }
      }
      let lo = 0, hi = cards.length;
      while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (cards[mid].start <= pos) lo = mid + 1; else hi = mid; }
      const card = cards[lo - 1];
      if (!card?.rows || pos < card.end) return;
      if (card.preview === undefined) {
        let text = "";
        for (const row of card.rows) {
          const plain = replaceControlCharacters(stripTerminalSequences(row)).trim();
          if (plain) text += (text ? " " : "") + plain;
          if (text.length > 520) break;
        }
        card.preview = truncateToWidth(text.replace(/^❯\s*/u, "").replace(/\s+/gu, " ").trim(), 512, "…");
      }
      return card.preview || undefined;
    },
  };
}
