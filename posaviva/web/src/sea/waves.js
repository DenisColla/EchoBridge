// Gerstner wave field of the sea (Mare): a sum of trochoidal waves frozen in time
// (a still frame, like the rain and snow of the landscapes: the renderer draws on
// demand). Deterministic from (state, seed, wind): the same sea comes back on undo,
// on scene load and in every shot of a sequence. Pure math, no THREE objects.
//
//   makeWaves({state, seed, wind, calm}) -> field
//   field.displace(x, z, out[3])  displaced surface point of the grid point (x, z)
//   field.height(x, z)            surface height at the world position (x, z) (inverted)
//   field.normal(x, z, out[3])    surface normal at (x, z)
//   field.foam(x, z)              0..1 crest foam (Jacobian folding + height)
// Coordinates are the local frame of the ocean (y = 0 is the mean water level).

/** Sea states (Calmo / Mosso / Tempesta): wavelengths (m), heights (m), global steepness, foam. */
export const SEA_STATES = [
  { id: 'calmo', label: 'Calmo', L: [21, 12.5, 7.2, 3.6, 1.9], A: [0.11, 0.065, 0.035, 0.014, 0.006], Q: 0.32, spread: 0.55, foam: [0.02, 0.0], ripple: 0.22 },
  { id: 'mosso', label: 'Mosso', L: [34, 19, 11, 6, 3.3, 1.8], A: [0.5, 0.28, 0.15, 0.07, 0.03, 0.012], Q: 0.62, spread: 0.7, foam: [0.6, 0.18], ripple: 0.42 },
  { id: 'tempesta', label: 'Tempesta', L: [66, 37, 21, 12, 6.5, 3.6, 2], A: [1.7, 0.95, 0.48, 0.24, 0.11, 0.05, 0.02], Q: 0.86, spread: 0.85, foam: [0.84, 0.42], ripple: 0.7 },
];
export const SEA_BY_ID = new Map(SEA_STATES.map((s) => [s.id, s]));
export const SEA_IDS = SEA_STATES.map((s) => s.id);

/** Italian words -> sea state id (voice, place text). */
const SYN = { calmo: 'calmo', calma: 'calmo', piatto: 'calmo', liscio: 'calmo', tranquillo: 'calmo', bonaccia: 'calmo', mosso: 'mosso', agitato: 'mosso', onde: 'mosso', ondoso: 'mosso', vento: 'mosso', tempesta: 'tempesta', burrasca: 'tempesta', tempestoso: 'tempesta', uragano: 'tempesta', mareggiata: 'tempesta', forza: 'tempesta' };
export function canonSea(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  if (SEA_BY_ID.has(s)) return s;
  if (SYN[s]) return SYN[s];
  for (const w of s.split(/[\s,.;]+/)) if (SYN[w]) return SYN[w];
  return null;
}

/** Small deterministic PRNG (mulberry32). */
function prng(seed) {
  let a = (seed >>> 0) || 1;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * o: {state: 'calmo'|'mosso'|'tempesta', seed, wind (radians, direction the waves travel),
 *     calm: [{x, z, hx, hz, yaw, k}] zones where the waves fade to k (boats at the stage)}
 */
export function makeWaves(o = {}) {
  const S = SEA_BY_ID.get(o.state) || SEA_BY_ID.get('calmo');
  const rnd = prng((o.seed || 1) ^ 0x5ea5ea);
  const wind = o.wind ?? rnd() * Math.PI * 2;
  const N = S.L.length;
  const W = [];
  for (let i = 0; i < N; i++) {
    const a = wind + (rnd() - 0.5) * 2 * S.spread * (0.4 + i / N);
    const k = (2 * Math.PI) / S.L[i], A = S.A[i];
    // steepness share: sum(Q_i k_i A_i) = S.Q < 1 (no loops)
    const q = S.Q / (k * A * N);
    W.push({ dx: Math.cos(a), dz: Math.sin(a), k, A, q, ph: rnd() * Math.PI * 2 });
  }
  const calm = (o.calm || []).map((c) => ({ ...c, c: Math.cos(c.yaw || 0), s: Math.sin(c.yaw || 0) }));
  /** Wave amplitude factor at (x, z): 1 in the open sea, c.k inside a calm zone (soft 3 m edge). */
  const fade = (x, z) => {
    let f = 1;
    for (const c of calm) {
      const dx = x - c.x, dz = z - c.z, lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
      const d = Math.max(Math.abs(lx) - c.hx, Math.abs(lz) - c.hz);
      f = Math.min(f, c.k + (1 - c.k) * ss(0, c.edge ?? 3, d));
    }
    return f;
  };
  const amp = S.A.reduce((a, b) => a + b, 0);

  function displace(x, z, out) {
    const f = fade(x, z);
    let px = x, py = 0, pz = z;
    for (const w of W) {
      const th = w.k * (w.dx * x + w.dz * z) + w.ph, c = Math.cos(th), s = Math.sin(th), qa = w.q * w.A * f;
      px += qa * w.dx * c; pz += qa * w.dz * c; py += w.A * f * s;
    }
    out[0] = px; out[1] = py; out[2] = pz;
    return out;
  }
  const _d = [0, 0, 0];
  /** Height at a world position: the grid point that lands there (2 fixed-point steps). */
  function height(x, z) {
    let gx = x, gz = z;
    for (let i = 0; i < 3; i++) { displace(gx, gz, _d); gx += x - _d[0]; gz += z - _d[2]; }
    return displace(gx, gz, _d)[1];
  }
  function normal(x, z, out = [0, 1, 0]) {
    const f = fade(x, z);
    let nx = 0, ny = 1, nz = 0;
    for (const w of W) {
      const th = w.k * (w.dx * x + w.dz * z) + w.ph, c = Math.cos(th), s = Math.sin(th), ka = w.k * w.A * f;
      nx -= w.dx * ka * c; nz -= w.dz * ka * c; ny -= w.q * ka * s;
    }
    const l = Math.hypot(nx, ny, nz) || 1;
    out[0] = nx / l; out[1] = ny / l; out[2] = nz / l;
    return out;
  }
  /** Crest foam from the folding of the surface (Jacobian) and the height (grid point). */
  function foam(x, z) {
    if (S.foam[0] <= 0.05) return 0;
    const f = fade(x, z);
    let jxx = 1, jzz = 1, jxz = 0, y = 0;
    for (const w of W) {
      const th = w.k * (w.dx * x + w.dz * z) + w.ph, s = Math.sin(th), qka = w.q * w.k * w.A * f * s;
      jxx -= qka * w.dx * w.dx; jzz -= qka * w.dz * w.dz; jxz -= qka * w.dx * w.dz;
      y += w.A * f * s;
    }
    const det = jxx * jzz - jxz * jxz;
    return Math.min(1, ss(1 - S.foam[0] * 0.75, 0.15, det) * 1.2 + ss(0.35, 0.9, y / amp) * S.foam[1]);
  }
  return { state: S.id, S, wind, waves: W, amp, displace, height, normal, foam, fade };
}
