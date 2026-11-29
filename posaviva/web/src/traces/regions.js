// Region weights of a skinned mesh for the trace presets: attribute pvTrR =
// (legs, arms, head, low). Torso = 1 - legs - arms - head (shader). `low` = 1 at
// the feet, 0 above the hips (rest height), so mud and dust gather low on the legs.
import * as THREE from 'three';

const LEG = /^(upperleg|lowerleg|foot|toe)/;
const ARM = /^(shoulder01|upperarm|lowerarm|wrist|metacarpal|finger)/;
const HEAD = /^(head|eye)/;

/** region index of a bone name: 0 legs, 1 arms, 2 head, 3 torso */
export function boneRegion(name) {
  if (LEG.test(name)) return 0;
  if (ARM.test(name)) return 1;
  if (HEAD.test(name)) return 2;
  return 3;
}

/**
 * Builds the pvTrR attribute.
 * @param {ArrayLike<number>} skinIndex 4 per vertex
 * @param {ArrayLike<number>} skinWeight 4 per vertex
 * @param {number[]} boneReg region of each bone index
 * @param {ArrayLike<number>} pos 3 per vertex (rest, metres, y up from the ground)
 * @param {number} n vertex count
 */
export function regionAttribute(skinIndex, skinWeight, boneReg, pos, n) {
  const out = new Float32Array(n * 4);
  for (let v = 0; v < n; v++) {
    let l = 0, a = 0, hd = 0;
    for (let k = 0; k < 4; k++) {
      const w = skinWeight[v * 4 + k];
      if (!w) continue;
      const r = boneReg[skinIndex[v * 4 + k]] ?? 3;
      if (r === 0) l += w; else if (r === 1) a += w; else if (r === 2) hd += w;
    }
    const y = pos ? pos[v * 3 + 1] : 1;
    const t = Math.min(1, Math.max(0, (y - 0.06) / 0.85));
    out[v * 4] = l; out[v * 4 + 1] = a; out[v * 4 + 2] = hd;
    out[v * 4 + 3] = 1 - t * t * (3 - 2 * t);
  }
  return new THREE.BufferAttribute(out, 4);
}

/** Ensures a skinned mesh of character `ch` has pvTrR (recomputed when the vertex count changed). */
export function ensureRegions(mesh, ch) {
  const geo = mesh.geometry;
  const n = geo.attributes.position?.count || 0;
  if (!n || geo.attributes.pvTrR?.count === n) return;
  const si = geo.attributes.skinIndex, sw = geo.attributes.skinWeight;
  if (!si || !sw) return;
  const reg = ch.bones.map((b) => boneRegion(b.name));
  // the body attribute is the same for every character (shared topology): computed once
  if (mesh === ch.body) {
    const m = ch.model;
    if (!m._pvTrR || m._pvTrR.count !== n) m._pvTrR = regionAttribute(si.array, sw.array, reg, geo.attributes.position.array, n);
    geo.setAttribute('pvTrR', m._pvTrR);
    return;
  }
  geo.setAttribute('pvTrR', regionAttribute(si.array, sw.array, reg, geo.attributes.position.array, n));
}
