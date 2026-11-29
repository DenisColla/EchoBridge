// Regia › Posti (D16) — "Segna posti": the set seen from above, and marks for the blocking.
//
// CONTRACT — this section owns:
//  - the top-down map (direction/blocking-map.js) in the panel: characters (disc, facing arrow,
//    name), furniture outlines, the room's walls, the camera and its view cone. Drag a disc to
//    move a person (feet on the ground; on release the nearest free spot: furniture, walls and
//    people avoided; a seated person stands up first), drag its arrow to turn it (a seated person
//    turns the torso and head), drag the camera to move it (it keeps its aim) or its target to
//    aim it. Every drag is ONE undo step.
//  - marks ("Segna posti"): tap the map to drop A, B, C…; drag a mark (or its arrow: the facing
//    for whoever goes there); tap a mark to send a person there (they walk there with
//    app.posing.approach and face the mark's arrow, else the others / the camera), or delete it.
//    "Segna i posti attuali" marks where everybody stands now. Marks are scene state
//    (scene.direction.sections.blocking), referenced by ch.id; API dir.marks (below) for later
//    per-vignette continuity.
//  - the marks on the stage floor while the section is visible (dir.addOverlay), its voice
//    commands ("Marco al posto A", "segna i posti", "cancella i segni"), its tile "Al posto…"
//    in the long-press character menu (when there are marks), its CSS direction/blocking.css.
import './blocking.css';
import * as THREE from 'three';
import { h, icon, toast, haptic, segmented, button, stageMenu } from '../ui/kit.js';
import { applyPosePreset } from '../pose/library.js';
import { BlockingMap } from './blocking-map.js';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const MODE_KEY = 'posaviva.direction.blocking.mode';
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const round = (v) => Math.round(v * 1000) / 1000;

