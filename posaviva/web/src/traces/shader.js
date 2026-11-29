// Tracce di scena: material overlay for skin and garments (onBeforeCompile hook).
//
// One extra hook ('pv-traces') on the skin / cloth materials of meshes that carry a
// TraceSet (mesh.userData.pvTraces, added to the spec by a materials.specFilter).
// Amounts live in uniforms of the set, so changing them never compiles a program:
// every traced skin shares one program, every traced garment another (per style).
//   pvTrAmt[t]  vec4 amount of trace t per region (legs, arms, head, torso)
//   pvTrA/pvTrB painted masks (RGB = dust mud blood / wear wet soot), uv (body) or uv1 (garments)
//   pvTrK       x cloth (uv1, tears), y painted masks bound, z noise seed, w any trace on
// Vertex attribute pvTrR = (legs, arms, head, low): region weights from the skin weights
// and a height factor (1 at the feet) — see regions.js.
import * as THREE from 'three';
import { addHook } from '../render/materials.js';

export const TRACE_KINDS = new Set(['skin', 'cloth']);

const VERT_PARS = /* glsl */`
#ifndef USE_UV1
  attribute vec2 uv1;
#endif
attribute vec4 pvTrR;
uniform vec4 pvTrK;
varying vec2 vPvTrUv;
varying vec3 vPvTrP;
varying vec4 vPvTrR;
`;

const FRAG_PARS = /* glsl */`
varying vec2 vPvTrUv;
varying vec3 vPvTrP;
varying vec4 vPvTrR;
uniform sampler2D pvTrA;
uniform sampler2D pvTrB;
uniform vec4 pvTrAmt[6];
uniform vec4 pvTrK;
highp float pvTrH( highp vec3 p ) {
  p = fract( p * 0.3183099 + vec3( 0.71, 0.113, 0.419 ) );
  p *= 17.0;
  return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
highp float pvTrN( highp vec3 x ) {
  highp vec3 i = floor( x );
  highp vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( pvTrH( i ), pvTrH( i + vec3( 1.0, 0.0, 0.0 ) ), f.x ), mix( pvTrH( i + vec3( 0.0, 1.0, 0.0 ) ), pvTrH( i + vec3( 1.0, 1.0, 0.0 ) ), f.x ), f.y ),
              mix( mix( pvTrH( i + vec3( 0.0, 0.0, 1.0 ) ), pvTrH( i + vec3( 1.0, 0.0, 1.0 ) ), f.x ), mix( pvTrH( i + vec3( 0.0, 1.0, 1.0 ) ), pvTrH( i + vec3( 1.0, 1.0, 1.0 ) ), f.x ), f.y ), f.z );
}
float pvTrCov( float m, float n ) { return smoothstep( 0.0, 0.16, m * 1.3 - n ); }
`;

const FRAG = /* glsl */`
float pvTrDust = 0.0, pvTrMud = 0.0, pvTrBlood = 0.0, pvTrWear = 0.0, pvTrWet = 0.0, pvTrSoot = 0.0;
if ( pvTrK.w > 0.5 ) {
  vec4 pvRw = vec4( vPvTrR.xyz, max( 0.0, 1.0 - vPvTrR.x - vPvTrR.y - vPvTrR.z ) );
  float pvLow = vPvTrR.w;
  vec3 pvPa = vec3( 0.0 ), pvPb = vec3( 0.0 );
  if ( pvTrK.y > 0.5 ) { pvPa = texture2D( pvTrA, vPvTrUv ).rgb; pvPb = texture2D( pvTrB, vPvTrUv ).rgb; }
  highp vec3 pvP = vPvTrP + pvTrK.z;
  float pvN1 = pvTrN( pvP * 9.0 ) * 0.6 + pvTrN( pvP * 31.0 ) * 0.4;
  float pvN2 = pvTrN( pvP * 47.0 ) * 0.5 + pvTrN( pvP * 113.0 ) * 0.5;
  float pvN3 = pvTrN( pvP * vec3( 16.0, 3.0, 16.0 ) ) * 0.65 + pvTrN( pvP * 41.0 ) * 0.35;
  float pvMDust = dot( pvRw, pvTrAmt[0] ) * mix( 0.55, 1.0, pvLow ) + pvPa.r;
  float pvMMud = dot( pvRw, pvTrAmt[1] ) * mix( 0.3, 1.15, pvLow ) + pvPa.g;
  float pvMBlood = dot( pvRw, pvTrAmt[2] ) + pvPa.b;
  float pvMWear = dot( pvRw, pvTrAmt[3] ) + pvPb.r;
  float pvMWet = dot( pvRw, pvTrAmt[4] ) + pvPb.g;
  float pvMSoot = dot( pvRw, pvTrAmt[5] ) + pvPb.b;
  pvTrDust = pvTrCov( pvMDust, mix( pvN2, pvN1, 0.4 ) );
  pvTrMud = pvTrCov( pvMMud, pvN1 );
  pvTrBlood = pvTrCov( pvMBlood, pvN3 );
  pvTrWear = pvTrCov( pvMWear, pvN2 );
  pvTrWet = smoothstep( 0.0, 0.2, pvMWet * 1.2 - pvN1 * 0.3 );
  pvTrSoot = pvTrCov( pvMSoot, mix( pvN1, pvN2, 0.5 ) );
  vec3 pvC = diffuseColor.rgb;
  if ( pvTrK.x > 0.5 ) {
    // garments: abrasion fades the dye, strong wear tears holes with a frayed, lighter rim
    float pvHole = pvMWear * 0.9 - 0.55 - pvN1 * 0.55 - pvN2 * 0.2;
    if ( pvHole > 0.0 ) discard;
    pvC = mix( pvC, mix( pvC, vec3( 0.8, 0.77, 0.72 ), 0.45 ), pvTrWear * 0.6 );
    pvC = mix( pvC, pvC * 0.5 + vec3( 0.3, 0.28, 0.25 ), smoothstep( -0.07, 0.0, pvHole ) );
  } else {
    // skin: scrapes and bruises
    pvC = mix( pvC, vec3( 0.5, 0.15, 0.12 ), pvTrWear * 0.6 * smoothstep( 0.3, 0.7, pvN3 ) );
  }
  pvC *= mix( 1.0, 0.55, pvTrWet );
  pvC = mix( pvC, vec3( 0.6, 0.56, 0.5 ), pvTrDust * 0.65 );
  pvC = mix( pvC, vec3( 0.16, 0.11, 0.07 ) * ( 0.8 + 0.4 * pvN2 ), pvTrMud * 0.9 );
  pvC = mix( pvC, vec3( 0.3, 0.015, 0.02 ) * ( 0.7 + 0.5 * pvN2 ), pvTrBlood * 0.92 );
  pvC = mix( pvC, vec3( 0.045, 0.04, 0.038 ), pvTrSoot * 0.85 );
  diffuseColor.rgb = pvC;
}
`;

