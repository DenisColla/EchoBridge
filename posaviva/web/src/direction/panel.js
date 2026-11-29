// Regia — the tool panel (Regia group in the toolbar): pair bar "A ⇄ B", section tabs
// (Dialogo · Inquadrature · Gesti · Recitazione · Posti, registered by the section files),
// the section's own content below; a friendly empty state with fewer than two characters.
// The last section is remembered on the device (posaviva.direction.section).
import { h, icon, button, haptic } from '../ui/kit.js';

const SECTION_KEY = 'posaviva.direction.section';

/** "1,4 m" (Italian decimal comma) */
export function meters(m) {
  if (!Number.isFinite(m)) return '';
  return (m < 10 ? m.toFixed(1) : String(Math.round(m))).replace('.', ',') + ' m';
}

/**
 * Placeholder card for a section that is not built yet (or a section's own empty state):
 * {icon, title, text, items: [strings], badge}.
 */
export function placeholder({ icon: ic = 'clapper', title = '', text = '', items = [], badge = 'In preparazione' } = {}) {
  return h('div', { class: 'pv-dir-stub' },
    h('div', { class: 'pv-dir-stub-icon' }, icon(ic, 26)),
    h('div', { class: 'pv-dir-stub-text' },
      badge ? h('span', { class: 'pv-dir-badge' }, badge) : null,
      title ? h('div', { class: 'pv-dir-stub-title' }, title) : null,
      text ? h('p', {}, text) : null,
      items.length ? h('ul', {}, items.map((t) => h('li', {}, t))) : null));
}

export class DirectionPanel {
  /** P: internals of index.js {app, shell, dir, sections(), people(), addCharacter()} */
  constructor(P) {
    this.P = P;
    this.el = null;
    this.visible = false;
    this.active = null; // section id shown
    try { this.wanted = localStorage.getItem(SECTION_KEY) || null; } catch { this.wanted = null; }
    this._raf = 0;
  }

  /** shell tool build(container) */
  build(el) {
    this.el = el;
    el.classList.add('pv-dir');
    this.bar = h('div', { class: 'pv-dir-pair', role: 'group', 'aria-label': 'Coppia in scena' });
    this.empty = h('div', { class: 'pv-dir-empty' });
    this.tabs = h('div', { class: 'pv-dir-tabs', role: 'tablist', 'aria-label': 'Sezioni della regia' });
    this.tabs.addEventListener('scroll', () => this._fade(), { passive: true });
    this.host = h('div', { class: 'pv-dir-host' });
    el.append(this.bar, this.empty, this.tabs, this.host);
    this.render();
    return { onShow: () => this.show(), onHide: () => this.hide() };
  }

  show() {
    this.visible = true;
    this.render();
    this._ctrl(this.active)?.onShow?.();
    this.P.onPanel?.(true);
  }

  hide() {
    if (!this.visible) return;
    this.visible = false;
    this._ctrl(this.active)?.onHide?.();
    this.P.onPanel?.(false);
  }

