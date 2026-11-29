// "sequence" module — Sequenza di vignette (E17–E20).
//
// A filmstrip of panels for the current scene / project. Each panel (vignetta) keeps a whole
// scene snapshot (app.serialize() without this module's key: characters, poses, clothes,
// props, lights, landscape, camera with its saved views, perspective guides / panel frame),
// its camera (CameraRig.currentView()), its aspect (guides frame id) and its speech balloons.
// The panel on screen is the LIVE scene: its snapshot is null; switching panels freezes the
// live scene into its panel and loads the other one (app.deserialize), as ONE undo step.
//
// Memory: snapshots are JSON strings kept once in a blob table; undo steps (History sets
// app.history.capturing while it serializes) only carry their keys. Thumbnails (small JPEG)
// live outside the undo history; Prima / Dopo previews (medium JPEG) only in memory.
// Saved scenes / projects / files carry everything (snapshots as objects, thumbnails).
//
// Public API: app.sequence (also app.modules.sequence)
//   panels, cur, count, open                     state (read only)
//   start()                                      the live scene becomes "Vignetta 1"
//   next() / continueNext()                      new panel after the current one (same scene and
//                                                camera; continueNext then asks what changes)
//   duplicate(i), remove(i), move(i, ±1), go(i)  strip actions (one undo step each)
//   align(i)                                     panel i takes clothes, hair, held objects and
//                                                lights from panel i - 1
//   warnings(id) -> [{kind, text}]               continuity vs the previous panel (cached)
//   compare(), page(), openContinuity()          Prima / Dopo, Lettura in miniatura, sheet
//   addBalloon({text, anchor, kind}), balloons() balloons of the current panel
//   setAspect(frameId|null)                      panel format (guides frame: '4:3', '16:9'…)
//   drawBalloons(canvas)                         draws the current panel's balloons on a capture
//   setOpen(bool), thumb(id), on(fn) -> off
import './sequence.css';
import { h, icon, button, toast, haptic, section, chips, sheetMenu, confirmDialog } from '../ui/kit.js';
import { FRAME_RATIOS } from '../scene/guides.js';
import { BalloonLayer, cleanBalloon } from './balloons.js';
import { compare as compareJSON, carryLook } from './continuity.js';
import { Strip, Compare, openPage, openContinuity } from './ui.js';
import { registerVoice } from './voice.js';

const uid = () => 'v' + Math.random().toString(36).slice(2, 9);
const MAX_PREVIEWS = 16;

