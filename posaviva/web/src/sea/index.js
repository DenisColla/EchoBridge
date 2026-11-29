// Entry point of the "sea" module (Mare). See posaviva/ARCHITECTURE.md "Sea".
//
// The sea itself is a family of landscape presets (Paesaggi › Mare: Mare aperto, Ponte del
// veliero, Barca a remi, Fondale) whose environment layer builds a Gerstner ocean
// (ocean.js) with the underwater look; this module adds the prop types (ship deck, helm,
// rowboat, life ring, kelp, corals…), floating, swimming, the helm / oars actions and the
// voice commands.
//
// app.sea = {
//   states, active, state, underwater, level,
//   heightAt(x, z), normalAt(x, z), inWater(ch),
//   setState('calmo'|'mosso'|'tempesta') -> Promise<bool>   (one step 'mare')
//   float(target) -> Promise<bool>        a prop on the waves / a character at the waterline
//   swim(ch, 'swim'|'float_back'|'tread'|'dive') -> Promise<bool>
//   grabHelm(ch, helm?) / releaseHelm(ch) / takeOars(ch, boat?) -> Promise<string|false>
//   dive(on = true)  camera below / above the surface (view only)
// }
import * as THREE from 'three';
import { registerPropTypes, registerPropRoles } from '../props/catalog.js';
import { applyPosePreset, presetMark, seatMark } from '../pose/library.js';
import { SEA_TYPES, SEA_ROLES, SEA_CATEGORY, HELM, ROWBOAT, oarPoints, rowerX } from './types.js';
import { SEA_STATES, canonSea } from './waves.js';

