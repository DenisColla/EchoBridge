// Regia › Recitazione — body helpers of the acting beats (owned by the Recitazione section).
//
// Everything a beat needs to read or set on a body, on any of the six presets, scaled
// children, standing or seated:
//  - snapshots of the part of a character a beat changes (pose, placement, contacts, face)
//    and their exact restore (the canonical undo path: ch.fromJSON + module hooks)
//  - the "situation" of a body (standing / seated or kneeling / lying) and its busy limbs
//    (a hand holding a prop, a hand or a foot pinned by a contact): kept as they are
//  - attitude layers written in the pose library's authoring format (Euler degrees per joint,
//    LEFT-side convention, see pose/library.js), blended between a balanced stance and the
//    beat's strongest take, mirrored for the other side, composed with the kept limbs
//  - landmarks on the shared mesh topology (lips, mouth corners, ears, chin, sternum),
//    skinned to world space
//  - a hand sent to a point with a palm orientation (two-bone IK + wrist), and faces
//    (preset, intensity, fine units, gaze) written into the face module's state.
// Nothing here records an undo step: the caller (acting-beats.js) runs inside one.
import * as THREE from 'three';
import { compilePoseDef, applyPoseObject, applyHandPreset, mirrorPose, seatMark, setSeatMark, HAND_BONES } from '../pose/library.js';
import { fistFrame } from '../props/grip.js';

export const D2R = Math.PI / 180;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3();
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();

/**
 * The three takes of every beat: how far the body language goes (t: share of the strongest
 * take, blended from a balanced stance) and how strong the face is.
 */
export const VARIANTS = [
  { id: 'accennata', label: 'Accennata', short: 'Accennata', hint: 'appena percettibile', t: 0.42, face: 0.5 },
  { id: 'visibile', label: 'Visibile', short: 'Visibile', hint: 'si legge bene', t: 0.72, face: 0.8 },
  { id: 'marcata', label: 'Marcata', short: 'Marcata', hint: 'da fumetto', t: 1, face: 1.12 },
];

// ---------------------------------------------------------------- reading the body
export function fresh(ch) { ch.root.updateMatrixWorld(true); return ch; }
export const scaleOf = (ch) => ch.root.scale.y || 1;
export function boneWorld(ch, name, out = new THREE.Vector3()) {
  const b = ch.boneByName?.get(name);
  return b ? out.setFromMatrixPosition(b.matrixWorld) : out.copy(ch.root.position);
}
/** Horizontal facing of the placement (root yaw): unit vector. */
export const rootForward = (ch, out = new THREE.Vector3()) => out.set(Math.sin(ch.root.rotation.y), 0, Math.cos(ch.root.rotation.y));
/** Character's left (horizontal unit) for a facing vector f. */
export const leftOf = (f, out = new THREE.Vector3()) => out.set(f.z, 0, -f.x).normalize();

/**
 * Situation of a body: 'stand' (on its feet), 'seat' (on a seat, on the floor, kneeling or
 * crouching: the legs and the hips stay), 'lie' (lying or reclined: only head and face act).
 */
export function situation(dir, ch) {
  if (dir.isReclined(ch)) return 'lie';
  if (dir.isStanding(ch)) return 'stand';
  return 'seat';
}

/** Props held by ch: [{prop, side}] */
export function heldBy(app, ch) {
  return (app.props?.props || []).filter((p) => p.hold && p.hold.ch === ch).map((p) => ({ prop: p, side: p.hold.side }));
}

/** Busy limbs (kept as they are): {'hand.L': 'hold'|'pin', 'foot.R': 'pin', …} */
export function busyLimbs(app, ch) {
  const out = {};
  for (const { side } of heldBy(app, ch)) out['hand.' + side] = 'hold';
  try { for (const p of app.posing?.pins?.(ch) || []) if (!out[p.effector]) out[p.effector] = 'pin'; } catch { /* no contacts */ }
  return out;
}

// ---------------------------------------------------------------- snapshots
const clone = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));

/** What a beat may change on a character: pose, placement, contacts / seat marks, face. */
export function snapshotOf(ch) {
  return {
    pose: ch.getPose(),
    placement: { position: ch.root.position.toArray().map((x) => +x.toFixed(4)), rotationY: +ch.root.rotation.y.toFixed(5) },
    dataPose: clone(ch.data.pose),
    face: clone(ch.data.face),
  };
}

