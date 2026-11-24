// Regia › Dialogo — D11 "Collega sguardi" and D13 "Scambia battuta".
//
// CONTRACT — this section owns:
//  - D11 gaze links (dialogue-gaze.js): "Collega sguardi" (the pair look into each other's
//    eyes), "Tutti guardano …" (a group looks at the speaker), "Guarda…" (a character, an object
//    or a point tapped in the scene, the camera), "Scollega". Links persist: the look is aimed
//    again whenever someone involved moves, is carried, re-posed or walks (same undo step).
//  - D13 the talk (dialogue-talk.js): speaker / listener, mouth shapes (visemes.js), brow
//    accent, hand gesture toward the listener (dialogue-gesture.js), listener reactions, the
//    dialogue face presets (face/expressions.js), Intensità, "Applica solo al viso", Scambia.
//  - its scene state: dir.registerState('dialogue') -> scene.direction.sections.dialogue
//    {v: 1, links, staged, talk, arms, prefs}
//  - its voice commands (registerVoice 'dialogue-*'), its tiles in the character menu (Parla
//    con…, Guarda…), its CSS (direction/dialogue.css, prefix .pv-dir-dialogue-)
//  - app.direction.dialogue: speaker(), listener(), talk(), links(), linkOf(ch), and the actions
//    (one undo step each): start, set, swap, end, link, linkPair, lookAll, unlink, setBody.
import './dialogue.css';
import * as THREE from 'three';
import { h, icon, button, slider, toggle, segmented, toast, haptic, stageMenu } from '../ui/kit.js';
import { faceIconURL } from '../face/faceIcons.js';
import { installTalkLayer } from './visemes.js';
import { GazeLinks } from './dialogue-gaze.js';
import { Talk, SPEAK_FACES, MOUTHS, BROW_CHOICES, REACTIONS, REACTION_BY_ID, SPEAK_FACE_BY_ID } from './dialogue-talk.js';
import { GESTURES, GESTURE_BY_ID } from './dialogue-gesture.js';
import { registerDialogueVoice } from './dialogue-voice.js';

const COLORS = { a: '#a89dff', b: '#4fd1c5', other: 'rgba(255,255,255,.8)' };
const BODY_OPTS = [{ value: 'eyes', label: 'Occhi' }, { value: 'head', label: 'Testa' }, { value: 'chest', label: 'Busto' }];

