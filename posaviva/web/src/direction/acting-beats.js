// Regia › Recitazione — the acting beats (owned by the Recitazione section).
//
// A beat is a moment of a scene played by a character, on the situation it finds: standing or
// seated (the hips and legs of a seated body stay), props held and contacts kept, the set around
// it (a door, a desk, a wall), the partner it plays toward. Every beat has three takes
// (VARIANTS: Accennata / Visibile / Marcata) that differ in how far the body goes, never in what
// it does. A beat is deterministic from its starting state: playing another take (or another
// beat) on the same character starts again from the state before the beat (its "base", kept in
// the section state while the pose is still the beat's), so takes never pile up.
//
// Bodies are posed with attitude layers in the pose library's authoring format (weight shift,
// head leads, chest follows, asymmetry) blended from a balanced stance, then the head and eyes
// find their target (app.direction.turnToward), hands go to real points (door handles, the
// desk top, the mouth, the partner's shoulder) with contacts where they rest on something.
import * as THREE from 'three';
import {
  VARIANTS, D2R, clamp, fresh, scaleOf, boneWorld, rootForward, leftOf, situation, busyLimbs, armBones, handBones,
  snapshotOf, restoreSnapshot, sigOf, blendDef, applyLayer, landmarks, vertexWorld, headFrame, placeHand, shapeHand,
  palmWorld, setFace, setGaze, lookAt, UP, separation, addAxis,
} from './acting-body.js';
import { findDoor, findTable, edgesOf, addDesk, findWalls, surfaceAhead, standSpot } from './acting-find.js';
import { applyPosePreset } from '../pose/library.js';

const _v = new THREE.Vector3(), _w = new THREE.Vector3();

/** Balanced standing (both feet under the hips, arms hanging): the start of every blend. */
const NEUTRAL = {
  root: [0, 0, 0], spine: [2, 0, 0], neck: [-2, 0, 0], head: [1, 0, 0],
  'clav.LR': [2, 0, 2], 'arm.LR': [2, 8, 40], 'fore.LR': [22, 10, 0], 'wrist.LR': [2, 0, 8], 'hand.LR': 'relaxed',
  'thigh.LR': [0, -6, 1], 'knee.LR': -2, 'foot.LR': [0, 0, 4],
};
/** arms of a relaxed stance (for keys a layer leaves out) */
const ARMS_DOWN_L = { 'clav.L': [2, 0, 2], 'arm.L': [2, 8, 40], 'fore.L': [22, 10, 0], 'wrist.L': [2, 0, 8], 'hand.L': 'relaxed' };
const ARMS_DOWN_R = { 'clav.R': [2, 0, 2], 'arm.R': [2, 8, 40], 'fore.R': [22, 10, 0], 'wrist.R': [2, 0, 8], 'hand.R': 'relaxed' };

const other = (s) => (s === 'L' ? 'R' : 'L');
const pick = (vi, a) => a[Math.min(vi, a.length - 1)];

// ---------------------------------------------------------------- measuring
function jointPos(ch, bone) {
  const i = ch.model.boneIndex.get(bone);
  return i === undefined ? null : ch.jointPositions.get(ch.model.bones[i].head);
}
/** Shoulder -> palm length of an arm (m, world scale). */
function armLength(ch, side) {
  const s = scaleOf(ch);
  const a = jointPos(ch, `upperarm01.${side}`), b = jointPos(ch, `lowerarm01.${side}`), c = jointPos(ch, `wrist.${side}`), d = jointPos(ch, `finger3-1.${side}`);
  if (!a || !b || !c || !d) return 0.6 * s;
  return (a.distanceTo(b) + b.distanceTo(c) + 0.55 * c.distanceTo(d)) * s;
}
/** Hip height (m) of the standing rest body. */
const hipHeight = (ch) => (ch.restLocalPos?.[0]?.y || 0.85) * scaleOf(ch);

/** Signed yaw (rad, + = character's left) from the hips' facing to point T. */
function yawTo(dir, ch, T) {
  const F = dir.forward(ch, {}, new THREE.Vector3()), P = dir.pelvisWorld(ch, new THREE.Vector3());
  return dir.yawBetween(F, new THREE.Vector3(T.x - P.x, 0, T.z - P.z));
}

/** Where a beat looks when nobody is there to look at: the camera. */
function cameraPoint(app) { app.camera.updateMatrixWorld(); return app.camera.position.clone(); }

/** Head (and eyes) toward T without the torso (the beat set the torso). */
function headToward(ctx, ch, T, amount = 1, body = 'head') {
  return ctx.dir.turnToward(ch, T, { body, amount, label: 'recita', commit: false });
}

/** Keeps busy hands (holding / pinned) and their fingers as they are. */
function keepBusy(app, ch, extra = []) {
  const keep = [...extra];
  const busy = busyLimbs(app, ch);
  for (const eff of Object.keys(busy)) {
    const side = eff.slice(-1);
    if (eff.startsWith('hand')) keep.push(...armBones(side));
    else keep.push(...['upperleg01', 'upperleg02', 'lowerleg01', 'lowerleg02', 'foot', 'toe1-1', 'toe2-1', 'toe3-1', 'toe4-1', 'toe5-1'].map((b) => `${b}.${side}`));
  }
  return { keep, busy };
}

/** The free hand of a pair of preferences (a hand holding a prop or pinned is not free). */
function freeHand(busy, prefer) {
  if (!busy['hand.' + prefer]) return prefer;
  if (!busy['hand.' + other(prefer)]) return other(prefer);
  return null;
}

/**
 * Plays a layer on ch for its situation. opts: {mirror, touch, keep, stand, armsFree: sides whose
 * arms the layer drives on a seated body (the others stay as they rest)}.
 */
function play(ctx, ch, def, { mirror = false, touch = null, keep = [], stand = false, armsFree = ['L', 'R'], sit = null } = {}) {
  const { app } = ctx;
  const S = sit || situation(ctx.dir, ch);
  const k = keepBusy(app, ch, keep);
  if (S !== 'stand' && !stand) {
    // seated: the arms the beat does not use rest where they are (on the thighs, the armrests…)
    for (const s of ['L', 'R']) {
      const authored = mirror ? other(s) : s; // which authored side lands on this body side
      if (!armsFree.includes(authored)) k.keep.push(...armBones(s));
    }
  }
  // a touch on a busy hand is dropped (the prop stays in it)
  let t = touch;
  if (t) {
    t = { ...t };
    for (const sd of Object.keys(t)) {
      const bodySide = sd; // touch keys are body sides
      if (k.busy['hand.' + bodySide] || k.keep.includes(`wrist.${bodySide}`)) delete t[sd];
    }
    if (!Object.keys(t).length) t = null;
  }
  applyLayer(app, ch, def, { mirror, situation: S, keep: k.keep, touch: t, stand });
  return S;
}

/** Touch spec on a landmark for an authored side (applyLayer mirrors nothing: give the body side). */
function touchOn(side, vertex, standoff) { return { [side]: [vertex, standoff] }; }

/**
 * A palm laid on the body at a landmark vertex: `standoff` m out along the skin normal (clothes,
 * hand thickness), palm facing the skin, fingers up and across the body (`up` share of up).
 */
function handOnBody(app, ch, side, vertex, standoff, up = 0.6) {
  const s = scaleOf(ch);
  const n = new THREE.Vector3();
  const P = vertexWorld(ch, vertex, new THREE.Vector3(), n);
  n.normalize();
  const L = leftOf(rootForward(ch));
  const across = L.clone().multiplyScalar(side === 'R' ? 1 : -1); // the right hand reaches to the left
  placeHand(app, ch, side, P.clone().addScaledVector(n, standoff * s), { palmDir: n.clone().negate(), fingerDir: UP.clone().multiplyScalar(up).addScaledVector(across, 1 - up) });
  shapeHand(ch, side, 'open', 0.75);
}

// ---------------------------------------------------------------- the beats
/**
 * Beat definition: {id, label, icon, hint, partner: 'need'|'use'|'none', stands, modifies(ctx) ->
 * characters it re-poses, run(ctx) -> {text, info?}}. ctx = {app, dir, ch, partner, vi, v, t}.
 */
