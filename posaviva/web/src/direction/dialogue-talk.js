// Regia › Dialogo — "Scambia battuta" (D13): who speaks, who listens, and how.
//
// Speaker (pair A): a face (its own preset, or one chosen here), a mouth shape (A, E, O, M,
// riposo), a brow accent (alzate, aggrottate, neutre), a hand gesture toward the listener and a
// small posture of its expression (head tilt, shoulders, lean). Listener (pair B): a reaction
// (Ascolta, Annuisce, Sorpreso, Scettico, Sorride, Offeso, Pensieroso) = face + posture (+ the
// eyes looking away and a hand on the chin when thoughtful). The two look at each other through
// gaze links (dialogue-gaze.js), so all of it follows when either moves.
// "Scambia" swaps the roles: each person keeps their own face (the new speaker speaks with the
// face it listened with, the new listener keeps its own and listens), the old gesture arm goes
// back to how it was before the gesture.
// Intensità (0–100 %) scales the faces, the brow accent and the postures; "Applica solo al viso"
// leaves the body alone (no posture, no gesture).
import * as THREE from 'three';
import * as G from './helpers.js';
import { setTalk } from './visemes.js';
import { solveGesture, gestureSide, readArm, writeArm, sameArm, GESTURE_BY_ID } from './dialogue-gesture.js';

const D = Math.PI / 180;

/** faces offered for who speaks (face presets) and the posture each one brings (degrees) */
export const SPEAK_FACES = [
  { id: 'neutral', label: 'Neutro', post: {} },
  { id: 'attentive', label: 'Attento', post: {} },
  { id: 'irony', label: 'Ironia', post: { tiltTo: 5, nod: -2 } },
  { id: 'suspicion', label: 'Sospetto', post: { nod: 6, lean: -2 } },
  { id: 'relief', label: 'Sollievo', post: { nod: -4, shrug: -7 } },
  { id: 'tired', label: 'Stanchezza', post: { nod: 8, lean: 5, shrug: -7 } },
  { id: 'doubt', label: 'Dubbio', post: { tiltAway: 7 } },
  { id: 'whisper', label: 'Sussurra', post: { lean: 8, nod: 4, tiltTo: 4, chestTo: 6 } },
  { id: 'resigned', label: 'Rassegnazione', post: { nod: 9, shrug: -8, lean: 3 } },
  { id: 'shy', label: 'Imbarazzo', post: { nod: 10, tiltTo: 4, shrug: 6 } },
  { id: 'smile', label: 'Sorriso', post: { tiltTo: 4 } },
  { id: 'angry', label: 'Rabbia', post: { lean: 5, nod: 4, shrug: 4 } },
  { id: 'sad', label: 'Tristezza', post: { nod: 9, shrug: -5 } },
  { id: 'surprised', label: 'Stupore', post: { nod: -5, shrug: 5 } },
];
export const SPEAK_FACE_BY_ID = new Map(SPEAK_FACES.map((f) => [f.id, f]));

/** mouth shapes (visemes.js) and brow accents offered in the panel */
export const MOUTHS = [
  { id: 'A', label: 'A' }, { id: 'E', label: 'E' }, { id: 'O', label: 'O' }, { id: 'M', label: 'M' }, { id: 'rest', label: 'Riposo' },
];
export const BROW_CHOICES = [
  { id: 'auto', label: 'Dal viso' }, { id: 'up', label: 'Alzate' }, { id: 'frown', label: 'Aggrottate' }, { id: 'flat', label: 'Neutre' },
];

