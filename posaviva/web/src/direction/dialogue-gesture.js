// Regia › Dialogo — the hand gesture of who speaks (and the hand on the chin of a thoughtful
// listener): one arm posed with the limb IK so the hand lands where the gesture belongs, in a
// frame built from the speaker's shoulders and the direction of the listener, palm and fingers
// turned as the gesture wants, the fingers shaped with the hand presets. Works on any body
// (lengths from the arm itself), standing or seated; the hand is lifted above a table top under
// it and a pointing hand stops short of the listener. Records nothing.
import * as THREE from 'three';
import * as G from './helpers.js';
import { HAND_BONES, applyHandPreset } from '../pose/library.js';

/** gestures of the speaker: id, Italian label, hand preset */
export const GESTURES = [
  { id: 'none', label: 'Nessuno' },
  { id: 'open', label: 'Mano aperta', hand: 'open' },
  { id: 'point', label: 'Indica', hand: 'point' },
  { id: 'palm', label: 'Palmo in su', hand: 'open', amount: 0.75 },
  { id: 'fist', label: 'Pugno', hand: 'fist' },
  { id: 'count', label: 'Conta', hand: 'count2' },
];
export const GESTURE_BY_ID = new Map(GESTURES.map((g) => [g.id, g]));
const COUNT_HAND = { 1: 'count1', 2: 'count2', 3: 'count3', 5: 'open' };

/** bones of one arm a gesture owns (side suffix added) */
const ARM = ['upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist', ...HAND_BONES];

const _E = new THREE.Vector3(), _C = new THREE.Vector3(), _A = new THREE.Vector3(), _B = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _t = new THREE.Vector3(), _u = new THREE.Vector3(), _w = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** arm bone indices of a side */
function armIdx(ch, side) {
  const key = '_pvArm' + side;
  return ch.model[key] || (ch.model[key] = ARM.map((n) => ch.model.boneIndex.get(`${n}.${side}`)));
}
/** pose snapshot of one arm (quaternions of its bones) */
export function readArm(ch, side, out) {
  const I = armIdx(ch, side);
  out = out || new Float32Array(I.length * 4);
  for (let j = 0; j < I.length; j++) { const q = ch.poseQuat[I[j]]; out[j * 4] = q.x; out[j * 4 + 1] = q.y; out[j * 4 + 2] = q.z; out[j * 4 + 3] = q.w; }
  return out;
}
export function writeArm(ch, side, a) {
  const I = armIdx(ch, side);
  if (!a || a.length !== I.length * 4) return;
  for (let j = 0; j < I.length; j++) ch.poseQuat[I[j]].set(a[j * 4], a[j * 4 + 1], a[j * 4 + 2], a[j * 4 + 3]);
}
export function sameArm(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 3e-5) return false;
  return true;
}

/** a hand that cannot gesture: held in a contact or holding an object */
export function handBusy(app, ch, side) {
  if ((app.posing?.pins?.(ch) || []).some((p) => p.effector === 'hand.' + side)) return true;
  return !!app.props?.props?.some((p) => p.hold && (p.hold.ch === ch || p.hold.characterId === ch.id) && p.hold.side === side);
}

/** the arm on the listener's side, unless that hand is busy (then the other; null when both are) */
export function gestureSide(app, ch, toward) {
  let near = 'R';
  if (toward) {
    const F = G.forward(ch, { part: 'chest' }), P = G.chestWorld(ch), Q = G.targetPoint(toward);
    near = G.yawBetween(F, _t.set(Q.x - P.x, 0, Q.z - P.z)) > 0 ? 'L' : 'R';
  }
  const far = near === 'L' ? 'R' : 'L';
  if (!handBusy(app, ch, near)) return near;
  if (!handBusy(app, ch, far)) return far;
  return null;
}

