// Letto vero (G27): bed covers that drape over whoever lies in the bed.
//
// Beds of type 'letto' whose param `cover` is not 'fissa' are built without a blanket and
// with soft pillows (role 'pillow', props/gen/furniture.js) plus `prop.info = {W, L, top,
// mattress}`. This module adds the cover as a child of the bed's pivot (not in prop.meshes,
// so placement rays ignore it) and dents the pillows under a head. Params (saved with the
// prop, edited in the bed's own panel): cover 'coperta'|'piumone'|'lenzuolo'|'nessuna',
// coverTo 'piedi'|'vita'|'petto'|'spalle', tuck (Rimbocca: sides tucked under the mattress
// and the top sheet folded back over the cover), made (Rifatto: smooth or rumpled).
//
// The drape is a heightfield over the mattress: support = mattress, pillows and the skinned
// body of every character on the bed (+ clothes margin), relaxed as a membrane with a little
// sag; the cloth is then laid on it by arc length so tenting over a body shortens the side
// drop. Recomputed only when a bed, its params or a character pose / placement changes
// (signature checked per rendered frame, recompute throttled to ~8 per second).
import * as THREE from 'three';
import { materials } from '../render/materials.js';
import { dynamicCover } from '../props/gen/furniture.js';
import { registerBedVoice } from './voice.js';

const COVER = {
  coperta: { spec: { kind: 'prop', color: '#8ea2b7', roughness: 0.94, sheen: 0.6, side: 'double' }, thick: 0.012, sag: 0.0022, iters: 34, hang: 0.3, ripple: 0.03 },
  piumone: { spec: { kind: 'prop', color: '#ece7de', roughness: 0.9, sheen: 0.55, side: 'double' }, thick: 0.05, sag: 0.0012, iters: 46, hang: 0.26, ripple: 0.02, quilt: 0.45 },
  lenzuolo: { spec: { kind: 'prop', color: '#f3f1ec', roughness: 0.92, sheen: 0.4, side: 'double' }, thick: 0.004, sag: 0.0036, iters: 22, hang: 0.34, ripple: 0.045 },
};
const FOLD_SPEC = { kind: 'prop', color: '#f6f4ef', roughness: 0.92, sheen: 0.4, side: 'double' };
const CELL = 0.03, SHEET = 0.025;
/** default head-edge of the cover (distance from the head end) when nobody lies in the bed */
const DEFAULT_START = { spalle: 0.44, petto: 0.62, vita: 0.95, piedi: 1.5 };

const _m = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _v = new THREE.Vector3(), _w = new THREE.Vector3();