/** listener reactions: face (null = its own, neutral -> attentive), posture (degrees), gaze, hand */
export const REACTIONS = [
  { id: 'listen', label: 'Ascolta', face: null, post: { tiltTo: 5, neckNod: 2 } },
  { id: 'nod', label: 'Annuisce', face: null, post: { nod: 14, neckNod: 5, tiltTo: 2 } },
  { id: 'surprised', label: 'Sorpreso', face: 'surprised', post: { nod: -7, lean: -5, shrug: 7 } },
  { id: 'skeptical', label: 'Scettico', face: 'skeptical', post: { tiltAway: 7, turnAway: 9, chestAway: 4, nod: 3 } },
  { id: 'smile', label: 'Sorride', face: 'smile', post: { tiltTo: 6 } },
  { id: 'offended', label: 'Offeso', face: 'offended', post: { nod: -8, turnAway: 15, chestAway: 7, back: 5 } },
  { id: 'thinking', label: 'Pensieroso', face: 'thinking', post: { tiltAway: 6, nod: -3 }, away: true, hand: 'chin' },
];
export const REACTION_BY_ID = new Map(REACTIONS.map((r) => [r.id, r]));

export const TALK_DEFAULTS = Object.freeze({ m: 'A', b: 'auto', g: 'open', n: 2, r: 'listen', k: 1, f: false });

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const r5 = (x) => Math.round(x * 1e5) / 1e5;

export class Talk {
  /** env: {app, dir, gaze (GazeLinks), onChange()} */
  constructor({ app, dir, gaze, onChange }) {
    this.app = app;
    this.dir = dir;
    this.gaze = gaze;
    this.onChange = onChange || (() => {});
    /** null | {s, l, m, b, g, n, r, k, f, lf} */
    this.state = null;
    /** ch id -> {side, kind, before: Float32Array, after: Float32Array | null, aim: Vector3 | null} */
    this.arms = new Map();
    /** panel defaults kept between talks (also saved) */
    this.prefs = { ...TALK_DEFAULTS };
  }

  speaker() { return this.state ? this.dir.byId(this.state.s) : null; }
  listener() { return this.state ? this.dir.byId(this.state.l) : null; }
  roleOf(ch) { return !ch || !this.state ? null : ch.id === this.state.s ? 'speaker' : ch.id === this.state.l ? 'listener' : null; }
  active() { const s = this.speaker(), l = this.listener(); return !!(s && l && s.root.visible && l.root.visible); }

  // ------------------------------------------------------------------ hooks for the gaze stage
  /** posture offsets of a role (radians, semantic: see POSTURE_AXES) */
  posture(ch) {
    const st = this.state, role = this.roleOf(ch);
    if (!role || st.f || !this.active()) return null;
    const other = role === 'speaker' ? this.listener() : this.speaker();
    let post;
    if (role === 'speaker') {
      const id = this.app.face?.state(ch)?.preset;
      post = { lean: 2, ...(SPEAK_FACE_BY_ID.get(id)?.post || {}) };
    } else post = REACTION_BY_ID.get(st.r)?.post || {};
    // which side the other one is on (+1 = the character's left)
    const F = G.forward(ch), P = G.pelvisWorld(ch), Q = G.pelvisWorld(other);
    const side = G.yawBetween(F, new THREE.Vector3(Q.x - P.x, 0, Q.z - P.z)) >= 0 ? 1 : -1;
    const k = clamp01(st.k) * D;
    const out = {};
    const add = (key, v) => { if (v) out[key] = (out[key] || 0) + v * k; };
    add('nod', post.nod); add('neckNod', post.neckNod); add('lean', post.lean);
    add('tilt', (post.tiltTo || 0) * side - (post.tiltAway || 0) * side);
    add('turn', -(post.turnAway || 0) * side);
    add('chestTurn', (post.chestTo || 0) * side - (post.chestAway || 0) * side);
    if (post.shrug) { add('shrugL', post.shrug); add('shrugR', post.shrug); }
    if (post.back) { add('fwdL', -post.back); add('fwdR', -post.back); }
    return out;
  }

  /** a thoughtful listener looks up and away (free gaze), whatever its link says */
  gazeOverride(ch) {
    if (this.roleOf(ch) !== 'listener' || !this.active()) return null;
    const r = REACTION_BY_ID.get(this.state.r);
    if (!r?.away) return null;
    const sp = this.speaker();
    const F = G.forward(ch), P = G.pelvisWorld(ch), Q = G.pelvisWorld(sp);
    const side = G.yawBetween(F, new THREE.Vector3(Q.x - P.x, 0, Q.z - P.z)) >= 0 ? 1 : -1;
    return { free: [-side * 0.5, 0.55] };
  }