export function install(app, dir) {
  /** marks: {id, label, x, z, yaw (rad, world: 0 = +Z) | null, who (ch.id) | null} */
  let marks = [];
  const fns = new Set();
  let ui = null, visible = false;
  const isChar = (c) => !!c && app.characters.includes(c);
  const changed = () => { for (const f of fns) { try { f(marks.slice()); } catch (e) { console.warn('[direction] marks listener', e); } } ui?.refresh(); app.invalidate(); };
  const byId = (id) => marks.find((m) => m.id === id) || null;
  const byLabel = (l) => marks.find((m) => m.label.toLowerCase() === String(l).toLowerCase()) || null;
  const nextLabel = () => {
    for (const L of LETTERS) if (!marks.some((m) => m.label === L)) return L;
    let i = 1;
    while (marks.some((m) => m.label === 'Z' + i)) i++;
    return 'Z' + i;
  };
  const newId = () => 'mk' + Math.random().toString(36).slice(2, 9);

  // ------------------------------------------------------------------ people on marks
  const holding = (ch) => (app.props?.props || []).some((p) => p.hold?.ch === ch);
  /** seated, kneeling or lying: up on the feet (relaxed standing pose; hands kept when holding something) */
  function standUp(ch) {
    if (dir.isStanding(ch)) return false;
    applyPosePreset(ch, 'relaxed', { keepHands: holding(ch) });
    ch.root.updateMatrixWorld(true);
    return true;
  }
  /** where someone arriving on m looks: its arrow, else the other people, else the camera */
  function facePoint(ch, m) {
    if (Number.isFinite(m.yaw)) return new THREE.Vector3(m.x + Math.sin(m.yaw) * 2, 0, m.z + Math.cos(m.yaw) * 2);
    const others = dir.people().filter((c) => c !== ch);
    if (others.length) {
      const c = new THREE.Vector3();
      for (const o of others) c.add(dir.pelvisWorld(o));
      c.divideScalar(others.length);
      if (Math.hypot(c.x - m.x, c.z - m.z) > 0.2) return c.setY(0);
    }
    const cam = app.camera.position;
    return new THREE.Vector3(cam.x, 0, cam.z);
  }
  /** sends ch to mark m (inside a step): walks there, faces the mark's direction; -> true */
  function sendTo(ch, m) {
    if (!isChar(ch) || !m) dir.fail('Posto non trovato');
    standUp(ch);
    const P = new THREE.Vector3(m.x, dir.groundAt(m.x, m.z), m.z);
    const F = facePoint(ch, m);
    let r = null;
    if (app.posing?.approach) r = app.posing.approach(ch, P, F, { exact: true, commit: false });
    else r = dir.placeAt(ch, P, Math.atan2(F.x - P.x, F.z - P.z), { commit: false });
    if (!r) dir.fail('Non c’è un posto libero lì');
    for (const o of marks) if (o.who === ch.id && o !== m) o.who = null;
    m.who = ch.id;
    const pos = r.position || P;
    return { ch, exact: Math.hypot(pos.x - m.x, pos.z - m.z) < 0.05 };
  }

  // ------------------------------------------------------------------ API (each call one undo step)
  const step = (label, fn) => { const r = dir.step(label, fn); changed(); return r; };
  /**
   * dir.marks — the blocking marks of the scene (Regia › Posti):
   *   list() -> [{id, label, x, z, yaw, who}]  get(id) / byLabel('A')
   *   add(x, z, {yaw, label, who}) -> mark      move(id, x, z)   setYaw(id, yaw | null)
   *   remove(id)   clear()   markCurrent(people?) -> marks where they stand now
   *   assign(ch, idOrLabel) -> Promise<bool>    walks there (one step 'al posto')
   *   onChange(fn(list)) -> off()      mapPoint(x, z) -> client px on the map (when shown) | null
   * Positions are world meters (x, z); yaw 0 = facing +Z; who = ch.id.
   */
  const api = {
    list: () => marks.map((m) => ({ ...m })),
    get: (id) => { const m = byId(id); return m ? { ...m } : null; },
    byLabel: (l) => { const m = byLabel(l); return m ? { ...m } : null; },
    add(x, z, { yaw = null, label = null, who = null } = {}) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
      const m = { id: newId(), label: label && !byLabel(label) ? String(label) : nextLabel(), x: round(x), z: round(z), yaw: Number.isFinite(yaw) ? round(yaw) : null, who: who || null };
      step('segna posto', () => { marks.push(m); });
      return { ...m };
    },
    move(id, x, z) { const m = byId(id); if (!m) return false; step('sposta posto', () => { m.x = round(x); m.z = round(z); }); return true; },
    setYaw(id, yaw) { const m = byId(id); if (!m) return false; step('orienta posto', () => { m.yaw = Number.isFinite(yaw) ? round(wrap(yaw)) : null; }); return true; },
    remove(id) { const m = byId(id); if (!m) return false; step('elimina posto', () => { marks = marks.filter((o) => o !== m); }); return true; },
    clear() { if (!marks.length) return false; step('cancella posti', () => { marks = []; }); return true; },
    markCurrent(list = dir.people()) {
      const out = [];
      step('segna i posti', () => {
        for (const ch of list) {
          if (!isChar(ch)) continue;
          const P = dir.pelvisWorld(ch), f = dir.forward(ch);
          // the same person already on a mark there: keep that one
          const old = marks.find((m) => m.who === ch.id);
          if (old && Math.hypot(old.x - P.x, old.z - P.z) < 0.15) { out.push(old); continue; }
          if (old) old.who = null;
          const m = { id: newId(), label: nextLabel(), x: round(P.x), z: round(P.z), yaw: round(Math.atan2(f.x, f.z)), who: ch.id };
          marks.push(m);
          out.push(m);
        }
      });
      return out.map((m) => ({ ...m }));
    },
    async assign(ch, idOrLabel) {
      const m = byId(idOrLabel) || byLabel(idOrLabel);
      if (!m) { toast('Posto non trovato', { kind: 'warning' }); return false; }
      const r = await dir.act('al posto', () => sendTo(ch, m));
      changed();
      if (r && !r.exact) toast(`Il posto ${m.label} era occupato: ${ch.name} si ferma accanto`, { kind: 'info' });
      return !!r;
    },
    onChange(fn) { fns.add(fn); return () => fns.delete(fn); },
    /** client px of world (x, z) on the map while Regia › Posti is shown, else null (guides, tests) */
    mapPoint(x, z) {
      const map = ui?.map;
      if (!visible || !map) return null;
      const r = map.canvas.getBoundingClientRect(), p = map.toMap(x, z);
      return { x: r.left + p.x, y: r.top + p.y };
    },
  };
  dir.marks = api;

  dir.registerState('blocking', {
    save() {
      if (!marks.length) return undefined;
      return { marks: marks.map((m) => ({ id: m.id, label: m.label, x: m.x, z: m.z, yaw: m.yaw, who: m.who && dir.byId(m.who) ? m.who : null })) };
    },
    load(s) {
      marks = [];
      for (const m of s?.marks || []) {
        if (!m || !Number.isFinite(m.x) || !Number.isFinite(m.z)) continue;
        marks.push({ id: String(m.id || newId()), label: String(m.label || nextLabel()), x: m.x, z: m.z, yaw: Number.isFinite(m.yaw) ? m.yaw : null, who: typeof m.who === 'string' ? m.who : null });
      }
      changed();
    },
  });

  // ------------------------------------------------------------------ drags on the map (one undo step each)
  let drag = null;
  const rig = () => app.sceneTools?.camera || null;
  /** applies the newest finger position once per frame */
  function pump() {
    if (!drag || drag.raf) return;
    drag.raf = requestAnimationFrame(() => { if (!drag) return; drag.raf = 0; drag.apply?.(); });
  }
  function begin(kind, extra) {
    if (drag) finish(false);
    drag = { kind, release: app.history.hold(), raf: 0, ...extra };
  }
  function finish(ok = true, label = null) {
    const d = drag;
    if (!d) return;
    drag = null;
    cancelAnimationFrame(d.raf);
    try { if (ok) d.apply?.(); d.done?.(); } catch (e) { console.warn('[direction] blocking drag', e); }
    d.release(label || d.label || false);
    changed();
  }

  const cbs = {
    moveChar(ch, x, z, phase, cancelled) {
      if (phase === 'start') {
        const P = dir.pelvisWorld(ch), R = ch.root.position;
        begin('char', { ch, label: 'sposta sulla pianta', off: { x: R.x - P.x, z: R.z - P.z }, yaw: ch.root.rotation.y });
        const stood = standUp(ch);
        if (stood) haptic('tick');
      }
      if (!drag || drag.ch !== ch) return;
      drag.x = x; drag.z = z;
      drag.apply = () => dir.placeAt(ch, [drag.x + drag.off.x, 0, drag.z + drag.off.z], drag.yaw, { check: false, commit: false });
      if (phase === 'end') {
        drag.apply = null;
        const r = dir.placeAt(ch, [x + drag.off.x, 0, z + drag.off.z], drag.yaw, { check: true, commit: false });
        for (const m of marks) if (m.who === ch.id && Math.hypot(m.x - x, m.z - z) > 0.3) m.who = null;
        finish(!cancelled);
        if (r && !r.exact) toast('Posto occupato: spostato nel punto libero più vicino', { kind: 'info' });
        return;
      }
      pump();
    },
    turnChar(ch, yaw, phase, W) {
      if (phase === 'start') begin('turn', { ch, label: 'ruota sulla pianta', standing: dir.isStanding(ch) });
      if (!drag || drag.ch !== ch) return;
      drag.apply = () => {
        if (drag.standing) {
          const f = dir.forward(ch);
          const delta = wrap(yaw - Math.atan2(f.x, f.z));
          if (Math.abs(delta) > 0.005) dir.turnBody(ch, delta, { commit: false });
        } else {
          // seated / kneeling: the torso and head turn toward the finger
          const P = dir.chestWorld(ch);
          dir.turnToward(ch, new THREE.Vector3(W.x, P.y, W.z), { body: 'chest', commit: false });
        }
      };
      if (phase === 'end') { finish(true); return; }
      pump();
    },
    moveCam(p, t, phase) {
      const cam = rig();
      if (!cam) return;
      if (phase === 'start') begin('cam', { label: p ? 'sposta camera' : 'punta camera' });
      if (!drag || drag.kind !== 'cam') return;
      drag.apply = () => {
        const v = cam.currentView();
        const P = p ? [p.x, v.p[1], p.z] : v.p, T = t ? [t.x, v.t[1], t.z] : v.t;
        if (Math.hypot(P[0] - T[0], P[2] - T[2]) < 0.3) return;
        cam.applyView({ p: P, t: T, f: v.f, r: v.r }, { animate: false });
      };
      if (phase === 'end') { const lbl = drag.label; drag.done = () => cam.commit(lbl); finish(true); return; }
      pump();
    },
    moveMark(id, x, z, phase) {
      const m = byId(id);
      if (!m) return;
      if (phase === 'start') begin('mark', { m, label: 'sposta posto' });
      if (!drag || drag.m !== m) return;
      m.x = round(x); m.z = round(z);
      if (phase === 'end') finish(true); else { ui?.map?.draw(); app.invalidate(); }
    },
    turnMark(id, yaw, phase) {
      const m = byId(id);
      if (!m) return;
      if (phase === 'start') begin('markTurn', { m, label: 'orienta posto' });
      if (!drag || drag.m !== m) return;
      m.yaw = round(wrap(yaw));
      if (phase === 'end') finish(true); else ui?.map?.draw();
    },
    addMark(x, z) {
      if (marks.some((m) => Math.hypot(m.x - x, m.z - z) < 0.3)) { toast('C’è già un posto qui', { kind: 'info' }); return; }
      const m = api.add(x, z);
      haptic('tick');
      if (m && marks.length === 1) toast(`Posto ${m.label}: toccalo per mandarci qualcuno`, { kind: 'info', ms: 3200 });
    },
    tapMark(m, x, y) { openMarkMenu(byId(m.id), x, y); },
    tapChar(ch) { haptic('tick'); if (app.selection.character !== ch) app.select(ch, null); },
    tapEmpty() { if (ui && !marks.length) ui.hint('Per segnare un posto scegli «Segna posti» e tocca la pianta.'); },
  };

  function openMarkMenu(m, x, y) {
    if (!m) return;
    const who = m.who ? dir.byId(m.who) : null;
    const people = dir.people();
    const items = [{ header: 'Chi va qui?' }];
    for (const ch of people) {
      items.push({ id: 'go-' + ch.id, label: ch.name, icon: 'footprint', checkable: true, checked: who === ch, hint: who === ch ? 'è qui' : `a ${dir.ui.meters(Math.hypot(dir.pelvisWorld(ch).x - m.x, dir.pelvisWorld(ch).z - m.z))}`, onClick: () => api.assign(ch, m.id) });
    }
    if (!people.length) items.push({ id: 'none', label: 'Nessun personaggio in scena', disabled: true });
    items.push({ separator: true });
    items.push({ id: 'face-cam', label: 'Rivolto alla camera', icon: 'camera', onClick: () => { const c = app.camera.position; api.setYaw(m.id, Math.atan2(c.x - m.x, c.z - m.z)); } });
    if (Number.isFinite(m.yaw)) items.push({ id: 'face-auto', label: 'Verso gli altri', icon: 'people', hint: 'Chi arriva guarda gli altri', onClick: () => api.setYaw(m.id, null) });
    items.push({ id: 'del', label: 'Elimina posto', icon: 'trash', danger: true, onClick: () => api.remove(m.id) });
    stageMenu(items, { x, y, title: `Posto ${m.label}`, subtitle: who ? who.name : 'libero', width: 264 });
  }

  // ------------------------------------------------------------------ marks on the stage floor
  const _p = new THREE.Vector3();
  function drawMarks(g, project) {
    for (const m of marks) {
      const y = dir.groundAt(m.x, m.z) + 0.005;
      const o = project(_p.set(m.x, y, m.z));
      if (!o) continue;
      // a cross on the floor (as gaffer tape) and the letter
      const arm = 0.18;
      g.strokeStyle = '#ffb547'; g.lineWidth = 3; g.setLineDash([]);
      for (const [dx, dz] of [[arm, 0], [0, arm]]) {
        const a = project(_p.set(m.x - dx, y, m.z - dz)), b = project(_p.set(m.x + dx, y, m.z + dz));
        if (a && b) { g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); }
      }
      if (Number.isFinite(m.yaw)) {
        const b = project(_p.set(m.x + Math.sin(m.yaw) * 0.4, y, m.z + Math.cos(m.yaw) * 0.4));
        if (b) { g.lineWidth = 2; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(o.x, o.y); g.lineTo(b.x, b.y); g.stroke(); g.setLineDash([]); }
      }
      g.font = '700 13px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillStyle = 'rgba(21,23,28,.85)';
      g.beginPath(); g.arc(o.x, o.y - 18, 10, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ffb547'; g.fillText(m.label, o.x, o.y - 17.5);
    }
  }

  // ------------------------------------------------------------------ section
  dir.registerSection({
    id: 'blocking', label: 'Posti', icon: 'marks', order: 50, solo: true, title: 'Segna i posti',
    build(el) {
      el.classList.add('pv-dir-blocking');
      const map = new BlockingMap({ app, dir, marks: () => marks, cbs, get axisPair() { return !!dir.shots?.axisVisible && !!dir.shots?.sideFor && dir.people().length > 1; } });
      const fitBtn = h('button', { type: 'button', class: 'pv-dir-blocking-fab', title: 'Adatta la pianta', 'aria-label': 'Adatta la pianta' }, icon('frameAll', 20));
      fitBtn.addEventListener('click', () => { haptic('tick'); map.fit(); });
      const wrapEl = h('div', { class: 'pv-dir-blocking-mapwrap' }, map.canvas, fitBtn);
      let mode = 'move';
      try { mode = localStorage.getItem(MODE_KEY) === 'marks' ? 'marks' : 'move'; } catch { /* */ }
      map.mode = mode;
      const hintEl = h('div', { class: 'pv-dir-blocking-hint' });
      const HINTS = {
        move: 'Trascina un personaggio per spostarlo, la freccia per girarlo, la camera per spostarla o il mirino per puntarla.',
        marks: 'Tocca la pianta per segnare un posto (A, B, C…). Tocca un posto per mandarci qualcuno.',
      };
      const seg = segmented({
        options: [{ value: 'move', label: 'Sposta', icon: 'move' }, { value: 'marks', label: 'Segna posti', icon: 'marks' }], value: mode,
        onChange: (v) => { mode = v; map.mode = v; try { localStorage.setItem(MODE_KEY, v); } catch { /* */ } hintEl.textContent = HINTS[v]; haptic('tick'); },
      });
      hintEl.textContent = HINTS[mode];
      const chips = h('div', { class: 'pv-dir-blocking-chips' });
      const markNow = button({ label: 'Segna i posti attuali', icon: 'footprint', small: true, onClick: () => { haptic('tick'); const r = api.markCurrent(); if (r.length) toast(`Posti segnati: ${r.map((m) => m.label).join(', ')}`, { kind: 'ok' }); } });
      const clearBtn = button({ label: 'Cancella posti', icon: 'trash', small: true, onClick: () => { haptic('tick'); api.clear(); } });
      const actions = h('div', { class: 'pv-dir-blocking-actions' }, markNow, clearBtn);
      el.append(wrapEl, seg, hintEl, h('div', { class: 'pv-dir-blocking-head' }, 'Posti'), chips, actions);

      function refresh() {
        chips.replaceChildren();
        if (!marks.length) chips.append(h('div', { class: 'pv-dir-blocking-empty' }, 'Nessun posto segnato.'));
        for (const m of marks) {
          const who = m.who ? dir.byId(m.who) : null;
          const c = h('button', { type: 'button', class: 'pv-dir-blocking-chip' }, h('b', {}, m.label), h('span', {}, who ? who.name : 'libero'));
          c.addEventListener('click', () => { haptic('tick'); const r = c.getBoundingClientRect(); openMarkMenu(m, r.left + r.width / 2, r.top); });
          chips.appendChild(c);
        }
        clearBtn.disabled = !marks.length;
        markNow.disabled = !dir.people().length;
        map.draw();
      }
      let offOverlay = null, offRender = null;
      const redraw = () => map.draw();
      ui = { refresh, map, hint: (t) => { hintEl.textContent = t; } };
      refresh();
      return {
        onShow() {
          visible = true;
          map.visible = true;
          requestAnimationFrame(() => {
            map.resize(); map.fit();
            // the whole map in view (a phone's sheet shows the pair bar and the tabs above it)
            try { map.canvas.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch { /* */ }
          });
          offOverlay = dir.addOverlay(drawMarks);
          offRender = app.addAfterRenderHook(redraw);
          app.props?.addEventListener?.('list', redraw);
          refresh();
        },
        onHide() {
          visible = false;
          map.visible = false;
          if (drag) finish(true);
          offOverlay?.(); offOverlay = null;
          offRender?.(); offRender = null;
          app.props?.removeEventListener?.('list', redraw);
        },
        onPair() { map.draw(); },
        refresh,
      };
    },
    // "Al posto…" in the long-press character menu, when there are marks
    menu(ch, { x, y }) {
      if (!marks.length) return null;
      return {
        id: 'dir-mark', label: 'Al posto…', icon: 'marks', order: 50, hint: 'Manda il personaggio a un posto segnato',
        onClick: () => {
          const items = marks.map((m) => ({ id: m.id, label: `Posto ${m.label}`, icon: 'footprint', hint: m.who && dir.byId(m.who) ? dir.byId(m.who).name : 'libero', onClick: () => api.assign(ch, m.id) }));
          stageMenu(items, { x, y, title: 'Al posto…', subtitle: ch.name, width: 240 });
        },
      };
    },
  });

  // ------------------------------------------------------------------ voice
  // "Marco al posto A", "Anna va al segno B", "porta Marco al posto 2", "segna i posti", "cancella i posti"
  const NUM = { uno: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10, primo: 1, secondo: 2, terzo: 3, quarto: 4, quinto: 5 };
  dir.registerVoice({
    id: 'blocking',
    match(text, ctx) {
      const s = ctx.s;
      if (/(^|\s)(segna|segnami|memorizza|fissa)\s+(i|tutti i)\s+(posti|segni)(\s|$)/.test(s)) return { op: 'markAll' };
      if (/(^|\s)(cancella|togli|elimina|rimuovi)\s+(tutti\s+)?(i|tutti i)\s+(posti|segni)(\s|$)/.test(s)) return { op: 'clear' };
      const m = /(?:^|\s)(?:al|sul|nel|in)\s+(?:posto|segno)\s+([a-z]|\d+|uno|due|tre|quattro|cinque|sei|sette|otto|nove|dieci|primo|secondo|terzo|quarto|quinto)(?:\s|$)/.exec(s);
      if (!m) return null;
      const who = ctx.findPeople();
      if (!who.length) return null;
      const key = m[1];
      const n = /^\d+$/.test(key) ? +key : NUM[key];
      const label = n ? (LETTERS[n - 1] || null) : key.toUpperCase();
      return { op: 'assign', people: who, label };
    },
    run(mt, ctx) {
      if (mt.op === 'markAll') {
        if (!dir.people().length) ctx.dir.fail('Nessun personaggio in scena');
        const r = api.markCurrent();
        return `Posti segnati: ${r.map((m) => m.label).join(', ')}`;
      }
      if (mt.op === 'clear') {
        if (!marks.length) return 'Nessun posto da cancellare';
        api.clear();
        return 'Posti cancellati';
      }
      const m = byLabel(mt.label);
      if (!m) ctx.dir.fail(`Il posto ${mt.label} non c’è: segnalo prima in Regia › Posti`);
      const ch = mt.people[0];
      const r = sendTo(ch, m);
      changed();
      return r.exact ? `${ch.name} al posto ${m.label}` : `${ch.name} accanto al posto ${m.label} (era occupato)`;
    },
  });
}