export function create(app) {
  /** prop -> {cover, fold, sig, t} */
  const beds = new Map();
  let poseVer = 0;
  const onPose = () => { poseVer++; };
  const watched = new WeakSet();
  const watch = (ch) => { if (watched.has(ch)) return; watched.add(ch); ch.addEventListener('pose', onPose); ch.addEventListener('shape', onPose); };

  const isBed = (p) => p.type?.id === 'letto' && p.info && dynamicCover(p.params);

  function signature(p) {
    p.root.updateWorldMatrix(true, false);
    let s = p._geoKey + '|' + poseVer;
    const e = p.root.matrixWorld.elements;
    s += '|' + e[12].toFixed(3) + ',' + e[13].toFixed(3) + ',' + e[14].toFixed(3) + ',' + e[0].toFixed(3) + ',' + e[2].toFixed(3);
    for (const ch of app.characters) {
      const r = ch.root.matrixWorld.elements;
      s += '|' + r[12].toFixed(3) + ',' + r[13].toFixed(3) + ',' + r[14].toFixed(3) + ',' + r[0].toFixed(3) + ',' + r[2].toFixed(3) + (ch.root.visible ? '' : 'h');
    }
    return s;
  }

  // ------------------------------------------------------------ geometry
  function occupants(p, info, inv) {
    const out = [];
    for (const ch of app.characters) {
      if (!ch.root.visible) continue;
      ch.root.updateWorldMatrix(true, true);
      const pel = ch.boneByName?.get('pelvis.L') || ch.boneByName?.get('spine05') || ch.bones[0];
      pel.getWorldPosition(_v).applyMatrix4(inv);
      if (Math.abs(_v.x) > info.W / 2 + 0.15 || Math.abs(_v.z) > info.L / 2 + 0.1 || _v.y < info.top - 0.2 || _v.y > info.top + 0.32) continue; // lying or sitting on it, not standing by it
      out.push(ch);
    }
    return out;
  }
  const jointZ = (ch, names, inv) => {
    let z = 0, n = 0;
    for (const nm of names) { const b = ch.boneByName?.get(nm); if (!b) continue; b.getWorldPosition(_v).applyMatrix4(inv); z += _v.z; n++; }
    return n ? z / n : null;
  };

  function buildCover(p) {
    const info = p.info, par = p.params, def = COVER[par.cover];
    p.pivot.updateWorldMatrix(true, false);
    const inv = _inv.copy(p.pivot.matrixWorld).invert();
    const { W, L, top } = info;
    const nx = Math.max(3, Math.round(W / CELL) + 1), nz = Math.max(3, Math.round(L / CELL) + 1);
    const dx = W / (nx - 1), dz = L / (nz - 1);
    const S = new Float32Array(nx * nz);
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { const u = (2 * i) / (nx - 1) - 1; S[k * nx + i] = top + 0.006 * (1 - u * u * u * u); }
    const splat = (x, y, z, r = 0) => {
      const fi = (x + W / 2) / dx, fk = (z + L / 2) / dz;
      const rc = Math.ceil(r / CELL);
      const i0 = Math.round(fi), k0 = Math.round(fk);
      for (let k = k0 - rc; k <= k0 + rc; k++) for (let i = i0 - rc; i <= i0 + rc; i++) {
        if (i < 0 || k < 0 || i >= nx || k >= nz) continue;
        const o = k * nx + i; if (y > S[o]) S[o] = y;
      }
    };
    // pillows
    const pillows = p.meshes.filter((m) => m.userData.role === 'pillow');
    for (const m of pillows) { const P = m.geometry.attributes.position.array; for (let i = 0; i < P.length; i += 9) splat(P[i], P[i + 1], P[i + 2]); }
    // bodies (+ clothes margin)
    const people = occupants(p, info, inv);
    let dir = 1, zStart = null;
    for (const ch of people) {
      const P = ch.getSkinnedPositions(), vs = ch.model.groupVertices[0];
      _m.multiplyMatrices(inv, ch.rig.matrixWorld);
      for (let j = 0; j < vs.length; j += 2) {
        const v = vs[j];
        _w.set(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]).applyMatrix4(_m);
        if (_w.y < top - 0.05 || _w.y > top + 0.6) continue;
        splat(_w.x, _w.y + 0.018, _w.z);
      }
      // where the cover starts: the joint named by "Coperta fino a", towards the feet
      const feet = jointZ(ch, ['foot.L', 'foot.R'], inv), neck = jointZ(ch, ['neck01'], inv);
      if (feet == null || neck == null || Math.abs(feet - neck) < 0.5) continue; // not lying along the bed
      const d = feet > neck ? 1 : -1;
      const zz = par.coverTo === 'spalle' ? jointZ(ch, ['clavicle.L', 'clavicle.R'], inv) - d * 0.04
        : par.coverTo === 'petto' ? jointZ(ch, ['spine01'], inv)
        : par.coverTo === 'vita' ? jointZ(ch, ['spine03'], inv)
        : jointZ(ch, ['lowerleg02.L', 'lowerleg02.R'], inv);
      if (zz == null) continue;
      if (zStart == null || d * zz < d * zStart) { zStart = zz; dir = d; }
    }
    if (zStart == null) zStart = -L / 2 + (DEFAULT_START[par.coverTo] ?? 0.62);
    // work in a frame where the cover runs towards +z (dir -1: head at the foot end)
    const Sd = dir > 0 ? S : flipRows(S, nx, nz);
    const z0 = dir > 0 ? zStart : -zStart;
    const k0 = Math.max(0, Math.min(nz - 3, Math.floor((z0 + L / 2) / dz)));
    // membrane relaxation over the covered rows
    const H = Float32Array.from(Sd), T = new Float32Array(H.length);
    const sag = def.sag * (par.tuck ? 0.7 : 1);
    for (let it = 0; it < def.iters; it++) {
      for (let k = k0; k < nz; k++) for (let i = 0; i < nx; i++) {
        const o = k * nx + i;
        if (i === 0 || i === nx - 1 || k === nz - 1) { T[o] = Sd[o]; continue; }
        const up = k === k0 ? H[o + nx] : H[o - nx];
        const a = (H[o - 1] + H[o + 1] + up + H[o + nx]) * 0.25 - sag;
        T[o] = a > Sd[o] ? a : Sd[o];
      }
      for (let k = k0; k < nz; k++) for (let i = 0; i < nx; i++) H[k * nx + i] = T[k * nx + i];
    }
    const hAt = (x, z) => {
      const fi = Math.min(nx - 1.001, Math.max(0, (x + W / 2) / dx)), fk = Math.min(nz - 1.001, Math.max(k0, (z + L / 2) / dz));
      const i = fi | 0, k = fk | 0, a = fi - i, b = fk - k, o = k * nx + i;
      return (H[o] * (1 - a) + H[o + 1] * a) * (1 - b) + (H[o + nx] * (1 - a) + H[o + nx + 1] * a) * b;
    };
    const made = par.made !== false;
    const rnd = mulberry(Math.round((par.seed || 1) * 977));
    const ph = [rnd() * 6, rnd() * 6, rnd() * 6];
    const hang = par.tuck ? info.mattress + 0.1 : Math.min(def.hang, Math.max(0.08, top - 0.05));
    const lenTop = L / 2 - z0;
    const geo = clothGeometry({
      W, L, top, z0, lenTop, hang, def, info, tuck: !!par.tuck, made, ph, hAt, dir,
    });
    let fold = null;
    if (par.tuck && par.cover !== 'lenzuolo') fold = foldGeometry({ W, z0, def, hAt, dir, info, hang });
    return { geo, fold };
  }

  // ------------------------------------------------------------ pillows
  function dentPillows(p) {
    const info = p.info;
    const pillows = p.meshes.filter((m) => m.userData.role === 'pillow');
    if (!pillows.length) return;
    p.pivot.updateWorldMatrix(true, false);
    const inv = _inv.copy(p.pivot.matrixWorld).invert();
    const heads = [];
    for (const ch of occupants(p, info, inv)) {
      const hb = ch.boneByName?.get('head');
      if (!hb) continue;
      hb.updateWorldMatrix(true, false);
      _v.set(0, 0.09, 0).applyMatrix4(hb.matrixWorld).applyMatrix4(inv);
      heads.push(_v.clone());
    }
    const R = 0.105;
    for (const m of pillows) {
      const pos = m.geometry.attributes.position;
      const rest = (m.userData.pvRest ||= Float32Array.from(pos.array));
      const P = pos.array;
      P.set(rest);
      if (heads.length) {
        m.geometry.computeBoundingBox();
        const bb = m.geometry.boundingBox, cyP = (bb.min.y + bb.max.y) / 2, hh = (bb.max.y - bb.min.y) / 2 || 0.05;
        for (const c of heads) {
          if (c.x < bb.min.x - R || c.x > bb.max.x + R || c.z < bb.min.z - R || c.z > bb.max.z + R) continue;
          const push = bb.max.y - (c.y - R * 0.92);
          if (push <= 0) continue;
          for (let i = 0; i < P.length; i += 3) {
            const ddx = P[i] - c.x, ddz = P[i + 2] - c.z, d2 = ddx * ddx + ddz * ddz;
            const wy = Math.min(1, Math.max(0, (rest[i + 1] - (cyP - hh * 0.6)) / (hh * 1.6)));
            let y = P[i + 1] - Math.min(push, hh * 1.4) * Math.exp(-d2 / (R * R * 1.1)) * wy;
            if (d2 < R * R) y = Math.min(y, c.y - Math.sqrt(R * R - d2) - 0.004);
            P[i + 1] = Math.max(bb.min.y + 0.01, Math.min(P[i + 1], y));
          }
        }
      }
      pos.needsUpdate = true;
      m.geometry.computeVertexNormals();
      m.geometry.computeBoundingSphere();
    }
  }

  // ------------------------------------------------------------ update loop
  function update(p, rec) {
    const par = p.params;
    dentPillows(p);
    const def = COVER[par.cover];
    if (!def) { drop(rec); return; }
    const { geo, fold } = buildCover(p);
    if (!rec.cover) {
      rec.cover = new THREE.Mesh(geo);
      rec.cover.name = 'bedding:cover';
      rec.cover.castShadow = rec.cover.receiveShadow = true;
      rec.cover.userData.bedding = true;
    } else { rec.cover.geometry.dispose(); rec.cover.geometry = geo; }
    if (rec.cover.parent !== p.pivot) p.pivot.add(rec.cover);
    materials.apply(rec.cover, def.spec);
    if (fold) {
      if (!rec.fold) { rec.fold = new THREE.Mesh(fold); rec.fold.name = 'bedding:fold'; rec.fold.castShadow = rec.fold.receiveShadow = true; rec.fold.userData.bedding = true; }
      else { rec.fold.geometry.dispose(); rec.fold.geometry = fold; }
      if (rec.fold.parent !== p.pivot) p.pivot.add(rec.fold);
      materials.apply(rec.fold, FOLD_SPEC);
    } else if (rec.fold) { dropMesh(rec.fold); rec.fold = null; }
  }
  function dropMesh(m) { m.parent?.remove(m); m.geometry.dispose(); materials.release(m); }
  function drop(rec) { if (rec.cover) { dropMesh(rec.cover); rec.cover = null; } if (rec.fold) { dropMesh(rec.fold); rec.fold = null; } }

  let timer = 0;
  app.addRenderHook(() => {
    const list = app.props?.props || [];
    const now = performance.now();
    for (const [p, rec] of beds) if (!list.includes(p) || !isBed(p) || p.pivot !== rec.pivot) { drop(rec); beds.delete(p); }
    for (const ch of app.characters) watch(ch);
    let later = false;
    for (const p of list) {
      if (!isBed(p)) continue;
      let rec = beds.get(p);
      if (!rec) beds.set(p, (rec = { sig: '', t: 0, pivot: p.pivot }));
      const sig = signature(p);
      if (sig === rec.sig) continue;
      if (now - rec.t < 120) { later = true; continue; }
      rec.sig = sig; rec.t = now;
      try { update(p, rec); } catch (e) { console.warn('[bedding]', e); }
      app.invalidate();
    }
    if (later && !timer) timer = setTimeout(() => { timer = 0; app.invalidate(); }, 130);
    return false;
  });

  const api = {
    COVERS: Object.keys(COVER),
    /** the bed a character lies / sits in (or the nearest bed), or null */
    bedOf(ch) {
      const list = (app.props?.props || []).filter((p) => p.type?.id === 'letto');
      if (!list.length) return null;
      if (ch) for (const p of list) { if (!p.info) continue; p.pivot.updateWorldMatrix(true, false); if (occupants(p, p.info, _inv.copy(p.pivot.matrixWorld).invert()).includes(ch)) return p; }
      return app.props.selected && list.includes(app.props.selected) ? app.props.selected : list[0];
    },
    /** set(bed, {cover, coverTo, tuck, made}, label): one undo step */
    set(p, patch, label = 'coperte') {
      if (!p) return false;
      return app.history.batch(label, () => {
        p.setParams(patch);
        app.props.dispatchEvent?.({ type: 'change', prop: p });
        app.invalidate();
        app.commit(label);
        return true;
      });
    },
    /** recompute every bed now (tests) */
    flush() { for (const rec of beds.values()) rec.sig = ''; app.invalidate(); },
  };
  app.bedding = api;
  app.addEventListener('ready', () => registerBedVoice(app, api));
  return { onCharacterAdded(ch) { watch(ch); poseVer++; }, onCharacterRemoved() { poseVer++; } };
}

