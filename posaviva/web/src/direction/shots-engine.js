// Regia › Inquadrature — the shot solver (no UI, no undo: direction/shots.js applies its views).
//
// A shot is a camera {p, t, f, r: 0} computed from the bodies, never from fixed offsets:
//  - the lens is chosen per shot type (over the shoulder 50 mm, close-up 85 mm, two-shot 35 mm,
//    establishing 24–28 mm) and adjusted so the subject has the size the shot asks for;
//  - composition on thirds: the subject's eyes on the upper third line, on the third AWAY from
//    the partner (nose / look room toward the person they talk to);
//  - the 180° rule: every shot of a pair stays on one side of the line through their eyes
//    (`side`, relative to dir.axis(subject, partner));
//  - the frame is the canvas aspect (phone portrait / landscape / tablet) or the comic panel
//    rect of the perspective guides (Vignetta) when one is set;
//  - occlusion: bodies are spheres along the bones (a partner's head never covers the subject's
//    face; the foreground shoulder of an over-the-shoulder shot sits at the frame edge), props /
//    walls / animals are tested with rays from the camera to the faces and the camera never
//    ends inside furniture, a wall or above a ceiling. Each shot type searches a small set of
//    positions (angle, distance, height, lateral offset) scored cheaply, and keeps the best one
//    whose sight lines are clear: the camera is nudged around what is in the way.
import * as THREE from 'three';

/** filmGauge of the camera rig: mm across the LONG side of the canvas (CameraRig) */
const FILM = 35;
const D2R = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const r4 = (v) => Math.round(v * 1e4) / 1e4;

/**
 * Shot sizes for an adult (scaled by the body): fh = frame height at the subject's depth (m)
 * with the eyes on the upper third; fw = the least frame width there (narrow frames get looser).
 */
export const SIZES = {
  cu: { fh: 0.40, fw: 0.34, label: 'primo piano' },
  mcu: { fh: 0.62, fw: 0.56, label: 'mezzo primo piano' },
  ms: { fh: 0.98, fw: 0.78, label: 'piano medio' },
  full: { fh: 2.05, fw: 0.9, label: 'figura intera' },
};

/** "Nuova controinquadratura": the angles it walks through (same side of the line) */
export const VARIANTS = [
  { style: 'ots', size: 'mcu', lens: 50, label: 'sopra la spalla' },
  { style: 'single', size: 'cu', lens: 85, alpha: 22, label: 'primo piano' },
  { style: 'ots', size: 'cu', lens: 75, back: 1.1, label: 'spalla, più stretta' },
  { style: 'ots', size: 'mcu', lens: 40, height: 'low', label: 'spalla, dal basso' },
  { style: 'single', size: 'ms', lens: 50, alpha: 40, label: 'piano medio' },
  { style: 'ots', size: 'ms', lens: 35, height: 'high', label: 'spalla, dall’alto' },
];

// sphere model of a body (bone, radius for an adult; bone heads in world space)
const BODY = [
  ['neck01', 0.065], ['spine01', 0.17], ['spine03', 0.155], ['spine05', 0.16],
  ['shoulder01.L', 0.085], ['shoulder01.R', 0.085],
  ['upperarm01.L', 0.085], ['upperarm01.R', 0.085], ['upperarm02.L', 0.07], ['upperarm02.R', 0.07],
  ['lowerarm01.L', 0.055], ['lowerarm01.R', 0.055], ['lowerarm02.L', 0.05], ['lowerarm02.R', 0.05],
  ['wrist.L', 0.055], ['wrist.R', 0.055], ['upperleg01.L', 0.1], ['upperleg01.R', 0.1],
  ['upperleg02.L', 0.085], ['upperleg02.R', 0.085], ['lowerleg01.L', 0.07], ['lowerleg01.R', 0.07],
  ['lowerleg02.L', 0.06], ['lowerleg02.R', 0.06], ['foot.L', 0.06], ['foot.R', 0.06],
];

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _dc = new THREE.Vector3(), _dw = new THREE.Vector3();
const _e = new THREE.Euler(0, 0, 0, 'YXZ');
const _ray = new THREE.Ray(), _rc = new THREE.Raycaster(), _hit = new THREE.Vector3();
const _box = new THREE.Box3();
const DIRS4 = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)];

/**
 * Hair volume as a few spheres in the rig's rest space (cached per hair geometry): long or curly
 * hair of someone close (a partner leaning in) must count as cover for a face, as the bones do.
 * The cells of a 3 × 3 × 3 grid over the hair's box that hold strands give {c, r} (rest space).
 */
const _hairCache = new WeakMap();
function hairCells(geometry) {
  const pos = geometry.getAttribute?.('position');
  if (!pos || !pos.count) return [];
  // (strands are built or moved in place: the cells follow the attribute's version)
  // (the physics moves the strands a little every frame: a volume a few seconds old is good enough)
  const hit = _hairCache.get(geometry), now = performance.now();
  if (hit && hit.count === pos.count && (hit.version === pos.version || now - hit.t < 3000)) return hit.cells;
  const cells = [];
  const step = Math.max(1, Math.floor(pos.count / 4000)), n = 3;
  // the box of the strands themselves (geometry.boundingBox may be older than the strands)
  const min = new THREE.Vector3(Infinity, Infinity, Infinity), max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < pos.count; i += step) { _v.fromBufferAttribute(pos, i); min.min(_v); max.max(_v); }
  const size = new THREE.Vector3().subVectors(max, min);
  const acc = Array.from({ length: n * n * n }, () => ({ s: new THREE.Vector3(), k: 0, pts: [] }));
  const idx = (v, a) => clamp(Math.floor(((v - min[a]) / (size[a] || 1)) * n), 0, n - 1);
  let total = 0;
  for (let i = 0; i < pos.count; i += step) {
    _v.fromBufferAttribute(pos, i);
    const c = acc[idx(_v.x, 'x') + n * (idx(_v.y, 'y') + n * idx(_v.z, 'z'))];
    c.s.add(_v); c.k++; c.pts.push(_v.x, _v.y, _v.z); total++;
  }
  for (const c of acc) {
    if (c.k < Math.max(8, total * 0.01)) continue; // a few stray strands are no cover
    const ctr = c.s.divideScalar(c.k);
    let r2 = 0;
    for (let j = 0; j < c.pts.length; j += 3) r2 = Math.max(r2, (c.pts[j] - ctr.x) ** 2 + (c.pts[j + 1] - ctr.y) ** 2 + (c.pts[j + 2] - ctr.z) ** 2);
    cells.push({ c: ctr.clone(), r: Math.sqrt(r2) });
  }
  _hairCache.set(geometry, { version: pos.version, count: pos.count, cells, t: now });
  return cells;
}
const _hm = new THREE.Matrix4();

