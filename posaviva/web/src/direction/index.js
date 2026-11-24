// Entry point of the "direction" module — Regia (Phase B): direction BETWEEN characters for a
// comic artist. Toolbar group "Regia" (after Posa), one tool 'direction' whose panel hosts five
// sections, each in its own file (owned by its own author):
//   dialogue.js      Dialogo       (D11 Collega sguardi, D13 Scambia battuta: speaking / listening faces, visemes)
//   shots.js         Inquadrature  (D12 Campo / Controcampo with the 180° rule)
//   interactions.js  Gesti         (D14 gestures between two people)
//   acting.js        Recitazione   (D15 acting beats, Tre varianti)
//   blocking.js      Posti         (D16 top-down blocking map: marks)
// This file is the shared foundation: the pair, the helpers, state, undo, menu and voice hooks.
//
// =============================================================================================
/**
 * app.direction — CONTRACT for the section files (each gets it as `dir` in install(app, dir)).
 * Characters are Character objects (app.characters); "visible" = not hidden in Personaggi.
 * Points are THREE.Vector3 (world, meters, Y up). Angles in radians unless noted.
 *
 * Sections
 *   registerSection({id, label, icon, order, solo?, title?, build(el, ctx), menu?(ch, info)})
 *       build(el, ctx) runs the first time the section is shown; ctx = {app, shell, dir, section,
 *       few() (true while fewer than two visible characters)}. It may return {onShow(), onHide(),
 *       onPair(a, b), refresh()}: onShow / onHide follow the panel and the tabs, onPair runs on
 *       every pair change once built. solo: the section also works with ONE character (shown
 *       under the empty state). menu(ch, {x, y, others}) -> item | item[] | null adds tiles to the
 *       "Regia" row of the long-press character menu: item {id, label, icon, hint?, order?,
 *       disabled?, onClick}; the menu closes before onClick (open a chooser at the same x, y).
 *       Sections without `solo` get no tiles for a character with nobody else in the scene.
 *   openSection(id) -> bool           opens the Regia panel on that section
 *   activeSection                      id of the section shown (null when the panel is closed)
 *   sections()                         registered sections, in order
 *
 * The pair (A = who acts, B = with whom)
 *   pair() -> [a, b]                   a = the selected character (else the first visible one),
 *                                      b = the partner last chosen for a, else the nearest other
 *                                      visible character; null when missing
 *   setPair(a, b)                      selects a and remembers b as a's partner (and a as b's);
 *                                      call it (or choosePartner) before acting on a pair so the
 *                                      pair stays the one you directed. Saved with the scene.
 *   onPairChange(fn(a, b)) -> off()    after selection / characters / load / setPair changes
 *   choosePartner(anchor, {x, y, title = 'Con chi?', subtitle, remember = true, exclude, ask = 'auto'})
 *       -> Promise<character|null>     stage menu at (x, y) listing the other visible characters
 *                                      (nearest first, distance shown, current partner checked);
 *                                      the choice becomes the pair unless remember is false. With
 *                                      one other person it resolves to it at once (ask: 'always'
 *                                      shows the menu anyway); with nobody, a toast offers Aggiungi
 *   chooseCharacter({x, y, title, subtitle, current, exclude}) -> Promise<character|null>
 *   people() -> visible characters     byId(id) -> character | null
 *   addCharacter()                     opens Personaggi › Aggiungi (the empty state's button)
 *
 * Reading bodies (fresh matrices, any body type / scale, seated or standing)
 *   eyesWorld(ch, out?)  headWorld(ch, out?)  chestWorld(ch, out?)  pelvisWorld(ch, out?)  -> Vector3
 *   forward(ch, {part = 'body'|'chest'|'head'|'root', flat = true}, out?) -> unit Vector3
 *   distance(a, b) -> m (horizontal, hips to hips)
 *   axis(a, b) -> {a, b (eyes), mid, groundA, groundB, dir (A->B), normal (A's left), length,
 *                  side(point) -> -1|0|1, cameraSide}   line of action for the 180° rule
 *   isStanding(ch), isSeated(ch), isReclined(ch) (lying), groundAt(x, z) (terrain / exterior pieces / 0)
 *   freeSpot(ch, worldPos) -> {position, exact} | null    nearest free standing spot (no move)
 *
 * Staging (each call = ONE undo step labelled as given, nested calls merge into the caller's)
 *   turnToward(ch, target, {amount = 1, body = 'chest', square = false, eyes = true, label = 'guarda', commit = true})
 *       -> {yaw, pitch, body, chest, head, eyes (deg), reached, mode}
 *       target: a character (its eyes), Vector3 or [x, y, z]. Natural split: the eyes lead and
 *       keep a part of the turn (<= 14°), head + neck take the rest within their limits (neck
 *       60 %), the torso follows a share of big turns (abdomen + chest, 'chest' / 'full'), 'full'
 *       also turns the whole body on the ground about the hips when standing (up to 20° left to
 *       the torso, none with square). amount 0..1 scales the body part (0 = only a glance).
 *       body: 'eyes' | 'head' | 'chest' | 'full'. A seated / kneeling character never spins:
 *       'full' acts as 'chest'; a lying one only turns the head. The eyes end on the target
 *       (app.face.setLookAtPoint: a fixed point).
 *   faceEachOther(a, b, {body = 'full', amount = 1, label}) -> {a, b} turn results
 *       standing people square up to each other on the spot; then heads and eyes meet.
 *   placeAt(ch, worldPos, yaw?, {check = true, label}) -> {position, rotationY, exact, released} | null
 *       feet on the ground there; a spot taken by furniture / walls / people gives the nearest
 *       free one (exact false); floor contacts travel, unreachable contacts are let go.
 *   turnBody(ch, angle, {label}) -> released effectors   whole-body turn about the hips
 *
 * Undo, state, errors
 *   step(label, fn) -> fn()            sync: fn as one undo step (module commits inside are held)
 *   batch(label, fn) -> Promise        async (app.history.batch)
 *   act(label, fn, {toast = true}) -> Promise<result | false>   a user action: one step; if fn
 *                                      throws, the step is rolled back (no undo entry left) and
 *                                      a dir.fail() message is shown as a warning toast. An act
 *                                      inside another (a voice command running your action) joins
 *                                      the outer step; its errors go to the outer act
 *   fail(message)                      throws an error whose Italian message act() / voice show
 *   preview(fn) -> fn()                a pose tried out and put back at once (take thumbnails): while
 *                                      `previewing` is true, live re-aims (gaze links) and other
 *                                      listeners of character events must do nothing
 *   registerState(key, {save() -> json | undefined, load(json | undefined)})
 *       per-section scene state: app.serialize().scene.direction = {v: 1, partners: {id: id},
 *       sections: {key: save()}}. load runs after a load / undo / redo once the characters exist
 *       (undefined = reset to defaults). Reference characters by ch.id and resolve with byId().
 *       State changes made outside a step are saved by the next commit: call app.commit(label)
 *       (or work inside step / act) when the user changes something.
 *
 * Stage and hooks
 *   addOverlay(fn(g, project)) -> off()  2D drawing over the view after each rendered frame
 *                                      (g: CanvasRenderingContext2D in client px; project(world
 *                                      Vector3) -> {x, y} | null). Never exported, skipped in
 *                                      Vista pulita. Add it while your section is visible, remove
 *                                      it in onHide. (The Regia panel itself marks the pair on
 *                                      the floor while it is open: A violet, B teal.)
 *   registerVoice({id, match(text, ctx), run(match, ctx), priority = 0}) -> off()
 *       offline voice commands (voice/engine.js: after the object actions, before the scene
 *       parser and the cloud). ctx = {app, dir, text, s (normalized), people, selected, pair,
 *       norm(t), findPeople(t?) -> characters named, in order}. run is one undo step
 *       ('comando vocale'); return an Italian string of what was done, {done, failed}, or throw
 *       dir.fail('…'). Matchers must be specific (two characters, a verb of yours) and fast.
 *   voiceMatch(text) / voiceRun(match)  used by the voice engine
 *   ui.placeholder({icon, title, text, items, badge}), ui.meters(m)   small UI helpers
 *
 * EXTENSION POINTS for the section authors are marked "EXTENSION" in the section files.
 * CSS: each section keeps its styles in its own file (direction/<id>.css imported by the
 * section file), class prefix .pv-dir-<id>-; touch targets >= 44 px, Italian labels.
 */
