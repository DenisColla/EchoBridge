// 3D lift of a 2D stick figure onto a character's rig (Schizzo -> posa).
//
// The joints were drawn over the 3D view, so each one is a ray of the camera that was used
// (stored with the sketch). The rays are cut by the plane through the character's hips facing
// the camera: in-plane coordinates in metres. Scaled orthography (Taylor): with the sketch
// scale s, a bone of length L drawn l long leaves a depth sqrt(L^2 - (l/s)^2) toward or away
// from the camera. The sign (front / back ambiguity) is chosen toward natural poses in the
// body frame (knees and hands forward, the knee bending backward), can be forced per limb
// ("flips") or comes from depth hints (cloud). The pose is then built with the existing pose
// tools: body yaw on ch.root, pelvis / abdomen / chest / neck / head aimed with
// PoseRig.rotateControl (anatomical limits), each limb aimed segment by segment with the
// upper part twisted so the hinge (elbow / knee) bends in the drawn plane.
import * as THREE from 'three';

/** yaw of the body (degrees, + = turned toward the screen right) for each facing choice */
export const FACINGS = [
  { id: 'auto', label: 'Automatica' },
  { id: 'front', label: 'Di fronte', yaw: 0 },
  { id: 'q-left', label: 'Di tre quarti, verso sinistra', yaw: -45 },
  { id: 'p-left', label: 'Di profilo, verso sinistra', yaw: -90 },
  { id: 'q-right', label: 'Di tre quarti, verso destra', yaw: 45 },
  { id: 'p-right', label: 'Di profilo, verso destra', yaw: 90 },
  { id: 'back', label: 'Di spalle', yaw: 180 },
];
export const LIMBS = [
  { id: 'arm.L', label: 'Braccio sinistro' }, { id: 'arm.R', label: 'Braccio destro' },
  { id: 'leg.L', label: 'Gamba sinistra' }, { id: 'leg.R', label: 'Gamba destra' },
  { id: 'torso', label: 'Busto e testa' },
];

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _I = new THREE.Quaternion();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/** camera snapshot {p, q, fov, aspect, near, far} of a perspective camera */
export function cameraSnapshot(cam) {
  return { p: cam.position.toArray().map(r4), q: cam.quaternion.toArray().map(r4), fov: r4(cam.fov), aspect: r4(cam.aspect), zoom: cam.zoom || 1 };
}
const r4 = (v) => Math.round(v * 1e4) / 1e4;
export function cameraFrom(snap, fallback) {
  if (!snap) return fallback;
  const c = new THREE.PerspectiveCamera(snap.fov || 50, snap.aspect || 1, 0.01, 2000);
  c.position.fromArray(snap.p); c.quaternion.fromArray(snap.q); c.zoom = snap.zoom || 1;
  c.updateProjectionMatrix(); c.updateMatrixWorld(true);
  return c;
}

function boneIndex(ch) {
  const m = new Map();
  ch.bones.forEach((b, i) => m.set(b.name, i));
  return m;
}

/** World positions of the rig joints that match the 2D joints. */
export function rigJoints(app, ch) {
  const rig = app.posing.rig, bi = boneIndex(ch);
  const P = (n, out = new THREE.Vector3()) => rig.worldPos(ch, bi.get(n), out);
  ch.root.updateMatrixWorld(true);
  const J = {
    neck: P('neck01'), head: rig.pointOnBone(ch, bi.get('head'), 0.45),
    'shoulder.L': P('upperarm01.L'), 'shoulder.R': P('upperarm01.R'),
    'elbow.L': P('lowerarm01.L'), 'elbow.R': P('lowerarm01.R'),
    'hand.L': P('wrist.L'), 'hand.R': P('wrist.R'),
    'hip.L': P('upperleg01.L'), 'hip.R': P('upperleg01.R'),
    'knee.L': P('lowerleg01.L'), 'knee.R': P('lowerleg01.R'),
    'foot.L': P('foot.L'), 'foot.R': P('foot.R'),
  };
  J.pelvis = J['hip.L'].clone().add(J['hip.R']).multiplyScalar(0.5);
  return J;
}

