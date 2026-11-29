// Drawing pad over the 3D view (Schizzo -> posa): draw with a finger or the S Pen, undo the
// last stroke, clear; the recognizer runs after each stroke and shows its 2D joints (hollow =
// placed by default). "Correggi punti" drags the joints (44 px targets); Vista / Avanti-dietro
// menus; Applica = one undo step; "Interpreta con Claude" (opt-in, needs the voice key).
// Coordinates: canvas-height units relative to the 3D canvas rect (the same camera rays as
// the view), y down.
import { h, icon, toast, haptic, stageMenu, segmented } from '../ui/kit.js';
import { recognize, JOINTS, JOINT_LABEL, BONES, rdp } from './recognize.js';
import { FACINGS, LIMBS, cameraSnapshot } from './lift.js';

const HIT = 24; // px (48 px target)
const COL_L = '#3d8bfd', COL_R = '#ff8a3d', COL_C = '#9b6bff';
const colOf = (n) => (n.endsWith('.L') ? COL_L : n.endsWith('.R') ? COL_R : COL_C);

export class SketchPad {
  /** ctx: {app, onApply(state) -> Promise, onCloud(state) -> Promise} */
  constructor(ctx) {
    this.app = ctx.app; this.ctx = ctx;
    this.ch = null;
    this.reset();
    this._build();
  }

  reset() {
    this.strokes = []; this.joints = null; this.guessed = new Set(); this.manual = new Set();
    this.method = 'empty'; this.cam = null; this.aspect = 1; this.depth = null; this.name = '';
    this.facing = 'auto'; this.flips = {}; this.ground = true;
    this.mode = 'draw'; this._cur = null; this._drag = null; this._penSeen = false;
  }

  get isOpen() { return this.el.classList.contains('open'); }

  _build() {
    this.cv = h('canvas', { class: 'pv-sk-cv' });
    this.title = h('div', { class: 'pv-sk-title' }, 'Schizzo → posa');
    this.status = h('div', { class: 'pv-sk-status' });
    const close = h('button', { type: 'button', class: 'pv-icon-btn pv-sk-x', title: 'Chiudi', 'aria-label': 'Chiudi' }, icon('close', 22));
    close.addEventListener('click', () => this.close());
    this.hint = h('div', { class: 'pv-sk-hint' }, 'Disegna un omino: un cerchio per la testa, una linea per il busto, braccia e gambe. Basta anche una linea d\'azione.');
    this.modeSeg = segmented({ options: [{ value: 'draw', label: 'Disegna', icon: 'pen' }, { value: 'edit', label: 'Correggi punti', icon: 'tap' }], value: 'draw', onChange: (v) => this.setMode(v) });
    this.modeSeg.classList.add('pv-sk-mode');
    const undo = h('button', { type: 'button', class: 'pv-sk-btn icon', title: 'Annulla tratto', 'aria-label': 'Annulla tratto' }, icon('undo', 22));
    undo.addEventListener('click', () => this.undoStroke());
    const clear = h('button', { type: 'button', class: 'pv-sk-btn icon', title: 'Cancella tutto', 'aria-label': 'Cancella tutto' }, icon('trash', 22));
    clear.addEventListener('click', () => this.clear());
    this.viewBtn = h('button', { type: 'button', class: 'pv-sk-btn', title: 'Vista del corpo' }, icon('person', 18), h('span', {}, 'Vista'));
    this.viewBtn.addEventListener('click', () => this.viewMenu());
    this.limbBtn = h('button', { type: 'button', class: 'pv-sk-btn', title: 'Avanti / dietro e altre opzioni' }, icon('swap', 18), h('span', {}, 'Avanti / dietro'));
    this.limbBtn.addEventListener('click', () => this.limbMenu());
    this.cloudBtn = h('button', { type: 'button', class: 'pv-sk-btn cloud', title: 'Interpreta con Claude', 'aria-label': 'Interpreta con Claude' }, icon('sparkle', 18), h('span', {}, 'Interpreta con Claude'));
    this.cloudBtn.addEventListener('click', () => this.cloud());
    this.applyBtn = h('button', { type: 'button', class: 'pv-sk-btn primary', title: 'Applica la posa al personaggio' }, icon('check', 20), h('span', {}, 'Applica'));
    this.applyBtn.addEventListener('click', () => this.apply());
    const bar = h('div', { class: 'pv-sk-bar' }, this.modeSeg, undo, clear, this.viewBtn, this.limbBtn, this.cloudBtn, this.applyBtn);
    const top = h('div', { class: 'pv-sk-top' }, h('div', { class: 'pv-sk-head' }, this.title, this.status), close);
    this.el = h('div', { class: 'pv-sk', role: 'dialog', 'aria-label': 'Schizzo → posa', 'data-pv-chrome': '' }, this.cv, top, this.hint, bar);
    document.body.appendChild(this.el);
    const c = this.cv;
    c.addEventListener('pointerdown', (e) => this._down(e));
    c.addEventListener('pointermove', (e) => this._move(e));
    c.addEventListener('pointerup', (e) => this._up(e));
    c.addEventListener('pointercancel', (e) => this._up(e, true));
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    this._onResize = () => { if (this.isOpen) this._size(); };
    window.addEventListener('resize', this._onResize);
  }

