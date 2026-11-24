// Regia › Gesti — gestures between two people (D14).
//
// CONTRACT — this section owns:
//  - D14 gestures between the pair (A does it to B; "Scambia ruoli" swaps who does what):
//    Consola, Porge la mano -> Stringi la mano, Abbraccio, Afferra il braccio,
//    Passa un oggetto -> Consegna, Insegue, Si avvicina, plus Sciogli (lets the contacts go).
//    The gestures themselves are in interactions-gestures.js (staging, real contacts through
//    app.posing.contacts.pinTo with {character, bone} targets, grips, faces), the body poses in
//    interactions-poses.js, the body measures in interactions-body.js.
//  - its scene state: dir.registerState('interactions', …) -> scene.direction.sections.interactions
//    = {v: 1, g, a, b, side?, sideB?, prop?}: the last gesture (what Stringi / Consegna /
//    Scambia ruoli continue from). The poses, contacts, faces and held objects are saved by
//    their own modules (character data, props).
//  - its voice commands (dir.registerVoice 'interactions'): "Marco consola Anna", "si stringono
//    la mano", "abbracciatevi", "Anna passa il libro a Luca", "Luca insegue Marco"…
//  - its tile in the long-press character menu ("Regia" row): Gesto verso…
//  - its CSS: direction/interactions.css (prefix .pv-dir-interactions-)
// Each gesture is ONE undo step (dir.act); it fails with an Italian toast and leaves nothing
// behind when it cannot be done (no room, out of reach, hands busy).
import './interactions.css';
import * as THREE from 'three';
import { h, icon, button, stageMenu, toast, haptic } from '../ui/kit.js';
import { PROP_TYPES } from '../props/catalog.js';
import { createGestures, GESTURES, FOLLOW, LABELS, GESTURE_IDS, toName, withArt } from './interactions-gestures.js';

// small pictograms of the gestures (24 x 24, stroke = currentColor), drawn for this panel
const PICTO = {
  consola: '<circle cx="7" cy="4.6" r="2.2"/><circle cx="16.4" cy="7.4" r="2.1"/><path d="M7 7.2v6.6l-1.8 7M7 13.8l1.9 7M16.4 9.8v4.8l-1.4 6.3M16.4 14.6l1.5 6.3M7.2 9.2l4.6-1.3 3.4 1.6"/><path d="M17.8 5.1l1.4-1.1" opacity=".55"/>',
  porgi: '<circle cx="5.6" cy="4.6" r="2.1"/><path d="M5.6 7v6.6l-1.6 7M5.6 13.6l1.7 7M5.6 9.2l5 2.4h3.2"/><path d="M14.2 9.4v4.6M16.4 10v3.6M18.4 10.6v3"/><path d="M13.8 14.2c1.6 1.4 3.6 1.4 5 0"/>',
  stringi: '<path d="M3 13h5l3-3h3l2 2"/><path d="M21 13h-4l-3 3h-3l-2-2"/><path d="M9.5 11.5l3.5 3.5M12 10l3.5 3.5"/>',
  abbraccio: '<circle cx="9.4" cy="4.6" r="2.1"/><circle cx="14.8" cy="4.9" r="2"/><path d="M9.4 7v6.8l-1.6 7M14.8 7.3v6.5l1.6 7M5.8 9.6c1.9 3.4 10.5 3.6 12.6 0"/><path d="M6.6 13.2c2.4 2 8.6 2.1 10.9 0" opacity=".55"/>',
  afferra: '<path d="M2.5 9.5h10.5M2.5 15h10.5"/><path d="M11.2 7.3c2.6-2 7.4-1.6 8.6 1.6v6.3c-1.2 3.2-6 3.6-8.6 1.6"/><path d="M14.4 8.4v7.4M17.2 8.6v7"/>',
  passa: '<rect x="9.2" y="7" width="5.6" height="7.6" rx="1"/><path d="M2.5 12.4h6.7M14.8 12.4h6.7M2.5 16.2l6.7-2M21.5 16.2l-6.7-2"/><path d="M10.6 9.4h2.8" opacity=".55"/>',
  consegna: '<rect x="13.4" y="6.6" width="5.6" height="7.6" rx="1"/><path d="M21.5 12h-2.5M21.5 15.8l-2.5-1.6"/><path d="M3 12.4h6M7 10l2.4 2.4L7 14.8"/>',
  insegue: '<circle cx="6.6" cy="4.8" r="1.8"/><circle cx="17.4" cy="4.8" r="1.8"/><path d="M6.6 7l-1.2 5 3 3-1 5.5M5.4 12l-3 2M6.6 8.2l3.2 2M17.4 7l-1.2 5 3 3-1 5.5M16.2 12l-3 2M17.4 8.2l3.2 2"/>',
  avvicina: '<circle cx="5.4" cy="4.8" r="2"/><path d="M5.4 7.2v6.7l-1.7 7M5.4 13.9l1.7 7"/><circle cx="18.6" cy="4.8" r="2"/><path d="M18.6 7.2v6.7l-1.7 7M18.6 13.9l1.7 7M9 11h5.4m-2.1-2.1L14.4 11l-2.1 2.1"/>',
};
function picto(id, size = 26) {
  if (!PICTO[id]) return icon('hand', size);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'pv-icon' })) svg.setAttribute(k, v);
  svg.innerHTML = PICTO[id];
  return svg;
}
/** icons of the stage menus (kit icon names) */
const MENU_ICON = { consola: 'heart', porgi: 'hand', stringi: 'hand', abbraccio: 'people', afferra: 'hand', passa: 'book', consegna: 'book', insegue: 'footprint', avvicina: 'person' };