/**
 * Puts a character back to a snapshot (snapshotOf, or a full ch.toJSON()) through the same
 * path as undo: ch.fromJSON + every module's deserializeCharacter (contacts, face, garments
 * follow); placement listeners are told.
 */
export function restoreSnapshot(app, ch, snap) {
  const j = ch.toJSON();
  if (snap.data) { // a full ch.toJSON()
    j.pose = snap.pose; j.placement = snap.placement; j.data = clone(snap.data); j.expression = { ...(snap.expression || j.expression) };
  } else {
    j.pose = snap.pose;
    j.placement = { ...j.placement, position: snap.placement.position.slice(), rotationY: snap.placement.rotationY };
    if (snap.dataPose === undefined) delete j.data.pose; else j.data.pose = clone(snap.dataPose);
    if (snap.face === undefined) delete j.data.face; else j.data.face = clone(snap.face);
  }
  ch.fromJSON(j);
  app._moduleHook?.('deserializeCharacter', ch);
  ch.root.updateMatrixWorld(true);
  ch.dispatchEvent({ type: 'placement' });
  app.dispatchEvent({ type: 'placement', character: ch });
  app.invalidate();
}

/**
 * Short signature of the pose + placement: tells whether a beat is still on. Coarse on purpose
 * (about 1° and 1 cm): a save / load or a contact solved again must not count as an edit.
 */
export function sigOf(ch) {
  const p = ch.getPose();
  const r2 = (x) => (Math.round(x * 100) / 100 || 0).toFixed(2);
  let s = ch.root.position.toArray().map(r2).join(',') + '|' + r2(ch.root.rotation.y);
  // (the eyes are the face module's: the gaze moves them on its own)
  for (const k of Object.keys(p.bones).sort()) { const q = p.bones[k]; if (k.startsWith('eye.') || Math.abs(q[3]) > 0.99995) continue; s += '|' + k + q.map(r2).join(','); }
  s += '|' + p.root.map(r2).join(',');
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

// ---------------------------------------------------------------- attitude layers
const vec3 = (v) => (v == null ? [0, 0, 0] : typeof v === 'number' ? [v, 0, 0] : [v[0] || 0, v[1] || 0, v[2] || 0]);
const META = new Set(['offset', 'touch']);
/** '.LR' keys split into '.L' and '.R' (so a blend never adds both). */
function expand(def) {
  const out = {};
  for (const [k, v] of Object.entries(def || {})) {
    const m = /^(.*)\.LR$/.exec(k);
    if (m) { out[m[1] + '.L'] = v; out[m[1] + '.R'] = v; } else out[k] = v;
  }
  return out;
}

/**
 * Blends two authoring definitions (pose library format): a + (b - a) * t per joint; hand
 * shapes come from b (from a when b has none). `add`: deltas added on top (a measured twist, a
 * lean); `set`: joints replaced as written (an arm placed for a gesture), both defs or null.
 * A forward / backward lean of the whole body (root pitch) keeps the legs vertical (the thighs
 * take the opposite flexion, as in a bow).
 */
export function blendDef(a, b, t, add = null, set = null) {
  const A = expand(a), B = expand(b);
  const out = {};
  for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) {
    if (META.has(k)) continue;
    if (/^hand\./.test(k)) { out[k] = B[k] ?? A[k]; continue; }
    const va = vec3(A[k]), vb = vec3(B[k]);
    out[k] = [va[0] + (vb[0] - va[0]) * t, va[1] + (vb[1] - va[1]) * t, va[2] + (vb[2] - va[2]) * t];
  }
  if (add) {
    for (const [k, v] of Object.entries(expand(add))) {
      if (/^hand\./.test(k)) { out[k] = v; continue; }
      const o = vec3(out[k]), d = vec3(v);
      out[k] = [o[0] + d[0], o[1] + d[1], o[2] + d[2]];
    }
  }
  if (set) for (const [k, v] of Object.entries(expand(set))) out[k] = Array.isArray(v) ? v.slice() : v;
  // (a lean back against something keeps the feet forward: only forward leans are compensated)
  const pitch = vec3(out.root)[0];
  if (pitch < -0.01) for (const s of ['L', 'R']) { const th = vec3(out['thigh.' + s]); out['thigh.' + s] = [th[0] - pitch, th[1], th[2]]; }
  return out;
}