/** Body scale (1 = adult of the default height): rest head height × placement scale. */
export function bodyScale(ch) {
  const i = ch.model.boneIndex.get('head');
  const y = i != null && ch.restGlobal?.[i] ? ch.restGlobal[i].elements[13] : 1.5;
  return clamp((y / 1.5) * (ch.root.scale.y || 1), 0.35, 1.6);
}

/** Rotates horizontal unit vector v about +Y by a (rad): + = counter-clockwise from above. */
function rotY(v, a, out = new THREE.Vector3()) {
  const c = Math.cos(a), s = Math.sin(a);
  return out.set(v.x * c + v.z * s, 0, -v.x * s + v.z * c);
}

export class ShotEngine {
  constructor(app, dir) {
    this.app = app;
    this.dir = dir;
    /** stats of the last solve (debug / perf): {cands, los, ms} */
    this.stats = null;
  }

  // ------------------------------------------------------------------ frame
  /**
   * The frame a shot is composed for: {a (canvas aspect), R (normalized rect in the canvas,
   * y down), fa (frame aspect)}. opts.aspect: a panel aspect (w / h) centered in the canvas;
   * opts.rect: a normalized rect; otherwise the guides' comic panel (Vignetta) when set.
   */
  frame(opts = {}) {
    const a = this.app.camera.aspect || 1;
    let R = opts.rect || null;
    if (!R && opts.aspect > 0) {
      let w = 1, h = a / opts.aspect;
      if (h > 1) { h = 1; w = opts.aspect / a; }
      R = { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
    }
    if (!R && opts.useGuides !== false) R = this.app.sceneTools?.guides?.getFrameRectNormalized?.() || null;
    if (!R || !(R.w > 0.05) || !(R.h > 0.05)) R = { x: 0, y: 0, w: 1, h: 1 };
    return { a, R, fa: (a * R.w) / R.h };
  }

  /** half-height slope of the FRAME for focal f */
  tanYf(f, Fr) { return (FILM / (2 * f * Math.max(Fr.a, 1))) * Fr.R.h; }
  tanXf(f, Fr) { return (FILM / (2 * f * Math.max(Fr.a, 1))) * Fr.a * Fr.R.w; }
  /** focal that shows a frame height `fh` (m) at depth d (m) */
  focalFor(fh, d, Fr) { return (FILM * Fr.R.h * d) / (fh * Math.max(Fr.a, 1)); }

  // ------------------------------------------------------------------ camera model
  /**
   * Orientation (no roll) of a camera at C with focal f that shows world point W at frame
   * coordinates (u, v) (-1..1, v up). Returns O = {C, f, q, qi, tX, tY, Fr}.
   */
  orient(C, W, u, v, f, Fr, O = {}) {
    const tY = FILM / (2 * f * Math.max(Fr.a, 1)), tX = tY * Fr.a;
    const X = 2 * (Fr.R.x + ((u + 1) / 2) * Fr.R.w) - 1;
    const Y = 1 - 2 * (Fr.R.y + ((1 - v) / 2) * Fr.R.h);
    _dc.set(X * tX, Y * tY, -1).normalize();
    _dw.subVectors(W, C);
    if (_dw.lengthSq() < 1e-8) _dw.set(0, 0, -1);
    _dw.normalize();
    // pitch: the wanted direction's height after the pitch rotation must match the world one
    const A = Math.hypot(_dc.y, _dc.z), phi = Math.atan2(_dc.z, _dc.y);
    const ac = Math.acos(clamp(_dw.y / A, -1, 1));
    const t1 = wrap(ac - phi), t2 = wrap(-ac - phi);
    const th = clamp(Math.abs(t1) < Math.abs(t2) ? t1 : t2, -1.45, 1.45);
    const x1 = _dc.x, z1 = _dc.y * Math.sin(th) + _dc.z * Math.cos(th);
    const psi = Math.atan2(_dw.x, _dw.z) - Math.atan2(x1, z1);
    O.q = (O.q || new THREE.Quaternion()).setFromEuler(_e.set(th, psi, 0, 'YXZ'));
    O.qi = (O.qi || new THREE.Quaternion()).copy(O.q).invert();
    O.C = C; O.f = f; O.tX = tX; O.tY = tY; O.Fr = Fr; O.W = W;
    return O;
  }

  /** Frame coordinates of world point Q seen by O: {u, v, z (depth), ok (in front)} */
  project(O, Q, out = {}) {
    _v.subVectors(Q, O.C).applyQuaternion(O.qi);
    const z = -_v.z;
    out.z = z;
    out.ok = z > 0.02;
    if (!out.ok) { out.u = out.v = NaN; return out; }
    const X = _v.x / z / O.tX, Y = _v.y / z / O.tY, R = O.Fr.R;
    out.u = (((X + 1) / 2 - R.x) / R.w) * 2 - 1;
    out.v = 1 - (((1 - Y) / 2 - R.y) / R.h) * 2;
    return out;
  }

  /** camera-space x of Q (+ = right of the view axis), without the frame */
  sideOf(O, Q) { _v.subVectors(Q, O.C).applyQuaternion(O.qi); return _v.x; }

  /** the view record of O: orbit target on the optical axis at the depth of its aim point */
  view(O) {
    const F = new THREE.Vector3(0, 0, -1).applyQuaternion(O.q);
    const d = Math.max(0.3, _w.subVectors(O.W, O.C).dot(F));
    const T = O.C.clone().addScaledVector(F, d);
    return { p: O.C.toArray().map(r4), t: T.toArray().map(r4), f: r4(O.f), r: 0 };
  }

  // ------------------------------------------------------------------ bodies
  /** {ch, k, eyes, head, spheres: [{c, r}], face: [points]} for every visible character */
  bodies() {
    const out = new Map();
    for (const ch of this.dir.people()) {
      ch.root.updateMatrixWorld(true);
      const k = bodyScale(ch);
      const eyes = this.dir.eyesWorld(ch), head = this.dir.headWorld(ch);
      const spheres = [{ c: head, r: 0.118 * k }];
      for (const [name, r] of BODY) {
        const i = ch.model.boneIndex.get(name);
        if (i == null) continue;
        spheres.push({ c: new THREE.Vector3().setFromMatrixPosition(ch.bones[i].matrixWorld), r: r * k });
      }
      // the top of the shoulders (trapezius, the sleeve's seam) between the chest and each shoulder
      const i5 = ch.model.boneIndex.get('spine05');
      for (const sd of ['L', 'R']) {
        const j = ch.model.boneIndex.get('shoulder01.' + sd);
        if (i5 == null || j == null) continue;
        const a = new THREE.Vector3().setFromMatrixPosition(ch.bones[i5].matrixWorld), b = _w.setFromMatrixPosition(ch.bones[j].matrixWorld);
        spheres.push({ c: a.lerp(b, 0.6), r: 0.09 * k });
      }
      // the hair, carried by the head (rest space -> world through the head bone)
      const hi = ch.model.boneIndex.get('head');
      for (const m of ch.attachments || []) {
        if (m.name !== 'hair' || !m.visible || !m.userData?.headRest || hi == null) continue;
        _hm.copy(m.userData.headRest).invert().premultiply(ch.bones[hi].matrixWorld);
        const sc = _v.setFromMatrixScale(_hm).x || 1;
        for (const cell of hairCells(m.geometry)) {
          const c = cell.c.clone().applyMatrix4(_hm), r = cell.r * sc;
          if (c.distanceTo(head) + r < 0.13 * k) continue; // short hair: inside the head's own sphere
          spheres.push({ c, r, hair: true });
        }
      }
      const fwd = this.dir.forward(ch, { part: 'head', flat: false });
      const side = new THREE.Vector3().crossVectors(UP, fwd).normalize();
      const front = eyes.clone().addScaledVector(fwd, 0.035 * k);
      // eyes, the two cheeks and the mouth: the points a shot must see
      const face = [front, front.clone().addScaledVector(side, 0.045 * k), front.clone().addScaledVector(side, -0.045 * k), front.clone().addScaledVector(UP, -0.075 * k)];
      const iL = ch.model.boneIndex.get('upperarm01.L'), iR = ch.model.boneIndex.get('upperarm01.R');
      const shoulder = iL != null && iR != null
        ? new THREE.Vector3().setFromMatrixPosition(ch.bones[iL].matrixWorld).add(_v.setFromMatrixPosition(ch.bones[iR].matrixWorld)).multiplyScalar(0.5)
        : eyes.clone().addScaledVector(UP, -0.2 * k);
      out.set(ch, { ch, k, eyes, head, spheres, face, fwd, shoulder, floor: ch.root.position.y });
    }
    return out;
  }

  /** points of `pts` hidden by bodies (spheres) other than `self` on the way from C */
  bodyOcclusion(C, pts, bodies, self = null, skip = null) {
    let n = 0;
    for (const P of pts) {
      _w.subVectors(P, C);
      const L2 = _w.lengthSq();
      for (const b of bodies.values()) {
        if (b.ch === self || b.ch === skip) continue;
        let hit = false;
        for (const s of b.spheres) {
          const t = clamp(_v.subVectors(s.c, C).dot(_w) / L2, 0, 1);
          if (t > 0.985) continue; // behind (or at) the point itself
          const dx = C.x + _w.x * t - s.c.x, dy = C.y + _w.y * t - s.c.y, dz = C.z + _w.z * t - s.c.z;
          if (dx * dx + dy * dy + dz * dz < s.r * s.r) { hit = true; break; }
        }
        if (hit) { n++; break; }
      }
    }
    return n;
  }

  /**
   * How far a body reaches into the frame from one side: the innermost u of its spheres seen
   * by O (side -1: the body is on the left, the result is its right edge; +1: the left edge of a
   * body on the right). Only the spheres within the frame's height count. null when none.
   */
  reach(O, body, side) {
    let best = null;
    const k = 1 / (O.tX * O.Fr.R.w);
    for (const s of body.spheres) {
      const p = this.project(O, s.c);
      if (!p.ok) continue;
      const ru = (s.r / p.z) * k, rv = (s.r / p.z) / (O.tY * O.Fr.R.h);
      if (p.v - rv > 1 || p.v + rv < -1) continue;
      // half width of the projected disc where it is inside the frame's height
      const dv = p.v > 1 ? p.v - 1 : p.v < -1 ? -1 - p.v : 0;
      const hw = ru * Math.sqrt(Math.max(0, 1 - (dv / rv) ** 2));
      const e = side < 0 ? p.u + hw : p.u - hw;
      if (best === null || (side < 0 ? e > best : e < best)) best = e;
    }
    return best;
  }

  /** penalty for a face turned away from the camera at C (0 when it looks within ~80° of it) */
  facing(C, b, w = 4, thr = 0.15) {
    _v.subVectors(C, b.eyes).setY(0);
    if (_v.lengthSq() < 1e-6) return 0;
    _v.normalize();
    const f = b.fwd.x * _v.x + b.fwd.z * _v.z;
    const h = Math.hypot(b.fwd.x, b.fwd.z) || 1;
    return Math.max(0, thr - f / h) * w;
  }

  /** true when C is inside (or too close to) a body */
  insideBody(C, bodies, margin = 0.12) {
    for (const b of bodies.values()) for (const s of b.spheres) if (s.c.distanceToSquared(C) < (s.r + margin) ** 2) return true;
    return false;
  }

  // ------------------------------------------------------------------ the set (props, walls, animals)
  occluders() {
    const list = [];
    for (const p of this.app.props?.props || []) {
      if (p.hold || !p.root.visible) continue;
      const box = p.worldBox(new THREE.Box3());
      if (box.isEmpty()) continue;
      const meshes = (p.meshes || []).filter((m) => m.visible !== false && m.userData?.role !== 'glass' && m.userData?.role !== 'placeholder');
      if (!meshes.length) continue;
      const id = p.type?.id;
      list.push({ box, meshes, prop: p, flat: box.max.y - box.min.y < 0.08, enclosure: id === 'stanza' || id === 'pavimento', room: id === 'stanza' ? p : null });
    }
    for (const a of this.app.animals?.animals || []) {
      if (!a.root?.visible) continue;
      const meshes = [];
      a.root.traverseVisible((o) => { if ((o.isMesh || o.isSkinnedMesh) && !o.userData?.isHelper) meshes.push(o); });
      if (!meshes.length) continue;
      const box = new THREE.Box3().setFromObject(a.root);
      list.push({ box, meshes, prop: null, flat: false, enclosure: false, room: null });
    }
    return list;
  }

  /** rooms with a ceiling over (x, z): the camera stays under it */
  ceilingAt(x, z, occ) {
    let top = Infinity;
    for (const o of occ) {
      const p = o.room;
      if (!p?.params?.ceiling) continue;
      if (x > o.box.min.x && x < o.box.max.x && z > o.box.min.z && z < o.box.max.z) top = Math.min(top, p.root.position.y + p.params.height * (p.scale || 1));
    }
    return top;
  }

  /** a mesh (not glass) between C and Q */
  blocked(C, Q, occ) {
    _w.subVectors(Q, C);
    const L = _w.length();
    if (L < 1e-3) return false;
    _ray.set(C, _w.divideScalar(L));
    for (const o of occ) {
      if (o.flat) continue;
      if (!o.box.containsPoint(C)) {
        const p = _ray.intersectBox(o.box, _hit);
        if (!p || p.distanceTo(C) > L) continue;
      }
      _rc.set(C, _ray.direction);
      _rc.near = 0.03; _rc.far = L - 0.04;
      if (_rc.intersectObjects(o.meshes, false).length) { _rc.near = 0; _rc.far = Infinity; return true; }
    }
    _rc.near = 0; _rc.far = Infinity;
    return false;
  }

  /** C inside furniture, in a wall (or 20 cm from it) or above a ceiling */
  badSpot(C, occ) {
    for (const o of occ) {
      if (o.flat) continue;
      if (o.enclosure) {
        if (!o.box.containsPoint(C)) continue;
        // well inside a Stanza's floor plan (> 0.25 m from every wall line): nothing to ray
        if (o.room) {
          const p = o.room;
          const r = o._rect || (o._rect = { W: p.params.width * (p.scale || 1), D: p.params.depth * (p.scale || 1), yaw: p.root.rotation.y, cx: p.root.position.x, cz: p.root.position.z });
          const l = toRoom(r, C.x, C.z);
          if (Math.abs(l.x) < r.W / 2 - 0.25 && Math.abs(l.z) < r.D / 2 - 0.25) continue;
        }
        _rc.far = 0.2; _rc.near = 0;
        for (const d of DIRS4) { _rc.set(C, d); if (_rc.intersectObjects(o.meshes, false).length) { _rc.far = Infinity; return true; } }
        _rc.far = Infinity;
        continue;
      }
      _box.copy(o.box).expandByScalar(0.08);
      if (_box.containsPoint(C)) return true;
    }
    if (C.y > this.ceilingAt(C.x, C.z, occ) - 0.12) return true;
    return !this.inRoom(C);
  }

  /**
   * The room (a 'stanza' prop) the people of a shot are in, set by each solve: the camera stays
   * inside it or beyond one of its missing walls (the open front of a set), never behind a wall.
   */
  roomOf(P) {
    for (const p of [...(this.app.props?.props || [])].reverse()) {
      if (p.type?.id !== 'stanza' || !p.root.visible || p.hold) continue;
      const r = { W: p.params.width * (p.scale || 1), D: p.params.depth * (p.scale || 1), yaw: p.root.rotation.y, cx: p.root.position.x, cz: p.root.position.z, walls: p.params.walls || '3' };
      const l = toRoom(r, P.x, P.z);
      if (Math.abs(l.x) <= r.W / 2 && Math.abs(l.z) <= r.D / 2) return r;
    }
    return null;
  }

  /** how far (m, horizontal) from P along horizontal unit dir the camera stays inside the shot's room (Infinity without one) */
  roomReach(P, dir, m = 0.3) {
    const r = this._room;
    if (!r) return Infinity;
    const l = toRoom(r, P.x, P.z), c = Math.cos(r.yaw), s = Math.sin(r.yaw);
    const lx = dir.x * c - dir.z * s, lz = dir.x * s + dir.z * c;
    const walls = r.walls === '4' ? ['fondo', 'sinistra', 'destra', 'davanti'] : r.walls === '2' ? ['fondo', 'sinistra'] : ['fondo', 'sinistra', 'destra'];
    let t = Infinity;
    if (walls.includes('fondo') && lz < -1e-6) t = Math.min(t, (l.z - (-r.D / 2 + m)) / -lz);
    if (walls.includes('davanti') && lz > 1e-6) t = Math.min(t, (r.D / 2 - m - l.z) / lz);
    if (walls.includes('sinistra') && lx < -1e-6) t = Math.min(t, (l.x - (-r.W / 2 + m)) / -lx);
    if (walls.includes('destra') && lx > 1e-6) t = Math.min(t, (r.W / 2 - m - l.x) / lx);
    return Math.max(0, t);
  }

  inRoom(C) {
    const r = this._room;
    if (!r) return true;
    const l = toRoom(r, C.x, C.z), m = 0.18;
    const walls = r.walls === '4' ? ['fondo', 'sinistra', 'destra', 'davanti'] : r.walls === '2' ? ['fondo', 'sinistra'] : ['fondo', 'sinistra', 'destra'];
    if (walls.includes('fondo') && l.z < -r.D / 2 + m) return false;
    if (walls.includes('davanti') && l.z > r.D / 2 - m) return false;
    if (walls.includes('sinistra') && l.x < -r.W / 2 + m) return false;
    if (walls.includes('destra') && l.x > r.W / 2 - m) return false;
    return true;
  }

  groundAt(x, z) { return this.dir.groundAt(x, z); }

  // ------------------------------------------------------------------ search
  /**
   * cands: [{O, score, los: [points], meta}] (score Infinity = invalid). The cheapest ones
   * are checked against the set (sight lines, camera spot); the first clear one wins.
   */
  pick(cands, occ, t0) {
    const ok = cands.filter((c) => Number.isFinite(c.score)).sort((p, q) => p.score - q.score);
    let los = 0, bad = 0, best = null;
    for (const c of ok) {
      if (los >= 18) break;
      if (this.badSpot(c.O.C, occ)) { bad++; continue; }
      los++;
      let hidden = 0;
      for (const P of c.los) if (this.blocked(c.O.C, P, occ)) hidden++;
      if (!hidden) { best = c; break; }
      if (!best || hidden < best._hidden) { best = c; best._hidden = hidden; }
    }
    // nowhere clear (a cramped corner): the best framing all the same, reported as not clear
    if (!best && ok.length) { best = ok[0]; best._hidden = 99; }
    this.stats = { cands: cands.length, valid: ok.length, bad, los, ms: +(performance.now() - t0).toFixed(1) };
    if (!best) return null;
    return { O: best.O, view: this.view(best.O), meta: best.meta, clear: !best._hidden && !(best.hb > 1), score: best.score };
  }

  /** camera height for a mode around reference eye heights (lo, hi) and a body scale */
  heightFor(mode, lo, hi, k, floor) {
    if (mode === 'low') return Math.max(floor + 0.3, lo - 0.5 * k);
    if (mode === 'high') return hi + 0.55 * k;
    return null;
  }

  // ------------------------------------------------------------------ single (clean close-up / medium shot)
  /**
   * The subject alone, looking toward the partner just off camera (on `side` of the line).
   * opts {size = 'cu', lens, alpha (deg off the eyeline), height ('eye'|'low'|'high'), side, frame}
   */
  single(S, P, opts = {}) {
    const t0 = performance.now();
    const Fr = this.frame(opts.frame), bodies = this.bodies(), occ = this.occluders();
    const bS = bodies.get(S);
    if (!bS) return null;
    const k = bS.k, ES = bS.eyes;
    this._room = this.roomOf(ES);
    const size = SIZES[opts.size] || SIZES.cu;
    const fNom = opts.lens || (opts.size === 'ms' ? 50 : opts.size === 'mcu' ? 65 : 85);
    const fh = Math.max(size.fh * k, (size.fw * k) / Fr.fa);
    let base, nrm;
    if (P && bodies.get(P)) {
      const ax = this.dir.axis(S, P);
      base = ax.dir.clone();
      nrm = ax.normal.clone().multiplyScalar(opts.side || 1);
    } else {
      base = this.dir.forward(S, { part: 'head' });
      // alone: toward the side the camera is on now
      const cs = _v.subVectors(this.app.camera.position, ES);
      nrm = new THREE.Vector3(base.z, 0, -base.x);
      if (nrm.dot(cs) < 0) nrm.negate();
    }
    const a0 = (opts.alpha ?? (opts.size === 'ms' ? 38 : opts.size === 'mcu' ? 30 : 24)) * D2R;
    const sgnA = Math.sign(yawSign(base, nrm)) || 1; // rotation toward nrm
    const cands = [];
    const D0 = fh / (2 * this.tanYf(fNom, Fr));
    const mode = opts.height || 'eye';
    const hBase = this.heightFor(mode, ES.y, ES.y, k, bS.floor) ?? ES.y;
    const gaze = P && bodies.get(P) ? bodies.get(P).eyes : ES.clone().addScaledVector(base, 2);
    // (the last angles and heights are fallbacks: a partner close by, between the camera and the face)
    for (const da of [0, 8, -8, 16, -14, 26, -22, 36, 50, -34, 66]) {
      const a = a0 + da * D2R;
      const dirC = rotY(base, sgnA * a);
      for (const ds of [1, 0.85, 1.2, 0.7]) {
        for (const dh of [0, 0.12 * k, -0.1 * k, 0.32 * k, -0.25 * k]) {
          const D = D0 * ds;
          const C = ES.clone().addScaledVector(dirC, D);
          C.y = Math.max(this.groundAt(C.x, C.z) + 0.25, hBase + dh);
          const f = clamp(fNom * ds, 18, 200);
          const O = this.compose(C, ES, gaze, f, Fr, Fr.fa < 0.8 ? 0.16 : 1 / 3);
          let score = Math.abs(da) / 22 + Math.abs(Math.log(ds)) * 2.2 + Math.abs(dh) * 2, hidden = 0;
          if (this.insideBody(C, bodies)) score = Infinity;
          else {
            hidden = this.bodyOcclusion(C, bS.face, bodies, S);
            score += hidden * 8 + this.facing(C, bS);
            // a clean single: the partner kept out of the frame (a little edge at most)
            const bP = P ? bodies.get(P) : null;
            if (bP) {
              const sp = Math.sign(this.sideOf(O, bP.eyes)) || 1, inner = this.reach(O, bP, sp);
              if (inner !== null && Math.abs(inner) < 1) score += 0.8 + (1 - Math.abs(inner)) * 2;
            }
            // the head on screen (top of the head not far out, chin in)
            const top = this.project(O, _w.copy(ES).addScaledVector(UP, 0.13 * k));
            if (!top.ok || top.v > 1.08) score += 3;
          }
          cands.push({ O, score, hb: hidden, los: [bS.face[0], bS.face[3]], meta: { f, size: opts.size || 'cu', alpha: a / D2R } });
        }
      }
    }
    return this.pick(cands, occ, t0);
  }

  /**
   * Orients a camera at C on subject eyes E with the look room away from where the subject
   * looks (gaze point G): the eyes go to the third opposite the gaze, on the upper third line.
   */
  compose(C, E, G, f, Fr, third = 1 / 3, v = 1 / 3) {
    const O = this.orient(C, E, 0, v, f, Fr);
    const s = Math.sign(this.sideOf(O, G)) || 1;
    return this.orient(C, E, -s * third, v, f, Fr, O);
  }

  // ------------------------------------------------------------------ over the shoulder
  /**
   * S seen over F's shoulder from F's side of the line `side` (relative to axis(S, F)).
   * opts {size = 'mcu', lens = 50, height, side, back (preferred distance behind F, × body), frame}
   */
  ots(S, F, opts = {}) {
    const t0 = performance.now();
    const Fr = this.frame(opts.frame), bodies = this.bodies(), occ = this.occluders();
    const bS = bodies.get(S), bF = bodies.get(F);
    if (!bS || !bF) return null;
    const kS = bS.k, kF = bF.k, ES = bS.eyes, EF = bF.eyes;
    this._room = this.roomOf(_w.copy(ES).add(EF).multiplyScalar(0.5));
    const ax = this.dir.axis(S, F);
    const u = ax.dir, nrm = ax.normal.clone().multiplyScalar(opts.side || 1);
    const size = SIZES[opts.size] || SIZES.mcu;
    const fNom = opts.lens || 50;
    const fh = Math.max(size.fh * kS, (size.fw * kS) / Fr.fa);
    const L = ax.length;
    const Dnom = fh / (2 * this.tanYf(fNom, Fr));
    const pref = (opts.back ?? 0.6) * kF;
    const backs = [...new Set([Dnom - L, 0.4 * kF, 0.6 * kF, 0.85 * kF, 1.15 * kF, 1.6 * kF].map((b) => +clamp(b, 0.32 * kF, 3).toFixed(3)))];
    const mode = opts.height || 'eye';
    const lo = Math.min(ES.y, EF.y), hi = Math.max(ES.y, EF.y);
    // eye level: the subject's eyes, or just over the shoulder of a taller person in front
    const h0 = this.heightFor(mode, lo, hi, Math.max(kS, kF), Math.min(bS.floor, bF.floor)) ?? Math.max((ES.y + EF.y) / 2, bF.shoulder.y + 0.12 * kF);
    const headF = bF.head;
    const cands = [];
    for (const b of backs) {
      for (let l = 0.1; l <= 0.66; l += 0.05) {
        for (const dh of [0, 0.12 * kF, -0.08 * kF]) {
          const C = EF.clone().addScaledVector(u, b).addScaledVector(nrm, l * kF);
          C.y = Math.max(this.groundAt(C.x, C.z) + 0.25, h0 + dh);
          const D = C.distanceTo(ES);
          const fRaw = this.focalFor(fh, D, Fr);
          const f = clamp(fRaw, 28, 135);
          const O = this.compose(C, ES, EF, f, Fr, Fr.fa < 0.8 ? 0.2 : 1 / 3);
          let score = Math.abs(Math.log(f / fNom)) * 1.4 + Math.abs(Math.log(f / fRaw)) * 3 + Math.abs(b - pref) * 0.6 + Math.abs(dh) * 2.5, hb = 0;
          const pf = this.project(O, headF);
          if (!pf.ok || pf.z < 0.28 || this.insideBody(C, bodies, 0.1)) score = Infinity;
          else {
            const sS = Math.sign(this.project(O, ES).u) || 1;
            // the foreground person on the other side, from the frame edge to about a third in
            // (its head in the frame, not cut above it)
            const inner = this.reach(O, bF, -sS);
            score += inner === null ? 3 : Math.abs(inner - -sS * 0.4) * 2.5;
            // the back of the head at the edge (half in the frame), not cut above it
            score += Math.min(2, Math.abs(pf.u - -sS * 0.95)) * 1.2;
            if (pf.v > 0.92) score += (pf.v - 0.92) * 3;
            hb = this.bodyOcclusion(C, bS.face, bodies, S);
            score += hb * 8 + this.facing(C, bS);
            const top = this.project(O, _w.copy(ES).addScaledVector(UP, 0.13 * kS));
            if (!top.ok || top.v > 1.08) score += 3;
          }
          cands.push({ O, score, hb, los: [bS.face[0], bS.face[3]], meta: { f, back: b, lat: l * kF, size: opts.size || 'mcu' } });
        }
      }
    }
    return this.pick(cands, occ, t0);
  }

  // ------------------------------------------------------------------ two-shot
  /** Both in frame, each on a third, looking at each other across the middle. opts {lens = 35, height, side, frame} */
  two(A, B, opts = {}) {
    const t0 = performance.now();
    const Fr = this.frame(opts.frame), bodies = this.bodies(), occ = this.occluders();
    const bA = bodies.get(A), bB = bodies.get(B);
    if (!bA || !bB) return null;
    const ax = this.dir.axis(A, B);
    const nrm = ax.normal.clone().multiplyScalar(opts.side || 1);
    const kM = Math.max(bA.k, bB.k);
    const fNom = opts.lens || 35;
    const M = bA.eyes.clone().add(bB.eyes).multiplyScalar(0.5);
    this._room = this.roomOf(M);
    const lo = Math.min(bA.eyes.y, bB.eyes.y), hi = Math.max(bA.eyes.y, bB.eyes.y);
    const mode = opts.height || 'eye';
    const h0 = mode === 'low' ? Math.max(Math.min(bA.floor, bB.floor) + 0.35, lo - 0.65 * kM) : mode === 'high' ? hi + 0.9 * kM : (lo + hi) / 2;
    // frame height: heads to the hips of the taller one (more when one sits and one stands)
    const fhMin = Math.max(1.05 * kM + (hi - lo) * 0.8, 0.8 / Math.max(Fr.fa, 0.3));
    const cands = [];
    for (const phi of [18, 8, 28, 0, 38, -10, -20, 50]) {
      const dirC = nrm.clone().multiplyScalar(Math.cos(phi * D2R)).addScaledVector(ax.dir, Math.sin(phi * D2R)).normalize();
      const perp = ax.length * Math.cos(phi * D2R);
      for (const sep of [0.62, 0.72, 0.52]) {
        // closer with a wider lens (same framing) when a wall or furniture is in the way
        for (const [ds, dh] of [[1, 0], [1, 0.25 * kM], [0.78, 0], [0.62, 0], [0.62, 0.3 * kM]]) {
          const f = Math.max(18, fNom * ds);
          const Dsep = perp / (sep * this.tanXf(f, Fr));
          const Dfh = fhMin / (2 * this.tanYf(f, Fr));
          const D = Math.max(Dsep, Dfh, 0.9);
          const C = M.clone().addScaledVector(dirC, D);
          C.y = Math.max(this.groundAt(C.x, C.z) + 0.3, h0 + dh);
          const dv = dh ? -0.1 : 0;
          const O = this.orient(C, M, 0, 1 / 3 + dv, f, Fr);
          let score = Math.abs(phi - 18) / 30 + Math.abs(sep - 0.62) * 3 + Math.abs(Math.log(f / fNom)) * 1.6 + dh * 2, hb = 0;
          if (this.insideBody(C, bodies)) score = Infinity;
          else {
            hb = this.bodyOcclusion(C, bA.face, bodies, A) + this.bodyOcclusion(C, bB.face, bodies, B);
            score += hb * 6;
            // both faces seen (in profile at least): nobody shot from behind
            score += this.facing(C, bA, 5, -0.3) + this.facing(C, bB, 5, -0.3);
            for (const b of [bA, bB]) {
              const pe = this.project(O, b.eyes), pt = this.project(O, _w.copy(b.eyes).addScaledVector(UP, 0.13 * b.k));
              if (!pe.ok || Math.abs(pe.u) > 0.86) score += 4;
              if (!pt.ok || pt.v > 0.97) score += 3;
            }
          }
          cands.push({ O, score, hb, los: [bA.face[0], bB.face[0], bA.spheres[2].c, bB.spheres[2].c], meta: { f, phi } });
        }
      }
    }
    return this.pick(cands, occ, t0);
  }

  // ------------------------------------------------------------------ establishing shot
  /**
   * Everybody and the furniture around them, wide (24 mm on narrow frames, 28 mm otherwise),
   * from the pair's side of the line (else the camera's side). opts {pair: [a, b], side, height, frame}
   */
  totale(opts = {}) {
    const t0 = performance.now();
    const Fr = this.frame(opts.frame), bodies = this.bodies(), occ = this.occluders();
    if (!bodies.size) return null;
    const box = new THREE.Box3();
    let hiEye = -Infinity, kM = 0.5, floor = Infinity;
    for (const b of bodies.values()) {
      box.expandByPoint(b.head).expandByPoint(_w.copy(b.head).setY(b.floor));
      for (const s of b.spheres) box.expandByPoint(s.c);
      hiEye = Math.max(hiEye, b.eyes.y); kM = Math.max(kM, b.k); floor = Math.min(floor, b.floor);
    }
    box.expandByScalar(0.25);
    const core = box.clone();
    // furniture near the people (what the place is), never the room itself
    for (const o of occ) {
      if (o.enclosure || o.flat || !o.prop) continue;
      const c = o.box.getCenter(_v);
      if (core.distanceToPoint(c) > 1.2) continue;
      _box.copy(o.box); _box.max.y = Math.min(_box.max.y, floor + 2.2);
      box.union(_box);
    }
    const C0 = box.getCenter(new THREE.Vector3());
    this._room = this.roomOf(core.getCenter(_w));
    const [a, b] = opts.pair || [];
    let nrm;
    if (a && b && bodies.get(a) && bodies.get(b)) nrm = this.dir.axis(a, b).normal.clone().multiplyScalar(opts.side || 1);
    else {
      nrm = _v.subVectors(this.app.camera.position, C0).setY(0);
      if (nrm.lengthSq() < 1e-6) nrm.set(0, 0, 1);
      nrm = nrm.clone().normalize();
    }
    const fNom = Fr.fa < 1 ? 24 : 28;
    const mode = opts.height || 'eye';
    const h0 = mode === 'low' ? floor + 0.45 : mode === 'high' ? hiEye + 1.1 * kM : hiEye + 0.2 * kM;
    const corners = [];
    for (let i = 0; i < 8; i++) corners.push(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
    const fits = (O) => corners.every((P) => { const p = this.project(O, P); return p.ok && Math.abs(p.u) <= 0.92 && Math.abs(p.v) <= 0.92; });
    const cands = [];
    for (const phi of [30, -30, 15, -15, 45, -45, 0, 60, -60, 75, -75, 88, -88]) {
      const dirC = rotY(nrm, phi * D2R);
      // the shortest distance at which everything fits (bisection on the distance)
      let lo = 0.8, hi = 30, Dfit = hi;
      const at = (D, f) => {
        const C = C0.clone().addScaledVector(dirC, D);
        C.y = Math.max(this.groundAt(C.x, C.z) + 0.3, Math.min(h0, this.ceilingAt(C.x, C.z, occ) - 0.2));
        return this.orient(C, C0, 0, 0, f, Fr);
      };
      for (let it = 0; it < 18; it++) { const m = (lo + hi) / 2; if (fits(at(m, fNom))) { hi = m; Dfit = m; } else lo = m; }
      // closer with a wider lens when something is in the way (a wall behind the camera)
      const los = [];
      for (const bb of bodies.values()) los.push(bb.face[0]);
      // in a room: as far as its walls allow in that direction (then a wider lens keeps the fit)
      const Dmax = this.roomReach(C0, dirC, 0.35);
      const scales = [1, 0.85, 0.72, 0.6, 0.5, 0.42];
      if (Dmax < Dfit) for (const k of [0.98, 0.8]) scales.push((Dmax * k) / Dfit);
      for (const ds of scales) {
        if (!(ds > 0.05)) continue;
        const f = Math.max(14, fNom * ds);
        const O = at(Dfit * ds, f);
        let score = Math.abs(phi - 30) / 40 + Math.abs(Math.log(f / fNom)) * 1.5 + (f < 20 ? (20 - f) * 0.08 : 0);
        if (this.insideBody(O.C, bodies, 0.2)) score = Infinity;
        else {
          if (!fits(O)) score += 2;
          // nobody's face hidden behind somebody else
          for (const bb of bodies.values()) score += this.bodyOcclusion(O.C, [bb.face[0]], bodies, bb.ch) * 1.5;
        }
        cands.push({ O, score, los, meta: { f, phi } });
      }
    }
    return this.pick(cands, occ, t0);
  }

  // ------------------------------------------------------------------ choosing the side of the line
  /**
   * How good side s (relative to axis(a, b)) is for the camera: the bodies open toward it (chests
   * turned to that side: faces seen) and room to stand there (no wall or tall furniture within
   * a couple of meters). Higher is better.
   */
  sideScore(a, b, s) {
    const ax = this.dir.axis(a, b);
    const n = ax.normal.clone().multiplyScalar(s);
    let open = 0;
    for (const c of [a, b]) {
      const f = this.dir.forward(c, { part: 'chest' });
      open += f.x * n.x + f.z * n.z;
    }
    // free distance along the normal from the middle, at chest height
    const occ = this.occluders();
    const O = ax.mid.clone();
    O.y = Math.max(ax.groundA.y, ax.groundB.y) + 1.1;
    let free = 3;
    _rc.set(O, n); _rc.near = 0.2; _rc.far = 3;
    for (const o of occ) {
      if (o.flat || o.box.max.y < O.y - 0.2) continue;
      const hit = _rc.intersectObjects(o.meshes, false)[0];
      if (hit && hit.distance < free) free = hit.distance;
    }
    _rc.near = 0; _rc.far = Infinity;
    return open + (free / 3) * 1.2;
  }

  /** The better side for a first shot of (a, b): the current camera side unless the other is clearly more open. */
  openSide(a, b) {
    const cur = this.dir.axis(a, b).cameraSide || 1;
    const sc = this.sideScore(a, b, cur), so = this.sideScore(a, b, -cur);
    return so > sc + 0.35 ? -cur : cur;
  }

  // ------------------------------------------------------------------ mirror (back to the right side)
  /** The current camera reflected across the vertical plane of the line A–B: same framing, other side. */
  mirrored(a, b) {
    const ax = this.dir.axis(a, b), n = ax.normal, m = ax.mid;
    const cam = this.app.camera, t = this.app.controls.target;
    const refl = (p) => { const d = (p.x - m.x) * n.x + (p.z - m.z) * n.z; return new THREE.Vector3(p.x - 2 * d * n.x, p.y, p.z - 2 * d * n.z); };
    const rig = this.app.sceneTools?.camera;
    return { p: refl(cam.position).toArray().map(r4), t: refl(t).toArray().map(r4), f: r4(rig?.focal ?? 50), r: 0 };
  }
}

/** world (x, z) -> room-local (x right, z toward the open front) */
function toRoom(r, x, z) {
  const dx = x - r.cx, dz = z - r.cz, c = Math.cos(r.yaw), s = Math.sin(r.yaw);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

/** sign of the rotation (about +Y) that takes horizontal base toward n */
function yawSign(base, n) { return base.z * n.x - base.x * n.z; }
