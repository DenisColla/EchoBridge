// Sequence UI: the strip of panels at the bottom of the view, Prima / Dopo, Lettura in
// miniatura (the page) and the continuity sheet. State and actions live in index.js (seq).
import { h, icon, iconButton, haptic, toast, modal, stageMenu, sheetMenu, segmented } from '../ui/kit.js';

const TH = 52; // thumbnail height (px); the buttons are >= 44 px
const STRIP_H = TH + 14;

// ---------------------------------------------------------------- strip
export class Strip {
  constructor(app, shell, seq) {
    this.app = app; this.shell = shell; this.seq = seq;
    this.el = h('div', { class: 'pv-seq-strip', role: 'toolbar', 'aria-label': 'Vignette' });
    this.list = h('div', { class: 'pv-seq-thumbs' });
    const hide = iconButton({ icon: 'chevronDown', title: 'Nascondi le vignette', onClick: () => { haptic('tick'); seq.setOpen(false); } });
    const add = iconButton({ icon: 'plus', title: 'Vignetta successiva', onClick: () => { haptic('tick'); seq.next(); } });
    add.classList.add('pv-seq-add');
    const more = iconButton({ icon: 'more', title: 'Altro', onClick: () => this.moreMenu(more) });
    this.el.append(hide, this.list, add, more);
    this.pill = h('button', { type: 'button', class: 'pv-seq-pill', title: 'Mostra le vignette' });
    this.pill.addEventListener('click', () => { haptic('tick'); seq.setOpen(true); });
    shell.overlay.append(this.el, this.pill);
    shell.addEventListener?.('layout', () => this.place());
    this._key = '';
  }

  get visible() {
    const s = this.seq;
    return s.count > 0 && s.open && !(this.shell.mode === 'sheet' && this.shell.active);
  }

  place() {
    const s = this.seq, shell = this.shell;
    const show = this.visible;
    const pill = s.count > 0 && !show && !(shell.mode === 'sheet' && shell.active);
    this.el.classList.toggle('on', show);
    this.pill.classList.toggle('on', pill);
    const safeB = shell.safeInsets?.().bottom || 0;
    const extra = show ? STRIP_H + (shell.mode === 'side' ? safeB : 0) : 0;
    shell.setBottomExtra?.(extra);
    const ins = shell.getViewInsets?.() || { left: 0, right: 0, bottom: 0 };
    this.el.style.left = ins.left + 'px';
    this.el.style.right = ins.right + 'px';
    this.el.style.bottom = Math.max(0, ins.bottom - extra) + (shell.mode === 'side' ? safeB : 0) + 'px';
    this.el.style.height = STRIP_H + 'px';
    if (pill) this.pill.replaceChildren(icon('panelWide', 18), h('span', {}, `Vignetta ${s.cur + 1}/${s.count}`), icon('chevronUp', 16));
  }