const SIDES = ['L', 'R'];
const ARM = ['clavicle', 'shoulder01', 'upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist'];
const LEG = ['pelvis', 'upperleg01', 'upperleg02', 'lowerleg01', 'lowerleg02', 'foot', 'toe1-1', 'toe2-1', 'toe3-1', 'toe4-1', 'toe5-1'];
export const armBones = (side) => [...ARM, ...HAND_BONES].map((b) => `${b}.${side}`);
export const handBones = (side) => HAND_BONES.map((b) => `${b}.${side}`);
export const legBones = (side) => LEG.map((b) => `${b}.${side}`);
const UPPER_RE = /^(spine0[1-5]|neck0[1-3]|head|clavicle|shoulder01|upperarm|lowerarm|wrist|finger|metacarpal)/;

/** Pitch of the hips (deg, + = leaning back), from the root bone (pose library convention). */
function hipsPitch(app, ch) {
  const rig = app.posing?.rig;
  if (!rig) return 0;
  return rig.euler(ch, 0)[0] / D2R;
}

/**
 * Applies an attitude layer (authoring def, LEFT convention) to ch:
 *  opts.mirror      the layer is played to the right (mirrored)
 *  opts.situation   'stand': the whole body (grounded, feet planted) — 'seat': the upper body
 *                   only, the hips, legs and seat stay (the back is set upright over the hips)
 *  opts.keep        extra bone names kept from the current pose (busy hands / feet)
 *  opts.touch       {L|R: [vertex, standoff]} hand landmarks (after mirroring), solved on any body
 *  opts.stand       true: a seated body stands up (seat mark cleared)
 * Releases the contacts of the limbs it re-poses; keeps the others. Fires one 'pose'.
 */
export function applyLayer(app, ch, def, { mirror = false, situation: sit = 'stand', keep = [], touch = null, stand = false, dynamism = 1 } = {}) {
  const d = { ...def };
  let seated = sit !== 'stand' && !stand;
  if (seated) {
    // the back stays upright over hips that lean back (a slouch) or forward
    const pitch = clamp(hipsPitch(app, ch), -30, 30);
    const sp = vec3(d.spine);
    d.spine = [sp[0] - pitch * 0.85, sp[1], sp[2]];
  }
  let pose = compilePoseDef(d);
  if (def.offset) pose.root = vec3(def.offset);
  if (mirror) pose = mirrorPose(pose);
  const cur = ch.getPose();
  const keepSet = new Set(keep);
  if (seated) {
    // hips, legs and the seat height as they are
    keepSet.add('root');
    for (const s of SIDES) for (const b of legBones(s)) keepSet.add(b);
  }
  for (const name of keepSet) {
    if (cur.bones[name]) pose.bones[name] = cur.bones[name].slice();
    else delete pose.bones[name];
  }
  if (seated) pose.root = cur.root.slice();
  // contacts on limbs that move now are let go; busy ones stay
  const kept = (eff) => {
    const side = eff.slice(-1);
    return eff.startsWith('hand') ? keepSet.has(`wrist.${side}`) : keepSet.has(`foot.${side}`);
  };
  const posing = app.posing;
  if (posing?.pins && posing?.contacts) {
    for (const p of posing.pins(ch)) if (!kept(p.effector)) posing.contacts.remove(ch, p.effector);
  }
  if (stand && seatMark(ch)) setSeatMark(ch, 0);
  applyPoseObject(ch, pose, { ground: !seated, collide: true, keepContacts: true, touch, shoes: true, dynamism });
  fresh(ch);
  return pose;
}

// ---------------------------------------------------------------- landmarks
let LM = null;
function jointOf(ch, bone, end = 'head') {
  const i = ch.model.boneIndex.get(bone);
  return i === undefined ? null : ch.jointPositions.get(ch.model.bones[i][end]) || null;
}

/**
 * Landmark vertices on the shared topology (found once on a rest body): lips (front of the
 * mouth), mouth corners, ears, chin, sternum, heart side of the chest. Each side: L = +X.
 */
