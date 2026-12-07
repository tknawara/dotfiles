// Run through bash tests/check-pi.sh (Node 22.19+; no model calls).
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { DefaultResourceLoader, getMarkdownTheme, initTheme, UserMessageComponent } from '@earendil-works/pi-coding-agent';
import { CombinedAutocompleteProvider, Container, Spacer, Text, colorToHex, stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import tools from '../home/.pi/agent/extensions/claude-tools.ts';
import syntax from '../home/.pi/agent/extensions/claude-syntax.ts';
import tasks from '../home/.pi/agent/extensions/tasks.ts';
import footer from '../home/.pi/agent/extensions/retro-footer.ts';
import workingRow from '../home/.pi/agent/extensions/working-row.ts';
import workflow from '../home/.pi/agent/extensions/workflow-mode.ts';
import paths from '../home/.pi/agent/extensions/path-completion.ts';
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

test('@directory/ suggests recent downloads, fuzzy-matches names, and keeps native insertion and fallbacks', async () => {
  const root = await mkdtemp(resolve('completion-'));
  try {
    const dir = resolve(root, 'Downloads');
    await mkdir(dir);
    await mkdir(resolve(dir, 'My folder'));
    const shot = 'Screenshot 2026-12-07 194716.png';
    await writeFile(resolve(dir, shot), '');
    await writeFile(resolve(dir, 'a.txt'), '');
    await utimes(resolve(dir, 'a.txt'), 1, 1);
    const native = new CombinedAutocompleteProvider([], root, null);
    let provider, delegated = 0;
    native.getSuggestions = async () => { delegated++; return null; };
    paths({ on: (_, start) => start({}, { mode: 'tui', cwd: root, ui: {
      addAutocompleteProvider: build => { provider = build(native); } } }) });
    const suggest = (s, signal = new AbortController().signal) => provider.getSuggestions([s], 0, s.length, { signal });
    assert.equal((await suggest(`@${dir}/`)).items[0].label, shot);
    const input = 'look @Downloads/scr1947';
    const { items, prefix } = await suggest(input);
    assert.deepEqual(items, [{ label: shot, value: `@"Downloads/${shot}"` }]);
    assert.equal(provider.applyCompletion([input], 0, input.length, items[0], prefix).lines[0], `look @"Downloads/${shot}" `);
    const folder = '@"Downloads/My f';
    const f = await suggest(folder);
    const completed = provider.applyCompletion([folder], 0, folder.length, f.items[0], f.prefix);
    assert.equal(completed.lines[0], '@"Downloads/My folder/"');
    assert.equal(completed.cursorCol, completed.lines[0].length - 1);
    for (const q of ['/tasks', '@foo', 'a@Downloads/foo', '@missing/no-match']) assert.equal(await suggest(q), null);
    assert.equal(await suggest('@Downloads/', AbortSignal.abort()), null);
    assert.equal(delegated, 4);
  } finally { await rm(root, { recursive: true, force: true }); }
});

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

test('workflow modes guard tool calls, including nested and overridden tools, and follow the branch', async () => {
  const handlers = {}, entries = [], statuses = new Map();
  let command, choice, prompt, idle = true;
  workflow({ on: (n, cb) => { handlers[n] = cb; }, registerCommand: (_, def) => { command = def.handler; },
    appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }),
    getAllTools: () => [{ name: 'read', sourceInfo: { source: 'builtin' } }, { name: 'find', sourceInfo: { source: 'local' } }] });
  const ctx = { hasUI: true, isIdle: () => idle, sessionManager: { getBranch: () => entries }, ui: {
    setStatus: (k, v) => statuses.set(k, v), notify() {}, select: async (...args) => { prompt = args; return choice; } } };
  const call = toolName => handlers.tool_call({ toolName, input: { command: 'echo hello' }, parentToolCallId: 'parent' }, ctx);
  handlers.session_start({}, ctx);
  assert.equal(await call('write'), undefined);
  await command('plan', ctx);
  const k = 'dotfiles-workflow-mode';
  assert.equal(statuses.get(k), 'plan');
  assert.equal(await call('read'), undefined);
  for (const name of ['find', 'edit', 'bash', 'codemode', 'subagent', 'unknown']) assert.equal((await call(name)).block, true);
  idle = false; await command('normal', ctx); idle = true;
  assert.equal((await call('write')).block, true);
  await command('ask', ctx);
  assert.equal((await call('bash')).block, true); // Cancel/dismiss
  assert.match(prompt[0], /Allow bash once\?.*echo hello/s);
  assert.deepEqual(prompt[1], ['Deny', 'Allow once']);
  choice = 'Allow once'; assert.equal(await call('bash'), undefined);
  choice = 'Deny'; assert.equal((await call('bash')).block, true); // No approval cache
  ctx.hasUI = false; choice = 'Allow once'; assert.equal((await call('bash')).block, true); ctx.hasUI = true;
  entries.pop(); handlers.session_tree({}, ctx); assert.equal(statuses.get(k), 'plan');
  await command('normal', ctx); handlers.session_start({}, ctx);
  assert.equal(statuses.get(k), undefined); assert.equal(await call('write'), undefined);
});

