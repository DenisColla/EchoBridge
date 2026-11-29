// Sea prop types (category "Mare" of the Oggetti library): the deck of a sailing ship
// (hull, planking, masts, yards, sails, rigging lines, railings), a ship's wheel the
// characters can grab, a rowboat with oars, a life ring, kelp, corals, an anchor, a
// barrel, a coiled rope. Regular props: movable, editable, saved, every render style.
// Geometry in metres, Y up; parts merged by material role.
import * as THREE from 'three';
import { box, boxOn, cylinder, lathe, rod, sphere, torus, tube } from '../props/geo.js';
import { range, int, seg, flag, seed as seedParam } from '../props/params.js';
import { makeRng } from '../landscapes/rand.js';

const DEG = Math.PI / 180;
const _c = new THREE.Color();

/** Ship's wheel (sea_timone) dimensions, prop space: wheel in the XY plane facing +Z. */
export const HELM = { hubY: 1.12, z: 0.16, R: 0.5, handleR: 0.66, spokes: 8 };
/** Rowboat (sea_barca): origin on the floorboards; waterline, thwart height, oar handles. */
export const ROWBOAT = { waterline: 0.12, seatY: 0.3, gunwale: 0.55 };

// ------------------------------------------------------------------ textures
const _tex = new Map();
function plankTexture() {
  if (_tex.has('deck')) return _tex.get('deck');
  const W = 256, H = 256, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d'), r = makeRng(77);
  const rows = 8;
  for (let i = 0; i < rows; i++) {
    let x = -r() * 200;
    while (x < W) {
      const len = 120 + r() * 160, l = 0.82 + r() * 0.3;
      g.fillStyle = `rgb(${Math.round(176 * l)},${Math.round(138 * l)},${Math.round(96 * l)})`;
      g.fillRect(x, (i * H) / rows, len, H / rows);
      g.fillStyle = 'rgba(60,40,25,0.75)'; g.fillRect(x, (i * H) / rows, 2, H / rows);
      for (let k = 0; k < 6; k++) { g.fillStyle = `rgba(90,60,35,${0.05 + r() * 0.08})`; g.fillRect(x, (i * H) / rows + r() * (H / rows), len, 1); }
      x += len;
    }
    g.fillStyle = 'rgba(40,28,18,0.9)'; g.fillRect(0, (i * H) / rows, W, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  _tex.set('deck', t);
  return t;
}

// ------------------------------------------------------------------ roles
export const SEA_ROLES = {
  's:deck': () => ({ kind: 'prop', color: '#ffffff', map: plankTexture(), roughness: 0.78 }),
  's:hull': () => ({ kind: 'prop', color: '#3b281b', roughness: 0.6 }),
  's:sail': () => ({ kind: 'prop', color: '#ece4cf', roughness: 0.92, side: 'double', sheen: 0.4 }),
  's:rope': () => ({ kind: 'prop', color: '#b59a6a', roughness: 0.95 }),
  's:kelp': () => ({ kind: 'prop', color: '#6b6a2a', roughness: 0.7, side: 'double', sheen: 0.3 }),
  's:vc': () => ({ kind: 'prop', color: '#ffffff', roughness: 0.6, vertexColors: true }),
  's:brass': () => ({ kind: 'prop', color: '#b8904c', metalness: 0.85, roughness: 0.3 }),
  's:iron': () => ({ kind: 'prop', color: '#2e2d2b', metalness: 0.6, roughness: 0.55 }),
};

function vc(geo, hex) {
  _c.set(hex);
  const n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = _c.r; a[i * 3 + 1] = _c.g; a[i * 3 + 2] = _c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}

/**
 * Hull skin along X: rows of cross-sections from the port rail down to the keel and up to the
 * starboard rail. halfW(t) (t = 0 stern .. 1 bow), top(t) (rail height), keel(t) (bottom).
 */
function hullGeo(L, halfW, top, keel, { NX = 36, NU = 14, x0 = -L / 2, flip = false } = {}) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= NX; i++) {
    const t = i / NX, x = x0 + t * L, w = halfW(t), yt = top(t), yk = keel(t);
    for (let j = 0; j <= NU; j++) {
      const a = (j / NU) * Math.PI; // 0 port rail .. pi starboard rail
      const s = Math.sin(a);
      // round bilge: wide at the waterline, narrow at the keel
      const z = -Math.cos(a) * w * (0.55 + 0.45 * Math.pow(1 - s, 0.35));
      const y = yt - (yt - yk) * Math.pow(s, 0.8);
      pos.push(x, y, z);
      uv.push(x / 2, y / 2);
    }
  }
  for (let i = 0; i < NX; i++) for (let j = 0; j < NU; j++) {
    const a = i * (NU + 1) + j, b = a + NU + 1;
    if (flip) idx.push(a, a + 1, b, a + 1, b + 1, b);
    else idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** Vertical strip along one side (sd -1 port / +1 starboard) between bot(t) and top(t); inner = faces inboard. */
function sideGeo(L, halfW, top, bot, sd, { NX = 36, x0 = -L / 2, inner = false } = {}) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= NX; i++) {
    const t = i / NX, x = x0 + t * L, z = sd * halfW(t);
    pos.push(x, top(t), z, x, bot(t), z);
    uv.push(x / 2, top(t) / 2, x / 2, bot(t) / 2);
  }
  const out = (sd < 0) !== inner;
  for (let i = 0; i < NX; i++) { const a = i * 2; if (out) idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); else idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** Flat outline (XZ) at height y from halfW(t): deck, floorboards. */
function deckGeo(L, halfW, y, { NX = 36, x0 = -L / 2, inset = 0, uvScale = 2.2 } = {}) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= NX; i++) {
    const t = i / NX, x = x0 + t * L, w = Math.max(0, halfW(t) - inset);
    pos.push(x, y, -w, x, y, w);
    uv.push(-w / uvScale, x / uvScale, w / uvScale, x / uvScale);
  }
  for (let i = 0; i < NX; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** Square sail between two yards, billowed towards +X (wind from astern). */
function squareSail(x, y0, y1, w0, w1, belly, { NU = 8, NV = 6 } = {}) {
  const pos = [], idx = [];
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    const u = i / NU, v = j / NV, w = w0 + (w1 - w0) * v;
    const z = (u - 0.5) * 2 * w, y = y0 + (y1 - y0) * v;
    const b = belly * Math.sin(Math.PI * u) * Math.sin(Math.PI * (0.15 + 0.85 * v));
    pos.push(x + b, y - Math.sin(Math.PI * u) * 0.12 * (1 - v), z);
  }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i, b = a + NU + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** Triangular sail (jib) through three points, slightly bellied sideways. */
function triSail(a, b, c, belly) {
  const N = 6, pos = [], idx = [];
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N - j; i++) {
    const u = i / N, v = j / N, w = 1 - u - v;
    const p = [a[0] * w + b[0] * u + c[0] * v, a[1] * w + b[1] * u + c[1] * v, a[2] * w + b[2] * u + c[2] * v];
    p[2] += belly * 4 * u * v * w * 3;
    pos.push(...p);
  }
  let k = 0;
  const row = [];
  for (let j = 0; j <= N; j++) { row.push(k); k += N - j + 1; }
  for (let j = 0; j < N; j++) for (let i = 0; i < N - j; i++) {
    const p0 = row[j] + i, p1 = p0 + 1, p2 = row[j + 1] + i;
    idx.push(p0, p1, p2);
    if (i < N - j - 1) idx.push(p1, row[j + 1] + i + 1, p2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ veliero (ship deck)
/** Half-beam of the ship at t (0 stern .. 1 bow). */
export function shipHalfW(B, t) { return (B / 2) * (t < 0.12 ? 0.78 + 0.22 * (t / 0.12) : t < 0.62 ? 1 : Math.sqrt(Math.max(0, 1 - Math.pow((t - 0.62) / 0.38, 2)))); }
function veliero(p) {
  const L = p.length, B = Math.max(5.5, L * 0.27), r = makeRng(p.seed || 1);
  const hw = (t) => shipHalfW(B, t), x0 = -L / 2;
  const out = { 's:hull': [], 'main': [], 's:deck': [], 'woodDark': [], 's:rope': [], 's:sail': [], 's:iron': [], 'woodLight': [] };
  // hull: rail cap at 1.0 m above the deck, keel 4.6 m below; stern / bow sheer
  const top = (t) => 1.0 + 0.35 * Math.pow(Math.abs(t - 0.45) / 0.55, 2);
  out['s:hull'].push(hullGeo(L, (t) => hw(t) + 0.02, top, (t) => -4.6 + 1.2 * Math.pow(t, 3)));
  // painted band along the bulwark (outside, just under the rail) and its inner face (planked)
  for (const sd of [-1, 1]) {
    out.main.push(sideGeo(L * 0.97, (t) => hw(0.015 + t * 0.97) + 0.045, (t) => top(0.015 + t * 0.97) - 0.08, (t) => top(0.015 + t * 0.97) - 0.5, sd, { x0: x0 + L * 0.015 }));
    out.woodLight.push(sideGeo(L, (t) => Math.max(0, hw(t) - 0.1), (t) => top(t) - 0.05, () => 0.01, sd, { inner: true }));
  }
  out['s:deck'].push(deckGeo(L, hw, 0, { inset: 0.1 }));
  // cap rail and railing posts on both sides, from stern to bow
  for (const sd of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 24; i++) { const t = i / 24; pts.push([x0 + t * L, top(t), sd * (hw(t) - 0.04)]); }
    out.woodDark.push(tube(pts, 0.055, { segs: 48, rs: 6 }));
    for (let i = 1; i < 24; i += 1) {
      const t = i / 24, x = x0 + t * L, z = sd * (hw(t) - 0.06);
      if (hw(t) < 0.3) continue;
      out.woodDark.push(rod([x, 0, z], [x, top(t), z], 0.035, { seg: 6 }));
    }
  }
  // transom (flat stern)
  {
    const w = hw(0), s = new THREE.Shape();
    s.moveTo(-w, -4.6); s.lineTo(w, -4.6); s.lineTo(w, top(0)); s.lineTo(-w, top(0)); s.closePath();
    const g = new THREE.ShapeGeometry(s).rotateY(-Math.PI / 2).translate(x0, 0, 0);
    out['s:hull'].push(g);
  }
  // hatch, capstan
  out.woodDark.push(boxOn(1.6, 0.4, 1.4, { x: -L * 0.05, r: 0.03 }));
  out.woodLight.push(box(1.45, 0.04, 1.25, { x: -L * 0.05, y: 0.42, r: 0 }));
  out.woodDark.push(cylinder(0.32, 0.26, 0.9, { x: L * 0.3 - 2, seg: 12 }));
  // masts (fore, main, mizzen), yards, sails, rigging
  const n = p.masts, mastX = n === 1 ? [0.12] : n === 2 ? [-0.12, 0.2] : [-0.26, 0.04, 0.27];
  const mastH = n === 1 ? [L * 0.95] : n === 2 ? [L * 0.82, L * 0.9] : [L * 0.66, L * 0.86, L * 0.76];
  const unfurled = p.sails === 'spiegate';
  mastX.forEach((mx, k) => {
    const x = mx * L, H = mastH[k], R = 0.17 + L * 0.004;
    out.woodDark.push(cylinder(R, R * 0.45, H, { x, seg: 12, bevel: 0 }));
    out['s:iron'].push(cylinder(R * 1.15, R * 1.15, 0.12, { x, y: H * 0.55, seg: 12 }));
    // fighting top
    out.woodDark.push(cylinder(0.9, 0.9, 0.1, { x, y: H * 0.56, seg: 16 }));
    const yards = [H * 0.3, H * 0.52, H * 0.72, H * 0.9];
    const half = (B / 2) * 1.25;
    yards.forEach((yy, i) => {
      const w = half * (1 - i * 0.17);
      out.woodDark.push(rod([x + 0.25, yy, -w], [x + 0.25, yy, w], 0.07 - i * 0.01, { seg: 8 }));
      if (i < yards.length - 1) {
        if (unfurled) out['s:sail'].push(squareSail(x + 0.33, yy + 0.1, yards[i + 1] - 0.15, w * 0.97, half * (1 - (i + 1) * 0.17) * 0.97, 0.9 - i * 0.15));
        else out['s:sail'].push(rod([x + 0.35, yy + 0.08, -w * 0.95], [x + 0.35, yy + 0.08, w * 0.95], 0.13, { seg: 8 }));
      }
    });
    // shrouds: from the top down to the rails on each side
    for (const sd of [-1, 1]) for (let i = 0; i < 4; i++) {
      const xx = x - 1.3 + i * 0.7, t = (xx - x0) / L;
      out['s:rope'].push(rod([x, H * 0.55, sd * 0.25], [xx, top(t), sd * (hw(t) + 0.05)], 0.014, { seg: 4 }));
    }
    for (const sd of [-1, 1]) out['s:rope'].push(rod([x, H * 0.95, sd * 0.1], [x - 1.8, top((x - 1.8 - x0) / L), sd * (hw((x - 1.8 - x0) / L) + 0.05)], 0.014, { seg: 4 }));
    // stay to the next mast's foot or the bowsprit
    const nx = k < mastX.length - 1 ? mastX[k + 1] * L : L / 2 + L * 0.2;
    out['s:rope'].push(rod([x, H * 0.92, 0], [nx, k < mastX.length - 1 ? 1.2 : top(1) + L * 0.05, 0], 0.018, { seg: 4 }));
  });
  // bowsprit and jib
  const bs = [L / 2 - 1.2, top(1) - 0.2, 0], be = [L / 2 + L * 0.2, top(1) + L * 0.05, 0];
  out.woodDark.push(rod(bs, be, 0.12, { seg: 8, r2: 0.06 }));
  const fx = mastX[mastX.length - 1] * L, fH = mastH[mastH.length - 1];
  if (unfurled) out['s:sail'].push(triSail([be[0] - 0.6, be[1] - 0.05, 0], [fx + 0.6, fH * 0.85, 0], [fx + 1.2, 1.6, 0], 0.35));
  // backstay from the mizzen to the stern
  out['s:rope'].push(rod([mastX[0] * L, mastH[0] * 0.95, 0], [x0 + 0.4, top(0), 0], 0.016, { seg: 4 }));
  // a few belaying pins / cleats along the rail
  for (let i = 0; i < 6; i++) { const t = 0.2 + i * 0.1, sd = i % 2 ? 1 : -1; out.woodLight.push(rod([x0 + t * L, top(t) - 0.35, sd * (hw(t) - 0.14)], [x0 + t * L, top(t) - 0.1, sd * (hw(t) - 0.14)], 0.025, { seg: 6 })); }
  void r;
  return out;
}

// ------------------------------------------------------------------ timone (ship's wheel)
function timone(p) {
  const { hubY, z, R, handleR, spokes } = HELM;
  const out = { 'woodDark': [], [p.style === 'ottone' ? 's:brass' : 'woodLight']: [], 's:brass': [] };
  const wood = p.style === 'ottone' ? 's:brass' : 'woodLight';
  if (p.pedestal) {
    out.woodDark.push(boxOn(0.34, hubY - 0.1, 0.34, { r: 0.03 }));
    out.woodDark.push(box(0.42, 0.08, 0.42, { y: 0.04, r: 0.02 }));
    out.woodDark.push(box(0.3, 0.26, 0.3, { y: hubY, r: 0.04 }));
  }
  // axle along Z, wheel parts rotated by `turn` around the hub
  out['s:brass'].push(cylinder(0.05, 0.05, z + 0.12, { rx: 90, y: hubY, z: -0.05, seg: 12 }));
  const turn = (p.turn || 0) * DEG;
  const wheel = [];
  wheel.push(torus(R, 0.032, { rs: 8, ts: 48 }));
  wheel.push(torus(R * 0.42, 0.02, { rs: 6, ts: 24 }));
  wheel.push(cylinder(0.09, 0.09, 0.12, { rx: 90, z: 0.06, seg: 16 }));
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    wheel.push(rod([c * 0.08, s * 0.08, 0], [c * R, s * R, 0], 0.022, { seg: 6 }));
    // turned handle beyond the rim
    const h = lathe([[0, 0], [0.024, 0.01], [0.03, 0.05], [0.022, 0.09], [0.028, 0.13], [0, 0.155]], { seg: 8 });
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(c, s, 0));
    h.applyQuaternion(q).translate(c * (R + 0.01), s * (R + 0.01), 0);
    wheel.push(h);
  }
  const m = new THREE.Matrix4().makeRotationZ(turn).premultiply(new THREE.Matrix4().makeTranslation(0, hubY, z));
  for (const g of wheel) out[wood].push(g.applyMatrix4(m));
  void handleR;
  if (!out[wood].length) delete out[wood];
  return out;
}

