// Regia › Gesti — the gestures between two people (D14). Each gesture function runs INSIDE one
// undo step (the caller wraps it in dir.act) and throws dir.fail('…') with an Italian reason
// when it cannot be done (the step is then rolled back by dir.act).
//
// Every gesture follows the same staging:
//   1. contacts between the two from an earlier gesture are let go;
//   2. a seated actor stands up (in front of the seat); people who must stand for the gesture do;
//   3. A walks (walk-free placement) to the gesture's distance and angle from B: candidate spots
//      on rings around B, free of furniture, walls and other people (app.direction.freeSpot =
//      the pose module's approachSpot), feet on the ground / landscape height;
//   4. bodies are posed (interactions-poses.js) and turned to face exactly; for close gestures
//      the two cores (trunk, head, legs) are measured and A is moved until they just touch;
//   5. hands go to real contacts on the other body (app.posing.contacts.pinTo with a
//      {character, bone} target: the hand follows that bone when either person moves), hands
//      wrap with the props grip solver (wrapHand) or hand presets;
//   6. heads, eyes and faces (app.face) finish the attitude.
// Heights adapt: the meeting points of hands are taken from both bodies (child and adult), the
// taller one hugs over the shoulders, the shorter one around the waist; a seated partner is
// consoled from beside the chair, a partner low on the floor from one knee.
import * as THREE from 'three';
import { applyHandPreset, feetOnFloor } from '../pose/library.js';
import { wrapHand } from '../props/grip.js';
import { applyGesturePose, applyStanding, relaxArm } from './interactions-poses.js';
import {
  scaleOf, boneW, restHeight, stature, palmFrame, coreGap, dressMargin, sectionAt, insideSection,
  bodyHit, flatDir, rotY, leftOf, propCenter, propHit,
} from './interactions-body.js';

const D2R = Math.PI / 180;
/** spots around a seated partner (deg from its facing): in front first, then the sides (a table in front) */
const SEATED_ANGLES = [0, 20, -20, 40, -40, 60, -60, 80, -80, 100, -100, 120, -120];
const UP = new THREE.Vector3(0, 1, 0);

/** gestures offered in the panel and in the character menu (order = display order) */
export const GESTURES = [
  { id: 'consola', label: 'Consola', hint: 'Mano sulla spalla, testa china' },
  { id: 'porgi', label: 'Porge la mano', hint: 'Poi Stringi: stretta di mano' },
  { id: 'abbraccio', label: 'Abbraccio', hint: 'Braccia intorno, teste vicine' },
  { id: 'afferra', label: 'Afferra il braccio', hint: 'L’altro si gira e tira' },
  { id: 'passa', label: 'Passa un oggetto', hint: 'Poi Consegna: passa di mano' },
  { id: 'insegue', label: 'Insegue', hint: 'Corrono tutti e due' },
  { id: 'avvicina', label: 'Si avvicina', hint: 'A distanza di conversazione' },
];
/** the second step of a two-step gesture */
export const FOLLOW = { porgi: { id: 'stringi', label: 'Stringi la mano' }, passa: { id: 'consegna', label: 'Consegna' } };
/** every gesture id that can be run (with the follow-ups) */
export const GESTURE_IDS = ['consola', 'porgi', 'stringi', 'abbraccio', 'afferra', 'passa', 'consegna', 'insegue', 'avvicina'];
/** undo labels */
export const LABELS = {
  consola: 'consola', porgi: 'porge la mano', stringi: 'stretta di mano', abbraccio: 'abbraccio', afferra: 'afferra il braccio',
  passa: 'passa un oggetto', consegna: 'consegna', insegue: 'insegue', avvicina: 'si avvicina', sciogli: 'sciogli il gesto', scambia: 'scambia ruoli',
};

/** "a Marco" / "ad Anna" */
export const toName = (ch) => (/^[aA]/.test(ch.name || '') ? 'ad ' : 'a ') + ch.name;