// =============================================================================================
import './direction.css';
import * as THREE from 'three';
import { stageMenu, toast, haptic } from '../ui/kit.js';
import * as G from './helpers.js';
import { DirectionPanel, placeholder, meters } from './panel.js';
import { createVoice } from './voice.js';
import * as dialogue from './dialogue.js';
import * as shots from './shots.js';
import * as interactions from './interactions.js';
import * as acting from './acting.js';
import * as blocking from './blocking.js';

/** section files, installed in this order (their `order` sorts the tabs) */
const SECTION_FILES = [dialogue, shots, interactions, acting, blocking];

class DirectionError extends Error {
  constructor(message) { super(message); this.direction = true; }
}

export function create(app, shell) {
  const sections = [];
  const pairFns = new Set();
  const states = new Map(); // key -> {save, load}
  const overlays = new Set();
  /** ch.id -> partner ch.id (remembered choices; saved with the scene) */
  let partners = new Map();
  let lastPair = [null, null];
  let pending; // scene JSON waiting for the characters (deserializeScene -> 'loaded')
  let gotScene = false;
  let acting = 0; // depth of act(): an act inside another one (a voice command running a section action) merges into it

  const people = () => app.characters.filter((c) => c.root.visible);
  const byId = (id) => (id ? app.characters.find((c) => c.id === id) || null : null);
  const isChar = (c) => !!c && app.characters.includes(c);

  // ------------------------------------------------------------------ pair
  /** the other character nearest to a (placements: cheap enough for every frame of the pair marks) */
  function nearest(a, list) {
    let best = null, bd = Infinity;
    const p = a.root.position;
    for (const c of list) {
      if (c === a) continue;
      const d = Math.hypot(c.root.position.x - p.x, c.root.position.z - p.z);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }
  function pair() {
    const ppl = people();
    let a = app.selection.character;
    if (!a || !ppl.includes(a)) a = ppl[0] || null;
    if (!a) return [null, null];
    let b = byId(partners.get(a.id));
    if (!b || b === a || !ppl.includes(b)) b = nearest(a, ppl);
    return [a, b];
  }
  function checkPair() {
    const p = pair();
    if (p[0] === lastPair[0] && p[1] === lastPair[1]) return;
    lastPair = p;
    for (const fn of pairFns) { try { fn(p[0], p[1]); } catch (e) { console.error('[direction] onPairChange', e); } }
    for (const s of sections) if (s._ctrl?.onPair) { try { s._ctrl.onPair(p[0], p[1]); } catch (e) { console.error(`[direction] ${s.id}.onPair`, e); } }
    panel.refresh();
    app.invalidate();
  }
  let pairRaf = 0;
  const checkPairSoon = () => { if (!pairRaf) pairRaf = requestAnimationFrame(() => { pairRaf = 0; checkPair(); }); };
  function setPair(a, b) {
    if (!isChar(a)) return false;
    if (isChar(b) && b !== a) { partners.set(a.id, b.id); partners.set(b.id, a.id); }
    if (app.selection.character !== a) app.select(a, null);
    checkPair();
    panel.refresh();
    return true;
  }

  // ------------------------------------------------------------------ choosers
  function chooseCharacter({ x, y, title = 'Chi?', subtitle, current = null, exclude = [], from = null } = {}) {
    const ex = new Set(exclude || []);
    const list = people().filter((c) => !ex.has(c));
    if (!list.length) return Promise.resolve(null);
    const ref = from && isChar(from) ? from : null;
    const items = list
      .map((c) => ({ c, d: ref ? G.distance(ref, c) : null }))
      .sort((p, q) => (p.d ?? 0) - (q.d ?? 0))
      .map(({ c, d }) => ({ id: c.id, label: c.name, icon: 'user', hint: d !== null ? 'a ' + meters(d) : undefined, checkable: true, checked: c === current }));
    const m = stageMenu(items, { x, y, title, subtitle, width: 264 });
    return m.result.then((id) => byId(id));
  }
  async function choosePartner(anchor, { x, y, title = 'Con chi?', subtitle, remember = true, exclude = [], ask = 'auto' } = {}) {
    const a = isChar(anchor) ? anchor : pair()[0];
    if (!a) return null;
    const others = people().filter((c) => c !== a && !(exclude || []).includes(c));
    if (!others.length) {
      toast('Serve un altro personaggio in scena', { kind: 'info', action: { label: 'Aggiungi', onClick: () => addCharacter() } });
      return null;
    }
    // only one other person: nothing to choose (ask 'always' still shows the menu)
    if (others.length === 1 && ask !== 'always') {
      if (remember) setPair(a, others[0]);
      return others[0];
    }
    const cur = byId(partners.get(a.id)) || nearest(a, people());
    const c = await chooseCharacter({ x, y, title, subtitle: subtitle ?? a.name, current: cur, exclude: [a, ...(exclude || [])], from: a });
    if (c && remember) setPair(a, c);
    return c;
  }
  function addCharacter() {
    const ui = app.modules.ui;
    if (ui?.openPeople) ui.openPeople({ add: true });
    else shell.openTool('people');
  }

  // ------------------------------------------------------------------ undo
  function step(label, fn, { commit = true } = {}) {
    const release = app.history.hold();
    try { return fn(); } finally { release(commit ? label : false); }
  }
  const batch = (label, fn) => app.history.batch(label, fn);
  const fail = (message) => { throw new DirectionError(message); };
  /** a pose tried out and put back at once (a take thumbnail): live re-aims and link bookkeeping
   * of the other sections stay out of it (read dir.previewing in their event listeners) */
  let previewing = 0;
  function preview(fn) {
    previewing++;
    try { return fn(); } finally { previewing--; }
  }
  /** a user action: one step, rolled back (no trace) when it throws; nested acts join the outer one */
  async function act(label, fn, { toast: showToast = true, rethrow = false } = {}) {
    if (acting > 0) {
      // inside another act (same step): errors go to the outer one, which rolls back and reports
      const r = await app.history.batch(label, fn);
      return r === undefined ? true : r;
    }
    acting++;
    const H = app.history, top0 = H.stack?.[H.index];
    try {
      const r = await app.history.batch(label, fn);
      app.invalidate();
      return r === undefined ? true : r;
    } catch (e) {
      if (Array.isArray(H.stack) && H.stack[H.index] !== top0) {
        try { H.undo(); if (H.stack[H.index] === top0) { H.stack.length = H.index + 1; H._emit?.(); } } catch (e2) { console.warn('[direction] rollback', e2); }
      }
      if (rethrow) throw e;
      if (e?.direction) { if (showToast) { toast(e.message, { kind: 'warning' }); haptic('warning'); } }
      else { console.error('[direction]', label, e); if (showToast) toast('Azione non riuscita', { kind: 'error' }); }
      app.invalidate();
      return false;
    } finally { acting--; }
  }

  // ------------------------------------------------------------------ staging (one step each)
  function turnToward(ch, target, opts = {}) {
    if (!isChar(ch)) return null;
    const T = G.targetPoint(target === ch ? null : target);
    if (!T) return null;
    return step(opts.label || 'guarda', () => G.turnTowardPoint(app, ch, T, opts), opts);
  }
  function faceEachOther(a, b, { body = 'full', amount = 1, label = 'uno di fronte all’altro', commit = true } = {}) {
    if (!isChar(a) || !isChar(b) || a === b) return null;
    return step(label, () => {
      // first the bodies (each one's hips toward the other's), then heads and eyes
      if (body === 'full') {
        for (const [p, q] of [[a, b], [b, a]]) {
          if (!G.isStanding(p)) continue;
          const F = G.forward(p), P = G.pelvisWorld(p), Q = G.pelvisWorld(q);
          const yaw = G.yawBetween(F, new THREE.Vector3(Q.x - P.x, 0, Q.z - P.z)) * amount;
          if (Math.abs(yaw) > 0.5 * G.D2R) G.turnBody(app, p, yaw);
        }
      }
      const look = body === 'full' ? 'head' : body;
      const ra = G.turnTowardPoint(app, a, G.eyesWorld(b), { amount, body: look });
      const rb = G.turnTowardPoint(app, b, G.eyesWorld(a), { amount, body: look });
      return { a: ra, b: rb };
    }, { commit });
  }
  function placeAt(ch, worldPos, yaw = null, { check = true, label = 'posto', commit = true } = {}) {
    if (!isChar(ch)) return null;
    const P = G.targetPoint(worldPos);
    if (!P) return null;
    return step(label, () => G.placeAt(app, ch, P, yaw, { check }), { commit });
  }
  function turnBody(ch, angle, { label = 'ruota personaggio', commit = true } = {}) {
    if (!isChar(ch)) return [];
    return step(label, () => G.turnBody(app, ch, angle), { commit });
  }

  // ------------------------------------------------------------------ overlay (pair marks + sections)
  // drawn on the pose module's 2D overlay canvas (contact markers): never in exports, nothing in
  // Vista pulita
  const deco = (g, project) => {
    if (shell.cleanView) return;
    for (const fn of overlays) { try { fn(g, project); } catch (e) { console.warn('[direction] overlay', e); } }
  };
  function syncDeco() {
    const set = app.posing?.contacts?.decorators;
    if (!set) return;
    if (overlays.size) set.add(deco); else set.delete(deco);
    app.invalidate();
  }
  function addOverlay(fn) {
    if (typeof fn !== 'function') return () => {};
    overlays.add(fn); syncDeco();
    return () => { overlays.delete(fn); syncDeco(); };
  }
  // the pair on the floor while the Regia panel is open: a ring under each (A violet, B teal)
  // and a dashed line between them
  const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _ca = { x: 0, y: 0 }, _cb = { x: 0, y: 0 };
  function drawPair(g, project) {
    const [a, b] = pair();
    if (!a || !b) return;
    // ring under ch; its center (client px) in `c`; false when behind the camera
    const ring = (ch, color, c) => {
      // (after a render the bones' world matrices are current: no refresh per frame)
      const P = _p.setFromMatrixPosition(ch.bones[0].matrixWorld);
      const y = ch.root.position.y + 0.005, r = 0.3 * (ch.root.scale.y || 1);
      g.beginPath();
      for (let j = 0; j <= 28; j++) {
        const t = (j / 28) * Math.PI * 2;
        const o = project(_q.set(P.x + Math.cos(t) * r, y, P.z + Math.sin(t) * r));
        if (!o) return false;
        if (j) g.lineTo(o.x, o.y); else g.moveTo(o.x, o.y);
      }
      g.lineWidth = 2.5; g.strokeStyle = color; g.setLineDash([]); g.stroke();
      const o = project(_q.set(P.x, y, P.z));
      if (!o) return false;
      c.x = o.x; c.y = o.y;
      return true;
    };
    g.save();
    const okA = ring(a, '#a89dff', _ca), okB = ring(b, '#4fd1c5', _cb);
    if (okA && okB) {
      g.beginPath(); g.moveTo(_ca.x, _ca.y); g.lineTo(_cb.x, _cb.y);
      g.lineWidth = 2; g.strokeStyle = 'rgba(255,255,255,.55)'; g.setLineDash([6, 6]); g.stroke();
    }
    g.restore();
  }
  let offPairDeco = null;

  // ------------------------------------------------------------------ state
  function registerState(key, io) {
    if (!key || !io || typeof io.save !== 'function' || typeof io.load !== 'function') throw new Error('registerState(key, {save, load})');
    states.set(String(key), io);
    return () => states.delete(String(key));
  }
  function serializeScene() {
    const out = { v: 1 };
    const p = {};
    for (const [k, v] of [...partners].sort((x, y) => (x[0] < y[0] ? -1 : 1))) if (byId(k) && byId(v)) p[k] = v;
    if (Object.keys(p).length) out.partners = p;
    const sec = {};
    for (const [k, io] of states) {
      try { const v = io.save(); if (v !== undefined) sec[k] = v; } catch (e) { console.error(`[direction] state ${k}.save failed`, e); }
    }
    if (Object.keys(sec).length) out.sections = sec;
    return out;
  }
  function applyScene(data) {
    const d = data && typeof data === 'object' && data.v === 1 ? data : {};
    partners = new Map(Object.entries(d.partners || {}).filter(([k, v]) => typeof k === 'string' && typeof v === 'string'));
    for (const [k, io] of states) {
      try { io.load(d.sections ? d.sections[k] : undefined); } catch (e) { console.error(`[direction] state ${k}.load failed`, e); }
    }
    checkPair();
    panel.refresh();
  }

  // ------------------------------------------------------------------ voice + menu
  const voice = createVoice({ app, get dir() { return api; }, people, act });
  function menuItems(ch, { x, y }) {
    const others = people().filter((c) => c !== ch);
    const out = [];
    for (const s of sections) {
      if (!s.menu || (!s.solo && !others.length)) continue;
      let r = null;
      try { r = s.menu(ch, { x, y, others }); } catch (e) { console.warn(`[direction] ${s.id}.menu`, e); }
      for (const it of Array.isArray(r) ? r : [r]) if (it && it.label) out.push({ order: s.order, ...it });
    }
    return out;
  }

  // ------------------------------------------------------------------ panel / sections
  const panel = new DirectionPanel({
    app, shell, people, addCharacter,
    get dir() { return api; },
    sections: () => sections,
    sectionCtx: (section) => ({ app, shell, dir: api, section, few: () => people().length < 2 }),
    onPanel: (open) => {
      if (open && !offPairDeco) offPairDeco = addOverlay(drawPair);
      else if (!open && offPairDeco) { offPairDeco(); offPairDeco = null; }
    },
  });
  function registerSection(def) {
    if (!def || !def.id || typeof def.build !== 'function') throw new Error('registerSection({id, label, build})');
    if (sections.some((s) => s.id === def.id)) throw new Error(`section ${def.id} already registered`);
    const s = { order: (sections.length + 1) * 10, icon: 'clapper', solo: false, ...def, _el: null, _ctrl: null };
    sections.push(s);
    sections.sort((p, q) => p.order - q.order);
    panel.refresh();
    return s;
  }
  function openSection(id) {
    if (!sections.some((s) => s.id === id)) return false;
    panel.wanted = id;
    shell.openTool('direction');
    panel.select(id);
    return true;
  }

  const api = {
    // sections and panel
    registerSection, openSection, sections: () => sections.slice(),
    get activeSection() { return panel.visible ? panel.active : null; },
    // pair
    pair, setPair, onPairChange(fn) { pairFns.add(fn); return () => pairFns.delete(fn); },
    choosePartner, chooseCharacter, people, byId, addCharacter,
    // reading bodies
    eyesWorld: (ch, out) => G.eyesWorld(ch, out), headWorld: (ch, out) => G.headWorld(ch, out),
    chestWorld: (ch, out) => G.chestWorld(ch, out), pelvisWorld: (ch, out) => G.pelvisWorld(ch, out),
    forward: (ch, opts, out) => G.forward(ch, opts, out), distance: (a, b) => G.distance(a, b),
    axis: (a, b) => G.axis(app, a, b), isStanding: (ch) => G.isStanding(ch), isSeated: (ch) => G.isSeated(ch), isReclined: (ch) => G.isReclined(ch),
    groundAt: (x, z) => G.groundAt(app, x, z), freeSpot: (ch, p) => G.freeSpot(app, ch, G.targetPoint(p)),
    yawBetween: G.yawBetween, pitchOf: G.pitchOf,
    // staging
    turnToward, faceEachOther, placeAt, turnBody,
    // undo, state, errors
    step, batch, act, fail, registerState, preview,
    get previewing() { return previewing > 0; },
    // stage and hooks
    addOverlay,
    registerVoice: (hook) => voice.register(hook),
    voiceMatch: (text) => voice.match(text),
    voiceRun: (m) => voice.run(m),
    ui: { placeholder, meters },
  };
  app.direction = api;

  shell.registerTool({
    id: 'direction', group: 'direction', label: 'Regia', icon: 'clapper', order: 5, title: 'Regia',
    build: (el) => panel.build(el),
  });

  // the five sections (each file owns its section; a failing one never stops the others)
  for (const f of SECTION_FILES) {
    try { f.install(app, api); } catch (e) { console.error('[direction] section install failed', e); }
  }

  // "Regia" row of the long-press character menu, filled by the sections
  app.posing?.addCharacterMenuItems?.((ch, info) => menuItems(ch, info), { group: 'Regia', order: 10 });

  // pair changes
  app.addEventListener('selection', checkPairSoon);
  app.addEventListener('characters', checkPairSoon);
  app.addEventListener('loaded', () => {
    // after a load / undo / redo: the characters exist now; a scene without Regia data resets it
    const d = gotScene ? pending : undefined;
    pending = undefined; gotScene = false;
    applyScene(d);
  });
  const onVis = () => { checkPairSoon(); panel.refresh(); };

  return {
    serializeScene,
    deserializeScene(obj) { pending = obj; gotScene = true; },
    onCharacterAdded(ch) { ch.addEventListener('visibility', onVis); checkPairSoon(); },
    onCharacterRemoved(ch) {
      ch.removeEventListener('visibility', onVis);
      // its remembered pairings go (an undo brings them back with the scene state)
      if (!app.history.restoring) for (const [k, v] of [...partners]) if (k === ch.id || v === ch.id) partners.delete(k);
      checkPairSoon();
    },
  };
}