  render() {
    const s = this.seq;
    const key = JSON.stringify([s.cur, s.panels.map((p) => [p.id, s.thumb(p.id)?.url?.length || 0, s.warnings(p.id)?.length || 0])]);
    if (key !== this._key) {
      this._key = key;
      this.list.replaceChildren(...s.panels.map((p, i) => this.thumbEl(p, i)));
      const curEl = this.list.children[s.cur];
      curEl?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
    this.place();
  }

  thumbEl(p, i) {
    const s = this.seq, t = s.thumb(p.id), warn = s.warnings(p.id);
    const ar = Math.min(2.2, Math.max(0.6, t?.ar || 0.75));
    const b = h('button', { type: 'button', class: 'pv-seq-th' + (i === s.cur ? ' cur' : ''), title: `Vignetta ${i + 1}`, style: `width:${Math.max(44, Math.round(TH * ar))}px` },
      t?.url ? h('img', { src: t.url, alt: '', draggable: 'false' }) : null,
      h('span', { class: 'n' }, String(i + 1)),
      warn?.length ? h('span', { class: 'w', title: warn.map((w) => w.text).join('\n') }, '!') : null);
    let timer = 0, long = false, x0 = 0, y0 = 0;
    b.addEventListener('pointerdown', (e) => {
      long = false; x0 = e.clientX; y0 = e.clientY;
      clearTimeout(timer);
      timer = setTimeout(() => { long = true; haptic('medium'); this.panelMenu(i, { x: x0, y: y0 }); }, 480);
    });
    b.addEventListener('pointermove', (e) => { if (Math.hypot(e.clientX - x0, e.clientY - y0) > 8) clearTimeout(timer); });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => clearTimeout(timer));
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      if (long) { long = false; return; }
      haptic('tick');
      if (i !== s.cur) s.go(i);
    });
    return b;
  }

  panelMenu(i, at) {
    const s = this.seq, n = s.count;
    stageMenu([
      { id: 'go', label: 'Apri', icon: 'eye', disabled: i === s.cur, onClick: () => s.go(i) },
      { id: 'dup', label: 'Duplica', icon: 'copy', onClick: () => s.duplicate(i) },
      { row: [
        { id: 'l', label: 'Sposta prima', icon: 'chevronLeft', disabled: i === 0, onClick: () => s.move(i, -1) },
        { id: 'r', label: 'Sposta dopo', icon: 'chevronRight', disabled: i === n - 1, onClick: () => s.move(i, 1) },
      ], label: 'Sposta' },
      { id: 'align', label: 'Allinea alla precedente', icon: 'checkCircle', hint: 'vestiti, capelli, oggetti in mano, luci', disabled: i === 0, onClick: () => s.align(i) },
      { id: 'del', label: 'Elimina', icon: 'trash', danger: true, onClick: () => s.remove(i) },
    ], { x: at.x, y: at.y, title: `Vignetta ${i + 1}` });
  }

  moreMenu(anchor) {
    const s = this.seq;
    sheetMenu([
      { id: 'cont', label: 'Continua vignetta', icon: 'arrowUp', hint: 'una nuova vignetta da qui: scegli cosa cambia', onClick: () => s.continueNext() },
      { id: 'dup', label: 'Duplica', icon: 'copy', onClick: () => s.duplicate(s.cur) },
      { id: 'cmp', label: 'Prima / Dopo', icon: 'swap', onClick: () => s.compare() },
      { id: 'page', label: 'Lettura in miniatura', icon: 'bookOpen', onClick: () => s.page() },
      { id: 'chk', label: 'Controlla la continuità', icon: 'checkCircle', onClick: () => s.openContinuity() },
      { id: 'bal', label: 'Aggiungi balloon', icon: 'dialogue', onClick: () => s.addBalloon() },
      { separator: true },
      { id: 'del', label: 'Elimina vignetta', icon: 'trash', danger: true, onClick: () => s.remove(s.cur) },
    ], { title: `Vignetta ${s.cur + 1} di ${s.count}`, anchor });
  }
}

// ---------------------------------------------------------------- Prima / Dopo
export class Compare {
  constructor(app, shell) {
    this.app = app; this.shell = shell;
    this.el = null; this.split = 0.5; this.mode = 'split';
    shell.addEventListener?.('layout', () => this.place());
  }
  get isOpen() { return !!this.el; }

  open(url, { before = 'Prima', after = 'Dopo' } = {}) {
    this.close();
    const img = h('img', { class: 'pv-seq-cmp-img', src: url, alt: '' });
    const line = h('div', { class: 'pv-seq-cmp-line' }, h('span', { class: 'knob' }, icon('swap', 18)));
    const lb = h('span', { class: 'pv-seq-cmp-lbl l' }, before), la = h('span', { class: 'pv-seq-cmp-lbl r' }, after);
    const frame = h('div', { class: 'pv-seq-cmp-frame' }, img, line, lb, la);
    const seg = segmented({ options: [{ value: 'split', label: 'Divisa' }, { value: 'over', label: 'Sovrapposta' }], value: this.mode,
      onChange: (v) => { this.mode = v; this.place(); } });
    const close = iconButton({ icon: 'close', title: 'Chiudi il confronto', onClick: () => this.close() });
    const bar = h('div', { class: 'pv-seq-cmp-bar' }, seg, close);
    this.el = h('div', { class: 'pv-seq-cmp' }, frame, bar);
    this.parts = { img, line, frame };
    this.shell.overlay.append(this.el);
    const drag = (e) => {
      const r = frame.getBoundingClientRect();
      this.split = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
      this.place();
    };
    let on = false;
    frame.addEventListener('pointerdown', (e) => { if (this.mode !== 'split') return; e.preventDefault(); frame.setPointerCapture?.(e.pointerId); on = true; drag(e); });
    frame.addEventListener('pointermove', (e) => { if (on) drag(e); });
    frame.addEventListener('pointerup', () => { on = false; });
    frame.addEventListener('pointercancel', () => { on = false; });
    this._offBack = this.app.pushBackHandler?.(() => { this.close(); return true; });
    this.place();
  }