const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’`´‘]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();

export function install(app, dir) {
  const G = createGestures(app, dir);
  let panel = null; // {refresh()} while built
  /** JS time of the last gesture (ms), for tests */
  const stats = { last: 0, id: null, error: null };

  /** runs a gesture as one undo step; true when done (a failure shows its toast and leaves nothing) */
  async function perform(id, a, b, opts = {}) {
    if (!a || !b) { toast('Scegli prima due personaggi', { kind: 'info' }); return false; }
    const t0 = performance.now();
    stats.error = null;
    const r = await dir.act(LABELS[id] || id, () => {
      try { return id === 'scambia' ? G.swap(a, b) : id === 'sciogli' ? G.sciogli(a, b) : G.run(id, a, b, opts); } catch (e) { stats.error = e?.message || String(e); throw e; }
    });
    stats.last = performance.now() - t0; stats.id = id;
    if (r) {
      haptic('light');
      if (id !== 'scambia') dir.setPair(G.last?.a || a, G.last?.b || b);
      if (typeof r === 'string') app.shell?.hint?.(r, 1800);
    }
    panel?.refresh();
    return r;
  }

  /** "Passa un oggetto" with nothing in A's hands: which object (the nearest hand-held ones in the scene, or a new one) */
  function chooseProp(a, b, x, y) {
    const M = app.props;
    if (!M) return perform('passa', a, b);
    if (G.held(a).length) return perform('passa', a, b);
    const P = a.root.position, w = new THREE.Vector3();
    const loose = M.props.filter((p) => p.isHand && p.root.visible && !(p.hold && p.hold.ch === b))
      .map((p) => { p.root.getWorldPosition(w); return { p, d: Math.hypot(w.x - P.x, w.z - P.z) }; })
      .sort((u, v) => u.d - v.d).slice(0, 4);
    const items = loose.map(({ p }) => ({ id: p.id, label: p.type.label, icon: 'cube', hint: p.hold ? 'In mano ' + toName(p.hold.ch) : 'Nella scena', onClick: () => perform('passa', a, b, { prop: p }) }));
    for (const [t, l] of [['libro', 'Un libro'], ['tazza', 'Una tazza'], ['telefono', 'Un telefono']]) {
      items.push({ id: 'new-' + t, label: l, icon: 'plus', hint: 'Nuovo, in mano ' + toName(a), onClick: () => perform('passa', a, b, { prop: M.add(t, { near: a, select: false }) }) });
    }
    stageMenu(items, { x, y, title: 'Che cosa passa?', subtitle: `${a.name} → ${b.name}`, width: 270, columns: window.innerHeight < 500 ? 2 : 1 });
    return null;
  }

  /** the gesture menu at (x, y) for a -> b (character menu, tiles) */
  function gestureMenu(a, b, x, y) {
    const next = G.nextFor(a, b);
    const items = [];
    if (next) items.push({ id: next, label: next === 'stringi' ? 'Stringi la mano' : 'Consegna', icon: MENU_ICON[next], hint: next === 'stringi' ? 'Le mani si stringono' : 'L’oggetto passa di mano', onClick: () => perform(next, a, b) });
    for (const g of GESTURES) {
      items.push({ id: g.id, label: g.label, icon: MENU_ICON[g.id], hint: g.hint, onClick: () => (g.id === 'passa' ? chooseProp(a, b, x, y) : perform(g.id, a, b)) });
    }
    if (G.linked(a, b)) items.push({ id: 'sciogli', label: 'Sciogli', icon: 'unlock', hint: 'Lascia il contatto', onClick: () => perform('sciogli', a, b) });
    stageMenu(items, { x, y, title: `${a.name} → ${b.name}`, subtitle: 'Gesto', width: 280, columns: window.innerHeight < 500 ? 2 : 1 });
  }

  dir.registerSection({
    id: 'interactions', label: 'Gesti', icon: 'hand', order: 30, title: 'Gesti tra due persone',
    build(el) {
      el.classList.add('pv-dir-interactions');
      const lead = h('p', { class: 'pv-dir-interactions-lead' });
      const nextCard = h('div', { class: 'pv-dir-interactions-next', role: 'status' });
      const grid = h('div', { class: 'pv-dir-interactions-grid', role: 'group', 'aria-label': 'Gesti' });
      const cards = new Map();
      for (const g of GESTURES) {
        const b = h('button', { type: 'button', class: 'pv-dir-interactions-card', title: g.hint },
          h('span', { class: 'pv-dir-interactions-ico', 'aria-hidden': 'true' }, picto(g.id)),
          h('span', { class: 'pv-dir-interactions-name' }, g.label));
        b.dataset.id = g.id;
        b.addEventListener('click', () => {
          haptic('tick');
          const [a, bb] = dir.pair();
          if (g.id === 'passa') { const r = b.getBoundingClientRect(); chooseProp(a, bb, r.left + r.width / 2, r.bottom - 4); } else perform(g.id, a, bb);
        });
        cards.set(g.id, b);
        grid.appendChild(b);
      }
      const swapBtn = button({ label: 'Scambia ruoli', icon: 'swap', small: true, onClick: () => { haptic('tick'); const [a, b] = dir.pair(); perform('scambia', a, b); } });
      const freeBtn = button({ label: 'Sciogli', icon: 'unlock', small: true, onClick: () => { haptic('tick'); const [a, b] = dir.pair(); perform('sciogli', a, b); } });
      const foot = h('div', { class: 'pv-dir-interactions-foot' }, swapBtn, freeBtn);
      el.append(lead, nextCard, grid, foot);

      const refresh = () => {
        const [a, b] = dir.pair();
        lead.replaceChildren();
        if (a && b) lead.append(h('b', { class: 'pv-dir-interactions-a' }, a.name), ' fa il gesto ', toName(b).startsWith('ad') ? 'ad ' : 'a ', h('b', { class: 'pv-dir-interactions-b' }, b.name), '.');
        else lead.append('Scegli due personaggi.');
        const next = a && b ? G.nextFor(a, b) : null;
        nextCard.replaceChildren();
        nextCard.style.display = next ? '' : 'none';
        if (next) {
          const l = G.last;
          const p = next === 'consegna' ? app.props?.byId(l.prop) : null;
          nextCard.append(
            h('div', { class: 'pv-dir-interactions-next-ico', 'aria-hidden': 'true' }, picto(next, 24)),
            h('div', { class: 'pv-dir-interactions-next-text' },
              h('b', {}, next === 'stringi' ? `${a.name} porge la mano` : `${a.name} passa ${withArt(p)}`),
              h('small', {}, next === 'stringi' ? 'Tocca Stringi per la stretta di mano' : `Tocca Consegna: passa ${toName(b)}`)),
            button({ label: FOLLOW[l.g].label, variant: 'primary', small: true, onClick: () => { haptic('tick'); perform(next, a, b); } }));
        }
        for (const [id, c] of cards) c.disabled = !a || !b;
        swapBtn.disabled = !a || !b;
        freeBtn.disabled = !(a && b && G.linked(a, b));
      };
      panel = { refresh };
      refresh();
      return { onShow: refresh, onPair: refresh, refresh };
    },
    menu(ch, { x, y }) {
      return {
        id: 'dir-gesture', label: 'Gesto verso…', icon: 'hand', order: 30,
        onClick: async () => {
          const b = await dir.choosePartner(ch, { x, y, title: 'Gesto verso…' });
          if (b) gestureMenu(ch, b, x, y);
        },
      };
    },
  });

  // ------------------------------------------------------------------ scene state
  dir.registerState('interactions', {
    save() {
      const l = G.last;
      if (!l || !l.a || !l.b) return undefined;
      const o = { v: 1, g: l.g, a: l.a.id, b: l.b.id };
      if (l.side) o.side = l.side;
      if (l.sideB) o.sideB = l.sideB;
      if (l.prop) o.prop = l.prop;
      return o;
    },
    load(j) {
      const a = j && j.v === 1 ? dir.byId(j.a) : null, b = j && j.v === 1 ? dir.byId(j.b) : null;
      G.last = a && b && GESTURE_IDS.includes(j.g) ? { g: j.g, a, b, side: j.side, sideB: j.sideB, prop: j.prop } : null;
      panel?.refresh();
    },
  });

  // ------------------------------------------------------------------ voice
  // verbs of the gestures (normalized text); the first that matches wins
  const VERBS = [
    ['sciogli', /\b(sciogli\w*|scioglie\w*|lascia\w*|stacca\w*|separa\w*|molla\w*)\b.*\b(mano|mani|abbraccio|braccio|presa|stretta)\b|^(staccatevi|separatevi|mollatevi|lasciatevi|si staccano|si separano)$/],
    ['scambia', /\b(scambia\w*|inverti\w*)\s+(i\s+)?ruoli\b/],
    ['stringi', /\b(stretta di mano|(si\s+)?string\w*\s+(la\s+|le\s+)?man[oi]|danno la mano|si danno la mano)\b/],
    ['porgi', /\b(porg\w*|tend\w*|allung\w*|offr\w*)\s+(la\s+)?mano\b/],
    ['abbraccio', /\b(abbracci\w*)\b/],
    ['consola', /\b(consol\w*|confort\w*)\b/],
    ['afferra', /\b(afferr\w*|prend\w*|tien\w*|trattien\w*|blocc\w*|agguant\w*|string\w*)\b.*\bbraccio\b/],
    ['insegue', /\b(insegu\w*|rincorr\w*|corr\w* dietro)\b/],
    ['passa', /\b(passa|passi|passano|porge|porgi|allunga|allungagli|da|dai|da'|consegna|consegni|regala|regali)\b/],
    ['avvicina', /\b(si avvicin\w*|avvicinat\w*|avvicina\w*|va verso|vai verso|raggiung\w*|va da|vai da)\b/],
  ];
  const HANDY = () => PROP_TYPES.filter((t) => t.hand);
  /** a hand object named in s: one in the scene (held by `a` first) or a catalog type to create */
  function objectIn(s, a) {
    const words = (l) => norm(l).split(' ').filter((w) => w.length > 2);
    const stem = (w) => w.replace(/(i|e|a|o)$/, '');
    const hits = (label) => words(label).some((w) => new RegExp(`(^|\\s|')${stem(w)}[a-z]{0,2}(\\s|$)`).test(s));
    const scene = (app.props?.props || []).filter((p) => p.isHand && p.root.visible && hits(p.type.label));
    scene.sort((p, q) => (q.hold?.ch === a) - (p.hold?.ch === a));
    if (scene[0]) return { prop: scene[0] };
    const t = HANDY().find((t) => hits(t.label));
    return t ? { type: t.id } : null;
  }
  /** who does it to whom: two names in order; one name = the other one of the pair; none = the pair */
  function whoWhom(ctx, verbIndex) {
    const named = ctx.findPeople();
    const [pa, pb] = ctx.pair;
    if (named.length >= 2) return [named[0], named[1]];
    if (named.length === 1) {
      const n = named[0];
      const at = ctx.s.indexOf(norm(n.name));
      const other = pa && pa !== n ? pa : pb && pb !== n ? pb : ctx.people.find((c) => c !== n) || null;
      // "Anna consola" (name before the verb) -> Anna does it; "consola Anna" -> Anna receives it
      return at >= 0 && at < verbIndex ? [n, other] : [other, n];
    }
    return [pa, pb];
  }
  dir.registerVoice({
    id: 'interactions',
    priority: 5,
    match(text, ctx) {
      const s = ctx.s;
      if (/\b(battuta|turno|parola|inquadr|campo|camera)\b/.test(s)) return null;
      for (const [g, re] of VERBS) {
        const m = re.exec(s);
        if (!m) continue;
        let id = g;
        let obj = null;
        if (g === 'passa') {
          obj = objectIn(s, null);
          // "passa" without an object or a person is not ours ("passa alla tavola 2")
          if (!obj && !/\b(qualcosa|un oggetto|l oggetto|quello|quella)\b/.test(s)) continue;
          if (/\b(da|dai|da'|consegna|consegni|regala|regali)\b/.test(s)) id = 'consegna';
        }
        if (g === 'avvicina' && ctx.findPeople().length === 0) continue;
        // "scambia i ruoli" during a dialogue swaps who speaks (Dialogo), unless the two are
        // still in contact from the last gesture
        if (g === 'scambia' && dir.dialogue?.talk?.() && !(G.last && G.linked(G.last.a, G.last.b))) continue;
        const [a, b] = whoWhom(ctx, m.index);
        if (!a || !b || a === b) return null;
        return { id, a, b, obj };
      }
      return null;
    },
    run({ id, a, b, obj }, ctx) {
      if (!app.characters.includes(a) || !app.characters.includes(b)) ctx.dir.fail('Personaggio non trovato');
      const opts = {};
      if (obj?.prop) opts.prop = obj.prop;
      else if (obj?.type) {
        const holding = G.held(a).find((p) => p.type.id === obj.type);
        opts.prop = holding || app.props?.add(obj.type, { near: a, select: false }) || null;
      }
      let r;
      if (id === 'scambia') r = G.swap(a, b);
      else if (id === 'sciogli') r = G.sciogli(a, b);
      else r = G.run(id, a, b, opts);
      if (id !== 'scambia') ctx.dir.setPair(G.last?.a || a, G.last?.b || b);
      panel?.refresh();
      return r;
    },
  });

  // tests / other modules: app.direction.gestures
  dir.gestures = {
    list: () => GESTURES.slice(),
    /** runs gesture id (or 'scambia' / 'sciogli') for a -> b as one undo step; Promise<text | false> */
    perform,
    get last() { return G.last; },
    nextFor: (a, b) => G.nextFor(a, b),
    linked: (a, b) => G.linked(a, b),
    /** ch lets go of everyone it touches or is touched by (contacts released both ways, the arms
     *  that held a person relax); sync, inside the caller's step; returns how many were released */
    letGo: (ch) => { const n = G.letGo(ch); if (n && !dir.previewing) panel?.refresh(); return n; },
    menu: gestureMenu,
    stats,
    debug: G.debug,
  };
}