// ------------------------------------------------------------------ barca a remi (rowboat)
export function rowboatHalfW(B, t) { return (B / 2) * Math.pow(Math.max(0, Math.sin(Math.PI * (0.08 + 0.84 * t))), 0.65) * (t < 0.5 ? 0.9 + 0.1 * t * 2 : 1); }
/** Middle thwart of a rowboat of length L (prop space x). */
export const rowerX = (L) => -L / 2 + 0.47 * L;
/** Oar points (prop space) for a rowboat: [{side, lock, handle, blade}] (the rower faces the stern, -X). */
export function oarPoints(p) {
  const L = p.length, B = L * 0.36, xt = rowerX(L), oz = rowboatHalfW(B, 0.42) + 0.02, oy = ROWBOAT.gunwale + 0.05;
  const res = [];
  for (const sd of [-1, 1]) {
    const lock = [xt - 0.28, oy, sd * oz];
    const handle = p.oars === 'alzati' ? [xt - 0.18, 0.46, sd * 0.36] : [xt - 0.45, 0.72, sd * 0.28];
    const d = [lock[0] - handle[0], lock[1] - handle[1], lock[2] - handle[2]], l = Math.hypot(...d);
    const blade = lock.map((v, i) => v + (d[i] / l) * 2.3);
    res.push({ side: sd > 0 ? 'L' : 'R', lock, blade, handle });
  }
  return res;
}
function barca(p) {
  const L = p.length, B = L * 0.36, hw = (t) => rowboatHalfW(B, t);
  const out = { main: [], 'woodLight': [], 'woodDark': [], 's:iron': [] };
  const top = (t) => ROWBOAT.gunwale + 0.18 * Math.pow(Math.abs(t - 0.5) * 2, 2.2);
  out.main.push(hullGeo(L, hw, top, (t) => -0.18 + 0.15 * Math.pow(Math.abs(t - 0.5) * 2, 3), { NX: 28, NU: 12 }));
  out.woodLight.push(hullGeo(L * 0.985, (t) => Math.max(0, hw(t) - 0.035), (t) => top(t) - 0.02, () => -0.05, { NX: 28, NU: 10, x0: -L * 0.985 / 2, flip: true }));
  out.woodLight.push(deckGeo(L * 0.8, (t) => hw(0.1 + t * 0.8) * 0.75, 0.0, { NX: 16, x0: -L * 0.4, uvScale: 1 }));
  for (const sd of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 16; i++) { const t = 0.02 + (i / 16) * 0.96; pts.push([-L / 2 + t * L, top(t) + 0.015, sd * hw(t)]); }
    out.woodDark.push(tube(pts, 0.03, { segs: 32, rs: 6 }));
  }
  // thwarts (seats): stern, middle, bow
  for (const t of [0.2, 0.47, 0.76]) out.woodDark.push(box(0.24, 0.04, hw(t) * 2 - 0.06, { x: -L / 2 + t * L, y: ROWBOAT.seatY, r: 0.01 }));
  // oarlocks and oars
  if (p.oars !== 'nessuno') for (const o of oarPoints(p)) {
    out['s:iron'].push(torus(0.04, 0.01, { x: o.lock[0], y: o.lock[1] + 0.03, z: o.lock[2], ry: 90, rs: 4, ts: 10 }));
    const d = new THREE.Vector3(...o.blade).sub(new THREE.Vector3(...o.handle)).normalize();
    out.woodLight.push(rod(o.handle, o.blade, 0.025, { seg: 6 }));
    const bl = box(0.5, 0.012, 0.14, { r: 0.004 });
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), d);
    bl.applyQuaternion(q).translate(o.blade[0] - d.x * 0.22, o.blade[1] - d.y * 0.22, o.blade[2] - d.z * 0.22);
    out.woodLight.push(bl);
    out.woodDark.push(rod(o.handle, [o.handle[0] + d.x * 0.18, o.handle[1] + d.y * 0.18, o.handle[2] + d.z * 0.18], 0.032, { seg: 6 }));
  }
  return out;
}

