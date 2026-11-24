// Regia › Dialogo — gaze links (D11 "Collega sguardi") and the staging they share with the
// talk (dialogue-talk.js).
//
// A LINK keeps a character looking at something: another character (its eyes), an object
// (a point on it), the camera or a fixed point. It persists: whenever the looker or what it
// looks at is moved, carried, re-posed, scaled or walks somewhere, the look is aimed again
// (synchronously, inside the same undo step as the change that caused it).
//
// A RESTYLE is the one deterministic way a character is staged here:
//   base pose of the back, neck, head and shoulders (the user's own, restored first: repeated
//   restyles never pile up) + the natural turn toward the target (dir's turnTowardPoint: the
//   eyes lead, the head turns within its limits, the chest follows past a threshold) + the
//   posture of its role in the dialogue (nod, tilt, lean, shrug… from the talk) + the gesture
//   arm (talk) + the eyes on the target (app.face.aimEyesAt / the camera / a free gaze).
// When someone else changed those bones since the last restyle (a preset, a drag), that pose
// becomes the new base (minus the offsets the restyle had added). A drag of the head / neck of
// a linked character frees its head (the eyes stay linked); a drag of its chest frees the
// chest (head and eyes stay linked). Gaze set elsewhere (Viso, another Regia action) unlinks.
import * as THREE from 'three';
import * as G from './helpers.js';

const D2R = Math.PI / 180;
/** bones a restyle owns: their pose before it is the base */
const BONES = ['spine05', 'spine04', 'spine03', 'spine02', 'spine01', 'neck01', 'neck02', 'neck03', 'head', 'clavicle.L', 'shoulder01.L', 'clavicle.R', 'shoulder01.R'];
/** posture offsets (radians, semantic signs: + = chin down / to the character's left / forward / up) -> control axis */
export const POSTURE_AXES = {
  nod: ['head', 'flex'], tilt: ['head', 'lat'], turn: ['head', 'rot'], neckNod: ['neck', 'flex'], neckTilt: ['neck', 'lat'],
  lean: ['chest', 'flex'], chestTilt: ['chest', 'lat'], chestTurn: ['chest', 'rot'],
  shrugL: ['shoulder.L', 'elev'], shrugR: ['shoulder.R', 'elev'], fwdL: ['shoulder.L', 'prot'], fwdR: ['shoulder.R', 'prot'],
};
export const BODY_MODES = ['eyes', 'head', 'chest'];
/** how far (m) the eyes of a looker or its target move before the look is aimed again */
const MOVE_TOL = 0.0015;

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _T = new THREE.Vector3();
const _m = new THREE.Matrix4(), _mi = new THREE.Matrix4();
const r5 = (x) => Math.round(x * 1e5) / 1e5;

/** semantic sign of every posture axis on this rig (measured once: + nod = chin down, …) */
let SIGNS = null;
function calibrate(app, ch) {
  if (SIGNS) return SIGNS;
  const { rig, controls } = app.posing;
  const snap = ch.poseQuat.map((q) => q.clone());
  const restore = () => { ch.poseQuat.forEach((q, i) => q.copy(snap[i])); rig.refreshAll(ch); };
  const left = () => _b.set(0, 1, 0).cross(G.forward(ch, {}, _c)).normalize(); // up x forward = the character's left
  const upOf = (name, out) => {
    const i = ch.model.boneIndex.get(name);
    _m.copy(ch.bones[i].matrixWorld).multiply(_mi.copy(ch.restGlobal[i]).invert());
    return out.set(0, 1, 0).transformDirection(_m);
  };
  const probes = {
    nod: () => -G.pitchOf(G.forward(ch, { part: 'head', flat: false }, _a)),
    neckNod: () => -G.pitchOf(G.forward(ch, { part: 'head', flat: false }, _a)),
    tilt: () => upOf('head', _a).dot(left()),
    neckTilt: () => upOf('head', _a).dot(left()),
    turn: () => G.yawBetween(G.forward(ch, {}, _c), G.forward(ch, { part: 'head' }, _a)),
    lean: () => -G.pitchOf(G.forward(ch, { part: 'chest', flat: false }, _a)),
    chestTilt: () => upOf('spine01', _a).dot(left()),
    chestTurn: () => G.yawBetween(G.forward(ch, {}, _c), G.forward(ch, { part: 'chest' }, _a)),
    shrugL: () => rig.worldPos(ch, ch.model.boneIndex.get('upperarm01.L'), _a).y,
    shrugR: () => rig.worldPos(ch, ch.model.boneIndex.get('upperarm01.R'), _a).y,
    fwdL: () => rig.worldPos(ch, ch.model.boneIndex.get('upperarm01.L'), _a).dot(G.forward(ch, {}, _c)),
    fwdR: () => rig.worldPos(ch, ch.model.boneIndex.get('upperarm01.R'), _a).dot(G.forward(ch, {}, _c)),
  };
  SIGNS = {};
  G.fresh(ch);
  for (const [key, [id, ax]] of Object.entries(POSTURE_AXES)) {
    const c = controls.get(id), k = c.axes.findIndex((a) => a.key === ax);
    rig.refreshAll(ch);
    const v0 = probes[key]();
    rig.write(ch, c, k, rig.read(ch, c, k) + 0.08, false);
    rig.refreshAll(ch);
    const v1 = probes[key]();
    restore();
    SIGNS[key] = v1 - v0 < 0 ? -1 : 1;
  }
  return SIGNS;
}

