// Run through bash tests/check-pi.sh (Node 22.19+; no model calls).
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { DefaultResourceLoader, getMarkdownTheme, initTheme } from '@earendil-works/pi-coding-agent';
import { colorToHex, stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import tools from '../home/.pi/agent/extensions/claude-tools.ts';
import syntax from '../home/.pi/agent/extensions/claude-syntax.ts';
import tasks from '../home/.pi/agent/extensions/tasks.ts';
import userPrompt from '../home/.pi/agent/extensions/user-prompt.ts';

const agentDir = resolve('home/.pi/agent');
process.env.PI_CODING_AGENT_DIR = agentDir;
const loader = new DefaultResourceLoader({ cwd: process.cwd(), agentDir, noExtensions: true });
await loader.reload();
const { themes, diagnostics } = loader.getThemes();
assert.deepEqual(diagnostics, []);
const theme = themes.find(t => t.name === 'claude-code');
assert.ok(theme);
initTheme(theme.name);

test('/tasks dispatches only to a loaded fleet command, never a fallback model prompt', () => {
  let handler, commands = [], sent = [], warnings = [];
  tasks({ registerCommand: (name, def) => { assert.equal(name, 'tasks'); handler = def.handler; },
    getCommands: () => commands, sendUserMessage: (...args) => sent.push(args) });
  const ctx = { ui: { notify: text => warnings.push(text) } };
  handler('', ctx);
  assert.equal(sent.length, 0);
  assert.equal(warnings.length, 1);
  commands = [{ name: 'subagents-fleet', source: 'extension' }];
  handler('', ctx);
  assert.deepEqual(sent, [['/subagents-fleet', { expandPromptTemplates: true, deliverAs: 'followUp' }]]);
});

let resolveRenderer;
tools({ registerToolRenderer: fn => { resolveRenderer = fn; } });
const native = { renderShell: 'self', renderCall: (_, __, ctx) => ctx.outputPad, renderResult: () => 'native result' };
const edit = resolveRenderer('edit', () => native);
function preview(diff, expanded = false, width = 100) {
  const ctx = { args: { path: 'example.ts' }, outputPad: 1, keyHint: () => 'expand', state: {} };
  const view = edit.renderResult({ details: { diff } }, { expanded }, theme, ctx);
  const lines = view.render(width);
  assert.ok(lines.every(l => visibleWidth(l) <= width));
  return lines;
}

test('live prompt marker occupies padding, never input or continuation text', () => {
  let factory;
  const handlers = {};
  userPrompt({ on: (name, cb) => { handlers[name] = cb; }, registerCommand() {}, registerMarkdownTransformer() {} });
  const ui = { theme, getEditorComponent: () => undefined, setEditorComponent: fn => { factory = fn; }, setWidget() {} };
  handlers.session_start({}, { mode: 'tui', ui, sessionManager: { getBranch: () => [] } });
  const editor = factory({ terminal: { rows: 24 }, requestRender() {} }, { borderColor: s => s }, {});
  assert.equal(editor.getText(), '');
  assert.match(editor.render(30)[1], /^❯ /); // No ANSI color override on the live prompt.
  editor.setText('界abc\n/tasks');
  const rendered = editor.render(20).map(stripTerminalSequences);
  assert.match(rendered[1], /^❯ 界abc/);
  assert.match(rendered[2], /^  \/tasks/);
  assert.equal(editor.getText(), '界abc\n/tasks');
  assert.ok(editor.render(4).every(l => visibleWidth(l) <= 4));
  ui.theme = { name: 'light' };
  assert.doesNotMatch(stripTerminalSequences(editor.render(20)[1]), /❯/);
});

test('failed tool calls have a filled red dot', () => {
  const line = edit.renderCall({ path: 'x' }, theme, { outputPad: 1, state: {}, isError: true }).render(30)[0];
  assert.match(stripTerminalSequences(line), /● Edit\(x\)/);
  assert.ok(line.includes(theme.fg('error', '●')));
});

test('theme separates brand, UI accents and secondary output', () => {
  for (const [role, hex] of Object.entries({ text: '#ffffff', toolOutput: '#999999',
    accent: '#b1b9f9', mdCode: '#b1b9f9', customMessageLabel: '#d77757', userMessageBg: '#373737' })) {
    assert.equal(colorToHex(theme.colors[role]), hex);
  }
  for (const level of ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']) {
    assert.equal(theme.getThinkingBorderColor(level)('─'), theme.fg('border', '─'));
  }
  assert.equal(colorToHex(theme.colors.border), '#888888');
});

test('Claude syntax matches in Markdown, Write and Edit; reload and theme switches are reversible', () => {
  const handlers = {};
  const ui = { theme };
  const start = () => {
    syntax({ on: (event, cb) => { handlers[event] = cb; } });
    handlers.session_start({}, { mode: 'tui', ui });
  };
  const source = 'function greet(name: string) { const n = 42; return "hi"; } // hello';
  const highlight = (s = source, lang = 'ts') => getMarkdownTheme().highlightCode(s, lang)[0];
  const native = highlight();
  try {
    start();
    const md = highlight();
    assert.equal(stripTerminalSequences(md), source);
    const write = resolveRenderer('write', () => ({ renderCall() {}, renderResult() {} }));
    const writeLines = write.renderCall({ path: 'a.ts', content: source }, theme,
      { outputPad: 1, state: {}, keyHint: () => 'expand' }).render(110);
    const editLines = preview(`+1 ${source}`, false, 110);
    for (const rendered of [md, writeLines.join('\n'), editLines.join('\n')]) {
      for (const [token, rgb] of [['function', '102;217;239'], ['const', '102;217;239'],
        ['return', '249;38;114'], ['name:', '253;151;31'], ['greet', '166;226;46'],
        ['string', '166;226;46'], ['42', '190;132;255'], ['"hi"', '230;219;116'],
        ['// hello', '117;113;94'], [' n = ', '248;248;242']]) {
        assert.ok(rendered.includes(`\x1b[38;2;${rgb}m${token}`), `expected ${token} in ${rgb}`);
      }
    }
    assert.ok(highlight('{"key": true}', 'json').includes('\x1b[38;2;166;226;46m"key"'));
    const escaped = 'const html = \'<span class="hljs-keyword">const</span>&\';';
    assert.equal(stripTerminalSequences(highlight(escaped)), escaped);
    assert.ok(highlight(escaped).includes(`\x1b[38;2;230;219;116m${escaped.slice(13, -1)}`));
    assert.equal(stripTerminalSequences(highlight(source, 'not-a-language')), source);
    ui.theme = { name: 'dark' };
    assert.equal(highlight(), native);
    ui.theme = theme;
    handlers.session_shutdown();
    start();
    assert.equal(highlight(), md);
  } finally {
    handlers.session_shutdown();
  }
  assert.equal(highlight(), native);
});

test('edits preserve syntax and text, and highlight words independently of the line', () => {
  const before = 'const 界 = first + common + last;', after = 'const 界 = start + common + end;';
  const diff = `-1 ${before}\n+1 ${after}`;
  const lines = preview(diff);
  assert.ok(lines.map(stripTerminalSequences).some(l => l.includes(before)));
  assert.ok(lines.map(stripTerminalSequences).some(l => l.includes(after)));
  const added = lines.find(l => stripTerminalSequences(l).includes(after));
  assert.match(added, /\x1b\[38;/); // syntax foreground
  assert.match(added, /\x1b\[48;2;34;92;43m/); // added line
  assert.match(added, /\x1b\[48;2;56;166;96m/); // added word
  assert.doesNotMatch(preview('+1 unpaired').join(''), /\x1b\[48;2;56;166;96m/);
  preview(diff, false, 13);
});

test('large edits collapse without losing totals; expansion restores all lines', () => {
  const diff = Array.from({ length: 20 }, (_, i) => `+${i + 1} line${i + 1}`).join('\n');
  const collapsed = stripTerminalSequences(preview(diff).join('\n'));
  assert.match(collapsed, /\+20/);
  assert.match(collapsed, /4 more lines/);
  assert.doesNotMatch(collapsed, /line20/);
  assert.match(stripTerminalSequences(preview(diff, true).join('\n')), /line20/);
});

test('other themes keep their native shell, padding and renderers', () => {
  assert.equal(edit.renderShell, native.renderShell);
  const ctx = { outputPad: 1, state: {} };
  assert.equal(edit.renderCall({}, { name: 'light' }, ctx), 1);
  assert.equal(edit.renderResult({}, {}, { name: 'light' }, ctx), 'native result');
});