export function create(app, shell) {
  // ------------------------------------------------------------------ state
  const S = { panels: [], cur: 0, open: true };
  const blobs = new Map(), keyOf = new Map();
  let nextKey = 1;
  const put = (str) => { let k = keyOf.get(str); if (!k) { k = 's' + (nextKey++); blobs.set(k, str); keyOf.set(str, k); } return k; };
  const thumbs = new Map(); // panel id -> {url, ar}
  const previews = new Map(); // panel id -> JPEG data URL (Prima / Dopo)
  const warnCache = new Map(); // `${keyA}|${keyB}` -> warnings
  let warnMap = new Map(); // panel id -> warnings (vs previous)
  let inner = 0, switching = 0, gotScene = false, busy = false;
  const listeners = new Set();

  const guides = () => app.sceneTools?.guides;
  const camRig = () => app.sceneTools?.camera;

  const emit = () => {
    strip?.render();
    layer?.draw();
    panelUI?.refresh();
    for (const fn of listeners) { try { fn(); } catch (e) { console.error(e); } }
  };
  let emitT = 0;
  const emitSoon = () => { if (!emitT) emitT = requestAnimationFrame(() => { emitT = 0; emit(); }); };

  function liveJSON() {
    inner++;
    try { const j = app.serialize(); delete j.scene.sequence; return j; } finally { inner--; }
  }
  function panelJSON(i) {
    const p = S.panels[i];
    if (!p) return null;
    if (i === S.cur) return liveJSON();
    return p.snap ? JSON.parse(blobs.get(p.snap)) : null;
  }
  const curPanel = () => S.panels[S.cur] || null;

  // ------------------------------------------------------------------ pictures
  function cropCanvas(src, R) {
    const x = Math.round(R.x * src.width), y = Math.round(R.y * src.height);
    const w = Math.max(1, Math.round(R.w * src.width)), hh = Math.max(1, Math.round(R.h * src.height));
    const out = document.createElement('canvas');
    out.width = w; out.height = hh;
    out.getContext('2d').drawImage(src, x, y, w, hh, 0, 0, w, hh);
    return out;
  }
  /** Captures the live view for panel p: thumbnail (strip, page) + preview (Prima / Dopo). */
  async function shoot(p) {
    if (!p || typeof app.capture !== 'function' || app.contextLost) return;
    try {
      const c = app.canvas, W = c.clientWidth || 1, H = c.clientHeight || 1;
      const k = Math.min(1, 640 / Math.max(W, H));
      const cv = await app.capture({ width: Math.max(2, Math.round(W * k)), height: Math.max(2, Math.round(H * k)), transparent: false });
      layer.drawOn(cv, p.balloons);
      const R = guides()?.getFrameRectNormalized?.();
      const src = R ? cropCanvas(cv, R) : cv;
      previews.delete(p.id);
      previews.set(p.id, src.toDataURL('image/jpeg', 0.8));
      while (previews.size > MAX_PREVIEWS) previews.delete(previews.keys().next().value);
      const th = 104, tw = Math.max(1, Math.round((th * src.width) / src.height));
      const t = document.createElement('canvas');
      t.width = tw; t.height = th;
      const g = t.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(src, 0, 0, tw, th);
      thumbs.set(p.id, { url: t.toDataURL('image/jpeg', 0.62), ar: src.width / src.height });
    } catch (e) { console.warn('[sequence] thumbnail', e); }
  }
  let thumbT = 0;
  function thumbSoon(ms = 900) {
    clearTimeout(thumbT);
    if (!S.panels.length) return;
    thumbT = setTimeout(async () => {
      if (busy || app.history?.held) { thumbSoon(600); return; }
      const p = curPanel();
      if (!p) return;
      await shoot(p);
      emitSoon();
    }, ms);
  }

  // ------------------------------------------------------------------ core steps
  /** Freezes the live scene into the current panel (camera, aspect, snapshot; picture optional). */
  async function freeze({ shots = true } = {}) {
    const p = curPanel();
    if (!p) return;
    p.cam = camRig()?.currentView?.() || p.cam || null;
    p.aspect = guides()?.state?.frame || null;
    if (shots) await shoot(p);
    p.snap = put(JSON.stringify(liveJSON()));
  }
  /** Loads panel i into the live scene (its snapshot is consumed: it becomes live). */
  function load(i) {
    const p = S.panels[i];
    const json = JSON.parse(blobs.get(p.snap));
    const cam = camRig(), crev0 = cam?.crev ?? 0;
    switching++;
    try { app.deserialize(json); } finally { switching--; }
    S.cur = i;
    p.snap = null;
    if (cam && p.cam) {
      cam.applyView(p.cam, { animate: false });
      // undo of this step brings the camera back (CameraRig moves it only for a new crev)
      cam.crev = Math.max(crev0, cam.crev) + 1;
    }
    const g = guides();
    if (g && (g.state.frame || null) !== (p.aspect || null)) g.set(p.aspect ? { frame: p.aspect, visible: true } : { frame: null });
  }
  /** Runs an action as ONE undo step, never two at once. */
  async function step(label, fn) {
    if (busy) return null;
    busy = true;
    let out = null;
    try { out = await app.history.batch(label, fn); } catch (e) { console.error('[sequence]', e); toast(`Non riuscito: ${e.message || e}`, { kind: 'error' }); }
    finally { busy = false; }
    refreshWarnings();
    emit();
    thumbSoon();
    return out;
  }

  function ensureStarted() {
    if (S.panels.length) return false;
    S.panels.push({ id: uid(), aspect: guides()?.state?.frame || null, cam: camRig()?.currentView?.() || null, snap: null, balloons: [] });
    S.cur = 0; S.open = true;
    return true;
  }

  // ------------------------------------------------------------------ actions
  const api = {
    get panels() { return S.panels; },
    get cur() { return S.cur; },
    get count() { return S.panels.length; },
    get open() { return S.open; },
    get busy() { return busy; },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    thumb: (id) => thumbs.get(id) || null,
    preview: (id) => previews.get(id) || null,
    warnings: (id) => warnMap.get(id) || null,

    async start() {
      if (S.panels.length) { api.setOpen(true); return curPanel(); }
      const r = await step('sequenza di vignette', async () => { ensureStarted(); return curPanel(); });
      toast('Vignetta 1: la scena di adesso. Aggiungi la successiva con +', { kind: 'info', ms: 2600 });
      return r;
    },

    /** New panel after the current one: same scene, same camera, no balloons. */
    async next({ label = 'vignetta successiva' } = {}) {
      return step(label, async () => {
        ensureStarted();
        await freeze();
        const src = curPanel();
        const p = { id: uid(), aspect: src.aspect, cam: src.cam ? { ...src.cam } : null, snap: null, balloons: [] };
        S.panels.splice(S.cur + 1, 0, p);
        S.cur += 1; S.open = true;
        const t = thumbs.get(src.id);
        if (t) thumbs.set(p.id, { ...t });
        return p;
      });
    },

    /** Continua vignetta: a new panel from here, then "what changes?" (pose, gesture, marks, camera, voice). */
    async continueNext() {
      const p = await api.next({ label: 'continua vignetta' });
      if (!p) return null;
      haptic('success');
      const d = app.direction;
      sheetMenu([
        { id: 'pose', label: 'Posa', icon: 'pose', hint: 'cambia la posa di chi agisce', onClick: () => shell.openTool('pose') },
        d?.openSection ? { id: 'gesture', label: 'Gesto tra soggetti', icon: 'hand', onClick: () => d.openSection('interactions') || shell.openTool('direction') } : null,
        d?.openSection ? { id: 'marks', label: 'Segna i posti', icon: 'marks', onClick: () => d.openSection('blocking') || shell.openTool('direction') } : null,
        { id: 'camera', label: 'Inquadratura', icon: 'camera', onClick: () => shell.openTool('camera') },
        app.voice?.open ? { id: 'voice', label: 'Detta o scrivi', icon: 'mic', hint: 'cosa cambia nella nuova vignetta', onClick: () => app.voice.open({ listen: false }) } : null,
        { id: 'hand', label: 'Copia e posa a mano', icon: 'tap', hint: 'tocca la scena e cambia quello che serve' },
      ].filter(Boolean), { title: `Vignetta ${S.cur + 1}: cosa cambia?` });
      return p;
    },

    /** Copy of panel i (balloons included) right after it; the current panel stays. */
    async duplicate(i = S.cur) {
      if (!S.panels[i] && !(i === 0 && !S.panels.length)) return null;
      return step('vignetta duplicata', async () => {
        ensureStarted();
        const src = S.panels[i];
        if (i === S.cur) { src.cam = camRig()?.currentView?.() || src.cam; src.aspect = guides()?.state?.frame || null; }
        const snap = i === S.cur ? put(JSON.stringify(liveJSON())) : src.snap;
        const p = { id: uid(), aspect: src.aspect, cam: src.cam ? { ...src.cam } : null, snap, balloons: src.balloons.map((b) => cleanBalloon({ ...b, id: null })) };
        S.panels.splice(i + 1, 0, p);
        if (S.cur > i) S.cur += 1;
        const t = thumbs.get(src.id); if (t) thumbs.set(p.id, { ...t });
        const pv = previews.get(src.id); if (pv) previews.set(p.id, pv);
        return p;
      });
    },

    /** Removes panel i (the only one: the sequence ends, the scene stays). */
    async remove(i = S.cur) {
      if (!S.panels[i]) return false;
      if (S.panels.length > 1 && (S.panels[i].balloons.length || i !== S.cur)) {
        const ok = await confirmDialog(`Eliminare la vignetta ${i + 1}?`, { okLabel: 'Elimina', danger: true });
        if (!ok) return false;
      }
      return step('vignetta eliminata', async () => {
        if (S.panels.length === 1) { S.panels = []; S.cur = 0; return true; }
        if (i === S.cur) { await freeze({ shots: false }); load(i > 0 ? i - 1 : i + 1); }
        const [gone] = S.panels.splice(i, 1);
        if (S.cur > i) S.cur -= 1;
        thumbs.delete(gone.id); previews.delete(gone.id);
        return true;
      });
    },

    async move(i, d) {
      const j = i + d;
      if (!S.panels[i] || !S.panels[j]) return false;
      return step('vignetta spostata', async () => {
        const a = S.panels[i];
        S.panels[i] = S.panels[j]; S.panels[j] = a;
        if (S.cur === i) S.cur = j; else if (S.cur === j) S.cur = i;
        return true;
      });
    },

    async go(i) {
      if (i === S.cur || !S.panels[i] || !S.panels[i].snap) return false;
      return step('vignetta', async () => { await freeze(); load(i); return true; });
    },

    /** Panel i takes the look of panel i - 1 (clothes, hair, held objects, lights). */
    async align(i = S.cur) {
      if (i < 1 || !S.panels[i]) return false;
      return step('continuità', async () => {
        const from = panelJSON(i - 1), to = panelJSON(i);
        if (!from || !to) return false;
        const out = carryLook(from, to);
        if (i === S.cur) { switching++; try { app.deserialize(out); } finally { switching--; } }
        else S.panels[i].snap = put(JSON.stringify(out));
        return true;
      });
    },

    compare() {
      if (S.cur < 1) { toast('Il confronto è disponibile dalla seconda vignetta.', { kind: 'info' }); return false; }
      if (cmp.isOpen) { cmp.close(); return false; }
      const prev = S.panels[S.cur - 1];
      const url = previews.get(prev.id) || thumbs.get(prev.id)?.url;
      if (!url) { toast('Manca l\'immagine della vignetta precedente: aprila una volta.', { kind: 'info' }); return false; }
      shell.closePanel?.();
      cmp.open(url, { before: `Prima · ${S.cur}`, after: `Dopo · ${S.cur + 1}` });
      return true;
    },
    page() {
      if (!S.panels.length) { toast('Nessuna vignetta: inizia la sequenza.', { kind: 'info' }); return null; }
      refreshWarnings(true);
      return openPage(api);
    },
    openContinuity() {
      if (!S.panels.length) { toast('Nessuna vignetta: inizia la sequenza.', { kind: 'info' }); return null; }
      return openContinuity(api);
    },
    refreshWarnings: (now) => refreshWarnings(now),

    setOpen(on) {
      S.open = !!on;
      strip.render();
    },

    balloons: () => curPanel()?.balloons || null,
    async addBalloon({ text = '', anchor, kind = 'parla' } = {}) {
      const ch = anchor === undefined ? app.selection?.character || null : anchor ? app.characters.find((c) => c.id === anchor || c === anchor) : null;
      let x = 0.5, y = 0.16;
      if (ch) {
        const W = app.canvas.clientWidth || 1, H = app.canvas.clientHeight || 1;
        const t = layer.tipImage({ anchor: ch.id, tip: null }, W, H);
        if (t) { x = Math.min(0.82, Math.max(0.18, t[0] / W + 0.12)); y = Math.min(0.8, Math.max(0.1, t[1] / H - 0.16)); }
      }
      const b = cleanBalloon({ text: text || 'Testo…', kind, x, y, anchor: ch?.id || null, tip: ch ? null : [x - 0.05, y + 0.14] });
      const r = await step('balloon', async () => { ensureStarted(); curPanel().balloons.push(b); return b; });
      if (r) { layer.select(b.id); if (!text) layer.editText(b.id); }
      return r;
    },

    async setAspect(frame) {
      const g = guides();
      if (!g) return false;
      return step('formato vignetta', async () => {
        ensureStarted();
        g.set(frame ? { frame, visible: true } : { frame: null });
        curPanel().aspect = frame || null;
        app.commit('formato vignetta');
        return true;
      });
    },

    drawBalloons(canvas) { const p = curPanel(); if (p?.balloons.length) layer.drawOn(canvas, p.balloons); return canvas; },
  };

  // ------------------------------------------------------------------ continuity cache
  let warnT = 0;
  function refreshWarnings(now = false) {
    clearTimeout(warnT);
    const run = () => {
      const next = new Map();
      const pr = app.direction?.pair?.()?.map((c) => c?.id).filter(Boolean);
      const pair = pr?.length === 2 ? pr : null;
      const jsons = new Map();
      const J = (i) => { if (!jsons.has(i)) jsons.set(i, panelJSON(i)); return jsons.get(i); };
      const camOf = (i) => (i === S.cur ? camRig()?.currentView?.() || S.panels[i].cam : S.panels[i].cam);
      for (let i = 1; i < S.panels.length; i++) {
        const a = S.panels[i - 1], b = S.panels[i];
        const ka = i - 1 === S.cur ? null : a.snap, kb = i === S.cur ? null : b.snap;
        const camA = camOf(i - 1), camB = camOf(i);
        const ck = ka && kb ? `${ka}|${kb}|${JSON.stringify([camA?.p, camB?.p, pair])}` : null;
        let w = ck ? warnCache.get(ck) : null;
        if (!w) {
          w = compareJSON(J(i - 1), J(i), camA, camB, pair);
          if (ck) warnCache.set(ck, w);
        }
        if (w.length) next.set(b.id, w);
      }
      if (warnCache.size > 400) warnCache.clear();
      warnMap = next;
      strip?.render();
      panelUI?.refresh();
    };
    if (now) run(); else warnT = setTimeout(run, 500);
  }

  // ------------------------------------------------------------------ UI
  const layer = new BalloonLayer(app, shell, {
    balloons: () => api.balloons(),
    change: (label, fn) => step(label, async () => { ensureStarted(); fn(curPanel().balloons); return true; }),
  });
  const strip = new Strip(app, shell, api);
  const cmp = new Compare(app, shell);
  let panelUI = null;

  shell.registerTool({
    id: 'sequence', group: 'camera', label: 'Vignette', icon: 'panelWide', order: 88, title: 'Sequenza di vignette',
    build(el) { panelUI = buildPanel(el); return { onShow: () => panelUI.refresh(), onHide: () => {} }; },
  });

  function buildPanel(el) {
    const status = h('div', { class: 'pv-seq-status' });
    const btn = (label, ic, fn, variant = '') => button({ label, icon: ic, variant, onClick: () => { haptic('tick'); fn(); } });
    const startBtn = btn('Inizia la sequenza', 'panelWide', () => api.start(), 'primary');
    const nextBtn = btn('Vignetta successiva', 'plus', () => api.next(), 'primary');
    const contBtn = btn('Continua vignetta', 'arrowUp', () => api.continueNext());
    const dupBtn = btn('Duplica', 'copy', () => api.duplicate(S.cur));
    const delBtn = btn('Elimina', 'trash', () => api.remove(S.cur), 'ghost');
    const cmpBtn = btn('Prima / Dopo', 'swap', () => api.compare());
    const pageBtn = btn('Lettura in miniatura', 'bookOpen', () => api.page());
    const contList = h('div', { class: 'pv-seq-panel-warn' });
    const checkBtn = btn('Controlla tutta la sequenza', 'checkCircle', () => api.openContinuity(), 'ghost');
    const alignBtn = btn('Allinea alla precedente', 'checkCircle', () => api.align(S.cur));
    const balBtn = btn('Aggiungi balloon', 'dialogue', () => api.addBalloon(), 'primary');
    const balNote = h('p', { class: 'pv-io-note' }, 'Trascina il balloon per spostarlo, tocca di nuovo per il testo; la punta si aggancia alla bocca di chi parla. Il balloon resta con questa vignetta e va nell\'immagine esportata.');
    const aspectChips = chips({
      items: [{ id: 'libero', label: 'Libero' }, ...FRAME_RATIOS.map((r) => ({ id: r.id, label: r.id }))],
      value: guides()?.state?.frame || 'libero',
      onSelect: (v) => { haptic('tick'); api.setAspect(v === 'libero' ? null : v); },
    });
    const stripToggle = btn('Mostra la striscia', 'panelWide', () => api.setOpen(!S.open), 'ghost');
    const saveBtn = app.projects?.openSaveSheet ? btn('Salva nel progetto', 'save', () => app.projects.openSaveSheet({ type: 'scene' }), 'ghost') : null;
    const rowEl = (...c) => h('div', { class: 'pv-seq-row' }, c);
    const secMain = section('Vignette', [status, rowEl(startBtn), rowEl(nextBtn, contBtn), rowEl(dupBtn, delBtn)]);
    const secCmp = section('Confronta e leggi', [rowEl(cmpBtn, pageBtn)]);
    const secCont = section('Continuità', [contList, rowEl(alignBtn, checkBtn)]);
    const secBal = section('Balloon', [rowEl(balBtn), balNote]);
    const secFmt = section('Formato della vignetta', [aspectChips, rowEl(stripToggle, saveBtn)]);
    el.append(h('div', { class: 'pv-seq-panel' }, secMain, secCmp, secCont, secBal, secFmt));
    return {
      refresh() {
        const n = S.panels.length;
        status.replaceChildren(icon('panelWide', 18), h('span', {}, n ? `Vignetta ${S.cur + 1} di ${n}` : 'Nessuna sequenza: la scena è una vignetta sola.'));
        startBtn.style.display = n ? 'none' : '';
        dupBtn.disabled = delBtn.disabled = !n;
        cmpBtn.disabled = S.cur < 1;
        pageBtn.disabled = !n;
        const w = curPanel() ? warnMap.get(curPanel().id) : null;
        contList.replaceChildren(w?.length ? h('ul', {}, w.map((x) => h('li', { class: x.kind }, icon('warning', 16), h('span', {}, x.text))))
          : h('p', { class: 'pv-io-note' }, S.cur > 0 ? 'Nessun salto rispetto alla vignetta precedente.' : 'Il controllo confronta ogni vignetta con la precedente: vestiti, capelli, oggetti in mano, ora del giorno e linea dei 180°.'));
        alignBtn.disabled = !(S.cur > 0 && w?.some((x) => x.kind !== 'axis' && x.kind !== 'time'));
        checkBtn.disabled = n < 2;
        stripToggle.querySelector('span').textContent = S.open ? 'Nascondi la striscia' : 'Mostra la striscia';
        stripToggle.disabled = !n;
        aspectChips.setValue?.(guides()?.state?.frame || 'libero');
      },
    };
  }

  // ------------------------------------------------------------------ app events
  app.addEventListener('loaded', () => {
    if (!switching && !gotScene && S.panels.length) {
      // a scene without panels (new scene, older file, undo before the first panel)
      S.panels = []; S.cur = 0;
      if (!app.history?.restoring) { thumbs.clear(); previews.clear(); }
      cmp.close();
    }
    gotScene = false;
    if (!switching) { refreshWarnings(); emitSoon(); thumbSoon(1200); }
  });
  app.addEventListener('history', (e) => {
    if (e.held || busy || !S.panels.length) return;
    refreshWarnings();
    thumbSoon();
  });
  app.addEventListener('selection', () => { if (layer.selected) layer.select(null); });

  app.sequence = api;
  registerVoice(app, api);
  emitSoon();

  return {
    serializeScene() {
      if (inner || !S.panels.length) return undefined;
      const hist = !!app.history?.capturing;
      return {
        v: 1, cur: S.cur, open: S.open,
        panels: S.panels.map((p) => {
          const o = { id: p.id, aspect: p.aspect || null, cam: p.cam || null, balloons: p.balloons.map((b) => ({ ...b, tip: b.tip ? [...b.tip] : null })) };
          if (p.snap) o.snap = hist ? { ref: p.snap } : JSON.parse(blobs.get(p.snap));
          if (!hist) { const t = thumbs.get(p.id); if (t) { o.thumb = t.url; o.ar = Math.round(t.ar * 1000) / 1000; } }
          return o;
        }),
      };
    },
    deserializeScene(obj, opts = {}) {
      gotScene = true;
      if (!obj || !Array.isArray(obj.panels) || !obj.panels.length) { S.panels = []; S.cur = 0; emitSoon(); return; }
      const cur = Math.min(obj.panels.length - 1, Math.max(0, obj.cur | 0));
      const panels = [];
      let newCur = 0;
      obj.panels.forEach((q, i) => {
        let snap = null;
        if (q.snap?.ref && blobs.has(q.snap.ref)) snap = q.snap.ref;
        else if (q.snap && typeof q.snap === 'object' && !q.snap.ref) snap = put(JSON.stringify(q.snap));
        if (i !== cur && !snap) return; // a panel that cannot be shown
        if (i === cur) newCur = panels.length;
        const p = { id: String(q.id || uid()), aspect: q.aspect || null, cam: q.cam || null, snap: i === cur ? null : snap, balloons: Array.isArray(q.balloons) ? q.balloons.map(cleanBalloon) : [] };
        if (!opts.fromHistory && typeof q.thumb === 'string' && q.thumb.startsWith('data:image/')) thumbs.set(p.id, { url: q.thumb, ar: +q.ar || 0.75 });
        panels.push(p);
      });
      S.panels = panels; S.cur = newCur; S.open = obj.open !== false;
      if (!opts.fromHistory) cmp.close();
      emitSoon();
    },
  };
}
