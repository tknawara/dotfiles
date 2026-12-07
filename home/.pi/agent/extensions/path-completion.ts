// Improve @directory/ completion without replacing Pi's command or project-wide search.
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fuzzyFilter } from "@earendil-works/pi-tui";

const exec = promisify(execFile);
const limit = 2000;
type Entry = { name: string; dir: boolean; mtime: number };

async function children(dir: string, signal: AbortSignal): Promise<Entry[] | undefined> {
  // One level only. Keep fd's normal ignore rules; use NULs for names with spaces/newlines.
  const { stdout } = await exec("fd", ["-0", "--color", "never", "--max-depth", "1", "--max-results", String(limit + 1),
    "--type", "f", "--type", "d", "--follow", "--hidden", "--exclude", ".git"],
    { cwd: dir, signal, timeout: 1500, maxBuffer: 1024 * 1024 });
  const names = stdout.split("\0").filter(Boolean);
  if (names.length > limit) return undefined; // Don't rank an arbitrary subset of a huge directory.
  const entries = names.filter(s => !/["\p{Cc}]/u.test(s)).map(s => ({
    name: s.replace(/^\.\//, "").replace(/\/$/, ""), dir: s.endsWith("/"), mtime: 0,
  }));
  const recent = basename(dir).toLowerCase() === "downloads";
  if (recent) {
    // WSL metadata calls can be slow. Never stat a tree or enqueue thousands at once.
    for (let i = 0; i < entries.length; i += 16) {
      signal.throwIfAborted();
      await Promise.all(entries.slice(i, i + 16).map(async e => {
        if (!e.dir) e.mtime = (await stat(join(dir, e.name)).catch(() => undefined))?.mtimeMs ?? 0;
      }));
    }
  }
  return entries.sort((a, b) => (recent ? Number(a.dir) - Number(b.dir) || b.mtime - a.mtime : Number(b.dir) - Number(a.dir)) || a.name.localeCompare(b.name));
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", (_, ctx) => {
    if (ctx.mode !== "tui") return;
    let cache: { dir: string; entries: Entry[]; until: number } | undefined;
    ctx.ui.addAutocompleteProvider(current => ({
      triggerCharacters: current.triggerCharacters,
      applyCompletion: current.applyCompletion.bind(current),
      shouldTriggerFileCompletion: current.shouldTriggerFileCompletion?.bind(current),
      async getSuggestions(lines, row, col, options) {
        const native = () => current.getSuggestions(lines, row, col, options);
        const before = (lines[row] ?? "").slice(0, col);
        const match = /(?:^|\s)(@(?:"([^"\n]*)|([^"\s]*)))$/u.exec(before);
        if (!match || before.trimStart().startsWith("/")) return native();
        const raw = match[2] ?? match[3];
        const slash = raw.lastIndexOf("/");
        if (slash < 0) return native();
        const base = raw.slice(0, slash + 1), query = raw.slice(slash + 1);
        const dir = base.startsWith("~/") ? resolve(homedir(), base.slice(2)) : resolve(ctx.cwd, base);
        try {
          const { signal } = options;
          if (signal.aborted) return null;
          const entries = cache?.dir === dir && cache.until > Date.now() ? cache.entries : await children(dir, signal);
          if (signal.aborted) return null;
          if (!entries) return native();
          if (cache?.entries !== entries) cache = { dir, entries, until: Date.now() + 2000 };
          const items = fuzzyFilter(entries, query, e => e.name).slice(0, 20).map(e => {
            const label = e.name + (e.dir ? "/" : "");
            const path = base + label;
            return { label, value: match[2] !== undefined || /\s/u.test(path) ? `@"${path}"` : `@${path}` };
          });
          return items.length ? { prefix: match[1], items } : native();
        } catch {
          return options.signal.aborted ? null : native();
        }
      },
    }));
  });
}