export const BEATS = [];
const def = (b) => { BEATS.push(b); return b; };

// --------------------------------------------------------------- Si volta
// Turns back over the shoulder toward the partner (or the camera): weight on the front foot,
// the back heel up, the hips open a little, the chest follows the head, the eyes lead.
const TURN = {
  root: [0, -7, 0], spine: [3, 0, -5], neck: [-2, 0, 0],
  'clav.L': [10, 0, 2], 'clav.R': [-4, 0, 4],
  'arm.L': [18, 10, 37], 'fore.L': [10, 14, 0], 'wrist.L': [2, 0, 8],
  'arm.R': [-12, 6, 38], 'fore.R': [14, 16, 0], 'wrist.R': [2, 0, 8], 'hand.LR': 'relaxed',
  'thigh.R': [6, -6, -5], 'knee.R': -3, 'foot.R': [0, 0, 6],
  'thigh.L': [-14, -18, 7], 'knee.L': -32, 'foot.L': [-22, 0, 6],
};
def({
  id: 'turn', label: 'Si volta', icon: 'turnBack', hint: 'Si gira sulla spalla verso l’altro', partner: 'use',
  modifies: (c) => [c.ch],
  run(c) {
    const { app, dir, ch, vi, t } = c;
    const T = c.partner ? dir.eyesWorld(c.partner, new THREE.Vector3()) : cameraPoint(app);
    const Y = yawTo(dir, ch, T), side = Y >= 0 ? 'L' : 'R', aY = Math.abs(Y) / D2R;
    const S = situation(dir, ch);
    if (S === 'lie') {
      headToward(c, ch, T, pick(vi, [0.7, 0.9, 1]));
    } else {
      // hips open toward the turn (standing), the back twists a share, the head does the rest
      const hips = S === 'stand' ? clamp(aY * 0.16, 0, 18) * t : 0;
      const share = S === 'stand' ? pick(vi, [0.14, 0.26, 0.4]) : pick(vi, [0.2, 0.34, 0.48]);
      const cap = S === 'stand' ? pick(vi, [14, 26, 40]) : pick(vi, [18, 30, 42]);
      const twist = clamp((aY - hips) * share, 0, cap);
      const d = blendDef(NEUTRAL, TURN, t, { root: [0, 0, hips], spine: [0, twist, 0] });
      play(c, ch, d, { mirror: side === 'R', armsFree: [] });
      headToward(c, ch, T, pick(vi, [0.78, 0.92, 1]));
    }
    setFace(app, ch, pick(vi, [{ fine: { browsUp: 0.22 } }, { preset: 'surprised', intensity: 0.28, fine: { browsUp: 0.1 } }, { preset: 'surprised', intensity: 0.6, fine: { mouthOpen: 0.1 } }]));
    return { text: `${ch.name} si volta verso ${c.partner ? c.partner.name : 'la camera'}` };
  },
});

// --------------------------------------------------------------- Esita alla porta
// At the nearest door: the hand on the handle (or on the frame), weight on the back foot, the
// body a little turned away, the head turned back toward the partner (or the camera).
const DOOR = {
  root: [4, -6, -7], spine: [5, -4, -3], neck: [-2, 0, 0],
  'clav.L': [-4, 0, -2], 'arm.L': [-38, 4, 30], 'fore.L': [6, 6, 0], 'wrist.L': [0, 0, -6], 'hand.L': 'half',
  'clav.R': [4, 0, 4], 'arm.R': [6, 10, 38], 'fore.R': [26, 12, 0], 'wrist.R': [2, 0, 8], 'hand.R': 'relaxed',
  'thigh.R': [-6, -8, -4], 'knee.R': -2, 'foot.R': [0, 0, 8],
  'thigh.L': [14, -12, 6], 'knee.L': -12, 'foot.L': [8, 0, 6],
};
/** the free hand pressed to the chest (Marcata) */
const CHEST_HAND_R = { 'clav.R': [-6, 0, -2], 'arm.R': [-28, 44, 28], 'fore.R': [-96, 14, 0], 'wrist.R': [0, 0, 6], 'hand.R': 'half' };
def({
  id: 'door', label: 'Esita alla porta', icon: 'door', hint: 'Mano sulla maniglia, si gira indietro', partner: 'use', stands: true,
  modifies: (c) => [c.ch],
  run(c) {
    const { app, dir, ch, vi, t } = c;
    const s = scaleOf(ch);
    const door = findDoor(app, ch);
    const lookT = () => (c.partner ? dir.eyesWorld(c.partner, new THREE.Vector3()) : cameraPoint(app));
    const face = pick(vi, [{ fine: { browsInner: 0.35, lipsTight: 0.25 } }, { preset: 'scared', intensity: 0.22, fine: { browsInner: 0.35, lipsTight: 0.2 } }, { preset: 'scared', intensity: 0.48, fine: { browsInner: 0.45, mouthOpen: 0.06 } }]);
    const busy = busyLimbs(app, ch);
    if (!door || door.blocked) {
      // no door around (or furniture in front of it): a hesitation on the spot (a hand half raised,
      // weight back, a look back)
      const S = situation(dir, ch);
      const hand = freeHand(busy, 'L');
      const d = blendDef(NEUTRAL, DOOR, t);
      // kneeling or crouching (after a hug, a consolation…): gets up to hesitate; on a seat stays seated
      const up = S === 'seat' && !dir.isSeated(ch);
      play(c, ch, d, { armsFree: hand ? ['L'] : [], mirror: hand === 'R', stand: up });
      if (hand && S !== 'lie') {
        fresh(ch);
        const f = rootForward(ch), L = leftOf(f);
        const sh = boneWorld(ch, `upperarm01.${hand}`, new THREE.Vector3());
        const palm = sh.clone().addScaledVector(f, (0.26 + 0.06 * t) * s).addScaledVector(UP, -0.18 * s).addScaledVector(L, (hand === 'L' ? -0.08 : 0.08) * s);
        placeHand(app, ch, hand, palm, { palmDir: L.clone().multiplyScalar(hand === 'L' ? -1 : 1).add(f.clone().multiplyScalar(0.6)), fingerDir: UP.clone().add(f) });
        shapeHand(ch, hand, 'half', 0.8);
      }
      headToward(c, ch, lookT(), pick(vi, [0.75, 0.92, 1]));
      setFace(app, ch, face);
      const what = door?.blocked?.type?.label;
      return { text: `${ch.name} esita`, info: door ? `${what ? `${what[0].toUpperCase()}${what.slice(1)} davanti` : 'Qualcosa davanti'} alla porta: esita sul posto` : 'Nessuna porta qui vicino: esita sul posto' };
    }
    // stand before the door on the handle side: the handle comes to the hand of that side
    const f = door.normal.clone().negate(); // facing the door
    const L = leftOf(f);
    const grip = door.handle && !door.open ? door.handle.clone() : door.jamb.clone();
    const toGrip = (grip.x - door.center.x) * L.x + (grip.z - door.center.z) * L.z;
    let side = toGrip >= 0 ? 'L' : 'R';
    if (busy['hand.' + side]) side = other(side);
    const reach = armLength(ch, side);
    const away = (door.handle && !door.open ? 0.78 : 0.62) * reach + pick(vi, [0.06, 0.03, 0.04]) * s;
    const lateral = (side === 'L' ? -1 : 1) * 0.2 * s;
    const want = new THREE.Vector3(grip.x, 0, grip.z).addScaledVector(door.normal, away).addScaledVector(L, lateral);
    // the hesitant body is turned a little from the door, away from the hand
    const yaw = Math.atan2(f.x, f.z) + (side === 'L' ? -1 : 1) * pick(vi, [4, 8, 12]) * D2R;
    // (the door itself is no obstacle: its open leaf's box covers the space in front of it)
    // (a cabinet or a plant beside the door may push the spot aside: the arm still reaches out)
    const spot = standSpot(app, ch, want.x, want.z, { ignore: [door.prop] });
    if (!spot.free || spot.moved > 0.6 * s) dir.fail('Non c’è spazio davanti alla porta');
    dir.placeAt(ch, new THREE.Vector3(spot.x, 0, spot.z), yaw, { check: false, label: 'recita', commit: false });
    const d = blendDef(NEUTRAL, DOOR, t, null, vi === 2 ? CHEST_HAND_R : null);
    const LM = landmarks(ch);
    const chestHand = vi === 2 && !busy['hand.' + other(side)];
    play(c, ch, d, { mirror: side === 'R', stand: true });
    // Marcata: the free hand pressed to the chest (palm on the sternum)
    if (chestHand) { handOnBody(app, ch, other(side), LM.sternum, 0.035, 0.45); shapeHand(ch, other(side), 'half', 0.7); }
    const eff = 'hand.' + side;
    let onIt = false;
    if (vi === 0) {
      // Accennata: the hand stops short of the handle, fingers half closed
      const hover = grip.clone().addScaledVector(door.normal, 0.09 * s).addScaledVector(UP, 0.04 * s);
      placeHand(app, ch, side, hover, { palmDir: L.clone().multiplyScalar(side === 'L' ? -1 : 1).addScaledVector(door.normal, -0.5), fingerDir: f.clone().addScaledVector(UP, 0.3) });
      shapeHand(ch, side, 'half', 0.7);
    } else if (door.handle && !door.open) {
      // on the handle: palm on the lever, a real contact (follows the door)
      const r = app.posing.contacts.pinTo(ch, eff, grip.clone().addScaledVector(door.normal, 0.02 * s).addScaledVector(UP, 0.012), UP.clone(), { keep: true, target: { prop: door.prop }, tangent: f });
      ch.applyPose();
      onIt = !!r?.ok;
      shapeHand(ch, side, 'grip', 0.85);
    } else {
      // on the frame: palm flat on the casing at shoulder height
      const r = app.posing.contacts.pinTo(ch, eff, grip, door.normal.clone(), { keep: true, target: { prop: door.prop }, tangent: UP.clone() });
      ch.applyPose();
      onIt = !!r?.ok;
      shapeHand(ch, side, 'open', 0.8);
    }
    if (vi > 0 && !onIt) {
      // out of reach after all (a crowded doorway): no contact left hanging, the hand reaches
      // toward it as far as the arm goes
      app.posing.contacts.remove(ch, eff);
      ch.applyPose();
      fresh(ch);
      const sh = boneWorld(ch, `upperarm01.${side}`, new THREE.Vector3());
      const toG = grip.clone().sub(sh);
      const far = Math.min(toG.length(), 0.92 * armLength(ch, side));
      placeHand(app, ch, side, sh.clone().addScaledVector(toG.normalize(), far), { palmDir: door.normal.clone().negate(), fingerDir: UP.clone().addScaledVector(f, 0.4) });
      shapeHand(ch, side, 'half', 0.6);
    }
    headToward(c, ch, lookT(), pick(vi, [0.75, 0.92, 1]), vi === 2 ? 'chest' : 'head');
    setFace(app, ch, face);
    const handle = door.handle && !door.open;
    const info = vi === 0 ? (handle ? 'Mano verso la maniglia' : 'Mano verso lo stipite')
      : onIt ? (handle ? 'Mano sulla maniglia' : 'Mano sullo stipite')
      : (handle ? 'La mano non arriva alla maniglia' : 'La mano non arriva allo stipite') + ': la tende verso la porta';
    return { text: `${ch.name} esita alla porta`, info };
  },
});