export function landmarks(ch) {
  if (LM) return LM;
  const P = ch.shapePositions, body = ch.model.groupVertices[0];
  const eL = jointOf(ch, 'eye.L'), eR = jointOf(ch, 'eye.R');
  const ey = (eL.y + eR.y) / 2, ez = (eL.z + eR.z) / 2, ipd = Math.abs(eL.x - eR.x) || 0.063;
  const k = ipd / 0.063;
  const chest = jointOf(ch, 'spine01') || jointOf(ch, 'spine02');
  const best = (score) => {
    let bi = -1, bs = -Infinity;
    for (const v of body) {
      const x = P[v * 3], y = P[v * 3 + 1], z = P[v * 3 + 2];
      const s = score(x, y, z);
      if (s > bs) { bs = s; bi = v; }
    }
    return bi;
  };
  const NO = -Infinity;
  const lips = best((x, y, z) => (Math.abs(x) < 0.006 * k && y < ey - 0.05 * k && y > ey - 0.085 * k ? z : NO));
  const ly = P[lips * 3 + 1];
  const corner = (sg) => best((x, y, z) => (sg * x > 0.016 * k && sg * x < 0.03 * k && Math.abs(y - ly) < 0.012 * k ? z - Math.abs(sg * x - 0.024 * k) * 2 : NO));
  const ear = (sg) => best((x, y, z) => (y > ey - 0.045 * k && y < ey + 0.0 && z < ez - 0.04 * k && z > ez - 0.13 * k ? sg * x : NO));
  const chin = best((x, y, z) => (Math.abs(x) < 0.008 * k && y < ly - 0.02 * k && y > ly - 0.06 * k ? z - Math.abs(y - (ly - 0.045 * k)) * 0.6 : NO));
  const cy = chest ? chest.y : ey - 0.3;
  const sternum = best((x, y, z) => (Math.abs(x) < 0.01 && Math.abs(y - (cy - 0.02)) < 0.02 ? z : NO));
  const heart = (sg) => best((x, y, z) => (Math.abs(sg * x - 0.07) < 0.015 && Math.abs(y - (cy - 0.04)) < 0.025 ? z : NO));
  LM = { lips, cornerL: corner(1), cornerR: corner(-1), earL: ear(1), earR: ear(-1), chin, sternum, heartL: heart(1), heartR: heart(-1), ipd };
  return LM;
}

/** World position (and normal) of a body vertex on the posed, skinned body (fresh matrices). */
export function vertexWorld(ch, v, out = new THREE.Vector3(), nOut = null) {
  fresh(ch);
  const M = ch.updateSkinMatrices();
  const R = ch.restPositions, N = ch.restNormals, SI = ch.model.skinIndex, SW = ch.model.skinWeight;
  const x = R[v * 3], y = R[v * 3 + 1], z = R[v * 3 + 2];
  let ox = 0, oy = 0, oz = 0, nx = 0, ny = 0, nz = 0;
  for (let q = 0; q < 4; q++) {
    const w = SW[v * 4 + q];
    if (!w) continue;
    const e = SI[v * 4 + q] * 16;
    ox += w * (M[e] * x + M[e + 4] * y + M[e + 8] * z + M[e + 12]);
    oy += w * (M[e + 1] * x + M[e + 5] * y + M[e + 9] * z + M[e + 13]);
    oz += w * (M[e + 2] * x + M[e + 6] * y + M[e + 10] * z + M[e + 14]);
    if (nOut && N) {
      const a = N[v * 3], b = N[v * 3 + 1], c = N[v * 3 + 2];
      nx += w * (M[e] * a + M[e + 4] * b + M[e + 8] * c);
      ny += w * (M[e + 1] * a + M[e + 5] * b + M[e + 9] * c);
      nz += w * (M[e + 2] * a + M[e + 6] * b + M[e + 10] * c);
    }
  }
  out.set(ox, oy, oz).applyMatrix4(ch.rig.matrixWorld);
  if (nOut) nOut.set(nx, ny, nz).transformDirection(ch.rig.matrixWorld);
  return out;
}

