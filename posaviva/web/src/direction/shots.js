// Regia › Inquadrature (D12) — campo e controcampo with the 180° rule.
//
// CONTRACT — this section owns:
//  - the shots of the pair: Campo (A over B's shoulder), Controcampo (B over A's shoulder, same
//    side of the line), Nuova controinquadratura (another angle on the same side: lens, size,
//    height), Sopra la spalla sinistra / destra (the right one keeps the side, the other one
//    changes it on purpose), Due personaggi (two-shot), Primo piano di chi parla
//    (dir.dialogue?.speaker?.() when Dialogo provides it, else the selected character), Totale
//    (establishing). The solver is direction/shots-engine.js (lenses, thirds, look room,
//    occlusion, frame / vignette aspect).
//  - the line of the 180° rule: one side per pair (scene state), the line on the stage while the
//    section is visible ("Mostra asse", device preference), «Hai scavalcato l'asse» when the
//    user's camera crosses it with «Torna dal lato giusto» (mirrors the camera), Cambia lato.
//  - saving a shot in the camera's saved views (max 6) with its name ("Campo Anna").
//  - its scene state dir.registerState('shots'), its voice commands, its tile "Inquadra" in the
//    long-press character menu, its CSS direction/shots.css (.pv-dir-shots-).
// Each shot is ONE undo step that holds the final framing (camera crev bumped as camera actions
// do); the move to it is then only animated (CameraRig.animateFrom), never a second step.
// API: dir.shots (see the bottom of install()).
import './shots.css';
import * as THREE from 'three';
import { h, icon, toast, haptic, segmented, toggle, button, stageMenu } from '../ui/kit.js';
import { svgIcon } from '../scene/svg.js';
import { ShotEngine, VARIANTS } from './shots-engine.js';

const AXIS_PREF = 'posaviva.direction.shots.axis';
const HEIGHTS = [{ value: 'eye', label: 'Occhi' }, { value: 'low', label: 'Dal basso' }, { value: 'high', label: 'Dall’alto' }];
const HEIGHT_WORD = { eye: '', low: 'dal basso', high: 'dall’alto' };
/** undo step labels */
const STEP_LABEL = { campo: 'campo', controcampo: 'controcampo', ots: 'sopra la spalla', cu: 'primo piano', two: 'due personaggi', totale: 'totale', variant: 'nuova controinquadratura' };

// storyboard pictograms (a frame with the figures as they appear in the shot)
const FR = '<rect x="2.5" y="4.5" width="27" height="19" rx="2.5"/>';
const PICT = {
  campo: `${FR}<circle cx="20" cy="11" r="3"/><path d="M15.5 20c.6-2.6 2.3-4 4.5-4s3.9 1.4 4.5 4"/><path d="M2.5 13.5c2.6-.4 4.4.5 5.4 2.4.7 1.4.8 3.6.8 7.6" stroke-width="2.2"/>`,
  controcampo: `${FR}<circle cx="12" cy="11" r="3"/><path d="M7.5 20c.6-2.6 2.3-4 4.5-4s3.9 1.4 4.5 4"/><path d="M29.5 13.5c-2.6-.4-4.4.5-5.4 2.4-.7 1.4-.8 3.6-.8 7.6" stroke-width="2.2"/>`,
  two: `${FR}<circle cx="10.5" cy="11.5" r="2.4"/><circle cx="21.5" cy="11.5" r="2.4"/><path d="M6.8 20c.5-2.2 1.9-3.4 3.7-3.4s3.2 1.2 3.7 3.4M17.8 20c.5-2.2 1.9-3.4 3.7-3.4s3.2 1.2 3.7 3.4"/>`,
  cu: `${FR}<circle cx="18" cy="12.5" r="5"/><path d="M10 23.5c.9-3.6 4-5.6 8-5.6s7.1 2 8 5.6"/><path d="M21.5 12.4h2" stroke-width="1.4"/>`,
  totale: `${FR}<path d="M2.5 18.5h27M8 18.5v-6l4-3 4 3v6"/><circle cx="20" cy="14.2" r="1.2"/><circle cx="24" cy="14.4" r="1.1"/><path d="M20 15.6v2.9M24 15.6v2.9"/>`,
  variant: `${FR}<path d="M10.5 15a5.5 5.5 0 0 1 9.6-3.7M21.5 14a5.5 5.5 0 0 1-9.6 3.7"/><path d="M20.4 8.6v3h-3M11.6 20.4v-3h3"/>`,
};
const pict = (id, size = 34) => svgIcon(PICT[id], size, '0 0 32 28');

const defaults = () => ({ sides: {}, height: 'eye', last: null });