// --------------------------------------------------------------- Sussurra
// Leans to the partner's ear, a cupped hand at the mouth; the partner listens, eyes aside. A tall
// listener bends down to a short whisperer (and a short one stands on tiptoe in the strong take);
// a whisperer standing over a seated listener bends from the hips. The two bodies never overlap.
const WHISPER = {
  root: [-4, -4, 0], spine: [-6, 0, 0], neck: [-6, 0, 0],
  'clav.L': [-4, 0, -6], 'arm.L': [-62, -10, 26], 'fore.L': [-106, -20, 0], 'wrist.L': [0, 0, 8], 'hand.L': 'cup',
  'thigh.R': [4, -8, -3], 'knee.R': -6, 'foot.R': [0, 0, 6],
  'thigh.L': [-4, -14, 6], 'knee.L': -18, 'foot.L': [-8, 0, 6],
};
def({
  id: 'whisper', label: 'Sussurra', icon: 'whisper', hint: 'All’orecchio, mano a coppa', partner: 'need', stands: false,
  modifies: (c) => [c.ch, c.partner],
  run(c) {
    const { app, dir, ch, vi, t } = c;
    const B = c.partner;
    const s = scaleOf(ch);
    const LM = landmarks(ch);
    const SA = situation(dir, ch), SB = situation(dir, B);
    if (SA === 'lie') dir.fail(`${ch.name} è sdraiato: prima fallo alzare`);
    const mouthH = (dir.eyesWorld(ch, new THREE.Vector3()).y - ch.root.position.y) - 0.07 * s; // mouth over the floor (standing)
    const hips = hipHeight(ch);
    // B's ear nearer to A, and the side it opens to
    const A0 = dir.eyesWorld(ch, new THREE.Vector3());
    const earOf = (side) => {
      fresh(B);
      const ear = vertexWorld(B, side === 'L' ? LM.earL : LM.earR, new THREE.Vector3());
      const HB = dir.headWorld(B, new THREE.Vector3());
      const out = new THREE.Vector3(ear.x - HB.x, 0, ear.z - HB.z);
      if (out.lengthSq() < 1e-6) out.set(1, 0, 0);
      return { side, ear, out: out.normalize() };
    };
    // a seated whisperer and a standing listener: the listener comes beside the chair (facing the
    // same way) and goes down to the whisperer's mouth
    if (SA !== 'stand' && SB === 'stand') {
      fresh(ch);
      const sB = scaleOf(B);
      const fA = rootForward(ch), latA = leftOf(fA);
      const PA = dir.pelvisWorld(ch, new THREE.Vector3());
      const toB = (B.root.position.x - PA.x) * latA.x + (B.root.position.z - PA.z) * latA.z >= 0 ? 1 : -1;
      const want = PA.clone().addScaledVector(latA, toB * 0.5 * sB).addScaledVector(fA, 0.08 * sB);
      const f = standSpot(app, B, want.x, want.z, { ignore: [ch] });
      if (f.free && f.moved < 0.4) {
        dir.placeAt(B, new THREE.Vector3(f.x, 0, f.z), Math.atan2(fA.x, fA.z), { check: false, label: 'recita', commit: false });
        const earSide = toB > 0 ? 'R' : 'L'; // B stands on A's left: A is on B's right
        const lips = vertexWorld(ch, LM.lips, new THREE.Vector3());
        if (earOf(earSide).ear.y - lips.y > 0.3 * sB) { applyPosePreset(B, 'kneel_one', { mirror: earSide === 'L', keepHands: Object.values(busyLimbs(app, B)).includes('hold') }); fresh(B); }
        bendDown(c, B, earSide, lips.y + 0.02 * s);
        apart(c, B, ch, latA.clone().multiplyScalar(toB), ['arm', 'fore']);
      }
    }
    const sides = ['L', 'R'].map(earOf).sort((p, q) => hdist(p.ear, A0) - hdist(q.ear, A0)).map((e) => e.side);
    // a listener taller than the whisperer can reach bends toward A (sideways, then forward); much
    // taller (an adult and a child) goes down on one knee first
    const reachY = ch.root.position.y + mouthH + (vi === 2 ? 0.035 * s : 0.01 * s);
    if (SA === 'stand' && SB === 'stand') {
      const gap0 = earOf(sides[0]).ear.y - reachY;
      if (gap0 > 0.3 * scaleOf(B)) {
        // the knee on the floor is the one on A's side (the body opens toward the whisper)
        applyPosePreset(B, 'kneel_one', { mirror: sides[0] === 'L', keepHands: Object.values(busyLimbs(app, B)).includes('hold') });
        fresh(B);
      }
      bendDown(c, B, sides[0], reachY);
    }
    let choice = null;
    for (const side of sides) {
      const E = earOf(side);
      const M = E.ear.clone().addScaledVector(E.out, 0.085 * Math.max(0.8, s));
      if (SA !== 'stand') { choice = { ...E, M, lean: 0, spot: null }; break; }
      // how far A bends forward to bring the mouth down to the ear (none when the ear is higher)
      const floor = dir.groundAt(M.x, M.z);
      const drop = floor + mouthH - M.y;
      const r = mouthH - hips;
      const lean = drop > 0.02 ? Math.acos(clamp(1 - drop / Math.max(0.2, r), -1, 1)) : 0;
      const leanC = Math.min(lean, 55 * D2R);
      const fwd = r * Math.sin(leanC) + 0.1 * s;
      const spot = new THREE.Vector3(M.x, floor, M.z).addScaledVector(E.out, fwd);
      // (B is no obstacle here: the bodies are kept apart below, closer than footprints allow)
      const f = standSpot(app, ch, spot.x, spot.z, { ignore: [B] });
      const at = new THREE.Vector3(f.x, floor, f.z);
      if (f.free && f.moved < 0.1) { choice = { ...E, M, lean: leanC, spot: at }; break; }
      if (!choice) choice = { ...E, M, lean: leanC, spot: f.free ? at : spot };
    }
    const yaw = Math.atan2(-choice.out.x, -choice.out.z);
    if (SA === 'stand') {
      // A stands beside B's ear, facing it
      if (!dir.placeAt(ch, choice.spot, yaw, { check: false, label: 'recita', commit: false })) dir.fail('Non c’è spazio vicino');
    } else if (hdist(dir.pelvisWorld(ch, new THREE.Vector3()), dir.pelvisWorld(B, new THREE.Vector3())) > 1.3 * s) {
      dir.fail(`${ch.name} è seduto troppo lontano da ${B.name}`);
    }
    // the cupped hand on the side the camera sees (the gesture reads in the panel)
    fresh(ch);
    const F0 = rootForward(ch), L0 = leftOf(F0);
    const cam = cameraPoint(app);
    let cup = (cam.x - A0.x) * L0.x + (cam.z - A0.z) * L0.z >= 0 ? 'L' : 'R';
    const busy = busyLimbs(app, ch);
    cup = freeHand(busy, cup);
    // the lean is shared by the hips and the back (the back takes more), never past the limits
    const leanDeg = choice.lean / D2R;
    const tip = SA === 'stand' && vi === 2 && choice.M.y > reachY - 0.03 * s; // on tiptoe to reach up
    const d = blendDef(NEUTRAL, WHISPER, t, { root: [-leanDeg * 0.38, 0, 0], spine: [-leanDeg * 0.5, 0, 0], neck: [-leanDeg * 0.12, 0, 0] },
      tip ? { 'foot.LR': [-24, 0, 6], 'toes.LR': [30, 0, 0] } : null);
    if (!cup) Object.assign(d, ARMS_DOWN_L);
    play(c, ch, d, { mirror: cup === 'R', armsFree: cup ? ['L'] : [] });
    if (SA === 'stand') {
      // the mouth where the ear is (one pass on the placement), then never into B's body
      fresh(ch);
      const lips = vertexWorld(ch, LM.lips, new THREE.Vector3());
      const err = new THREE.Vector3(choice.M.x - lips.x, 0, choice.M.z - lips.z);
      if (err.length() > 0.02) {
        err.clampLength(0, 0.18 * s);
        dir.placeAt(ch, ch.root.position.clone().add(err), ch.root.rotation.y, { check: false, label: 'recita', commit: false });
      }
      apart(c, ch, B, rootForward(ch).negate(), ['arm', 'fore']);
    }
    // mouth to the ear: the head turns to it (the eyes look past it, down)
    headToward(c, ch, choice.ear, 1, SA === 'stand' ? 'head' : 'chest');
    if (cup) {
      // the cupped hand beside the mouth, palm toward the ear, fingers up and forward
      const H = headFrame(dir, ch);
      const sg = cup === 'L' ? 1 : -1;
      const corner = vertexWorld(ch, cup === 'L' ? LM.cornerL : LM.cornerR, new THREE.Vector3());
      const k = LM.ipd / 0.063 * s;
      const off = pick(vi, [0.055, 0.032, 0.028]) * k;
      const palm = corner.clone().addScaledVector(H.left, sg * off).addScaledVector(H.fwd, 0.025 * k).addScaledVector(H.up, -0.005 * k);
      placeHand(app, ch, cup, palm, { palmDir: H.left.clone().multiplyScalar(-sg).addScaledVector(H.fwd, 0.55), fingerDir: H.up.clone().multiplyScalar(0.7).addScaledVector(H.fwd, 0.6) });
      shapeHand(ch, cup, vi === 0 ? 'half' : 'cup', vi === 0 ? 0.6 : 1);
    }
    // Marcata: the other hand on the partner's near shoulder (a real contact on the body)
    const free = cup ? other(cup) : null;
    // (only where it rests naturally: not above the whisperer's own shoulder — a child to an adult)
    const shB = boneWorld(B, `shoulder01.${choice.side}`, new THREE.Vector3());
    const shA = boneWorld(ch, `shoulder01.${free || 'L'}`, new THREE.Vector3());
    if (vi === 2 && free && !busy['hand.' + free] && shB.y < shA.y + 0.12 * s) {
      fresh(B);
      const near = choice.side;
      const sh = boneWorld(B, `shoulder01.${near}`, new THREE.Vector3());
      const top = sh.clone().addScaledVector(UP, 0.075 * scaleOf(B)).addScaledVector(choice.out, 0.02);
      const r = app.posing.contacts.pinTo(ch, 'hand.' + free, top, UP.clone(), { keep: true, target: { character: B, bone: `shoulder01.${near}` } });
      ch.applyPose();
      if (!r?.ok) { app.posing.contacts.remove(ch, 'hand.' + free); ch.applyPose(); } else shapeHand(ch, free, 'relaxed', 1);
    }
    // eyes: the whisperer looks down past the ear; Marcata glances to the side (a secret)
    const H2 = headFrame(dir, ch);
    if (vi === 2) setGaze(app, ch, cup === 'R' ? 0.55 : -0.55, -0.1);
    else lookAt(app, ch, H2.eyes.clone().addScaledVector(H2.fwd, 0.6).addScaledVector(H2.up, -0.25));
    setFace(app, ch, pick(vi, [{ fine: { lipsOut: 0.3, mouthOpen: 0.05, squint: 0.1 } }, { fine: { lipsOut: 0.45, mouthOpen: 0.1, squint: 0.2, browsInner: 0.18 } }, { fine: { lipsOut: 0.5, mouthOpen: 0.12, squint: 0.28, browsUp: 0.25, smile: 0.15 } }]));
    // B listens: the ear toward A, eyes aside (toward A, not at A)
    listen(c, B, choice.side, SB);
    return { text: `${ch.name} sussurra all’orecchio di ${B.name}` };
  },
});
function hdist(a, b) { return Math.hypot(a.x - b.x, a.z - b.z); }