/** Head frame (world): {eyes, fwd, up, left} from the eyes and the head bone. */
export function headFrame(dir, ch) {
  const eyes = dir.eyesWorld(ch, new THREE.Vector3());
  const fwd = dir.forward(ch, { part: 'head', flat: false }, new THREE.Vector3());
  const i = ch.model.boneIndex.get('head');
  _m.copy(ch.bones[i].matrixWorld).multiply(_m2.copy(ch.restGlobal[i]).invert());
  const up = new THREE.Vector3(0, 1, 0).transformDirection(_m);
  up.addScaledVector(fwd, -up.dot(fwd)).normalize();
  const left = new THREE.Vector3().crossVectors(up, fwd).normalize();
  return { eyes, fwd, up, left };
}

// ---------------------------------------------------------------- hands
/**
 * World wrist rotation that turns the palm of `side` to face `palmDir` (the palm normal, out of
 * the palm) with the fingers toward `fingerDir` (projected). null without a hand frame.
 */
function wristQuatFor(app, ch, side, palmDir, fingerDir) {
  const P = app.posing;
  const chain = P.ik.chains['hand.' + side];
  const wrist = ch.bones[chain.end];
  wrist.updateWorldMatrix(true, false);
  if (!fistFrame(ch, side, _m)) return null;
  _m2.multiplyMatrices(wrist.matrixWorld, _m);
  const A = new THREE.Vector3().setFromMatrixColumn(_m2, 0).normalize(); // out of the palm
  const B = new THREE.Vector3().setFromMatrixColumn(_m2, 2).normalize(); // toward the fingers
  const a = palmDir.clone().normalize();
  const q1 = new THREE.Quaternion().setFromUnitVectors(A, a);
  const B1 = B.applyQuaternion(q1).projectOnPlane(a);
  const W = fingerDir.clone().projectOnPlane(a);
  if (B1.lengthSq() > 1e-8 && W.lengthSq() > 1e-8) {
    B1.normalize(); W.normalize();
    const ang = Math.atan2(_v.crossVectors(B1, W).dot(a), B1.dot(W));
    q1.premultiply(_q2.setFromAxisAngle(a, ang));
  }
  return q1.multiply(P.rig.worldQuat(ch, chain.end, _q));
}

/**
 * Sends the palm center of `side` to `palm` (world) with an optional orientation (palm
 * normal palmDir, fingers fingerDir). Arm only (the back does not help). Pose applied.
 * Returns the remaining distance (m).
 */
export function placeHand(app, ch, side, palm, { palmDir = null, fingerDir = null, iterations = 4 } = {}) {
  const P = app.posing;
  if (!P?.ik) return Infinity;
  const { ik, rig } = P;
  const chain = ik.chains['hand.' + side];
  rig.refreshAll(ch);
  const endQuat = palmDir && fingerDir ? wristQuatFor(app, ch, side, palmDir, fingerDir) : null;
  const target = new THREE.Vector3();
  for (let it = 0; it < iterations; it++) {
    const pc = ik.effectorPoint(ch, 'hand.' + side, _v);
    const w = rig.worldPos(ch, chain.end, _w);
    target.copy(palm).sub(pc).add(w); // wanted wrist (palm offset kept)
    ik.solveLimb(ch, chain, target, endQuat, 3);
  }
  ch.applyPose();
  return ik.effectorPoint(ch, 'hand.' + side, _u).distanceTo(palm);
}

/** Hand shape: a pose library hand preset id ('open', 'half', 'cup', 'point', 'relaxed', 'fist'…), blended. */
export function shapeHand(ch, side, id, amount = 1) { applyHandPreset(ch, id, side, clamp(amount, 0, 1)); }

/** Palm center (world) of a hand. */
export function palmWorld(app, ch, side, out = new THREE.Vector3()) {
  app.posing.rig.refreshAll(ch);
  return app.posing.ik.effectorPoint(ch, 'hand.' + side, out);
}