const SEGS = [
  ['spine', 'pelvis', 'neck'], ['neckHead', 'neck', 'head'],
  ['upperArm.L', 'shoulder.L', 'elbow.L'], ['forearm.L', 'elbow.L', 'hand.L'],
  ['upperArm.R', 'shoulder.R', 'elbow.R'], ['forearm.R', 'elbow.R', 'hand.R'],
  ['thigh.L', 'hip.L', 'knee.L'], ['shin.L', 'knee.L', 'foot.L'],
  ['thigh.R', 'hip.R', 'knee.R'], ['shin.R', 'knee.R', 'foot.R'],
];

/**
 * Computes the 3D target directions. sk = {joints {name: {x, y}} (canvas-height units, y down),
 * aspect (W/H), cam (snapshot), facing, flips {arm.L, ...: bool}, depth {name: z} | null,
 * guessed: string[]}. Returns {front, yaw, dirs {seg: Vector3}} (world).
 */
export function solveDirections(app, ch, sk) {
  const cam = cameraFrom(sk.cam, app.camera);
  cam.updateMatrixWorld(true);
  const rj = rigJoints(app, ch);
  const r = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0).normalize();
  const u = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1).normalize();
  const fc = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 2).normalize(); // toward the viewer
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(fc, rj.pelvis);
  const rc = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const facing = FACINGS.find((f) => f.id === sk.facing) || FACINGS[0];
  const swap = facing.yaw !== undefined && Math.abs(facing.yaw) > 90;
  const src = sk.joints;
  const name2 = (n) => (swap ? n.replace(/\.(L|R)$/, (m, s) => (s === 'L' ? '.R' : '.L')) : n);
  const P2 = {}, Z = {};
  for (const n of Object.keys(src)) {
    const q = src[name2(n)];
    if (!q) continue;
    ndc.set((q.x / (sk.aspect || 1)) * 2 - 1, 1 - 2 * q.y);
    rc.setFromCamera(ndc, cam);
    const hit = rc.ray.intersectPlane(plane, new THREE.Vector3()) || rc.ray.at(cam.position.distanceTo(rj.pelvis), new THREE.Vector3());
    P2[n] = { x: hit.dot(r), y: hit.dot(u) };
    if (sk.depth && Number.isFinite(sk.depth[name2(n)])) Z[n] = sk.depth[name2(n)];
  }
  const guessed = new Set((sk.guessed || []).map(name2));
  // lengths on the rig
  const L = {};
  for (const [id, a, b] of SEGS) L[id] = rj[a].distanceTo(rj[b]);
  const hipW = rj['hip.L'].distanceTo(rj['hip.R']), shW = rj['shoulder.L'].distanceTo(rj['shoulder.R']);
  const len2 = (a, b) => Math.hypot(P2[b].x - P2[a].x, P2[b].y - P2[a].y);
  // sketch scale: the second largest drawn / real ratio (one exaggerated limb does not flatten the rest)
  const ratios = [];
  for (const [id, a, b] of SEGS) if (P2[a] && P2[b] && !(guessed.has(a) && guessed.has(b))) ratios.push(len2(a, b) / L[id]);
  ratios.sort((x, y) => y - x);
  let s = ratios.length > 2 ? ratios[1] : ratios[0];
  if (!(s > 1e-6)) s = len2('pelvis', 'neck') / L.spine || 1;
  // body yaw
  let yaw = 0;
  if (facing.yaw !== undefined) yaw = facing.yaw;
  else {
    const c = Math.min(1, ((len2('hip.L', 'hip.R') / (s * hipW)) + (len2('shoulder.L', 'shoulder.R') / (s * shW))) / 2);
    let mag = c > 0.94 ? 0 : THREE.MathUtils.radToDeg(Math.acos(c));
    // which way: limbs reach toward the side the body faces (knees, feet, hands)
    let cue = 0;
    for (const n of ['knee.L', 'knee.R', 'foot.L', 'foot.R', 'hand.L', 'hand.R', 'elbow.L', 'elbow.R']) if (P2[n] && !guessed.has(n)) cue += P2[n].x - P2.pelvis.x;
    if (mag > 0 && sk.flips?.torso) cue = -cue;
    yaw = mag * (cue < 0 ? -1 : 1);
  }
  // body frame (horizontal): front turned from "toward the camera" by yaw
  const fh = fc.clone().setY(0); if (fh.lengthSq() < 1e-6) fh.copy(u).negate().setY(0);
  fh.normalize();
  const rh = new THREE.Vector3().crossVectors(UP, fh).normalize(); // screen right on the floor
  const yr = THREE.MathUtils.degToRad(yaw);
  const front = fh.clone().multiplyScalar(Math.cos(yr)).addScaledVector(rh, Math.sin(yr)).normalize();
  const left = new THREE.Vector3().crossVectors(UP, front).normalize();
  const flips = sk.flips || {};
  const dirs = {};
  const cand = (id, a, b) => {
    const dx = (P2[b].x - P2[a].x) / s, dy = (P2[b].y - P2[a].y) / s;
    const l = Math.hypot(dx, dy), dz = Math.sqrt(Math.max(0, L[id] * L[id] - l * l));
    const base = new THREE.Vector3().addScaledVector(r, dx).addScaledVector(u, dy);
    return [base.clone().addScaledVector(fc, dz).normalize(), base.clone().addScaledVector(fc, -dz).normalize(), dz / Math.max(1e-6, L[id])];
  };
  // picks the candidate: depth hint, else the prior; `flip` inverts the choice
  const choose = (id, a, b, prior, flip) => {
    const [vp, vm, k] = cand(id, a, b);
    let usePlus;
    if (Number.isFinite(Z[a]) && Number.isFinite(Z[b]) && Math.abs(Z[b] - Z[a]) > 0.08) usePlus = Z[b] > Z[a];
    else usePlus = prior(vp) >= prior(vm);
    if (flip && k > 0.05) usePlus = !usePlus;
    return (dirs[id] = usePlus ? vp : vm);
  };
  const fwd = (v) => v.dot(front);
  choose('spine', 'pelvis', 'neck', (v) => fwd(v) * 0.5 + v.y, !!flips.torso && facing.yaw !== undefined);
  choose('neckHead', 'neck', 'head', (v) => fwd(v) + v.y * 0.5, !!flips.torso && facing.yaw !== undefined);
  for (const S of ['L', 'R']) {
    const fa = !!flips['arm.' + S], fl = !!flips['leg.' + S];
    const ua = choose('upperArm.' + S, 'shoulder.' + S, 'elbow.' + S, fwd, fa);
    choose('forearm.' + S, 'elbow.' + S, 'hand.' + S, (v) => fwd(v) + 0.3 * fwd(ua), fa);
    const th = choose('thigh.' + S, 'hip.' + S, 'knee.' + S, fwd, fl);
    // the knee only bends backward: the shin turns about the hip's left axis
    choose('shin.' + S, 'knee.' + S, 'foot.' + S, (v) => _a.crossVectors(th, v).dot(left), false);
  }
  return { front, left, yaw, dirs, scale: s };
}