/** Moves `a` along `dir` until its body clears b's (a few centimetres of clothes between them). */
function apart(c, a, b, dir, skipA = null, skipB = null) {
  const need = separation(a, b, dir, { skipA, skipB, margin: 0.014 * scaleOf(a) });
  if (need > 0.004 && need < 0.6) {
    c.dir.placeAt(a, a.root.position.clone().addScaledVector(dir, need), a.root.rotation.y, { check: false, label: 'recita', commit: false });
  }
  return need;
}

/**
 * A standing listener lowers the ear on `side` to height y: a sideways bend of the back and the
 * neck toward that side, then a little forward bend (limits respected). Pose applied.
 */
function bendDown(c, B, side, y) {
  const { app, dir } = c;
  const LM = landmarks(B);
  const v = side === 'L' ? LM.earL : LM.earR;
  const sg = side === 'L' ? 1 : -1;
  const earY = () => { app.posing.rig.refreshAll(B); return vertexWorld(B, v, _v).y; };
  let gap = earY() - y;
  if (gap < 0.03) return 0;
  let lat = 0, flex = 0;
  for (let it = 0; it < 4 && gap > 0.012; it++) {
    // degrees per metre of drop: about 1 / (ear height over the hips)
    const r = Math.max(0.3, earY() - dir.pelvisWorld(B, _w).y);
    const want = (gap / r) / D2R;
    const dl = clamp(want * 0.7, 0, 24 - lat), df = clamp(want * 0.5, 0, 22 - flex);
    if (dl + df < 0.3) break;
    lat += dl; flex += df;
    addAxis(app, B, 'chest', 'lat', 'left', sg * dl * 0.55);
    addAxis(app, B, 'abdomen', 'lat', 'left', sg * dl * 0.25);
    addAxis(app, B, 'neck', 'lat', 'left', sg * dl * 0.2);
    addAxis(app, B, 'chest', 'flex', 'fwd', df * 0.6);
    addAxis(app, B, 'abdomen', 'flex', 'fwd', df * 0.4);
    gap = earY() - y;
  }
  B.applyPose();
  return lat + flex;
}

