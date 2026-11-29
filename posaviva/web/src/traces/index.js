// Tracce di scena (G26): dust, mud, blood, wear/tears, wet, soot on a character's skin
// and on each garment. Region presets (legs, arms, face, torso, all) with an amount, plus
// a paint mode that draws into small per-mesh masks (UV of the hit point).
//
// State: ch.data.traces = {layers: {target: [[legs, arms, head, torso] x 6 types]},
//                          strokes: {target: [[type, radius, u, v, u, v, ...], ...]}}
// target = 'body' or a garment id. Types (index): dust mud blood wear wet soot; a stroke
// of type 6 erases. u, v, radius are quantised to 1/4096 of the texture.
// Rendering: shader.js (one 'pv-traces' material hook, values in uniforms).
import * as THREE from 'three';
import { materials } from '../render/materials.js';
import { TraceSet, tracesSpecHook, TRACE_KINDS } from './shader.js';
import { ensureRegions } from './regions.js';
import { buildTracesPanel } from './panel.js';
import { registerTraceVoice } from './voice.js';
import './traces.css';

export const TYPES = [
  { id: 'dust', label: 'Polvere' },
  { id: 'mud', label: 'Fango' },
  { id: 'blood', label: 'Sangue' },
  { id: 'wear', label: 'Usura/strappi' },
  { id: 'wet', label: 'Bagnato' },
  { id: 'soot', label: 'Fuliggine' },
];
export const REGIONS = [
  { id: 'legs', label: 'Gambe' },
  { id: 'arms', label: 'Braccia' },
  { id: 'head', label: 'Viso' },
  { id: 'torso', label: 'Busto' },
  { id: 'all', label: 'Tutto' },
];
const TYPE_IX = new Map(TYPES.map((t, i) => [t.id, i]));
const REGION_IX = new Map(REGIONS.map((r, i) => [r.id, i]));
export const ERASE = 6;

/** Ready-made looks: {id, label, set: [[type, region, amount, target?]]} (target default 'all') */
export const LOOKS = [
  { id: 'battaglia', label: 'Dopo la battaglia', set: [['dust', 'all', 0.45], ['mud', 'legs', 0.7], ['blood', 'head', 0.4], ['blood', 'arms', 0.3], ['wear', 'all', 0.55], ['soot', 'torso', 0.2]] },
  { id: 'pioggia', label: 'Sotto la pioggia', set: [['wet', 'all', 0.9], ['mud', 'legs', 0.3]] },
  { id: 'incendio', label: 'Dall\'incendio', set: [['soot', 'all', 0.6], ['dust', 'all', 0.3], ['wear', 'torso', 0.4], ['wear', 'arms', 0.4]] },
  { id: 'fango', label: 'Nel fango', set: [['mud', 'legs', 1], ['mud', 'arms', 0.45], ['mud', 'torso', 0.3], ['wet', 'legs', 0.5]] },
  { id: 'deserto', label: 'Nel deserto', set: [['dust', 'all', 0.75], ['wear', 'legs', 0.3]] },
  { id: 'pulito', label: 'Pulito', set: [] },
];

const empty4 = () => [0, 0, 0, 0];
const r2 = (x) => Math.round(x * 100) / 100;
const PAINT_SIZE = { body: 512, garment: 256 };