// ---------------------------------------------------------------- body volumes (two people never overlap)
// Each body as capsules along its bones (hips, belly, chest, head, upper / lower arms and legs)
// with radii measured on its own rest mesh (any preset, sliders, scale), sampled as spheres.
const CAPSULES = [
  ['hips', 'spine05', 'spine03', ['root', 'spine05', 'spine04', 'pelvis.L', 'pelvis.R']],
  ['belly', 'spine03', 'spine01', ['spine03', 'spine02']],
  ['chest', 'spine01', 'neck01', ['spine01']],
  ['head', 'head', '@head', ['head', 'neck03']],
  ...['L', 'R'].flatMap((s) => [
    ['arm.' + s, `upperarm01.${s}`, `lowerarm01.${s}`, [`upperarm01.${s}`, `upperarm02.${s}`]],
    ['fore.' + s, `lowerarm01.${s}`, `wrist.${s}`, [`lowerarm01.${s}`, `lowerarm02.${s}`]],
    ['thigh.' + s, `upperleg01.${s}`, `lowerleg01.${s}`, [`upperleg01.${s}`, `upperleg02.${s}`]],
    ['shin.' + s, `lowerleg01.${s}`, `foot.${s}`, [`lowerleg01.${s}`, `lowerleg02.${s}`]],
  ]),
];
const _radii = new WeakMap();
function capsuleRadii(ch) {
  const key = JSON.stringify([ch.presetId, ch.sliders]);
  const c = _radii.get(ch);
  if (c && c.key === key) return c.r;
  const m = ch.model, P = ch.shapePositions, SI = m.skinIndex, SW = m.skinWeight;
  const bi = (n) => m.boneIndex.get(n);
  const J = (name, end = 'head') => { const i = bi(name); return i === undefined ? null : ch.jointPositions.get(m.bones[i][end]); };
  const owner = new Map();
  CAPSULES.forEach(([id, , , bones], k) => { for (const b of bones) { const i = bi(b); if (i !== undefined) owner.set(i, k); } });
  const sum = new Float64Array(CAPSULES.length), cnt = new Uint32Array(CAPSULES.length);
  const segs = CAPSULES.map(([, a, b]) => {
    const A = J(a), B = b === '@head' ? J('head', 'tail') : J(b);
    return A && B ? [A, B] : null;
  });
  const _p = new THREE.Vector3(), _ab = new THREE.Vector3(), _ap = new THREE.Vector3();
  for (let v = 0; v < m.groupVertices[0].length; v += 2) {
    const vi = m.groupVertices[0][v];
    let best = -1, bw = 0;
    for (let q = 0; q < 4; q++) { const w = SW[vi * 4 + q]; if (w > bw) { bw = w; best = SI[vi * 4 + q]; } }
    const k = owner.get(best);
    if (k === undefined || bw < 0.5 || !segs[k]) continue;
    const [A, B] = segs[k];
    _p.set(P[vi * 3], P[vi * 3 + 1], P[vi * 3 + 2]);
    _ab.subVectors(B, A); _ap.subVectors(_p, A);
    const t = clamp(_ap.dot(_ab) / Math.max(1e-8, _ab.lengthSq()), 0, 1);
    sum[k] += _p.distanceTo(_v.copy(A).addScaledVector(_ab, t)); cnt[k]++;
  }
  const r = CAPSULES.map((_, k) => (cnt[k] ? (sum[k] / cnt[k]) * 0.92 : 0.05));
  _radii.set(ch, { key, r });
  return r;
}

/** World spheres of a posed body: [{id, c: Vector3, r}] (3 per capsule), fresh matrices. */
export function bodySpheres(ch, skip = null) {
  fresh(ch);
  const R = capsuleRadii(ch), s = scaleOf(ch);
  const out = [];
  CAPSULES.forEach(([id, a, b], k) => {
    if (skip && skip.some((x) => id.startsWith(x))) return;
    const A = boneWorld(ch, a, new THREE.Vector3());
    let B;
    if (b === '@head') { // the top of the head: twice the head bone's middle
      const i = ch.model.boneIndex.get('head'), bb = ch.model.bones[i];
      const len = ch.jointPositions.get(bb.head).distanceTo(ch.jointPositions.get(bb.tail));
      B = new THREE.Vector3(0, len, 0).applyMatrix4(ch.bones[i].matrixWorld);
    } else B = boneWorld(ch, b, new THREE.Vector3());
    for (const t of [0.15, 0.5, 0.85]) out.push({ id, c: A.clone().lerp(B, t), r: R[k] * s });
  });
  return out;
}

/**
 * Smallest horizontal move of `a` along `dir` (unit, horizontal) that leaves no sphere of a
 * inside one of b (with `margin`, clothes included). skipA / skipB: capsule id prefixes left out
 * (a hand meant to touch the other). Returns the distance (m, 0 when already apart).
 */
