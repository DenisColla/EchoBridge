// Regia — shared geometry and staging helpers (used through app.direction, see index.js).
//
// Everything here reads FRESH matrices (the root may have moved since the last frame) and
// works on any body (6 presets, scaled children, seated or standing). Pose edits go through
// the pose module's anatomical controls (app.posing.rig / controls: limits respected) and end
// with ch.applyPose() (contacts re-solved, garments follow); placements carry the floor
// contacts (app.posing.contacts.carry) and follow the ground (landscape terrain, exterior
// pieces). Nothing here records an undo step: index.js wraps the public calls in one step.
import * as THREE from 'three';
import { eyesWorld as gazeEyesWorld } from '../face/gaze.js';
import { feetOnFloor, seatMark } from '../pose/library.js';
import { approachSpot } from '../pose/approach.js';

export const D2R = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, 1);
const _m = new THREE.Matrix4(), _mi = new THREE.Matrix4();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();

// ---------------------------------------------------------------- natural turn (turnToward)
/** the eyes lead: of a head turn they keep this share, at most EYE_LEAD_MAX (the head stops short) */
const EYE_LEAD = 0.22, EYE_LEAD_MAX = 14 * D2R;
const EYE_PITCH = 0.3, EYE_PITCH_MAX = 10 * D2R;
/** comfortable eye range: a turn the eyes cannot cover within it moves the head, whatever the amount */
const EYE_REACH = 28 * D2R, EYE_REACH_P = 18 * D2R;
/** head-and-neck yaw split: the neck takes this share, the head the rest (limits pass the excess on) */
const NECK_YAW = 0.6, NECK_PITCH = 0.45;
/** spine twist split (abdomen / chest) of the share the torso takes */
const ABDOMEN_TWIST = 0.35;
/** 'full': the torso and the head keep up to this much of the turn (the feet do not square up) */
const FULL_RESIDUAL = 20 * D2R;
/** head tilt into a turn (rad of tilt per rad of turn, capped): a little life, never a contortion */
const TILT_PER_TURN = 0.07, TILT_MAX = 4 * D2R;
/** eyes' reach (face/gaze.js limits, a little less): within it the target counts as reached */
const EYES_YAW = 33 * D2R, EYES_PITCH = 22 * D2R;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const sign = (v) => (v < 0 ? -1 : 1);
const smooth = (t) => t * t * (3 - 2 * t);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Share of a head turn the torso follows ("chest follows head"): none for a glance, ~35 % for a big turn. */
function chestShare(absYaw) {
  if (absYaw < 10 * D2R) return 0;
  return 0.1 + 0.25 * smooth(Math.min(1, (absYaw - 10 * D2R) / (80 * D2R)));
}

/** Signed yaw (rad) from horizontal direction f to direction d: + = toward the character's left (CCW from above). */
export function yawBetween(f, d) {
  const fx = f.x, fz = f.z, dx = d.x, dz = d.z;
  return Math.atan2(fz * dx - fx * dz, fx * dx + fz * dz);
}

/** Pitch (rad) of a direction: + = up. */
export function pitchOf(d) { return Math.atan2(d.y, Math.hypot(d.x, d.z)); }

// ---------------------------------------------------------------- reading the body
/** Updates the world matrices of the character (root, rig, bones) from their current transforms. */
export function fresh(ch) { ch.root.updateMatrixWorld(true); return ch; }

const boneIdx = (ch, name) => ch.model.boneIndex.get(name);

/** World position of the head of bone `name` (fresh matrices expected). */
function bonePos(ch, name, out) { return out.setFromMatrixPosition(ch.bones[boneIdx(ch, name)].matrixWorld); }

/** Mid-eye point, world (fresh). */
export function eyesWorld(ch, out = new THREE.Vector3()) { return gazeEyesWorld(ch, out); }

/** Middle of the head (halfway along the head bone: the cranium, a little behind the eyes), world. */
export function headWorld(ch, out = new THREE.Vector3()) {
  fresh(ch);
  const i = boneIdx(ch, 'head'), b = ch.model.bones[i];
  const len = ch.jointPositions.get(b.head).distanceTo(ch.jointPositions.get(b.tail));
  return out.set(0, len * 0.5, 0).applyMatrix4(ch.bones[i].matrixWorld);
}

/** Upper chest (sternum height, on the spine line), world. */
export function chestWorld(ch, out = new THREE.Vector3()) { fresh(ch); return bonePos(ch, 'spine01', out); }

/** Pelvis (hips) center, world. */
export function pelvisWorld(ch, out = new THREE.Vector3()) { fresh(ch); return out.setFromMatrixPosition(ch.bones[0].matrixWorld); }