/** The partner listening to a whisper: head tilt toward the whisperer, eyes aside, a little lean in. */
function listen(c, B, side, SB) {
  const { app, vi } = c;
  const toA = side === 'L' ? 1 : -1; // +1: A is on B's left
  if (SB !== 'lie' && vi > 0) {
    // the ear toward the whisper: head and neck bend toward A, Marcata leans the chest in too
    addAxis(app, B, 'head', 'lat', 'left', toA * pick(vi, [0, 7, 11]));
    addAxis(app, B, 'neck', 'lat', 'left', toA * pick(vi, [0, 3, 5]));
    if (vi === 2) addAxis(app, B, 'chest', 'lat', 'left', toA * 4);
    app.posing.rig.refreshAll(B);
    B.applyPose();
  }
  setGaze(app, B, toA * pick(vi, [0.55, 0.62, 0.72]), pick(vi, [-0.12, -0.18, -0.05]));
  setFace(app, B, pick(vi, [{ fine: { browsUp: 0.14 } }, { fine: { browsUp: 0.22, browsInner: 0.15, lipsTight: 0.15 } }, { preset: 'surprised', intensity: 0.45, fine: { browsInner: 0.2 } }]));
}

// --------------------------------------------------------------- Discute alla scrivania
// One leans with both hands on the desk, emphatic; the other reacts (seated, or standing across).
const LEAN_DESK = {
  root: [-12, 0, 0], spine: [-16, 0, 0], neck: [8, 0, 0], head: [10, 0, 0],
  'clav.LR': [-8, 0, -6], 'arm.LR': [-40, 10, 30], 'fore.LR': [10, 0, 0], 'wrist.LR': [0, 0, -20], 'hand.LR': 'open',
  'thigh.R': [-2, -6, 4], 'knee.R': 0, 'foot.R': [0, 0, 6],
  'thigh.L': [8, -10, 6], 'knee.L': -12, 'foot.L': [0, 0, 6],
};
/** the one argued with, standing: chin back, weight back, arms crossed (Visibile) / palms out (Marcata) */
const REACT = {
  root: [6, 4, 0], spine: [6, 0, 3], neck: [-4, 0, 0], head: [-5, 0, 5],
  'clav.LR': [6, 0, -3],
  'thigh.L': [0, -8, -4], 'knee.L': -1, 'thigh.R': [10, -14, 5], 'knee.R': -14, 'foot.R': [2, 0, 6],
};
const ARMS_CROSSED = {
  'clav.LR': [-6, 0, 0],
  'arm.L': [-24, 78, 30], 'fore.L': [-62, 0, 0], 'wrist.L': [0, 0, 10], 'hand.L': 'relaxed',
  'arm.R': [-18, 74, 32], 'fore.R': [-58, 0, 0], 'wrist.R': [0, 0, 6], 'hand.R': 'relaxed',
};
const PALMS_OUT = {
  'arm.LR': [-40, -20, 30], 'fore.LR': [-60, -40, 0], 'wrist.LR': [0, 0, -30], 'hand.LR': 'open',
};
def({
  id: 'desk', label: 'Discute alla scrivania', short: 'Discute', icon: 'desk', hint: 'Mani sul piano, l’altro reagisce', partner: 'use', stands: true,
  modifies: (c) => [c.ch, c.partner].filter(Boolean),
  run(c) {
    const { app, dir, ch, vi, t } = c;
    const B = c.partner;
    const s = scaleOf(ch);
    const busy = busyLimbs(app, ch);
    if (busy['hand.L'] === 'hold' || busy['hand.R'] === 'hold') dir.fail(`${ch.name} ha le mani occupate`);
    const mid = B ? ch.root.position.clone().add(B.root.position).multiplyScalar(0.5) : ch.root.position.clone();
    let table = findTable(app, mid) || findTable(app, ch.root.position);
    let added = false;
    if (!table && !c.preview) { table = addDesk(app, ch, B); added = !!table; }
    if (!table) dir.fail('Nessuna scrivania o tavolo qui vicino');
    const edges = edgesOf(table);
    // B seated at the table already? it stays and reacts from the chair
    const SB = B ? situation(dir, B) : null;
    const nearTable = (who) => {
      const P = dir.pelvisWorld(who, new THREE.Vector3());
      return edges.some((e) => { const d = (P.x - e.mid.x) * e.out.x + (P.z - e.mid.z) * e.out.z; const l = Math.abs((P.x - e.mid.x) * e.lat.x + (P.z - e.mid.z) * e.lat.z); return d > -0.2 && d < 0.95 && l < e.half + 0.3; });
    };
    const bStays = !!B && SB !== 'stand' && nearTable(B);
    // A's edge: the one facing away from B (B on the other side), with room to stand
    // (alone, the one argued with is the viewer: A stands behind the desk, facing the camera)
    const away = B ? new THREE.Vector3(B.root.position.x - table.center.x, 0, B.root.position.z - table.center.z) : cameraPoint(app).sub(table.center).setY(0);
    if (away.lengthSq() < 1e-6) away.set(0, 0, 1);
    away.normalize();
    const gapA = pick(vi, [0.3, 0.33, 0.36]) * s;
    const order = edges.map((e) => ({ e, score: -e.out.dot(away) })).sort((p, q) => q.score - p.score).map((x) => x.e);
    // a free spot along an edge (sliding along it when its middle is taken: a chair, a person);
    // the table itself is no obstacle (leaning on it is the point), its edge stays in front
    // what stands on the top (a monitor, a lamp, the desk's own screen) must not be where the
    // leaning head goes: a short ray at head height over the edge, inward
    const tall = [table.prop, ...(app.props?.props || []).filter((q) => q !== table.prop && !q.hold && q.root.visible && Math.abs(q.worldBox(new THREE.Box3()).min.y - table.top.y) < 0.06)]
      .flatMap((q) => q.meshes || []);
    const clearRay = new THREE.Raycaster();
    const headClear = (who, e, lat) => {
      const sw = scaleOf(who);
      for (const dl of [0, 0.12 * sw, -0.12 * sw]) {
        const o = e.mid.clone().addScaledVector(e.lat, lat + dl).addScaledVector(e.out, 0.05 * sw);
        o.y = table.top.y + 0.3 * sw;
        clearRay.set(o, e.out.clone().negate()); clearRay.far = 0.4 * sw;
        if (clearRay.intersectObjects(tall, false).length) return false;
      }
      return true;
    };
    const spotAt = (who, e, gap, others, lean = false) => {
      const half = Math.max(0, e.half - 0.16 * scaleOf(who));
      for (const k of [0, 0.5, -0.5, 1, -1]) {
        if (Math.abs(k) * half > e.half) continue;
        const want = e.mid.clone().setY(0).addScaledVector(e.out, gap).addScaledVector(e.lat, k * half);
        const f = standSpot(app, who, want.x, want.z, { ignore: [table.prop, ...others] });
        if (!f.free || f.moved > 0.08) continue;
        const lat = (f.x - e.mid.x) * e.lat.x + (f.z - e.mid.z) * e.lat.z;
        if (Math.abs(lat) > half + 0.02) continue;
        if (lean && !headClear(who, e, lat)) continue;
        return { pos: new THREE.Vector3(f.x, 0, f.z), lat };
      }
      return null;
    };
    let edgeA = null, spotA = null;
    for (const e of order) { spotA = spotAt(ch, e, gapA, bStays ? [] : B ? [B] : [], true); if (spotA) { edgeA = e; break; } }
    // (nothing clear to lean over: the free edge nearest to the first choice, as it is)
    if (!edgeA) for (const e of order) { spotA = spotAt(ch, e, gapA, bStays ? [] : B ? [B] : []); if (spotA) { edgeA = e; break; } }
    if (!edgeA) dir.fail(`Non c’è spazio libero ${deskWord(table)}`);
    const yawA = Math.atan2(-edgeA.out.x, -edgeA.out.z);
    dir.placeAt(ch, spotA.pos, yawA, { check: false, label: 'recita', commit: false });
    // B across the table (standing), unless it sits at it already
    let edgeB = null;
    if (B && !bStays) {
      const ordB = edges.filter((e) => e !== edgeA).sort((p, q) => p.out.dot(edgeA.out) - q.out.dot(edgeA.out));
      for (const e of ordB) {
        const sp = spotAt(B, e, 0.46 * scaleOf(B), []);
        if (!sp) continue;
        edgeB = e;
        dir.placeAt(B, sp.pos, Math.atan2(-e.out.x, -e.out.z), { check: false, label: 'recita', commit: false });
        break;
      }
    }
    // A: the lean (hips and back), then both palms on the top (contacts on the table)
    const d = blendDef(NEUTRAL, LEAN_DESK, t);
    play(c, ch, d, { stand: true });
    const inward = edgeA.out.clone().negate();
    const wide = pick(vi, [0.17, 0.2, 0.25]) * s;
    // the palms go on a free part of the top (not on the laptop, the cup, the papers)
    const onTop = (app.props?.props || []).filter((q) => q !== table.prop && !q.hold && q.root.visible && Math.abs(q.worldBox(new THREE.Box3()).min.y - table.top.y) < 0.06)
      .map((q) => q.worldBox(new THREE.Box3()).expandByScalar(0.045));
    const ray = new THREE.Raycaster();
    const onTable = (p) => { ray.set(new THREE.Vector3(p.x, table.top.y + 0.3, p.z), new THREE.Vector3(0, -1, 0)); ray.far = 0.36; const h = ray.intersectObjects(table.prop.meshes, false)[0]; return !!h && Math.abs(h.point.y - table.top.y) < 0.04; };
    const L = leftOf(inward);
    let pinned = 0;
    for (const [sd, sg] of [['L', 1], ['R', -1]]) {
      const base = edgeA.mid.clone().addScaledVector(edgeA.lat, spotA.lat);
      let pt = null;
      for (const [inw, dw] of [[0, 0], [0.04, 0], [0, 0.07], [0.04, 0.07], [0, -0.06], [-0.03, 0.12], [0.08, 0.12], [-0.04, 0]]) {
        const q = base.clone().addScaledVector(inward, (pick(vi, [0.1, 0.12, 0.14]) + inw) * s).addScaledVector(L, sg * (wide + dw * s));
        q.y = table.top.y;
        if (onTop.some((b) => b.containsPoint(_v.set(q.x, b.min.y + 0.01, q.z)))) continue;
        if (!onTable(q)) continue;
        pt = q; break;
      }
      if (!pt) continue; // nowhere free for this hand: it stays as the lean left it
      pt.y = table.top.y + 0.012;
      const r = app.posing.contacts.pinTo(ch, 'hand.' + sd, pt, UP.clone(), { keep: true, target: { prop: table.prop }, tangent: inward });
      if (!r?.ok) app.posing.contacts.remove(ch, 'hand.' + sd); else pinned++;
      shapeHand(ch, sd, 'open', 0.9);
    }
    if (!pinned) dir.fail('Le mani non arrivano sul piano: troppe cose sopra');
    ch.applyPose();
    const look = B ? dir.eyesWorld(B, new THREE.Vector3()) : cameraPoint(app);
    headToward(c, ch, look, 1);
    setFace(app, ch, pick(vi, [{ preset: 'angry', intensity: 0.35, fine: { lipsTight: 0.3 } }, { preset: 'angry', intensity: 0.7, fine: { mouthOpen: 0.22 } }, { preset: 'rage', intensity: 0.62, fine: { mouthOpen: 0.42 } }]));
    // B reacts
    if (B) {
      const aEyes = dir.eyesWorld(ch, new THREE.Vector3());
      const LMb = landmarks(B);
      if (bStays || SB !== 'stand') {
        // from the chair: back against it, chin back; arms crossed / palms out
        const arms = pick(vi, [null, ARMS_CROSSED, PALMS_OUT]);
        const rd = blendDef({ spine: [2, 0, 0], neck: [-2, 0, 0], head: [1, 0, 0] }, { spine: [10, 0, 2], neck: [-6, 0, 0], head: [-6, 0, 4] }, t, null, arms);
        play(c, B, rd, { armsFree: arms ? ['L', 'R'] : [], touch: vi === 1 ? { L: [4085, 0.025], R: [10737, 0.025] } : null });
      } else {
        const arms = pick(vi, [null, ARMS_CROSSED, PALMS_OUT]);
        const rd = blendDef(NEUTRAL, REACT, t, null, arms);
        play(c, B, rd, { touch: vi === 1 ? { L: [4085, 0.025], R: [10737, 0.025] } : null });
      }
      if (vi === 2 && !busyLimbs(app, B)['hand.L'] && !busyLimbs(app, B)['hand.R']) {
        // palms out toward A at chest height ("calma!")
        fresh(B);
        const F = new THREE.Vector3(aEyes.x - B.root.position.x, 0, aEyes.z - B.root.position.z).normalize();
        const Lb = leftOf(F), sb = scaleOf(B);
        const chest = dir.chestWorld(B, new THREE.Vector3());
        for (const [sd, sg] of [['L', 1], ['R', -1]]) {
          const palm = chest.clone().addScaledVector(F, 0.3 * sb).addScaledVector(Lb, sg * 0.15 * sb).addScaledVector(UP, 0.02 * sb);
          placeHand(app, B, sd, palm, { palmDir: F.clone(), fingerDir: UP.clone().addScaledVector(Lb, sg * 0.25) });
          shapeHand(B, sd, 'open', 1);
        }
      }
      headToward(c, B, aEyes, 1, 'head');
      setFace(app, B, pick(vi, [{ preset: 'contempt', intensity: 0.3 }, { preset: 'contempt', intensity: 0.55, fine: { browsFrown: 0.2 } }, { preset: 'scared', intensity: 0.55, fine: { mouthOpen: 0.15 } }]));
      void LMb;
    }
    return {
      text: B ? `${ch.name} e ${B.name} discutono ${deskWord(table)}` : `${ch.name} si appoggia ${deskWord(table)}`,
      info: added ? 'Ho aggiunto una scrivania' : bStays ? `${B.name} resta seduto` : edgeB || !B ? null : `${B.name} resta dov’è`,
    };
  },
});
function deskWord(t) {
  const l = (t.prop?.type?.label || '').toLowerCase();
  if (/scrivania/.test(l)) return 'alla scrivania';
  if (/cattedra/.test(l)) return 'alla cattedra';
  if (/bancone/.test(l)) return 'al bancone';
  return 'al tavolo';
}

