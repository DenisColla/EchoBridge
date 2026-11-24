// Regia › Gesti — reading two bodies close together (measures, clearances, surfaces).
//
// All functions read fresh matrices and the CPU-skinned body (ch.getSkinnedPositions(), the
// same mesh the pose picker uses), so they work on every body type, scale (children) and pose.
// Nothing here changes a pose or records an undo step.
import * as THREE from 'three';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3();
const _m = new THREE.Matrix4();

/** character scale (children are scaled characters) */
export const scaleOf = (ch) => ch.root.scale.y || 1;

/** World position of a bone's head (fresh matrices expected). */
export function boneW(ch, name, out = new THREE.Vector3()) {
  const i = ch.model.boneIndex.get(name);
  return i === undefined ? null : out.setFromMatrixPosition(ch.bones[i].matrixWorld);
}

/** Rest height (m, standing, world scale) of a joint above the character's floor. */
export function restHeight(ch, name) {
  const i = ch.model.boneIndex.get(name);
  const b = i === undefined ? null : ch.model.bones[i];
  const p = b ? ch.jointPositions.get(b.head) : null;
  return p ? p.y * scaleOf(ch) : 0;
}

/** Standing stature proxy (m): the base of the skull in the rest pose (any preset, any scale). */
export const stature = (ch) => restHeight(ch, 'head');

/**
 * Palm frame of a hand (world): wrist E, palm skin point C, out-of-palm A (unit), finger
 * direction F (unit), hand size hs (1 = reference hand). Same construction as the contact pins.
 */
export function palmFrame(app, ch, side, out = {}) {
  const { rig, ik } = app.posing;
  const chain = ik.chains['hand.' + side];
  rig.refreshAll(ch);
  const bi = (n) => ch.model.boneIndex.get(`${n}.${side}`);
  const E = rig.worldPos(ch, chain.end, out.E || new THREE.Vector3());
  const k2 = rig.worldPos(ch, bi('finger2-1'), _a), k5 = rig.worldPos(ch, bi('finger5-1'), _b);
  const k3 = rig.worldPos(ch, bi('finger3-1'), _c), k4 = rig.worldPos(ch, bi('finger4-1'), _d);
  const F = (out.F || new THREE.Vector3()).copy(k2).add(k3).add(k4).add(k5).multiplyScalar(0.25).sub(E);
  const hs = F.length() / 0.092;
  F.normalize();
  const A = (out.A || new THREE.Vector3()).crossVectors(F, _a.subVectors(rig.worldPos(ch, bi('finger2-1'), _a), rig.worldPos(ch, bi('finger5-1'), _b))).normalize();
  if (side === 'R') A.negate();
  const C = ik.effectorPoint(ch, 'hand.' + side, out.C || new THREE.Vector3()).addScaledVector(A, 0.016 * hs);
  return Object.assign(out, { E, C, A, F, hs });
}

// ---------------------------------------------------------------- the body's core (no arms)
/**
 * per model and part set: indices of the body vertices whose main bone belongs to it
 * 'core' = trunk, head and legs (no arms / hands), 'trunk' = core without head and neck,
 * 'head' = head and neck only
 */
const CORE = new WeakMap();
const ARM_RE = /^(shoulder01|upperarm|lowerarm|wrist|finger|metacarpal)/;
const HEAD_RE = /^(neck|head|eye)/;
function coreVertices(model, part = 'core') {
  let byPart = CORE.get(model);
  if (!byPart) { byPart = {}; CORE.set(model, byPart); }
  if (byPart[part]) return byPart[part];
  const verts = model.groupVertices[0];
  const out = [];
  for (let k = 0; k < verts.length; k++) {
    const i = verts[k];
    let best = -1, w = -1;
    for (let j = 0; j < 4; j++) { const ww = model.skinWeight[i * 4 + j]; if (ww > w) { w = ww; best = model.skinIndex[i * 4 + j]; } }
    const name = model.bones[best]?.name || '';
    if (ARM_RE.test(name)) continue;
    const head = HEAD_RE.test(name);
    if ((part === 'trunk' && head) || (part === 'head' && !head)) continue;
    out.push(i);
  }
  return (byPart[part] = Uint32Array.from(out));
}