  place() {
    if (!this.el) return;
    const app = this.app, c = app.canvas, W = c.clientWidth || 1, H = c.clientHeight || 1;
    const vo = app.modules?.ui?.viewOffset?.cur || { s: 1, ox: 0, oy: 0 };
    const s = vo.s || 1;
    const cr = c.getBoundingClientRect(), or = this.shell.overlay.getBoundingClientRect();
    // the picture as the view shows it (cropped to the panel frame when there is one)
    const R = app.sceneTools?.guides?.getFrameRectNormalized?.() || { x: 0, y: 0, w: 1, h: 1 };
    const x0 = cr.left - or.left + W / 2 + (vo.ox || 0) - (s * W) / 2, y0 = cr.top - or.top + H / 2 + (vo.oy || 0) - (s * H) / 2;
    const f = this.parts.frame.style;
    f.left = x0 + s * R.x * W + 'px'; f.top = y0 + s * R.y * H + 'px';
    f.width = s * R.w * W + 'px'; f.height = s * R.h * H + 'px';
    const split = this.mode === 'split';
    this.parts.img.style.clipPath = split ? `inset(0 ${(1 - this.split) * 100}% 0 0)` : 'none';
    this.parts.img.style.opacity = split ? '1' : '0.5';
    this.parts.line.style.display = split ? '' : 'none';
    this.parts.line.style.left = this.split * 100 + '%';
    this.el.classList.toggle('over', !split);
  }

  close() {
    if (!this.el) return;
    this.el.remove(); this.el = null;
    this._offBack?.(); this._offBack = null;
  }
}

// ---------------------------------------------------------------- Lettura in miniatura
export function openPage(seq) {
  const cells = seq.panels.map((p, i) => {
    const t = seq.thumb(p.id), ar = t?.ar || 0.75, warn = seq.warnings(p.id);
    const span = ar >= 1.7 ? 6 : ar >= 1.15 ? 3 : 2;
    const b = h('button', { type: 'button', class: 'pv-seq-pg-cell' + (i === seq.cur ? ' cur' : ''), style: `grid-column: span ${span}; aspect-ratio: ${ar.toFixed(3)}` },
      t?.url ? h('img', { src: t.url, alt: `Vignetta ${i + 1}` }) : h('span', { class: 'ph' }, icon('image', 22)),
      h('span', { class: 'n' }, String(i + 1)),
      warn?.length ? h('span', { class: 'w', title: warn.map((w) => w.text).join('\n') }, '!') : null);
    b.addEventListener('click', () => { haptic('tick'); m.close(); if (i !== seq.cur) seq.go(i); });
    return b;
  });
  const page = h('div', { class: 'pv-seq-page' }, cells);
  const note = h('p', { class: 'pv-io-note' }, 'Le vignette in ordine di lettura. Tocca una vignetta per aprirla.');
  const m = modal({ title: 'Lettura in miniatura', icon: 'bookOpen', kind: 'sheet', body: h('div', { class: 'pv-seq-page-wrap' }, page, note), className: 'pv-seq-page-sheet' });
  return m;
}

// ---------------------------------------------------------------- continuity sheet
export function openContinuity(seq) {
  const body = h('div', { class: 'pv-seq-cont' });
  const render = () => {
    const rows = [];
    seq.panels.forEach((p, i) => {
      const w = seq.warnings(p.id);
      if (!i || !w?.length) return;
      rows.push(h('div', { class: 'pv-seq-cont-row' },
        h('div', { class: 'pv-seq-cont-head' }, `Vignetta ${i} → ${i + 1}`),
        h('ul', {}, w.map((x) => h('li', { class: x.kind }, x.text))),
        h('div', { class: 'pv-seq-cont-acts' },
          h('button', { type: 'button', class: 'pv-btn small ghost', onclick: () => { m.close(); seq.go(i); } }, 'Apri'),
          w.some((x) => x.kind !== 'axis' && x.kind !== 'time')
            ? h('button', { type: 'button', class: 'pv-btn small', onclick: async () => { await seq.align(i); render(); } }, 'Allinea alla precedente') : null)));
    });
    body.replaceChildren(...(rows.length ? rows : [h('p', { class: 'pv-seq-cont-ok' }, icon('checkCircle', 20), h('span', {}, seq.count > 1 ? 'Nessun salto di continuità tra le vignette.' : 'Serve almeno una seconda vignetta.'))]));
  };
  seq.refreshWarnings(true);
  render();
  const m = modal({ title: 'Continuità', icon: 'checkCircle', kind: 'sheet', body });
  return m;
}

export { STRIP_H };
