import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const uiSource = fs.readFileSync(new URL('../desktop-features/orchestrator-ui.js', import.meta.url), 'utf8');
const fnStart = uiSource.indexOf('function codexOrchSweepMetrics(');
const fnEnd = uiSource.indexOf('function codexOrchestratorEnsureNative(', fnStart);
assert.ok(fnStart >= 0 && fnEnd > fnStart, 'codexOrchNextColorState definition missing');
const ctx = vm.createContext({ Array, Math, Object });
vm.runInContext(uiSource.slice(fnStart, fnEnd), ctx);
const nextState = ctx.codexOrchNextColorState;

const MODES = [
  ['off', 'Kapalı', 'Mesajlar normal gider', 'rgb(120, 120, 116)'],
  ['plan', 'Plan', 'Planlar', '#22C55E'],
  ['subagents', 'Alt Ajanlar', 'Paylaşır', '#EAB308'],
  ['lead', 'Lead', 'Uygular', '#EF4444'],
  ['swarm', 'Swarm', 'Paralel', '#A855F7'],
];

test('initial open paints settled mode color without starting a sweep', () => {
  const s = nextState(null, 2, MODES, { ready: false, reduced: false, dragging: false });
  assert.equal(s.fromColor, '#EAB308');
  assert.equal(s.toColor, '#EAB308');
  assert.equal(s.maxColor, '#A855F7');
  assert.equal(s.wave, '');
  assert.equal(s.visLeft, '44%');
  assert.equal(s.settled, true);
  const same = nextState(s, 2, MODES, { ready: true, reduced: false, dragging: false });
  assert.equal(same, s);
});

test('switching between active modes uses calm Ultra-paced sweep scaled to each mode visible bar slice', () => {
  const s0 = nextState(null, 1, MODES, { ready: true, reduced: false, dragging: false });
  const s1 = nextState(s0, 2, MODES, { ready: true, reduced: false, dragging: false });
  assert.equal(s1.fromColor, '#22C55E');
  assert.equal(s1.toColor, '#EAB308');
  assert.equal(s1.wave, 'a');
  assert.equal(s1.baseDuration, '0s');
  assert.equal(s1.sweepDuration, '1.8s');
  assert.equal(s1.visLeft, '44%');
  assert.equal(s1.settled, false);

  // Interrupting mid-sweep while dragging keeps a calm base glide (.65s) and 1.15s sweep
  const s2 = nextState(s1, 3, MODES, { ready: true, reduced: false, dragging: true });
  assert.equal(s2.fromColor, '#EAB308');
  assert.equal(s2.toColor, '#EF4444');
  assert.equal(s2.wave, 'b');
  assert.equal(s2.baseDuration, '.65s');
  assert.equal(s2.sweepDuration, '1.15s');
  assert.equal(s2.visLeft, '22%');
  assert.equal(s2.settled, false);
});

test('entering and leaving max mode preserves previous color, never snaps mid-sweep, and pins maxColor for exit fade', () => {
  const sub = nextState(null, 2, MODES, { ready: true, reduced: false, dragging: false });
  const toMax = nextState(sub, 4, MODES, { ready: true, reduced: false, dragging: false });
  assert.equal(toMax.fromColor, '#EAB308');
  assert.equal(toMax.toColor, '#EAB308');
  assert.equal(toMax.maxColor, '#A855F7');
  assert.equal(toMax.wave, '');

  // Scrubbing into Swarm mid-sweep preserves the active underlying wave instead of snapping
  const midSweep = nextState(sub, 3, MODES, { ready: true, reduced: false, dragging: true });
  const scrubToMax = nextState(midSweep, 4, MODES, { ready: true, reduced: false, dragging: true });
  assert.equal(scrubToMax.wave, midSweep.wave);
  assert.equal(scrubToMax.fromColor, midSweep.fromColor);
  assert.equal(scrubToMax.toColor, midSweep.toColor);

  // Leaving Swarm -> Plan keeps maxColor purple for exiting MaxEffects while sweeping green calmly over purple
  const leaveMax = nextState(toMax, 1, MODES, { ready: true, reduced: false, dragging: false });
  assert.equal(leaveMax.maxColor, '#A855F7');
  assert.equal(leaveMax.fromColor, '#A855F7');
  assert.equal(leaveMax.toColor, '#22C55E');
  assert.equal(leaveMax.wave, 'a');
  assert.equal(leaveMax.sweepDuration, '1.8s');
  assert.equal(leaveMax.visLeft, '66%');
});

test('opening from Off emerges cleanly and reduced motion disables sweeps', () => {
  const off = nextState(null, 0, MODES, { ready: true, reduced: false, dragging: false });
  const toPlan = nextState(off, 1, MODES, { ready: true, reduced: false, dragging: false });
  assert.equal(toPlan.fromColor, '#22C55E');
  assert.equal(toPlan.toColor, '#22C55E');
  assert.equal(toPlan.wave, '');
  assert.equal(toPlan.settled, true);

  const reduced = nextState(toPlan, 2, MODES, { ready: true, reduced: true, dragging: false });
  assert.equal(reduced.fromColor, '#EAB308');
  assert.equal(reduced.toColor, '#EAB308');
  assert.equal(reduced.wave, '');
  assert.equal(reduced.settled, true);
});

test('injected accent & orchestrator animation CSS preserves theme accent, stays :has()-free, and guards reduced motion', () => {
  const cssStart = uiSource.indexOf('/* damndots theme accent for native model picker slider */');
  const cssEnd = uiSource.indexOf('/* damndots wheel control:', cssStart);
  assert.ok(cssStart >= 0 && cssEnd > cssStart, 'accent CSS block missing');
  let injected = '';
  const head = { appendChild(el) { injected = el.textContent; } };
  const doc = { getElementById: () => null, createElement: () => ({ id: '', textContent: '' }), head, documentElement: head };
  vm.runInContext(uiSource.slice(cssStart, cssEnd), vm.createContext({ document: doc }));
  assert.ok(injected.includes('[class*="Menu-"]{--blue-400:var(--codex-base-accent,#0285ff)'), 'theme accent rule preserved');
  assert.ok(!injected.includes(':has('), 'CSS must stay :has()-free');
  assert.ok(injected.includes('@property --damndots-orch-reveal'), '@property registered');
  assert.ok(injected.includes('damndots-orch-fill-reveal-a') && injected.includes('damndots-orch-fill-reveal-b'), 'a/b reveal keyframes present');
  assert.ok(injected.includes('[data-codex-native-orch-slider] [class*="MaxEffects-"]{z-index:2;}'), 'MaxEffects stays above sweep pseudo-element');
  assert.ok(injected.includes('[data-codex-orchestrator-title]'), 'header title color transition present');
  assert.ok(injected.includes('prefers-reduced-motion:reduce'), 'reduced motion media query present');
});