/**
 * Facing direction of a part, world. part: 'body' (the hips: where the person stands facing,
 * default), 'chest', 'head', 'root' (the placement only). flat (default true): horizontal unit
 * vector; flat false keeps the vertical component (e.g. where the head points).
 */
export function forward(ch, { part = 'body', flat = true } = {}, out = new THREE.Vector3()) {
  fresh(ch);
  if (part === 'root') {
    out.copy(FWD).transformDirection(ch.root.matrixWorld);
  } else {
    const name = part === 'head' ? 'head' : part === 'chest' ? 'spine01' : null;
    const i = name ? boneIdx(ch, name) : 0;
    // rest rig space -> world through the bone's current frame: M = boneWorld * restGlobal^-1
    _m.copy(ch.bones[i].matrixWorld).multiply(_mi.copy(ch.restGlobal[i]).invert());
    out.copy(FWD).transformDirection(_m);
  }
  if (flat) {
    out.y = 0;
    if (out.lengthSq() < 1e-8) out.set(Math.sin(ch.root.rotation.y), 0, Math.cos(ch.root.rotation.y));
    out.normalize();
  }
  return out;
}

/** Horizontal distance (m) between the hips of two characters. */
export function distance(a, b) {
  const p = pelvisWorld(a, _a), q = pelvisWorld(b, _b);
  return Math.hypot(q.x - p.x, q.z - p.z);
}

/**
 * Line of action between A and B (180° rule). Returns {a, b (eye points), mid, groundA, groundB
 * (hips on their floor), dir (horizontal unit A -> B), normal (horizontal unit, A's left when A
 * looks at B), length (m, horizontal), side(point) -> -1 | 0 | 1 (which side of the line a point
 * is on: +1 = the normal's side, 0 = on the line within 1 cm), cameraSide}.
 */
export function axis(app, a, b) {
  const A = eyesWorld(a), B = eyesWorld(b);
  const dir = new THREE.Vector3(B.x - A.x, 0, B.z - A.z);
  const length = dir.length();
  if (length < 1e-4) forward(a, {}, dir); else dir.divideScalar(length);
  const normal = new THREE.Vector3(dir.z, 0, -dir.x);
  const mid = A.clone().add(B).multiplyScalar(0.5);
  const pa = pelvisWorld(a), pb = pelvisWorld(b);
  const groundA = new THREE.Vector3(pa.x, a.root.position.y, pa.z), groundB = new THREE.Vector3(pb.x, b.root.position.y, pb.z);
  const side = (p) => {
    const v = (p.x - mid.x) * normal.x + (p.z - mid.z) * normal.z;
    return Math.abs(v) < 0.01 ? 0 : v > 0 ? 1 : -1;
  };
  app.camera.updateMatrixWorld();
  return { a: A, b: B, mid, groundA, groundB, dir, normal, length, side, cameraSide: side(app.camera.position) };
}

/**
 * Standing: not on a seat, the hips at standing height above the floor, the torso upright and
 * at least one foot on the floor (a stride or a slope keeps the other one up). Lying, kneeling,
 * crouching or sitting on the floor are not standing (they never spin on the spot).
 */
export function isStanding(ch) {
  if (seatMark(ch) > 0) return false;
  fresh(ch);
  const s = ch.root.scale.y || 1, floor = ch.root.getWorldPosition(_a).y;
  const hips = pelvisWorld(ch, _b).y - floor;
  if (hips < 0.65 * s) return false;
  if (eyesWorld(ch, _c).y - floor - hips < 0.4 * s) return false;
  const f = feetOnFloor(ch);
  return !!(f.L || f.R);
}

/** Lying or reclined: the spine (hips -> base of the neck) is closer to the floor than to upright. */
export function isReclined(ch) {
  fresh(ch);
  const d = bonePos(ch, 'neck01', _c).sub(pelvisWorld(ch, _d));
  return d.lengthSq() < 1e-8 || d.y / d.length() < 0.5;
}

/** Seated on a chair / stool / sofa (a seat pose fitted to a seat height). */
export const isSeated = (ch) => seatMark(ch) > 0;

// ---------------------------------------------------------------- ground and placement
/** Ground height under world (x, z): exterior pieces (sidewalks…), landscape terrain, else 0. */
export function groundAt(app, x, z) {
  const c = app.city?.groundY ? app.city.groundY(x, z) : null;
  if (Number.isFinite(c)) return c;
  const l = app.landscapes?.heightAt ? app.landscapes.heightAt(x, z) : 0;
  return Number.isFinite(l) ? l : 0;
}

