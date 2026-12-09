import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../desktop-features/orchestrator-ui.js', import.meta.url), 'utf8');
const start = source.indexOf('var CODEX_ORCH_KEY=');
const end = source.indexOf('function codexOrchestratorClose()', start);
const routing = source.slice(start, end);
if (start < 0 || end < 0) throw new Error('Orchestrator routing boundary missing');

function fixture(defaultMode = 'off') {
  const store = new Map();
  const events = [];
  const window = {__damndotsOrchestratorDefaults: {mode: defaultMode}, dispatchEvent: event => events.push(event.type)};
  const context = vm.createContext({window, localStorage: {getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: key => store.delete(key)}, Event: class { constructor(type) { this.type = type; } }, Date, JSON, Number, Object, String});
  context.codexOrchestratorModelNote = () => '';
  context.codexOrchL = text => text;
  vm.runInContext(routing, context);
  return {context, store, events, index: id => context.CODEX_ORCH_MODES.findIndex(mode => mode[0] === id)};
}

function turn(threadId, trigger = 'composer') {
  return {threadId, turnTrigger: trigger, input: [{type: 'text', text: 'test'}], additionalContext: {keep: {kind: 'application', value: 'yes'}}};
}

test('new-chat selection binds to the real thread and explicit Off survives defaults', () => {
  const {context, index} = fixture('off');
  context.codexOrchestratorSet(index('lead'), 'draft:client-new');
  assert.equal(context.codexOrchestratorMode('draft:client-new'), 'lead');
  context.codexOrchestratorBind('client-new', 'thread-new');
  assert.equal(context.codexOrchestratorMode('thread-new'), 'lead');
  assert.equal(context.codexOrchestratorMode('draft:client-new'), null);
  context.codexOrchestratorSet(index('off'), 'thread-new');
  assert.equal(context.codexOrchestratorMode('thread-new'), null, 'explicit Off fell back to the default mode');
});