export class GazeLinks {
  /**
   * env: {app, dir, hooks: {posture(ch) -> {nod, tilt, …} | null, gazeOverride(ch) -> null | {free: [gx, gy]},
   *       after(ch) (gesture), needs(ch) -> bool, dependents(ch) -> characters, onChange()}}
   */
  constructor({ app, dir, shell, hooks = {} }) {
    this.app = app;
    this.dir = dir;
    this.shell = shell;
    this.hooks = hooks;
    /** looker id -> {who, to: {k: 'ch'|'prop'|'pt'|'cam', id?, p?}, body} */
    this.links = new Map();
    /** character id -> {base: Float32Array | null, last: Float32Array | null, off: {key: rad}, eyes, T, rotY} */
    this.staged = new Map();
    this.busy = 0;
    this._pending = new Set();
    this._listening = new WeakSet();
    /** ch -> its data object when last seen: a new one means the character was just loaded (skip its events) */
    this._seen = new WeakMap();
    this._freedTip = 0;
    this._onEvent = (e) => this._event(e.target);
    app.addEventListener('characters', () => this._attachAll());
    app.addEventListener('facechange', (e) => this._faceChanged(e));
    app.props?.addEventListener?.('change', (e) => this._propChanged(e.prop));
    this._attachAll();
  }

  // ------------------------------------------------------------------ helpers
  byId(id) { return this.dir.byId(id); }
  get restoring() { return !!this.app.history?.restoring; }
  _visible(ch) { return !!ch && this.app.characters.includes(ch) && ch.root.visible; }

  _attachAll() {
    for (const ch of this.app.characters) {
      if (this._listening.has(ch)) continue;
      this._listening.add(ch);
      this._seen.set(ch, ch.data);
      for (const t of ['pose', 'placement', 'shape', 'visibility']) ch.addEventListener(t, this._onEvent);
    }
    // links of characters that are gone (an undo brings them back with the scene state)
    if (!this.restoring) {
      let changed = false;
      for (const [id, l] of [...this.links]) {
        if (!this.byId(id) || (l.to.k === 'ch' && !this.byId(l.to.id))) { this.links.delete(id); changed = true; }
      }
      for (const id of [...this.staged.keys()]) if (!this.byId(id)) this.staged.delete(id);
      if (changed) this.hooks.onChange?.();
    }
  }