/** clothes add thickness over the skin the picker and the core sampling see (m, scaled) */
export function dressMargin(ch) {
  const n = ch.data?.clothing?.items?.length || 0;
  return (n ? 0.012 : 0.003) * scaleOf(ch);
}

const BIN = 0.035;
/**
 * Clearance between parts of two people along the horizontal line A -> B: both bodies are
 * binned by height and by lateral offset (3.5 cm cells), and the smallest distance between
 * A's front-most and B's back-most point of a shared cell is returned: {gap (m, negative =
 * they overlap), y (height of that cell), lat, dir}. opts: partA / partB ('core' = no arms,
 * 'trunk' = no arms, head or neck, 'head' = head and neck), minY / maxY (world heights
 * considered), wide (a cell also meets its lateral neighbours: stricter).
 * Cost: one pass over each body's vertices (CPU skinning cached by the character).
 */
export function coreGap(a, b, { partA = 'core', partB = 'core', minY = -Infinity, maxY = Infinity, wide = false } = {}) {
  a.root.updateMatrixWorld(true); b.root.updateMatrixWorld(true);
  const pa = _a.setFromMatrixPosition(a.bones[0].matrixWorld), pb = _b.setFromMatrixPosition(b.bones[0].matrixWorld);
  const dir = new THREE.Vector3(pb.x - pa.x, 0, pb.z - pa.z);
  if (dir.lengthSq() < 1e-8) dir.set(0, 0, 1); else dir.normalize();
  const lx = dir.z, lz = -dir.x; // lateral axis
  const ox = pa.x, oz = pa.z;
  const scan = (ch, sign, part) => {
    const map = new Map();
    const P = ch.getSkinnedPositions(), M = ch.rig.matrixWorld.elements, V = coreVertices(ch.model, part);
    // every other vertex: the mesh is ~1 cm dense, the cells 3.5 cm
    for (let k = 0; k < V.length; k += 2) {
      const i = V[k] * 3, x = P[i], y = P[i + 1], z = P[i + 2];
      const wy = M[1] * x + M[5] * y + M[9] * z + M[13];
      if (wy < minY || wy > maxY) continue;
      const wx = M[0] * x + M[4] * y + M[8] * z + M[12], wz = M[2] * x + M[6] * y + M[10] * z + M[14];
      const along = ((wx - ox) * dir.x + (wz - oz) * dir.z) * sign, lat = (wx - ox) * lx + (wz - oz) * lz;
      const key = Math.floor(wy / BIN) * 4096 + Math.floor(lat / BIN) + 2048;
      const c = map.get(key);
      if (c === undefined || along > c) map.set(key, along);
    }
    return map;
  };
  const front = scan(a, 1, partA), back = scan(b, -1, partB);
  let gap = Infinity, y = 0, lat = 0;
  for (const [k, fa] of front) {
    for (const kk of wide ? [k, k - 1, k + 1] : [k]) {
      const nb = back.get(kk);
      if (nb === undefined) continue;
      const g = -nb - fa;
      if (g < gap) { gap = g; y = Math.floor(k / 4096) * BIN + BIN / 2; lat = ((k % 4096) - 2048 + 0.5) * BIN; }
    }
  }
  return { gap, y, lat, dir };
}

/**
 * Cross-section of a body's core at height y (world): {x0, x1 (lateral extent, character's
 * left +), z0, z1 (back / front, + = forward)} in the character's root frame relative to its
 * pelvis, or null. Used to keep a hugging arm out of the other body.
 */