export function createGestures(app, dir) {
  const posing = () => app.posing;
  const C = () => app.posing.contacts;
  const props = () => app.props;
  /** last gesture: {g, a, b, side?, sideB?, prop?} (characters) — scene state */
  let last = null;
  /** tests: soft = reach failures are logged instead of thrown (to look at what went wrong) */
  const debug = { soft: false, log: [] };
  const reachFail = (msg, info) => { if (debug.soft) debug.log.push([msg, info]); else dir.fail(msg); };
  const trace = (k, f) => { if (debug.trace) { const t = performance.now(); debug.log.push([k, f(), Math.round(t - (debug.t0 || t))]); } };
  const r3 = (v) => Math.round(v * 1000) / 1000;

  // ------------------------------------------------------------------ small helpers
  const visible = (c) => !!c && app.characters.includes(c) && c.root.visible;
  function ensure(a, b) {
    if (!visible(a) || !visible(b)) dir.fail('Servono due personaggi in scena');
    if (a === b) dir.fail('Scegli due personaggi diversi');
    if (!posing()?.contacts) dir.fail('Posa non disponibile');
  }
  const held = (ch) => (props() ? ['R', 'L'].map((s) => props().heldBy(ch, s)).filter(Boolean) : []);
  const holds = (ch, side) => !!props()?.heldBy(ch, side);
  const avgScale = (a, b) => (stature(a) + stature(b)) / 2;
  const pelvis = (ch) => dir.pelvisWorld(ch);
  const fwd = (ch) => dir.forward(ch);
  function face(ch, id, k) {
    if (!app.face?.setPreset) return;
    app.face.setPreset(ch, id, false);
    app.face.setIntensity(ch, k, false);
  }
  const look = (ch, p) => app.face?.setLookAtPoint?.(ch, p.clone());

  /** contacts of a on b and of b on a are let go (an earlier gesture between them) */
  function releaseBetween(a, b) {
    const out = [];
    for (const [p, q] of [[a, b], [b, a]]) {
      for (const pin of [...C().list(p)]) if (pin.t?.k === 'ch' && pin.t.id === q.id) { C().remove(p, pin.e); out.push([p, pin.e]); }
    }
    return out;
  }

  /**
   * After a gesture: a third person's hand that rested on one of the two and cannot reach any
   * more lets go (its arm relaxes); A's own contacts on third people were let go by its new pose.
   */
  function settleOthers(a, b) {
    for (const c of app.characters) {
      if (c === a || c === b) continue;
      const on = C().list(c).filter((p) => p.t?.k === 'ch' && (p.t.id === a.id || p.t.id === b.id));
      if (!on.length) continue;
      C().changed(c);
      for (const eff of C().releaseLost(c)) if (eff.startsWith('hand')) relaxArm(c, eff.slice(-1));
      c.applyPose();
    }
  }

  /**
   * A seated / kneeling / lying person stands up: in front of where the hips are (the seat is
   * behind), at the nearest free spot. Hands keep holding their props.
   */
  function standUp(ch) {
    if (dir.isStanding(ch)) return false;
    const P = pelvis(ch), F = fwd(ch), s = scaleOf(ch);
    const seated = dir.isSeated(ch);
    const found = findSpot(ch, P, F, (seated ? 0.42 : 0.15) * s, seated ? [0, 35, -35, 70, -70, 100, -100, 140, -140, 180] : [0, 60, -60, 120, -120, 180], { tol: 0.06, from: P })
      || findSpot(ch, P, F, (seated ? 0.6 : 0.3) * s, [0, 45, -45, 90, -90, 135, -135, 180], { tol: 0.1, from: P });
    const pos = found ? found.pos : P.clone().addScaledVector(F, 0.42 * s);
    dir.placeAt(ch, pos, Math.atan2(F.x, F.z), { check: false, commit: false });
    applyStanding(ch, { keepHands: held(ch).length > 0 });
    return true;
  }

  /**
   * Puts ch with its HIPS on pelvisTarget (x, z; feet on the ground there) facing faceDir
   * (horizontal unit), after poseFn() (a whole-body pose, applied in place). The facing is
   * measured on the posed hips, so every pose ends exactly turned.
   */
  function standAt(ch, pelvisTarget, faceDir, poseFn = null) {
    const yaw = Math.atan2(faceDir.x, faceDir.z);
    dir.placeAt(ch, new THREE.Vector3(pelvisTarget.x, 0, pelvisTarget.z), yaw, { check: false, commit: false });
    if (poseFn) poseFn();
    const dy = dir.yawBetween(fwd(ch), faceDir);
    if (Math.abs(dy) > 0.3 * D2R) dir.turnBody(ch, dy, { commit: false });
    const P = pelvis(ch);
    const dx = pelvisTarget.x - P.x, dz = pelvisTarget.z - P.z;
    if (Math.hypot(dx, dz) > 0.002) dir.placeAt(ch, new THREE.Vector3(ch.root.position.x + dx, 0, ch.root.position.z + dz), ch.root.rotation.y, { check: false, commit: false });
  }

  /**
   * Free standing spot for `mover` around `center` (hips of the partner): ring of radius dist,
   * directions = ref rotated by each angle (deg, + = counter-clockwise from above), tried in
   * order of the walk (from the mover's hips) and of the angle. People in `ignore` do not count
   * as obstacles (the partner of a close gesture: the bodies are fitted afterwards).
   * Returns {pos (hips target, y = ground), dir (from center), deg} | null.
   */
  function findSpot(mover, center, ref, dist, angles, { ignore = [], tol = 0.1, from = null } = {}) {
    const start = from || pelvis(mover);
    const hide = ignore.filter((c) => c && c.root.visible);
    for (const c of hide) c.root.visible = false;
    let best = null;
    try {
      for (const deg of angles) {
        const d = rotY(ref, deg * D2R);
        const p = new THREE.Vector3(center.x + d.x * dist, 0, center.z + d.z * dist);
        // the spot is for the root; the hips of a standing pose are within a few cm of it
        const s = dir.freeSpot(mover, p);
        if (!s) continue;
        const off = Math.hypot(s.position.x - p.x, s.position.z - p.z);
        if (off > tol) continue;
        const walk = Math.hypot(s.position.x - start.x, s.position.z - start.z);
        const score = walk + off * 4 + Math.abs(deg) * 0.004;
        if (!best || score < best.score) best = { pos: s.position.clone(), dir: d, deg, score };
        // the angles come in order of preference: the first free spot is good enough (each
        // test reads every object of the scene)
        if (off < 0.01) break;
      }
    } finally { for (const c of hide) c.root.visible = true; }
    return best;
  }

  /**
   * Both feet flat on the ground under them (a stepping pose may leave a heel or a toe up): each
   * foot that does not rest on the floor but is close to it is put down with the leg IK, sole
   * flat, toes where they point. A foot in the air on purpose (a run) is left as it is.
   */
  function plantFeet(ch, lift = 0.06) {
    ch.root.updateMatrixWorld(true);
    const on = feetOnFloor(ch);
    const s = scaleOf(ch);
    let moved = false;
    const E = new THREE.Vector3(), Cs = new THREE.Vector3(), A = new THREE.Vector3(), F = new THREE.Vector3();
    for (const sd of ['L', 'R']) {
      if (on[sd]) continue;
      posing().rig.refreshAll(ch);
      C()._effector(ch, 'foot.' + sd, E, Cs, A, F); // sole point, sole up, toe direction (contacts' foot frame)
      const floor = dir.groundAt(Cs.x, Cs.z);
      if (Cs.y - floor > lift * s) continue; // a foot in the air on purpose (a run, a step)
      F.y = 0;
      if (F.lengthSq() < 1e-6) continue;
      C().place(ch, 'foot.' + sd, new THREE.Vector3(Cs.x, floor, Cs.z), UP, F.normalize());
      moved = true;
    }
    if (moved) ch.applyPose();
    return moved;
  }

  /** hand of ch to a palm point / palm direction / finger direction, no contact stored (arm IK; the body helps) */
  function handTo(ch, side, palm, palmOut, fingers) {
    C().place(ch, 'hand.' + side, palm, palmOut.clone().negate(), fingers.clone(), { reach: true });
    ch.applyPose();
  }

  /** contact of ch's hand on (P, N) of another body / object, fingers along `tangent`; {ok, error} */
  function pin(ch, side, P, N, target, tangent = null, reach = true) {
    const r = C().pinTo(ch, 'hand.' + side, P, N, { target, tangent, reach });
    ch.applyPose();
    return r;
  }

  /**
   * The same contact tried with a few finger directions (null = the contact module's own: the
   * fingers away from the shoulder): the first that reaches wins, else the closest one.
   */
  function pinBest(ch, side, P, N, target, tangents, reach = true) {
    const { rig } = posing();
    const snap = ch.poseQuat.map((q) => q.clone()), off = ch.rootOffset.clone();
    let best = null;
    for (let i = 0; i < tangents.length; i++) {
      if (i) { ch.poseQuat.forEach((q, k) => q.copy(snap[k])); ch.rootOffset.copy(off); rig.refreshAll(ch); }
      const r = pin(ch, side, P, N, target, tangents[i], reach);
      if (r.ok) return r;
      if (!best || r.error < best.r.error) best = { r, t: tangents[i] };
    }
    if (best.t !== tangents[tangents.length - 1]) {
      ch.poseQuat.forEach((q, k) => q.copy(snap[k])); ch.rootOffset.copy(off); rig.refreshAll(ch);
      return pin(ch, side, P, N, target, best.t, reach);
    }
    return best.r;
  }

  /** Meeting point of two hands between a and b: between the shoulders, at elbow height (each body's own). */
  function meetPoint(a, sideA, b, sideB, { lift = 0 } = {}) {
    const sa = boneW(a, 'upperarm01.' + sideA), sb = boneW(b, 'upperarm01.' + sideB);
    // height of the elbow of a hanging arm: the shoulder (of the standing body, or where it is
    // now for a seated one) minus the upper arm
    const elbow = (ch, side) => {
      const len = upperArm(ch, side);
      const sh = dir.isStanding(ch) ? ch.root.position.y + restHeight(ch, 'upperarm01.' + side) : boneW(ch, 'upperarm01.' + side).y;
      return sh - len;
    };
    // a seated / low B cannot lean far: the hands meet nearer to B, at B's comfortable reach
    const low = !dir.isStanding(b);
    const t = low ? 0.62 : 0.5;
    const y = low
      ? Math.max(sb.y - 0.2 * scaleOf(b), elbow(b, sideB) + 0.08 * scaleOf(b))
      : (elbow(a, sideA) + elbow(b, sideB)) / 2 + (lift - 0.02) * (scaleOf(a) + scaleOf(b)) / 2;
    return new THREE.Vector3(sa.x + (sb.x - sa.x) * t, y, sa.z + (sb.z - sa.z) * t);
  }
  /** upper arm length (m, scaled) */
  function upperArm(ch, side) {
    const bi = ch.model.boneIndex, bones = ch.model.bones, J = ch.jointPositions;
    const u = bones[bi.get('upperarm01.' + side)], l = bones[bi.get('lowerarm01.' + side)];
    return J.get(u.head).distanceTo(J.get(l.head)) * scaleOf(ch);
  }

  /** the free hand of ch, preferring `pref`; null when both hold something */
  function freeSide(ch, pref = 'R') {
    const o = pref === 'R' ? 'L' : 'R';
    if (!holds(ch, pref) && !C().has(ch, 'hand.' + pref)) return pref;
    if (!holds(ch, o) && !C().has(ch, 'hand.' + o)) return o;
    if (!holds(ch, pref)) return pref;
    if (!holds(ch, o)) return o;
    return null;
  }

  /** A moves along the A->B line until the two cores are `want` apart (or until maxMove) */
  function fitDistance(a, b, want, maxMove = 0.3, parts = {}) {
    let moved = 0;
    for (let it = 0; it < 4; it++) {
      const g = coreGap(a, b, parts);
      if (!Number.isFinite(g.gap)) break;
      const delta = g.gap - want;
      if (Math.abs(delta) < 0.006) break;
      const step = Math.max(-maxMove - moved, Math.min(maxMove - moved, delta));
      if (Math.abs(step) < 0.002) break;
      moved += step;
      const P = a.root.position;
      dir.placeAt(a, new THREE.Vector3(P.x + g.dir.x * step, 0, P.z + g.dir.z * step), a.root.rotation.y, { check: false, commit: false });
    }
    return coreGap(a, b, parts).gap;
  }

  /**
   * Keeps an arm of p (wrapped around q) out of q's body: points of the upper arm and forearm
   * are tested against q's core cross-sections; the arm swivels about the shoulder-wrist line
   * (the elbow goes out) until they are clear, then p's contacts are solved again.
   */
  function clearArm(p, side, q, solve = true) {
    const { rig, ik } = posing();
    const chain = ik.chains['hand.' + side];
    const cache = new Map();
    const qf = fwd(q);
    const sec = (y) => { const k = Math.round(y / 0.04); let s = cache.get(k); if (s === undefined) { s = sectionAt(q, k * 0.04, 0.04, 'trunk', qf); cache.set(k, s); } return s; };
    const S = new THREE.Vector3(), W = new THREE.Vector3(), E = new THREE.Vector3(), pt = new THREE.Vector3(), ax = new THREE.Vector3();
    const qa = new THREE.Quaternion();
    const pen = () => {
      rig.refreshAll(p);
      let worst = 0;
      for (const [bone, t] of [[chain.upper, 0.55], [chain.upper, 0.85], [chain.lower, 0.25], [chain.lower, 0.55]]) {
        rig.pointOnBone(p, bone, t, pt);
        const s = sec(pt.y);
        if (!s) continue;
        const k = insideSection(s, pt).k;
        const m = 1.18 - k; // a little room for the sleeve
        if (m > worst) worst = m;
      }
      return worst;
    };
    let worst = pen(), turned = 0;
    for (let it = 0; it < 6 && worst > 0; it++) {
      rig.worldPos(p, chain.upper, S); rig.worldPos(p, chain.end, W); rig.worldPos(p, chain.lower, E);
      ax.subVectors(W, S).normalize();
      // the way that takes the elbow farther from q's spine
      const Q = pelvis(q);
      const dist = (sign) => {
        qa.setFromAxisAngle(ax, sign * 0.1);
        const e = E.clone().sub(S).applyQuaternion(qa).add(S);
        return Math.hypot(e.x - Q.x, e.z - Q.z);
      };
      const sign = dist(1) >= dist(-1) ? 1 : -1;
      qa.setFromAxisAngle(ax, sign * 0.1);
      rig.rotateWorld(p, chain.upper, qa);
      rig.refreshControl(p, chain.cUpper);
      turned += 0.1;
      const w2 = pen();
      if (w2 >= worst - 1e-4 && turned > 0.25) break;
      worst = w2;
    }
    if (turned > 0 && solve) { C().solve(p); p.applyPose(); }
    return worst;
  }

  /** looks at the other's eyes; the head helps when the eyes cannot reach */
  function eyesOn(p, q, amount = 0.6) {
    const r = dir.turnToward(p, q, { body: 'eyes', commit: false });
    if (r && !r.reached) dir.turnToward(p, q, { body: 'head', amount, commit: false });
  }

  // ------------------------------------------------------------------ the gestures
  /** Si avvicina: A walks to conversational distance and faces B; B turns toward A. */
  function avvicina(a, b) {
    ensure(a, b);
    releaseBetween(a, b);
    standUp(a);
    const Bp = pelvis(b), Bf = fwd(b), toA = flatDir(Bp, pelvis(a), Bf);
    const seatedB = !dir.isStanding(b);
    const d = (seatedB ? 0.6 : 0.7) * avgScale(a, b);
    let ref = toA, angles = [0, 15, -15, 30, -30, 45, -45, 60, -60, 90, -90, 120, -120, 160, -160];
    if (seatedB || dir.isReclined(b)) {
      // a seated person cannot turn round: in front of them, toward the side A comes from
      ref = flatDir(new THREE.Vector3(), Bf.clone().multiplyScalar(0.65).add(toA.clone().multiplyScalar(0.35)), Bf);
      angles = [0, 20, -20, 40, -40, 60, -60, 80, -80];
    }
    const spot = findSpot(a, Bp, ref, d, angles, { tol: 0.12 });
    if (!spot) dir.fail(`Non c’è posto vicino ${toName(b)}: sposta un arredo`);
    standAt(a, spot.pos, flatDir(spot.pos, Bp));
    dir.turnToward(b, a, { body: seatedB ? 'chest' : 'full', amount: 0.9, commit: false });
    eyesOn(a, b, 0.8);
    last = { g: 'avvicina', a, b };
    return `${a.name} si avvicina ${toName(b)}`;
  }

  /** Porge la mano: A comes to handshake distance and offers its hand (B looks at A). */
  function porgi(a, b, { side = null } = {}) {
    ensure(a, b);
    releaseBetween(a, b);
    if (dir.isReclined(b)) dir.fail(`${b.name} è sdraiato: non può dare la mano`);
    side = side || freeSide(a, 'R');
    if (!side) dir.fail(`${a.name} ha le mani occupate: posa prima l’oggetto`);
    standUp(a);
    const Bp = pelvis(b), Bf = fwd(b), toA = flatDir(Bp, pelvis(a), Bf);
    const seatedB = !dir.isStanding(b);
    const d = (seatedB ? 0.5 : 0.57) * avgScale(a, b);
    let ref = toA;
    if (seatedB) ref = flatDir(new THREE.Vector3(), Bf.clone().multiplyScalar(0.7).add(toA.clone().multiplyScalar(0.3)), Bf);
    const angles = seatedB ? SEATED_ANGLES : [0, 15, -15, 30, -30, 50, -50, 75, -75, 110, -110, 150, -150];
    const spot = findSpot(a, Bp, ref, d, angles, { tol: 0.08 }) || (seatedB ? findSpot(a, Bp, ref, d + 0.15, angles, { tol: 0.1 }) : null);
    if (!spot) dir.fail(`Non c’è posto davanti ${toName(b)}: sposta un arredo`);
    const keepHands = held(a).length > 0;
    standAt(a, spot.pos, flatDir(spot.pos, Bp), () => applyGesturePose(a, 'offer', { side, keepHands }));
    // B turns to A (a seated B only with the chest)
    dir.turnToward(b, a, { body: seatedB ? 'chest' : 'full', amount: 0.85, commit: false });
    // the open hand at A's side of the meeting point, thumb up, fingers toward B
    const sideB = freeSide(b, side) || side;
    const M = meetPoint(a, side, b, sideB);
    const ab = flatDir(pelvis(a), pelvis(b));
    const lat = leftOf(ab);
    const out = side === 'R' ? lat.clone() : lat.clone().negate();
    const fingers = ab.clone().multiplyScalar(Math.cos(14 * D2R)).addScaledVector(UP, -Math.sin(14 * D2R));
    handTo(a, side, M.clone().addScaledVector(ab, -0.07 * scaleOf(a)).addScaledVector(out, -0.012), out, fingers);
    applyHandPreset(a, 'karate', side, 0.85);
    eyesOn(a, b, 0.7);
    face(a, 'smile', 0.6);
    face(b, 'smile', 0.25);
    last = { g: 'porgi', a, b, side, sideB };
    return `${a.name} porge la mano ${toName(b)}`;
  }

  /** Stringi: both hands meet, palm on palm, real contacts both ways, grips wrapped. */
  function stringi(a, b) {
    ensure(a, b);
    if (!(last?.g === 'porgi' && last.a === a && last.b === b)) porgi(a, b);
    const side = last.side;
    let sideB = last.sideB || side;
    if (holds(b, sideB)) sideB = freeSide(b, sideB);
    if (!sideB) dir.fail(`${b.name} ha le mani occupate`);
    const seatedB = !dir.isStanding(b);
    if (!seatedB) standAt(b, pelvis(b), flatDir(pelvis(b), pelvis(a)), () => applyGesturePose(b, 'offer', { side: sideB, keepHands: held(b).length > 0 }));
    const ab = flatDir(pelvis(a), pelvis(b));
    const lat = leftOf(ab);
    const outA = side === 'R' ? lat.clone() : lat.clone().negate();
    const M = meetPoint(a, side, b, sideB);
    const t = 0.012 * (scaleOf(a) + scaleOf(b)) / 2;
    const down = (v, deg) => v.clone().multiplyScalar(Math.cos(deg * D2R)).addScaledVector(UP, -Math.sin(deg * D2R));
    const fA = down(ab, 10), fB = down(ab.clone().negate(), 10);
    // A's hand at its half of the grip, B's palm on A's palm: a contact on A's hand, so B's hand
    // follows when either of them is moved (one way only: two hands chasing each other drift)
    let rb;
    if (seatedB) {
      handTo(b, sideB, M.clone().addScaledVector(outA, t), outA.clone().negate(), fB);
      const pb = palmFrame(app, b, sideB);
      rb = pin(a, side, pb.C, pb.A, { character: b, bone: 'wrist.' + sideB }, fA);
    } else {
      handTo(a, side, M.clone().addScaledVector(outA, -t), outA, fA);
      const pa = palmFrame(app, a, side);
      rb = pin(b, sideB, pa.C, pa.A, { character: a, bone: 'wrist.' + side }, fB);
    }
    trace('stringi pin', () => ({ seatedB, err: r3(rb.error), M: M.toArray().map(r3) }));
    if (rb.error > 0.045 * scaleOf(a)) reachFail('Le mani non si raggiungono: avvicinali o libera spazio intorno', rb.error);
    // grips: the fingers close around the other hand
    for (const [ch, sd] of [[a, side], [b, sideB]]) {
      const hs = palmFrame(app, ch, sd).hs * scaleOf(ch);
      wrapHand(ch, sd, 0.017 * hs, { base: () => applyHandPreset(ch, 'karate', sd, 0.6) });
      ch.applyPose();
    }
    eyesOn(a, b, 0.6);
    eyesOn(b, a, 0.6);
    face(a, 'smile', 0.65);
    face(b, 'smile', 0.55);
    last = { g: 'stringi', a, b, side, sideB };
    return `${a.name} e ${b.name} si stringono la mano`;
  }

  /** Consola: A beside B, a hand on B's shoulder, head tilted toward B; B looks down. */
  function consola(a, b) {
    ensure(a, b);
    releaseBetween(a, b);
    standUp(a);
    const lying = dir.isReclined(b);
    const Bp = pelvis(b), Bf = fwd(b), Bl = leftOf(Bf), Ap = pelvis(a);
    const sB = scaleOf(b), sA = scaleOf(a);
    const near = Math.sign((Ap.x - Bp.x) * Bl.x + (Ap.z - Bp.z) * Bl.z) || 1;
    // the shoulders of both (half widths) side by side, a little room between
    const half = (ch) => Math.hypot(...['x', 'z'].map((k) => boneW(ch, 'upperarm01.L')[k] - boneW(ch, 'upperarm01.R')[k])) / 2 + 0.07 * scaleOf(ch);
    let center = Bp, ref = Bf, angles, dists;
    if (lying) {
      // beside the chest of a person lying down, on one knee
      center = boneW(b, 'spine02'); ref = flatDir(center, Ap, Bl);
      angles = [0, 20, -20, 40, -40];
      dists = [0.42 * sA + 0.12 * sB];
    } else {
      const deg = [96, 82, 110, 68, 124, 54, 140];
      angles = [...deg.map((x) => x * near), ...deg.map((x) => -x * near)];
      const d = half(a) + half(b) + 0.02;
      dists = [d, d + 0.08, d + 0.18];
    }
    let spot = null;
    for (const d of dists) { spot = findSpot(a, center, ref, d, angles, { ignore: [b], tol: 0.07 }); if (spot) break; }
    if (!spot) dir.fail(`Non c’è posto accanto ${toName(b)}: sposta un arredo`);
    const toB = flatDir(spot.pos, Bp);
    // turned toward B by 30°: B's facing rotated toward the side B is on
    const bSide = Math.sign(toB.x * leftOf(Bf).x + toB.z * leftOf(Bf).z) || -near;
    const faceDir = lying ? toB : rotY(Bf, bSide * 30 * D2R);
    const side = (toB.x * leftOf(faceDir).x + toB.z * leftOf(faceDir).z) >= 0 ? 'L' : 'R';
    // a partner low down (on the floor, a low sofa, lying): on one knee
    const nb = ((Ap.x - Bp.x) * Bl.x + (Ap.z - Bp.z) * Bl.z) >= 0 ? 'L' : 'R';
    const sh = boneW(b, 'upperarm01.' + nb);
    const kneel = lying || sh.y - a.root.position.y < restHeight(a, 'upperleg01.L') * 1.02;
    const keepHands = held(a).length > 0;
    standAt(a, spot.pos, faceDir, () => applyGesturePose(a, kneel ? 'console_kneel' : 'console', { side, keepHands }));
    plantFeet(a);
    if (!lying) fitDistance(a, b, dressMargin(a) + dressMargin(b) + 0.03, 0.2, { minY: pelvis(a).y });
    // the shoulder of B on A's side: on its top when it is lower than A's (seated, shorter: the
    // palm rests on it), else on the back of the shoulder (the shoulder blade, palm forward)
    const toA = flatDir(Bp, pelvis(a));
    const bs = (toA.x * Bl.x + toA.z * Bl.z) >= 0 ? 'L' : 'R';
    const S = boneW(b, 'upperarm01.' + bs);
    const inward = flatDir(S, boneW(b, 'spine01'));
    // a shoulder lower than A's own (seated, shorter, lying): the palm on its top; a shoulder as
    // high or higher (a taller B): the hand on the outside of the upper arm, below the shoulder
    const shA = boneW(a, 'upperarm01.' + side);
    const top = lying || S.y < shA.y + 0.03 * sA;
    let hit = null, tangent;
    if (top) {
      const aim = S.clone().addScaledVector(inward, 0.035 * sB).addScaledVector(Bf, -0.02 * sB);
      const origin = aim.clone().addScaledVector(UP, 0.3 * sB).addScaledVector(toA, 0.08 * sB);
      hit = bodyHit(app, b, origin, aim.clone().sub(origin));
      tangent = Bf.clone().addScaledVector(UP, -0.3);
    } else {
      const ua = new THREE.Vector3();
      posing().rig.pointOnBone(b, b.model.boneIndex.get('upperarm01.' + bs), 0.3, ua);
      ua.y = Math.min(ua.y, shA.y - 0.04 * sA);
      const from = flatDir(ua, shA).addScaledVector(Bf, -0.25).normalize();
      hit = bodyHit(app, b, ua.clone().addScaledVector(from, 0.3), from.clone().negate(), 0.6);
      tangent = Bf.clone();
    }
    if (!hit) hit = bodyHit(app, b, S.clone().addScaledVector(toA, 0.4), toA.clone().negate());
    if (!hit) dir.fail(`Non trovo la spalla di ${b.name}`);
    const r = pinBest(a, side, hit.point, hit.normal, { character: b, bone: hit.bone || 'spine01' }, [tangent, null]);
    trace('consola pin', () => ({ top, err: r3(r.error), bone: hit.bone, d: r3(dir.distance(a, b)), side, P: hit.point.toArray().map(r3), N: hit.normal.toArray().map(r3), shA: boneW(a, 'upperarm01.' + side).toArray().map(r3), palm: palmFrame(app, a, side).C.toArray().map(r3), S: S.toArray().map(r3) }));
    if (r.error > 0.065 * sA) reachFail('La spalla è fuori portata: avvicinali o libera spazio intorno', r.error);
    applyHandPreset(a, 'relaxed', side, 0.35);
    // B: head down, shoulders dropping, eyes to the floor in front (or the lap)
    if (!lying) {
      downcast(b);
      const lookAt = pelvis(b).addScaledVector(fwd(b), (dir.isStanding(b) ? 0.9 : 0.45) * sB);
      lookAt.y = dir.isStanding(b) ? b.root.position.y + 0.02 : pelvis(b).y + 0.05;
      look(b, lookAt);
    }
    // A looks at B's lowered face (the eyes, the head only as much as needed)
    const r2 = dir.turnToward(a, b, { body: 'eyes', commit: false });
    if (r2 && !r2.reached) dir.turnToward(a, b, { body: 'head', amount: 0.35, commit: false });
    face(a, 'sad', 0.4);
    face(b, 'sad', 0.8);
    last = { g: 'consola', a, b, side };
    return `${a.name} consola ${b.name}`;
  }

  /** head and neck lowered, shoulders a little forward and down (absolute adds on the current pose) */
  function downcast(ch) {
    const { rig, controls } = posing();
    const add = (id, key, deg) => {
      const c = controls.get(id), k = c?.axes.findIndex((x) => x.key === key);
      if (!c || k < 0) return;
      rig.write(ch, c, k, rig.read(ch, c, k) + deg * D2R);
    };
    add('neck', 'flex', 14); add('head', 'flex', 12); add('chest', 'flex', 5);
    for (const s of ['L', 'R']) { add('shoulder.' + s, 'prot', 6); add('shoulder.' + s, 'elev', -5); }
    rig.refreshAll(ch);
    ch.applyPose();
  }

  /** Abbraccio: both arms around the other (real contacts on the back), chests close, heads side by side. */
  function abbraccio(a, b) {
    ensure(a, b);
    releaseBetween(a, b);
    if (dir.isReclined(a) || dir.isReclined(b)) dir.fail('Per abbracciarsi devono stare in piedi');
    standUp(a); standUp(b);
    const hA = stature(a), hB = stature(b), ratio = hA / hB;
    const mode = (r) => (r > 1.16 ? 'hug_tall' : r < 1 / 1.16 ? 'hug_short' : 'hug');
    // much taller than a standing partner (an adult and a child): A goes down on one knee
    const kneel = ratio > 1.32;
    const mA = kneel ? 'hug' : mode(ratio), mB = kneel ? 'hug_short' : mode(1 / ratio);
    const Bp = pelvis(b), toA = flatDir(Bp, pelvis(a), fwd(b));
    const d0 = 0.27 * (scaleOf(a) + scaleOf(b)) / 2 + (mA !== 'hug' ? 0.05 : 0);
    const spot = findSpot(a, Bp, toA, d0, [0, 20, -20, 40, -40, 65, -65, 90, -90, 130, -130, 180], { ignore: [b], tol: 0.06 });
    if (!spot) dir.fail(`Non c’è posto per abbracciare ${b.name}: sposta un arredo`);
    // room for both bodies: B is where it stands; A's spot was checked against B's footprint only later (fitted)
    standAt(b, Bp, flatDir(Bp, spot.pos), () => applyGesturePose(b, mB + '_open', { keepHands: held(b).length > 0 }));
    standAt(a, spot.pos, flatDir(spot.pos, Bp), () => applyGesturePose(a, kneel ? 'hug_kneel' : mA, { keepHands: held(a).length > 0 }));
    if (!kneel) plantFeet(a);
    plantFeet(b);
    // the upper bodies just touch (chest to chest, clothes between); the legs are staggered by
    // the poses (left foot forward, right back for both) and only checked afterwards
    const hips = Math.max(pelvis(a).y, pelvis(b).y) - 0.04 * (scaleOf(a) + scaleOf(b)) / 2;
    const upper = { partA: 'trunk', partB: 'trunk', minY: hips };
    trace('hug placed', () => ({ d: r3(dir.distance(a, b)), upper: r3(coreGap(a, b, upper).gap), legs: r3(coreGap(a, b, { maxY: hips }).gap), modes: [mA, mB] }));
    fitDistance(a, b, dressMargin(a) + dressMargin(b) + 0.004, 0.35, upper);
    // knees and shins must not cross (the feet are staggered by the stances)
    const shins = { minY: Math.min(a.root.position.y, b.root.position.y) + 0.22 * (scaleOf(a) + scaleOf(b)) / 2, maxY: hips };
    const legs = coreGap(a, b, shins);
    if (legs.gap < 0.004) fitDistance(a, b, 0.004, 0.08, shins);
    trace('hug fitted', () => ({ d: r3(dir.distance(a, b)), upper: coreGap(a, b, upper), legs: r3(coreGap(a, b, { maxY: hips }).gap) }));
    // the arms (each person: left arm high, right arm low; tall: both high, short: both low)
    const plan = { hug: [['L', 'high'], ['R', 'low']], hug_tall: [['L', 'high'], ['R', 'mid']], hug_short: [['L', 'mid'], ['R', 'low']] };
    const errs = [];
    // each new contact is held still while the next arms are placed (no re-solve cascade at
    // every step); all four are solved together at the end
    const placed = [];
    try {
      for (const [p, q, m] of [[a, b, mA], [b, a, mB]]) {
        for (const [side, lvl] of plan[m]) {
          if (holds(p, side)) continue; // a hand holding something stays as it is
          errs.push(wrapArm(p, q, side, lvl, true));
          if (C().has(p, 'hand.' + side)) { C().suspend(p, 'hand.' + side, true); placed.push([p, 'hand.' + side]); }
        }
      }
      if (errs.some((e) => e > 0.07)) reachFail('Le braccia non arrivano: prova con i due più vicini', errs);
      trace('hug arms', () => ({ d: r3(dir.distance(a, b)), errs: errs.map(r3) }));
      for (const [p, q, m] of [[a, b, mA], [b, a, mB]]) for (const [side] of plan[m]) if (!holds(p, side)) { const w = clearArm(p, side, q, false); trace('clearArm ' + p.name + side, () => r3(w)); }
    } finally {
      for (const [p, e] of placed) C().suspend(p, e, false);
    }
    // (clearHeads below solves every contact of the two once at its end)
    clearHeads(a, b);
    trace('hug heads', () => ({ d: r3(dir.distance(a, b)), heads: r3(dir.headWorld(a).distanceTo(dir.headWorld(b))), ha: r3(coreGap(a, b, { partA: 'head', partB: 'trunk' }).gap), hb: r3(coreGap(b, a, { partA: 'head', partB: 'trunk' }).gap) }));
    // eyes past the other's shoulder (on one's own left), soft happy faces
    for (const [p, q] of [[a, b], [b, a]]) {
      const f = flatDir(pelvis(p), pelvis(q));
      const e = dir.eyesWorld(p).addScaledVector(f, 1.2).addScaledVector(leftOf(f), 0.7).addScaledVector(UP, -0.15);
      look(p, e);
    }
    face(a, 'happy', 0.55);
    face(b, 'happy', 0.5);
    last = { g: 'abbraccio', a, b };
    return `${a.name} abbraccia ${b.name}`;
  }

  /**
   * One arm of p around q: first beside q's flank (the elbow goes out), then the palm on q's
   * back (contact on q's spine bone there). lvl 'high' (shoulder blades) | 'mid' | 'low' (waist).
   * Returns the contact error (m).
   */
  function wrapArm(p, q, side, lvl, bend = false) {
    const sq = scaleOf(q);
    const Qf = fwd(q), Ql = leftOf(Qf);
    const pass = side === 'L' ? -1 : 1; // p's left arm goes round q's right side (they face each other)
    const bone = lvl === 'high' ? 'spine01' : lvl === 'mid' ? 'spine03' : 'spine04';
    const S = boneW(q, bone);
    if (lvl === 'high') S.y -= 0.03 * sq;
    const sec = sectionAt(q, S.y, 0.05, 'trunk', Qf);
    const halfW = sec ? (pass > 0 ? sec.x1 : -sec.x0) : 0.17 * sq;
    const back = sec ? -sec.z0 : 0.12 * sq;
    // beside the flank, outside, level with the back
    const way = S.clone().addScaledVector(Ql, pass * (halfW + 0.07 * sq)).addScaledVector(Qf, -0.5 * back);
    handTo(p, side, way, Ql.clone().multiplyScalar(-pass), Qf.clone().negate());
    // the palm on the back, across the spine for the high arm
    const lat = (lvl === 'high' ? -0.05 : lvl === 'mid' ? -0.01 : 0.03) * pass * sq;
    const aim = S.clone().addScaledVector(Ql, lat);
    const hit = bodyHit(app, q, aim.clone().addScaledVector(Qf, -0.5), Qf);
    if (!hit) return Infinity;
    const tangent = Ql.clone().multiplyScalar(-pass).addScaledVector(UP, lvl === 'low' ? -0.35 : -0.15);
    const r = pin(p, side, hit.point, hit.normal, { character: q, bone: hit.bone || bone }, tangent, bend);
    return r.error;
  }

  /**
   * heads of a hug side by side: the heads lean apart sideways (each to its own left: neck and
   * upper back) until their centres are a head's width apart across the line between the two;
   * a face still inside the other one's trunk turns further (the cheek rests on the other).
   * The contacts are not re-solved at every try (suspended), only once at the end.
   */
  function clearHeads(a, b) {
    const { rig, controls } = posing();
    const add = (ch, id, key, deg) => {
      const c = controls.get(id), k = c?.axes.findIndex((x) => x.key === key);
      if (c && k >= 0) rig.write(ch, c, k, rig.read(ch, c, k) + deg * D2R);
    };
    const pins = [a, b].flatMap((c) => C().list(c).map((p) => [c, p.e]));
    for (const [c, e] of pins) C().suspend(c, e, true);
    try {
      const across = leftOf(flatDir(pelvis(a), pelvis(b))); // A's left
      const need = 0.16 * (scaleOf(a) + scaleOf(b)) / 2;
      for (let it = 0; it < 4; it++) {
        const ha = dir.headWorld(a), hb = dir.headWorld(b);
        const sep = (ha.x - hb.x) * across.x + (ha.z - hb.z) * across.z; // + = A's head on A's left
        const vert = Math.abs(ha.y - hb.y);
        if (sep >= need || vert > need * 1.3) break;
        // degrees of lean that move a head sideways by the missing half (neck ~ 0.14 m lever)
        const deg = Math.min(9, ((need - sep) / 2 / (0.14 * (scaleOf(a) + scaleOf(b)) / 2)) * 57.3 * 0.6);
        for (const ch of [a, b]) {
          add(ch, 'neck', 'lat', deg * 0.6); add(ch, 'chest', 'lat', deg * 0.3); add(ch, 'head', 'lat', deg * 0.2);
          rig.refreshAll(ch);
        }
      }
      for (const [p, q] of [[a, b], [b, a]]) {
        p.applyPose();
        for (let k = 0; k < 3; k++) {
          const g = coreGap(p, q, { partA: 'head', partB: 'trunk' }).gap;
          if (!(g < dressMargin(q) * 0.5)) break;
          add(p, 'neck', 'rot', 12); add(p, 'head', 'rot', 6); add(p, 'neck', 'flex', -4); add(p, 'head', 'flex', -4);
          rig.refreshAll(p);
          p.applyPose();
        }
      }
    } finally {
      for (const [c, e] of pins) C().suspend(c, e, false);
    }
    C().changed(a);
    C().changed(b);
  }

  /** Afferra il braccio: A's hand round B's forearm; B turns, leans away, its arm pulled toward A. */
  function afferra(a, b) {
    ensure(a, b);
    releaseBetween(a, b);
    if (dir.isReclined(b)) dir.fail(`${b.name} è sdraiato: avvicinati invece`);
    standUp(a);
    const Bp = pelvis(b), Bf = fwd(b), Bl = leftOf(Bf), Ap = pelvis(a);
    const sB = scaleOf(b);
    const near = ((Ap.x - Bp.x) * Bl.x + (Ap.z - Bp.z) * Bl.z) >= 0 ? 1 : -1;
    const d = 0.42 * avgScale(a, b);
    const deg = [38, 52, 24, 68, 12, 86];
    let spot = findSpot(a, Bp, Bf, d, [...deg.map((x) => x * near), ...deg.map((x) => -x * near)], { tol: 0.08 });
    if (!spot) spot = findSpot(a, Bp, Bf, d + 0.12, [...deg.map((x) => x * near), ...deg.map((x) => -x * near)], { tol: 0.1 });
    if (!spot) dir.fail(`Non c’è posto vicino ${toName(b)}: sposta un arredo`);
    // B's arm on A's side
    const bsSign = Math.sign(spot.dir.x * Bl.x + spot.dir.z * Bl.z) || near;
    const bs = bsSign > 0 ? 'L' : 'R';
    const elbow0 = boneW(b, 'lowerarm01.' + bs);
    const faceDir = flatDir(spot.pos, elbow0, flatDir(spot.pos, Bp));
    const side = (() => { const l = leftOf(faceDir); const t = flatDir(spot.pos, Bp); return (t.x * l.x + t.z * l.z) >= 0 ? 'L' : 'R'; })();
    const aSide = holds(a, side) && !holds(a, side === 'L' ? 'R' : 'L') ? (side === 'L' ? 'R' : 'L') : side;
    standAt(a, spot.pos, faceDir, () => applyGesturePose(a, 'grab', { side: aSide, keepHands: held(a).length > 0 }));
    plantFeet(a);
    fitDistance(a, b, 0.02, 0.25, { maxY: pelvis(a).y });
    // B reacts: turns toward A with the chest, leans away, the arm comes toward A
    dir.turnToward(b, a, { body: 'chest', amount: 0.45, commit: false });
    {
      const { rig, controls } = posing();
      const add = (id, key, dg) => { const c = controls.get(id), k = c?.axes.findIndex((x) => x.key === key); if (c && k >= 0) rig.write(b, c, k, rig.read(b, c, k) + dg * D2R); };
      add('chest', 'flex', -5); add('abdomen', 'flex', -3); add('chest', 'lat', bs === 'L' ? -4 : 4);
      rig.refreshAll(b); b.applyPose();
    }
    if (!holds(b, bs)) {
      // the grabbed arm: pulled a little forward and straightened
      const { rig, controls } = posing();
      const add = (id, key, dg) => { const c = controls.get(id), k = c?.axes.findIndex((x) => x.key === key); if (c && k >= 0) rig.write(b, c, k, rig.read(b, c, k) + dg * D2R); };
      add('arm.' + bs, 'flex', 14); add('forearm.' + bs, 'flex', -12);
      rig.refreshAll(b); b.applyPose();
    }
    // A's hand round B's forearm (the side facing A)
    const E = boneW(b, 'lowerarm01.' + bs), W = boneW(b, 'wrist.' + bs);
    const axis = W.clone().sub(E).normalize();
    const mid = E.clone().lerp(W, 0.5);
    const shA = boneW(a, 'upperarm01.' + aSide);
    const from = shA.clone().sub(mid); from.addScaledVector(axis, -from.dot(axis)); from.normalize();
    const hit = bodyHit(app, b, mid.clone().addScaledVector(from, 0.25), from.clone().negate(), 0.5);
    if (!hit) dir.fail(`Non trovo il braccio di ${b.name}`);
    // fingers round the arm, the way the open hand already turns (the smaller wrist turn)
    const F = new THREE.Vector3().crossVectors(axis, hit.normal).normalize();
    if (F.dot(palmFrame(app, a, aSide).F) < 0) F.negate();
    const r = pinBest(a, aSide, hit.point, hit.normal, { character: b, bone: hit.bone || 'lowerarm01.' + bs }, [F, F.clone().negate(), null]);
    trace('afferra pin', () => ({ err: r3(r.error), bone: hit.bone }));
    if (r.error > 0.06 * scaleOf(a)) reachFail('Il braccio è fuori portata: avvicinali o libera spazio intorno', r.error);
    // the grip: around the forearm's thickness
    const rad = Math.max(0.022, Math.min(0.045, hit.point.clone().sub(E).cross(axis).length()));
    wrapHand(a, aSide, rad, { base: () => applyHandPreset(a, 'open', aSide, 1) });
    a.applyPose();
    eyesOn(a, b, 0.6);
    face(a, 'determined', 0.75);
    face(b, 'surprised', 0.65);
    last = { g: 'afferra', a, b, side: aSide, sideB: bs };
    return `${a.name} afferra il braccio di ${b.name}`;
  }

  /** the prop a passes: the one given, else the one in its hand, else a new book in a free hand */
  function propFor(a, b, prop) {
    const M = props();
    if (!M) dir.fail('Oggetti non disponibili');
    let p = prop || held(a)[0] || null;
    if (p && p.hold?.ch === b) dir.fail(`${p.type.label}: è già in mano ${toName(b)}`);
    if (!p) {
      p = M.add('libro', { near: a, select: false });
      if (!p) dir.fail('Non riesco a creare l’oggetto');
    }
    if (!p.isHand) dir.fail(`${p.type.label}: troppo grande da passare di mano`);
    if (!p.hold || p.hold.ch !== a) {
      if (p.hold) M.detach(p, { emit: false });
      const side = M.freeHand(a) || 'R';
      if (!M.attach(p, a, side, { pose: true })) dir.fail(`Non riesco a dare ${p.type.label.toLowerCase()} a ${a.name}`);
    }
    return p;
  }

  /** Passa un oggetto: A holds it out halfway, B's hand takes the other end (contact on A's hand). */
  function passa(a, b, { prop = null } = {}) {
    ensure(a, b);
    releaseBetween(a, b);
    if (dir.isReclined(b)) dir.fail(`${b.name} è sdraiato: avvicinati invece`);
    const p = propFor(a, b, prop);
    const side = p.hold.side;
    standUp(a);
    const sideB = freeSide(b, side);
    if (!sideB || holds(b, sideB)) dir.fail(`${b.name} ha le mani occupate`);
    const Bp = pelvis(b), Bf = fwd(b), toA = flatDir(Bp, pelvis(a), Bf);
    const seatedB = !dir.isStanding(b);
    const d = (seatedB ? 0.46 : 0.5) * avgScale(a, b);
    const ref = seatedB ? flatDir(new THREE.Vector3(), Bf.clone().multiplyScalar(0.7).add(toA.clone().multiplyScalar(0.3)), Bf) : toA;
    const angles = seatedB ? SEATED_ANGLES : [0, 15, -15, 30, -30, 50, -50, 75, -75, 110, -110, 150, -150];
    const spot = findSpot(a, Bp, ref, d, angles, { tol: 0.08 }) || (seatedB ? findSpot(a, Bp, ref, d + 0.15, angles, { tol: 0.1 }) : null);
    if (!spot) dir.fail(`Non c’è posto davanti ${toName(b)}: sposta un arredo`);
    standAt(a, spot.pos, flatDir(spot.pos, Bp), () => applyGesturePose(a, 'give', { side, keepHands: true }));
    if (!seatedB) standAt(b, Bp, flatDir(Bp, spot.pos), () => applyGesturePose(b, 'receive', { side: sideB, keepHands: held(b).length > 0 }));
    else dir.turnToward(b, a, { body: 'chest', amount: 0.7, commit: false });
    // the object at the meeting point (its center), held with the thumb up, toward B
    const ab = flatDir(pelvis(a), pelvis(b));
    const lat = leftOf(ab);
    const out = side === 'R' ? lat.clone() : lat.clone().negate();
    const fingers = ab.clone().multiplyScalar(Math.cos(25 * D2R)).addScaledVector(UP, -Math.sin(25 * D2R));
    const M = meetPoint(a, side, b, sideB, { lift: 0.08 });
    const pal = palmFrame(app, a, side).C.clone();
    let target = M.clone();
    for (let it = 0; it < 3; it++) {
      const c = propCenter(p);
      const err = M.clone().sub(c);
      if (it && err.length() < 0.01) break;
      target = (it ? palmFrame(app, a, side).C : pal).clone().add(err);
      handTo(a, side, target, out, fingers);
    }
    // B's hand on the far side of the object
    const c = propCenter(p);
    const hit = propHit(p, c.clone().addScaledVector(ab, 0.4), ab.clone().negate(), 0.8);
    const P = hit ? hit.point : c.clone().addScaledVector(ab, -0.04);
    const N = hit ? hit.normal : ab.clone().negate();
    const tangent = UP.clone().multiplyScalar(0.6).addScaledVector(ab, -0.4);
    const r = pinBest(b, sideB, P, N, { character: a, bone: 'wrist.' + side }, [tangent, null]);
    trace('passa pin', () => ({ err: r3(r.error) }));
    if (r.error > 0.045 * scaleOf(b)) reachFail('Le mani non si raggiungono: avvicinali o libera spazio intorno', r.error);
    applyHandPreset(b, 'hold', sideB, 0.85);
    eyesOn(a, b, 0.5);
    look(b, propCenter(p));
    face(a, 'smile', 0.5);
    face(b, 'smile', 0.35);
    last = { g: 'passa', a, b, side, sideB, prop: p.id };
    return `${a.name} passa ${withArt(p)} ${toName(b)}`;
  }

  /** Consegna: the object goes into B's hand (props grip), A lets go. */
  function consegna(a, b, opts = {}) {
    ensure(a, b);
    if (!(last?.g === 'passa' && last.a === a && last.b === b && props()?.byId(last.prop)?.hold?.ch === a)) passa(a, b, opts);
    const p = props().byId(last.prop);
    const side = last.side, sideB = last.sideB;
    C().remove(b, 'hand.' + sideB);
    props().detach(p, { emit: false });
    if (!props().attach(p, b, sideB, { pose: true })) dir.fail(`${b.name} non riesce a prenderlo`);
    // B brings it toward its chest a little; A's arm relaxes
    const pb = palmFrame(app, b, sideB);
    const toB = flatDir(pelvis(a), pelvis(b));
    posing().reach(b, 'hand.' + sideB, pb.C.clone().addScaledVector(toB, 0.1 * scaleOf(b)).addScaledVector(UP, -0.03), { commit: false });
    props().refreshHold?.(p);
    relaxArm(a, side);
    a.applyPose();
    look(b, dir.eyesWorld(a));
    eyesOn(a, b, 0.4);
    face(a, 'smile', 0.45);
    face(b, 'smile', 0.6);
    last = { g: 'consegna', a, b, side, sideB, prop: p.id };
    return `${a.name} consegna ${withArt(p)} ${toName(b)}`;
  }

  /** Insegue: A runs after B, both running along one direction at a believable distance. */
  function insegue(a, b) {
    ensure(a, b);
    releaseBetween(a, b);
    const Ap = pelvis(a);
    let Bp = pelvis(b);
    const r0 = flatDir(Ap, Bp, fwd(b));
    const gap = 0.95 * avgScale(a, b);
    // B needs a free spot to run from (a chair under a seated B is in the way)
    if (!dir.isStanding(b)) {
      const s = dir.freeSpot(b, Bp.clone().addScaledVector(fwd(b), 0.42 * scaleOf(b)));
      if (s) Bp = s.position.clone();
    }
    let best = null;
    for (const deg of [0, 15, -15, 30, -30, 50, -50, 75, -75, 105, -105, 140, -140, 180]) {
      const rr = rotY(r0, deg * D2R);
      const bs = dir.freeSpot(b, Bp);
      const Bq = bs ? bs.position : Bp;
      const want = new THREE.Vector3(Bq.x - rr.x * gap, 0, Bq.z - rr.z * gap);
      const as = dir.freeSpot(a, want);
      if (!as || Math.hypot(as.position.x - want.x, as.position.z - want.z) > 0.15) continue;
      // nothing tall between them (they run along a free line)
      best = { rr, A: as.position.clone(), B: Bq.clone() };
      break;
    }
    if (!best) dir.fail('Non c’è spazio per correre: sposta gli arredi');
    // B looks back over the shoulder on the camera's side (the face reads in the panel)
    app.camera.updateMatrixWorld();
    const cam = flatDir(best.B, app.camera.position);
    const camLeft = cam.x * leftOf(best.rr).x + cam.z * leftOf(best.rr).z;
    standAt(b, best.B, best.rr, () => applyGesturePose(b, 'flee', { side: camLeft >= 0 ? 'L' : 'R', keepHands: held(b).length > 0 }));
    standAt(a, best.A, best.rr, () => applyGesturePose(a, 'chase', { side: camLeft >= 0 ? 'R' : 'L', keepHands: held(a).length > 0 }));
    look(b, dir.eyesWorld(a));
    eyesOn(a, b, 0.5);
    face(a, 'determined', 0.8);
    face(b, 'scared', 0.75);
    last = { g: 'insegue', a, b };
    return `${a.name} insegue ${b.name}`;
  }

  /** Sciogli: the contacts between the two are let go, the hands relax. */
  function sciogli(a, b) {
    ensure(a, b);
    const gone = releaseBetween(a, b);
    for (const [ch, eff] of gone) {
      const sd = eff.slice(-1);
      if (eff.startsWith('hand') && !holds(ch, sd)) applyHandPreset(ch, 'relaxed', sd, 1);
    }
    if (!gone.length) dir.fail('Non c’è nessun contatto tra i due');
    if (last && ((last.a === a && last.b === b) || (last.a === b && last.b === a))) last = null;
    return `${a.name} e ${b.name}: contatto sciolto`;
  }

  const RUN = { consola, porgi, stringi, abbraccio, afferra, passa, consegna, insegue, avvicina };

  /** runs gesture `id` (inside the caller's undo step) */
  function run(id, a, b, opts = {}) {
    const fn = RUN[id];
    if (!fn) dir.fail('Gesto sconosciuto');
    debug.t0 = performance.now();
    // A leaves the hands it had on someone else (Si avvicina keeps A's pose: let them go here)
    if (id === 'avvicina') {
      for (const p of [...C().list(a)]) if (p.t?.k === 'ch' && p.t.id !== b.id && p.e.startsWith('hand')) { C().remove(a, p.e); relaxArm(a, p.e.slice(-1)); }
    }
    const out = fn(a, b, opts);
    settleOthers(a, b);
    return out;
  }

  /**
   * Scambia ruoli: the pair is swapped and the last gesture between them is done the other
   * way round (B does it to A). Returns the result text.
   */
  function swap(a, b) {
    ensure(a, b);
    const l = last && ((last.a === a && last.b === b) || (last.a === b && last.b === a)) ? last : null;
    dir.setPair(b, a);
    if (!l) return `${b.name} agisce verso ${a.name}`;
    const na = l.b, nb = l.a;
    let g = l.g;
    const opts = {};
    if (g === 'passa' || g === 'consegna') {
      const p = props()?.byId(l.prop);
      if (p) {
        // the object goes to the new giver first
        if (p.hold?.ch !== na) { C().remove(nb, 'hand.' + (l.sideB || 'R')); props().detach(p, { emit: false }); props().attach(p, na, props().freeHand(na) || 'R', { pose: true }); }
        opts.prop = p;
      }
      g = 'passa';
    }
    if (g === 'stringi') { last = null; porgi(na, nb); return stringi(na, nb); }
    return run(g, na, nb, opts);
  }

  /**
   * ch lets go of everyone (another section's beat replaces the gesture): every contact between ch
   * and another person is released, both ways; the hands that held a person relax (their arm
   * too, unless it holds an object). Inside the caller's step. Returns the number released.
   */
  function letGo(ch) {
    let n = 0;
    for (const other of app.characters) {
      if (other === ch) continue;
      for (const [c, eff] of releaseBetween(ch, other)) {
        n++;
        if (!eff.startsWith('hand')) continue;
        const sd = eff.slice(-1);
        if (holds(c, sd)) applyHandPreset(c, 'relaxed', sd, 1); else relaxArm(c, sd);
        c.applyPose();
      }
    }
    if (n && !dir.previewing && last && (last.a === ch || last.b === ch)) last = null;
    return n;
  }

  return {
    run, swap, sciogli, letGo, debug,
    get last() { return last; },
    set last(v) { last = v; },
    /** follow-up offered for the pair (a, b) now: 'stringi' | 'consegna' | null */
    nextFor(a, b) {
      if (!last || last.a !== a || last.b !== b) return null;
      if (last.g === 'porgi') return 'stringi';
      if (last.g === 'passa' && props()?.byId(last.prop)?.hold?.ch === a) return 'consegna';
      return null;
    },
    /** contacts between a and b right now (for the Sciogli button) */
    linked(a, b) {
      if (!a || !b || !C()) return false;
      return C().list(a).some((p) => p.t?.k === 'ch' && p.t.id === b.id) || C().list(b).some((p) => p.t?.k === 'ch' && p.t.id === a.id);
    },
    held,
  };
}

/** "il libro" / "la tazza" / "l'ombrello" (object label with its article) */
export function withArt(p) {
  const l = (p?.type?.label || 'oggetto').toLowerCase();
  if (/^[aeiou]/.test(l)) return 'l’' + l;
  if (/^(s[bcdfgklmnpqrtvz]|z|gn|ps|x|y)/.test(l)) return 'lo ' + l;
  return (/a$/.test(l.split(' ')[0]) ? 'la ' : 'il ') + l;
}
