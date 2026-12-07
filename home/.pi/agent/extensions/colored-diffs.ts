// Presentation only: color the edit tool's actual, line-numbered diff.
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import type { EditToolDetails, ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { getLanguageFromPath, highlightCode } from "@earendil-works/pi-coding-agent";
import { Container, Spacer, Text, parseColor, replaceControlCharacters } from "@earendil-works/pi-tui";

function fileLabel(path: string, cwd: string, theme: Theme): string {
  if (!path) return "file";
  const home = homedir();
  const absolute = resolve(cwd, path.startsWith("~/") ? resolve(home, path.slice(2)) : path);
  const local = relative(cwd, absolute);
  const display = local && !isAbsolute(local) && local !== ".." && !local.startsWith(`..${sep}`)
    ? local
    : absolute.startsWith(home + sep) ? `~${absolute.slice(home.length)}` : absolute;
  const name = replaceControlCharacters(basename(display));
  const parent = dirname(display);
  return (parent === "." ? "" : theme.fg("dim", replaceControlCharacters(parent) + (parent.endsWith(sep) ? "" : sep))) + theme.bold(name);
}

function diffView(diff: string, path: string, theme: Theme, padding: number): Container {
  const view = new Container();
  const lang = getLanguageFromPath(path);
  const addedBg = parseColor(theme.appearance === "light" ? "#daf2da" : "#203829");
  const removedBg = parseColor(theme.appearance === "light" ? "#f7dada" : "#3c2428");
  view.addChild(new Spacer(1));

  for (const raw of diff.split("\n")) {
    // Pi's edit details contain rows like "+ 12 code", "- 12 code", and "  12 code".
    const match = /^([+ -])( *\d+) (.*)$/.exec(raw);
    if (!match) {
      view.addChild(new Text(theme.fg("dim", replaceControlCharacters(raw)), padding, 0));
      continue;
    }
    const [, sign, number, code] = match;
    const source = replaceControlCharacters(code.replace(/\t/g, "   "));
    const syntax = highlightCode(source, lang)[0] ?? source;
    const gutter = theme.fg(sign === "+" ? "toolDiffAdded" : sign === "-" ? "toolDiffRemoved" : "dim", `${sign}${number} `);
    const bg = sign === "+" ? addedBg : sign === "-" ? removedBg : undefined;
    // Text wraps long lines and fills the full available width with the row background.
    view.addChild(new Text(gutter + syntax, padding, 0, bg ? (text) => theme.style(text, { bg }) : undefined));
  }
  return view;
}

export default function (pi: ExtensionAPI) {
  pi.registerToolRenderer((name, next) => {
    if (name !== "edit") return next();
    return {
      renderShell: "self",
      renderCall(args, theme, context) {
        // The settled result owns the heading, so it can show actual diff counts.
        if (!context.isPartial) return new Container();
        const path = String(args?.path ?? args?.file_path ?? "");
        return new Text(`${theme.bold("Updating")} ${fileLabel(path, context.cwd, theme)}`, context.outputPad, 0);
      },
      renderResult(result, _options, theme, context) {
        const details = result.details as EditToolDetails | undefined;
        const path = String(context.args?.path ?? context.args?.file_path ?? "");
        const label = fileLabel(path, context.cwd, theme);
        const view = new Container();
        if (!context.isError && typeof details?.diff === "string" && details.diff) {
          let added = 0, removed = 0;
          for (const line of details.diff.split("\n")) {
            if (/^\+ *\d+ /.test(line)) added++;
            if (/^- *\d+ /.test(line)) removed++;
          }
          const counts = (added ? ` ${theme.fg("toolDiffAdded", `+${added}`)}` : "") +
            (removed ? ` ${theme.fg("toolDiffRemoved", `-${removed}`)}` : "");
          view.addChild(new Text(`${theme.bold("Updated")} ${label}${counts}`, context.outputPad, 0));
          view.addChild(diffView(details.diff, path, theme, context.outputPad));
          return view;
        }
        // Do not hide failed edits or success messages without a diff.
        const output = result.content.filter((part) => part.type === "text").map((part) => part.text).join("\n");
        view.addChild(new Text(`${context.isError ? theme.fg("error", "Could not update") : theme.bold("Updated")} ${label}`, context.outputPad, 0));
        if (output) view.addChild(new Text(theme.fg(context.isError ? "error" : "toolOutput", output), context.outputPad, 0));
        return view;
      },
    };
  });
}