// ------------------------------------------------------------------ small props
function salvagente() {
  const g = torus(0.3, 0.085, { rx: 90, y: 0.085, rs: 10, ts: 40 });
  // red / white bands (4 + 4)
  const P = g.attributes.position, col = new Float32Array(P.count * 3), red = new THREE.Color('#d6312b'), wht = new THREE.Color('#f3f1ec');
  for (let i = 0; i < P.count; i++) { const a = Math.atan2(P.getZ(i), P.getX(i)); const c = Math.floor(((a + Math.PI) / (Math.PI * 2)) * 8) % 2 ? red : wht; col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const rope = [];
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + Math.PI / 4; rope.push(torus(0.095, 0.009, { x: Math.cos(a) * 0.3, z: Math.sin(a) * 0.3, y: 0.085, ry: -a / DEG, rs: 4, ts: 16, arc: Math.PI * 1.3 })); }
  return { 's:vc': [g], 's:rope': rope };
}
function alga(p) {
  const r = makeRng(p.seed || 1), out = { 's:kelp': [] };
  for (let k = 0; k < p.count; k++) {
    const a0 = r() * Math.PI * 2, d0 = r() * 0.35, H = p.height * (0.6 + r() * 0.4);
    const bx = Math.cos(a0) * d0, bz = Math.sin(a0) * d0, sway = r() * Math.PI * 2;
    const N = Math.max(8, Math.round(H * 4)), pos = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, y = t * H, off = Math.sin(t * 3 + sway) * 0.25 * t;
      const x = bx + Math.cos(sway) * off, z = bz + Math.sin(sway) * off;
      const w = 0.04 + 0.09 * Math.sin(Math.PI * Math.min(1, t * 1.15)), tw = t * 4 + sway;
      pos.push(x - Math.cos(tw) * w, y, z - Math.sin(tw) * w, x + Math.cos(tw) * w, y, z + Math.sin(tw) * w);
      if (i < N) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    out['s:kelp'].push(g);
  }
  return out;
}
function corallo(p) {
  const r = makeRng(p.seed || 1), S = p.size, out = { main: [] };
  if (p.kind === 'cervello') {
    const g = sphere(S * 0.5, { ws: 28, hs: 16 });
    const P = g.attributes.position;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i), k = 1 + 0.06 * Math.sin(x * 40 / S + Math.sin(z * 30 / S) * 2) * Math.cos(z * 36 / S);
      P.setXYZ(i, x * k, Math.max(-0.05, y * 0.7 * k) + S * 0.2, z * k);
    }
    g.computeVertexNormals();
    out.main.push(g);
    return out;
  }
  const fan = p.kind === 'ventaglio';
  const branch = (a, dir, len, rad, depth) => {
    const b = [a[0] + dir[0] * len, a[1] + dir[1] * len, a[2] + dir[2] * len];
    out.main.push(rod(a, b, rad, { seg: 5, r2: rad * 0.75 }));
    if (depth <= 0) { out.main.push(sphere(rad * 1.1, { x: b[0], y: b[1], z: b[2], ws: 6, hs: 4 })); return; }
    const kids = fan ? 2 : 2 + (r() < 0.4 ? 1 : 0);
    for (let i = 0; i < kids; i++) {
      const sp = fan ? (i ? 0.5 : -0.5) + (r() - 0.5) * 0.3 : (r() - 0.5) * 1.4;
      const d = fan ? [dir[0] + sp, dir[1], dir[2] * 0.2] : [dir[0] + sp, dir[1] + 0.3, dir[2] + (r() - 0.5) * 1.4];
      const l = Math.hypot(...d);
      branch(b, d.map((v) => v / l), len * (0.68 + r() * 0.15), rad * 0.72, depth - 1);
    }
  };
  const roots = fan ? 1 : 3;
  for (let i = 0; i < roots; i++) branch([(r() - 0.5) * 0.1 * S, 0, (r() - 0.5) * 0.1 * S], [(r() - 0.5) * 0.4, 1, (r() - 0.5) * 0.4].map((v, _, a) => v / Math.hypot(...a)), S * 0.32, S * 0.05, fan ? 4 : 3);
  return out;
}
function ancora(p) {
  const S = p.size, out = { 's:iron': [] };
  out['s:iron'].push(rod([0, 0.15 * S, 0], [0, 1.6 * S, 0], 0.05 * S, { seg: 10 }));
  out['s:iron'].push(torus(0.13 * S, 0.025 * S, { y: 1.72 * S, rs: 8, ts: 20 }));
  out['s:iron'].push(rod([0, 1.45 * S, -0.55 * S], [0, 1.45 * S, 0.55 * S], 0.04 * S, { seg: 8 }));
  out['s:iron'].push(torus(0.55 * S, 0.05 * S, { y: 0.62 * S, rz: 180, arc: Math.PI, rs: 8, ts: 24 }));
  for (const sd of [-1, 1]) out['s:iron'].push(cylinder(0.12 * S, 0, 0.22 * S, { x: sd * 0.55 * S, y: 0.62 * S, rz: sd * 150, seg: 4, bevel: 0 }));
  return out;
}
function barile(p) {
  const H = p.height, R = H * 0.34;
  const prof = []; for (let i = 0; i <= 10; i++) { const t = i / 10; prof.push([R * (0.86 + 0.14 * Math.sin(Math.PI * t)), t * H]); }
  prof.unshift([0, 0]); prof.push([0, H]);
  const out = { 'woodLight': [lathe(prof, { seg: 20 })], 's:iron': [] };
  for (const t of [0.12, 0.3, 0.7, 0.88]) out['s:iron'].push(torus(R * (0.86 + 0.14 * Math.sin(Math.PI * t)) + 0.006, 0.008, { rx: 90, y: t * H, rs: 4, ts: 28 }));
  return out;
}
function cima(p) {
  const pts = [], turns = p.turns, R0 = 0.06;
  for (let i = 0; i <= turns * 24; i++) { const a = (i / 24) * Math.PI * 2, r = R0 + (i / 24) * 0.035; pts.push([Math.cos(a) * r, 0.018 + (i % 3) * 0.0005, Math.sin(a) * r]); }
  return { 's:rope': [tube(pts, 0.016, { segs: turns * 40, rs: 6 })] };
}