/** Placement events (as the pose module sends them after moving a character). */
function placedEvents(app, ch) {
  ch.dispatchEvent({ type: 'placement' });
  app.dispatchEvent({ type: 'placement', character: ch });
  app.invalidate();
}

/**
 * Free standing spot for ch nearest to worldPos (props, room walls and other people avoided,
 * ground followed). Returns {position, exact (worldPos itself was free)} or null.
 */
export function freeSpot(app, ch, worldPos) {
  if (!app.posing?.rig || !worldPos) return null;
  const P = new THREE.Vector3(worldPos.x, worldPos.y || 0, worldPos.z);
  const ctx = { app, rig: app.posing.rig, groundAt: (x, z) => groundAt(app, x, z) };
  const spot = approachSpot(ctx, ch, P, { exact: true });
  if (!spot) return null;
  return { position: spot, exact: Math.hypot(spot.x - P.x, spot.z - P.z) < 0.01 };
}

/**
 * Moves ch to worldPos facing yaw (rad, world: 0 = +Z), feet on the ground there. check (default
 * true): a spot taken by furniture, a wall or another person gives the nearest free one. Floor
 * contacts come along; contacts that cannot be reached any more are let go. Returns
 * {position, rotationY, exact, released: [effectors]} or null.
 */
export function placeAt(app, ch, worldPos, yaw = null, { check = true } = {}) {
  if (!ch || !worldPos) return null;
  const y0 = Number.isFinite(yaw) ? yaw : ch.root.rotation.y;
  let pos, exact = true;
  if (check) {
    const s = freeSpot(app, ch, worldPos);
    if (!s) return null;
    pos = s.position; exact = s.exact;
  } else pos = new THREE.Vector3(worldPos.x, groundAt(app, worldPos.x, worldPos.z), worldPos.z);
  const contacts = app.posing?.contacts;
  const move = () => {
    ch.root.position.copy(pos);
    ch.root.rotation.y = wrapAngle(y0);
    ch.root.updateMatrixWorld(true);
  };
  if (contacts) contacts.carry(ch, move); else move();
  placedEvents(app, ch);
  const released = contacts ? contacts.releaseLost(ch) : [];
  return { position: pos.clone(), rotationY: ch.root.rotation.y, exact, released };
}

/**
 * Turns the whole character on the ground by `angle` (rad, + = to its left) about its hips:
 * the hips stay on their spot, the feet follow the ground, floor contacts come along.
 */
export function turnBody(app, ch, angle) {
  if (!Number.isFinite(angle) || Math.abs(angle) < 1e-4) return [];
  const P = pelvisWorld(ch, new THREE.Vector3());
  const pos = ch.root.position;
  const onGround = Math.abs(pos.y - groundAt(app, pos.x, pos.z)) < 0.03 * (ch.root.scale.y || 1);
  const ox = P.x - pos.x, oz = P.z - pos.z;
  const c = Math.cos(angle), s = Math.sin(angle);
  const rx = ox * c + oz * s, rz = -ox * s + oz * c;
  const contacts = app.posing?.contacts;
  const move = () => {
    ch.root.rotation.y = wrapAngle(ch.root.rotation.y + angle);
    pos.x = P.x - rx; pos.z = P.z - rz;
    if (onGround) pos.y = groundAt(app, pos.x, pos.z);
    ch.root.updateMatrixWorld(true);
  };
  if (contacts) contacts.carry(ch, move); else move();
  placedEvents(app, ch);
  return contacts ? contacts.releaseLost(ch) : [];
}

// ---------------------------------------------------------------- the turn itself
/** sign of the head's yaw / pitch response to each control axis (same rig for every body): measured once */
let CAL = null;
function calibrate(rig, controls, ch) {
  if (CAL) return CAL;
  const snap = ch.poseQuat.map((q) => q.clone());
  const off = ch.rootOffset.clone();
  // [yaw, pitch, tilt] of the head: tilt = how far its top leans to the character's left
  const measure = () => {
    rig.refreshAll(ch);
    const d = forward(ch, { part: 'head', flat: false }, new THREE.Vector3()), f = forward(ch, {}, new THREE.Vector3());
    const i = boneIdx(ch, 'head');
    _m.copy(ch.bones[i].matrixWorld).multiply(_mi.copy(ch.restGlobal[i]).invert());
    const up = UP.clone().transformDirection(_m);
    return [yawBetween(f, d), pitchOf(d), up.x * f.z - up.z * f.x];
  };
  const restore = () => { ch.poseQuat.forEach((q, i) => q.copy(snap[i])); ch.rootOffset.copy(off); rig.refreshAll(ch); };
  const probe = (id, key, which) => {
    const c = controls.get(id), k = c.axes.findIndex((a) => a.key === key);
    const base = measure();
    rig.write(ch, c, k, rig.read(ch, c, k) + 0.1, false);
    const r = measure();
    restore();
    const d = r[which] - base[which];
    return Math.abs(d) < 1e-5 ? 1 : sign(d);
  };
  fresh(ch);
  CAL = {
    headRot: probe('head', 'rot', 0), neckRot: probe('neck', 'rot', 0), chestRot: probe('chest', 'rot', 0), abdomenRot: probe('abdomen', 'rot', 0),
    headFlex: probe('head', 'flex', 1), neckFlex: probe('neck', 'flex', 1), headLat: probe('head', 'lat', 2),
  };
  return CAL;
}