// --------------------------------------------------------------- Pensieroso
const THINK = {
  spine: [-4, 0, 0], neck: [-6, 0, 0], head: [-8, 6, 8],
  'arm.L': [-50, 24, 20], 'fore.L': [-100, 20, 0], 'wrist.L': [0, 0, -10], 'hand.L': 'half',
  'arm.R': [-16, 74, 32], 'fore.R': [-58, 0, 0], 'wrist.R': [0, 0, 6], 'hand.R': 'relaxed',
  'thigh.R': [0, -6, -2], 'thigh.L': [5, -16, 6], 'knee.L': -14, 'foot.L': [2, 0, 6],
};
def({
  id: 'think', label: 'Pensieroso', icon: 'think', hint: 'Pugno sotto il mento, occhi in alto', partner: 'none',
  modifies: (c) => [c.ch],
  run(c) {
    const { app, dir, ch, vi, t } = c;
    const S = situation(dir, ch);
    if (S === 'lie') dir.fail(`${ch.name} è sdraiato`);
    const busy = busyLimbs(app, ch);
    const hand = freeHand(busy, 'L');
    if (!hand) dir.fail(`${ch.name} ha le mani occupate`);
    const LM = landmarks(ch);
    // Accennata: only the hand to the chin (the other arm hangs); Marcata: a deeper tilt
    // (the hand at the chin is placed whole in every take: a half-way arm is too far for the touch)
    const chinArm = { 'arm.L': THINK['arm.L'], 'fore.L': THINK['fore.L'], 'wrist.L': THINK['wrist.L'], 'hand.L': 'half' };
    const d = blendDef(NEUTRAL, THINK, t, vi === 2 ? { head: [-3, 4, 4], spine: [-2, 0, 0] } : null, vi === 0 ? { ...ARMS_DOWN_R, ...chinArm } : chinArm);
    const chinSide = hand;
    play(c, ch, d, { mirror: hand === 'R', armsFree: vi === 0 ? ['L'] : ['L', 'R'], touch: touchOn(chinSide, LM.chin, pick(vi, [0.06, 0.055, 0.05])) });
    // eyes up and to the side of the tilt
    setGaze(app, ch, (hand === 'L' ? 1 : -1) * pick(vi, [0.3, 0.42, 0.5]), pick(vi, [0.2, 0.32, 0.42]));
    setFace(app, ch, pick(vi, [{ fine: { lipsTight: 0.25, browsFrown: 0.1 } }, { preset: 'thinking', intensity: 0.7 }, { preset: 'thinking', intensity: 1, fine: { browsFrown: 0.22 } }]));
    return { text: `${ch.name} è pensieroso` };
  },
});

