// Adapt highlight.js scopes *before* Pi flattens declarations into keywords and
// parameters into variables. Markdown and tool results both use this highlighter.
import { createRequire } from "node:module";
import { join } from "node:path";
import { getPackageDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

const declarations = new Set("const let var function class type interface enum namespace module def fn func struct trait impl".split(" "));
// Values are stock Pi formatter scopes, not colors. The theme JSON owns the RGBs.
const scopes = new Map(Object.entries({
  keyword: "keyword", operator: "operator", params: "params",
  built_in: "title", type: "title", title: "title", attr: "title", attribute: "title",
  literal: "number", number: "number", symbol: "number",
  string: "string", regexp: "string", comment: "comment", meta: "comment",
}));

function claudeScopes(html: string) {
  // highlight.js returns escaped source with span markup. Only rewrite generated
  // opening tags; an apparent <span> in a source string/comment is already &lt;span&gt;.
  const marked = html.replace(/<span class="hljs-([\w.-]+)(?: [^"]*)?">(?:([a-zA-Z]+)<\/span>)?/g,
    (_, scope: string, word?: string) => {
      const role = scope === "keyword" && word && declarations.has(word) ? "type"
        : scopes.get(scope.split(".")[0]) ?? "punctuation";
      return `<span class="hljs-${role}">` + (word ? `${word}</span>` : "");
    });
  // Untagged source uses Claude's off-white code foreground, not the white UI text.
  return `<span class="hljs-punctuation">${marked}</span>`;
}

type Result = { value: string };
type Plugin = { "after:highlight"?: (result: Result) => void };
const slot = Symbol.for("tknawara.dotfiles.claude-syntax.plugin");
type Highlighter = { addPlugin(plugin: Plugin): void; [slot]?: Plugin };

export default function (pi: ExtensionAPI) {
  let detach: (() => void) | undefined;
  pi.on("session_start", (_, ctx) => {
    if (ctx.mode !== "tui") return;
    // Resolve Pi's own instance. Installing a second copy next to the extension
    // would register a plugin on a highlighter that Pi never calls.
    let hljs: Highlighter;
    try {
      hljs = createRequire(join(getPackageDir(), "package.json"))("highlight.js/lib/core");
    } catch {
      ctx.ui.notify("Claude syntax scopes unavailable; using Pi’s theme palette only.", "warning");
      return;
    }
    // highlight.js 10 supports addPlugin but not removePlugin. Keep a single
    // reusable slot across /reload and release the session context on shutdown.
    if (!hljs[slot]) hljs.addPlugin(hljs[slot] = {});
    const plugin = hljs[slot];
    const apply = (result: Result) => {
      if (ctx.ui.theme.name === "claude-code") result.value = claudeScopes(result.value);
    };
    plugin["after:highlight"] = apply;
    detach = () => { if (plugin["after:highlight"] === apply) delete plugin["after:highlight"]; };
  });
  pi.on("session_shutdown", () => { detach?.(); detach = undefined; });
}
