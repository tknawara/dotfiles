// Run through bash tests/check-pi.sh (Node 22.19+; no model calls).
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createBashToolDefinition, createEventBus, createReadToolDefinition, DefaultResourceLoader, getMarkdownTheme, initTheme, ToolExecutionComponent, UserMessageComponent } from '@earendil-works/pi-coding-agent';
import { CombinedAutocompleteProvider, Editor, Text, colorToHex, stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import tools, { testedPi, testedSubagents } from '../home/.pi/agent/extensions/claude-tools.ts';
import tasks from '../home/.pi/agent/extensions/tasks.ts';
import footer from '../home/.pi/agent/extensions/retro-footer.ts';
import workingRow from '../home/.pi/agent/extensions/working-row.ts';
import workflow from '../home/.pi/agent/extensions/workflow-mode.ts';
import paths from '../home/.pi/agent/extensions/path-completion.ts';
import promptMarker from '../home/.pi/agent/extensions/prompt-marker.ts';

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
const toolHandlers = {};
tools({ registerToolRenderer: fn => { resolveRenderer = fn; }, on: (event, fn) => { toolHandlers[event] = fn; } });
// Most renderer tests resolve without a session, i.e. with the tool's own shell.
const withSession = (themeName, fn) => {
  toolHandlers.session_start({}, { mode: 'tui', ui: { theme: { name: themeName } } });
  try { return fn(); } finally { toolHandlers.session_shutdown(); }
};
const native = { renderShell: 'self', renderCall: (_, __, ctx) => ctx.outputPad, renderResult: () => 'native result' };
const edit = resolveRenderer('edit', () => native);
function preview(diff, expanded = false, width = 100) {
  const ctx = { args: { path: 'example.ts' }, outputPad: 1, keyHint: () => 'expand', state: {} };
  const view = edit.renderResult({ details: { diff } }, { expanded }, theme, ctx);
  const lines = view.render(width);
  assert.ok(lines.every(l => visibleWidth(l) <= width));
  return lines;
}

// Expected rows from a live Claude terminal, not snapshots of our renderer.
const ccReference = version => readFile(new URL(`./fixtures/claude-code/claude-code-${version}.md`, import.meta.url), 'utf8');
const painted = (view, width = 100) => view.render(width).map(line => stripTerminalSequences(line).trimEnd());
const toolCtx = args => ({ args, cwd: process.cwd(), state: {}, outputPad: 1, keyHint: () => 'ctrl+o to expand' });
const textResult = text => ({ content: [{ type: 'text', text }] });

test('completed Bash matches the live 2.1.312 sample; expanded output and diagnostics stay native', async () => {
  const ref = await ccReference('2.1.312');
  const expected = ref.match(/```text\n(⏺ Bash\(for i[^`]+?)\n```/)[1].split('\n');
  const base = createBashToolDefinition(process.cwd()), bash = resolveRenderer('bash', () => base);
  const args = { command: 'for i in $(seq 1 12); do echo ...; done' }, ctx = toolCtx(args);
  const result = textResult(Array.from({ length: 12 }, (_, i) => `preview line ${String(i + 1).padStart(2, '0')}`).join('\n') + '\n');
  const render = (r, opts = {}, context = ctx) => bash.renderResult(r, { expanded: false, isPartial: false, ...opts }, theme, context);
  const view = render(result);
  assert.deepEqual([...painted(bash.renderCall(args, theme, ctx)), ...painted(view)], expected.map(s => s.replace(/^⏺/, '●')));
  assert.deepEqual(painted(render(textResult('(no output)'))), ['  ⎿  (No output)']);
  const wide = render(textResult('界'.repeat(60)));
  assert.match(painted(wide, 25).at(-1), /… \+3 lines/); // 20 cols after the prefix, 6 wrapped rows
  assert.ok(painted(wide, 80).length < 4);
  for (const width of [0, 1, 6, 7]) assert.ok(wide.render(width).every(s => visibleWidth(s) <= width));
  assert.match(painted(render(result, { expanded: true })).join('\n'), /preview line 12/);
  for (const [r, opts, isError] of [
    [textResult('fixture failure\nCommand exited with code 2'), {}, true],
    [result, { isPartial: true }, false],
    [{ ...result, details: { fullOutputPath: '/tmp/saved-output' } }, {}, false],
    [{ ...result, details: { fullOutputError: 'no space' } }, {}, false],
    [{ ...result, details: { truncation: { truncated: true, truncatedBy: 'lines', totalLines: 20, outputLines: 12 } } }, {}, false],
    [{ content: [{ type: 'image', mimeType: 'image/png', data: '' }] }, {}, false],
  ]) {
    const context = { ...toolCtx(args), isError };
    assert.deepEqual(painted(render(r, opts, context)), painted(base.renderResult(r, opts, theme, { ...context, state: {} })));
  }
});

test('expanded Read titles match all three live 2.1.312 ranges but keep Pi file-content expansion', async () => {
  const expected = (await ccReference('2.1.312')).split('\n').filter(s => s.startsWith('⏺ Read('));
  const base = createReadToolDefinition(process.cwd()), read = resolveRenderer('read', () => base);
  const titles = [{ limit: 3 }, { offset: 6 }, { offset: 5, limit: 4 }].map(range => {
    const args = { path: '/tmp/cc-parity-sample.txt', ...range }, ctx = { ...toolCtx(args), expanded: true };
    assert.match(painted(read.renderResult(textResult('full contents'), { expanded: true }, theme, ctx)).join('\n'), /full contents/);
    return painted(read.renderCall(args, theme, ctx))[0];
  });
  assert.deepEqual(titles, expected.map(s => s.replace(/^⏺/, '●')));
});

test('workflow modes guard tool calls, including nested and overridden tools, and follow the branch', async () => {
  const handlers = {}, entries = [], statuses = new Map();
  let command, choice, prompt, idle = true, active = ['read', 'bash', 'edit', 'write', 'subagent'];
  const load = () => workflow({ on: (n, cb) => { handlers[n] = cb; }, registerCommand: (_, def) => { command = def.handler; },
    appendEntry: (customType, data) => entries.push({ type: 'custom', customType, data }),
    getActiveTools: () => [...active], setActiveTools: names => { active = [...names]; },
    getAllTools: () => [{ name: 'read', sourceInfo: { source: 'builtin' } }, { name: 'grep', sourceInfo: { source: 'builtin' } },
      { name: 'ls', sourceInfo: { source: 'builtin' } }, { name: 'find', sourceInfo: { source: 'local' } }] });
  load();
  const ctx = { hasUI: true, isIdle: () => idle, sessionManager: { getBranch: () => entries }, ui: {
    setStatus: (k, v) => statuses.set(k, v), notify() {}, select: async (...args) => { prompt = args; return choice; } } };
  const call = toolName => handlers.tool_call({ toolName, input: { command: 'echo hello' }, parentToolCallId: 'parent' }, ctx);
  handlers.session_start({}, ctx);
  assert.equal(await call('write'), undefined);
  await command('plan', ctx);
  const k = 'dotfiles-workflow-mode';
  assert.equal(statuses.get(k), 'plan');
  // Only built-in inspection tools are declared to the model, including ones Pi leaves off by default.
  assert.deepEqual(active, ['read', 'grep', 'ls']);
  assert.equal(await call('read'), undefined);
  for (const name of ['find', 'edit', 'bash', 'codemode', 'subagent', 'unknown']) assert.equal((await call(name)).block, true);
  // A reload starts a fresh extension; the entry still knows which tools plan mode replaced.
  load(); handlers.session_start({}, ctx);
  assert.equal(statuses.get(k), 'plan'); assert.deepEqual(active, ['read', 'grep', 'ls']);
  idle = false; await command('normal', ctx); idle = true;
  assert.equal((await call('write')).block, true);
  await command('normal', ctx);
  assert.deepEqual(active, ['read', 'bash', 'edit', 'write', 'subagent']);
  await command('ask', ctx);
  assert.equal((await call('bash')).block, true); // Cancel/dismiss
  assert.match(prompt[0], /Allow bash once\?.*echo hello/s);
  assert.deepEqual(prompt[1], ['Deny', 'Allow once', 'Allow bash until the mode changes']);
  choice = 'Allow once'; assert.equal(await call('bash'), undefined);
  choice = 'Deny'; assert.equal((await call('bash')).block, true); // "Once" is not cached
  ctx.hasUI = false; choice = 'Allow once'; assert.equal((await call('bash')).block, true); ctx.hasUI = true;
  choice = 'Allow bash until the mode changes'; assert.equal(await call('bash'), undefined);
  choice = 'Deny'; assert.equal(await call('bash'), undefined); // Remembered for bash only
  assert.equal((await call('write')).block, true);
  ctx.hasUI = false; assert.equal((await call('bash')).block, true); ctx.hasUI = true; // No UI still denies
  await command('normal', ctx); await command('ask', ctx);
  assert.equal((await call('bash')).block, true); // A mode change forgets it
  // Navigating to the plan entry re-enters plan mode; a legacy string entry still parses.
  entries.splice(0, entries.length, { type: 'custom', customType: k, data: 'plan' });
  handlers.session_tree({}, ctx); assert.equal(statuses.get(k), 'plan'); assert.deepEqual(active, ['read', 'grep', 'ls']);
  await command('normal', ctx); handlers.session_start({}, ctx);
  assert.equal(statuses.get(k), undefined); assert.equal(await call('write'), undefined);
  assert.deepEqual(active, ['read', 'bash', 'edit', 'write', 'subagent']);
  // A session that never used plan mode keeps a deliberately read-only tool set.
  entries.length = 0; active = ['read', 'grep']; load(); handlers.session_start({}, ctx);
  assert.deepEqual(active, ['read', 'grep']);
});

test('footer counts live shell calls and right-aligns remaining plan quota without losing reset windows', async () => {
  const handlers = {}, statuses = new Map(), calls = [];
  let footerSlot, idle = true, draft = '', release;
  footer({ events: createEventBus(), on: (name, cb) => { handlers[name] = cb; }, registerCommand() {},
    getCommands: () => ['tasks', 'subagents-fleet'].map(name => ({ source: 'extension', name })),
    exec: (cmd, args) => { calls.push(args); return new Promise(done => { release = () => done({ code: 0, stdout: 'retro' }); }); } });
  const ctx = { mode: 'tui', cwd: '/repo', isIdle: () => idle, getContextUsage: () => undefined,
    ui: { getEditorText: () => draft, setFooter: fn => { footerSlot = fn({ requestRender() {} }, theme, {
      onBranchChange: () => () => {}, getExtensionStatuses: () => statuses }); } } };
  const render = width => footerSlot.render(width).map(stripTerminalSequences);
  const settle = async () => { while (release) { const r = release; release = undefined; r(); await new Promise(setImmediate); } };
  handlers.session_start({}, ctx);
  try {
    // Pi's own footer slot, rendered by the shared script; refreshes never overlap.
    assert.equal(calls.length, 1);
    assert.match(calls[0][0], /\.config\/retro-prompt\/statusline\.sh$/);
    handlers.tool_execution_end({ toolCallId: 'x' });
    handlers.turn_end();
    assert.equal(calls.length, 1);
    await settle();
    assert.equal(calls.length, 2); // Both requests coalesced into one follow-up
    statuses.set('usage', 'chatgpt plan 66% ↻ 2h 0% weekly');
    statuses.set('another', 'other status');
    const rows = render(100);
    assert.equal(rows[0], '╭─ retro');
    assert.match(rows[1], /^╰─ ready · \/tasks for agents +chatgpt plan ▰{5}▱{3} 66% ↻ 2h ▱{8} 0% weekly$/);
    assert.equal(visibleWidth(rows[1]), 100);
    assert.equal(rows[2], '   other status');
    idle = false;
    for (const id of ['a', 'a', 'b']) handlers.tool_execution_start({ toolName: 'bash', toolCallId: id });
    handlers.tool_execution_start({ toolName: 'read', toolCallId: 'c' });
    assert.match(render(100)[1], /^╰─ ⏵⏵ working · 2 shells/);
    handlers.tool_execution_end({ toolCallId: 'a' });
    assert.match(render(100)[1], /^╰─ ⏵⏵ working · 1 shell ·/);
    const narrow = render(24);
    assert.ok(narrow.every(s => visibleWidth(s) <= 24));
    assert.match(narrow.join(' '), /66%/);
    assert.match(narrow.join(' '), /weekly/);
    assert.doesNotMatch(narrow.join(' '), /[▰▱]/);
    idle = true;
    handlers.agent_settled();
    statuses.set('usage', 'usage err: unavailable');
    assert.match(render(70)[1], /^╰─ ready · \/tasks for agents +usage err: unavailable$/);
    statuses.clear();
    for (const [input, mode] of [['  !pwd', 'shell'], ['!!pwd', 'shell (no context)'], ['hello!', ''], ['', '']]) {
      draft = input;
      assert.deepEqual(render(70).slice(1), ['╰─ ' + [mode, 'ready', '/tasks for agents'].filter(Boolean).join(' · ')]);
    }
    statuses.set('dotfiles-workflow-mode', 'plan'); draft = '!pwd';
    assert.deepEqual(render(70).slice(1), ['╰─ plan · shell · ready · /tasks for agents']);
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

test('Claude input marker occupies only the first gutter cell, never the draft', () => {
  let factory;
  const ui = { theme, getEditorComponent: () => undefined, setEditorComponent: make => { factory = make; } };
  promptMarker({ registerMarkdownTransformer() {}, on: (event, fn) => fn({}, { mode: 'tui', ui }) });
  const editor = factory({ terminal: { rows: 24 }, requestRender() {} }, { borderColor: s => s }, {});
  assert.match(editor.render(30)[1], /^❯ /);
  assert.equal(editor.getText(), '');
  editor.setText('界abc\n/tasks');
  const rows = editor.render(20).map(stripTerminalSequences);
  assert.match(rows[1], /^❯ 界abc/);
  assert.match(rows[2], /^  \/tasks/);
  assert.equal(editor.getText(), '界abc\n/tasks');
  assert.ok(editor.render(4).every(row => visibleWidth(row) <= 4));
  ui.theme = { name: 'light' };
  assert.match(stripTerminalSequences(editor.render(20)[1]), /^界abc/);
});

test('native paste is compact while editing and submitted Markdown has no unpainted gaps', () => {
  const pasted = ['**Start**', '', ...Array.from({ length: 12 }, (_, i) => `- item ${i}`), '', 'Last paragraph'].join('\n');
  const editor = new Editor({ terminal: { rows: 24 }, requestRender() {} }, { borderColor: s => s });
  editor.handleInput(`\x1b[200~${pasted}\x1b[201~`);
  assert.match(editor.getText(), /^\[paste #1 \+16 lines\]$/);
  let submitted;
  editor.onSubmit = text => { submitted = text; };
  editor.handleInput('\r');
  assert.equal(submitted, pasted);
  const card = new UserMessageComponent(submitted);
  for (const width of [20, 80]) {
    const rows = card.render(width);
    assert.ok(rows.every(row => row.includes('\x1b[48;2;55;55;55m') && visibleWidth(row) === width));
    const plain = rows.map(row => stripTerminalSequences(row).trim()).filter(Boolean);
    assert.equal(plain[0], 'Start');
    assert.equal(plain.at(-1), 'Last paragraph');
  }
});

test('footer shows bounded live fleet rows below statuses and releases requests and clocks', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100_000 });
  const events = createEventBus(), requests = [], handlers = {};
  let slot, renders = 0;
  events.on('subagents:rpc:v1:request', request => requests.push(request));
  footer({ events, on: (name, fn) => { handlers[name] = fn; }, registerCommand() {},
    getCommands: () => ['tasks', 'subagents-fleet'].map(name => ({ source: 'extension', name })),
    exec: async () => ({ code: 0, stdout: 'retro' }) });
  const ctx = { mode: 'tui', cwd: '/repo', getContextUsage() {}, isIdle: () => true,
    ui: { getEditorText: () => '', setFooter(fn) {
      slot = fn({ requestRender: () => renders++ }, theme, { onBranchChange: () => () => {},
        getExtensionStatuses: () => new Map([['usage', 'quota'], ['another', 'other status']]) });
    } } };
  const render = width => slot.render(width).map(stripTerminalSequences);
  const tick = ms => t.mock.timers.tick(ms);
  const respond = ({ requestId }, entries, totalActive = entries.length) => {
    events.emit(`subagents:rpc:v1:reply:${requestId}`, { version: 1, requestId, success: true,
      data: { fleet: { version: 1, entries, totalActive, omitted: totalActive - entries.length } } });
  };
  const child = { agent: 'worker', startedAt: 88_000, tokens: { total: 12400 } };
  handlers.session_start({}, ctx);
  try {
    await Promise.resolve();
    const idle = render(72);
    assert.equal(idle[0], '╭─ retro');
    assert.match(idle[1], /quota$/);
    assert.equal(idle[2], '   other status');
    assert.equal(idle.length, 3);
    events.emit('subagents:rpc:v1:ready', {});
    tick(250);
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0], { version: 1, method: 'status', requestId: requests[0].requestId });
    for (let i = 0; i < 5; i++) events.emit('subagent:jobs-changed', { version: 1 });
    tick(250);
    assert.equal(requests.length, 1);
    respond(requests[0], [{ ...child, agent: 'reviewer', role: 'Review', startedAt: 32_000, tokens: { total: 267300 } },
      { ...child, role: 'Fix\nlogin' }, { ...child, goal: '\x1b[31mReview 界面\x1b[0m' },
      { ...child, role: '界'.repeat(80) }, { ...child, agent: 'scout', role: 'Check tests', tokens: { total: 900 } },
      { ...child, role: 'hidden' }], 8);
    const rows = render(72);
    assert.deepEqual(rows.slice(0, 3), idle);
    assert.equal(rows.length, 11);
    assert.deepEqual(rows.slice(3, 5), ['', '   ● main']);
    assert.match(rows[5], /^   ○ reviewer  Review +1m 08s · ↓ 267\.3k tokens$/);
    assert.match(rows[6], /^   ○ worker    Fix login +12s · ↓  12\.4k tokens$/);
    assert.match(rows[7], /^   ○ worker    Review 界面/);
    assert.ok(!slot.render(72)[7].includes('\x1b[31m'));
    assert.match(rows[8], /界… +12s · ↓  12\.4k tokens$/);
    assert.match(rows[9], /^   ○ scout     Check tests +12s · ↓ +900 tokens$/);
    assert.equal(rows[10], '   └ +3 more');
    assert.ok(rows.slice(5, 10).every(s => visibleWidth(s) === 72));
    assert.match(render(40)[8], /界… +12s · ↓  12\.4k$/);
    for (let w = 1; w <= 100; w++) assert.ok(render(w).every(s => visibleWidth(s) <= w), `overflow at ${w}`);
    tick(1000);
    assert.equal(requests.length, 2); // single trailing read
    assert.match(render(72)[6], /13s/);
    respond(requests[1], []);
    assert.deepEqual(render(72), idle);
    const baseline = renders;
    tick(1100);
    assert.equal(renders, baseline);
    assert.equal(requests.length, 2); // no polling
    handlers.tool_execution_update({ toolName: 'subagent' });
    tick(250);
    respond(requests[2], [child]);
    assert.equal(render(72).length, 6);
    events.emit('subagent:async-complete', {});
    tick(250);
    tick(3100); // missing reply must not leave stale agents or block future reads
    assert.deepEqual(render(72), idle);
    respond(requests[3], [child]);
    assert.deepEqual(render(72), idle);
    events.emit('subagent:jobs-changed', {});
    tick(250);
    assert.equal(requests.length, 5);
  } finally { handlers.session_shutdown(); }
  const stopped = renders;
  respond(requests[4], [child]);
  events.emit('subagent:jobs-changed', {});
  tick(4000);
  assert.equal(renders, stopped);
  assert.equal(requests.length, 5);
});

test('fleet activity changes without token changes and never swaps same-name siblings', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 100_000 });
  const events = createEventBus(), handlers = {};
  const child = { key: 'fleet-1', agent: 'worker', startedAt: 80_000, tokens: { total: 1200 } };
  const sibling = { ...child, key: 'fleet-2', tokens: { total: 5400 } };
  let slot, entries = [child, sibling], steps = [];
  events.on('subagents:rpc:v1:request', ({ requestId }) => {
    events.emit(`subagents:rpc:v1:reply:${requestId}`, { version: 1, requestId, success: true, data: {
      fleet: { version: 1, entries, totalActive: entries.length },
      asyncSnapshot: { version: 1, runs: [{ kind: 'subagent', state: 'running', children: steps }] },
    } });
  });
  footer({ events, on: (name, fn) => { handlers[name] = fn; }, registerCommand() {},
    getCommands: () => [{ source: 'extension', name: 'subagents-fleet' }],
    exec: async () => ({ code: 0, stdout: 'Model :: ~/workspace/dotfiles :: main :: ctx 31%' }) });
  handlers.session_start({}, { mode: 'tui', cwd: '/repo', getContextUsage() {}, isIdle: () => false,
    ui: { getEditorText: () => 'first\nsecond', setFooter(fn) {
      slot = fn({ requestRender() {} }, theme, { onBranchChange: () => () => {}, getExtensionStatuses: () => new Map() });
    } } });
  t.after(() => handlers.session_shutdown());
  await Promise.resolve();
  const rows = () => { t.mock.timers.tick(250); return slot.render(80).map(stripTerminalSequences).slice(4); };
  const tool = { toolName: 'subagent', toolCallId: 'batch' };
  const first = { index: 0, agent: 'worker', status: 'running', durationMs: 20000, tokens: 1200,
    sessionName: 'worker: Fix login', currentPath: '/tmp/src/login.ts', currentToolArgs: 'not for display' };
  const second = { ...first, index: 1, tokens: 5400, progressText: '\x1b[32mChecking\nredirects\x1b[0m' };
  const update = progress => {
    handlers.tool_execution_update({ ...tool, partialResult: { details: { progress } } });
    return rows();
  };
  const initial = update([{ ...first, currentTool: 'read' }, second]);
  assert.match(initial[0], /Reading login\.ts +20s · ↓ 1\.2k tokens$/);
  assert.match(initial[1], /Checking redirects +20s · ↓ 5\.4k tokens$/);
  assert.ok(update([second, { ...first, currentTool: 'edit' }]).some(row => /Editing login\.ts +20s · ↓ 1\.2k tokens$/.test(row)));
  assert.match(update([first, second])[0], /Fix login +20s · ↓ 1\.2k tokens$/);
  assert.doesNotMatch(update([first]).join(' '), /Fix login|Checking redirects/); // partial cohort
  handlers.tool_execution_end(tool);
  assert.doesNotMatch(rows().join(' '), /Fix login|Checking redirects/);
  const step = { kind: 'step', state: 'running', agent: 'worker', label: 'worker', startedAt: 80_000 };
  const background = (...children) => { steps = children; events.emit('subagent:jobs-changed', { version: 1 }); return rows(); };
  const reading = { ...step, progressText: 'Reading citations', progressUpdatedAt: 90000 };
  assert.doesNotMatch(background(reading, step).join(' '), /Reading citations/); // indistinguishable siblings
  entries = [child, { ...sibling, role: 'Tests' }];
  const testing = { ...step, label: 'Tests', activity: { currentTool: 'bash' } };
  assert.match(background(testing, reading)[0], /Reading citations +\d+s · ↓ 1\.2k tokens$/);
  const updated = background({ ...reading, activity: { currentTool: 'edit', currentToolStartedAt: 95000 } }, testing);
  assert.match(updated[0], /Editing +\d+s · ↓ 1\.2k tokens$/);
  assert.match(updated[1], /Running shell command · Tests +\d+s · ↓ 5\.4k tokens$/);
  assert.doesNotMatch(background(step, { ...testing, activity: {} }).join(' '), /Editing|Running|Reading/);
  const wrapped = slot.render(24).map(stripTerminalSequences);
  assert.match(wrapped[0], /^╭─ /);
  assert.match(wrapped[1], /^│  /);
  assert.ok(wrapped.some(s => s.startsWith('╰─ ⏵⏵ working')));
});

test('subagent results use summary mode with no duplicate widgets above the footer', async () => {
  const config = JSON.parse(await readFile(resolve(agentDir, 'extensions/subagent/config.json'), 'utf8'));
  assert.equal(config.inlineToolDisplay, 'summary');
  assert.equal(config.fleetView, false);
  assert.equal(config.asyncWidget, false);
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

test('Pi highlights Markdown, Write and Edit code with the theme\'s Monokai colors', () => {
  const source = 'function greet(name: string) { const n = 42; return "hi"; } // hello';
  const md = getMarkdownTheme().highlightCode(source, 'ts')[0];
  const write = resolveRenderer('write', () => ({ renderCall() {}, renderResult() {} }));
  const writeLines = write.renderCall({ path: 'a.ts', content: source }, theme,
    { outputPad: 1, state: {}, keyHint: () => 'expand' }).render(110);
  const editLines = preview(`+1 ${source}`, false, 110);
  for (const rendered of [md, writeLines.join('\n'), editLines.join('\n')]) {
    for (const [token, rgb] of [['return', '249;38;114'], ['greet', '166;226;46'], ['string', '102;217;239'],
      ['42', '190;132;255'], ['"hi"', '230;219;116'], ['// hello', '117;113;94']]) {
      assert.ok(rendered.includes(`\x1b[38;2;${rgb}m${token}`), `expected ${token} in ${rgb}`);
    }
  }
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
  const rewrite = preview('-1 alpha();\n+1 somethingCompletelyDifferent();').join('');
  assert.doesNotMatch(rewrite, /\x1b\[48;2;(4;71;0|92;2;0)m/);
  preview(diff, false, 13);
});

test('Write matches the live ten-line preview and shares the Edit addition palette', async () => {
  const write = resolveRenderer('write', () => native);
  const content = Array.from({ length: 12 }, (_, i) => `item${i + 1};`).join('\n') + '\n';
  const render = opts => write.renderCall({ path: 'example.ts', content }, theme,
    { outputPad: 1, state: {}, keyHint: () => 'ctrl+o to expand', ...opts }).render(60);
  const written = render({});
  const row = written.find(l => stripTerminalSequences(l).includes('item1;'));
  const inserted = preview('+ 1 item1;', false, 60).find(l => stripTerminalSequences(l).includes('item1;'));
  assert.equal(stripTerminalSequences(row), stripTerminalSequences(inserted).replace('+', ' '));
  for (const line of [row, inserted]) {
    assert.match(line, /\x1b\[48;2;2;40;0m/); // Same full-line green
    assert.match(line, /\x1b\[38;2;80;200;80m/); // Same green gutter
  }
  const collapsed = written.map(stripTerminalSequences).join('\n');
  assert.match(collapsed, /12 lines written/);
  const hint = (await ccReference('2.1.288')).match(/ten numbered lines and ends with `([^`]+)`/)[1];
  assert.ok(collapsed.includes(hint));
  assert.match(collapsed, /item10;/);
  assert.doesNotMatch(collapsed, /item11|\+12/);
  assert.match(render({ expanded: true }).map(stripTerminalSequences).join(''), /item12;/);
  for (const opts of [{ isPartial: true }, { isError: true }]) {
    const unfinished = render(opts).join('');
    assert.match(stripTerminalSequences(unfinished), /12 lines in preview/);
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

test('consecutive Claude tool cards are one blank row apart, as in Claude Code', () => {
  const read = createReadToolDefinition(process.cwd());
  const rows = def => {
    const cards = ['a.ts', 'b.ts'].flatMap(path => {
      const card = new ToolExecutionComponent('read', path, { path }, {}, def, { requestRender() {} }, process.cwd());
      card.updateResult({ content: [{ type: 'text', text: 'x' }], details: {}, isError: false }, false);
      return card.render(40).map(l => stripTerminalSequences(l).trim());
    });
    return cards;
  };
  const claude = withSession('claude-code', () => resolveRenderer('read', () => read));
  assert.equal(claude.renderShell, 'self');
  const lines = rows(claude);
  assert.deepEqual(lines.map(l => l === ''), [true, false, true, false]);
  assert.match(lines[1], /^● Read\(a\.ts\)$/);
  // Native padding is kept when the card is built under another theme.
  assert.equal(withSession('dark', () => resolveRenderer('read', () => read)).renderShell, read.renderShell);
  assert.equal(withSession('dark', () => resolveRenderer('edit', () => native)).renderShell, 'self');
});

test('subagent calls show Claude-style agent rows with live activity and usage', () => {
  const native = { renderCall: () => new Text('native call', 0, 0), renderResult: () => new Text('native result', 0, 0) };
  const agent = withSession('claude-code', () => resolveRenderer('subagent', () => native));
  assert.equal(agent.renderShell, 'self');
  const ctx = (args, extra = {}) => ({ args, outputPad: 1, state: {}, keyHint: () => 'ctrl+o to expand', ...extra });
  const show = (view, width = 80) => view.render(width).map(l => stripTerminalSequences(l).trimEnd());
  const single = { agent: 'scout', task: 'Find the auth flow\nand report back' };
  assert.deepEqual(show(agent.renderCall(single, theme, ctx(single, { isPartial: false }))), [' ● scout(Find the auth flow and report back)']);
  const running = { mode: 'single', results: [{ agent: 'scout', task: single.task, progress: {
    status: 'running', currentTool: 'grep', currentToolArgs: 'login src/', toolCount: 7, tokens: 12400, durationMs: 42000, recentTools: [] } }] };
  assert.deepEqual(show(agent.renderResult({ content: [], details: running }, { expanded: false, isPartial: true }, theme, ctx(single))),
    ['   ⎿  Grep(login src/)', '      7 tool uses · 12.4k tokens · 42s']);
  const done = { mode: 'single', results: [{ agent: 'scout', task: single.task, exitCode: 0, usage: { totalTokens: 34500 },
    progressSummary: { toolCount: 12, tokens: 34500, durationMs: 62000, recentTools: [{ tool: 'read', args: 'a.ts' }] } }] };
  const output = { content: [{ type: 'text', text: 'Auth lives in src/auth.ts' }], details: done };
  assert.deepEqual(show(agent.renderResult(output, { expanded: false }, theme, ctx(single))),
    ['   ⎿  Done (12 tool uses · 34.5k tokens · 1m 2s)', '      ctrl+o to expand']);
  const expanded = show(agent.renderResult(output, { expanded: true }, theme, ctx(single)));
  assert.ok(expanded.includes('      Read(a.ts)'));
  assert.ok(expanded.some(l => l.includes('Auth lives in src/auth.ts')));
  const failed = { mode: 'single', results: [{ agent: 'scout', task: 't', exitCode: 1, error: 'model refused' }] };
  const failedView = agent.renderResult({ content: [], details: failed }, { expanded: false }, theme, ctx(single));
  assert.match(show(failedView)[0], /⎿  Failed: model refused/);
  assert.ok(failedView.render(80)[0].includes(theme.fg('error', 'Failed: model refused')));

  const parallel = { tasks: [{ agent: 'scout', task: 'auth' }, { agent: 'planner', task: 'db' }] };
  assert.deepEqual(show(agent.renderCall(parallel, theme, ctx(parallel, { isPartial: true }))).map(l => l.replace(/^ [● ] /, '')), ['Running 2 agents…']);
  assert.deepEqual(show(agent.renderCall(parallel, theme, ctx(parallel, { isPartial: false }))), [' ● 2 agents finished']);
  const lanes = { mode: 'parallel', results: [
    { agent: 'scout', task: 'auth', progress: { status: 'running', currentTool: 'read', currentToolArgs: 'x.ts', toolCount: 5, tokens: 12000 } },
    { agent: 'planner', task: 'db', exitCode: 0, progressSummary: { toolCount: 2, tokens: 8000 } }] };
  assert.deepEqual(show(agent.renderResult({ content: [], details: lanes }, { expanded: false, isPartial: true }, theme, ctx(parallel))), [
    '   ├─ scout · auth · 5 tool uses · 12k tokens',
    '   │  ⎿  Read(x.ts)',
    '   └─ planner · db · 2 tool uses · 8k tokens',
    '      ⎿  Done']);
  assert.ok(agent.renderResult({ content: [], details: lanes }, {}, theme, ctx(parallel)).render(12).every(l => visibleWidth(l) <= 12));
  const background = { mode: 'single', asyncId: 'a1', results: [] };
  assert.deepEqual(show(agent.renderResult({ content: [], details: background }, {}, theme, ctx(single))),
    ['   ⎿  Running in the background · /tasks to watch']);

  // Management actions, workflows, errors and other themes keep pi-subagents' renderer.
  const status = { action: 'status' };
  assert.deepEqual(show(agent.renderCall(status, theme, ctx(status))), [' native call']);
  assert.deepEqual(show(agent.renderResult({ content: [] }, {}, theme, ctx(status))), [' native result']);
  assert.deepEqual(show(agent.renderResult({ content: [], details: failed }, {}, theme, ctx(single, { isError: true }))), [' native result']);
  assert.equal(show(agent.renderCall(single, { name: 'dark' }, ctx(single)))[0], ' native call');
  const plain = withSession('dark', () => resolveRenderer('subagent', () => native));
  assert.equal(plain.renderShell, undefined);
  assert.equal(stripTerminalSequences(plain.renderCall(single, { name: 'dark' }, ctx(single)).render(40)[0]).trimEnd(), 'native call');
});

test('submitted prompts start with ❯ unless they open with block syntax', () => {
  let transform, options;
  const ui = { theme, getEditorComponent: () => ({}) };
  const handlers = {};
  promptMarker({ registerMarkdownTransformer: (fn, opts) => { transform = fn; options = opts; }, on: (event, fn) => { handlers[event] = fn; } });
  assert.deepEqual(options.messageTypes, ['user']);
  assert.equal(transform('fix it', {}), 'fix it'); // No session yet
  handlers.session_start({}, { mode: 'tui', ui });
  assert.equal(transform('fix the footer\nplease', {}), '❯ fix the footer\nplease');
  for (const md of ['```ts\nx\n```', '# Title', '- item', '1. step', '> quote', '    code', '| a | b |', '---'])
    assert.equal(transform(md, {}), md);
  const card = new UserMessageComponent('fix the footer', getMarkdownTheme(), 1, [transform]); // Pi's runner passes plain functions
  assert.ok(card.render(40).map(stripTerminalSequences).some(l => l.trim() === '❯ fix the footer'));
  ui.theme = { name: 'dark' };
  assert.equal(transform('fix it', {}), 'fix it');
  handlers.session_shutdown();
});

// The pins live in claude-tools.ts, which also warns in a live session on another Pi version.
test(`Pi ${testedPi} and pi-subagents ${testedSubagents} are the versions these renderers were checked against`, async () => {
  let dir = dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
  while (!(await readFile(join(dir, 'package.json'), 'utf8').then(t => JSON.parse(t).name === '@earendil-works/pi-coding-agent', () => false))) dir = dirname(dir);
  const { version } = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  assert.equal(version, testedPi, `Pi is ${version}: re-check claude-tools.ts and prompt-marker.ts in a live session, then update testedPi`);
  const manifest = await readFile(new URL('../gripsack.toml', import.meta.url), 'utf8');
  assert.match(manifest, new RegExp(`^pi = \\{ github = "earendil-works/pi", version = "v${testedPi.replaceAll('.', '\\.')}"`, 'm'),
    'gripsack.toml pins another Pi than testedPi: keep them equal');
  const packages = await readFile(new URL('../configs/pi/packages.txt', import.meta.url), 'utf8');
  assert.match(packages, new RegExp(`^npm:pi-subagents@${testedSubagents.replaceAll('.', '\\.')}$`, 'm'),
    'pi-subagents pin changed: re-check the subagent rows in claude-tools.ts, then update testedSubagents');
});