function flipRows(S, nx, nz) {
  const o = new Float32Array(S.length);
  for (let k = 0; k < nz; k++) o.set(S.subarray((nz - 1 - k) * nx, (nz - k) * nx), k * nx);
  return o;
}

function mulberry(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Lays the cloth on the relaxed heightfield (arc length across each row), hangs and tucks the rest. */
function clothGeometry({ W, L, top, z0, lenTop, hang, def, info, tuck, made, ph, hAt, dir }) {
  const Wc = W + 2 * hang, Lc = lenTop + hang;
  const ns = Math.max(8, Math.round(Wc / SHEET)), nt = Math.max(6, Math.round(Lc / SHEET));
  const pos = new Float32Array((ns + 1) * (nt + 1) * 3), uv = new Float32Array((ns + 1) * (nt + 1) * 2);
  const NA = 48, ax = new Float32Array(NA + 1), arc = new Float32Array(NA + 1);
  const rc = 0.03, Hm = info.mattress;
  for (let j = 0; j <= nt; j++) {
    const t = (j / nt) * Lc, zc = Math.min(L / 2, z0 + t), ef = Math.max(0, z0 + t - L / 2);
    // arc length from the centre to the right edge of this row (the bed is symmetric enough)
    let acc = 0;
    for (let a = 0; a <= NA; a++) {
      const x = (a / NA) * (W / 2);
      ax[a] = x;
      if (a) { const x0 = ax[a - 1]; acc += Math.hypot(x - x0, hAt(x, zc) - hAt(x0, zc)) * 0.5 + Math.hypot(x - x0, hAt(-x, zc) - hAt(-x0, zc)) * 0.5; }
      arc[a] = acc;
    }
    const edge = arc[NA];
    for (let i = 0; i <= ns; i++) {
      const s = (i / ns - 0.5) * Wc, side = s < 0 ? -1 : 1, a = Math.abs(s);
      let x, y, z = zc, e = 0;
      if (a <= edge) {
        let lo = 0, hi = NA;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arc[m] < a) lo = m; else hi = m; }
        const f = (a - arc[lo]) / Math.max(1e-6, arc[hi] - arc[lo]);
        x = side * (ax[lo] + (ax[hi] - ax[lo]) * f);
        y = hAt(x, zc);
      } else {
        e = a - edge;
        const yr = hAt(side * W / 2, zc);
        x = side * (W / 2 + rc * (1 - Math.exp(-e / rc)));
        y = yr - e;
        if (tuck && e > Hm + 0.03) { const u = e - Hm - 0.03; x = side * (W / 2 + 0.012 - Math.min(0.12, u)); y = top - Hm - 0.01; }
      }
      if (ef > 0) {
        const yr = hAt(Math.max(-W / 2, Math.min(W / 2, x)), L / 2);
        const drop = e > 0 && !tuck ? Math.hypot(e, ef) : ef;
        z = L / 2 + rc * (1 - Math.exp(-ef / rc));
        y = Math.min(y, yr - drop);
        if (tuck && ef > Hm + 0.03) { z = L / 2 + 0.012 - Math.min(0.12, ef - Hm - 0.03); y = top - Hm - 0.01; }
      }
      // folds in the hanging part, rumples on an unmade bed, quilting of a duvet
      const hangAmt = Math.min(0.3, Math.max(e, ef));
      if (hangAmt > 0 && !tuck) {
        x += side * def.ripple * hangAmt * 2 * Math.sin(zc * 23 + ph[0]) * (e > 0 ? 1 : 0);
        z += def.ripple * hangAmt * 2 * Math.sin(x * 23 + ph[1]) * (ef > 0 && e === 0 ? 1 : 0);
      }
      let lift = def.thick;
      if (def.quilt && e === 0 && ef === 0) {
        const q = Math.abs(Math.sin((Math.PI * s) / def.quilt) * Math.sin((Math.PI * t) / def.quilt));
        lift *= 0.55 + 0.45 * Math.sqrt(q);
      }
      if (!made && e === 0 && ef === 0) lift += Math.max(0, 0.025 * (Math.sin(x * 7 + ph[0] + zc * 3) * 0.6 + Math.sin(zc * 5.5 + ph[1]) * 0.4 + Math.sin((x + zc) * 13 + ph[2]) * 0.2));
      y += e === 0 && ef === 0 ? lift : lift * 0.4;
      // the floor
      if (y < 0.004) { const over = 0.004 - y; y = 0.004; if (e > 0) x += side * over; else if (ef > 0) z += over; }
      const o = (j * (ns + 1) + i) * 3;
      pos[o] = x; pos[o + 1] = y; pos[o + 2] = dir > 0 ? z : -z;
      uv[(j * (ns + 1) + i) * 2] = i / ns; uv[(j * (ns + 1) + i) * 2 + 1] = j / nt;
    }
  }
  return gridGeometry(pos, uv, ns, nt, dir < 0);
}

