// Regia › Recitazione — D15 acting beats with "Tre varianti" (section of the Regia panel).
//
// CONTRACT — this section owns:
//  - D15 acting beats (moments of a scene played by a character) applied as natural poses +
//    expressions on the CURRENT situation (standing / seated, props held, contacts kept), each
//    with three takes — Accennata / Visibile / Marcata — shown as live thumbnails of the set
//    from the current camera; one undo step per choice. Works with ONE character (solo: true);
//    with a pair, the partner is the one the beat is played toward (dir.pair()).
//    Beats: Si volta, Esita alla porta, Sussurra, Discute alla scrivania, Pensieroso, Indica fuori
//    campo, Si appoggia al muro, Sollievo (acting-beats.js); the set they use (acting-find.js);
//    the body helpers (acting-body.js); the thumbnails (acting-thumbs.js).
//  - its scene state: dir.registerState('acting', {save, load}) -> scene.direction.sections.acting
//    = {v: 1, recs: {chId: {beat, v, role, with, base, sig}}} (the beat each character plays,
//    its take, and the state before it, so another take starts again from there)
//  - its voice commands: dir.registerVoice({id: 'acting', …}) ("Anna si volta", "Marco esita alla
//    porta", "sussurragli", "discutono alla scrivania", "più marcato", "più accennato"…)
//  - its tiles in the long-press character menu ("Regia" row): Recita…
//  - its CSS: direction/acting.css (prefix .pv-dir-acting-)
// Public runtime API: app.direction.acting = {beats(), play(id, ch, {partner, take, toast}),
//   setTake(ch, take), current(ch), takes, thumbs} (see the bottom of install()).
import './acting.css';
import { h, icon, toast, haptic, stageMenu } from '../ui/kit.js';
import { BEATS, BEAT_BY_ID, playBeat, currentBeat, isCurrent } from './acting-beats.js';
import { VARIANTS, snapshotOf, restoreSnapshot } from './acting-body.js';
import { TakeThumbs, viewKey, setKey } from './acting-thumbs.js';

// ---------------------------------------------------------------- icons of the beats
const PATHS = {
  turnBack: '<circle cx="9" cy="5.5" r="2.4"/><path d="M9 8.5v5.5l-2.2 6.5M9 14l2.6 6.5M9 10.5 6 13"/><path d="M13.5 6.2a5.5 5.5 0 0 1 6.3 4.3"/><path d="m20.2 7.6-.4 2.9-2.8-.8"/>',
  door: '<path d="M6 21V4.6A1.6 1.6 0 0 1 7.6 3h8.8A1.6 1.6 0 0 1 18 4.6V21"/><path d="M3.5 21h17"/><path d="M14.2 12.5h1.8"/>',
  whisper: '<circle cx="8" cy="9.5" r="3.8"/><path d="M4 20.5c.3-2.6 1.9-4.2 4-4.2s3.7 1.6 4 4.2"/><path d="M13.6 8.2c.8.7.8 2.3 0 3M16.2 6.6c1.6 1.5 1.6 4.8 0 6.3M18.8 5c2.4 2.4 2.4 7.1 0 9.5"/>',
  desk: '<path d="M2.5 11.5h19M4.5 11.5v8.5M19.5 11.5v8.5"/><circle cx="12" cy="4.2" r="2"/><path d="M12 6.5v2.2M8.3 11.5l2.2-3.3h3l2.2 3.3"/>',
  think: '<circle cx="10" cy="11" r="4.6"/><path d="M7.4 16.8 6.6 21M12.4 16.8l.6 2"/><circle cx="18" cy="5" r="2.2"/><circle cx="16" cy="9" r="1"/>',
  pointOut: '<rect x="2.5" y="5" width="11" height="14" rx="1.6"/><path d="M8 12h13.5M18.5 9l3 3-3 3"/>',
  wallLean: '<path d="M5 2.5v19"/><circle cx="10" cy="5.2" r="2"/><path d="M7.6 8.6 9 14.2v7.3M9 14.2l4.3 1.4-1.4 5.9M7.6 9.5l3.6 2.5"/>',
  relief: '<circle cx="12" cy="12" r="8.5"/><path d="M8.2 10.4c.8.6 1.8.6 2.6 0M13.2 10.4c.8.6 1.8.6 2.6 0M10.4 15.4c1 .7 2.2.7 3.2 0"/>',
};
function beatIcon(name, size = 22) {
  if (!PATHS[name]) return icon(name, size);
  const svg = icon('info', size);
  svg.innerHTML = PATHS[name];
  return svg;
}