test('footer counts live shell calls and right-aligns remaining plan quota without losing reset windows', () => {
  const handlers = {}, statuses = new Map();
  let view, footerSlot, idle = true, draft = '';
  footer({ on: (name, cb) => { handlers[name] = cb; }, registerCommand() {},
    getCommands: () => ['tasks', 'subagents-fleet'].map(name => ({ source: 'extension', name })),
    exec: async () => ({ code: 0, stdout: 'retro' }) });
  const ctx = { mode: 'tui', cwd: '/repo', isIdle: () => idle, getContextUsage: () => undefined,
    ui: { getEditorText: () => draft, setWidget: (key, make, opts) => {
      assert.equal(key, 'retro-status-dock'); assert.equal(opts.placement, 'belowEditor'); view = make();
    }, setFooter: fn => { footerSlot = fn({ requestRender() {} }, theme, {
      onBranchChange: () => () => {}, getExtensionStatuses: () => statuses }); } } };
  const render = width => view.render(width).map(stripTerminalSequences);
  handlers.session_start({}, ctx);
  try {
    statuses.set('usage', 'chatgpt plan 66% ↻ 2h 0% weekly');
    statuses.set('another', 'other status');
    assert.deepEqual(footerSlot.render(100), []); // No duplicate below FleetView.
    const rows = render(100);
    assert.match(rows[1], /^ready · \/tasks for agents +chatgpt plan ▰{5}▱{3} 66% ↻ 2h ▱{8} 0% weekly$/);
    assert.equal(visibleWidth(rows[1]), 100);
    assert.equal(rows[2], 'other status');
    idle = false;
    for (const id of ['a', 'a', 'b']) handlers.tool_execution_start({ toolName: 'bash', toolCallId: id });
    handlers.tool_execution_start({ toolName: 'read', toolCallId: 'c' });
    assert.match(render(100)[1], /^⏵⏵ working · 2 shells/);
    handlers.tool_execution_end({ toolCallId: 'a' });
    assert.match(render(100)[1], /^⏵⏵ working · 1 shell ·/);
    const narrow = render(24);
    assert.ok(narrow.every(s => visibleWidth(s) <= 24));
    assert.match(narrow.join(' '), /66%/);
    assert.match(narrow.join(' '), /weekly/);
    assert.doesNotMatch(narrow.join(' '), /[▰▱]/);
    idle = true;
    handlers.agent_settled();
    statuses.set('usage', 'usage err: unavailable');
    assert.match(render(70)[1], /^ready · \/tasks for agents +usage err: unavailable$/);
    statuses.clear();
    for (const [input, mode] of [['  !pwd', 'shell'], ['!!pwd', 'shell (no context)'], ['hello!', ''], ['', '']]) {
      draft = input;
      assert.deepEqual(render(70).slice(1), [[mode, 'ready', '/tasks for agents'].filter(Boolean).join(' · ')]);
    }
    statuses.set('dotfiles-workflow-mode', 'plan'); draft = '!pwd';
    assert.deepEqual(render(70).slice(1), ['plan · shell · ready · /tasks for agents']);
    assert.deepEqual(render(0), []);
  } finally { handlers.session_shutdown(); }
});