  /** world point a link looks at (out), or null when its target is missing / hidden */
  target(link, out = new THREE.Vector3()) {
    const t = link?.to;
    if (!t) return null;
    if (t.k === 'ch') {
      const c = this.byId(t.id);
      if (!this._visible(c) || c.id === link.who) return null;
      return G.eyesWorld(c, out);
    }
    if (t.k === 'prop') {
      const p = this.app.props?.byId?.(t.id);
      if (!p?.root) return null;
      p.root.updateWorldMatrix(true, false);
      return out.fromArray(t.p || [0, 0, 0]).applyMatrix4(p.root.matrixWorld);
    }
    if (t.k === 'pt') return Array.isArray(t.p) ? out.fromArray(t.p) : null;
    if (t.k === 'cam') { this.app.camera.updateMatrixWorld(); return out.setFromMatrixPosition(this.app.camera.matrixWorld); }
    return null;
  }

  /** the characters a link's target is (for "who looks at whom") */
  targetChar(link) { return link?.to?.k === 'ch' ? this.byId(link.to.id) : null; }

  // ------------------------------------------------------------------ pose snapshots (the bones a restyle owns)
  _idx(ch) { return this._bi || (this._bi = BONES.map((n) => ch.model.boneIndex.get(n))); }
  _read(ch, out = new Float32Array(BONES.length * 4)) {
    const I = this._idx(ch);
    for (let j = 0; j < I.length; j++) { const q = ch.poseQuat[I[j]]; out[j * 4] = q.x; out[j * 4 + 1] = q.y; out[j * 4 + 2] = q.z; out[j * 4 + 3] = q.w; }
    return out;
  }
  _write(ch, a) {
    const I = this._idx(ch);
    for (let j = 0; j < I.length; j++) ch.poseQuat[I[j]].set(a[j * 4], a[j * 4 + 1], a[j * 4 + 2], a[j * 4 + 3]);
  }
  _same(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 2e-5) return false;
    return true;
  }

  /** adds a semantic posture offset (rad); returns the part that was applied (limits respected) */
  _push(ch, key, v) {
    const { rig, controls } = this.app.posing;
    const [id, ax] = POSTURE_AXES[key] || [];
    const c = id && controls.get(id), k = c ? c.axes.findIndex((a) => a.key === ax) : -1;
    if (k < 0 || !v) return 0;
    const s = calibrate(this.app, ch)[key];
    const cur = rig.read(ch, c, k);
    const r = rig.write(ch, c, k, cur + v * s);
    return (r.value - cur) * s;
  }

  // ------------------------------------------------------------------ restyle
  isStaged(ch) { return this.staged.has(ch.id); }

  /** stages ch now (see the header). Records nothing; call inside a step. */
  restyle(ch) {
    const app = this.app;
    if (!this._visible(ch) || !app.posing?.rig) return false;
    const rig = app.posing.rig;
    this.busy++;
    try {
      let e = this.staged.get(ch.id);
      if (!e) { e = { base: null, last: null, off: {}, eyes: null, T: null, rotY: 0 }; this.staged.set(ch.id, e); }
      const cur = this._read(ch);
      const link = this.links.get(ch.id);
      if (!e.base) e.base = cur;
      else if (e.last && !this._same(cur, e.last)) {
        // someone else posed these bones: that pose is the base now (without the offsets added here)
        for (const [k, v] of Object.entries(e.off)) this._push(ch, k, -v);
        e.base = this._read(ch);
        this._freed(ch, link);
      }
      this._write(ch, e.base);
      rig.refreshAll(ch);
      this.hooks.before?.(ch);
      const over = this.hooks.gazeOverride?.(ch) || null;
      const T = link && !over ? this.target(link, new THREE.Vector3()) : null;
      if (T && link.body !== 'eyes') G.turnTowardPoint(app, ch, T, { body: link.body, amount: 1, eyes: false });
      // the role's posture, on top of the turn
      e.off = {};
      const post = this.hooks.posture?.(ch);
      if (post) for (const [k, v] of Object.entries(post)) if (POSTURE_AXES[k] && v) { const done = this._push(ch, k, v); if (done) e.off[k] = done; }
      rig.refreshAll(ch);
      ch.applyPose();
      this.hooks.after?.(ch);
      // the eyes
      const face = app.face;
      if (face) {
        if (over?.free) face.setGaze(ch, over.free[0], over.free[1], false);
        else if (link?.to.k === 'cam') { if (!face.state(ch).lookAtCamera) face.setLookAtCamera(ch, true); }
        else if (T) face.aimEyesAt(ch, T);
      }
      e.last = this._read(ch);
      e.eyes = G.eyesWorld(ch, e.eyes || new THREE.Vector3());
      e.T = T ? (e.T || new THREE.Vector3()).copy(T) : null;
      e.rotY = ch.root.rotation.y;
      app.invalidate();
      return true;
    } finally { this.busy--; }
  }

  /** a drag on the head / neck (or the chest) of a linked character frees that part */
  _freed(ch, link) {
    if (!link || link.body === 'eyes') return;
    const sel = this.app.selection;
    if (sel.character !== ch || !sel.part) return;
    const part = sel.part;
    let body = null;
    if (part === 'head' || part === 'neck') body = 'eyes';
    else if ((part === 'chest' || part === 'abdomen') && link.body === 'chest') body = 'head';
    if (!body) return;
    link.body = body;
    const now = performance.now();
    if (now - this._freedTip > 4000) {
      this._freedTip = now;
      this.shell?.hint?.(body === 'eyes' ? `${ch.name}: testa libera, gli occhi restano collegati` : `${ch.name}: busto libero, lo sguardo resta collegato`, 2600);
    }
    this.hooks.onChange?.();
  }

  /** true when ch must be staged again (it moved, what it looks at moved, its pose was edited) */
  needs(ch) {
    const e = this.staged.get(ch.id);
    if (!e) return false;
    if (!this._visible(ch)) return false;
    if (!e.last || !this._same(this._read(ch), e.last)) return true;
    if (Math.abs(ch.root.rotation.y - e.rotY) > 1e-5) return true;
    if (!e.eyes || G.eyesWorld(ch, _a).distanceTo(e.eyes) > MOVE_TOL) return true;
    const link = this.links.get(ch.id);
    const T = link && !this.hooks.gazeOverride?.(ch) ? this.target(link, _T) : null;
    if (!T !== !e.T) return true;
    if (T && link.to.k !== 'cam' && T.distanceTo(e.T) > MOVE_TOL) return true;
    return !!this.hooks.needs?.(ch);
  }

  /** characters whose staging depends on ch (they look at it, it is their listener…) */
  dependents(ch) {
    const out = [];
    for (const l of this.links.values()) if (l.to.k === 'ch' && l.to.id === ch.id) { const c = this.byId(l.who); if (c) out.push(c); }
    for (const c of this.hooks.dependents?.(ch) || []) if (!out.includes(c)) out.push(c);
    return out;
  }

  /**
   * Stages the given characters and, in a few passes, those that depend on them (two people
   * looking at each other converge in 2–3 passes). Records nothing.
   */
  flush(chars, { force = false } = {}) {
    if (!this.app.posing?.rig) return;
    let set = new Set(chars.filter(Boolean));
    const done = new Set();
    this.busy++;
    const release = this.app.history.hold();
    try {
      for (let pass = 0; pass < 4 && set.size; pass++) {
        const next = new Set();
        for (const c of set) {
          if (!this.staged.has(c.id) && !this.links.has(c.id)) continue;
          if (!(force && !done.has(c)) && !this.needs(c)) continue;
          this.restyle(c);
          done.add(c);
          for (const d of this.dependents(c)) next.add(d);
        }
        for (const c of this._pending) { next.add(c); for (const d of this.dependents(c)) next.add(d); }
        this._pending.clear();
        set = next;
      }
    } finally {
      this._pending.clear();
      release(false); // joins the step of the change that caused it
      this.busy--;
    }
  }

  // ------------------------------------------------------------------ live updates
  _event(ch) {
    if (!ch || this.restoring) return;
    // a take tried out and put back at once (Recitazione thumbnails): nothing to follow
    if (this.dir.previewing) { this._seen.set(ch, ch.data); return; }
    // a scene / undo being loaded replaces ch.data before the pose events: what it shows was
    // staged when it was saved (our state follows on 'loaded')
    if (this._seen.get(ch) !== ch.data) { this._seen.set(ch, ch.data); return; }
    if (this.busy) { if (this.staged.has(ch.id) || this.dependents(ch).length) this._pending.add(ch); return; }
    if (!this.staged.size && !this.links.size) return;
    const list = [];
    if (this.staged.has(ch.id) || this.links.has(ch.id)) list.push(ch);
    for (const d of this.dependents(ch)) list.push(d);
    if (list.length) this.flush(list);
  }

  _propChanged(prop) {
    if (!prop || this.busy || this.restoring || this.dir.previewing || !this.links.size) return;
    const list = [];
    for (const l of this.links.values()) if (l.to.k === 'prop' && l.to.id === prop.id) { const c = this.byId(l.who); if (c) list.push(c); }
    if (list.length) this.flush(list);
  }

  /** the gaze of a linked character set elsewhere (Viso, another Regia action): the link goes */
  _faceChanged(e) {
    if (this.busy || this.restoring || this.dir.previewing || e.what !== 'gaze') return;
    const ch = e.character;
    if (!ch || !this.links.has(ch.id)) return;
    this.links.delete(ch.id);
    if (!this.hooks.keepStaged?.(ch)) this.staged.delete(ch.id);
    this.hooks.onChange?.();
  }

  // ------------------------------------------------------------------ links
  /**
   * Links ch's gaze to a target: a character, 'camera', a world point (Vector3 / [x, y, z]) or
   * {prop, point}. body 'eyes' | 'head' | 'chest' (default: the link's current one, else 'chest').
   * Stages ch now; records nothing (call inside a step).
   */
  link(ch, target, { body } = {}) {
    if (!this._visible(ch)) return false;
    const to = this._to(ch, target);
    if (!to) return false;
    const old = this.links.get(ch.id);
    const b = BODY_MODES.includes(body) ? body : old?.body || 'chest';
    this.links.set(ch.id, { who: ch.id, to, body: b });
    this.flush([ch], { force: true });
    this.hooks.onChange?.();
    return true;
  }

  _to(ch, t) {
    if (!t) return null;
    if (t === 'camera' || t === 'cam') return { k: 'cam' };
    if (t.root && t.bones) return t !== ch && this.app.characters.includes(t) ? { k: 'ch', id: t.id } : null;
    if (t.prop) {
      const p = t.prop;
      if (!p.root) return null;
      p.root.updateWorldMatrix(true, false);
      const P = t.point ? G.targetPoint(t.point) : new THREE.Box3().setFromObject(p.root).getCenter(new THREE.Vector3());
      const local = P.clone().applyMatrix4(_mi.copy(p.root.matrixWorld).invert());
      return { k: 'prop', id: p.id, p: local.toArray().map(r5) };
    }
    const P = G.targetPoint(t);
    return P ? { k: 'pt', p: P.toArray().map(r5) } : null;
  }

  /** removes ch's link (the pose stays as it is) */
  unlink(ch, { keepStaged = false } = {}) {
    if (!ch || !this.links.delete(ch.id)) return false;
    if (!keepStaged && !this.hooks.keepStaged?.(ch)) this.staged.delete(ch.id);
    this.hooks.onChange?.();
    return true;
  }

  unlinkAll() {
    if (!this.links.size) return false;
    for (const id of [...this.links.keys()]) { const c = this.byId(id); if (c) this.unlink(c); else this.links.delete(id); }
    this.hooks.onChange?.();
    return true;
  }

  linkOf(ch) { return ch ? this.links.get(ch.id) || null : null; }
  /** true when a looks at b and b at a */
  mutual(a, b) {
    const la = this.linkOf(a), lb = this.linkOf(b);
    return !!(la && lb && la.to.k === 'ch' && la.to.id === b.id && lb.to.k === 'ch' && lb.to.id === a.id);
  }

  /** sets how much of the body joins the look for the links of the given characters */
  setBody(chars, body) {
    if (!BODY_MODES.includes(body)) return false;
    const list = [];
    for (const c of chars) { const l = this.linkOf(c); if (l && l.body !== body) { l.body = body; list.push(c); } }
    if (list.length) this.flush(list, { force: true });
    return list.length > 0;
  }

  /** forgets the staging of ch (its pose stays); used when nothing links or poses it any more */
  release(ch) { if (ch && !this.links.has(ch.id)) this.staged.delete(ch.id); }

  // ------------------------------------------------------------------ overlay (while Dialogo is shown)
  draw(g, project, colorOf) {
    if (!this.links.size) return;
    g.save();
    g.lineWidth = 1.6;
    for (const l of this.links.values()) {
      const ch = this.byId(l.who);
      if (!this._visible(ch)) continue;
      const T = this.target(l, _T);
      if (!T) continue;
      // (project() returns a shared point: copy it)
      const pa = project(G.eyesWorld(ch, _a));
      if (!pa) continue;
      const a = { x: pa.x, y: pa.y };
      const pb = project(T);
      if (!pb) continue;
      const b = { x: pb.x, y: pb.y };
      const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
      if (L < 8) continue;
      const col = colorOf ? colorOf(ch) : 'rgba(255,255,255,.75)';
      const ux = dx / L, uy = dy / L;
      // from just outside the looker's face to just before the target
      const x0 = a.x + ux * 10, y0 = a.y + uy * 10, x1 = b.x - ux * 12, y1 = b.y - uy * 12;
      g.strokeStyle = col; g.fillStyle = col;
      g.setLineDash([5, 5]);
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      g.setLineDash([]);
      // arrow head
      g.beginPath();
      g.moveTo(x1 + ux * 6, y1 + uy * 6);
      g.lineTo(x1 - ux * 4 - uy * 5, y1 - uy * 4 + ux * 5);
      g.lineTo(x1 - ux * 4 + uy * 5, y1 - uy * 4 - ux * 5);
      g.closePath(); g.fill();
      // an eye at the looker
      g.beginPath(); g.ellipse(a.x, a.y, 6.5, 4, Math.atan2(uy, ux), 0, Math.PI * 2);
      g.lineWidth = 1.4; g.stroke();
      g.beginPath(); g.arc(a.x + ux * 1.5, a.y + uy * 1.5, 1.9, 0, Math.PI * 2); g.fill();
      g.lineWidth = 1.6;
    }
    g.restore();
  }

  // ------------------------------------------------------------------ state
  save() {
    const links = [...this.links.values()].filter((l) => this.byId(l.who)).map((l) => ({ w: l.who, ...l.to, b: l.body }));
    const staged = {};
    for (const [id, e] of this.staged) {
      if (!this.byId(id) || !e.base) continue;
      staged[id] = { b: Array.from(e.base, r5), o: Object.fromEntries(Object.entries(e.off).map(([k, v]) => [k, r5(v)])) };
    }
    return { links, staged };
  }

  load(s) {
    this.links = new Map();
    this.staged = new Map();
    for (const l of s?.links || []) {
      if (!l || typeof l.w !== 'string' || !['ch', 'prop', 'pt', 'cam'].includes(l.k)) continue;
      const to = { k: l.k };
      if (l.id) to.id = l.id;
      if (Array.isArray(l.p)) to.p = l.p.slice(0, 3).map(Number);
      this.links.set(l.w, { who: l.w, to, body: BODY_MODES.includes(l.b) ? l.b : 'chest' });
    }
    for (const [id, v] of Object.entries(s?.staged || {})) {
      const ch = this.byId(id);
      if (!ch || !Array.isArray(v?.b) || v.b.length !== BONES.length * 4) continue;
      const e = { base: Float32Array.from(v.b), last: this._read(ch), off: { ...(v.o || {}) }, eyes: null, T: null, rotY: ch.root.rotation.y };
      this.staged.set(id, e);
    }
    for (const ch of this.app.characters) this._seen.set(ch, ch.data);
    // what the loaded scene shows is the staged result: remember it, aim nothing now
    for (const [id, e] of this.staged) {
      const ch = this.byId(id);
      if (!this._visible(ch)) continue;
      e.eyes = G.eyesWorld(ch, new THREE.Vector3());
      const link = this.links.get(id);
      const T = link && !this.hooks.gazeOverride?.(ch) ? this.target(link, new THREE.Vector3()) : null;
      e.T = T;
    }
  }
}

export { D2R };