const SHORT = (b) => b.short || b.label;

export function install(app, dir) {
  /** ch.id -> record (see acting-beats.js) */
  let records = new Map();
  /** last take chosen (the default for the next beat) */
  let lastTake = 1;
  let thumbs = null;
  const getThumbs = () => (thumbs ||= new TakeThumbs(app));
  let ui = null; // the section's controller once built

  const people = () => dir.people();
  /** the character a beat is for: the pair's A (selected, else the first visible one) */
  const actorNow = () => dir.pair()[0];
  /** the partner for a beat of `ch` (the pair's B when ch is A; else its remembered / nearest one) */
  function partnerFor(ch, beat) {
    if (beat.partner === 'none') return null;
    const [a, b] = dir.pair();
    if (a === ch) return b || null;
    const others = people().filter((c) => c !== ch);
    if (!others.length) return null;
    let best = null, bd = Infinity;
    for (const c of others) { const d = dir.distance(ch, c); if (d < bd) { bd = d; best = c; } }
    return best;
  }

  // ---------------------------------------------------------------- playing a beat (one undo step)
  /**
   * Plays beat `id` on ch with take `take` (0 Accennata, 1 Visibile, 2 Marcata) toward partner
   * (default: the pair's other person when the beat uses one). One undo step; resolves to the
   * result {text, info} or false (an Italian toast tells why).
   */
  async function play(id, ch, { partner, take = lastTake, toast: showToast = false, select = true } = {}) {
    const beat = BEAT_BY_ID.get(id);
    if (!beat || !ch || !app.characters.includes(ch)) return false;
    const p = partner === undefined ? partnerFor(ch, beat) : partner;
    const t0 = performance.now();
    const res = await dir.act('recita: ' + beat.label.toLowerCase(), () => {
      const r = playBeat(app, dir, records, { id, actor: ch, partner: p, vi: take });
      // the pair follows the beat (A acts, B is the one played toward)
      if (select) { if (p && beat.partner !== 'none') dir.setPair(ch, p); else if (app.selection.character !== ch) app.select(ch, null); }
      return r;
    });
    stats.last = performance.now() - t0;
    if (!res) return false;
    lastTake = take;
    haptic('success');
    if (showToast) {
      toast(`${res.text} · ${VARIANTS[take].label}`, { kind: 'success', action: dir.activeSection === 'acting' ? null : { label: 'Varianti', onClick: () => dir.openSection('acting') } });
    }
    if (res.info) toast(res.info, { kind: 'info', ms: 2600 });
    ui?.refresh(true);
    return res;
  }

  /** Another take of the beat ch is playing (one undo step). */
  async function setTake(ch, take) {
    const rec = currentBeat(records, ch);
    if (!rec || rec.role !== 'actor') return false;
    return play(rec.beat, ch, { partner: rec.with ? dir.byId(rec.with) : null, take: Math.max(0, Math.min(2, take)) });
  }

  // ---------------------------------------------------------------- scene state
  dir.registerState('acting', {
    save() {
      const recs = {};
      for (const [id, r] of records) if (dir.byId(id)) recs[id] = r;
      return Object.keys(recs).length ? { v: 1, recs } : undefined;
    },
    load(json) {
      records = new Map();
      if (json && json.v === 1 && json.recs) for (const [id, r] of Object.entries(json.recs)) if (r && BEAT_BY_ID.has(r.beat) && r.base) records.set(id, r);
      ui?.refresh(false);
    },
  });

  // ---------------------------------------------------------------- take thumbnails
  let thumbToken = 0;
  const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
  /** characters a take of rec re-poses (to frame the thumbnail) */
  function framed(ch, rec) {
    const out = [ch];
    const p = rec.with ? dir.byId(rec.with) : null;
    if (p && currentBeat(records, p)?.with === ch.id) out.push(p);
    return out;
  }
  function thumbKey(ch, rec, vi) {
    const p = rec.with ? dir.byId(rec.with) : null;
    const pr = p ? records.get(p.id) : null;
    const base = JSON.stringify(rec.base) + (pr && pr.with === ch.id ? JSON.stringify(pr.base) : '');
    let hsh = 0x811c9dc5;
    for (let i = 0; i < base.length; i++) { hsh ^= base.charCodeAt(i); hsh = Math.imul(hsh, 0x01000193); }
    // (garments and hair that finish loading change the picture: their meshes are counted)
    const looks = app.characters.map((c) => (c.attachments?.size ?? c.attachments?.length ?? 0) + ':' + (c.root.visible ? 1 : 0)).join(',');
    return `${rec.beat}|${vi}|${ch.id}|${p?.id || ''}|${(hsh >>> 0).toString(36)}|${viewKey(app)}|${setKey(app)}|${looks}|${app.modules.render?.state?.style || ''}`;
  }
  /**
   * Renders the three takes of the beat ch plays (cached), one per frame; onThumb(vi, url|null)
   * as each is ready. Plays each take on the real set inside a held step and puts everything
   * back before the next frame.
   */
  async function renderTakes(ch, onThumb) {
    const token = ++thumbToken;
    const rec = currentBeat(records, ch);
    if (!rec || rec.role !== 'actor') return;
    const T = getThumbs();
    let keys = [0, 1, 2].map((vi) => thumbKey(ch, rec, vi));
    let todo = [];
    for (let vi = 0; vi < 3; vi++) { const u = T.get(keys[vi]); if (u !== undefined) onThumb(vi, u); else todo.push(vi); }
    if (!todo.length) return;
    // clothes still being built (a person just added, an outfit changed): the takes are shot once
    // they are on (at most a few seconds' wait; the tiles shimmer meanwhile)
    const idle = app.clothing?.whenIdle?.();
    if (idle) {
      await Promise.race([idle.catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
      if (token !== thumbToken || !app.characters.includes(ch) || currentBeat(records, ch) !== rec) return;
      keys = [0, 1, 2].map((vi) => thumbKey(ch, rec, vi));
      todo = todo.filter((vi) => { const u = T.get(keys[vi]); if (u === undefined) return true; onThumb(vi, u); return false; });
      if (!todo.length) return;
    }
    // framing: the people of the beat as they stand now, with room for the other takes
    const crop = T.crop(T.boxesOf(framed(ch, rec)), 0.22);
    const partner = rec.with ? dir.byId(rec.with) : null;
    for (const vi of todo) {
      await nextFrame();
      if (token !== thumbToken || !app.characters.includes(ch)) return;
      if (app.history.held) { await nextFrame(); if (app.history.held) return; }
      const t0 = performance.now();
      const all = app.characters.slice();
      const snaps = all.map((c) => [c, JSON.stringify(c.toJSON())]);
      const recsBefore = new Map(records);
      const release = app.history.hold();
      let url = null;
      // (dir.preview: the gaze links of Dialogo neither follow nor drop while a take is tried out)
      const tryTake = () => {
        try {
          const scratch = new Map(records);
          playBeat(app, dir, scratch, { id: rec.beat, actor: ch, partner, vi, preview: true });
          url = T.shoot(crop);
        } catch (e) {
          if (!e?.direction) console.warn('[acting] take preview', e);
          url = null;
        } finally {
          for (const [c, s] of snaps) {
            if (!app.characters.includes(c)) continue;
            if (JSON.stringify(c.toJSON()) !== s) restoreSnapshot(app, c, JSON.parse(s));
          }
        }
      };
      try {
        if (dir.preview) dir.preview(tryTake); else tryTake();
      } finally {
        records = recsBefore;
        release(false);
        app.invalidate();
      }
      stats.thumbMs.push(performance.now() - t0);
      if (stats.thumbMs.length > 12) stats.thumbMs.shift();
      T.put(keys[vi], url);
      if (token !== thumbToken) return;
      onThumb(vi, url);
    }
  }

  const stats = { last: 0, thumbMs: [] };

  // ---------------------------------------------------------------- the section
  dir.registerSection({
    id: 'acting', label: 'Recitazione', icon: 'mask', order: 40, solo: true, title: 'Momenti di recitazione',
    build(el, ctx) {
      const head = h('div', { class: 'pv-dir-acting-head' });
      const grid = h('div', { class: 'pv-dir-acting-grid', role: 'group', 'aria-label': 'Momenti' });
      const takes = h('div', { class: 'pv-dir-acting-takes' });
      el.append(head, grid, takes);
      const tiles = new Map();
      for (const b of BEATS) {
        const btn = h('button', { type: 'button', class: 'pv-dir-acting-beat', title: b.hint, 'aria-label': b.label },
          h('span', { class: 'pv-dir-acting-beat-ic' }, beatIcon(b.icon, 22)), h('span', { class: 'pv-dir-acting-beat-label' }, SHORT(b)));
        btn.addEventListener('click', () => {
          haptic('tick');
          const ch = actorNow();
          if (!ch) { toast('Aggiungi un personaggio', { kind: 'info' }); return; }
          const rec = currentBeat(records, ch);
          // the same beat again: plays the take already chosen (the partner may have changed)
          play(b.id, ch, { take: rec && rec.beat === b.id ? rec.v : lastTake });
        });
        tiles.set(b.id, btn);
        grid.appendChild(btn);
      }
      let shownKey = '';
      function renderHead(ch) {
        head.replaceChildren();
        if (!ch) return;
        // with one person in the scene the pair bar is hidden: say who plays
        if (people().length < 2) head.append(h('div', { class: 'pv-dir-acting-who' }, icon('user', 16), h('span', {}, ch.name)));
      }
      function renderTakes0(ch) {
        const rec = ch ? currentBeat(records, ch) : null;
        const key = rec && rec.role === 'actor' ? `${ch.id}|${rec.beat}|${rec.v}|${rec.sig}` : ch ? `none|${ch.id}|${rec?.role || ''}` : 'none';
        if (key === shownKey && takes.firstChild) return false;
        shownKey = key;
        takes.replaceChildren();
        if (!rec) {
          takes.append(h('p', { class: 'pv-dir-acting-hint' }, 'Scegli un momento: poi confronta tre varianti, dalla più accennata alla più marcata.'));
          return true;
        }
        if (rec.role !== 'actor') {
          const a = dir.byId(rec.with);
          const b = BEAT_BY_ID.get(rec.beat);
          takes.append(h('p', { class: 'pv-dir-acting-hint' }, `${ch.name} reagisce: ${b.label.toLowerCase()}${a ? ' (' + a.name + ')' : ''}. Seleziona ${a ? a.name : 'chi recita'} per le varianti.`));
          return true;
        }
        const beat = BEAT_BY_ID.get(rec.beat);
        const partner = rec.with ? dir.byId(rec.with) : null;
        takes.append(h('div', { class: 'pv-dir-acting-takes-title' },
          h('span', {}, 'Tre varianti'), h('small', {}, beat.label + (partner ? ' · ' + partner.name : ''))));
        const row = h('div', { class: 'pv-dir-acting-take-row', role: 'radiogroup', 'aria-label': 'Varianti' });
        const btns = VARIANTS.map((v, vi) => {
          const img = h('span', { class: 'pv-dir-acting-thumb loading' });
          const b = h('button', { type: 'button', role: 'radio', class: 'pv-dir-acting-take' + (vi === rec.v ? ' on' : ''), 'aria-checked': vi === rec.v ? 'true' : 'false', title: v.hint },
            img, h('span', { class: 'pv-dir-acting-take-label' }, v.label));
          b.addEventListener('click', () => { if (vi === currentBeat(records, ch)?.v) return; haptic('tick'); setTake(ch, vi); });
          row.appendChild(b);
          return { b, img };
        });
        takes.append(row);
        renderTakes(ch, (vi, url) => {
          const t = btns[vi];
          if (!t) return;
          t.img.classList.remove('loading');
          t.img.replaceChildren(url ? h('img', { src: url, alt: VARIANTS[vi].label, draggable: 'false' }) : h('span', { class: 'pv-dir-acting-thumb-x' }, icon('eyeOff', 20)));
        });
        return true;
      }
      function refresh(scroll = false) {
        const ch = actorNow();
        const rec = ch ? currentBeat(records, ch) : null;
        const alone = people().length < 2;
        for (const [id, btn] of tiles) {
          const b = BEAT_BY_ID.get(id);
          const on = !!rec && rec.role === 'actor' && rec.beat === id;
          btn.classList.toggle('on', on);
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
          const off = !ch || (b.partner === 'need' && alone);
          btn.disabled = off;
          btn.title = off && ch ? 'Serve un altro personaggio' : b.hint;
        }
        renderHead(ch);
        const changed = renderTakes0(ch);
        if (scroll && changed && rec) requestAnimationFrame(() => takes.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }));
      }
      let raf = 0;
      const soon = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (visible) refresh(false); }); };
      let visible = false;
      const onHist = () => soon();
      ui = {
        refresh(scroll) { if (visible) refresh(scroll); else shownKey = ''; },
      };
      return {
        onShow() { visible = true; shownKey = ''; refresh(false); app.addEventListener('history', onHist); },
        onHide() { visible = false; thumbToken++; app.addEventListener && app.removeEventListener('history', onHist); },
        onPair() { soon(); },
        refresh() { soon(); },
      };
    },
    // "Recita…" in the long-press character menu: the beats as tiles, played at once (Visibile
    // or the take last chosen); the toast offers the three takes
    menu(ch, { x, y, others }) {
      return {
        id: 'dir-act', label: 'Recita…', icon: 'mask', order: 40, hint: 'Momenti di recitazione',
        onClick: () => openBeatMenu(ch, x, y, others),
      };
    },
  });

  function openBeatMenu(ch, x, y, others = people().filter((c) => c !== ch)) {
    const alone = !others.length;
    const tile = (b) => ({
      id: b.id, label: SHORT(b), icon: b.icon, hint: b.hint, disabled: b.partner === 'need' && alone,
      onClick: async () => {
        let partner;
        if (b.partner === 'need' || (b.partner === 'use' && others.length > 1 && b.id === 'whisper')) {
          partner = await dir.choosePartner(ch, { x, y, title: b.label + '…', subtitle: 'Con chi?' });
          if (!partner) return;
        }
        play(b.id, ch, { partner, toast: true });
      },
    });
    const rows = [];
    for (let i = 0; i < BEATS.length; i += 4) rows.push({ row: BEATS.slice(i, i + 4).map(tile) });
    const m = stageMenu(rows, { x, y, title: 'Recita…', subtitle: ch.name, width: 300 });
    // custom pictograms on the tiles
    requestAnimationFrame(() => {
      for (const b of BEATS) {
        const el = document.querySelector(`.pv-modal:not(.leaving) .pv-menu-tile[data-id="${b.id}"]`);
        const old = el?.querySelector('svg');
        if (old && PATHS[b.icon]) old.replaceWith(beatIcon(b.icon, 20));
      }
    });
    return m;
  }

  // ---------------------------------------------------------------- voice
  // "Anna si volta", "Marco esita alla porta", "sussurragli", "Anna sussurra a Marco",
  // "discutono alla scrivania", "Marco è pensieroso", "indica fuori campo", "si appoggia al muro",
  // "tira un sospiro di sollievo", "più marcato", "più accennato", "un'altra variante",
  // "Anna si volta marcato"
  const BEAT_RE = [
    ['turn', /(^|\s)(si volta|si voltano|voltati|voltarsi|si gira indietro|si volta indietro|girati indietro|guarda indietro|si rigira)(\s|$)/],
    ['door', /(^|\s)(esita|esitano|esitare|esitante|titubante|indugia)(\s|$)/],
    ['whisper', /(^|\s)(sussurr\w*|bisbigli\w*|parla all'?\s?orecchio|all'?\s?orecchio)(\s|$)/],
    ['desk', /(^|\s)(discut\w*|litig\w*|si scontrano|battibecc\w*)(\s|$)/],
    ['think', /(^|\s)(pensieros[oaie]|pensa|pensare|riflette|rifletti|medita|assorto|assorta)(\s|$)/],
    ['point', /(^|\s)(indic\w*|punta il dito) (fuori|lontano|qualcosa)/],
    ['wall', /(^|\s)(si appoggia|appoggiati|appoggiato|appoggiata|appoggiarsi|addossat\w*) (al|alla|contro il|contro la|sul) (muro|parete)/],
    ['relief', /(^|\s)(sollievo|sollevat[oaie]|sospiro|sospira|sospirare)(\s|$)/],
  ];
  const TAKE_RE = [[0, /(^|\s)(accennat[oa]|appena accennat[oa]|sottile)(\s|$)/], [2, /(^|\s)(marcat[oa]|esagerat[oa]|enfatic[oa]|teatrale)(\s|$)/], [1, /(^|\s)(visibile)(\s|$)/]];
  // (no "più forte" / "più leggero": those are light and colour commands)
  const MORE_RE = /(^|\s)(piu|ancora piu) (marcat[oa]|esagerat[oa]|enfatic[oa]|teatrale|espressiv[oa])(\s|$)|^esagera( di piu)?$|^rincara( la dose)?$/;
  const LESS_RE = /(^|\s)(piu (accennat[oa]|sottile|discret[oa]|contenut[oa])|meno (marcat[oa]|esagerat[oa]|enfatic[oa]|teatrale|espressiv[oa]))(\s|$)/;
  const OTHER_RE = /(^|\s)(un altra|un'altra|altra|cambia) (variante|versione)(\s|$)/;

  dir.registerVoice({
    id: 'acting',
    match(text, ctx) {
      const s = ctx.s;
      const named = ctx.findPeople();
      // a change of take of the beat already played
      let delta = null;
      if (MORE_RE.test(s)) delta = 1; else if (LESS_RE.test(s)) delta = -1; else if (OTHER_RE.test(s)) delta = 'cycle';
      let beat = null;
      for (const [id, re] of BEAT_RE) if (re.test(s)) { beat = id; break; }
      if (beat === 'door' && !/porta|uscio|soglia|esita|esitano|esitare/.test(s)) beat = null;
      // (an argument without a desk belongs to the other sections: gestures, dialogue)
      if (beat === 'desk' && !/(scrivania|tavolo|cattedra|bancone|banco|ufficio)/.test(s)) beat = null;
      // a change of take must not swallow a command about something else ("la luce più …")
      if (!beat && delta !== null && s.split(' ').length > 6) return null;
      if (!beat && delta === null) return null;
      let take = null;
      for (const [vi, re] of TAKE_RE) if (re.test(s)) { take = vi; break; }
      let actor = null, partner = null;
      if (named.length >= 2) { actor = named[0]; partner = named[1]; }
      else if (named.length === 1) {
        // "sussurra a Marco", "si volta verso Marco": the one named after the preposition is the partner
        const before = s.slice(0, s.indexOf(ctx.norm(named[0].name))).trim();
        if (/(^|\s)(verso|a|ad|con|di|al|alla|allo|all')$/.test(before)) {
          partner = named[0];
          actor = [ctx.selected, ctx.pair[0], ctx.pair[1], ...people()].find((c) => c && c !== partner) || null;
        } else actor = named[0];
      } else actor = ctx.selected || ctx.pair[0];
      const toCamera = /(^|\s)(camera|obiettivo|verso di me|verso me|lettore)(\s|$)/.test(s);
      // "si volta verso la finestra": a thing, not a person (another section's business)
      if (beat === 'turn' && /(^|\s)verso(\s|$)/.test(s) && !partner && !toCamera) return null;
      if (toCamera) partner = null;
      else if (beat && !partner) {
        // "sussurragli": the pair's other one; "discutono": the pair
        const [a, b] = ctx.pair;
        partner = actor === a ? b : actor === b ? a : null;
        if (!partner) partner = people().find((c) => c !== actor) || null;
      }
      if (!actor) return null;
      return { beat, delta, take, actor, partner };
    },
    run(m, ctx) {
      const { actor } = m;
      if (!app.characters.includes(actor)) dir.fail('Personaggio non trovato');
      if (m.beat) {
        const b = BEAT_BY_ID.get(m.beat);
        const take = m.take ?? (m.delta === 1 ? 2 : m.delta === -1 ? 0 : lastTake);
        if (b.partner === 'need' && !m.partner) dir.fail('Serve un altro personaggio in scena');
        const res = playNow(m.beat, actor, b.partner === 'none' ? null : m.partner, take);
        return `${res.text} (${VARIANTS[take].label.toLowerCase()})`;
      }
      // another take of the beat the actor plays
      let ch = actor;
      let rec = currentBeat(records, ch);
      if (rec && rec.role === 'partner') { ch = dir.byId(rec.with) || ch; rec = currentBeat(records, ch); }
      if (!rec) {
        // the last beat played by anyone in the scene
        for (const c of people()) { const r = currentBeat(records, c); if (r && r.role === 'actor') { ch = c; rec = r; break; } }
      }
      if (!rec || rec.role !== 'actor') dir.fail('Prima scegli un momento di recitazione');
      let vi = m.delta === 'cycle' ? (rec.v + 1) % 3 : rec.v + m.delta;
      if (m.take != null && m.delta === null) vi = m.take;
      if (vi < 0 || vi > 2) dir.fail(vi > 2 ? 'È già la variante più marcata' : 'È già la variante più accennata');
      const res = playNow(rec.beat, ch, rec.with ? dir.byId(rec.with) : null, vi);
      return `${res.text} (${VARIANTS[vi].label.toLowerCase()})`;
    },
  });
  /** a beat inside the voice command's own step (synchronous) */
  function playNow(id, ch, partner, take) {
    const res = playBeat(app, dir, records, { id, actor: ch, partner, vi: take });
    const b = BEAT_BY_ID.get(id);
    if (partner && b.partner !== 'none') dir.setPair(ch, partner); else app.select(ch, null);
    lastTake = take;
    requestAnimationFrame(() => ui?.refresh(true));
    return res;
  }

  // ---------------------------------------------------------------- public API
  dir.acting = {
    /** [{id, label, hint, partner: 'need'|'use'|'none'}] */
    beats: () => BEATS.map((b) => ({ id: b.id, label: b.label, hint: b.hint, partner: b.partner })),
    takes: VARIANTS.map((v) => ({ id: v.id, label: v.label })),
    play,
    setTake,
    /** {beat, take, role, with} of the beat ch plays now, or null */
    current(ch) { const r = currentBeat(records, ch); return r ? { beat: r.beat, take: r.v, role: r.role, with: r.with } : null; },
    openMenu: (ch, x, y) => openBeatMenu(ch, x, y),
    /** renders the three take thumbnails of ch's beat: Promise<[url|null ×3]> (tests, Progetti) */
    renderTakes(ch) {
      return new Promise((resolve) => {
        const out = [undefined, undefined, undefined];
        let n = 0;
        renderTakes(ch, (vi, url) => { out[vi] = url; if (++n === 3) resolve(out); });
        setTimeout(() => resolve(out), 20000);
      });
    },
    get thumbs() { return thumbs; },
    stats,
    /** (internal, tests) */
    _records: () => records,
    _isCurrent: isCurrent,
    _snapshot: snapshotOf,
  };
}