test('working row nests a muted tip, leaves a row below it and compacts actual usage', t => {
  let now = 0, widget;
  t.mock.method(performance, 'now', () => now);
  const handlers = {};
  workingRow({ on: (name, fn) => { handlers[name] = fn; } });
  const ctx = { mode: 'tui', ui: { theme, setWorkingVisible() {}, setWidget(_, make) {
    widget?.dispose();
    widget = make?.({ requestRender() {} }, theme);
  } } };
  handlers.agent_start({}, ctx);
  try {
    assert.match(stripTerminalSequences(widget.render(100)[0]), /… \(0s\)$/);
    handlers.message_update({ assistantMessageEvent: { type: 'thinking_start' } });
    now = 4000;
    handlers.message_update({ assistantMessageEvent: { type: 'thinking_end' } });
    handlers.message_end({ message: { role: 'assistant', usage: { output: 8900 } } });
    now = 107000;
    const [status, tip, spacer] = widget.render(100);
    assert.match(stripTerminalSequences(status), /^[✶✽] \S+… \(1m 47s · ↓ 8\.9k tokens · thought for 4s\)$/);
    const plainTip = stripTerminalSequences(tip);
    assert.match(plainTip, /^  ⎿  Tip: \//);
    assert.equal(tip, theme.fg('muted', plainTip));
    assert.equal(spacer, '');
    assert.ok(widget.render(12).every(line => visibleWidth(line) <= 12));
  } finally { handlers.agent_settled({}, ctx); }
  assert.equal(widget, undefined);
});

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

test('only the native, keyboard-navigable FleetView is enabled, below the editor', async () => {
  const config = JSON.parse(await readFile(resolve(agentDir, 'extensions/subagent/config.json'), 'utf8'));
  assert.equal(config.fleetView, true);
  assert.equal(config.fleetViewPlacement, 'belowEditor');
  assert.equal(config.asyncWidget, false);
});

test('sticky strip tracks painted turn bounds while scrolling, not the last user message', t => {
  const handlers = {}, doc = new Container(), chat = new Container();
  doc.addChild(new Spacer(2)); doc.addChild(new Spacer(1)); doc.addChild(chat);
  const a = new UserMessageComponent('❯ First question'), b = new UserMessageComponent('❯ A longer second question that wraps');
  const answer = new Text('❯ not a user prompt\n'.repeat(8), 0, 0);
  chat.addChild(a); chat.addChild(answer); chat.addChild(b); chat.addChild(new Spacer(12));
  let widget, overlay, tick, toggle, selection = false;
  t.mock.method(globalThis, 'setInterval', fn => { tick = fn; return { unref() {} }; });
  userPrompt({ on: (k, fn) => { handlers[k] = fn; }, registerCommand: (_, cmd) => { toggle = cmd.handler; }, registerMarkdownTransformer() {} });
  const tui = { mode: 'fullscreen', children: [doc], terminal: { rows: 10 }, isFollowingOutput: false, viewportTop: 0,
    hasActiveSelection: () => selection, hasOverlay: () => Boolean(overlay),
    showOverlay: (component, opts) => { assert.equal(opts.maxHeight, 1); assert.ok(opts.nonCapturing); overlay = component;
      return { hide() { overlay = undefined; } }; }, requestRender() {} };
  const ctx = { mode: 'tui', ui: { theme, getEditorComponent: () => true, notify() {},
    setWidget: (_, factory) => { widget = factory(tui); } } };
  handlers.session_start({}, ctx);
  const at = top => { tui.viewportTop = top; tick(); return overlay && stripTerminalSequences(overlay.render(50)[0]).trim(); };
  try {
    const w = 22, bg = /\x1b\[48;/;
    assert.match(a.render(w)[0], bg);
    doc.render(w); tick(); doc.render(w);
    assert.doesNotMatch(a.render(w)[0], bg); // Same physical padding, now unshaded.
    assert.match(a.render(w)[1], bg); assert.doesNotMatch(a.render(w).at(-1), bg);
    const aEnd = 3 + a.render(w).length, bStart = aEnd + answer.render(w).length, bEnd = bStart + b.render(w).length;
    assert.equal(at(0), undefined); assert.equal(at(aEnd - 1), undefined);
    assert.equal(at(aEnd), '❯ First question'); assert.equal(at(bStart - 1), '❯ First question');
    assert.equal(at(bStart), undefined); assert.equal(at(bEnd - 1), undefined);
    assert.equal(at(bEnd), '❯ A longer second question that wraps');
    assert.equal(at(aEnd), '❯ First question');
    chat.addChild(new UserMessageComponent('❯ Future turn')); doc.render(w);
    assert.equal(at(aEnd), '❯ First question'); // Same viewport during an append.
    answer.setText('expanded tool output\n'.repeat(25)); doc.render(w);
    assert.equal(at(bEnd), '❯ First question'); // Layout changed before B.
    assert.ok(overlay.render(3).every(l => visibleWidth(l) <= 3));
    selection = true; assert.equal(at(aEnd), undefined); selection = false;
    tui.isFollowingOutput = true; assert.equal(at(aEnd), undefined); tui.isFollowingOutput = false;
    tui.mode = 'regular'; assert.equal(at(aEnd), undefined); tui.mode = 'fullscreen';
    tui.terminal.rows = 1; assert.equal(at(aEnd), undefined); tui.terminal.rows = 10;
    tui.hasOverlay = () => true; assert.equal(at(aEnd), undefined); tui.hasOverlay = () => Boolean(overlay);
    doc.render(12); assert.equal(at(3 + a.render(12).length), '❯ First question');
    toggle('', ctx); assert.equal(at(aEnd + 2), undefined);
    toggle('', ctx); chat.clear(); doc.render(w); assert.equal(at(aEnd), undefined);
    chat.addChild(a); doc.render(w); tick();
  } finally { widget.dispose(); }
  assert.match(a.render(22)[0], /\x1b\[48;/); // Restored on unload.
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
  assert.match(added, /\x1b\[48;2;2;40;0m/); // Claude dark added line
  assert.match(added, /\x1b\[48;2;4;71;0m/); // added word
  assert.match(added, /\x1b\[38;2;80;200;80m/); // added gutter
  assert.doesNotMatch(preview('+1 unpaired').join(''), /\x1b\[48;2;4;71;0m/);
  const removed = lines.find(l => stripTerminalSequences(l).includes(before));
  assert.match(removed, /\x1b\[48;2;61;1;0m/);
  assert.match(removed, /\x1b\[48;2;92;2;0m/);
  assert.match(removed, /\x1b\[38;2;220;90;90m/);
  preview(diff, false, 13);
});

test('Write and Edit share the addition palette and gutter layout without reporting overwrites as diffs', () => {
  const write = resolveRenderer('write', () => native);
  const content = Array.from({ length: 18 }, (_, i) => `item${i + 1};`).join('\n') + '\n';
  const render = opts => write.renderCall({ path: 'example.ts', content }, theme,
    { outputPad: 1, state: {}, keyHint: () => 'expand', ...opts }).render(60);
  const written = render({});
  const row = written.find(l => stripTerminalSequences(l).includes('item1;'));
  const inserted = preview('+ 1 item1;', false, 60).find(l => stripTerminalSequences(l).includes('item1;'));
  assert.equal(stripTerminalSequences(row), stripTerminalSequences(inserted).replace('+', ' '));
  for (const line of [row, inserted]) {
    assert.match(line, /\x1b\[48;2;2;40;0m/); // Same full-line green
    assert.match(line, /\x1b\[38;2;80;200;80m/); // Same green gutter
  }
  const collapsed = written.map(stripTerminalSequences).join('\n');
  assert.match(collapsed, /18 lines written/);
  assert.match(collapsed, /2 more lines/);
  assert.doesNotMatch(collapsed, /item17|\+18/);
  assert.match(render({ expanded: true }).map(stripTerminalSequences).join(''), /item18;/);
  for (const opts of [{ isPartial: true }, { isError: true }]) {
    const unfinished = render(opts).join('');
    assert.match(stripTerminalSequences(unfinished), /18 lines in preview/);
    assert.doesNotMatch(unfinished, /\x1b\[48;2;2;40;0m/);
  }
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