export function install(app, dir) {
  installTalkLayer(app);
  const shell = app.shell;
  let ui = null; // the built section's refresh()

  // ------------------------------------------------------------------ engine
  const talkRef = { t: null };
  const changed = () => { ui?.refresh(); app.invalidate(); };
  const gaze = new GazeLinks({
    app, dir, shell,
    hooks: {
      posture: (ch) => talkRef.t?.posture(ch),
      gazeOverride: (ch) => talkRef.t?.gazeOverride(ch),
      before: (ch) => talkRef.t?.before(ch),
      after: (ch) => talkRef.t?.after(ch),
      needs: (ch) => talkRef.t?.needs(ch),
      dependents: (ch) => talkRef.t?.dependents(ch) || [],
      keepStaged: (ch) => talkRef.t?.keepStaged(ch),
      onChange: changed,
    },
  });
  const talk = new Talk({ app, dir, gaze, onChange: changed });
  talkRef.t = talk;

  const people = () => dir.people();
  const isChar = (c) => !!c && app.characters.includes(c);

  /**
   * Before a new look (an explicit action, never a live re-aim): someone standing with the
   * target far behind turns on the spot first, so that head and chest have a natural share
   * left (no contortion); seated / lying people do not spin.
   */
  const TURN_FROM = 80 * Math.PI / 180, TURN_KEEP = 40 * Math.PI / 180;
  function faceToward(ch, target) {
    if (!isChar(ch) || !dir.isStanding(ch)) return;
    let T;
    if (target === 'camera') { app.camera.updateMatrixWorld(); T = new THREE.Vector3().setFromMatrixPosition(app.camera.matrixWorld); }
    else if (target?.root && target.bones) T = dir.pelvisWorld(target);
    else if (target?.prop) T = target.point ? new THREE.Vector3().copy(target.point) : new THREE.Box3().setFromObject(target.prop.root).getCenter(new THREE.Vector3());
    else if (target?.isVector3) T = target;
    if (!T) return;
    const P = dir.pelvisWorld(ch), d = new THREE.Vector3(T.x - P.x, 0, T.z - P.z);
    if (d.lengthSq() < 1e-4) return;
    const yaw = dir.yawBetween(dir.forward(ch), d);
    if (Math.abs(yaw) > TURN_FROM) dir.turnBody(ch, yaw - Math.sign(yaw) * TURN_KEEP, { label: 'guarda' });
  }

  // ------------------------------------------------------------------ actions (one undo step each)
  const actions = {
    /** a and b look into each other's eyes */
    linkPair(a, b, { body } = {}) {
      return dir.act('collega sguardi', () => {
        if (!isChar(a) || !isChar(b) || a === b) dir.fail('Servono due personaggi');
        dir.setPair(a, b);
        faceToward(a, b); faceToward(b, a);
        gaze.links.set(a.id, { who: a.id, to: { k: 'ch', id: b.id }, body: body || gaze.linkOf(a)?.body || 'chest' });
        gaze.links.set(b.id, { who: b.id, to: { k: 'ch', id: a.id }, body: body || gaze.linkOf(b)?.body || 'chest' });
        gaze.flush([a, b], { force: true });
        changed();
        return `${a.name} e ${b.name} si guardano`;
      });
    },
    /** ch looks at a target: character | 'camera' | point | {prop, point} */
    link(ch, target, { body, label = 'guarda' } = {}) {
      return dir.act(label, () => {
        if (!isChar(ch)) dir.fail('Personaggio non trovato');
        if (target === ch) dir.fail('Non può guardare sé stesso');
        faceToward(ch, target);
        if (!gaze.link(ch, target, { body })) dir.fail('Non c’è niente da guardare lì');
        if (target?.root && target.bones) dir.setPair(ch, target);
        return `${ch.name} guarda ${describeTarget(target)}`;
      });
    },
    /** everyone else (visible) looks at target */
    lookAll(target, { body } = {}) {
      return dir.act('tutti guardano', () => {
        if (!isChar(target)) dir.fail('Personaggio non trovato');
        const others = people().filter((c) => c !== target);
        if (!others.length) dir.fail('Serve un altro personaggio in scena');
        for (const c of others) faceToward(c, target);
        for (const c of others) gaze.links.set(c.id, { who: c.id, to: { k: 'ch', id: target.id }, body: body || gaze.linkOf(c)?.body || 'chest' });
        gaze.flush(others, { force: true });
        changed();
        return `Tutti guardano ${target.name}`;
      });
    },
    /** removes the links of the given characters (all with none given) */
    unlink(chars) {
      return dir.act('scollega sguardi', () => {
        const list = chars ? [].concat(chars).filter(isChar) : app.characters.slice();
        let n = 0;
        for (const c of list) if (gaze.unlink(c)) n++;
        if (!n) dir.fail('Nessuno sguardo collegato');
        changed();
        return n > 1 ? 'Sguardi scollegati' : 'Sguardo scollegato';
      });
    },
    setBody(chars, body) {
      return dir.act('sguardo: quanto si gira', () => { gaze.setBody([].concat(chars).filter(isChar), body); changed(); return true; });
    },
    /** a speaks to b (opts: {m, b, g, n, r, k, f, face}) */
    start(a, b, opts = {}) {
      return dir.act('battuta', () => {
        if (!isChar(a) || !isChar(b) || a === b) dir.fail('Servono due personaggi');
        dir.setPair(a, b);
        faceToward(a, b); faceToward(b, a);
        talk.start(a, b, opts);
        return `${a.name} parla con ${b.name}`;
      });
    },
    set(patch, label = 'battuta') {
      return dir.act(label, () => {
        if (!talk.state) dir.fail('Nessuna battuta in corso');
        talk.set(patch);
        return true;
      });
    },
    swap() {
      return dir.act('scambia battuta', () => {
        if (!talk.active()) dir.fail('Nessuna battuta da scambiare');
        talk.swap();
        dir.setPair(talk.speaker(), talk.listener());
        return `Ora parla ${talk.speaker().name}`;
      });
    },
    end() {
      return dir.act('fine battuta', () => { if (!talk.end()) dir.fail('Nessuna battuta in corso'); return true; });
    },
  };

  function describeTarget(t) {
    if (t === 'camera' || t === 'cam') return 'la camera';
    if (t?.root && t.bones) return t.name;
    if (t?.prop) return t.prop.label || t.prop.type?.label || 'l’oggetto';
    return 'quel punto';
  }

  // ------------------------------------------------------------------ "Guarda…" (character menu / panel)
  let armed = null;
  function disarm() {
    if (!armed) return;
    armed.off(); armed.popBack();
    armed = null;
    shell.hint('');
  }
  /** next tap in the scene: what ch should look at (a person, an object, a point) */
  function armPick(ch) {
    disarm();
    const off = app.addTapHandler(({ x, y }) => {
      const a = armed;
      if (!a) return false;
      const hit = app.posing?.surfaceAt?.(x, y);
      if (!hit) { haptic('warning'); shell.hint('Lì non c’è niente: tocca una persona, un oggetto o il pavimento', 2200); return true; }
      disarm();
      const owner = hit.owner;
      let target = null;
      if (owner?.character) target = owner.character === a.ch ? null : owner.character;
      else {
        const t = app.posing?.contacts?.targetOf?.(owner);
        const prop = t?.k === 'prop' ? app.props?.byId?.(t.id) : null;
        target = prop ? { prop, point: hit.point } : hit.point.clone();
      }
      if (!target) { haptic('warning'); shell.hint('Scegli qualcosa che non sia sé stesso', 1800); return true; }
      actions.link(a.ch, target).then((r) => { if (r) { haptic('success'); toast(r, { kind: 'ok', ms: 1600 }); } });
      return true;
    }, 100);
    const popBack = app.pushBackHandler(() => { if (!armed) return false; disarm(); shell.hint('Annullato', 1000); return true; });
    armed = { ch, off, popBack };
    shell.hint(`${ch.name}: tocca cosa deve guardare`);
    haptic('tick');
  }

  /** chooser at (x, y): who / what ch looks at */
  function chooseLook(ch, { x, y }) {
    const others = people().filter((c) => c !== ch);
    const cur = gaze.linkOf(ch);
    const items = others
      .map((c) => ({ c, d: dir.distance(ch, c) }))
      .sort((p, q) => p.d - q.d)
      .map(({ c, d }) => ({
        id: 'ch:' + c.id, label: c.name, icon: 'user', hint: 'a ' + dir.ui.meters(d), checkable: true,
        checked: cur?.to.k === 'ch' && cur.to.id === c.id, onClick: () => run(actions.link(ch, c)),
      }));
    items.push({ id: 'pick', label: 'Un oggetto o un punto', icon: 'tap', hint: 'Tocca nella scena', onClick: () => armPick(ch) });
    items.push({ id: 'cam', label: 'La camera', icon: 'camera', checkable: true, checked: cur?.to.k === 'cam', onClick: () => run(actions.link(ch, 'camera')) });
    if (cur) items.push({ id: 'free', label: 'Smetti di guardare', icon: 'eyeOff', onClick: () => run(actions.unlink(ch)) });
    stageMenu(items, { x, y, title: 'Guarda…', subtitle: ch.name, width: 272 });
  }
  const run = (p) => p.then((r) => { if (typeof r === 'string') toast(r, { kind: 'ok', ms: 1500 }); return r; });

  // ------------------------------------------------------------------ section
  dir.registerSection({
    id: 'dialogue', label: 'Dialogo', icon: 'dialogue', order: 10, title: 'Dialogo tra due personaggi',
    build(el, ctx) {
      ui = buildPanel(el);
      let offDraw = null;
      const draw = (g, project) => {
        const [a, b] = dir.pair();
        gaze.draw(g, project, (ch) => (ch === a ? COLORS.a : ch === b ? COLORS.b : COLORS.other));
        drawBubble(g, project);
      };
      return {
        onShow() { if (!offDraw) offDraw = dir.addOverlay(draw); ui.refresh(); },
        onHide() { offDraw?.(); offDraw = null; disarm(); },
        onPair() { ui.refresh(); },
        refresh() { ui.refresh(); },
      };
    },
    menu(ch, { x, y }) {
      return [
        {
          id: 'dir-talk', label: 'Parla con…', icon: 'dialogue', order: 10,
          onClick: async () => {
            const b = await dir.choosePartner(ch, { x, y, title: 'Parla con…' });
            if (!b) return;
            const r = await actions.start(ch, b);
            if (r) toast(r, { kind: 'ok', ms: 3000, action: { label: 'Regola', onClick: () => dir.openSection('dialogue') } });
          },
        },
        { id: 'dir-look', label: 'Guarda…', icon: 'eye', order: 20, onClick: () => chooseLook(ch, { x, y }) },
      ];
    },
  });

  /** a small speech bubble over the speaker's head (stage overlay only) */
  function drawBubble(g, project) {
    const s = talk.active() ? talk.speaker() : null;
    if (!s) return;
    const H = dir.headWorld(s);
    H.y += 0.2 * (s.root.scale.y || 1);
    const p = project(H);
    if (!p) return;
    g.save();
    g.fillStyle = 'rgba(255,255,255,.92)'; g.strokeStyle = 'rgba(30,30,40,.55)'; g.lineWidth = 1.2;
    g.beginPath(); g.ellipse(p.x, p.y, 14, 10, 0, 0, Math.PI * 2); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(p.x - 4, p.y + 8); g.lineTo(p.x - 7, p.y + 16); g.lineTo(p.x + 3, p.y + 9); g.closePath(); g.fill();
    g.fillStyle = '#3b3550';
    for (const dx of [-5, 0, 5]) { g.beginPath(); g.arc(p.x + dx, p.y, 1.6, 0, Math.PI * 2); g.fill(); }
    g.restore();
  }

  // ------------------------------------------------------------------ panel
  function buildPanel(el) {
    el.classList.add('pv-dir-dialogue');
    // --- Sguardi
    const links = h('div', { class: 'pv-dir-dialogue-links', role: 'list', 'aria-label': 'Sguardi collegati' });
    const linkBtn = button({ label: 'Collega sguardi', icon: 'eye', variant: 'primary', onClick: () => onLinkPair() });
    const lookBtn = button({ label: 'Guarda…', icon: 'target', onClick: (e) => { const [a] = dir.pair(); if (a) chooseLook(a, centerOf(e.currentTarget)); } });
    const allBtn = button({ label: 'Tutti guardano', icon: 'people', onClick: () => onLookAll() });
    const bodySeg = segmented({ options: BODY_OPTS, value: 'chest', onChange: (v) => onBody(v) });
    const gazeCard = h('div', { class: 'pv-dir-dialogue-card' },
      h('div', { class: 'pv-dir-dialogue-head' }, icon('eye', 18), h('span', {}, 'Sguardi')),
      links,
      h('div', { class: 'pv-dir-dialogue-btns' }, linkBtn, lookBtn),
      allBtn,
      h('div', { class: 'pv-dir-dialogue-label' }, 'Si gira con'),
      bodySeg);

    // --- Battuta
    const startBox = h('div', { class: 'pv-dir-dialogue-start' });
    const roles = h('div', { class: 'pv-dir-dialogue-roles' });
    const facesRow = h('div', { class: 'pv-dir-dialogue-faces', role: 'listbox', 'aria-label': 'Espressione di chi parla' });
    const faceBtns = new Map();
    for (const f of SPEAK_FACES) {
      const b = h('button', { type: 'button', class: 'pv-dir-dialogue-face', role: 'option', title: f.label },
        h('img', { src: faceIconURL(f.id), alt: '' }), h('span', {}, f.label));
      b.addEventListener('click', () => { haptic('tick'); edit({ face: f.id }, 'espressione'); });
      faceBtns.set(f.id, b); facesRow.appendChild(b);
    }
    const mouthSeg = segmented({ options: MOUTHS.map((m) => ({ value: m.id, label: m.label })), value: 'A', onChange: (v) => edit({ m: v }, 'bocca') });
    mouthSeg.classList.add('pv-dir-dialogue-mouth');
    const browSeg = segmented({ options: BROW_CHOICES.map((b) => ({ value: b.id, label: b.label })), value: 'auto', onChange: (v) => edit({ b: v }, 'sopracciglia') });
    browSeg.classList.add('pv-dir-dialogue-brows');
    const gestRow = h('div', { class: 'pv-dir-dialogue-chips', role: 'listbox', 'aria-label': 'Gesto' });
    const gestBtns = new Map();
    for (const g of GESTURES) {
      const b = h('button', { type: 'button', class: 'pv-chip', role: 'option' }, g.label);
      b.addEventListener('click', () => { haptic('tick'); edit({ g: g.id }, 'gesto'); });
      gestBtns.set(g.id, b); gestRow.appendChild(b);
    }
    const countSeg = segmented({ options: [1, 2, 3].map((n) => ({ value: n, label: String(n) })), value: 2, onChange: (v) => edit({ n: +v }, 'gesto') });
    countSeg.classList.add('pv-dir-dialogue-count');
    const countRow = h('div', { class: 'pv-dir-dialogue-countrow' }, h('span', {}, 'Dita'), countSeg);
    const reactRow = h('div', { class: 'pv-dir-dialogue-faces', role: 'listbox', 'aria-label': 'Reazione di chi ascolta' });
    const reactBtns = new Map();
    for (const r of REACTIONS) {
      const b = h('button', { type: 'button', class: 'pv-dir-dialogue-face', role: 'option', title: r.label },
        h('img', { src: faceIconURL(r.face || 'attentive'), alt: '' }), h('span', {}, r.label));
      b.addEventListener('click', () => { haptic('tick'); edit({ r: r.id }, 'reazione'); });
      reactBtns.set(r.id, b); reactRow.appendChild(b);
    }
    let raf = 0, liveK = null;
    const intensity = slider({
      label: 'Intensità', min: 0, max: 1, step: 0.05, value: 1, defaultValue: 1, format: (v) => Math.round(v * 100) + '%',
      onInput: (v) => {
        liveK = v;
        if (raf) return;
        raf = requestAnimationFrame(() => { raf = 0; if (liveK !== null && talk.state) dir.step('intensità', () => talk.set({ k: liveK }), { commit: false }); });
      },
      onChange: (v) => { liveK = null; if (raf) { cancelAnimationFrame(raf); raf = 0; } edit({ k: v }, 'intensità'); },
    });
    const faceOnly = toggle({ label: 'Applica solo al viso', value: false, onChange: (v) => edit({ f: v }, 'solo viso') });
    const endBtn = button({ label: 'Fine battuta', icon: 'close', variant: 'ghost', small: true, onClick: () => { haptic('tick'); run(actions.end()); } });
    const speakBox = h('div', { class: 'pv-dir-dialogue-role a' },
      h('div', { class: 'pv-dir-dialogue-sub' }, h('span', { class: 'pv-dir-dot' }), h('b', { class: 'who' }), h('small', {}, 'parla')),
      h('div', { class: 'pv-dir-dialogue-label' }, 'Espressione'), facesRow,
      h('div', { class: 'pv-dir-dialogue-label' }, 'Bocca'), mouthSeg,
      h('div', { class: 'pv-dir-dialogue-label' }, 'Sopracciglia'), browSeg,
      h('div', { class: 'pv-dir-dialogue-label' }, 'Gesto verso chi ascolta'), gestRow, countRow);
    const listenBox = h('div', { class: 'pv-dir-dialogue-role b' },
      h('div', { class: 'pv-dir-dialogue-sub' }, h('span', { class: 'pv-dir-dot' }), h('b', { class: 'who' }), h('small', {}, 'ascolta')),
      h('div', { class: 'pv-dir-dialogue-label' }, 'Reazione'), reactRow);
    const swapBtn = button({ label: 'Scambia battuta', icon: 'swap', variant: 'primary', onClick: () => { haptic('tick'); run(actions.swap()); } });
    const talkBody = h('div', { class: 'pv-dir-dialogue-talk' },
      h('div', { class: 'pv-dir-dialogue-swaprow' }, roles, swapBtn), speakBox, listenBox, intensity, faceOnly, h('div', { class: 'pv-dir-dialogue-end' }, endBtn));
    const talkCard = h('div', { class: 'pv-dir-dialogue-card' },
      h('div', { class: 'pv-dir-dialogue-head' }, icon('dialogue', 18), h('span', {}, 'Battuta')),
      startBox, talkBody);

    el.append(gazeCard, talkCard);

    const centerOf = (n) => { const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 6 }; };

    function onLinkPair() {
      const [a, b] = dir.pair();
      if (!a || !b) { toast('Serve un altro personaggio in scena', { kind: 'info' }); return; }
      haptic('tick');
      if (gaze.mutual(a, b)) run(actions.unlink([a, b]));
      else run(actions.linkPair(a, b, { body: bodySeg.dataset.v || undefined }));
    }
    function onLookAll() {
      const s = talk.active() ? talk.speaker() : dir.pair()[0];
      if (!s) return;
      haptic('tick');
      run(actions.lookAll(s, { body: bodySeg.dataset.v || undefined }));
    }
    function onBody(v) {
      bodySeg.dataset.v = v;
      const [a, b] = dir.pair();
      const list = [a, b, ...people()].filter((c, i, arr) => c && arr.indexOf(c) === i && gaze.linkOf(c));
      if (list.length) actions.setBody(list, v);
    }
    /** a talk edit: starts the talk with the pair when there is none */
    function edit(patch, label) {
      if (!talk.state || !talk.active()) {
        const [a, b] = dir.pair();
        if (!a || !b) { toast('Serve un altro personaggio in scena', { kind: 'info' }); return; }
        actions.start(a, b, patch);
        return;
      }
      actions.set(patch, label);
    }

    function renderLinks() {
      links.replaceChildren();
      const seen = new Set();
      const rows = [];
      for (const l of gaze.links.values()) {
        const ch = dir.byId(l.who);
        if (!ch || seen.has(ch.id)) continue;
        const t = gaze.targetChar(l);
        if (t && gaze.mutual(ch, t)) { seen.add(t.id); rows.push({ text: `${ch.name} ⇄ ${t.name}`, chars: [ch, t], body: l.body }); }
        else rows.push({ text: `${ch.name} → ${t ? t.name : l.to.k === 'cam' ? 'camera' : l.to.k === 'prop' ? 'oggetto' : 'punto'}`, chars: [ch], body: l.body });
        seen.add(ch.id);
      }
      if (!rows.length) { links.appendChild(h('div', { class: 'pv-dir-dialogue-none' }, 'Nessuno sguardo collegato')); return; }
      for (const r of rows) {
        const x = h('button', { type: 'button', class: 'pv-dir-dialogue-x', title: 'Scollega', 'aria-label': 'Scollega ' + r.text }, icon('close', 16));
        x.addEventListener('click', () => { haptic('tick'); run(actions.unlink(r.chars)); });
        links.appendChild(h('div', { class: 'pv-dir-dialogue-link', role: 'listitem' }, icon('eye', 16), h('span', { class: 'txt' }, r.text),
          h('small', {}, BODY_OPTS.find((o) => o.value === r.body)?.label || ''), x));
      }
    }

    function refresh() {
      const [a, b] = dir.pair();
      renderLinks();
      const linked = a && b && gaze.mutual(a, b);
      linkBtn.querySelector('span').textContent = linked ? 'Scollega' : 'Collega sguardi';
      linkBtn.classList.toggle('primary', !linked);
      linkBtn.disabled = !a || !b;
      const n = people().length;
      allBtn.style.display = n >= 3 ? '' : 'none';
      const focus = talk.active() ? talk.speaker() : a;
      allBtn.querySelector('span').textContent = focus ? `Tutti guardano ${focus.name}` : 'Tutti guardano';
      const la = (a && gaze.linkOf(a)) || (b && gaze.linkOf(b));
      if (la) { bodySeg.setValue(la.body); bodySeg.dataset.v = la.body; } else bodySeg.setValue(bodySeg.dataset.v || 'chest');
      // talk
      const st = talk.active() ? talk.state : null;
      startBox.replaceChildren();
      talkBody.style.display = st ? '' : 'none';
      startBox.style.display = st ? 'none' : '';
      if (!st) {
        startBox.append(h('p', {}, 'Chi parla e chi ascolta: bocca, sopracciglia, un gesto verso l’altro e la sua reazione. Si guardano negli occhi.'));
        const go = button({ label: a && b ? `Fai parlare ${a.name}` : 'Fai parlare', icon: 'dialogue', variant: 'primary', onClick: () => { haptic('tick'); if (a && b) run(actions.start(a, b)); } });
        go.disabled = !a || !b;
        startBox.append(go);
        if (a && b) startBox.append(h('small', { class: 'pv-dir-dialogue-hint' }, `${a.name} parla, ${b.name} ascolta`));
        return;
      }
      const s = talk.speaker(), l = talk.listener();
      roles.replaceChildren(
        h('span', { class: 'r a' }, h('span', { class: 'pv-dir-dot' }), s.name),
        h('span', { class: 'arrow' }, '→'),
        h('span', { class: 'r b' }, h('span', { class: 'pv-dir-dot' }), l.name));
      speakBox.querySelector('.who').textContent = s.name;
      listenBox.querySelector('.who').textContent = l.name;
      const fp = app.face?.state(s)?.preset;
      for (const [id, btn] of faceBtns) btn.classList.toggle('active', id === fp);
      mouthSeg.setValue(st.m);
      browSeg.setValue(st.b);
      for (const [id, btn] of gestBtns) btn.classList.toggle('active', id === st.g);
      countRow.style.display = st.g === 'count' ? '' : 'none';
      countSeg.setValue(st.n);
      for (const [id, btn] of reactBtns) btn.classList.toggle('active', id === st.r);
      if (liveK === null) intensity.setValue(st.k);
      faceOnly.setValue(st.f);
      for (const n2 of [gestRow]) n2.classList.toggle('off', st.f);
    }
    let rq = 0;
    return { refresh() { if (!rq) rq = requestAnimationFrame(() => { rq = 0; try { refresh(); } catch (e) { console.warn('[dialogue] refresh', e); } }); } };
  }

  // ------------------------------------------------------------------ state
  dir.registerState('dialogue', {
    save() {
      const g = gaze.save(), t = talk.save();
      const empty = !g.links.length && !Object.keys(g.staged).length && !t.talk && !Object.keys(t.arms).length;
      const prefsDefault = JSON.stringify(t.prefs) === JSON.stringify({ m: 'A', b: 'auto', g: 'open', n: 2, r: 'listen', k: 1, f: false });
      if (empty && prefsDefault) return undefined;
      return { v: 1, ...g, ...t };
    },
    load(s) {
      const d = s && s.v === 1 ? s : null;
      talk.load(d);
      gaze.load(d);
      disarm();
      changed();
    },
  });

  // ------------------------------------------------------------------ voice
  registerDialogueVoice(dir, { gaze, talk, actions, SPEAK_FACE_BY_ID, REACTION_BY_ID, GESTURE_BY_ID });

  // ------------------------------------------------------------------ public API (app.direction.dialogue)
  dir.dialogue = {
    /** who speaks in the current talk (null without one) — e.g. "primo piano di chi parla" */
    speaker: () => (talk.active() ? talk.speaker() : null),
    listener: () => (talk.active() ? talk.listener() : null),
    /** a copy of the talk {speaker, listener, mouth, brows, gesture, count, reaction, intensity, faceOnly} | null */
    talk() {
      const st = talk.active() ? talk.state : null;
      return st ? { speaker: talk.speaker(), listener: talk.listener(), mouth: st.m, brows: st.b, gesture: st.g, count: st.n, reaction: st.r, intensity: st.k, faceOnly: st.f } : null;
    },
    /** gaze links [{who, target: character | null, kind: 'ch'|'prop'|'pt'|'cam', body}] */
    links: () => [...gaze.links.values()].map((l) => ({ who: dir.byId(l.who), target: gaze.targetChar(l), kind: l.to.k, body: l.body })).filter((l) => l.who),
    linkOf: (ch) => gaze.linkOf(ch),
    /** world point ch's link looks at (null without a link) */
    lookPoint: (ch) => { const l = gaze.linkOf(ch); return l ? gaze.target(l) : null; },
    ...actions,
  };
}