export function sectionAt(ch, y, band = 0.05, part = 'trunk', fwd = null) {
  ch.root.updateMatrixWorld(true);
  const P = ch.getSkinnedPositions(), M = ch.rig.matrixWorld.elements, V = coreVertices(ch.model, part);
  const pel = _c.setFromMatrixPosition(ch.bones[0].matrixWorld);
  const ry = ch.root.rotation.y;
  const fx = fwd ? fwd.x : Math.sin(ry), fz = fwd ? fwd.z : Math.cos(ry), lx = fz, lz = -fx;
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let k = 0; k < V.length; k++) {
    const i = V[k] * 3, x = P[i], yy = P[i + 1], z = P[i + 2];
    const wy = M[1] * x + M[5] * yy + M[9] * z + M[13];
    if (Math.abs(wy - y) > band) continue;
    const wx = M[0] * x + M[4] * yy + M[8] * z + M[12] - pel.x, wz = M[2] * x + M[6] * yy + M[10] * z + M[14] - pel.z;
    const lat = wx * lx + wz * lz, fw = wx * fx + wz * fz;
    if (lat < x0) x0 = lat; if (lat > x1) x1 = lat;
    if (fw < z0) z0 = fw; if (fw > z1) z1 = fw;
  }
  return x0 < x1 ? { x0, x1, z0, z1, pel: pel.clone(), lx, lz, fx, fz } : null;
}

/**
 * How deep a world point is inside the elliptic cross-section `s` of a body (sectionAt):
 * < 1 inside (0 = on the axis), >= 1 outside. Also returns the outward lateral sign.
 */
export function insideSection(s, p) {
  const dx = p.x - s.pel.x, dz = p.z - s.pel.z;
  const lat = dx * s.lx + dz * s.lz, fw = dx * s.fx + dz * s.fz;
  const cx = (s.x0 + s.x1) / 2, rx = (s.x1 - s.x0) / 2;
  const cz = (s.z0 + s.z1) / 2, rz = (s.z1 - s.z0) / 2;
  const u = (lat - cx) / rx, v = (fw - cz) / rz;
  return { k: Math.hypot(u, v), side: lat >= cx ? 1 : -1 };
}

/**
 * First point of ch's body along a world ray (skin, CPU skinned): {point, normal (toward the ray
 * origin), bone (name)} or null. Only that character's body is tested.
 */
export function bodyHit(app, ch, origin, dirn, far = 2) {
  const picker = app.posing?.contacts?.ctx?.picker;
  if (!picker) return null;
  const ray = new THREE.Ray(origin.clone(), dirn.clone().normalize());
  const hit = picker.rayHit(ch, ray, far);
  if (!hit) return null;
  const n = picker.normalAt(ch, hit.tri, new THREE.Vector3());
  if (n.dot(ray.direction) > 0) n.negate();
  return { point: hit.point, normal: n, bone: ch.bones[hit.bone]?.name || null, distance: hit.distance };
}

/** horizontal unit vector from p to q (fallback: fb) */
export function flatDir(p, q, fb = null, out = new THREE.Vector3()) {
  out.set(q.x - p.x, 0, q.z - p.z);
  if (out.lengthSq() < 1e-8) return fb ? out.copy(fb).setY(0).normalize() : out.set(0, 0, 1);
  return out.normalize();
}

/** rotates a horizontal vector by `a` rad about +Y (+ = counter-clockwise from above: to the left of +Z) */
export function rotY(v, a, out = new THREE.Vector3()) {
  const c = Math.cos(a), s = Math.sin(a);
  return out.set(v.x * c + v.z * s, v.y, -v.x * s + v.z * c);
}

/** the character's left (horizontal unit) from its body forward f */
export const leftOf = (f, out = new THREE.Vector3()) => out.set(f.z, 0, -f.x);

/** world bounding-box center of a prop */
export function propCenter(p, out = new THREE.Vector3()) {
  const box = p.worldBox(new THREE.Box3());
  return box.isEmpty() ? out.setFromMatrixPosition(p.root.matrixWorld) : box.getCenter(out);
}

/** first point of a prop's meshes along a ray: {point, normal} | null */
export function propHit(p, origin, dirn, far = 2) {
  const rc = new THREE.Raycaster(origin, dirn.clone().normalize(), 0, far);
  p.root.updateWorldMatrix(true, true);
  const hits = rc.intersectObjects(p.meshes || [], false);
  const h = hits[0];
  if (!h) return null;
  const n = new THREE.Vector3(0, 1, 0);
  if (h.face) n.copy(h.face.normal).applyMatrix3(new THREE.Matrix3().getNormalMatrix(h.object.matrixWorld)).normalize();
  if (n.dot(rc.ray.direction) > 0) n.negate();
  return { point: h.point.clone(), normal: n };
}

export { _m as _scratchMatrix };