  /** the gesture this character's role wants: {kind, toward, count} | null */
  _wanted(ch) {
    const st = this.state, role = this.roleOf(ch);
    if (!role || st.f || !this.active()) return null;
    if (role === 'speaker') {
      if (!GESTURE_BY_ID.get(st.g)?.hand) return null;
      return { kind: st.g, toward: this.listener(), count: st.n };
    }
    const r = REACTION_BY_ID.get(st.r);
    return r?.hand ? { kind: r.hand, toward: this.speaker() } : null;
  }

  /** before a restyle: the gesture arm back to how it was before the gesture (or let go when edited) */
  before(ch) {
    const a = this.arms.get(ch.id);
    if (!a) return;
    if (a.after && !sameArm(readArm(ch, a.side), a.after)) {
      // the user posed that arm since: it is theirs now (no gesture re-solved, nothing restored)
      this.arms.delete(ch.id);
      if (this.roleOf(ch) === 'speaker' && this.state) this.state.g = 'none';
      this.onChange();
      return;
    }
    writeArm(ch, a.side, a.before);
  }

  /** after the posture: the gesture arm solved (or the arm entry dropped when no gesture is wanted) */
  after(ch) {
    const want = this._wanted(ch);
    const a = this.arms.get(ch.id);
    if (!want) {
      if (a) { this.arms.delete(ch.id); this.app.posing?.rig?.refreshAll(ch); ch.applyPose(); }
      return;
    }
    let side = a?.side;
    if (!side || this.app.posing.pins(ch).some((p) => p.effector === 'hand.' + side)) side = gestureSide(this.app, ch, want.toward);
    if (!side) { if (a) this.arms.delete(ch.id); return; }
    if (a && a.side !== side) { this.arms.delete(ch.id); }
    const entry = this.arms.get(ch.id) || { side, kind: null, n: 0, before: readArm(ch, side), after: null, aim: null, rel: null };
    this.arms.set(ch.id, entry);
    // where the other one is, seen from this chest: when it barely changed (a re-aim, a small
    // step) the solved arm is reused as it is (it is relative to the shoulder): no IK
    // (a hand on the chin follows the head instead)
    const rel = want.kind === 'chin' ? relTo(ch, G.eyesWorld(ch, new THREE.Vector3())) : want.toward ? relTo(ch, G.chestWorld(want.toward, new THREE.Vector3())) : null;
    const same = entry.after && entry.kind === want.kind && entry.n === (want.count || 0) && entry.rel && rel
      && entry.rel.angleTo(rel) < 3 * D && Math.abs(entry.rel.length() - rel.length()) < 0.04;
    if (same) {
      writeArm(ch, side, entry.after);
      this.app.posing.rig.refreshAll(ch);
      ch.applyPose();
    } else {
      solveGesture(this.app, ch, side, want.kind, want.toward, { count: want.count });
      entry.after = readArm(ch, side);
      entry.kind = want.kind; entry.n = want.count || 0;
      entry.rel = rel;
    }
    entry.aim = want.toward ? G.chestWorld(want.toward, entry.aim || new THREE.Vector3()) : null;
  }

  /** a gesture toward someone who moved needs solving again */
  needs(ch) {
    const a = this.arms.get(ch.id);
    if (!a?.aim) return false;
    const want = this._wanted(ch);
    return !!want?.toward && G.chestWorld(want.toward, new THREE.Vector3()).distanceTo(a.aim) > 0.01;
  }

  dependents(ch) {
    if (!this.active()) return [];
    const role = this.roleOf(ch);
    if (role === 'listener' && this._wanted(this.speaker())) return [this.speaker()];
    if (role === 'speaker' && this._wanted(this.listener())) return [this.listener()];
    return [];
  }

  keepStaged(ch) { return !!this.roleOf(ch); }