/** rotation taking the orthonormal frame (A, B) onto (A2, B2) (B's are made orthogonal to the A's) */
function alignFrames(A, B, A2, B2, out) {
  const b1 = _t.copy(B).addScaledVector(A, -B.dot(A)).normalize(), c1 = _u.crossVectors(A, b1);
  _m1.makeBasis(A, b1, c1);
  const b2 = _w.copy(B2).addScaledVector(A2, -B2.dot(A2)).normalize(), c2 = new THREE.Vector3().crossVectors(A2, b2);
  _m2.makeBasis(A2, b2, c2);
  return out.setFromRotationMatrix(_m2.multiply(_m1.transpose()));
}

/** current hand frame: wrist E, palm center C, palm normal A (out of the palm), finger direction B */
function handFrame(app, ch, side, E, C, A, B) {
  const { rig, ik } = app.posing;
  const bi = (n) => ch.model.boneIndex.get(`${n}.${side}`);
  const chain = ik.chains['hand.' + side];
  rig.worldPos(ch, chain.end, E);
  const k2 = rig.worldPos(ch, bi('finger2-1'), new THREE.Vector3()), k5 = rig.worldPos(ch, bi('finger5-1'), new THREE.Vector3());
  const k3 = rig.worldPos(ch, bi('finger3-1'), new THREE.Vector3()), k4 = rig.worldPos(ch, bi('finger4-1'), new THREE.Vector3());
  B.copy(k2).add(k3).add(k4).add(k5).multiplyScalar(0.25).sub(E).normalize();
  A.crossVectors(B, k2.sub(k5)).normalize();
  if (side === 'R') A.negate();
  ik.effectorPoint(ch, 'hand.' + side, C);
}

/**
 * Where the hand goes and how it is turned: {C (palm center), A (palm normal), B (fingers)} in
 * world, from the shoulder S, arm length L, horizontal direction F toward the listener, the
 * character's left `left` and the side sign s (+1 left arm, -1 right arm: outward = left * s).
 */
function gestureTarget(kind, { S, L, F, left, s, toward, chin, chinN, face }) {
  const C = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3();
  const out = (v) => _t.copy(left).multiplyScalar(s * v); // outward (+) / inward (-)
  switch (kind) {
    case 'open': // explaining: hand in front of the stomach, palm up and turned in, fingers out
      C.copy(S).addScaledVector(F, 0.5 * L).add(out(0.06 * L)).addScaledVector(UP, -0.4 * L);
      B.copy(F).multiplyScalar(0.8).add(out(0.5)).addScaledVector(UP, 0.12).normalize();
      A.copy(UP).multiplyScalar(0.8).add(out(-0.45)).normalize();
      break;
    case 'palm': // "ma come?": forearm forward, palm up, toward the listener
      C.copy(S).addScaledVector(F, 0.62 * L).add(out(0.14 * L)).addScaledVector(UP, -0.5 * L);
      B.copy(F).multiplyScalar(0.9).add(out(0.35)).normalize();
      A.copy(UP).multiplyScalar(0.95).add(out(-0.15)).normalize();
      break;
    case 'point': { // index toward the listener's chest, thumb up
      const D = _u.copy(toward).sub(S);
      const dist = D.length();
      D.normalize();
      // never into the listener: the fingertip stops ~15 cm before the chest
      const reach = Math.max(0.45 * L, Math.min(0.86 * L, dist - 0.27));
      C.copy(S).addScaledVector(D, reach);
      B.copy(D);
      A.copy(left).multiplyScalar(-s).addScaledVector(UP, -0.25).normalize();
      break;
    }
    case 'fist': // emphatic fist at chest height, knuckles forward, palm in
      C.copy(S).addScaledVector(F, 0.45 * L).add(out(-0.04 * L)).addScaledVector(UP, -0.22 * L);
      B.copy(UP).multiplyScalar(0.7).addScaledVector(F, 0.7).normalize();
      A.copy(left).multiplyScalar(-s).normalize();
      break;
    case 'count': // fingers up in front of the shoulder, palm toward the listener
      C.copy(S).addScaledVector(F, 0.5 * L).add(out(-0.1 * L)).addScaledVector(UP, -0.1 * L);
      B.copy(UP).multiplyScalar(0.92).addScaledVector(F, 0.25).add(out(-0.15)).normalize();
      A.copy(F).normalize();
      break;
    case 'chin': { // chin resting on the knuckles of a loose fist (a thoughtful listener)
      const k = L / 0.62;
      // the palm centre below the chin, a little in front of the throat; palm toward the neck,
      // the bent fingers up: their knuckles carry the chin
      C.copy(chin).addScaledVector(UP, -0.06 * k).addScaledVector(face, 0.005 * k);
      A.copy(face).negate().addScaledVector(UP, -0.25).add(out(-0.15)).normalize();
      B.copy(UP).multiplyScalar(0.9).addScaledVector(face, 0.2).normalize();
      break;
    }
    default: return null;
  }
  return { C, A, B };
}