const ROUGH = /* glsl */`
roughnessFactor = mix( roughnessFactor, 0.97, max( pvTrDust, pvTrSoot ) * 0.8 );
roughnessFactor = mix( roughnessFactor, 0.55, pvTrMud * 0.6 );
roughnessFactor = mix( roughnessFactor, 0.3, pvTrBlood * 0.7 );
roughnessFactor = mix( roughnessFactor, 0.2, pvTrWet * 0.85 );
`;

const _warned = new Set();
function patch(src, find, repl, tag) {
  if (!src.includes(find)) {
    if (!_warned.has(tag)) { _warned.add(tag); console.warn(`[traces] shader patch "${tag}" not applied`); }
    return src;
  }
  return src.replace(find, repl);
}

/** materials.specHooks entry: adds the overlay to traced skin / cloth materials (not in 'lines'). */
export function tracesSpecHook(m, spec, style) {
  const set = spec.traces;
  if (!set || !set.isTraceSet || style === 'lines' || !TRACE_KINDS.has(spec.kind)) return;
  const rough = !!m.isMeshStandardMaterial;
  addHook(m, 'pv-traces', (shader) => {
    Object.assign(shader.uniforms, set.uniforms);
    shader.vertexShader = VERT_PARS + patch(shader.vertexShader, '#include <begin_vertex>',
      '#include <begin_vertex>\n vPvTrUv = pvTrK.x > 0.5 ? uv1 : uv; vPvTrP = position; vPvTrR = pvTrR;', 'traces-vert');
    let fs = FRAG_PARS + shader.fragmentShader;
    fs = patch(fs, '#include <alphamap_fragment>', FRAG + '#include <alphamap_fragment>', 'traces-frag');
    if (rough) fs = patch(fs, '#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + ROUGH, 'traces-rough');
    shader.fragmentShader = fs;
  });
}

const BLACK = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
BLACK.needsUpdate = true;
let _uid = 1;

/**
 * Per-mesh trace state (uniforms shared with the material). `cloth`: garments read uv1 and
 * can tear. Painted masks are created on demand (setPaint).
 */
export class TraceSet {
  constructor(cloth) {
    this.isTraceSet = true;
    this.id = _uid++;
    this.cloth = !!cloth;
    this.uniforms = {
      pvTrA: { value: BLACK },
      pvTrB: { value: BLACK },
      pvTrAmt: { value: Array.from({ length: 6 }, () => new THREE.Vector4()) },
      pvTrK: { value: new THREE.Vector4(cloth ? 1 : 0, 0, (this.id * 7.31) % 13, 0) },
    };
    this.texA = null; this.texB = null;
  }

  /** amounts: Array(6) of [legs, arms, head, torso]; painted: masks bound */
  setAmounts(amounts, painted) {
    const A = this.uniforms.pvTrAmt.value;
    let any = false;
    for (let t = 0; t < 6; t++) {
      const a = amounts?.[t] || [0, 0, 0, 0];
      A[t].set(a[0] || 0, a[1] || 0, a[2] || 0, a[3] || 0);
      if (a.some((x) => x > 0)) any = true;
    }
    const K = this.uniforms.pvTrK.value;
    K.y = painted && this.texA ? 1 : 0;
    K.w = any || K.y ? 1 : 0;
  }

  /** Binds painted canvases (A, B) as textures, or unbinds with null. */
  setPaint(canvA, canvB) {
    if (!canvA) {
      this.texA?.dispose(); this.texB?.dispose();
      this.texA = this.texB = null;
      this.uniforms.pvTrA.value = BLACK; this.uniforms.pvTrB.value = BLACK;
      return;
    }
    if (!this.texA || this.texA.image !== canvA) {
      this.texA?.dispose(); this.texB?.dispose();
      const mk = (c) => {
        const t = new THREE.CanvasTexture(c);
        t.flipY = false; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.colorSpace = THREE.NoColorSpace;
        return t;
      };
      this.texA = mk(canvA); this.texB = mk(canvB);
      this.uniforms.pvTrA.value = this.texA; this.uniforms.pvTrB.value = this.texB;
    } else { this.texA.needsUpdate = true; this.texB.needsUpdate = true; }
  }

  dispose() { this.setPaint(null); }
}