/**
 * Adds `delta` (rad) to an axis of a control, within its limits. Returns the part that did not
 * fit (rad, same sign convention), so it can go to another joint.
 */
function push(rig, ch, ctrl, key, delta) {
  if (!ctrl || !delta) return delta || 0;
  const k = ctrl.axes.findIndex((a) => a.key === key);
  if (k < 0) return delta;
  const cur = rig.read(ch, ctrl, k);
  const r = rig.write(ch, ctrl, k, cur + delta);
  return cur + delta - r.value;
}

/** Sets an axis of a control to `value` (rad, relative to rest), within its limits. */
function setAxis(rig, ch, ctrl, key, value) {
  const k = ctrl ? ctrl.axes.findIndex((a) => a.key === key) : -1;
  if (k >= 0) rig.write(ch, ctrl, k, value);
}

/**
 * Natural turn toward a world point (see index.js turnToward for the contract). Mutates the pose
 * (ch.applyPose() at the end), the placement for body 'full' and the gaze; records nothing.
 * Returns {yaw, pitch, body, chest, head, eyes (deg), reached, mode}.
 */
export function turnTowardPoint(app, ch, T, { amount = 1, body = 'chest', square = false, eyes = true } = {}) {
  const posing = app.posing;
  const rig = posing?.rig, controls = posing?.controls;
  amount = clamp(Number.isFinite(amount) ? amount : 1, 0, 1);
  let mode = ['eyes', 'head', 'chest', 'full'].includes(body) ? body : 'chest';
  if (!rig || !controls) mode = 'eyes';
  // a seated or lying person does not spin on the spot: the torso turns instead; a lying one
  // does not twist on the floor either: only the head (and the eyes)
  if (mode === 'full' && !isStanding(ch)) mode = 'chest';
  if ((mode === 'chest' || mode === 'full') && isReclined(ch)) mode = 'head';
  const out = { yaw: 0, pitch: 0, body: 0, chest: 0, head: 0, eyes: 0, reached: false, mode };
  fresh(ch);

  // 1) whole body on the ground (feet turn; up to FULL_RESIDUAL is left to the torso / head)
  if (mode === 'full') {
    const F = forward(ch, {}, _a), P = pelvisWorld(ch, _b);
    _c.set(T.x - P.x, 0, T.z - P.z);
    if (_c.lengthSq() > 1e-6) {
      const want = yawBetween(F, _c) * amount;
      const turn = square ? want : want - clamp(want, -FULL_RESIDUAL, FULL_RESIDUAL);
      if (Math.abs(turn) > 1 * D2R) { turnBody(app, ch, turn); out.body = turn / D2R; }
    }
    fresh(ch);
  }

  // 2) torso, neck and head (iterative: the measured head direction is driven to the wanted one)
  if (mode !== 'eyes') {
    const cal = calibrate(rig, controls, ch);
    const C = { head: controls.get('head'), neck: controls.get('neck'), chest: controls.get('chest'), abdomen: controls.get('abdomen') };
    const F = forward(ch, {}, new THREE.Vector3()); // the hips do not move below
    const want = () => {
      const E = eyesWorld(ch, _a);
      _d.subVectors(T, E);
      const Y = yawBetween(F, _d), Pt = pitchOf(_d);
      const eyeY = sign(Y) * Math.min(Math.abs(Y) * EYE_LEAD, EYE_LEAD_MAX);
      const eyeP = sign(Pt) * Math.min(Math.abs(Pt) * EYE_PITCH, EYE_PITCH_MAX);
      // amount scales the head's part, but the head always turns enough for the eyes to reach
      // comfortably (a glance at something far to the side still turns the head a little)
      let HY = (Y - eyeY) * amount, HP = (Pt - eyeP) * amount;
      if (Math.abs(Y - HY) > EYE_REACH) HY = Y - sign(Y - HY) * EYE_REACH;
      if (Math.abs(Pt - HP) > EYE_REACH_P) HP = Pt - sign(Pt - HP) * EYE_REACH_P;
      return { Y, P: Pt, HY, HP };
    };
    let w = want();
    out.yaw = w.Y / D2R; out.pitch = w.P / D2R;
    if (mode === 'chest' || mode === 'full') {
      // the torso follows the head: an absolute share of the turn, abdomen + chest
      const S = chestShare(Math.abs(w.HY)) * w.HY;
      setAxis(rig, ch, C.abdomen, 'rot', S * ABDOMEN_TWIST * cal.abdomenRot);
      setAxis(rig, ch, C.chest, 'rot', S * (1 - ABDOMEN_TWIST) * cal.chestRot);
      out.chest = S / D2R;
    }
    // a slight tilt of the head toward the side it turns to (as the neck couples a turn with a
    // side bend); absolute, so repeated turns do not pile up
    setAxis(rig, ch, C.head, 'lat', clamp(w.HY * TILT_PER_TURN, -TILT_MAX, TILT_MAX) * cal.headLat);
    for (let it = 0; it < 6; it++) {
      rig.refreshAll(ch);
      const H = forward(ch, { part: 'head', flat: false }, _c);
      if (it) w = want();
      const dy = w.HY - yawBetween(F, H), dp = w.HP - pitchOf(H);
      if (Math.abs(dy) < 0.3 * D2R && Math.abs(dp) < 0.3 * D2R) break;
      // yaw: neck and head share it; what a joint cannot take goes to the other, then to the torso
      let left = push(rig, ch, C.neck, 'rot', dy * NECK_YAW * cal.neckRot) * cal.neckRot;
      left = push(rig, ch, C.head, 'rot', (dy * (1 - NECK_YAW) + left) * cal.headRot) * cal.headRot;
      if (Math.abs(left) > 1e-4) left = push(rig, ch, C.neck, 'rot', left * cal.neckRot) * cal.neckRot;
      if (Math.abs(left) > 1e-4 && (mode === 'chest' || mode === 'full')) {
        left = push(rig, ch, C.chest, 'rot', left * (1 - ABDOMEN_TWIST) * cal.chestRot) * cal.chestRot + left * ABDOMEN_TWIST;
        push(rig, ch, C.abdomen, 'rot', left * cal.abdomenRot);
      }
      // pitch: neck and head (the eyes do the rest)
      let lp = push(rig, ch, C.neck, 'flex', dp * NECK_PITCH * cal.neckFlex) * cal.neckFlex;
      lp = push(rig, ch, C.head, 'flex', (dp * (1 - NECK_PITCH) + lp) * cal.headFlex) * cal.headFlex;
      if (Math.abs(lp) > 1e-4) push(rig, ch, C.neck, 'flex', lp * cal.neckFlex);
    }
    rig.refreshAll(ch);
    ch.applyPose();
    const H = forward(ch, { part: 'head', flat: false }, _c);
    out.head = yawBetween(F, H) / D2R;
    w = want();
    const ey = w.Y - yawBetween(F, H), ep = w.P - pitchOf(H);
    out.eyes = ey / D2R;
    out.reached = Math.abs(ey) <= EYES_YAW && Math.abs(ep) <= EYES_PITCH;
  } else {
    const H = forward(ch, { part: 'head', flat: false }, _c);
    _d.subVectors(T, eyesWorld(ch, _a));
    const ey = yawBetween(H, _d), ep = pitchOf(_d) - pitchOf(H);
    out.yaw = ey / D2R; out.eyes = ey / D2R;
    out.reached = Math.abs(ey) <= EYES_YAW && Math.abs(ep) <= EYES_PITCH;
  }

  // 3) the eyes on the point (face module: limits, lids follow a vertical gaze)
  if (eyes && app.face?.setLookAtPoint) app.face.setLookAtPoint(ch, T.clone());
  app.invalidate();
  return out;
}

/** Turns a 3D target given as a character (its eyes), a Vector3, [x, y, z] or {x, y, z} into a world point. */
export function targetPoint(t) {
  if (!t) return null;
  if (t.root && t.bones) return eyesWorld(t, new THREE.Vector3());
  if (t.isVector3) return t.clone();
  if (Array.isArray(t)) return new THREE.Vector3(+t[0] || 0, +t[1] || 0, +t[2] || 0);
  if (Number.isFinite(t.x) && Number.isFinite(t.z)) return new THREE.Vector3(t.x, +t.y || 0, t.z);
  return null;
}

export { UP };