  // ------------------------------------------------------------------ faces
  /** speaker face: its preset (optionally a new one), intensity, mouth shape and brow accent */
  _speakerFace(ch, preset) {
    const face = this.app.face, st = this.state;
    if (!face) return;
    const fs = face.state(ch);
    if (preset && preset !== fs.preset) { fs.preset = preset; fs.fine = {}; fs.mirror = false; }
    fs.intensity = r5(clamp01(st.k));
    // (setTalk re-composes; compose once more when the layer did not change)
    if (!setTalk(this.app, ch, { m: st.m === 'rest' ? null : st.m, b: st.b === 'auto' ? null : st.b, k: clamp01(st.k) })) face.applyExpression(ch, true);
  }

  /** listener face: the reaction's, else its own (a neutral face listens attentively) */
  _listenerFace(ch) {
    const face = this.app.face, st = this.state;
    if (!face) return;
    const fs = face.state(ch);
    const r = REACTION_BY_ID.get(st.r);
    const own = st.lf?.id && st.lf.id !== 'neutral' ? st.lf.id : 'attentive';
    const id = r?.face || own;
    if (id !== fs.preset) { fs.preset = id; fs.fine = {}; fs.mirror = false; }
    fs.intensity = r5(clamp01(st.k));
    if (!setTalk(this.app, ch, null)) face.applyExpression(ch, true);
  }

  // ------------------------------------------------------------------ actions (call inside a step)
  /**
   * Starts (or re-targets) a talk: a speaks to b. opts: any of {m, b, g, n, r, k, f, face}.
   * Links their gazes both ways and stages both. Records nothing.
   */
  start(a, b, opts = {}) {
    if (!a || !b || a === b) return false;
    const prev = this.state;
    const same = prev && ((prev.s === a.id && prev.l === b.id) || (prev.s === b.id && prev.l === a.id));
    if (prev && !same) this._release([this.speaker(), this.listener()].filter((c) => c && c !== a && c !== b));
    const base = same ? { ...prev } : { ...this.prefs };
    const { face, ...rest } = opts;
    this.state = { ...TALK_DEFAULTS, ...base, ...clean(rest), s: a.id, l: b.id };
    if (!same || prev.l !== b.id) this.state.lf = { id: this.app.face?.state(b)?.preset || 'neutral' };
    this._remember();
    this._speakerFace(a, face);
    this._listenerFace(b);
    this._links(a, b);
    this.gaze.flush([a, b], { force: true });
    this.onChange();
    return true;
  }

  /** changes the talk (any of {m, b, g, n, r, k, f, face}); a face change applies to the speaker */
  set(patch = {}) {
    if (!this.state) return false;
    const { face, ...rest } = patch;
    const p = clean(rest);
    const old = this.state;
    this.state = { ...old, ...p };
    if (p.r && p.r !== old.r && !old.lf) this.state.lf = { id: this.app.face?.state(this.listener())?.preset || 'neutral' };
    this._remember();
    const a = this.speaker(), b = this.listener();
    if (!a || !b) return false;
    this._speakerFace(a, face);
    this._listenerFace(b);
    this.gaze.flush([a, b], { force: true });
    this.onChange();
    return true;
  }

  /** "Scambia": the listener speaks, the speaker listens (each keeps its own face) */
  swap() {
    const a = this.speaker(), b = this.listener();
    if (!a || !b) return false;
    const st = this.state;
    const keepNod = st.r === 'nod';
    // the face the old speaker had stays its own while it listens
    const lf = { id: this.app.face?.state(a)?.preset || 'neutral' };
    this.state = { ...st, s: b.id, l: a.id, r: keepNod ? 'nod' : 'listen', lf };
    // the new speaker keeps its face, unless it was only the attentive look of "Ascolta" over
    // a neutral one: then its own face comes back
    const bf = this.app.face?.state(b)?.preset;
    const own = bf === 'attentive' && st.lf?.id && REACTION_BY_ID.get(st.r)?.face == null ? st.lf.id : null;
    // (the old speaker's gesture arm goes back in its restyle: the entry is dropped)
    this._speakerFace(b, own);
    this._listenerFace(a);
    this._links(b, a);
    this.gaze.flush([a, b], { force: true });
    this.onChange();
    return true;
  }