test('selection made before a scope exists is claimed by the first real turn', () => {
  const {context, index} = fixture('off');
  context.codexOrchestratorSet(index('lead'), null);
  const out = context.codexOrchestratorTurn(turn('thread-created-from-draft'), null, 'medium');
  assert.match(out.additionalContext.codex_orchestrator.value, /^\[ORKESTRATÖR MODU: LEAD/);
  assert.equal(context.codexOrchestratorMode('thread-created-from-draft'), 'lead');
});

test('goal continuation turns receive the thread mode instead of silently reverting to default', () => {
  const {context, index} = fixture('off');
  context.codexOrchestratorSet(index('lead'), 'thread-goal');
  const out = context.codexOrchestratorTurn(turn('thread-goal', 'goal'), null, 'medium');
  assert.match(out.additionalContext.codex_orchestrator.value, /^\[ORKESTRATÖR MODU: LEAD/);
  assert.deepEqual(out.additionalContext.keep, {kind: 'application', value: 'yes'});
});

test('unconfigured chats use the configured default while tool-output turns remain untouched', () => {
  const {context} = fixture('subagents');
  const normal = context.codexOrchestratorTurn(turn('thread-default'), null, 'medium');
  assert.match(normal.additionalContext.codex_orchestrator.value, /^\[ORKESTRATÖR MODU: ALT AJANLAR/);
  const tool = {...turn('thread-default'), toolOutput: {text: 'x'}};
  assert.equal(context.codexOrchestratorTurn(tool, null, 'medium'), tool);
});


const mainSource = fs.readFileSync(new URL('../desktop-features/orchestrator-main.js', import.meta.url), 'utf8');
function mainFixture(state) {
  const S = {modes: {}, pending: null, note: '', defaultMode: 'off', claims: {}, consumedAt: 0, ...state};
  const context = vm.createContext({globalThis: {__dotsOrchState: S}, CODEX_ORCH_TEXT: {lead: '[ORKESTRATÖR MODU: LEAD', swarm: '[ORKESTRATÖR MODU: SWARM'}, CODEX_ORCH_OFF: '[ORCHESTRATOR OFF', CODEX_ORCH_OFF_ULTRA: '[ORCHESTRATOR OFF + ULTRA', Date, Object, Array, Number, String, Math});
  vm.runInContext(mainSource, context);
  return {S, run: (id, trigger) => context.codexOrchestratorTurn(turn(id, trigger), null, 'medium').additionalContext.codex_orchestrator.value};
}

test('an existing chat shown as Off stays Off although an older new-chat pick was Swarm', () => {
  const {S, run} = mainFixture({modes: {'draft:new': 'swarm'}, pending: {mode: 'swarm', at: Date.now() - 600000}, scope: 'old-chat', scopeMode: 'off'});
  assert.match(run('old-chat'), /^\[ORCHESTRATOR OFF/);
  assert.equal(S.claims['old-chat'], 'off');
  assert.ok(S.pending, 'a draft pick must stay with the new-chat composer');
  const other = mainFixture({modes: {'draft:new': 'swarm'}, pending: {mode: 'swarm', at: Date.now()}, scope: 'draft:new', scopeMode: 'swarm'});
  assert.match(other.run('background-chat', 'goal'), /^\[ORCHESTRATOR OFF/);
});

test('a chat sent from the new-chat composer starts with the mode shown there and follows later changes in that view', () => {
  const pendingAt = Date.now();
  const {S, run} = mainFixture({modes: {'draft:new': 'swarm'}, pending: {mode: 'swarm', at: pendingAt}, scope: 'draft:new', scopeMode: 'swarm'});
  assert.match(run('fresh-chat'), /^\[ORKESTRATÖR MODU: SWARM/);
  assert.equal(S.claims['fresh-chat'], 'swarm');
  assert.equal(S.consumedAt, pendingAt);
  S.scopeMode = 'lead';
  assert.match(run('fresh-chat'), /^\[ORKESTRATÖR MODU: LEAD/);
  S.scope = 'fresh-chat'; S.scopeMode = 'off'; S.modes['fresh-chat'] = 'off';
  assert.match(run('fresh-chat'), /^\[ORCHESTRATOR OFF/);
});

test('a saved chat mode is used and a dashboard-disabled mode counts as Off', () => {
  const {run, S} = mainFixture({modes: {'saved-chat': 'lead'}, scope: 'saved-chat', scopeMode: 'lead'});
  assert.match(run('saved-chat'), /^\[ORKESTRATÖR MODU: LEAD/);
  S.disabled = ['lead'];
  assert.match(run('saved-chat'), /^\[ORCHESTRATOR OFF/);
});

test('edit_user_message turns receive the active orchestrator mode', () => {
  const {run} = mainFixture({modes: {'edit-chat': 'swarm'}, scope: 'edit-chat', scopeMode: 'swarm'});
  assert.match(run('edit-chat', 'edit_user_message'), /^\[ORKESTRATÖR MODU: SWARM/);
});

test('utility-process cached claims do not overwrite a later UI switch to Swarm', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'damndots-orch-test-'));
  const bridgeDir = path.join(tmpHome, '.codex', 'dots-local-bridge');
  fs.mkdirSync(bridgeDir, {recursive: true});
  const stateFile = path.join(bridgeDir, 'orchestrator-state.json');
  const claimsFile = path.join(bridgeDir, 'orchestrator-claims.json');
  try {
    const fakeRequire = id => {
      if (id === 'node:fs') return fs;
      if (id === 'node:os') return {homedir: () => tmpHome};
      if (id === 'node:path') return path;
      throw new Error('unexpected require ' + id);
    };
    const context = vm.createContext({globalThis: {}, require: fakeRequire, process: {pid: 12345}, CODEX_ORCH_TEXT: {lead: '[ORKESTRATÖR MODU: LEAD', swarm: '[ORKESTRATÖR MODU: SWARM'}, CODEX_ORCH_OFF: '[ORCHESTRATOR OFF', CODEX_ORCH_OFF_ULTRA: '[ORCHESTRATOR OFF + ULTRA', Date, Object, Array, Number, String, Math, JSON});
    vm.runInContext(mainSource, context);
    // Turn 1: new chat starts as Off and gets cached in __dotsOrchUtilityState.claims.
    fs.writeFileSync(stateFile, JSON.stringify({modes: {'draft:new': 'off'}, scope: 'draft:new', scopeMode: 'off', defaultMode: 'off', consumedAt: 0}));
    const t1 = context.codexOrchestratorTurn(turn('chat-1'), null, 'medium');
    assert.match(t1.additionalContext.codex_orchestrator.value, /^\[ORCHESTRATOR OFF/);
    assert.equal(fs.existsSync(claimsFile), true);
    // Main process consumes claims and user switches chat-1 to Swarm in the UI.
    fs.unlinkSync(claimsFile);
    fs.writeFileSync(stateFile, JSON.stringify({modes: {'chat-1': 'swarm'}, scope: 'chat-1', scopeMode: 'swarm', defaultMode: 'off', consumedAt: 0}));
    const t2 = context.codexOrchestratorTurn(turn('chat-1'), null, 'medium');
    assert.match(t2.additionalContext.codex_orchestrator.value, /^\[ORKESTRATÖR MODU: SWARM/);
    assert.equal(fs.existsSync(claimsFile), false, 'must not rewrite stale claims when no claim occurred');
  } finally {
    fs.rmSync(tmpHome, {recursive: true, force: true});
  }
});

test('codexOrchestratorInject injects developer item for goals/queues and skips durable threads', async () => {
  const S = {modes: {'goal-chat': 'swarm'}, pending: null, note: '', defaultMode: 'off', claims: {}, consumedAt: 0, scope: 'goal-chat', scopeMode: 'swarm'};
  const context = vm.createContext({globalThis: {__dotsOrchState: S}, CODEX_ORCH_TEXT: {swarm: '[ORKESTRATÖR MODU: SWARM'}, CODEX_ORCH_OFF: '[ORCHESTRATOR OFF', CODEX_ORCH_OFF_ULTRA: '[ORCHESTRATOR OFF + ULTRA', Date, Object, Array, Number, String, Math});
  vm.runInContext(mainSource, context);
  const sent = [];
  const client = {
    getConversation: id => ({mode: id === 'durable-chat' ? 'durable' : 'local', latestReasoningEffort: 'high'}),
    sendRequest: async (method, params) => { sent.push({method, params}); return {}; }
  };
  await context.codexOrchestratorInject(client, 'goal-chat', 'goal');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, 'thread/inject_items');
  assert.equal(sent[0].params.threadId, 'goal-chat');
  assert.equal(sent[0].params.items[0].role, 'developer');
  assert.match(sent[0].params.items[0].content[0].text, /^<codex_orchestrator>\[ORKESTRATÖR MODU: SWARM[\s\S]*<\/codex_orchestrator>$/);
  await context.codexOrchestratorInject(client, 'durable-chat', 'goal');
  assert.equal(sent.length, 1, 'durable conversations must not be injected');
});

test('queue turnTrigger receives active orchestrator mode and does not steal draft selection', () => {
  const {S, run} = mainFixture({modes: {'draft:new': 'swarm', 'queued-chat': 'lead'}, pending: {mode: 'swarm', at: Date.now()}, scope: 'draft:new', scopeMode: 'swarm'});
  assert.match(run('queued-chat', 'queue'), /^\[ORKESTRATÖR MODU: LEAD/);
  assert.match(run('other-queued', 'queue'), /^\[ORCHESTRATOR OFF/);
  assert.ok(S.pending, 'queue turns must not consume the draft pending selection');
});

test('viewScopes isolates a secondary open composer from draftView and applies its own mode', () => {
  const {S, run} = mainFixture({
    modes: {'draft:new': 'swarm'},
    pending: {mode: 'swarm', at: Date.now()},
    scope: 'draft:new',
    scopeMode: 'swarm',
    viewScopes: {'draft:new': 'swarm', 'side-chat': 'lead'}
  });
  assert.match(run('side-chat'), /^\[ORKESTRATÖR MODU: LEAD/);
  assert.equal(S.claims['side-chat'], 'lead');
  assert.ok(!S.draftClaims || !S.draftClaims['side-chat'], 'secondary open composer must not be marked as a draft claim');
  assert.ok(S.pending, 'secondary open composer must not consume draft pending');
});

test('draftClaims preserves draft subagent note on turn 2 until renderer sync copies it', () => {
  const {S, run} = mainFixture({
    modes: {'draft:new': 'swarm'},
    scope: 'draft:new',
    scopeMode: 'swarm',
    notes: {'draft:new': '\n\n[ALT AJAN MODELİ — DRAFT]'},
    defaultNote: ''
  });
  const t1 = run('new-chat-1');
  assert.match(t1, /^\[ORKESTRATÖR MODU: SWARM/);
  assert.match(t1, /\[ALT AJAN MODELİ — DRAFT\]/);
  assert.equal(S.draftClaims['new-chat-1'], true);
  // Turn 2 arrives (e.g. steer/follow-up) after scope moved, before renderer copied submodel into notes['new-chat-1'].
  S.scope = 'new-chat-1';
  S.scopeMode = 'swarm';
  const t2 = run('new-chat-1', 'composer', {expectedTurnId: 'turn-1'});
  assert.match(t2, /\[ALT AJAN MODELİ — DRAFT\]/);
});

test('codexScopeFromConvId normalizes prefixes and draft ids; model list uses __codexPickerModels and dashboard defaults', () => {
  const subEnd = source.indexOf('function codexOrchestratorCls(');
  assert.ok(subEnd > 0, 'submodel helper boundary missing');
  const subSrc = source.slice(0, subEnd);
  const store = new Map();
  const localStorage = {
    getItem: k => (store.has(String(k)) ? store.get(String(k)) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: k => { store.delete(String(k)); }
  };
  const win = {
    __damndotsOrchestratorDefaults: {model: 'gpt-5.4-mini', effort: 'high', fast: true},
    __codexPickerModels: {
      sub: {
        models: [
          {model: 'gpt-5.4-mini', supportedReasoningEfforts: [{reasoningEffort: 'low'}, {reasoningEffort: 'high'}], serviceTiers: [{id: 'priority', name: 'Fast'}]},
          {model: 'gpt-no-fast', supportedReasoningEfforts: [{reasoningEffort: 'medium'}], serviceTiers: []}
        ]
      }
    },
    dispatchEvent() {}
  };
  const ctx = vm.createContext({window: win, localStorage, navigator: {language: 'en-US'}, Event: class Event { constructor(t) { this.type = t; } }, codexOrchestratorComposerScope: () => 'chat-a', Object, Array, JSON, String, Number, Math});
  vm.runInContext(subSrc, ctx);
  assert.equal(ctx.codexScopeFromConvId('codex:thread:abc-123'), 'abc-123');
  assert.equal(ctx.codexScopeFromConvId('local:abc-123'), 'abc-123');
  assert.equal(ctx.codexScopeFromConvId('client-new-thread:99'), 'draft:new');
  assert.equal(ctx.codexScopeFromConvId('home'), 'draft:new');
  assert.equal(ctx.codexScopeFromConvId(null), 'draft:new');

  // Dashboard default applies with Fast when supported by model list from __codexPickerModels.
  const defNote = ctx.codexOrchestratorModelNote('chat-a');
  assert.match(defNote, /model="gpt-5\.4-mini"/);
  assert.match(defNote, /reasoning_effort="high"/);
  assert.match(defNote, /ALT AJAN FAST/);

  // Unsupported fast and effort are stripped using __codexPickerModels metadata.
  store.set('codex-orchestrator-subagent-model-v2:chat-b', JSON.stringify({model: 'gpt-no-fast', effort: 'ultra', fast: true}));
  const noFastNote = ctx.codexOrchestratorModelNote('chat-b');
  assert.match(noFastNote, /model="gpt-no-fast"/);
  assert.match(noFastNote, /omit reasoning_effort/);
  assert.doesNotMatch(noFastNote, /ALT AJAN FAST/);

  // Explicit clear overrides dashboard default.
  win.__codexSubScopeOverride = 'chat-c';
  ctx.codexOrchestratorSubmodelSet(null);
  win.__codexSubScopeOverride = null;
  assert.equal(ctx.codexOrchestratorModelNote('chat-c'), '');
});

test('orchestrator-main-ipc merges multi-window viewScopes and prefers focused window for scope', () => {
  const ipcSource = fs.readFileSync(new URL('../desktop-features/orchestrator-main-ipc.js', import.meta.url), 'utf8');
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'damndots-orch-ipc-'));
  try {
    const handlers = new Map();
    const fakeRequire = id => {
      if (id === 'electron') return {
        ipcMain: {handle: (ch, fn) => handlers.set(ch, fn)},
        BrowserWindow: {fromWebContents: sender => ({isFocused: () => !!sender._focused})}
      };
      if (id === 'node:fs') return fs;
      if (id === 'node:os') return {homedir: () => tmpHome};
      if (id === 'node:path') return path;
      throw new Error('unexpected require ' + id);
    };
    const g = {};
    const ctx = vm.createContext({globalThis: g, require: fakeRequire, process: {pid: 4321}, Date, Object, Array, Number, String, JSON});
    vm.runInContext(ipcSource, ctx);
    const sync = handlers.get('damndots:orchestrator-sync');
    assert.equal(typeof sync, 'function');

    const ev1 = {senderFrame: {url: 'app://-/index.html'}, sender: {id: 1, _focused: true, once() {}}};
    const ev2 = {senderFrame: {url: 'app://-/index.html'}, sender: {id: 2, _focused: false, once() {}}};
    sync(ev1, {modes: {'chat-1': 'swarm'}, scope: 'chat-1', scopeMode: 'swarm', scopes: {'chat-1': 'swarm'}, focused: true, notes: {'chat-1': 'N1'}});
    sync(ev2, {modes: {'chat-1': 'swarm', 'chat-2': 'lead'}, scope: 'draft:new', scopeMode: 'off', scopes: {'draft:new': 'off', 'chat-2': 'lead'}, focused: false, notes: {'chat-2': 'N2'}});

    assert.equal(g.__dotsOrchState.scope, 'chat-1', 'focused window must remain the primary scope');
    assert.equal(g.__dotsOrchState.scopeMode, 'swarm');
    assert.equal(g.__dotsOrchState.viewScopes['chat-1'], 'swarm');
    assert.equal(g.__dotsOrchState.viewScopes['chat-2'], 'lead');
    assert.equal(g.__dotsOrchState.viewScopes['draft:new'], 'off');
  } finally {
    fs.rmSync(tmpHome, {recursive: true, force: true});
  }
});

test('draft transition preserves Swarm when renderer navigates before turn/start or /goal starts a fresh thread', () => {
  const now = Date.now();
  // Case 1: renderer already moved from draft:new -> fresh-chat before turn/start fired.
  const c1 = mainFixture({
    modes: {'draft:new': 'swarm'},
    pending: {mode: 'swarm', at: now - 5000},
    scope: 'fresh-chat',
    scopeMode: 'off',
    viewScopes: {},
    draftTransition: {scopeId: 'fresh-chat', mode: 'swarm', at: now - 500},
    notes: {'draft:new': '\n[SUBAGENT MODEL]'}
  });
  const r1 = c1.S;
  const ctx1 = vm.createContext({globalThis: {__dotsOrchState: r1}, CODEX_ORCH_TEXT: {lead: '[ORKESTRATÖR MODU: LEAD', swarm: '[ORKESTRATÖR MODU: SWARM'}, CODEX_ORCH_OFF: '[ORCHESTRATOR OFF', CODEX_ORCH_OFF_ULTRA: '[ORCHESTRATOR OFF + ULTRA', Date, Object, Array, Number, String, Math});
  vm.runInContext(mainSource, ctx1);
  const out1 = ctx1.codexOrchestratorTurn(turn('fresh-chat', 'composer'), null, 'medium', {turns: []}).additionalContext.codex_orchestrator.value;
  assert.match(out1, /^\[ORKESTRATÖR MODU: SWARM/);
  assert.match(out1, /\[SUBAGENT MODEL\]/);
  assert.equal(r1.claims['fresh-chat'], 'swarm');

  // Case 2: brand-new /goal chat started from draft:new (fresh conv with 0 prior completed turns).
  const r2 = {
    modes: {'draft:new': 'swarm'},
    pending: {mode: 'swarm', at: now - 5000},
    defaultMode: 'off',
    claims: {},
    consumedAt: 0,
    scope: 'fresh-goal-chat',
    scopeMode: 'off',
    viewScopes: {},
    draftTransition: {scopeId: 'fresh-goal-chat', mode: 'swarm', at: now - 500}
  };
  const ctx2 = vm.createContext({globalThis: {__dotsOrchState: r2}, CODEX_ORCH_TEXT: {lead: '[ORKESTRATÖR MODU: LEAD', swarm: '[ORKESTRATÖR MODU: SWARM'}, CODEX_ORCH_OFF: '[ORCHESTRATOR OFF', CODEX_ORCH_OFF_ULTRA: '[ORCHESTRATOR OFF + ULTRA', Date, Object, Array, Number, String, Math});
  vm.runInContext(mainSource, ctx2);
  const out2 = ctx2.codexOrchestratorTurn(turn('fresh-goal-chat', 'goal'), null, 'high', {turns: [{turnId: null, status: 'inProgress'}]}).additionalContext.codex_orchestrator.value;
  assert.match(out2, /^\[ORKESTRATÖR MODU: SWARM/);
  assert.equal(r2.claims['fresh-goal-chat'], 'swarm');

  // Case 3: existing chat with prior completed turns opened from draft:new must NOT steal Swarm.
  const r3 = {
    modes: {'draft:new': 'swarm'},
    pending: {mode: 'swarm', at: now - 5000},
    defaultMode: 'off',
    claims: {},
    consumedAt: 0,
    scope: 'old-existing-chat',
    scopeMode: 'off',
    viewScopes: {},
    draftTransition: {scopeId: 'old-existing-chat', mode: 'swarm', at: now - 500}
  };
  const ctx3 = vm.createContext({globalThis: {__dotsOrchState: r3}, CODEX_ORCH_TEXT: {lead: '[ORKESTRATÖR MODU: LEAD', swarm: '[ORKESTRATÖR MODU: SWARM'}, CODEX_ORCH_OFF: '[ORCHESTRATOR OFF', CODEX_ORCH_OFF_ULTRA: '[ORCHESTRATOR OFF + ULTRA', Date, Object, Array, Number, String, Math});
  vm.runInContext(mainSource, ctx3);
  const out3 = ctx3.codexOrchestratorTurn(turn('old-existing-chat', 'composer'), null, 'high', {turns: [{turnId: 't1', status: 'completed'}]}).additionalContext.codex_orchestrator.value;
  assert.match(out3, /^\[ORCHESTRATOR OFF/);

  // Case 4: goal_resume on an existing chat never claims draft:new.
  const r4 = {
    modes: {'draft:new': 'swarm'},
    pending: {mode: 'swarm', at: now - 5000},
    defaultMode: 'off',
    claims: {},
    consumedAt: 0,
    scope: 'draft:new',
    scopeMode: 'swarm',
    viewScopes: {'draft:new': 'swarm'}
  };
  const ctx4 = vm.createContext({globalThis: {__dotsOrchState: r4}, CODEX_ORCH_TEXT: {lead: '[ORKESTRATÖR MODU: LEAD', swarm: '[ORKESTRATÖR MODU: SWARM'}, CODEX_ORCH_OFF: '[ORCHESTRATOR OFF', CODEX_ORCH_OFF_ULTRA: '[ORCHESTRATOR OFF + ULTRA', Date, Object, Array, Number, String, Math});
  vm.runInContext(mainSource, ctx4);
  const out4 = ctx4.codexOrchestratorTurn(turn('bg-goal', 'goal_resume'), null, 'high', {turns: []}).additionalContext.codex_orchestrator.value;
  assert.match(out4, /^\[ORCHESTRATOR OFF/);
});

test('orchestrator-main-ipc records draftTransition on draft->new-thread navigation and skips unsaved viewScopes', () => {
  const ipcSource = fs.readFileSync(new URL('../desktop-features/orchestrator-main-ipc.js', import.meta.url), 'utf8');
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'damndots-orch-ipc-dt-'));
  try {
    const handlers = new Map();
    const fakeRequire = id => {
      if (id === 'electron') return {
        ipcMain: {handle: (ch, fn) => handlers.set(ch, fn)},
        BrowserWindow: {fromWebContents: () => ({isFocused: () => true})}
      };
      if (id === 'node:fs') return fs;
      if (id === 'node:os') return {homedir: () => tmpHome};
      if (id === 'node:path') return path;
      throw new Error('unexpected require ' + id);
    };
    const g = {};
    const ctx = vm.createContext({globalThis: g, require: fakeRequire, process: {pid: 4322}, Date, Object, Array, Number, String, JSON});
    vm.runInContext(ipcSource, ctx);
    const sync = handlers.get('damndots:orchestrator-sync');
    const ev = {senderFrame: {url: 'app://-/index.html'}, sender: {id: 1, once() {}}};

    sync(ev, {modes: {'draft:new': 'swarm'}, scope: 'draft:new', scopeMode: 'swarm', scopes: {'draft:new': 'swarm'}, focused: true});
    sync(ev, {modes: {'draft:new': 'swarm'}, scope: 'new-thread-1', scopeMode: 'off', scopes: {}, focused: true});

    assert.equal(g.__dotsOrchState.draftTransition?.scopeId, 'new-thread-1');
    assert.equal(g.__dotsOrchState.draftTransition?.mode, 'swarm');
    assert.equal(Object.prototype.hasOwnProperty.call(g.__dotsOrchState.viewScopes, 'new-thread-1'), false);

    // Once the thread mode is explicitly saved, draftTransition clears.
    sync(ev, {modes: {'draft:new': 'swarm', 'new-thread-1': 'swarm'}, scope: 'new-thread-1', scopeMode: 'swarm', scopes: {'new-thread-1': 'swarm'}, focused: true});
    assert.equal(g.__dotsOrchState.draftTransition, null);
    assert.equal(g.__dotsOrchState.viewScopes['new-thread-1'], 'swarm');

    // An intermediate non-draft sync frame between draft:new and the new thread still preserves draftTransition.
    sync(ev, {modes: {'draft:new': 'lead', 'other-chat': 'off'}, scope: 'draft:new', scopeMode: 'lead', scopes: {'draft:new': 'lead'}, focused: true});
    sync(ev, {modes: {'draft:new': 'lead', 'other-chat': 'off'}, scope: 'other-chat', scopeMode: 'off', scopes: {'other-chat': 'off'}, focused: true});
    sync(ev, {modes: {'draft:new': 'lead', 'other-chat': 'off'}, scope: 'new-thread-2', scopeMode: 'off', scopes: {}, focused: true});
    assert.equal(g.__dotsOrchState.draftTransition?.scopeId, 'new-thread-2');
    assert.equal(g.__dotsOrchState.draftTransition?.mode, 'lead');
    assert.equal(g.__dotsOrchState.draftTransitions['new-thread-2']?.mode, 'lead');
  } finally {
    fs.rmSync(tmpHome, {recursive: true, force: true});
  }
});

test('brand-new local chat preserves draft Lead even when user navigated away or draftTransition was missed, while unhydrated/subagent threads stay isolated', () => {
  const now = Date.now();
  // Case 1: User picked Lead in draft:new, submitted, and switched away during slow startup (no draftTransition, view is another chat).
  const s1 = {
    modes: {'draft:new': 'lead', 'other-chat': 'off'},
    pending: {mode: 'lead', at: now - 20000},
    defaultMode: 'off',
    claims: {},
    consumedAt: now - 3600000,
    scope: 'other-chat',
    scopeMode: 'off',
    viewScopes: {'other-chat': 'off'},
    draftTransition: null,
    notes: {'draft:new': '\n[ALT AJAN MODELİ — LEAD]'},
    defaultNote: ''
  };
  const ctx1 = vm.createContext({globalThis: {__dotsOrchState: s1}, CODEX_ORCH_TEXT: {lead: '[ORKESTRATÖR MODU: LEAD', swarm: '[ORKESTRATÖR MODU: SWARM'}, CODEX_ORCH_OFF: '[ORCHESTRATOR OFF', CODEX_ORCH_OFF_ULTRA: '[ORCHESTRATOR OFF + ULTRA', Date, Object, Array, Number, String, Math});
  vm.runInContext(mainSource, ctx1);
  const freshConv = {resumeState: 'resumed', parentThreadId: null, attachedToThreadId: null, turnHistory: {islands: [{entries: [{value: 'k1'}], olderBoundary: {status: 'exhausted'}}], entitiesByKey: {k1: {turnId: null, status: 'inProgress'}}}};
  const out1 = ctx1.codexOrchestratorTurn(turn('brand-new-lead', 'composer'), null, 'high', freshConv).additionalContext.codex_orchestrator.value;
  assert.match(out1, /^\[ORKESTRATÖR MODU: LEAD/);
  assert.match(out1, /\[ALT AJAN MODELİ — LEAD\]/);
  assert.equal(s1.claims['brand-new-lead'], 'lead');
  assert.equal(s1.draftClaims['brand-new-lead'], true);
  assert.equal(s1.consumedAt, now - 20000);

  // Case 2: Second brand-new chat after pending was already consumed still honors modes['draft:new'].
  const out2 = ctx1.codexOrchestratorTurn(turn('brand-new-lead-2', 'composer'), null, 'high', freshConv).additionalContext.codex_orchestrator.value;
  assert.match(out2, /^\[ORKESTRATÖR MODU: LEAD/);
  assert.equal(s1.claims['brand-new-lead-2'], 'lead');

  // Case 3: Unhydrated existing chat (needs_resume or non-exhausted olderBoundary) must NOT steal draft:new.
  const unhydrated = {resumeState: 'needs_resume', turns: []};
  const out3 = ctx1.codexOrchestratorTurn(turn('old-unhydrated', 'composer'), null, 'high', unhydrated).additionalContext.codex_orchestrator.value;
  assert.match(out3, /^\[ORCHESTRATOR OFF/);

  const paginated = {resumeState: 'resumed', turnHistory: {islands: [{entries: [], olderBoundary: {status: 'has_more'}}], entitiesByKey: {}}};
  const out4 = ctx1.codexOrchestratorTurn(turn('old-paginated', 'composer'), null, 'high', paginated).additionalContext.codex_orchestrator.value;
  assert.match(out4, /^\[ORCHESTRATOR OFF/);

  // Case 4: Subagent or side-attached thread must NOT steal draft:new.
  const subConv = {resumeState: 'resumed', parentThreadId: 'brand-new-lead', turns: []};
  const out5 = ctx1.codexOrchestratorTurn(turn('subagent-thread', 'composer'), null, 'high', subConv).additionalContext.codex_orchestrator.value;
  assert.match(out5, /^\[ORCHESTRATOR OFF/);
});

test('codexOrchestratorSet updates __codexFocusedScope for the selected composer', () => {
  const {context, index} = fixture('off');
  context.codexOrchestratorSet(index('lead'), 'draft:new');
  assert.equal(context.window.__codexFocusedScope, 'draft:new');
});