/** body-mesh vertex under the chin (the pose library's "fist under the chin" landmark, same on every body) */
const CHIN_VERTEX = 5166;
/** point under the chin and its outward normal (away from the cranium), world, on the posed body */
function chinPoint(ch, out, nOut) {
  const pos = ch.getSkinnedPositions();
  const i = CHIN_VERTEX * 3;
  out.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(ch.rig.matrixWorld);
  nOut.subVectors(out, G.headWorld(ch, new THREE.Vector3())).normalize();
  return out;
}

const _rc = new THREE.Raycaster();
/** ray straight down onto the objects under the hand: a table top lifts it (people, held objects ignored) */
function liftAbove(app, ch, P) {
  const roots = (app.props?.props || []).filter((p) => p.root && !p.hold && p.root.visible).map((p) => p.root);
  if (!roots.length) return;
  _rc.ray.set(_t.set(P.x, P.y + 0.45, P.z), _u.set(0, -1, 0));
  _rc.near = 0; _rc.far = 0.9;
  let hit = null;
  try { hit = _rc.intersectObjects(roots, true).find((h) => h.object.visible !== false); } catch { hit = null; }
  if (!hit) return;
  const top = hit.point.y + 0.075;
  if (top > P.y) P.y = top;
}

/**
 * A hand never goes into someone standing close: the other people's trunks as capsules
 * (hips -> base of the neck); a hand inside one (plus a margin) is drawn back toward its
 * shoulder.
 */
function keepClear(app, ch, S, C) {
  const seg = new THREE.Line3(), q = new THREE.Vector3();
  for (const o of app.characters) {
    if (o === ch || !o.root.visible) continue;
    const s = o.root.scale.y || 1;
    seg.set(G.pelvisWorld(o, new THREE.Vector3()), app.posing.rig.worldPos(o, o.model.boneIndex.get('neck01'), new THREE.Vector3()));
    const r = 0.17 * s + 0.07;
    for (let k = 0; k < 5; k++) {
      seg.closestPointToPoint(C, true, q);
      if (q.distanceTo(C) >= r) break;
      C.sub(S).multiplyScalar(0.84).add(S);
    }
  }
}

/**
 * Poses one arm of ch for a gesture. kind: a GESTURES id or 'chin'; toward: the listener
 * (character) or a point; opts {count}. The arm starts from its rest pose so the result does
 * not depend on what it was doing. Returns true when the hand reached the gesture (≤ 4 cm).
 */