  /** ends the talk: mouth shapes off, postures and gesture arms back; faces and gazes stay */
  end() {
    if (!this.state) return false;
    const people = [this.speaker(), this.listener()].filter(Boolean);
    this.state = null;
    this._release(people);
    this.onChange();
    return true;
  }

  /** people leaving the talk: mouth off, re-staged without role (posture / gesture removed) */
  _release(people) {
    const st = this.state;
    this.state = null;
    for (const c of people) { setTalk(this.app, c, null); this.gaze.flush([c], { force: true }); }
    this.state = st;
    for (const c of people) { this.arms.delete(c.id); if (!this.gaze.linkOf(c)) this.gaze.release(c); }
  }

  /** both look at each other (keeping how much of the body each link turns) */
  _links(a, b) {
    for (const [p, q] of [[a, b], [b, a]]) {
      const l = this.gaze.linkOf(p);
      if (!l || l.to.k !== 'ch' || l.to.id !== q.id) {
        this.gaze.links.set(p.id, { who: p.id, to: { k: 'ch', id: q.id }, body: l?.body || 'chest' });
      }
    }
  }

  _remember() {
    const st = this.state;
    for (const k of Object.keys(TALK_DEFAULTS)) if (st[k] !== undefined) this.prefs[k] = st[k];
  }

  // ------------------------------------------------------------------ state
  save() {
    const arms = {};
    for (const [id, a] of this.arms) {
      if (!this.dir.byId(id)) continue;
      arms[id] = { s: a.side, k: a.kind, b: Array.from(a.before, r5), a: a.after ? Array.from(a.after, r5) : null };
    }
    return { talk: this.state ? { ...this.state } : null, arms, prefs: { ...this.prefs } };
  }

  load(s) {
    this.state = s?.talk && this.dir.byId(s.talk.s) && this.dir.byId(s.talk.l) ? { ...TALK_DEFAULTS, ...clean(s.talk), s: s.talk.s, l: s.talk.l, lf: s.talk.lf || null } : null;
    this.prefs = { ...TALK_DEFAULTS, ...clean(s?.prefs || {}) };
    this.arms = new Map();
    for (const [id, a] of Object.entries(s?.arms || {})) {
      const ch = this.dir.byId(id);
      if (!ch || (a.s !== 'L' && a.s !== 'R') || !Array.isArray(a.b)) continue;
      const want = this._wanted(ch);
      this.arms.set(id, {
        side: a.s, kind: a.k, before: Float32Array.from(a.b), after: Array.isArray(a.a) ? Float32Array.from(a.a) : null,
        aim: want?.toward ? G.chestWorld(want.toward, new THREE.Vector3()) : null,
      });
    }
  }
}

const _m4 = new THREE.Matrix4();
/** a world point in ch's chest frame (local coordinates) */
function relTo(ch, P) {
  const i = ch.model.boneIndex.get('spine01');
  G.fresh(ch);
  return P.applyMatrix4(_m4.copy(ch.bones[i].matrixWorld).invert());
}

/** only the known talk fields, validated */
function clean(p) {
  const o = {};
  if (p.m !== undefined && ['A', 'E', 'O', 'M', 'rest'].includes(p.m)) o.m = p.m;
  if (p.b !== undefined && ['auto', 'up', 'frown', 'flat'].includes(p.b)) o.b = p.b;
  if (p.g !== undefined && GESTURE_BY_ID.has(p.g)) o.g = p.g;
  if (p.n !== undefined && [1, 2, 3, 5].includes(+p.n)) o.n = +p.n;
  if (p.r !== undefined && REACTION_BY_ID.has(p.r)) o.r = p.r;
  if (p.k !== undefined && Number.isFinite(+p.k)) o.k = Math.round(clamp01(+p.k) * 100) / 100;
  if (p.f !== undefined) o.f = !!p.f;
  return o;
}