/** Top sheet folded back over the cover's head edge (Rimbocca). */
function foldGeometry({ W, z0, def, hAt, dir, info, hang }) {
  const B = 0.22, ns = Math.max(8, Math.round((W + 0.06) / SHEET)), nt = 8;
  const pos = new Float32Array((ns + 1) * (nt + 1) * 3), uv = new Float32Array((ns + 1) * (nt + 1) * 2);
  for (let j = 0; j <= nt; j++) {
    const t = (j / nt) * B, z = z0 + t;
    for (let i = 0; i <= ns; i++) {
      const x = (i / ns - 0.5) * (W + 0.06), xc = Math.max(-W / 2, Math.min(W / 2, x));
      const over = Math.abs(x) - W / 2;
      let y = hAt(xc, z) + def.thick + 0.006 + (j === 0 ? 0.004 : 0);
      if (over > 0) y -= over * 1.5;
      const o = (j * (ns + 1) + i) * 3;
      pos[o] = x; pos[o + 1] = y; pos[o + 2] = dir > 0 ? z : -z;
      uv[(j * (ns + 1) + i) * 2] = i / ns; uv[(j * (ns + 1) + i) * 2 + 1] = j / nt;
    }
  }
  void info; void hang;
  return gridGeometry(pos, uv, ns, nt, dir < 0);
}

function gridGeometry(pos, uv, ns, nt, flip) {
  const idx = [];
  for (let j = 0; j < nt; j++) for (let i = 0; i < ns; i++) {
    const a = j * (ns + 1) + i, b = a + 1, c = a + ns + 1, d = c + 1;
    if (flip) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