// ------------------------------------------------------------------ registry
const T = (id, label, sub, color, params, build, extra = {}) => ({ id, label, cat: 'mare', sub, color, params, build, ...extra });
export const SEA_CATEGORY = { id: 'mare', label: 'Mare', subs: [{ id: 'navi', label: 'Navi e barche' }, { id: 'bordo', label: 'A bordo' }, { id: 'fondale', label: 'Fondale' }] };
export const SEA_TYPES = [
  T('sea_veliero', 'Ponte di veliero', 'navi', '#1f3b5a', [range('length', 'Lunghezza', 16, 40, 0.5, 28), int('masts', 'Alberi', 1, 3, 3), seg('sails', 'Vele', [['spiegate', 'Spiegate'], ['raccolte', 'Raccolte']], 'spiegate'), seedParam(1)], veliero,
    { tags: 'veliero nave ponte vele albero pirati galeone sartiame ringhiera', heavy: true, afford: ['floor'], float: { draft: 2.4, fixed: true } }),
  T('sea_timone', 'Timone', 'bordo', '#6b4a2f', [range('turn', 'Rotazione', -180, 180, 1, 0, '°'), seg('style', 'Finitura', [['legno', 'Legno'], ['ottone', 'Ottone']], 'legno'), flag('pedestal', 'Colonnina', true)], timone,
    { tags: 'timone ruota nave barra pirata capitano', noColor: true, afford: ['helm'] }),
  T('sea_barca', 'Barca a remi', 'navi', '#2f5a8a', [range('length', 'Lunghezza', 2.8, 5.5, 0.1, 4.2), seg('oars', 'Remi', [['acqua', 'In acqua'], ['alzati', 'Alzati'], ['nessuno', 'Senza']], 'acqua')], barca,
    { tags: 'barca remi scialuppa canotto lago mare', afford: ['seat', 'oars'], float: { draft: ROWBOAT.waterline } }),
  T('sea_salvagente', 'Salvagente', 'bordo', '#d6312b', [], salvagente, { tags: 'salvagente ciambella boa naufrago', noColor: true, float: { draft: 0.11 } }),
  T('sea_barile', 'Barile', 'bordo', '#8a6142', [range('height', 'Altezza', 0.5, 1.3, 0.05, 0.9)], barile, { tags: 'barile botte rum nave', noColor: true, float: { draft: 0.4 } }),
  T('sea_cima', 'Cima arrotolata', 'bordo', '#b59a6a', [int('turns', 'Giri', 3, 12, 7)], cima, { tags: 'cima corda fune nave ormeggio', noColor: true }),
  T('sea_ancora', 'Ancora', 'bordo', '#2e2d2b', [range('size', 'Grandezza', 0.4, 2, 0.05, 1)], ancora, { tags: 'ancora nave fondale relitto', noColor: true }),
  T('sea_alga', 'Alghe', 'fondale', '#6b6a2a', [range('height', 'Altezza', 0.8, 8, 0.1, 3), int('count', 'Quante', 1, 9, 5), seedParam(1)], alga, { tags: 'alghe kelp fondale mare sott’acqua', noColor: true }),
  T('sea_corallo', 'Corallo', 'fondale', '#e0745a', [seg('kind', 'Forma', [['ramificato', 'Ramificato'], ['ventaglio', 'A ventaglio'], ['cervello', 'Cervello']], 'ramificato'), range('size', 'Grandezza', 0.3, 2, 0.05, 0.8), seedParam(1)], corallo, { tags: 'corallo barriera fondale reef mare' }),
];
export { vc };