export function install(app, dir) {
  const engine = new ShotEngine(app, dir);
  const rig = () => app.sceneTools?.camera || null;
  let state = defaults();
  let axisOn = true;
  try { axisOn = localStorage.getItem(AXIS_PREF) !== '0'; } catch { /* private mode */ }
  let ui = null; // the section's controller once built
  let visible = false;
  let quietUntil = 0; // our own camera moves never count as crossing the line

  // ------------------------------------------------------------------ sides of the line (per pair)
  const isChar = (c) => !!c && app.characters.includes(c);
  const keyOf = (a, b) => [a.id, b.id].sort().join('|');
  const firstOf = (a, b) => (a.id < b.id ? a : b);
  /** the established side for (a, b) relative to dir.axis(a, b), else null */
  function sideFor(a, b) {
    const s = state.sides[keyOf(a, b)];
    if (s !== 1 && s !== -1) return null;
    return firstOf(a, b) === a ? s : -s;
  }
  function setSide(a, b, s) { state.sides[keyOf(a, b)] = firstOf(a, b) === a ? s : -s; }
  /**
   * the side a shot of (a, b) uses: the established one, else where the camera is now unless the
   * other side is clearly more open (faces turned to it, room for the camera: not behind a wall)
   */
  const useSide = (a, b) => sideFor(a, b) ?? engine.openSide(a, b);

  // ------------------------------------------------------------------ shooting
  const partnerOf = (ch) => {
    const [a, b] = dir.pair();
    if (ch === a) return b;
    if (ch === b) return a;
    return dir.people().filter((c) => c !== ch).sort((p, q) => dir.distance(ch, p) - dir.distance(ch, q))[0] || null;
  };
  function speaker() {
    const s = typeof dir.dialogue?.speaker === 'function' ? dir.dialogue.speaker() : null;
    if (isChar(s) && s.root.visible) return s;
    return dir.pair()[0];
  }

  /**
   * Runs a shot as one undo step and shows the move. kind: 'campo' | 'controcampo' | 'ots' |
   * 'cu' | 'two' | 'totale' | 'variant'. opts {subject, partner, shoulder ('left'|'right'),
   * variant, height, frame, animate = true, toast = true}. -> Promise<{name, view, clear} | false>
   */
  async function shoot(kind, opts = {}) {
    const cam = rig();
    if (!cam) return false;
    const from = cam.currentView();
    const res = await dir.act(STEP_LABEL[kind] || 'inquadratura', () => {
      const r = solve(kind, opts);
      cam.applyView(r.view, { animate: false });
      cam.commit(r.label);
      state.last = r.last;
      return r;
    }, { toast: opts.toast !== false });
    if (!res) return false;
    quietUntil = performance.now() + 900;
    if (opts.animate !== false && !app.history.held) cam.animateFrom(from, { duration: 560 });
    if (opts.toast !== false) {
      if (res.flipped) toast('Lato dell’asse cambiato: le prossime inquadrature restano di qua', { kind: 'info', ms: 3200 });
      else if (!res.clear) toast('Qualcosa copre in parte la vista: prova «Nuova controinquadratura»', { kind: 'info', ms: 3200 });
    }
    haptic('tick');
    ui?.refresh();
    app.invalidate();
    return { name: res.name, view: res.view, clear: res.clear };
  }

  /** computes a shot (no side effects but the established side); throws dir.fail in Italian */
  function solve(kind, o) {
    const [pa, pb] = dir.pair();
    const height = o.height || state.height;
    const frame = o.frame;
    const need = (c, msg) => { if (!isChar(c) || !c.root.visible) dir.fail(msg); return c; };
    let S, P, shot, name, lbl, variant = 0, flipped = false;
    const last = state.last;
    const oneSide = (a, b) => { const s = useSide(a, b); setSide(a, b, s); return s; };
    switch (kind) {
      case 'campo': case 'controcampo': case 'variant': case 'ots': {
        if (kind === 'variant') {
          S = o.subject || (last && dir.byId(last.s)) || pa;
          P = o.partner || (last && dir.byId(last.p)) || partnerOf(S);
          const same = last && dir.byId(last.s) === S && ['campo', 'controcampo', 'ots', 'cu'].includes(last.kind);
          variant = Number.isInteger(o.variant) ? o.variant : same ? ((last.kind === 'cu' ? 1 : last.variant || 0) + 1) % VARIANTS.length : 1;
        } else if (kind === 'ots') {
          S = o.subject || pa; P = o.partner || partnerOf(S);
        } else {
          S = o.subject || (kind === 'campo' ? pa : pb);
          P = o.partner || (kind === 'campo' ? pb : pa);
          if (o.subject && !o.partner) P = partnerOf(S);
        }
        need(S, 'Nessun personaggio da inquadrare');
        need(P, 'Serve un altro personaggio in scena');
        if (S === P) dir.fail('Scegli due personaggi diversi');
        let side = useSide(S, P);
        if (kind === 'ots' && (o.shoulder === 'left' || o.shoulder === 'right')) {
          // over P's left shoulder = P's left side of the line = S's right (-1 on axis(S, P))
          const want = o.shoulder === 'left' ? -1 : 1;
          if (sideFor(S, P) !== null && want !== side) flipped = true;
          side = want;
        }
        setSide(S, P, side);
        const V = VARIANTS[variant];
        const h = height !== 'eye' ? height : V.height || 'eye';
        shot = V.style === 'single'
          ? engine.single(S, P, { size: V.size, lens: V.lens, alpha: V.alpha, height: h, side, frame })
          : engine.ots(S, P, { size: V.size, lens: V.lens, back: V.back, height: h, side, frame });
        // over the shoulder does not work everywhere (people very close, furniture right behind the
        // one in front, a wall): a clean single from the same side when it frames better
        if (V.style !== 'single' && (!shot || !shot.clear || shot.score > 2.2)) {
          const alt = engine.single(S, P, { size: V.size === 'cu' ? 'cu' : 'mcu', height: h, side, frame });
          if (alt && (!shot || (alt.clear && !shot.clear) || (alt.clear === shot.clear && alt.score + 0.6 < shot.score))) shot = alt;
        }
        // a new angle keeps the name of the shot it varies (Campo / Controcampo of the same person)
        const base = kind === 'ots' ? null : kind === 'variant'
          ? (o.base || (last?.kind === 'controcampo' && dir.byId(last.s) === S ? 'controcampo' : 'campo'))
          : kind;
        name = base ? `${base === 'controcampo' ? 'Controcampo' : 'Campo'} ${S.name}${variant ? ' ' + (variant + 1) : ''}` : `Spalla di ${P.name}`;
        lbl = kind === 'variant' ? 'nuova controinquadratura' : kind === 'ots' ? 'sopra la spalla' : kind;
        kind = base || 'ots';
        break;
      }
      case 'cu': {
        S = o.subject || speaker();
        need(S, 'Nessun personaggio da inquadrare');
        P = o.partner || partnerOf(S);
        const side = P ? oneSide(S, P) : 1;
        shot = engine.single(S, P, { size: 'cu', lens: 85, height, side, frame });
        name = `Primo piano ${S.name}`;
        lbl = 'primo piano';
        break;
      }
      case 'two': {
        S = o.subject || pa; P = o.partner || (o.subject ? partnerOf(S) : pb);
        need(S, 'Nessun personaggio da inquadrare');
        need(P, 'Serve un altro personaggio in scena');
        if (S === P) dir.fail('Scegli due personaggi diversi');
        const side = oneSide(S, P);
        shot = engine.two(S, P, { height, side, frame });
        name = 'Due personaggi';
        lbl = 'due personaggi';
        break;
      }
      case 'totale': {
        if (!dir.people().length) dir.fail('Nessun personaggio in scena');
        S = pa; P = pb;
        const side = S && P ? oneSide(S, P) : 1;
        shot = engine.totale({ pair: S && P ? [S, P] : null, side, height, frame });
        name = 'Totale';
        lbl = 'totale';
        break;
      }
      default: dir.fail('Inquadratura sconosciuta');
    }
    if (!shot) dir.fail('Non trovo un punto libero per la camera');
    return {
      view: shot.view, name, label: lbl, clear: shot.clear, flipped, info: shot.meta,
      last: { kind, s: S?.id || null, p: P?.id || null, variant, name, height, view: shot.view, f: Math.round(shot.view.f) },
    };
  }

  /** [kind, opts] that shoot the last shot again (after a height or side change) */
  function againArgs(last) {
    const subject = dir.byId(last.s) || undefined, partner = dir.byId(last.p) || undefined;
    if (last.kind === 'campo' || last.kind === 'controcampo') return ['variant', { subject, partner, variant: last.variant || 0, base: last.kind }];
    return [last.kind, { subject, partner }];
  }

  // ------------------------------------------------------------------ the line: crossing, mirror, change side
  /** {a, b, crossed, side} for the pair when it has an established side */
  function lineState() {
    const [a, b] = dir.pair();
    if (!a || !b) return null;
    const s = sideFor(a, b);
    if (s === null) return { a, b, side: null, crossed: false };
    const cs = dir.axis(a, b).cameraSide;
    return { a, b, side: s, crossed: cs !== 0 && cs !== s };
  }
  async function backToSide() {
    const cam = rig(), L = lineState();
    if (!cam || !L?.crossed) return false;
    const from = cam.currentView();
    const v = engine.mirrored(L.a, L.b);
    const ok = await dir.act('lato giusto', () => { cam.applyView(v, { animate: false }); cam.commit('lato giusto'); return true; });
    if (ok) { quietUntil = performance.now() + 900; if (!app.history.held) cam.animateFrom(from, { duration: 520 }); crossed = false; ui?.refresh(); }
    return ok;
  }
  /** the other side of the line on purpose: the last shot of the pair again from there (or the camera mirrored) */
  async function changeSide() {
    const cam = rig();
    const [a, b] = dir.pair();
    if (!cam || !a || !b) return false;
    const last = state.last;
    const lastPair = last && [last.s, last.p].sort().join('|') === keyOf(a, b);
    const from = cam.currentView();
    const ok = await dir.act('cambia lato', () => {
      setSide(a, b, -useSide(a, b));
      if (lastPair && last.kind !== 'totale' && dir.byId(last.s)) {
        const [kind, o] = againArgs(last);
        const r = solve(kind, o);
        cam.applyView(r.view, { animate: false });
        state.last = r.last;
      } else cam.applyView(engine.mirrored(a, b), { animate: false });
      cam.commit('cambia lato');
      return true;
    });
    if (ok) { quietUntil = performance.now() + 900; if (!app.history.held) cam.animateFrom(from, { duration: 560 }); crossed = false; ui?.refresh(); }
    return ok;
  }

  // crossing watch (while the section is visible): the user's own orbit only
  let crossed = false, watchRaf = 0, toasted = false;
  function watch() {
    if (watchRaf) return;
    watchRaf = requestAnimationFrame(() => {
      watchRaf = 0;
      if (!visible) return;
      const L = lineState();
      const now = !!L?.crossed;
      if (now === crossed) return;
      crossed = now;
      ui?.refreshAxis();
      app.invalidate();
      if (now && !toasted && performance.now() > quietUntil && !rig()?.animating) {
        toasted = true;
        haptic('warning');
        toast('Hai scavalcato l’asse', { kind: 'warning', ms: 4500, action: { label: 'Torna dal lato giusto', onClick: () => backToSide() } });
      }
      if (!now) toasted = false;
    });
  }

  // ------------------------------------------------------------------ the line on the stage
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _p = new THREE.Vector3(), _q = new THREE.Vector3();
  const _l = new THREE.Vector3(), _r = new THREE.Vector3();
  function eyesNow(ch, out) {
    const l = ch.boneByName.get('eye.L'), r = ch.boneByName.get('eye.R');
    if (!l || !r) return out.setFromMatrixPosition(ch.bones[0].matrixWorld);
    return out.setFromMatrixPosition(l.matrixWorld).add(_r.setFromMatrixPosition(r.matrixWorld)).multiplyScalar(0.5);
  }
  function drawAxis(g, project) {
    if (!axisOn) return;
    const [a, b] = dir.pair();
    if (!a || !b) return;
    // (after a render the bones' world matrices are current: nothing refreshed per frame)
    eyesNow(a, _a); eyesNow(b, _b);
    const y = (a.root.position.y + b.root.position.y) / 2 + 0.006;
    const dx = _b.x - _a.x, dz = _b.z - _a.z, L = Math.hypot(dx, dz);
    if (L < 0.05) return;
    const ux = dx / L, uz = dz / L, ext = Math.max(2.2, L * 1.2);
    const s = sideFor(a, b);
    const bad = s !== null && crossed;
    const col = bad ? '#ff6b6b' : '#ffb547';
    // polyline of floor points from t0 to t1 (m along the line from A), clipped where behind the camera
    const path = (t0, t1, off = 0, n = 18) => {
      const out = [];
      for (let i = 0; i <= n; i++) {
        const t = t0 + ((t1 - t0) * i) / n;
        const o = project(_p.set(_a.x + ux * t + uz * off, y, _a.z + uz * t - ux * off));
        out.push(o ? { x: o.x, y: o.y } : null);
      }
      return out;
    };
    const stroke = (pts) => {
      g.beginPath();
      let pen = false;
      for (const p of pts) { if (!p) { pen = false; continue; } if (pen) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); pen = true; }
      g.stroke();
    };
    g.save();
    // the camera's half: a soft band along the line on the established side
    if (s !== null) {
      const w = 0.7 * s; // normal = (uz, -ux): + = A's left
      const near = path(-ext * 0.6, L + ext * 0.6, 0, 12), far = path(-ext * 0.6, L + ext * 0.6, w, 12);
      if (near.every(Boolean) && far.every(Boolean)) {
        g.beginPath();
        near.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
        for (let i = far.length - 1; i >= 0; i--) g.lineTo(far[i].x, far[i].y);
        g.closePath();
        g.fillStyle = bad ? 'rgba(255,107,107,.10)' : 'rgba(79,209,197,.13)';
        g.fill();
      }
    }
    g.lineCap = 'round';
    g.lineWidth = 3; g.strokeStyle = 'rgba(0,0,0,.35)'; g.setLineDash([]);
    stroke(path(0, L));
    g.lineWidth = 2; g.strokeStyle = col;
    stroke(path(0, L));
    g.setLineDash([7, 7]);
    stroke(path(-ext, 0)); stroke(path(L, L + ext));
    g.setLineDash([]);
    // label at the middle
    const m = project(_q.set(_a.x + ux * L * 0.5, y, _a.z + uz * L * 0.5));
    if (m) {
      const text = bad ? 'Asse scavalcato' : 'Asse 180°';
      g.font = '600 12px system-ui, sans-serif';
      const tw = g.measureText(text).width + 14;
      g.fillStyle = 'rgba(16,17,22,.78)';
      roundRect(g, m.x - tw / 2, m.y + 8, tw, 20, 10); g.fill();
      g.fillStyle = col; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(text, m.x, m.y + 18.5);
    }
    g.restore();
  }

  // ------------------------------------------------------------------ saved views
  async function saveShot({ x, y } = {}) {
    const cam = rig();
    if (!cam) return false;
    const last = state.last;
    const atShot = !!last?.view && (cam.isAtView(last.view) || (cam.animating && cam.tween?.to && Math.abs(cam.tween.to.focal - last.view.f) < 0.1));
    let slot = cam.firstFreeView();
    if (slot < 0) {
      const items = cam.views.map((v, i) => ({ id: String(i), label: `${i + 1} · ${v?.name || Math.round(v?.f || 50) + ' mm'}`, icon: 'camera', hint: 'Sostituisci' }));
      const m = stageMenu(items, { x, y, title: 'Viste piene', subtitle: 'Quale vista sostituisco?', width: 264 });
      const id = await m.result;
      if (id == null) return false;
      slot = +id;
    }
    const name = atShot ? last.name : `Vista ${slot + 1}`;
    cam.saveView(slot, { name });
    toast(`Salvata: «${name}» (vista ${slot + 1})`, { kind: 'ok' });
    haptic('success');
    ui?.refreshSaved();
    return { slot, name };
  }

  // ------------------------------------------------------------------ state
  dir.registerState('shots', {
    save() {
      const sides = {};
      for (const [k, v] of Object.entries(state.sides)) if (k.split('|').every((id) => dir.byId(id))) sides[k] = v;
      const out = {};
      if (Object.keys(sides).length) out.sides = sides;
      if (state.height !== 'eye') out.height = state.height;
      if (state.last) out.last = state.last;
      return Object.keys(out).length ? out : undefined;
    },
    load(s) {
      state = defaults();
      if (s && typeof s === 'object') {
        for (const [k, v] of Object.entries(s.sides || {})) if (v === 1 || v === -1) state.sides[k] = v;
        if (HEIGHTS.some((x) => x.value === s.height)) state.height = s.height;
        if (s.last && typeof s.last === 'object') state.last = s.last;
      }
      crossed = false; toasted = false;
      ui?.refresh();
    },
  });

  // ------------------------------------------------------------------ section
  dir.registerSection({
    id: 'shots', label: 'Inquadrature', icon: 'twoShot', order: 20, title: 'Campo e controcampo',
    build(el) {
      el.classList.add('pv-dir-shots');
      const card = (id, title, onClick) => {
        const sub = h('small', {});
        const b = h('button', { type: 'button', class: 'pv-dir-shots-card', 'data-shot': id, title: title.replace(/\u00ad/g, '') }, h('span', { class: 'pv-dir-shots-pict' }, pict(id)),
          h('span', { class: 'pv-dir-shots-card-text' }, h('span', {}, title), sub));
        b.addEventListener('click', () => { haptic('tick'); onClick(b); });
        b.sub = sub;
        return b;
      };
      const cards = {
        campo: card('campo', 'Campo', () => shoot('campo')),
        controcampo: card('controcampo', 'Controcampo', () => shoot('controcampo')),
        two: card('two', 'Due personaggi', () => shoot('two')),
        cu: card('cu', 'Primo piano di chi parla', () => shoot('cu')),
        totale: card('totale', 'Totale', () => shoot('totale')),
        variant: card('variant', 'Nuova contro\u00adinquadratura', () => shoot('variant')),
      };
      const grid = h('div', { class: 'pv-dir-shots-grid' }, Object.values(cards));

      // over the shoulder: of B (the partner), toward A
      const otsHead = h('div', { class: 'pv-dir-shots-head' });
      const shoulderBtn = (sh) => {
        const tag = h('em', { class: 'pv-dir-shots-tag' });
        const b = h('button', { type: 'button', class: 'pv-dir-shots-chip' }, h('span', {}, sh === 'left' ? 'Spalla sinistra' : 'Spalla destra'), tag);
        b.addEventListener('click', () => { haptic('tick'); shoot('ots', { shoulder: sh }); });
        b.tag = tag;
        return b;
      };
      const sL = shoulderBtn('left'), sR = shoulderBtn('right');
      const ots = h('div', { class: 'pv-dir-shots-block' }, otsHead, h('div', { class: 'pv-dir-shots-pair' }, sL, sR));

      const heightSeg = segmented({ options: HEIGHTS, value: state.height, onChange: (v) => setHeight(v) });
      const heightBlock = h('div', { class: 'pv-dir-shots-block' }, h('div', { class: 'pv-dir-shots-head' }, 'Altezza della camera'), heightSeg);

      // the line
      const axisToggle = toggle({ label: 'Mostra asse', value: axisOn, onChange: (v) => { axisOn = v; try { localStorage.setItem(AXIS_PREF, v ? '1' : '0'); } catch { /* */ } app.invalidate(); } });
      const status = h('div', { class: 'pv-dir-shots-status' });
      const backBtn = button({ label: 'Torna dal lato giusto', icon: 'undo', variant: 'primary', small: true, onClick: () => { haptic('tick'); backToSide(); } });
      const sideBtn = button({ label: 'Cambia lato', icon: 'swap', small: true, onClick: () => { haptic('tick'); changeSide(); } });
      const axisBlock = h('div', { class: 'pv-dir-shots-block pv-dir-shots-axis' }, h('div', { class: 'pv-dir-shots-head' }, 'Regola dei 180°'), axisToggle, status, h('div', { class: 'pv-dir-shots-actions' }, backBtn, sideBtn));

      // saved views
      const saveBtn = button({ label: 'Salva inquadratura', icon: 'save', small: true, onClick: (e) => { haptic('tick'); const r = e.currentTarget.getBoundingClientRect(); saveShot({ x: r.left + r.width / 2, y: r.top }); } });
      const strip = h('div', { class: 'pv-dir-shots-strip' });
      const savedBlock = h('div', { class: 'pv-dir-shots-block' }, h('div', { class: 'pv-dir-shots-head' }, 'Viste salvate'), strip, saveBtn);

      const info = h('div', { class: 'pv-dir-shots-info' });
      el.append(info, grid, ots, heightBlock, axisBlock, savedBlock);

      function setHeight(v) {
        if (!HEIGHTS.some((x) => x.value === v) || v === state.height) return;
        state.height = v;
        // the last shot again from the new height when the camera is still on it
        const cam = rig(), last = state.last;
        if (cam && last?.view && cam.isAtView(last.view) && dir.byId(last.s)) {
          const [kind, o] = againArgs(last);
          shoot(kind, o);
        }
      }

      function refreshAxis() {
        const L = lineState();
        status.replaceChildren();
        let text, cls = '';
        if (!L) text = 'Serve una coppia per tracciare l’asse.';
        else if (L.side === null) text = `Asse tra ${L.a.name} e ${L.b.name}: la prima inquadratura sceglie il lato.`;
        else if (crossed) { text = 'Hai scavalcato l’asse: chi guarda a destra ora guarda a sinistra.'; cls = 'warn'; }
        else text = `Camera dal lato giusto dell’asse ${L.a.name} – ${L.b.name}.`;
        status.className = 'pv-dir-shots-status ' + cls;
        status.append(icon(cls ? 'warning' : 'checkCircle', 16), h('span', {}, text));
        backBtn.style.display = crossed ? '' : 'none';
        sideBtn.disabled = !L;
      }
      function refreshSaved() {
        const cam = rig();
        strip.replaceChildren();
        if (!cam) return;
        cam.views.forEach((v, i) => {
          if (!v) return;
          const b = h('button', { type: 'button', class: 'pv-dir-shots-view', title: v.name || `Vista ${i + 1}` },
            v.thumb ? h('img', { src: v.thumb, alt: '' }) : icon('camera', 18), h('span', {}, `${i + 1} · ${v.name || Math.round(v.f) + ' mm'}`));
          b.addEventListener('click', () => { haptic('tick'); quietUntil = performance.now() + 900; cam.restoreView(i); });
          strip.appendChild(b);
        });
        strip.style.display = strip.children.length ? '' : 'none';
      }
      function refresh() {
        const [a, b] = dir.pair();
        const sp = speaker();
        cards.campo.sub.textContent = a ? `su ${a.name}` : '';
        cards.controcampo.sub.textContent = b ? `su ${b.name}` : '';
        cards.two.sub.textContent = a && b ? `${a.name} e ${b.name}` : '';
        cards.cu.sub.textContent = sp ? sp.name : '';
        cards.totale.sub.textContent = 'tutta la scena';
        const last = state.last;
        cards.variant.sub.textContent = last && dir.byId(last.s) && last.kind !== 'two' && last.kind !== 'totale' ? `su ${dir.byId(last.s).name}` : 'stesso lato';
        otsHead.textContent = b ? `Sopra la spalla di ${b.name}` : 'Sopra la spalla';
        // which shoulder keeps the side (the other changes it)
        const s = a && b ? sideFor(a, b) : null;
        sL.tag.textContent = s === 1 ? 'cambia lato' : ''; sR.tag.textContent = s === -1 ? 'cambia lato' : '';
        heightSeg.setValue(state.height);
        const lastOn = last && rig()?.isAtView?.(last.view);
        info.replaceChildren();
        if (last && (lastOn || rig()?.animating)) {
          const bits = [last.name, `${last.f} mm`, HEIGHT_WORD[last.height] || ''].filter(Boolean);
          info.append(icon('camera', 16), h('span', {}, bits.join(' · ')));
          info.style.display = '';
        } else info.style.display = 'none';
        refreshAxis();
      }
      let offOverlay = null;
      const onCam = () => watch();
      const onPlace = () => { if (visible) watch(); };
      const onViews = () => { if (visible) refreshSaved(); };
      const onCamEnd = () => { if (visible) refresh(); };
      ui = { refresh, refreshAxis, refreshSaved };
      refresh();
      refreshSaved();
      return {
        onShow() {
          visible = true;
          crossed = !!lineState()?.crossed; toasted = crossed;
          offOverlay = dir.addOverlay(drawAxis);
          app.controls.addEventListener('change', onCam);
          app.controls.addEventListener('end', onCamEnd);
          app.addEventListener('placement', onPlace);
          rig()?.addEventListener('views', onViews);
          rig()?.addEventListener('change', onCam);
          refresh(); refreshSaved();
        },
        onHide() {
          visible = false;
          offOverlay?.(); offOverlay = null;
          app.controls.removeEventListener('change', onCam);
          app.controls.removeEventListener('end', onCamEnd);
          app.removeEventListener('placement', onPlace);
          rig()?.removeEventListener('views', onViews);
          rig()?.removeEventListener('change', onCam);
        },
        onPair() { crossed = !!lineState()?.crossed; toasted = crossed; refresh(); },
        refresh,
      };
    },
    // the "Inquadra" tile of the long-press character menu
    menu(ch, { x, y }) {
      return {
        id: 'dir-shot', label: 'Inquadra', icon: 'camera', order: 30, hint: `Inquadrature su ${ch.name}`,
        onClick: () => openShotMenu(ch, x, y),
      };
    },
  });

  function openShotMenu(ch, x, y) {
    const others = dir.people().filter((c) => c !== ch);
    const withPartner = (kind) => async () => {
      const p = await dir.choosePartner(ch, { x, y, title: kind === 'two' ? 'Insieme a chi?' : 'Con chi parla?' });
      if (p) shoot(kind, { subject: ch, partner: p });
    };
    const items = [
      { id: 'campo', label: `Campo su ${ch.name}`, icon: 'camera', hint: others.length ? 'Sopra la spalla di chi ascolta' : undefined, disabled: !others.length, onClick: withPartner('campo') },
      { id: 'cu', label: 'Primo piano', icon: 'face', onClick: () => shoot('cu', { subject: ch }) },
      { id: 'two', label: 'Due personaggi', icon: 'twoShot', disabled: !others.length, onClick: withPartner('two') },
      { id: 'totale', label: 'Totale', icon: 'frameAll', onClick: () => shoot('totale') },
    ];
    stageMenu(items, { x, y, title: 'Inquadra', subtitle: ch.name, width: 264 });
  }

  // ------------------------------------------------------------------ voice
  // (specific phrases only: composite scene-building commands go to the parser / cloud)
  const BUILD = /(^|\s)(metti|mettete|aggiungi|crea|togli|rimuovi|vesti|pettina|cambia|disegna)(\s|$)/;
  dir.registerVoice({
    id: 'shots',
    match(text, ctx) {
      const s = ctx.s;
      if (BUILD.test(s)) return null;
      const named = ctx.findPeople();
      if (/(^|\s)(mostra|mostrami|fammi vedere|vedi|accendi|visualizza|nascondi|togli|spegni)\s+(l'|la |il )?(asse|linea dei 180|linea d'azione)/.test(s)) {
        return { op: 'axis', on: !/(nascondi|togli|spegni)/.test(s) };
      }
      if (/(torna|rimettiti|rientra)\s+(dal|sul|nel)\s+lato giusto|rispetta (l'|la )?(asse|regola)/.test(s)) return { op: 'back' };
      if (/(^|\s)salva\s+(l'|la |questa )?(inquadratura|vista)(\s|$)/.test(s)) return { op: 'save' };
      if (/(nuova|altra)\s+(contro)?inquadratura|altra angolazione|un'altra ripresa/.test(s)) return { op: 'shot', kind: 'variant' };
      if (/(^|\s)controcampo(\s|$)/.test(s) && !/campo e controcampo/.test(s)) return { op: 'shot', kind: 'controcampo', who: named[0] || null };
      if (/primo piano\s+(di|del|della|su|sul|sulla)?\s*(chi (sta )?parla|parlante|chi parla)/.test(s)) return { op: 'shot', kind: 'cu', speaker: true };
      const sh = /(sopra|oltre|dietro)\s+(la|alla)\s+spalla(\s+(sinistra|destra))?\s+(di|del|della)\s/.exec(s + ' ');
      if (sh && named[0]) return { op: 'shot', kind: 'ots', over: named[0], shoulder: sh[4] === 'sinistra' ? 'left' : sh[4] === 'destra' ? 'right' : null, who: named[1] || null };
      if (/(^|\s)inquadra(li|le)(\s|$)|(inquadra|riprendi|inquadratura)\w*\s+(tutti e due|tutte e due|entrambi|entrambe|i due|le due|la coppia|insieme)|(campo|inquadratura|piano)\s+a due|^(due personaggi|tutti e due|tutte e due|entrambi|entrambe)$/.test(s)
        || (/(^|\s)inquadra(\s|$)/.test(s) && named.length >= 2)) {
        return { op: 'shot', kind: 'two', a: named[0] || null, b: named[1] || null };
      }
      if (/(^|\s)campo(\s|$)/.test(s) && !/(fuori|in|nel|dal|dentro il)\s+campo|campo\s+(lungo|lunghissimo|intero|medio|totale|fiorito|di grano|da calcio|da tennis|di battaglia|base|visivo)/.test(s)) {
        if (named[0] || /campo e controcampo|^(fai (il |un )?)?campo$/.test(s)) return { op: 'shot', kind: 'campo', who: named[0] || null, partner: named[1] || null };
      }
      if (/^((fai|fammi|dammi)\s+)?((un|il)\s+)?(inquadratura\s+)?totale(\s+della scena)?$/.test(s)) return { op: 'shot', kind: 'totale' };
      return null;
    },
    async run(m, ctx) {
      const d = ctx.dir;
      if (m.op === 'axis') {
        axisOn = m.on;
        try { localStorage.setItem(AXIS_PREF, m.on ? '1' : '0'); } catch { /* */ }
        if (m.on) d.openSection('shots');
        app.invalidate();
        ui?.refresh();
        return m.on ? 'Asse dei 180° visibile' : 'Asse dei 180° nascosto';
      }
      if (m.op === 'back') {
        if (!lineState()?.crossed) return 'La camera è già dal lato giusto';
        const cam = rig(), L = lineState();
        cam.applyView(engine.mirrored(L.a, L.b), { animate: false });
        cam.commit('lato giusto');
        crossed = false;
        return 'Camera dal lato giusto dell’asse';
      }
      if (m.op === 'save') {
        const cam = rig();
        if (!cam) d.fail('Camera non disponibile');
        const slot = cam.firstFreeView();
        if (slot < 0) d.fail('Le 6 viste salvate sono piene');
        const last = state.last, name = last?.view && cam.isAtView(last.view) ? last.name : `Vista ${slot + 1}`;
        cam.saveView(slot, { name });
        return `Salvata «${name}»`;
      }
      const opts = { toast: false, animate: false };
      if (m.kind === 'campo' && m.who) { opts.subject = m.who; if (m.partner) opts.partner = m.partner; }
      if (m.kind === 'controcampo') {
        const last = state.last;
        if (m.who) opts.subject = m.who;
        else if (last && dir.byId(last.p) && dir.byId(last.s)) { opts.subject = dir.byId(last.p); opts.partner = dir.byId(last.s); }
        if (opts.subject && !opts.partner) opts.partner = partnerOf(opts.subject);
      }
      if (m.kind === 'two' && m.a) { opts.subject = m.a; if (m.b) opts.partner = m.b; }
      if (m.kind === 'ots') {
        opts.partner = m.over;
        opts.subject = m.who && m.who !== m.over ? m.who : partnerOf(m.over);
        if (m.shoulder) opts.shoulder = m.shoulder;
        if (!opts.subject) d.fail('Serve un altro personaggio in scena');
      }
      const r = await shoot(m.kind === 'ots' && !m.shoulder ? 'ots' : m.kind, opts);
      if (!r) d.fail('Inquadratura non riuscita');
      return r.name;
    },
  });

  // ------------------------------------------------------------------ API
  /**
   * dir.shots — Regia › Inquadrature:
   *   shoot(kind, opts) -> Promise<{name, view, clear} | false>   one undo step (see above)
   *   campo(ch?) / controcampo(ch?) / two(a?, b?) / closeUp(ch?) / totale() / another()
   *   sideFor(a, b) -> 1 | -1 | null (relative to dir.axis(a, b)); line() -> {a, b, side, crossed} | null
   *   backToSide(), changeSide(), save({x, y}), engine (ShotEngine), last (last shot record),
   *   axisVisible (get / set: the line on the stage while the section is shown)
   */
  dir.shots = {
    shoot,
    campo: (ch, partner) => shoot('campo', { subject: ch || undefined, partner: partner || undefined }),
    controcampo: (ch, partner) => shoot('controcampo', { subject: ch || undefined, partner: partner || undefined }),
    two: (a, b) => shoot('two', { subject: a || undefined, partner: b || undefined }),
    closeUp: (ch) => shoot('cu', { subject: ch || undefined }),
    totale: () => shoot('totale'),
    another: () => shoot('variant'),
    sideFor, line: lineState, backToSide, changeSide, save: saveShot, engine,
    get last() { return state.last ? { ...state.last } : null; },
    get height() { return state.height; },
    get axisVisible() { return axisOn; },
    set axisVisible(v) { axisOn = !!v; try { localStorage.setItem(AXIS_PREF, axisOn ? '1' : '0'); } catch { /* */ } app.invalidate(); ui?.refresh(); },
  };
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.arcTo(x + w, y, x + w, y + r, r);
  g.lineTo(x + w, y + h - r); g.arcTo(x + w, y + h, x + w - r, y + h, r);
  g.lineTo(x + r, y + h); g.arcTo(x, y + h, x, y + h - r, r);
  g.lineTo(x, y + r); g.arcTo(x, y, x + r, y, r); g.closePath();
}