  // ------------------------------------------------------------------ open / close
  open(ch, saved = null) {
    this.ch = ch;
    this.reset();
    if (saved) this.load(saved);
    this.el.classList.add('open');
    this._popBack = this.app.pushBackHandler(() => { this.close(); return true; });
    this._size();
    this._sync();
  }

  close() {
    if (!this.isOpen) return;
    this.el.classList.remove('open');
    this._popBack?.(); this._popBack = null;
    this.ch = null;
    this.ctx.onClose?.();
  }

  setMode(m) { this.mode = m; this.el.classList.toggle('editing', m === 'edit'); this.modeSeg.setValue?.(m); this._draw(); }

  _size() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cv.width = Math.round(window.innerWidth * dpr); this.cv.height = Math.round(window.innerHeight * dpr);
    this._dpr = dpr;
    this._draw();
  }

  /** the 3D canvas rect: sketch units are relative to it */
  _rect() { return this.app.canvas.getBoundingClientRect(); }
  _toU(e) { const r = this._rect(); return { x: (e.clientX - r.left) / r.height, y: (e.clientY - r.top) / r.height }; }
  _toPx(q) { const r = this._rect(); return { x: r.left + q.x * r.height, y: r.top + q.y * r.height }; }

  // ------------------------------------------------------------------ input
  _down(e) {
    if (e.pointerType === 'pen') this._penSeen = true;
    if (this._cur || this._drag) return;
    const p = this._toU(e);
    // joints: dragged in "Correggi punti" (and by the pen's button / a press right on a dot)
    const j = this._jointAt(e.clientX, e.clientY);
    if (j && (this.mode === 'edit' || e.pointerType === 'mouse' && e.button === 2)) {
      this._drag = { id: e.pointerId, name: j };
      this.cv.setPointerCapture?.(e.pointerId);
      haptic('tick');
      e.preventDefault();
      return;
    }
    if (this.mode !== 'draw') return;
    // palm rejection: once the S Pen drew, fingers do not draw
    if (this._penSeen && e.pointerType === 'touch') return;
    if (!this.strokes.length) {
      // the camera the figure is drawn through (the lift casts the joints with it)
      this.cam = cameraSnapshot(this.app.camera);
      const r = this._rect(); this.aspect = r.width / r.height;
    }
    this._cur = { id: e.pointerId, pts: [p] };
    this.cv.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  }

  _move(e) {
    if (this._drag && e.pointerId === this._drag.id) {
      const p = this._toU(e);
      this.joints[this._drag.name] = p;
      this.manual.add(this._drag.name); this.guessed.delete(this._drag.name);
      this._dragLabel = { name: this._drag.name, p };
      this._draw();
      return;
    }
    if (!this._cur || e.pointerId !== this._cur.id) return;
    const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (list.length ? list : [e])) this._cur.pts.push(this._toU(ev));
    this._draw();
  }

  _up(e, cancelled = false) {
    if (this._drag && e.pointerId === this._drag.id) { this._drag = null; this._dragLabel = null; this._draw(); this._sync(); return; }
    if (!this._cur || e.pointerId !== this._cur.id) return;
    const s = this._cur.pts; this._cur = null;
    if (!cancelled && s.length >= 2) { this.strokes.push(s); this.depth = null; this.name = ''; this.recognize(); }
    this._draw();
  }

  _jointAt(x, y) {
    if (!this.joints) return null;
    let best = null, bd = HIT;
    for (const n of JOINTS) {
      const q = this.joints[n]; if (!q) continue;
      const p = this._toPx(q);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  // ------------------------------------------------------------------ actions
  recognize() {
    const r = recognize(this.strokes);
    this.method = r.method;
    if (!r.joints) { this.joints = null; this.guessed = new Set(); this._sync(); return; }
    const keep = this.joints && this.manual.size ? Object.fromEntries([...this.manual].map((n) => [n, this.joints[n]])) : {};
    this.joints = { ...r.joints, ...keep };
    this.guessed = new Set([...r.guessed].filter((n) => !this.manual.has(n)));
    this._sync();
  }

  undoStroke() {
    if (!this.strokes.length) return;
    haptic('tick');
    this.strokes.pop();
    this.depth = null; this.name = '';
    if (this.strokes.length) this.recognize(); else { this.joints = null; this.manual.clear(); this.method = 'empty'; this.cam = null; }
    this._sync(); this._draw();
  }

  clear() {
    haptic('tick');
    this.strokes = []; this.joints = null; this.manual.clear(); this.guessed = new Set(); this.method = 'empty';
    this.depth = null; this.name = ''; this.cam = null;
    this._sync(); this._draw();
  }

  swapSides() {
    if (!this.joints) return;
    const J = {};
    for (const [n, q] of Object.entries(this.joints)) J[n.replace(/\.(L|R)$/, (m, s) => (s === 'L' ? '.R' : '.L'))] = q;
    this.joints = J;
    const sw = (set) => new Set([...set].map((n) => n.replace(/\.(L|R)$/, (m, s) => (s === 'L' ? '.R' : '.L'))));
    this.guessed = sw(this.guessed); this.manual = sw(this.manual);
    if (this.depth) { const D = {}; for (const [n, z] of Object.entries(this.depth)) D[n.replace(/\.(L|R)$/, (m, s) => (s === 'L' ? '.R' : '.L'))] = z; this.depth = D; }
    this._draw();
  }

  viewMenu() {
    const r = this.viewBtn.getBoundingClientRect();
    stageMenu(FACINGS.map((f) => ({ id: f.id, label: f.label, checkable: true, checked: this.facing === f.id, onClick: () => { this.facing = f.id; this._sync(); } })),
      { x: r.left + r.width / 2, y: r.top, title: 'Vista del corpo', subtitle: 'Come è girata la figura che hai disegnato' });
  }

  limbMenu() {
    const r = this.limbBtn.getBoundingClientRect();
    const items = [{ header: 'Inverti avanti / dietro' }];
    for (const l of LIMBS) {
      items.push({ id: l.id, label: l.label, checkable: true, checked: !!this.flips[l.id], keepOpen: true,
        onClick: () => { this.flips[l.id] = !this.flips[l.id]; m.card.querySelector(`[data-id="${l.id}"]`)?.classList.toggle('checked', !!this.flips[l.id]); this._sync(); } });
    }
    items.push({ separator: true });
    items.push({ id: 'ground', label: 'Appoggia a terra', checkable: true, checked: this.ground, keepOpen: true,
      onClick: () => { this.ground = !this.ground; m.card.querySelector('[data-id="ground"]')?.classList.toggle('checked', this.ground); } });
    items.push({ id: 'swap', label: 'Scambia sinistra e destra', icon: 'swap', onClick: () => this.swapSides() });
    const m = stageMenu(items, { x: r.left + r.width / 2, y: r.top, title: 'Arti', columns: window.innerHeight < 500 ? 2 : 1 });
  }

  state() {
    return {
      v: 1, aspect: this.aspect, cam: this.cam || cameraSnapshot(this.app.camera), strokes: this.strokes, joints: this.joints,
      guessed: [...this.guessed], facing: this.facing, flips: { ...this.flips }, depth: this.depth, ground: this.ground, name: this.name, method: this.method,
    };
  }

  async apply() {
    if (!this.ch) { toast('Seleziona un personaggio', { kind: 'info' }); return; }
    if (!this.joints) { toast('Disegna prima una figura', { kind: 'info' }); return; }
    haptic('light');
    this.applyBtn.disabled = true;
    try { await this.ctx.onApply(this.state()); } finally { this.applyBtn.disabled = false; }
  }

  async cloud() {
    if (this._busy) { this._abort?.abort(); return; }
    this._busy = true; this.el.classList.add('busy');
    this.cloudBtn.querySelector('span').textContent = 'Chiedo a Claude…';
    this._abort = typeof AbortController === 'function' ? new AbortController() : null;
    try {
      const r = await this.ctx.onCloud(this.state(), this._abort?.signal);
      if (r?.ok) {
        this.joints = r.joints; this.depth = r.depth; this.facing = r.facing; this.name = r.name;
        this.guessed = new Set(); this.manual = new Set(JOINTS); this.method = 'cloud';
        this._sync(); this._draw();
      }
    } finally {
      this._busy = false; this.el.classList.remove('busy'); this._abort = null;
      this.cloudBtn.querySelector('span').textContent = 'Interpreta con Claude';
    }
  }

  /** packs the state for ch.data.sketch (rounded, strokes simplified) */
  pack() {
    const r = (v) => Math.round(v * 1e4) / 1e4;
    const strokes = this.strokes.slice(-60).map((p) => { const k = rdp(p, 0.0015); return k.flatMap((i) => [r(p[i].x), r(p[i].y)]); });
    const joints = this.joints ? Object.fromEntries(Object.entries(this.joints).map(([n, q]) => [n, [r(q.x), r(q.y)]])) : null;
    return { v: 1, aspect: r(this.aspect), cam: this.cam, strokes, joints, guessed: [...this.guessed], manual: [...this.manual], facing: this.facing, flips: { ...this.flips }, depth: this.depth, ground: this.ground, name: this.name, method: this.method };
  }

  load(s) {
    if (!s || s.v !== 1) return;
    this.strokes = (s.strokes || []).map((f) => { const p = []; for (let i = 0; i + 1 < f.length; i += 2) p.push({ x: f[i], y: f[i + 1] }); return p; }).filter((p) => p.length >= 2);
    this.joints = s.joints ? Object.fromEntries(Object.entries(s.joints).map(([n, a]) => [n, { x: a[0], y: a[1] }])) : null;
    this.guessed = new Set(s.guessed || []); this.manual = new Set(s.manual || []);
    this.cam = s.cam || null; this.aspect = s.aspect || 1; this.facing = s.facing || 'auto'; this.flips = { ...(s.flips || {}) };
    this.depth = s.depth || null; this.ground = s.ground !== false; this.name = s.name || ''; this.method = s.method || 'graph';
  }

  // ------------------------------------------------------------------ view
  _sync() {
    const n = this.ch?.name || '';
    this.title.textContent = n ? `Schizzo → posa · ${n}` : 'Schizzo → posa';
    const f = FACINGS.find((x) => x.id === this.facing);
    const flips = LIMBS.filter((l) => this.flips[l.id]).length;
    const what = !this.joints ? 'Disegna la figura' : this.method === 'cloud' ? `Claude: ${this.name || 'posa riconosciuta'}` : this.method === 'line' ? 'Linea d\'azione: braccia e gamba libera stimate' : 'Figura riconosciuta';
    this.status.textContent = `${what} · ${f?.id === 'auto' ? 'vista automatica' : f?.label.toLowerCase()}${flips ? ` · ${flips} invertit${flips > 1 ? 'i' : 'o'}` : ''}`;
    this.el.classList.toggle('empty', !this.strokes.length);
    this.applyBtn.disabled = !this.joints;
    this.cloudBtn.classList.toggle('nokey', !this.ctx.cloudReady?.());
    this._draw();
  }

  _draw() {
    const c = this.cv, g = c.getContext('2d'), dpr = this._dpr || 1;
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    g.lineCap = 'round'; g.lineJoin = 'round';
    const ink = (p, w, col) => {
      g.strokeStyle = col; g.lineWidth = w; g.beginPath();
      p.forEach((q, i) => { const s = this._toPx(q); if (i) g.lineTo(s.x, s.y); else g.moveTo(s.x, s.y); });
      g.stroke();
    };
    const editing = this.mode === 'edit';
    for (const p of this.strokes) ink(p, 3.5, editing ? 'rgba(30,30,36,.35)' : '#1d1d24');
    if (this._cur) ink(this._cur.pts, 3.5, '#1d1d24');
    if (!this.joints) return;
    const J = this.joints;
    for (const [a, b] of BONES) {
      if (!J[a] || !J[b]) continue;
      const pa = this._toPx(J[a]), pb = this._toPx(J[b]);
      g.strokeStyle = colOf(b) + (editing ? 'ee' : '99'); g.lineWidth = editing ? 4 : 3;
      g.setLineDash(this.guessed.has(a) || this.guessed.has(b) ? [6, 6] : []);
      g.beginPath(); g.moveTo(pa.x, pa.y); g.lineTo(pb.x, pb.y); g.stroke();
    }
    g.setLineDash([]);
    for (const n of JOINTS) {
      const q = J[n]; if (!q) continue;
      const p = this._toPx(q), rr = editing ? 9 : 6;
      g.beginPath(); g.arc(p.x, p.y, rr, 0, Math.PI * 2);
      g.fillStyle = this.guessed.has(n) ? '#fff' : colOf(n); g.fill();
      g.lineWidth = 2.5; g.strokeStyle = this.guessed.has(n) ? colOf(n) : '#fff'; g.stroke();
    }
    if (this._dragLabel) {
      const p = this._toPx(this._dragLabel.p), t = JOINT_LABEL[this._dragLabel.name] || '';
      g.font = '600 14px system-ui, sans-serif';
      const w = g.measureText(t).width + 16;
      const y = Math.max(20, p.y - 44);
      g.fillStyle = 'rgba(20,22,28,.88)'; g.beginPath(); g.roundRect?.(p.x - w / 2, y - 14, w, 28, 14); g.fill();
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, p.x, y);
    }
  }
}
