// Speech balloons of a panel (vignetta). One drawing function serves the screen, the
// thumbnails and the exported image, so what is seen is what is exported.
//
// Balloon (stored in the panel, normalized to the camera image — the exported picture —
// so it stays where it was put for that panel's camera):
//   {id, text, kind: 'parla'|'pensa'|'urla'|'didascalia', x, y (center, 0..1), fs (font size as a
//    fraction of the image height), tip: [x, y] | null (end of the tail, 0..1), anchor: character id
//    | null (the tail follows that character's mouth)}
// On screen: a 2D canvas over the view (no pointer events) draws them through the view offset
// mapping (io/viewOffset.js: p' = C + s (p - center)); transparent DOM boxes over each balloon and
// a round handle at the tail tip take the touches (drag = move, tap = select, tap again = text).
import * as THREE from 'three';
import { h, icon, haptic, promptDialog } from '../ui/kit.js';

export const KINDS = [
  { id: 'parla', label: 'Parla' }, { id: 'pensa', label: 'Pensa' },
  { id: 'urla', label: 'Urla' }, { id: 'didascalia', label: 'Didascalia' },
];
const FONT = '"Comic Neue", "Comic Sans MS", "Chalkboard SE", system-ui, sans-serif';
const _v = new THREE.Vector3();

export function cleanBalloon(b) {
  const n = (v, d) => (Number.isFinite(+v) ? Math.min(1.2, Math.max(-0.2, +v)) : d);
  return {
    id: String(b?.id || 'bl' + Math.random().toString(36).slice(2, 8)),
    text: String(b?.text ?? '').slice(0, 400),
    kind: KINDS.some((k) => k.id === b?.kind) ? b.kind : 'parla',
    x: n(b?.x, 0.5), y: n(b?.y, 0.18),
    fs: Math.min(0.08, Math.max(0.01, +b?.fs || 0.024)),
    tip: Array.isArray(b?.tip) && b.tip.length === 2 ? [n(b.tip[0], 0.5), n(b.tip[1], 0.5)] : null,
    anchor: b?.anchor ? String(b.anchor) : null,
  };
}

function wrap(ctx, text, maxW) {
  const out = [];
  for (const para of String(text || ' ').split('\n')) {
    let line = '';
    for (const w of para.split(/\s+/)) {
      const t = line ? line + ' ' + w : w;
      if (line && ctx.measureText(t).width > maxW) { out.push(line); line = w; } else line = t;
    }
    out.push(line || ' ');
  }
  return out.slice(0, 12);
}

/** Geometry of balloon b on an image of W×H px. */
export function layout(ctx, b, W, H) {
  const fs = Math.max(7, b.fs * H);
  ctx.font = `600 ${fs}px ${FONT}`;
  const lines = wrap(ctx, b.text || '…', Math.max(fs * 6, 0.4 * W));
  const lh = fs * 1.16;
  let tw = 0;
  for (const l of lines) tw = Math.max(tw, ctx.measureText(l).width);
  const cap = b.kind === 'didascalia';
  const w = tw + 2 * (cap ? fs * 0.6 : fs * 0.55), hh = lines.length * lh + 2 * (cap ? fs * 0.45 : fs * 0.4);
  const k = cap ? 1 : b.kind === 'urla' ? 1.32 : 1.2;
  return { fs, lines, lh, cx: b.x * W, cy: b.y * H, rx: (w / 2) * k, ry: (hh / 2) * (cap ? 1 : k + 0.06), w, h: hh, cap };
}