// --------------------------------------------------------------- Indica fuori campo
const POINT = {
  root: [-3, 0, 6], spine: [-2, 10, 4], 'clav.L': [-12, 0, -4],
  'arm.L': [-82, 0, -30], 'fore.L': [36, 10, 0], 'hand.L': 'point',
  'thigh.L': [6, -10, 2], 'knee.L': -8, 'thigh.R': [-6, -8, 0], 'foot.R': [0, 0, 6],
};
def({
  id: 'point', label: 'Indica fuori campo', short: 'Indica fuori', icon: 'pointOut', hint: 'Indica qualcosa fuori dalla vignetta', partner: 'use',
  modifies: (c) => (c.partner && c.vi > 0 ? [c.ch, c.partner] : [c.ch]),
  run(c) {
    const { app, dir, ch, vi, t } = c;
    const s = scaleOf(ch);
    const S = situation(dir, ch);
    if (S === 'lie') dir.fail(`${ch.name} è sdraiato`);
    // a point out of the frame, on the side away from the partner (else where the body faces)
    app.camera.updateMatrixWorld();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(app.camera.quaternion).setY(0).normalize();
    const back = new THREE.Vector3(0, 0, -1).applyQuaternion(app.camera.quaternion).setY(0).normalize();
    const E = dir.eyesWorld(ch, new THREE.Vector3());
    let sg;
    if (c.partner) sg = (c.partner.root.position.x - ch.root.position.x) * right.x + (c.partner.root.position.z - ch.root.position.z) * right.z > 0 ? -1 : 1;
    else sg = rootForward(ch).dot(right) >= 0 ? 1 : -1;
    const far = 7 * s;
    const P = E.clone().addScaledVector(right, sg * far).addScaledVector(back, 1.2 * s).addScaledVector(UP, 0.35 * s);
    const Y = yawTo(dir, ch, P), side = Y >= 0 ? 'L' : 'R';
    const busy = busyLimbs(app, ch);
    const hand = freeHand(busy, side);
    if (!hand) dir.fail(`${ch.name} ha le mani occupate`);
    const aY = Math.abs(Y) / D2R;
    const hips = S === 'stand' ? clamp(aY * 0.2, 0, 22) * t : 0;
    const twist = clamp((aY - hips) * pick(vi, [0.2, 0.32, 0.42]), 0, pick(vi, [16, 28, 38]));
    const d = blendDef(NEUTRAL, POINT, t, { root: [0, 0, hips], spine: [0, twist, 0] });
    play(c, ch, d, { mirror: hand === 'R', armsFree: ['L'] });
    headToward(c, ch, P, pick(vi, [0.85, 0.95, 1]));
    // the arm toward the point: index along the line, palm down
    fresh(ch);
    const sh = boneWorld(ch, `upperarm01.${hand}`, new THREE.Vector3());
    const dirP = P.clone().sub(sh).normalize();
    const len = armLength(ch, hand) * pick(vi, [0.82, 0.9, 0.94]);
    const palm = sh.clone().addScaledVector(dirP, len);
    if (vi === 0) palm.addScaledVector(UP, -0.12 * s); // a lower, half point
    const palmDown = new THREE.Vector3(0, -1, 0).addScaledVector(leftOf(new THREE.Vector3(dirP.x, 0, dirP.z).normalize()), hand === 'L' ? 0.4 : -0.4);
    placeHand(app, ch, hand, palm, { palmDir: palmDown, fingerDir: dirP });
    shapeHand(ch, hand, 'point', 1);
    setFace(app, ch, pick(vi, [{ fine: { browsUp: 0.18 } }, { preset: 'surprised', intensity: 0.25, fine: { mouthOpen: 0.15 } }, { preset: 'surprised', intensity: 0.55, fine: { mouthOpen: 0.35 } }]));
    if (c.partner && vi > 0) {
      const B = c.partner;
      headToward(c, B, P, vi === 2 ? 1 : 0.85, vi === 2 && situation(dir, B) === 'stand' ? 'chest' : 'head');
      setFace(app, B, vi === 2 ? { preset: 'surprised', intensity: 0.5 } : { fine: { browsUp: 0.25 } });
    }
    return { text: `${ch.name} indica fuori campo` };
  },
});