const WATER_POSES = { swim: 'Nuota', float_back: 'Galleggia', tread: 'Sta a galla', dive: 'Si immerge' };
/** Other floating prop types (landscape boats: origin on the waterline). */
const FLOAT_EXTRA = { ls_barca: { draft: 0 } };
const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _UP = new THREE.Vector3(0, 1, 0);
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’`]/g, '\'').trim();

export function create(app, shell) {
  void shell;
  registerPropRoles(SEA_ROLES);
  registerPropTypes(SEA_TYPES, [SEA_CATEGORY]);

  const L = () => app.landscapes;
  const ocean = () => (L()?.env?.ocean?.active ? L().env.ocean : null);
  const fail = (msg) => { if (app.objectActions?.fail) app.objectActions.fail(msg); throw new Error(msg); };
  const visible = () => app.characters.filter((c) => c.root.visible);
  const boneY = (ch, name) => { const b = ch.boneByName?.get(name); if (!b) return ch.root.position.y; b.updateWorldMatrix(true, false); return b.getWorldPosition(_v).y; };
  const floatOf = (p) => p.type.float || FLOAT_EXTRA[p.type.id] || null;
  const placed = (ch) => { ch.root.updateMatrixWorld(true); ch.dispatchEvent({ type: 'placement' }); app.dispatchEvent({ type: 'placement', character: ch }); };

  /** Is the character in the open water (sea with a surface ground, not on a deck / in a hull)? */
  function inWater(ch) {
    const oc = ocean();
    if (!oc) return false;
    const { x, z } = ch.root.position;
    if (oc.cfg.ground === 'seabed') return true;
    if (!oc.overWater(x, z)) return false;
    return L().heightAt(x, z) <= oc.heightAt(x, z) + 0.02;
  }

  /** Puts a character in the water at the right depth for its pose (no undo step of its own). */
  function placeInWater(ch) {
    const oc = ocean();
    if (!oc || !inWater(ch)) return false;
    ch.root.updateMatrixWorld(true);
    const { x, z } = ch.root.position, surf = oc.heightAt(x, z), mark = presetMark(ch);
    let dy = 0;
    if (oc.cfg.ground === 'seabed') {
      // on the sea floor: swimmers stay off the sand, standing characters stand on it
      if (!WATER_POSES[mark] || mark === 'tread') return false;
      const floor = L().env.terrain.heightAt(x, z), hips = boneY(ch, 'root');
      dy = Math.max(0, floor + 0.75 - hips);
      dy = Math.min(dy, surf - 0.3 - hips);
    } else if (mark === 'swim') dy = surf - 0.12 - boneY(ch, 'root');
    else if (mark === 'float_back') dy = surf - 0.06 - boneY(ch, 'root');
    else if (mark === 'dive') dy = surf - 1.4 - boneY(ch, 'root');
    else dy = surf + 0.04 - boneY(ch, 'head');
    if (Math.abs(dy) < 1e-4) return false;
    ch.root.position.y += dy;
    placed(ch);
    return true;
  }

  /** Puts a floating prop on the waves (waterline at its draft, tilted on the wave). */
  function floatProp(p) {
    const oc = ocean(), f = floatOf(p);
    if (!oc || !f || f.fixed || p.hold) return false;
    const { x, z } = p.root.position;
    if (oc.cfg.ground !== 'surface' || !oc.overWater(x, z)) return false;
    const yaw = p.root.rotation.y;
    oc.normalAt(x, z, _n);
    _n.lerp(_UP, 0.2).normalize();
    _q.setFromUnitVectors(_UP, _n).multiply(_q2.setFromAxisAngle(_UP, yaw));
    const e = new THREE.Euler().setFromQuaternion(_q, 'YXZ');
    p.setFree([x, oc.heightAt(x, z) - f.draft * (p.scale || 1), z], [e.x, e.y, e.z]);
    app.props?._changed?.(p);
    return true;
  }

  /** After the sea changed (new landscape, sea state, saved landscape): floating things follow. */
  function refloat(what) {
    const oc = ocean();
    if (!oc) return;
    for (const ch of visible()) placeInWater(ch);
    if (what !== 'atmosphere' || oc.cfg.ground !== 'surface') return;
    for (const p of app.props?.props || []) {
      const f = floatOf(p);
      if (!f || f.fixed || p.hold) continue;
      const { x, y, z } = p.root.position;
      if (Math.abs(y - oc.heightAt(x, z)) < 3.5) floatProp(p);
    }
  }
  const wireLandscapes = () => {
    if (!L() || L()._seaWired) return;
    L()._seaWired = true;
    L().addEventListener('beforecommit', (e) => refloat(e.what));
  };
  wireLandscapes();
  app.addEventListener('ready', wireLandscapes);

  // ---------------------------------------------------------------- swimming poses
  const lastMark = new WeakMap();
  function onPose(ch) {
    const m = presetMark(ch);
    if (m === lastMark.get(ch)) return;
    lastMark.set(ch, m);
    if (WATER_POSES[m]) placeInWater(ch);
  }

  // ---------------------------------------------------------------- buoyancy (hair, loose clothes)
  function setBuoyancy(ch, hair, cloth) {
    if ((ch.buoyancy || 0) === hair && (ch._seaCloth || 0) === cloth) return false;
    ch.buoyancy = hair;
    ch._seaCloth = cloth;
    const st = app.clothing?.manager?.states?.get(ch);
    if (st) for (const g of st.garments) if (g.runtime) g.runtime.float = cloth;
    ch.dispatchEvent({ type: 'pose', reason: 'buoyancy' });
    return true;
  }
  function updateBuoyancy() {
    const oc = ocean();
    let changed = false;
    for (const ch of app.characters) {
      let hair = 0, cloth = 0;
      if (oc && ch.root.visible) {
        const { x, z } = ch.root.position, surf = oc.heightAt(x, z);
        if (oc.cfg.ground === 'seabed' || oc.overWater(x, z)) {
          if (boneY(ch, 'head') < surf - 0.08) hair = 1;
          if (boneY(ch, 'root') < surf - 0.1) cloth = 1;
        }
      }
      changed = setBuoyancy(ch, hair, cloth) || changed;
    }
    if (changed && oc?.under) oc.refreshBubbles();
  }
  let lastCheck = 0;
  app.addRenderHook(() => {
    const now = performance.now();
    if (now - lastCheck < 350) return false;
    lastCheck = now;
    if (!ocean() && !app.characters.some((c) => c.buoyancy)) return false;
    try { updateBuoyancy(); } catch (e) { console.warn('[sea] buoyancy', e); }
    return false;
  });

  // ---------------------------------------------------------------- helm / oars
  const P = () => (app.posing?.pinTo ? app.posing : null);
  const groundAt = (x, z) => { const y = app.city?.groundY ? app.city.groundY(x, z) : app.props?.floorAt?.(x, z); return Number.isFinite(y) ? y : 0; };
  const propsOf = (id) => (app.props?.props || []).filter((p) => p.type.id === id && p.root.visible && !p.hold);
  const nearest = (list, ch) => list.reduce((a, b) => (!a || b.root.position.distanceTo(ch.root.position) < a.root.position.distanceTo(ch.root.position) ? b : a), null);
  const standUp = (ch) => {
    const m = presetMark(ch) || '';
    if (seatMark(ch) > 0 || /^(sit_|lie_|kneel|crouch|all_fours|lean_)/.test(m) || WATER_POSES[m]) applyPosePreset(ch, 'relaxed');
  };
  const releaseAll = (ch) => { const pp = P(); if (!pp) return; for (const c of pp.pins(ch) || []) pp.unpin(ch, c.effector, { commit: false }); };

  function grabHelm(ch, helm = null) {
    const pp = P();
    if (!pp) fail('La posa non è pronta');
    helm = helm || nearest(propsOf('sea_timone'), ch);
    if (!helm) fail('Nella scena non c’è un timone');
    releaseAll(ch);
    standUp(ch);
    helm.root.updateMatrixWorld(true);
    const M = helm.root.matrixWorld;
    const hub = new THREE.Vector3(0, HELM.hubY, HELM.z).applyMatrix4(M);
    const stand = new THREE.Vector3(0, 0, HELM.z + 0.5).applyMatrix4(M);
    ch.root.position.set(stand.x, groundAt(stand.x, stand.z), stand.z);
    ch.root.rotation.y = Math.atan2(hub.x - stand.x, hub.z - stand.z);
    placed(ch);
    // hands on the rim at "ten to two" on the spokes nearest to it
    const turn = (helm.params.turn || 0) * Math.PI / 180, step = (Math.PI * 2) / HELM.spokes;
    const spokeNear = (a) => turn + Math.round((a - turn) / step) * step;
    const nW = new THREE.Vector3(0, 0, 1).transformDirection(M);
    const grips = { 'hand.L': spokeNear((150 * Math.PI) / 180), 'hand.R': spokeNear((30 * Math.PI) / 180) };
    for (const [eff, a] of Object.entries(grips)) {
      const pt = new THREE.Vector3(Math.cos(a) * HELM.R * 0.97, HELM.hubY + Math.sin(a) * HELM.R * 0.97, HELM.z + 0.02).applyMatrix4(M);
      pp.pinTo(ch, eff, pt, nW, { target: { prop: helm }, commit: false });
    }
    pp.handShape(ch, 'both', 'afferra', { commit: false });
    return `${ch.name || 'Il personaggio'} prende il timone`;
  }
  function releaseHelm(ch) {
    const pp = P();
    if (!pp) fail('La posa non è pronta');
    const pins = (pp.pins(ch) || []).filter((c) => c.target?.prop?.type?.id === 'sea_timone' || /^hand/.test(c.effector));
    if (!pins.length) fail('Non tiene il timone');
    for (const c of pins) pp.unpin(ch, c.effector, { commit: false });
    pp.handShape(ch, 'both', 'rilassata', { commit: false });
    return `${ch.name || 'Il personaggio'} lascia il timone`;
  }
  function takeOars(ch, boat = null) {
    const pp = P();
    if (!pp) fail('La posa non è pronta');
    boat = boat || nearest(propsOf('sea_barca'), ch);
    if (!boat) fail('Nella scena non c’è una barca a remi');
    if (boat.params.oars === 'nessuno') app.props.setParams(boat, { oars: 'acqua' });
    releaseAll(ch);
    boat.root.updateMatrixWorld(true);
    const M = boat.root.matrixWorld;
    const seat = new THREE.Vector3(rowerX(boat.params.length) + 0.05, 0, 0).applyMatrix4(M);
    const stern = new THREE.Vector3(-1, 0, 0).transformDirection(M);
    ch.root.position.copy(seat);
    ch.root.rotation.y = Math.atan2(stern.x, stern.z);
    placed(ch);
    applyPosePreset(ch, 'sit_chair', { seat: ROWBOAT.seatY * (boat.scale || 1) });
    placed(ch);
    for (const o of oarPoints(boat.params)) {
      const pt = new THREE.Vector3(...o.handle).applyMatrix4(M);
      pp.pinTo(ch, o.side === 'L' ? 'hand.L' : 'hand.R', pt, _UP, { target: { prop: boat }, commit: false });
    }
    pp.handShape(ch, 'both', 'afferra', { commit: false });
    return `${ch.name || 'Il personaggio'} prende i remi`;
  }

  // ---------------------------------------------------------------- swim / float / state / camera
  function swimNow(ch, kind) {
    if (!WATER_POSES[kind]) fail('Posa in acqua sconosciuta');
    releaseAll(ch);
    applyPosePreset(ch, kind);
    lastMark.set(ch, kind);
    placeInWater(ch);
    return `${ch.name || 'Il personaggio'}: ${WATER_POSES[kind].toLowerCase()}`;
  }
  async function step(label, fn) {
    if (app.objectActions?.runStep) return app.objectActions.runStep(label, fn);
    try { return (await app.history.batch(label, fn)) || true; } catch (e) { console.warn('[sea]', e); return false; }
  }
  async function setState(id) {
    const s = canonSea(id);
    if (!s) return false;
    if (!ocean()) {
      const r = await L()?.generate({ preset: 'mare_aperto', sea: s });
      return !!r;
    }
    if (ocean().field.state === s && L().current?.resolved?.sea === s) return true;
    return L().setAtmosphere({ sea: s });
  }
  function dive(on = true) {
    const oc = ocean();
    if (!oc) return false;
    const cam = app.camera.position, t = app.controls.target;
    const surf = oc.heightAt(cam.x, cam.z);
    const dy = on ? Math.min(0, surf - 1.2 - cam.y) : Math.max(0, surf + 1.6 - cam.y);
    cam.y += dy; t.y += dy;
    app.controls.update();
    app.invalidate();
    return true;
  }

  // ---------------------------------------------------------------- long-press menu + voice
  const isProp = (t) => t && t.kind === 'prop';
  const provider = {
    items(t, ch) {
      if (!isProp(t)) return [];
      const p = t.obj, id = p.type.id, out = [];
      if (ch && id === 'sea_timone') {
        const holds = P()?.pins(ch)?.some((c) => c.target?.prop === p);
        out.push(holds ? { id: 'helm-off', label: 'Lascia il timone', icon: 'hand', run: () => releaseHelm(ch) } : { id: 'helm', label: 'Prendi il timone', icon: 'hand', hint: 'Mani sulle maniglie', run: () => grabHelm(ch, p) });
      }
      if (ch && id === 'sea_barca') out.push({ id: 'oars', label: 'Prendi i remi', icon: 'body', hint: 'Seduto al centro, mani sui remi', run: () => takeOars(ch, p) });
      const f = floatOf(p), oc = ocean();
      if (f && !f.fixed && oc && oc.cfg.ground === 'surface' && oc.overWater(p.root.position.x, p.root.position.z)) out.push({ id: 'float', label: 'Galleggia sulle onde', icon: 'landscape', actor: false, run: () => { if (!floatProp(p)) fail('Non è sull’acqua'); return 'Galleggia'; } });
      return out;
    },
    voiceMatch(s) {
      if (/(,|\be poi\b|\bpoi\b)/.test(s)) return null;
      const sea = /\bmare\b/.test(s) ? canonSea(s.replace(/\bmare\b/g, '')) : /\b(tempesta|burrasca)\b/.test(s) && !/\b(paesaggio|citta|bosco)\b/.test(s) ? 'tempesta' : null;
      if (sea && /\b(mare|tempesta|burrasca)\b/.test(s) && !/\b(nave|veliero|barca|spiaggia|fondale|sott'?acqua)\b/.test(s)) return { op: 'state', sea };
      const people = findPeople(s);
      const ch = people[0] || app.selection.character || visible()[0] || null;
      if (/\btimone\b/.test(s)) {
        if (/\b(lascia|lasciare|molla|mollare)\b/.test(s)) return { op: 'helmOff', ch };
        if (/\b(prend|afferr|tien|guid|manovr|al timone)/.test(s)) return { op: 'helm', ch };
      }
      if (/\b(rema|remare|remano|remi)\b/.test(s) && /\b(rema|remare|remano|prend|afferr|usa)/.test(s)) return { op: 'oars', ch };
      if (/\bsott'?\s?acqua\b/.test(s) && /\b(camera|vista|inquadratura|vai|scendi|immergi la)\b/.test(s)) return { op: 'dive', on: true };
      if (/\b(torna|risali|esci)\b.*\b(in superficie|sopra l'acqua|dall'acqua)\b/.test(s)) return { op: 'dive', on: false };
      const kind = /\b(si immerge|immergiti|immergersi|si tuffa|tuffati|tuffarsi|va sotto|scende sott)/.test(s) ? 'dive'
        : /\b(galleggia|galleggiare|galleggiano|a pancia in su|fa il morto|fare il morto)\b/.test(s) ? 'float_back'
          : /\b(sta a galla|stare a galla|resta a galla)\b/.test(s) ? 'tread'
            : /\b(nuota|nuotare|nuotano|fa una nuotata|a stile libero)\b/.test(s) ? 'swim' : null;
      if (kind && ch && ocean()) return { op: 'swim', kind, chars: people.length ? people : [ch] };
      // a sea scene ("una nave in mezzo al mare in tempesta", "un fondale sott'acqua"): the Mare presets
      if (/(in mezzo al mare|in alto mare|mare aperto|al largo|in mare\b|sul ponte|su (una|un) (nave|veliero|galeone)|\bveliero\b|\bgaleone\b|\bfondale\b|sott'?\s?acqua|fondo del mare)/.test(s) && !/\b(metti|aggiungi)\s+(un|una|il|la)\s+(timone|salvagente|barile|ancora|alga|alghe|corallo|cima)\b/.test(s)) {
        const preset = /(fondale|sott'?\s?acqua|fondo del mare)/.test(s) ? 'sottacqua' : /\b(nave|veliero|galeone|ponte|pirat)/.test(s) ? 'veliero' : /\b(barca|remi|scialuppa|canotto)\b/.test(s) ? 'barca_remi' : 'mare_aperto';
        return { op: 'scene', preset, sea: canonSea(s.replace(/\bmare\b/g, '')), place: s };
      }
      return null;
    },
    voiceRun(m) {
      switch (m.op) {
        case 'state': return setState(m.sea).then((ok) => (ok ? `Mare ${SEA_STATES.find((x) => x.id === m.sea).label.toLowerCase()}` : false));
        case 'helm': if (!m.ch) fail('Aggiungi un personaggio'); return grabHelm(m.ch);
        case 'helmOff': if (!m.ch) fail('Aggiungi un personaggio'); return releaseHelm(m.ch);
        case 'oars': if (!m.ch) fail('Aggiungi un personaggio'); return takeOars(m.ch);
        case 'dive': if (!dive(m.on)) fail('Nella scena non c’è il mare'); return m.on ? 'Sott’acqua' : 'In superficie';
        case 'swim': return m.chars.map((c) => swimNow(c, m.kind)).join(', ');
        case 'scene': return L()?.generate({ preset: m.preset, place: m.place, ...(m.sea ? { sea: m.sea } : {}) }).then((r) => (r ? `Paesaggio: ${L().presets.find((x) => x.id === m.preset)?.label || 'mare'}` : false));
        default: return false;
      }
    },
  };
  function findPeople(s) {
    const out = [];
    for (const c of app.characters) { const n = norm(c.name); if (n && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(s)) out.push(c); }
    if (/\b(tutti|entrambi|tutte|insieme)\b/.test(s)) return visible();
    return out;
  }
  const wireActions = () => { if (app.objectActions?.registerProvider && !app.objectActions._seaWired) { app.objectActions._seaWired = true; app.objectActions.registerProvider(provider); } };
  wireActions();
  app.addEventListener('ready', wireActions);

  const api = {
    states: SEA_STATES,
    get active() { return !!ocean(); },
    get state() { return ocean()?.field?.state || null; },
    get underwater() { return !!ocean()?.under; },
    get level() { return ocean()?.level ?? null; },
    heightAt: (x, z) => (ocean() ? ocean().heightAt(x, z) : null),
    normalAt: (x, z, out) => (ocean() ? ocean().normalAt(x, z, out) : null),
    inWater,
    setState,
    float: (target) => step('galleggia', () => { const ok = target?.root && target.boneByName ? placeInWater(target) : floatProp(target?.obj || target); if (!ok) fail('Non è sull’acqua'); return 'Galleggia'; }),
    swim: (ch, kind = 'swim') => step(WATER_POSES[kind]?.toLowerCase() || 'nuota', () => swimNow(ch, kind)),
    grabHelm: (ch, helm) => step('prendi il timone', () => grabHelm(ch, helm)),
    releaseHelm: (ch) => step('lascia il timone', () => releaseHelm(ch)),
    takeOars: (ch, boat) => step('prendi i remi', () => takeOars(ch, boat)),
    dive,
    voiceMatch: (text) => provider.voiceMatch(norm(text)),
    _updateBuoyancy: updateBuoyancy,
  };
  app.sea = api;

  return {
    onCharacterAdded(ch) {
      const fn = () => onPose(ch);
      ch._seaPose = fn;
      lastMark.set(ch, presetMark(ch));
      ch.addEventListener('pose', fn);
    },
    onCharacterRemoved(ch) { if (ch._seaPose) ch.removeEventListener('pose', ch._seaPose); },
    deserializeCharacter(ch) { lastMark.set(ch, presetMark(ch)); },
  };
}