/**
 * Applies the solved directions to ch (no undo step, no reset: the caller resets the pose and
 * wraps everything in app.history.batch). Returns the solve.
 */
export function applyLift(app, ch, sk) {
  const rig = app.posing.rig, C = app.posing.controls, bi = boneIndex(ch);
  const sol = solveDirections(app, ch, sk);
  const { dirs, front } = sol;
  // body yaw on the placement (the pose itself starts from the rest pose, which faces +Z)
  ch.root.rotation.y = Math.atan2(front.x, front.z);
  ch.root.updateMatrixWorld(true);
  rig.refreshAll(ch);
  ch.rig.updateMatrixWorld(true);
  const pos = (n) => rig.worldPos(ch, bi.get(n), new THREE.Vector3());
  const pelvisC = () => pos('upperleg01.L').add(pos('upperleg01.R')).multiplyScalar(0.5);
  const turn = (ctrlId, from, to, t = 1) => {
    const ctrl = C.get(ctrlId);
    if (!ctrl || from.lengthSq() < 1e-10) return;
    _q.setFromUnitVectors(_c.copy(from).normalize(), _d.copy(to).normalize());
    if (t < 1) _q.copy(_I).slerp(_q, t);
    const snap = rig.snapshot(ch, ctrl);
    rig.rotateControl(ch, ctrl, _q, snap);
    rig.refreshControl(ch, ctrl);
    if (ctrlId === 'pelvis') rig.refreshAll(ch);
  };
  const spineDir = () => pos('neck01').sub(pelvisC());
  // trunk: 40 % of the tilt on the pelvis, the rest on the back, the leftover back on the pelvis
  turn('pelvis', spineDir(), dirs.spine, 0.4);
  turn('abdomen', spineDir(), dirs.spine, 0.5);
  turn('chest', spineDir(), dirs.spine, 1);
  if (spineDir().normalize().angleTo(dirs.spine) > 0.07) turn('pelvis', spineDir(), dirs.spine, 1);
  // neck and head
  const headC = () => rig.pointOnBone(ch, bi.get('head'), 0.45, new THREE.Vector3());
  turn('neck', headC().sub(pos('neck01')), dirs.neckHead, 0.6);
  turn('head', headC().sub(pos('neck01')), dirs.neckHead, 1);
  // limbs
  const limb = (upId, lowId, A, B, Cn, d1, d2) => {
    for (let it = 0; it < 2; it++) {
      turn(upId, pos(B).sub(pos(A)), d1);
      // twist the upper part about its own axis so the hinge bends toward the drawn lower part
      const ax = pos(B).sub(pos(A)).normalize();
      const f = pos(Cn).sub(pos(B)).normalize();
      const fp = _a.copy(f).addScaledVector(ax, -f.dot(ax)), tp = _b.copy(d2).addScaledVector(ax, -d2.dot(ax));
      if (fp.length() > 0.12 && tp.length() > 0.12) {
        fp.normalize(); tp.normalize();
        const phi = Math.atan2(_c.crossVectors(fp, tp).dot(ax), fp.dot(tp));
        const ctrl = C.get(upId);
        _q2.setFromAxisAngle(ax, phi);
        rig.rotateControl(ch, ctrl, _q2, rig.snapshot(ch, ctrl));
        rig.refreshControl(ch, ctrl);
      }
      turn(lowId, pos(Cn).sub(pos(B)), d2);
    }
  };
  for (const S of ['L', 'R']) {
    limb('arm.' + S, 'forearm.' + S, 'upperarm01.' + S, 'lowerarm01.' + S, 'wrist.' + S, dirs['upperArm.' + S], dirs['forearm.' + S]);
    limb('thigh.' + S, 'shin.' + S, 'upperleg01.' + S, 'lowerleg01.' + S, 'foot.' + S, dirs['thigh.' + S], dirs['shin.' + S]);
  }
  ch.applyPose();
  return sol;
}

/** 2D projection (canvas-height units, y down) of the character's joints with the current camera. */
export function projectRig(app, ch, cam = app.camera) {
  const J = rigJoints(app, ch);
  const rect = app.canvas.getBoundingClientRect();
  const out = {};
  for (const [n, p] of Object.entries(J)) {
    const v = p.clone().project(cam);
    out[n] = { x: ((v.x + 1) / 2) * (rect.width / rect.height), y: (1 - v.y) / 2 };
  }
  return out;
}
