// Disambiguation (H30): when a command names something that matches several things of the
// scene and none of them is selected ("lui" with two men, "la sedia" with two chairs), or a
// tap lands where two characters overlap, a quick chooser lists the candidates instead of
// guessing. The choice is written into the plan's target (by id) before it runs.
import * as THREE from 'three';
import { stageMenu, haptic } from '../ui/kit.js';

const KINDS = new Set(['character', 'prop', 'animal', 'it', 'selected']);
const CREATES = new Set(['addCharacter', 'addAnimal', 'addProp', 'addRoom', 'landscape', 'project']);
const _v = new THREE.Vector3(), _box = new THREE.Box3();

/** targets (objects with a `kind`) inside an action, max depth 3 */
function targetsOf(a, out = [], depth = 0) {
  if (!a || typeof a !== 'object' || depth > 3) return out;
  if (typeof a.kind === 'string' && KINDS.has(a.kind)) out.push(a);
  for (const v of Object.values(a)) if (v && typeof v === 'object') targetsOf(v, out, depth + 1);
  return out;
}

const phraseOf = (t) => {
  if (t.kind === 'selected') return 'lui / lei';
  if (t.kind === 'it') return t.g === 'f' ? 'lei' : t.g === 'm' ? 'lui' : 'quello';
  if (t.kind === 'character') return t.type === 'F' ? 'la donna' : t.type === 'M' ? 'l\'uomo' : 'il personaggio';
  return t.query || t.type || (t.kind === 'animal' ? 'l\'animale' : 'l\'oggetto');
};

/** screen-side hint of an object: "a sinistra" / "al centro" / "a destra" (+ "davanti"/"dietro") */
export function whereOf(app, obj) {
  const root = obj.root || obj;
  _box.setFromObject(root);
  if (_box.isEmpty()) root.getWorldPosition(_v); else _box.getCenter(_v);
  const d = _v.distanceTo(app.camera.position);
  _v.project(app.camera);
  const x = _v.x;
  return { side: x < -0.25 ? 'a sinistra' : x > 0.25 ? 'a destra' : 'al centro', d, x };
}

/** Opens the chooser; resolves to the chosen candidate's index or null (dismissed). */
export function chooseAmong(app, cands, { title = 'Quale intendi?', subtitle, x, y } = {}) {
  const W = window.innerWidth, H = window.innerHeight;
  const info = cands.map((c) => whereOf(app, c.obj));
  // depth words when two share the same side
  const items = cands.map((c, i) => {
    const same = info.filter((o) => o.side === info[i].side);
    let hint = info[i].side;
    if (same.length > 1) hint += info[i].d <= Math.min(...same.map((o) => o.d)) + 1e-6 ? ', più vicino' : ', più lontano';
    return { id: String(i), label: c.label, hint, icon: c.icon };
  });
  haptic('tick');
  const m = stageMenu(items, { title, subtitle, x: x ?? W / 2, y: y ?? H * 0.3, width: 280 });
  return m.result.then((v) => (v === null || v === undefined || v === '' ? null : Number(v))).then((i) => (Number.isFinite(i) && i >= 0 && i < cands.length ? i : null));
}

/**
 * Checks a plan's targets; asks for the ambiguous ones. Returns false when the user dismissed a
 * chooser (the command is not run). eng = voice engine ({executor}).
 */
export async function disambiguate(app, eng, plan) {
  const ex = eng.executor;
  const asked = new Map();
  for (let i = 0; i < plan.actions.length; i++) {
    const a = plan.actions[i];
    if (i > 0 && plan.actions.slice(0, i).some((b) => CREATES.has(b.type))) break; // later targets may be the new things
    for (const t of targetsOf(a)) {
      if ((t.id && !t.guess) || t.name || t.all || (t.ordinal !== undefined && t.ordinal !== null)) continue;
      let cands = [];
      if (t.kind === 'selected') {
        // "lui" / "lei" with nothing selected: any visible character
        if (app.selection.character) continue;
        cands = app.characters.filter((c) => c.root.visible).map((c) => ({ kind: 'character', obj: c }));
        if (cands.length === 1) { t.kind = 'character'; t.id = cands[0].obj.id; continue; }
      } else if (t.kind === 'it') {
        if (i > 0) continue; // "lui" after another clause = its subject
        const sel = app.selection.character;
        const ok = (c) => !t.g || (t.g === 'f') === (c.sex === 'F');
        if (sel && ok(sel)) continue;
        cands = app.characters.filter((c) => c.root.visible && ok(c)).map((c) => ({ kind: 'character', obj: c }));
      } else {
        try { cands = ex.resolve({ ...t, id: undefined, all: true }, { all: true }) || []; } catch { cands = []; }
        const sel = t.kind === 'character' ? app.selection.character : t.kind === 'prop' ? app.props?.selected : app.animals?.selected;
        if (sel && cands.some((e) => e.obj === sel)) continue;
      }
      if (cands.length < 2) continue;
      cands = cands.slice(-6);
      const key = `${t.kind}|${t.type || ''}|${t.query || ''}|${t.g || ''}`;
      let pick = asked.get(key);
      if (pick === undefined) {
        const list = cands.map((e) => ({ obj: e.obj, label: cap(ex.nameOf(e)), icon: e.kind === 'character' ? 'person' : e.kind === 'animal' ? 'paw' : 'cube' }));
        const idx = await chooseAmong(app, list, { subtitle: `«${phraseOf(t)}»: ce ne sono ${cands.length}` });
        if (idx === null) return false;
        pick = cands[idx];
        asked.set(key, pick);
      }
      if (t.kind === 'it' || t.kind === 'selected') { t.kind = pick.kind; delete t.g; }
      t.id = pick.obj.id; delete t.guess;
    }
  }
  return true;
}

/** Tap on two overlapping characters (none selected): asks which one. Tap handler (priority 12). */
export function installTapChooser(app) {
  app.addTapHandler(({ ndc, x, y }) => {
    const P = app.posing;
    if (!P?.pickAll || app.characters.length < 2) return false;
    const hits = P.pickAll(ndc);
    if (hits.length < 2 || hits[1].distance - hits[0].distance > 0.25) return false;
    const sel = app.selection.character;
    if (sel === hits[0].character || sel === hits[1].character) return false;
    const cands = hits.slice(0, 2).map((h) => ({ obj: h.character, label: h.character.name, icon: 'person' }));
    chooseAmong(app, cands, { title: 'Chi vuoi selezionare?', subtitle: 'Qui si sovrappongono due personaggi', x, y }).then((i) => {
      if (i !== null) { app.select(cands[i].obj, null); app.invalidate(); }
    });
    return true;
  }, 12);
}

const cap = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);