export function solveGesture(app, ch, side, kind, toward, { count = 2 } = {}) {
  const posing = app.posing;
  if (!posing?.rig || !posing.ik) return false;
  const { rig, ik, controls } = posing;
  const def = GESTURE_BY_ID.get(kind);
  const handId = kind === 'chin' ? 'half' : kind === 'count' ? COUNT_HAND[count] || 'count2' : def?.hand;
  if (!handId) return false;
  G.fresh(ch);
  rig.refreshAll(ch);
  // the arm from its rest (the shoulder / clavicle stay: they belong to the posture)
  for (const id of ['arm', 'forearm', 'hand']) rig.resetControl(ch, controls.get(`${id}.${side}`));
  rig.refreshAll(ch);
  applyHandPreset(ch, handId, side, def?.amount ?? 1);
  rig.refreshAll(ch);
  const chain = ik.chains['hand.' + side];
  const S = rig.worldPos(ch, chain.upper, new THREE.Vector3());
  const Lm = rig.worldPos(ch, chain.lower, new THREE.Vector3()), W = rig.worldPos(ch, chain.end, new THREE.Vector3());
  const L = S.distanceTo(Lm) + Lm.distanceTo(W) + 0.06 * (ch.root.scale.y || 1); // to the palm centre
  // direction of the listener, kept within 55° of the chest (the arm never swings behind)
  const Fc = G.forward(ch, { part: 'chest' }, new THREE.Vector3());
  const P = G.chestWorld(ch, new THREE.Vector3());
  const T = toward ? (toward.root && toward.bones ? G.chestWorld(toward, new THREE.Vector3()) : G.targetPoint(toward)) : null;
  let F = Fc.clone();
  if (T) {
    const d = new THREE.Vector3(T.x - P.x, 0, T.z - P.z);
    if (d.lengthSq() > 1e-6) {
      const yaw = Math.max(-55 * G.D2R, Math.min(55 * G.D2R, G.yawBetween(Fc, d)));
      F = Fc.clone().applyAxisAngle(UP, yaw);
    }
  }
  const left = new THREE.Vector3().crossVectors(UP, F).normalize();
  const s = side === 'L' ? 1 : -1;
  let ctx = { S, L, F, left, s, toward: T || S.clone().addScaledVector(F, 2) };
  if (kind === 'chin') {
    const chin = new THREE.Vector3(), chinN = new THREE.Vector3();
    chinPoint(ch, chin, chinN);
    ctx = { ...ctx, chin, chinN, face: G.forward(ch, { part: 'head' }) };
  }
  const goal = gestureTarget(kind, ctx);
  if (!goal) return false;
  if (kind !== 'chin' && kind !== 'point') liftAbove(app, ch, goal.C);
  if (kind !== 'chin') keepClear(app, ch, S, goal.C);
  // walked there in steps (one big jump can get stuck on the limits), then refined
  handFrame(app, ch, side, _E, _C, _A, _B);
  const C0 = _C.clone(), off0 = _C.clone().sub(_E), Q0 = rig.worldQuat(ch, chain.end, new THREE.Quaternion());
  const Rfull = alignFrames(_A, _B, goal.A, goal.B, new THREE.Quaternion());
  const n = Math.max(2, Math.min(8, Math.ceil(C0.distanceTo(goal.C) / (0.08 * (ch.root.scale.y || 1)))));
  const Rk = new THREE.Quaternion(), Tk = new THREE.Vector3(), endQ = new THREE.Quaternion(), tgt = new THREE.Vector3();
  for (let k = 1; k <= n; k++) {
    const t = k / n;
    Rk.identity().slerp(Rfull, t);
    endQ.copy(Rk).multiply(Q0);
    Tk.lerpVectors(C0, goal.C, t);
    tgt.copy(off0).applyQuaternion(Rk).negate().add(Tk);
    ik.solveLimb(ch, chain, tgt, endQ, 2);
  }
  let err = Infinity;
  for (let it = 0; it < 3; it++) {
    handFrame(app, ch, side, _E, _C, _A, _B);
    alignFrames(_A, _B, goal.A, goal.B, _q);
    rig.worldQuat(ch, chain.end, _q2).premultiply(_q);
    const target = _w.subVectors(_C, _E).applyQuaternion(_q).negate().add(goal.C);
    ik.solveLimb(ch, chain, target.clone(), _q2.clone(), 3);
    handFrame(app, ch, side, _E, _C, _A, _B);
    err = _C.distanceTo(goal.C);
    if (err < 0.005) break;
  }
  ch.applyPose();
  return err < 0.04 * (ch.root.scale.y || 1);
}