// --------------------------------------------------------------- Si appoggia al muro
const WALL = [
  { root: [3, -4, 0], spine: [0, 0, 2], neck: [-2, 0, 0], head: [-2, 8, 4], 'clav.LR': [6, 0, 4], 'arm.LR': [10, 8, 40], 'fore.LR': [16, 8, 0], 'wrist.LR': [0, 0, -4], 'thigh.R': [0, -8, -3], 'thigh.L': [6, -14, 5], 'knee.L': -8, 'hand.LR': 'relaxed' },
  { root: [10, 2, 0], spine: [-4, 0, 3], neck: [-6, 0, 0], head: [-4, -10, 4], 'clav.LR': [8, 0, 4], 'arm.L': [18, 10, 36], 'fore.L': [20, 0, 0], 'arm.R': [14, 14, 34], 'fore.R': [16, 0, 0], 'wrist.LR': [0, 0, -6], 'hand.LR': 'relaxed', 'thigh.R': [-6, -8, -2], 'thigh.L': [30, -22, 6], 'knee.L': -80, 'foot.L': [-16, 0, 0] },
  { root: [10, 2, 0], spine: [-2, 0, 4], neck: [6, 0, 0], head: [6, -12, 6], ...ARMS_CROSSED, 'thigh.R': [-6, -8, -2], 'thigh.L': [32, -24, 6], 'knee.L': -84, 'foot.L': [-16, 0, 0] },
];
def({
  id: 'wall', label: 'Si appoggia al muro', short: 'Al muro', icon: 'wallLean', hint: 'Schiena al muro, un piede contro', partner: 'use', stands: true,
  modifies: (c) => [c.ch],
  run(c) {
    const { app, dir, ch, vi } = c;
    const s = scaleOf(ch);
    const walls = findWalls(app, ch);
    if (!walls.length) dir.fail('Nessun muro qui vicino');
    // the nearest stretch of wall with room in front of it; along the wall when the spot right
    // behind the character is taken (a chair, a plant, a whiteboard), as long as the wall goes on
    let w = null, f = null;
    for (const cand of walls.slice(0, 8)) {
      const n = cand.normal;
      const want = new THREE.Vector3(cand.point.x, 0, cand.point.z).addScaledVector(n, 0.22 * s);
      const g = standSpot(app, ch, want.x, want.z, { ignore: cand.prop ? [cand.prop] : [], dir: new THREE.Vector3(-n.z, 0, n.x) });
      if (!g.free || g.moved > 0.9) continue;
      if (g.moved > 0.05) {
        const from = new THREE.Vector3(g.x, ch.root.position.y + 1.05 * s, g.z);
        const d = surfaceAhead(app, from, n.clone().negate(), 0.6 * s);
        if (d == null || d < 0.1 * s) continue;
      }
      w = cand; f = g;
      break;
    }
    if (!w) dir.fail('Non c’è spazio contro il muro');
    const n = w.normal;
    const yaw = Math.atan2(n.x, n.z);
    const spot = new THREE.Vector3(f.x, 0, f.z);
    if (!dir.placeAt(ch, spot, yaw, { check: false, label: 'recita', commit: false })) dir.fail('Non c’è spazio contro il muro');
    const busy = busyLimbs(app, ch);
    const crossed = vi === 2 && !busy['hand.L'] && !busy['hand.R'];
    const dd = { ...WALL[vi] };
    if (vi === 2 && !crossed) Object.assign(dd, ARMS_DOWN_L, ARMS_DOWN_R);
    play(c, ch, blendDef({}, dd, 1), { stand: true, touch: crossed ? { L: [4085, 0.025], R: [10737, 0.025] } : null });
    // slide back until the back (buttocks, shoulders) touches the wall
    fresh(ch);
    const pos = ch.getSkinnedPositions?.();
    if (pos) {
      const M = ch.rig.matrixWorld, body = ch.model.groupVertices[0], floor = ch.root.position.y;
      let min = Infinity;
      for (let k = 0; k < body.length; k += 4) {
        const i = body[k] * 3;
        _v.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(M);
        if (_v.y - floor < 0.75 * s) continue;
        const dd2 = (_v.x - w.point.x) * n.x + (_v.z - w.point.z) * n.z;
        if (dd2 < min) min = dd2;
      }
      if (Number.isFinite(min)) {
        const gap = min - 0.025 * s; // clothes between back and wall
        const p = ch.root.position.clone().addScaledVector(n, -gap);
        dir.placeAt(ch, p, ch.root.rotation.y, { check: false, label: 'recita', commit: false });
      }
    }
    if (c.partner && vi > 0) headToward(c, ch, dir.eyesWorld(c.partner, new THREE.Vector3()), 0.7);
    setFace(app, ch, pick(vi, [{ fine: { browsUp: 0.05 } }, { preset: 'bored', intensity: 0.35 }, { preset: 'contempt', intensity: 0.45, fine: { squint: 0.2 } }]));
    return { text: `${ch.name} si appoggia al muro` };
  },
});

// --------------------------------------------------------------- Sollievo
const RELIEF = {
  root: [3, 0, 0], spine: [6, 0, 0], neck: [8, 0, 0], head: [10, 0, 4],
  'clav.LR': [0, 0, 9], 'arm.LR': [4, 8, 42], 'fore.LR': [26, 10, 0], 'hand.LR': 'relaxed',
  'thigh.LR': [4, -6, 2], 'knee.LR': -7, 'foot.LR': [2, 0, 4],
};
const HEART_R = { 'clav.R': [-4, 0, 2], 'arm.R': [-30, 40, 30], 'fore.R': [-98, 10, 0], 'wrist.R': [0, 0, 4], 'hand.R': 'open' };
def({
  id: 'relief', label: 'Sollievo', icon: 'relief', hint: 'Spalle giù, un sospiro', partner: 'none',
  modifies: (c) => [c.ch],
  run(c) {
    const { app, dir, ch, vi, t } = c;
    const S = situation(dir, ch);
    const busy = busyLimbs(app, ch);
    const hand = vi > 0 ? freeHand(busy, 'R') : null;
    const LM = landmarks(ch);
    const d = blendDef(NEUTRAL, RELIEF, t, vi === 2 ? { head: [6, 0, 0], neck: [4, 0, 0] } : null, hand ? HEART_R : null);
    if (S !== 'lie') {
      play(c, ch, d, { mirror: hand === 'L', armsFree: hand ? ['R'] : [] });
      // the palm flat on the heart (the other side of the chest), fingers up and across
      if (hand) handOnBody(app, ch, hand, hand === 'R' ? LM.heartL : LM.heartR, 0.03, vi === 2 ? 0.75 : 0.55);
    }
    setGaze(app, ch, 0, 0.25);
    setFace(app, ch, pick(vi, [{ fine: { closeL: 0.35, closeR: 0.35, mouthOpen: 0.06 } }, { preset: 'happy', intensity: 0.25, fine: { closeL: 0.6, closeR: 0.6, mouthOpen: 0.12, lipsOut: 0.12 } }, { preset: 'happy', intensity: 0.35, fine: { closeL: 0.85, closeR: 0.85, mouthOpen: 0.2, lipsOut: 0.22, browsInner: 0.3 } }]));
    return { text: `${ch.name} tira un sospiro di sollievo` };
  },
});

export const BEAT_BY_ID = new Map(BEATS.map((b) => [b.id, b]));

// ================================================================= engine
/**
 * Records (section state): ch.id -> {beat, v, role: 'actor'|'partner', with: id|null, base, sig}.
 * A record is "current" while the character's pose / placement still is what the beat left.
 */
export function isCurrent(rec, ch) { return !!rec && !!ch && rec.sig === sigOf(ch); }

/**
 * Plays beat `id` (take vi) for actor with partner (or null). Synchronous; the caller holds one
 * undo step (or a preview hold). records: the section's Map, updated. Returns {text, info,
 * modified: [characters]} or throws a dir.fail error.
 */
export function playBeat(app, dir, records, { id, actor, partner = null, vi = 1, preview = false }) {
  const beat = BEAT_BY_ID.get(id);
  if (!beat) throw new Error('beat ' + id);
  if (beat.partner === 'need' && !partner) dir.fail('Serve un altro personaggio in scena');
  if (beat.partner === 'none') partner = null;
  vi = clamp(vi | 0, 0, 2);
  const ctx = { app, dir, ch: actor, partner, vi, v: VARIANTS[vi], t: VARIANTS[vi].t, preview };
  // a beat replaces the previous one: characters it re-poses start again from their base
  const mod = beat.modifies(ctx).filter(Boolean);
  const prev = records.get(actor.id);
  const restore = new Set(mod);
  // (switching take of the same beat also lets go of the partner it had)
  if (prev && prev.beat === id && prev.with) { const p = dir.byId(prev.with); if (p) restore.add(p); }
  const bases = new Map();
  for (const c of restore) {
    const r = records.get(c.id);
    if (isCurrent(r, c)) { restoreSnapshot(app, c, r.base); bases.set(c, r.base); records.delete(c.id); }
    else bases.set(c, snapshotOf(c));
  }
  // a beat replaces a gesture between people (a hug, a handshake…): the actor lets go of everyone
  // it touches or is touched by before it acts (Gesti relaxes the arms; the take thumbnails do the
  // same inside their preview, which is put back afterwards)
  if (dir.gestures?.letGo) dir.gestures.letGo(actor);
  const res = beat.run(ctx) || {};
  for (const c of mod) {
    records.set(c.id, { beat: id, v: vi, role: c === actor ? 'actor' : 'partner', with: c === actor ? partner?.id || null : actor.id, base: bases.get(c) || snapshotOf(c), sig: sigOf(c) });
  }
  // a partner restored but not re-posed (another take without it) keeps no record
  return { text: res.text || beat.label, info: res.info || null, modified: mod };
}

/** Current beat of a character: {beat, v, with, role} (only while the pose is still the beat's). */
export function currentBeat(records, ch) {
  const r = ch ? records.get(ch.id) : null;
  return isCurrent(r, ch) ? r : null;
}