export function create(app, shell) {
  materials.specHooks.push(tracesSpecHook);
  // keep the trace set on re-applied specs (appearance / garment colour changes)
  materials.specFilters.push((mesh, spec) => {
    const set = mesh.userData.pvTraces;
    if (!set) return spec;
    const add = (s) => (s && TRACE_KINDS.has(s.kind) && s.traces !== set ? { ...s, traces: set } : s);
    return Array.isArray(spec) ? spec.map(add) : add(spec);
  });

  /** ch -> Map(target -> {set, canvA, canvB, sig}) */
  const recs = new Map();
  const garmentLabel = (id) => app.clothing?.catalog?.GARMENTS?.find((g) => g.id === id)?.label || id;

  const data = (ch, make = false) => {
    let d = ch.data.traces;
    if (!d && make) d = ch.data.traces = { layers: {}, strokes: {} };
    if (d) { d.layers ||= {}; d.strokes ||= {}; }
    return d;
  };
  const meshOf = (ch, key) => {
    if (key === 'body') return ch.body;
    for (const m of ch.attachments || []) if (m.userData?.garment === key) return m;
    return null;
  };
  const garmentIds = (ch) => (app.clothing?.items?.(ch) || []).map((it) => it.id).filter((id) => meshOf(ch, id));

  /** targets of the selected character for the panel: [{key, label}] */
  function targets(ch) {
    if (!ch) return [];
    return [{ key: 'all', label: 'Tutto' }, { key: 'body', label: 'Pelle' }, ...garmentIds(ch).map((id) => ({ key: id, label: garmentLabel(id) }))];
  }
  const expand = (ch, target) => (target === 'all' ? ['body', ...garmentIds(ch)] : [target]);

  function strokeSig(list) { let n = 0; for (const s of list || []) n += s.length; return `${list?.length || 0}:${n}`; }

  function canvases(rec, key) {
    if (!rec.canvA) {
      const S = key === 'body' ? PAINT_SIZE.body : PAINT_SIZE.garment;
      const mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; return c; };
      rec.canvA = mk(); rec.canvB = mk();
    }
    return rec;
  }
  function clearCanvas(c) { const g = c.getContext('2d'); g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); }

  const CH_COLOR = ['255,0,0', '0,255,0', '0,0,255'];
  function dab(rec, type, u, v, r) {
    const S = rec.canvA.width, x = u * S, y = v * S, rad = Math.max(1.5, r * S);
    const draw = (c, color, op, alpha) => {
      const g = c.getContext('2d');
      g.globalCompositeOperation = op;
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, `rgba(${color},${alpha})`); gr.addColorStop(0.55, `rgba(${color},${alpha * 0.6})`); gr.addColorStop(1, `rgba(${color},0)`);
      g.fillStyle = gr; g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
    };
    if (type === ERASE) { draw(rec.canvA, '0,0,0', 'source-over', 0.6); draw(rec.canvB, '0,0,0', 'source-over', 0.6); return; }
    draw(type < 3 ? rec.canvA : rec.canvB, CH_COLOR[type % 3], 'lighter', 0.22);
  }
  /** Draws stroke points from index i0 (dabs spaced along the path). */
  function drawStroke(rec, st, i0 = 2) {
    const type = st[0], r = st[1] / 4096;
    const step = Math.max(r * 0.35, 0.6 / rec.canvA.width);
    for (let i = Math.max(2, i0); i + 1 < st.length; i += 2) {
      const u = st[i] / 4096, v = st[i + 1] / 4096;
      if (i === 2) { dab(rec, type, u, v, r); continue; }
      const pu = st[i - 2] / 4096, pv = st[i - 1] / 4096;
      const d = Math.hypot(u - pu, v - pv), n = Math.max(1, Math.ceil(d / step));
      for (let k = 1; k <= n; k++) dab(rec, type, pu + ((u - pu) * k) / n, pv + ((v - pv) * k) / n, r);
    }
  }

  /** Applies ch.data.traces to the meshes (idempotent, cheap when nothing changed). */
  function refresh(ch) {
    const d = data(ch);
    let map = recs.get(ch);
    if (!d && !map) return;
    if (!map) recs.set(ch, (map = new Map()));
    const keys = new Set([...Object.keys(d?.layers || {}), ...Object.keys(d?.strokes || {}), ...map.keys()]);
    for (const key of keys) {
      const mesh = meshOf(ch, key);
      const layers = d?.layers?.[key];
      const strokes = d?.strokes?.[key];
      let rec = map.get(key);
      if (!mesh) continue;
      if (!rec) {
        if (!layers && !strokes?.length) continue;
        map.set(key, (rec = { set: new TraceSet(key !== 'body'), sig: '0:0' }));
      }
      ensureRegions(mesh, ch);
      const sig = strokeSig(strokes);
      if (strokes?.length) {
        if (sig !== rec.sig) {
          canvases(rec, key);
          clearCanvas(rec.canvA); clearCanvas(rec.canvB);
          for (const st of strokes) drawStroke(rec, st);
          rec.set.setPaint(rec.canvA, rec.canvB);
        }
      } else if (rec.set.texA) rec.set.setPaint(null);
      rec.sig = sig;
      rec.set.setAmounts(layers, !!strokes?.length);
      if (mesh.userData.pvTraces !== rec.set) {
        mesh.userData.pvTraces = rec.set;
        const spec = materials.tracked.get(mesh);
        if (spec) materials.apply(mesh, spec);
      }
    }
    app.invalidate();
  }

  // ------------------------------------------------------------ edits
  function getAmount(ch, target, type, region) {
    const d = data(ch);
    if (!d) return 0;
    const t = TYPE_IX.get(type), ri = REGION_IX.get(region);
    const vals = [];
    for (const key of expand(ch, target)) {
      const a = d.layers[key]?.[t];
      if (!a) { vals.push(0); continue; }
      vals.push(ri === 4 ? Math.max(...a) : a[ri]);
    }
    return vals.length ? Math.max(...vals) : 0;
  }

  function setAmount(ch, { target = 'all', type, region = 'all', amount = 0.7 }) {
    const t = TYPE_IX.get(type), ri = REGION_IX.get(region);
    if (t === undefined || ri === undefined) return false;
    const d = data(ch, true);
    const a = r2(Math.min(1, Math.max(0, amount)));
    for (const key of expand(ch, target)) {
      const L = (d.layers[key] ||= Array.from({ length: 6 }, empty4));
      if (ri === 4) L[t] = [a, a, a, a]; else L[t][ri] = a;
    }
    refresh(ch);
    return true;
  }

  function clear(ch, target = 'all', type = null) {
    const d = data(ch);
    if (!d) return;
    for (const key of expand(ch, target)) {
      if (type == null) { delete d.layers[key]; delete d.strokes[key]; continue; }
      const t = TYPE_IX.get(type);
      if (d.layers[key]) d.layers[key][t] = empty4();
      if (d.strokes[key]) d.strokes[key] = d.strokes[key].filter((s) => s[0] !== t);
    }
    refresh(ch);
  }

  function applyLook(ch, id) {
    const look = LOOKS.find((l) => l.id === id);
    if (!look || !ch) return false;
    clear(ch, 'all');
    for (const [type, region, amount, target] of look.set) setAmount(ch, { target: target || 'all', type, region, amount });
    return true;
  }

  /** Runs fn as ONE undo step (label). */
  const step = (label, fn) => app.history.batch(label, () => { const r = fn(); app.commit(label); return r; });

  // ------------------------------------------------------------ paint mode
  const paint = { on: false, type: 'mud', erase: false, size: 0.04, target: 'all', stroke: null, pending: null, raf: 0 };
  const ray = new THREE.Raycaster();
  const _ndc = new THREE.Vector2();
  const _pa = new THREE.Vector3(), _pb = new THREE.Vector3(), _pc = new THREE.Vector3();

  function pick(e) {
    const ch = app.selection.character;
    if (!ch) return null;
    const r = app.canvas.getBoundingClientRect();
    _ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(_ndc, app.camera);
    const keys = paint.target === 'all' ? ['body', ...garmentIds(ch)] : [paint.target];
    const meshes = keys.map((k) => meshOf(ch, k)).filter((m) => m && m.visible);
    const hits = ray.intersectObjects(meshes, false);
    // first hit on a face of a skin / cloth group
    for (const hit of hits) {
      const key = hit.object === ch.body ? 'body' : hit.object.userData.garment;
      if (hit.object === ch.body && (hit.face?.materialIndex ?? 0) !== 0) continue;
      const uv = key === 'body' ? hit.uv : hit.uv1 || hit.uv;
      if (!uv) continue;
      // brush radius in uv units from the hit triangle (rest metres -> uv)
      const geo = hit.object.geometry, P = geo.attributes.position, U = key === 'body' ? geo.attributes.uv : geo.attributes.uv1 || geo.attributes.uv;
      const { a, b, c } = hit.face;
      _pa.fromBufferAttribute(P, a); _pb.fromBufferAttribute(P, b); _pc.fromBufferAttribute(P, c);
      const dm = _pa.distanceTo(_pb) + _pa.distanceTo(_pc);
      const du = Math.hypot(U.getX(b) - U.getX(a), U.getY(b) - U.getY(a)) + Math.hypot(U.getX(c) - U.getX(a), U.getY(c) - U.getY(a));
      const scale = dm > 1e-6 ? du / dm : 1;
      return { ch, key, u: uv.x, v: uv.y, r: Math.min(0.2, Math.max(0.003, paint.size * scale)) };
    }
    return null;
  }

  function strokePoint(h) {
    const st = paint.stroke;
    const map = recs.get(h.ch) || (recs.set(h.ch, new Map()), recs.get(h.ch));
    let rec = map.get(h.key);
    if (!rec) map.set(h.key, (rec = { set: new TraceSet(h.key !== 'body'), sig: '0:0' }));
    canvases(rec, h.key);
    if (!rec.set.texA) { clearCanvas(rec.canvA); clearCanvas(rec.canvB); }
    const q = (x) => Math.max(0, Math.min(4095, Math.round(x * 4096)));
    let cur = st.list[st.list.length - 1];
    const lu = cur ? cur[cur.length - 2] / 4096 : 0, lv = cur ? cur[cur.length - 1] / 4096 : 0;
    // a jump (other mesh, uv seam) starts a new piece of the stroke
    if (!cur || cur.key !== h.key || Math.hypot(h.u - lu, h.v - lv) > 0.06) {
      cur = [paint.erase ? ERASE : TYPE_IX.get(paint.type), q(h.r)];
      cur.key = h.key;
      st.list.push(cur);
    }
    cur.push(q(h.u), q(h.v));
    drawStroke(rec, cur, cur.length - 2);
    rec.set.setPaint(rec.canvA, rec.canvB);
    const ensure = data(h.ch, true);
    rec.set.setAmounts(ensure.layers[h.key], true);
    ensureRegions(meshOf(h.ch, h.key), h.ch);
    const mesh = meshOf(h.ch, h.key);
    if (mesh.userData.pvTraces !== rec.set) { mesh.userData.pvTraces = rec.set; const spec = materials.tracked.get(mesh); if (spec) materials.apply(mesh, spec); }
    app.invalidate();
  }

  function onDown(e) {
    if (!paint.on || e.target !== app.canvas || !e.isPrimary || paint.stroke) return;
    const h = pick(e);
    if (!h) return; // empty space: orbit as usual
    e.stopPropagation(); e.preventDefault();
    paint.stroke = { ch: h.ch, list: [], id: e.pointerId };
    strokePoint(h);
  }
  function onMove(e) {
    if (!paint.stroke || e.pointerId !== paint.stroke.id) return;
    e.stopPropagation(); e.preventDefault();
    paint.pending = { clientX: e.clientX, clientY: e.clientY };
    if (!paint.raf) paint.raf = requestAnimationFrame(() => {
      paint.raf = 0;
      const p = paint.pending; paint.pending = null;
      if (!p || !paint.stroke) return;
      const h = pick(p);
      if (h && h.ch === paint.stroke.ch) strokePoint(h);
    });
  }
  function onUp(e) {
    if (!paint.stroke || e.pointerId !== paint.stroke.id) return;
    e.stopPropagation(); e.preventDefault();
    const { ch, list } = paint.stroke;
    paint.stroke = null;
    if (!list.length) return;
    step(paint.erase ? 'cancella tracce' : 'dipingi tracce', () => {
      const d = data(ch, true);
      for (const st of list) {
        const key = st.key;
        const arr = Array.from(st);
        (d.strokes[key] ||= []).push(arr);
        // keep the saved scene small: very long histories drop their oldest strokes
        let n = 0; for (const s of d.strokes[key]) n += s.length;
        while (n > 60000 && d.strokes[key].length > 1) n -= d.strokes[key].shift().length;
        const rec = recs.get(ch)?.get(key);
        if (rec) rec.sig = strokeSig(d.strokes[key]);
      }
      refresh(ch);
    });
  }
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onUp, true);
  // taps / long presses on the stage do nothing else while painting on a character
  app.addTapHandler?.(() => paint.on && !!app.selection.character, 100);

  function setPaint(patch) {
    Object.assign(paint, patch);
    if (!paint.on) paint.stroke = null;
    api.dispatch();
  }

  // ------------------------------------------------------------ API
  const listeners = new Set();
  const api = {
    TYPES, REGIONS, LOOKS,
    targets, refresh,
    get: getAmount,
    /** set(ch, {target, type, region, amount}, label|false): one undo step unless label === false */
    set(ch, opts, label = 'tracce') { if (!ch) return false; return label === false ? setAmount(ch, opts) : step(label, () => setAmount(ch, opts)); },
    clear(ch, target = 'all', type = null, label = 'pulisci tracce') { if (!ch) return; return label === false ? clear(ch, target, type) : step(label, () => clear(ch, target, type)); },
    look(ch, id, label = 'tracce') { if (!ch) return false; return label === false ? applyLook(ch, id) : step(label, () => applyLook(ch, id)); },
    has(ch) { const d = ch?.data.traces; return !!d && (Object.values(d.layers || {}).some((L) => L.some((a) => a.some((x) => x > 0))) || Object.values(d.strokes || {}).some((s) => s.length)); },
    paint,
    setPaint,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    dispatch() { for (const fn of listeners) fn(); },
  };
  app.traces = api;

  // garments are rebuilt as new meshes: re-bind their trace sets
  const cm = app.clothing?.manager;
  const onBuilt = (e) => { if (e.character) refresh(e.character); };
  cm?.addEventListener?.('built', onBuilt);
  cm?.addEventListener?.('change', onBuilt);

  shell.registerTool({
    id: 'traces', group: 'look', label: 'Tracce', icon: 'drop', order: 45, title: 'Tracce di scena',
    build: (el) => buildTracesPanel(el, app, api),
  });
  app.addEventListener('tool', (e) => { if (e.id !== 'traces' && paint.on) setPaint({ on: false }); });
  app.addEventListener('ready', () => registerTraceVoice(app, api));

  return {
    onCharacterAdded(ch) { if (ch.data.traces) refresh(ch); },
    onCharacterRemoved(ch) {
      const map = recs.get(ch);
      if (map) for (const r of map.values()) r.set.dispose();
      recs.delete(ch);
    },
    deserializeCharacter(ch) { refresh(ch); },
  };
}