  /** Re-renders on the next frame (pair / characters changed). */
  refresh() {
    if (!this.el || this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.render(); });
  }

  _ctrl(id) { return id ? this.P.sections().find((s) => s.id === id)?._ctrl || null : null; }

  /** sections the panel offers now: all with two people or more, else only the `solo` ones */
  available() {
    const many = this.P.people().length >= 2;
    return this.P.sections().filter((s) => many || s.solo);
  }

  render() {
    if (!this.el) return;
    const ppl = this.P.people();
    const many = ppl.length >= 2;
    this.el.classList.toggle('few', !many);
    this._renderBar(many);
    this._renderEmpty(ppl.length);
    const list = this.available();
    this._renderTabs(list);
    // the section last chosen when it is offered, else the first one (one character: the solo
    // sections; the remembered one comes back with the second character)
    const want = list.find((s) => s.id === this.wanted)?.id || list[0]?.id || null;
    this.select(want, { remember: false, force: want !== this.active });
  }

  _renderBar(many) {
    const bar = this.bar;
    bar.replaceChildren();
    bar.style.display = many ? '' : 'none';
    if (!many) return;
    const { dir } = this.P;
    const [a, b] = dir.pair();
    const who = (ch, role, onClick) => {
      const el = h('button', { type: 'button', class: `pv-dir-who ${role}`, title: role === 'a' ? 'Scegli chi agisce' : 'Scegli con chi' },
        h('span', { class: 'pv-dir-dot', 'aria-hidden': 'true' }),
        h('span', { class: 'pv-dir-who-text' },
          h('small', {}, role === 'a' ? 'Chi' : 'Con chi'),
          h('span', { class: 'pv-dir-name' }, ch ? ch.name : 'Scegli…')),
        icon('chevronDown', 16));
      el.addEventListener('click', () => { haptic('tick'); onClick(el); });
      return el;
    };
    const at = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 6 }; };
    const swap = h('button', { type: 'button', class: 'pv-dir-swap', title: 'Scambia', 'aria-label': 'Scambia' }, icon('swap', 20),
      h('span', { class: 'pv-dir-dist' }, a && b ? meters(dir.distance(a, b)) : ''));
    swap.addEventListener('click', () => { if (!a || !b) return; haptic('tick'); dir.setPair(b, a); });
    bar.append(
      who(a, 'a', async (el) => { const c = await dir.chooseCharacter({ ...at(el), title: 'Chi?', subtitle: 'Il personaggio che agisce', current: a }); if (c && c !== a) dir.setPair(c, c === b ? a : b); }),
      swap,
      who(b, 'b', (el) => dir.choosePartner(a, { ...at(el), ask: 'always' })));
  }

  _renderEmpty(n) {
    const el = this.empty;
    el.replaceChildren();
    el.style.display = n >= 2 ? 'none' : '';
    if (n >= 2) return;
    const add = button({ label: 'Aggiungi personaggio', icon: 'userPlus', variant: 'primary', onClick: () => { haptic('tick'); this.P.addCharacter(); } });
    el.append(
      h('div', { class: 'pv-dir-empty-art' }, icon('people', 30)),
      h('div', { class: 'pv-dir-empty-title' }, n ? 'Serve un altro personaggio' : 'Nessun personaggio in scena'),
      h('p', {}, n
        ? 'La regia lavora tra due persone: aggiungine un’altra per farle parlare, guardarsi e recitare insieme.'
        : 'Aggiungi un personaggio per iniziare a dirigere la scena.'),
      add);
  }

  _renderTabs(list) {
    const t = this.tabs;
    t.replaceChildren();
    t.style.display = list.length > 1 ? '' : 'none';
    for (const s of list) {
      const b = h('button', { type: 'button', role: 'tab', class: 'pv-dir-tab', 'aria-selected': 'false', title: s.title || s.label },
        icon(s.icon || 'clapper', 20), h('span', {}, s.label));
      b.dataset.id = s.id;
      b.addEventListener('click', () => { haptic('tick'); this.select(s.id); });
      t.appendChild(b);
    }
  }

  /** Shows section `id` (built on first use). opts {remember = true, force} */
  select(id, { remember = true, force = false } = {}) {
    if (!this.el) { if (id) this.wanted = id; return; }
    const s = id ? this.available().find((x) => x.id === id) : null;
    if (!s) {
      if (this.active) this._ctrl(this.active)?.onHide?.();
      this.active = null;
      this.host.replaceChildren();
      return;
    }
    for (const b of this.tabs.children) {
      const on = b.dataset.id === s.id;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) requestAnimationFrame(() => this._reveal(b));
    }
    if (remember) { this.wanted = s.id; try { localStorage.setItem(SECTION_KEY, s.id); } catch { /* private mode */ } }
    if (this.active === s.id && !force && this.host.firstChild === s._el) { this._fade(); return; }
    const prev = this.active;
    if (prev && prev !== s.id) this._ctrl(prev)?.onHide?.();
    this.active = s.id;
    if (!s._el) {
      s._el = h('div', { class: `pv-dir-section pv-dir-sec-${s.id}` });
      try { s._ctrl = s.build(s._el, this.P.sectionCtx(s)) || {}; } catch (e) { console.error(`[direction] section ${s.id} build failed`, e); s._ctrl = {}; }
    }
    this.host.replaceChildren(s._el);
    s._el.classList.remove('pv-enter'); void s._el.offsetWidth; s._el.classList.add('pv-enter');
    if (this.visible && prev !== s.id) s._ctrl.onShow?.();
    this.P.onSection?.(s.id);
  }

  /** the active tab in view (horizontal scroll only) */
  _reveal(b) {
    const t = this.tabs, l = b.offsetLeft - t.offsetLeft, r = l + b.offsetWidth;
    if (l < t.scrollLeft + 8) t.scrollLeft = l - 24;
    else if (r > t.scrollLeft + t.clientWidth - 8) t.scrollLeft = r - t.clientWidth + 24;
    this._fade();
  }

  _fade() {
    const t = this.tabs;
    t.classList.toggle('more-l', t.scrollLeft > 2);
    t.classList.toggle('more-r', t.scrollLeft + t.clientWidth < t.scrollWidth - 2);
  }
}