/** Draws one balloon; tip = [x, y] image px or null. */
export function drawBalloon(ctx, b, W, H, tip) {
  const L = layout(ctx, b, W, H);
  const { cx, cy, rx, ry, fs } = L;
  const lw = Math.max(1, fs * 0.085);
  const path = () => {
    ctx.beginPath();
    if (L.cap) ctx.rect(cx - L.w / 2, cy - L.h / 2, L.w, L.h);
    else if (b.kind === 'urla') {
      const n = 22;
      for (let i = 0; i <= n * 2; i++) {
        const a = (i / (n * 2)) * Math.PI * 2, r = i % 2 ? 0.86 : 1.08;
        const x = cx + Math.cos(a) * rx * r, y = cy + Math.sin(a) * ry * r;
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      }
      ctx.closePath();
    } else if (b.kind === 'pensa') {
      ctx.ellipse(cx, cy, rx * 0.92, ry * 0.88, 0, 0, Math.PI * 2);
      const n = Math.max(8, Math.round((rx + ry) / (fs * 0.9)));
      const r = Math.min(rx, ry) * 0.36;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2, x = cx + Math.cos(a) * rx * 0.88, y = cy + Math.sin(a) * ry * 0.84;
        ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2);
      }
    } else ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    if (!tip || L.cap) return;
    const dx = tip[0] - cx, dy = tip[1] - cy, len = Math.hypot(dx, dy);
    if (len < Math.min(rx, ry) * 1.05) return;
    const ux = dx / len, uy = dy / len;
    const gap = Math.min(len * 0.1, fs * 0.5);
    const ex = tip[0] - ux * gap, ey = tip[1] - uy * gap;
    if (b.kind === 'pensa') {
      // little bubbles toward the thinker
      const edge = 1 / Math.hypot(ux / rx, uy / ry);
      for (let i = 0; i < 3; i++) {
        const t = (i + 1) / 3.6, d = edge + (len - gap - edge) * t, r = fs * (0.5 - i * 0.13);
        const x = cx + ux * d, y = cy + uy * d;
        ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      return;
    }
    const bw = Math.min(rx, ry) * 0.34, px = -uy * bw, py = ux * bw;
    const bx = cx + ux * Math.min(rx, ry) * 0.5, by = cy + uy * Math.min(rx, ry) * 0.5;
    ctx.moveTo(bx + px, by + py);
    ctx.quadraticCurveTo(bx + ux * len * 0.45 + px * 0.2, by + uy * len * 0.45 + py * 0.2, ex, ey);
    ctx.quadraticCurveTo(bx + ux * len * 0.4 - px * 0.6, by + uy * len * 0.4 - py * 0.6, bx - px, by - py);
    ctx.closePath();
  };
  ctx.save();
  ctx.lineJoin = 'round';
  // outline of the union: a thick stroke under the fill (no line where the tail meets the body)
  path(); ctx.lineWidth = lw * 2; ctx.strokeStyle = '#141414'; ctx.stroke();
  path(); ctx.fillStyle = L.cap ? '#fff4c2' : '#ffffff'; ctx.fill('nonzero');
  ctx.fillStyle = '#141414';
  ctx.font = `${b.kind === 'urla' ? 800 : 600} ${fs}px ${FONT}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const y0 = cy - (L.lines.length * L.lh) / 2 + L.lh / 2;
  L.lines.forEach((l, i) => ctx.fillText(l, cx, y0 + i * L.lh));
  ctx.restore();
  return L;
}

export class BalloonLayer {
  /** seq: {balloons() -> array | null, change(label, fn), app, onSelect?} */
  constructor(app, shell, seq) {
    this.app = app; this.shell = shell; this.seq = seq;
    this.selected = null;
    this.canvas = h('canvas', { class: 'pv-seq-bcanvas passthrough' });
    this.hits = h('div', { class: 'pv-seq-bhits' });
    this.tipEl = h('div', { class: 'pv-seq-btip', title: 'Trascina la punta verso chi parla' });
    this.bar = h('div', { class: 'pv-seq-bbar' });
    shell.overlay.append(this.canvas, this.hits);
    this._els = new Map();
    this._dragging = null;
    this._buildBar();
    this._bindTip();
    app.addAfterRenderHook(() => this.draw());
    shell.addEventListener?.('layout', () => this.draw());
    window.addEventListener('resize', () => this.draw());
  }

  /** view mapping: image px (unshifted camera, W×H = canvas CSS size) -> overlay px */
  _map() {
    const c = this.app.canvas, W = c.clientWidth || 1, H = c.clientHeight || 1;
    const vo = this.app.modules?.ui?.viewOffset?.cur || { s: 1, ox: 0, oy: 0 };
    const s = vo.s || 1;
    const cr = c.getBoundingClientRect(), or = this.shell.overlay.getBoundingClientRect();
    return { W, H, s, x0: cr.left - or.left + W / 2 + (vo.ox || 0) - (s * W) / 2, y0: cr.top - or.top + H / 2 + (vo.oy || 0) - (s * H) / 2, offL: cr.left - or.left, offT: cr.top - or.top };
  }

  /** Mouth of a character (world), or null. */
  mouth(id) {
    const ch = this.app.characters.find((c) => c.id === id);
    if (!ch || ch.root?.visible === false) return null;
    const d = this.app.direction;
    try {
      if (d?.eyesWorld) d.eyesWorld(ch, _v);
      else { ch.root.updateMatrixWorld(true); _v.setFromMatrixPosition(ch.root.matrixWorld); _v.y += 1.55 * (ch.root.scale?.y || 1); }
    } catch { return null; }
    _v.y -= 0.075 * (ch.root.scale?.y || 1);
    return _v;
  }

  /** Tail end of b in image px of an image W×H (the unshifted camera view), or null. */
  tipImage(b, W, H) {
    if (this._tipDrag && b.id && b.id === this.selected) return [this._tipDrag[0] * W, this._tipDrag[1] * H];
    if (b.anchor) {
      const p = this.mouth(b.anchor);
      if (p) {
        const cam = this.app.camera;
        cam.updateMatrixWorld();
        p.project(cam); // on-screen projection (view offset included)
        if (p.z < 1) {
          const m = this._map();
          const sx = ((p.x + 1) / 2) * m.W, sy = ((1 - p.y) / 2) * m.H; // canvas px on screen
          // back to the unshifted image, then to W×H
          const ix = (sx + m.offL - m.x0) / m.s, iy = (sy + m.offT - m.y0) / m.s;
          return [(ix / m.W) * W, (iy / m.H) * H];
        }
      }
    }
    return b.tip ? [b.tip[0] * W, b.tip[1] * H] : null;
  }

  /** Draws the balloons of `list` on a captured image (export, thumbnails). */
  drawOn(canvas, list) {
    if (!list?.length) return canvas;
    const g = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
    for (const b of list) drawBalloon(g, b, W, H, this.tipImage(b, W, H));
    return canvas;
  }

  draw() {
    const list = this.seq.balloons() || [];
    const cv = this.canvas;
    if (!list.length) {
      if (cv.width) { cv.width = 0; cv.height = 0; }
      if (this._els.size) { this.hits.replaceChildren(); this._els.clear(); }
      this.tipEl.remove(); this.bar.remove();
      return;
    }
    const m = this._map();
    const or = this.shell.overlay.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const OW = Math.max(1, Math.round(or.width * dpr)), OH = Math.max(1, Math.round(or.height * dpr));
    if (cv.width !== OW || cv.height !== OH) { cv.width = OW; cv.height = OH; }
    const g = cv.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, OW, OH);
    g.setTransform(dpr * m.s, 0, 0, dpr * m.s, dpr * m.x0, dpr * m.y0);
    const seen = new Set();
    for (const b of list) {
      const tip = this.tipImage(b, m.W, m.H);
      const L = drawBalloon(g, b, m.W, m.H, tip);
      seen.add(b.id);
      let el = this._els.get(b.id);
      if (!el) { el = this._makeHit(b.id); this._els.set(b.id, el); this.hits.append(el); }
      const pad = 4;
      el.style.left = (m.x0 + m.s * (L.cx - L.rx) - pad) + 'px';
      el.style.top = (m.y0 + m.s * (L.cy - L.ry) - pad) + 'px';
      el.style.width = (m.s * 2 * L.rx + 2 * pad) + 'px';
      el.style.height = (m.s * 2 * L.ry + 2 * pad) + 'px';
      el.classList.toggle('sel', this.selected === b.id);
      if (this.selected === b.id) {
        const t = tip || [L.cx, L.cy + L.ry * 1.8];
        if (b.kind !== 'didascalia') {
          this.tipEl.style.left = (m.x0 + m.s * t[0]) + 'px';
          this.tipEl.style.top = (m.y0 + m.s * t[1]) + 'px';
          this.tipEl.classList.toggle('anchored', !!b.anchor);
          if (!this.tipEl.isConnected) this.hits.append(this.tipEl);
        } else this.tipEl.remove();
        const bx = m.x0 + m.s * L.cx, by = m.y0 + m.s * (L.cy - L.ry) - 8;
        this.bar.style.left = Math.max(8, Math.min(or.width - 8, bx)) + 'px';
        this.bar.style.top = Math.max(52, by) + 'px';
        if (!this.bar.isConnected) this.hits.append(this.bar);
      }
    }
    for (const [id, el] of this._els) if (!seen.has(id)) { el.remove(); this._els.delete(id); }
    if (!this.selected || !seen.has(this.selected)) { this.selected = null; this.tipEl.remove(); this.bar.remove(); }
  }

  select(id) { this.selected = id; this.draw(); }

  _find(id) { return (this.seq.balloons() || []).find((b) => b.id === id) || null; }

  _toImage(e) {
    const m = this._map(), or = this.shell.overlay.getBoundingClientRect();
    return [((e.clientX - or.left - m.x0) / m.s) / m.W, ((e.clientY - or.top - m.y0) / m.s) / m.H];
  }

  _makeHit(id) {
    const el = h('div', { class: 'pv-seq-bhit', role: 'button', 'aria-label': 'Balloon' });
    let start = null, moved = false;
    el.addEventListener('pointerdown', (e) => {
      const b = this._find(id);
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      el.setPointerCapture?.(e.pointerId);
      const p = this._toImage(e);
      start = { x: e.clientX, y: e.clientY, dx: b.x - p[0], dy: b.y - p[1], bx: b.x, by: b.y };
      moved = false;
    });
    el.addEventListener('pointermove', (e) => {
      if (!start) return;
      if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 7) return;
      moved = true;
      const b = this._find(id);
      if (!b) return;
      const p = this._toImage(e);
      b.x = Math.min(1, Math.max(0, p[0] + start.dx)); b.y = Math.min(1, Math.max(0, p[1] + start.dy));
      this.draw();
    });
    const end = (e, cancel) => {
      if (!start) return;
      const s = start; start = null;
      const b = this._find(id);
      if (!b) return;
      if (moved) {
        const x = b.x, y = b.y;
        b.x = s.bx; b.y = s.by; // the change is made (and recorded) by seq.change
        if (!cancel) this.seq.change('balloon spostato', () => { const t = this._find(id); if (t) { t.x = x; t.y = y; } });
        else this.draw();
        return;
      }
      if (cancel) return;
      haptic('tick');
      if (this.selected === id) this.editText(id); else this.select(id);
    };
    el.addEventListener('pointerup', (e) => end(e, false));
    el.addEventListener('pointercancel', (e) => end(e, true));
    return el;
  }

  _bindTip() {
    let on = false;
    const el = this.tipEl;
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); el.setPointerCapture?.(e.pointerId); on = true; });
    el.addEventListener('pointermove', (e) => {
      if (!on) return;
      this._tipDrag = this._toImage(e);
      this.draw();
    });
    const end = (cancel) => {
      if (!on) return;
      on = false;
      const tip = this._tipDrag, b = this._find(this.selected);
      this._tipDrag = null;
      if (!b || !tip || cancel) { this.draw(); return; }
      // near a mouth: the tail sticks to that character
      const m = this._map();
      let best = null, bd = 48 / m.s;
      for (const ch of this.app.characters) {
        const t = this.tipImage({ anchor: ch.id, tip: null }, m.W, m.H);
        if (!t) continue;
        const d = Math.hypot(t[0] - tip[0] * m.W, t[1] - tip[1] * m.H);
        if (d < bd) { bd = d; best = ch.id; }
      }
      const id = b.id;
      this.seq.change(best ? 'balloon a chi parla' : 'punta del balloon', () => {
        const t = this._find(id);
        if (!t) return;
        t.anchor = best; t.tip = [Math.min(1.2, Math.max(-0.2, tip[0])), Math.min(1.2, Math.max(-0.2, tip[1]))];
      });
      if (best) haptic('tick');
    };
    el.addEventListener('pointerup', () => end(false));
    el.addEventListener('pointercancel', () => end(true));
  }

  _buildBar() {
    const btn = (ic, title, fn) => {
      const b = h('button', { type: 'button', class: 'pv-seq-bbtn', title, 'aria-label': title }, icon(ic, 20));
      b.addEventListener('pointerdown', (e) => e.stopPropagation());
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      return b;
    };
    this.bar.append(
      btn('edit', 'Testo', () => this.selected && this.editText(this.selected)),
      btn('dialogue', 'Forma', () => {
        const id = this.selected, b = this._find(id);
        if (!b) return;
        const i = KINDS.findIndex((k) => k.id === b.kind);
        const next = KINDS[(i + 1) % KINDS.length].id;
        this.seq.change('forma del balloon', () => { const t = this._find(id); if (t) t.kind = next; });
      }),
      btn('zoom', 'Più grande', () => this._size(1.15)),
      btn('trash', 'Elimina', () => {
        const id = this.selected;
        this.selected = null;
        this.seq.change('balloon eliminato', (list) => { const i = list.findIndex((b) => b.id === id); if (i >= 0) list.splice(i, 1); });
      }),
      btn('close', 'Fine', () => this.select(null)),
    );
  }

  _size(k) {
    const id = this.selected, b = this._find(id);
    if (!b) return;
    const fs = b.fs * k > 0.06 ? 0.018 : b.fs * k; // past the largest size it starts again from the smallest
    this.seq.change('dimensione del balloon', () => { const t = this._find(id); if (t) t.fs = fs; });
  }

  async editText(id) {
    const b = this._find(id);
    if (!b) return;
    const text = await promptDialog('Testo del balloon', b.text, { maxLength: 400, placeholder: 'Scrivi la battuta' });
    if (text == null) return;
    this.seq.change('testo del balloon', () => { const t = this._find(id); if (t) t.text = String(text).slice(0, 400); });
  }
}