export function separation(a, b, dir, { margin = 0.012, skipA = null, skipB = null } = {}) {
  const SA = bodySpheres(a, skipA), SB = bodySpheres(b, skipB);
  let need = 0;
  for (const p of SA) for (const q of SB) {
    const R = p.r + q.r + margin;
    const dx = p.c.x - q.c.x, dy = p.c.y - q.c.y, dz = p.c.z - q.c.z;
    if (dx * dx + dy * dy + dz * dz >= R * R) continue;
    // solve |(d + t dir)| = R for the larger t (dir horizontal, the height difference stays)
    const hh = R * R - dy * dy;
    if (hh <= 0) continue;
    const bdot = dx * dir.x + dz * dir.z, c = dx * dx + dz * dz - hh;
    const disc = bdot * bdot - c;
    if (disc < 0) continue;
    const t = -bdot + Math.sqrt(disc);
    if (t > need) need = t;
  }
  return need;
}

// ---------------------------------------------------------------- calibrated control axes
const SIGN = {};
/**
 * Sign of a control axis such that + moves the eyes toward `ref` ('fwd': where the hips face,
 * 'left': the character's left), measured once on the rig (same for every body).
 */
export function axisSign(app, ch, id, key, ref) {
  const k0 = `${id}.${key}.${ref}`;
  if (SIGN[k0]) return SIGN[k0];
  const rig = app.posing.rig, ctrl = app.posing.controls.get(id), k = ctrl.axes.findIndex((a) => a.key === key);
  const snap = ch.poseQuat.map((q) => q.clone());
  const eyes = () => { rig.refreshAll(ch); return boneWorld(ch, 'eye.L', new THREE.Vector3()).add(boneWorld(ch, 'eye.R', _w)).multiplyScalar(0.5); };
  const f = rootForward(ch, new THREE.Vector3()), L = leftOf(f, new THREE.Vector3());
  const D = ref === 'left' ? L : f;
  const a = eyes();
  rig.write(ch, ctrl, k, rig.read(ch, ctrl, k) + 0.15, false);
  const b = eyes();
  ch.poseQuat.forEach((q, j) => q.copy(snap[j]));
  rig.refreshAll(ch);
  SIGN[k0] = b.sub(a).dot(D) >= 0 ? 1 : -1;
  return SIGN[k0];
}
/** Adds deg (degrees, signed toward `ref`) to a control axis, within its limits. */
export function addAxis(app, ch, id, key, ref, deg) {
  const rig = app.posing.rig, ctrl = app.posing.controls.get(id);
  const k = ctrl?.axes.findIndex((a) => a.key === key);
  if (!ctrl || k < 0) return;
  rig.write(ch, ctrl, k, rig.read(ch, ctrl, k) + deg * D2R * axisSign(app, ch, id, key, ref));
}

// ---------------------------------------------------------------- faces
/**
 * Face of a beat: {preset, intensity, fine: {id: v}, mirror} scaled by k (the take's face
 * strength); fine values are scaled too. Gaze: {at: Vector3} (eyes on a point), {gx, gy} (free
 * gaze, character's left +, up +) or nothing (left as the turn set it).
 */
export function setFace(app, ch, face, k = 1) {
  const F = app.face;
  if (!F?.state || !face) return;
  const st = F.state(ch);
  st.preset = face.preset || 'neutral';
  st.intensity = clamp((face.intensity ?? 1) * k, 0, 1.5);
  const fine = {};
  for (const [id, v] of Object.entries(face.fine || {})) { const x = Math.round(clamp(v * k, -1, 1.5) * 1000) / 1000; if (Math.abs(x) >= 0.005) fine[id] = x; }
  st.fine = fine;
  st.mirror = !!face.mirror;
  F.applyExpression(ch, true);
}

/** Free gaze (pad values, character's left +, up +). */
export function setGaze(app, ch, gx, gy) { app.face?.setGaze?.(ch, clamp(gx, -1, 1), clamp(gy, -1, 1), false); }

/** Eyes on a world point (the face module keeps it as a fixed point). */
export function lookAt(app, ch, p) { app.face?.setLookAtPoint?.(ch, p.clone()); }

export { UP };
