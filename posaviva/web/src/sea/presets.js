// Sea landscape presets (group "Mare" of Paesaggi): open sea, the deck of a sailing
// ship, a rowboat, the sea floor. Same contract as landscapes/presets/*.js (pure
// builders over the Gen context); they add `g.ocean` (the Gerstner sea of the
// environment layer, see ocean.js) and a sea floor as terrain. The sea state
// (calmo / mosso / tempesta) is g.spec.sea (resolved by landscapes/presets/index.js).
import { makeNoise2 } from '../landscapes/rand.js';
import { makeWaves } from './waves.js';
import { shipHalfW, rowboatHalfW } from './types.js';

const PI = Math.PI;
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const hex = (h, out) => { const n = parseInt(h.slice(1), 16); out[0] = ((n >> 16) & 255) / 255; out[1] = ((n >> 8) & 255) / 255; out[2] = (n & 255) / 255; return out; };
const mix = (a, b, t, out) => { for (let i = 0; i < 3; i++) out[i] = a[i] + (b[i] - a[i]) * t; return out; };
const _a = [0, 0, 0], _b = [0, 0, 0];

/** Sea floor (local frame): depth near the stage, distant islands / coast rising above the water. */
function seabed(g, { depth = 16, islands = 0, coast = null, level = 0 } = {}) {
  const n = makeNoise2(g.rng.seedInt());
  const isl = [];
  for (let i = 0; i < islands; i++) {
    const a = -PI / 2 + g.rng.range(-1.1, 1.1), r = g.rng.range(260, 700);
    isl.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, R: g.rng.range(60, 160), H: g.rng.range(18, 70) });
  }
  const height = (x, z) => {
    let h = level - depth - 4 * ss(30, 200, Math.hypot(x, z)) + n.fbm(x / 40, z / 40, 3) * 1.5;
    for (const o of isl) { const d = Math.hypot(x - o.x, z - o.z) / o.R; if (d < 1.6) h = Math.max(h, level - 3 + o.H * Math.pow(Math.max(0, 1 - d * d / 1.7), 1.3) * (0.75 + 0.25 * n(x / 30, z / 30))); }
    if (coast) { const d = -z - coast.z; if (d > -40) h = Math.max(h, level - 4 + coast.H * ss(-30, 60, d + n(x / 50, 0) * 25) * (0.8 + 0.2 * n.fbm(x / 25, z / 25, 3))); }
    return h;
  };
  const sand = hex('#b8a77f', [0, 0, 0]), deep = hex('#5f6f62', [0, 0, 0]), rock = hex('#6f6a60', [0, 0, 0]), green = hex('#5f7a3c', [0, 0, 0]);
  const color = (x, z, h, slope, rgb) => {
    if (h > level + 1.5) { mix(rock, green, ss(0.45, 0.2, slope) * ss(level + 3, level + 12, h), rgb); return; }
    mix(sand, deep, ss(level - 2, level - 14, h), rgb);
    if (slope > 0.35) mix(rgb, rock, ss(0.35, 0.6, slope), rgb);
  };
  g.terrain = { height, color, roughness: 0.95 };
  g.flatStage = false;
}

/** Common ocean description. */
function ocean(g, o = {}) {
  g.ocean = { state: g.spec.sea || 'calmo', seed: g.rng.seedInt(), wind: g.rng.range(-PI, PI), level: 0, ground: 'surface', calm: [], holes: [], ...o };
  g.fogScale = (g.fogScale || 1) * (g.ocean.state === 'tempesta' ? 1.8 : 1.25);
  return g.ocean;
}
/** A local copy of the wave field (to float the generated objects on it). */
const field = (g) => makeWaves({ state: g.ocean.state, seed: g.ocean.seed, wind: g.ocean.wind, calm: g.ocean.calm });
/** Puts a floating object on the waves: y at the waterline, tilt from the local normal. */
function floatAdd(g, F, type, { pos, yaw = 0, draft = 0, params, color, r = 0 }) {
  const [x, z] = pos;
  const n = F.normal(x, z);
  return g.add(type, { pos, yaw, y: g.ocean.level + F.height(x, z) - draft, params, color, r, tilt: [n[0] * 0.8, n[2] * 0.8] });
}

const dist = (g, rMin, rMax, arc = 70) => { const a = -PI / 2 + g.rng.range(-arc, arc) * (PI / 180), r = g.rng.range(rMin, rMax); return [Math.cos(a) * r, Math.sin(a) * r]; };

// thumbnails (2D canvas, 160 x 112)
const P = {
  sky(c, top, bot, y) { const gr = c.createLinearGradient(0, 0, 0, y); gr.addColorStop(0, top); gr.addColorStop(1, bot); c.fillStyle = gr; c.fillRect(0, 0, 160, y + 1); },
  sea(c, y, col, crest = '#bfe3ea', n = 6) { c.fillStyle = col; c.fillRect(0, y, 160, 112 - y); c.strokeStyle = crest; c.lineWidth = 1.2; for (let i = 0; i < n; i++) { const yy = y + 6 + i * ((112 - y) / n); c.beginPath(); for (let x = 0; x <= 160; x += 8) c.lineTo(x, yy + Math.sin(x / 9 + i) * (1 + i * 0.4)); c.stroke(); } },
  head(c, x, y) { c.fillStyle = '#2b2b2b'; c.beginPath(); c.arc(x, y, 3.2, 0, PI * 2); c.fill(); c.fillRect(x - 5, y + 3, 10, 2); },
};
const paintOpen = (c) => { P.sky(c, '#7fb3e0', '#e4eff6', 56); P.sea(c, 56, '#2f7f99'); c.fillStyle = '#f2f1ec'; c.beginPath(); c.moveTo(122, 54); c.lineTo(122, 36); c.lineTo(132, 54); c.fill(); P.head(c, 70, 84); P.head(c, 90, 88); };
const paintShip = (c) => { P.sky(c, '#86a9c9', '#e9eef2', 70); P.sea(c, 70, '#2c6a80', '#d6eaf0', 3); c.fillStyle = '#8a6142'; c.fillRect(0, 86, 160, 26); c.fillStyle = '#3b281b'; c.fillRect(0, 74, 160, 12); for (let x = 4; x < 160; x += 12) c.fillRect(x, 66, 3, 10); c.fillRect(0, 64, 160, 3); c.fillStyle = '#4a3322'; c.fillRect(78, 4, 5, 82); c.fillStyle = '#ece4cf'; c.beginPath(); c.moveTo(56, 14); c.quadraticCurveTo(80, 22, 106, 14); c.lineTo(104, 40); c.quadraticCurveTo(80, 48, 58, 40); c.fill(); c.beginPath(); c.moveTo(58, 44); c.quadraticCurveTo(80, 52, 104, 44); c.lineTo(102, 62); c.quadraticCurveTo(80, 68, 60, 62); c.fill(); c.strokeStyle = '#5a4630'; c.lineWidth = 0.8; for (const x of [10, 30, 130, 150]) { c.beginPath(); c.moveTo(80, 10); c.lineTo(x, 66); c.stroke(); } c.strokeStyle = '#6b4a2f'; c.lineWidth = 2; c.beginPath(); c.arc(36, 84, 9, 0, PI * 2); c.stroke(); };
const paintBoat = (c) => { P.sky(c, '#f2b880', '#f7e3c8', 52); P.sea(c, 52, '#3b7d92', '#f6d9b5'); c.fillStyle = '#2f5a8a'; c.beginPath(); c.moveTo(36, 78); c.quadraticCurveTo(80, 98, 128, 76); c.lineTo(122, 88); c.quadraticCurveTo(80, 104, 42, 90); c.fill(); c.strokeStyle = '#c49a6c'; c.lineWidth = 2; c.beginPath(); c.moveTo(60, 84); c.lineTo(20, 100); c.moveTo(100, 84); c.lineTo(146, 100); c.stroke(); P.head(c, 80, 72); };
const paintUnder = (c) => { const gr = c.createLinearGradient(0, 0, 0, 112); gr.addColorStop(0, '#4fb3c9'); gr.addColorStop(1, '#0d3f55'); c.fillStyle = gr; c.fillRect(0, 0, 160, 112); c.fillStyle = 'rgba(255,255,255,0.18)'; for (const x of [30, 70, 120]) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x + 14, 0); c.lineTo(x + 34, 112); c.lineTo(x + 8, 112); c.fill(); } c.fillStyle = '#c9b98f'; c.beginPath(); c.moveTo(0, 96); c.quadraticCurveTo(80, 86, 160, 98); c.lineTo(160, 112); c.lineTo(0, 112); c.fill(); c.strokeStyle = '#5b6b2a'; c.lineWidth = 3; for (const x of [16, 142, 150]) { c.beginPath(); c.moveTo(x, 104); c.quadraticCurveTo(x + 8, 70, x - 2, 30); c.stroke(); } c.fillStyle = '#e0745a'; c.beginPath(); c.arc(40, 96, 7, PI, 0); c.fill(); c.fillStyle = 'rgba(255,255,255,0.8)'; for (let i = 0; i < 6; i++) { c.beginPath(); c.arc(84 + Math.sin(i) * 3, 70 - i * 9, 1.6, 0, PI * 2); c.fill(); } P.head(c, 80, 80); };

const SEA_WEATHERS = { sereno: 5, nuvoloso: 2.4, pioggia: 0.9, neve: 0.03, nebbia: 0.7 };
const SEA_SEASONS = { primavera: 1, estate: 2.5, autunno: 1, inverno: 0.4 };

export const SEA_PRESETS = [
  {
    id: 'mare_aperto', label: 'Mare aperto', group: 'mare', variants: 2,
    tags: ['mare', 'aperto', 'oceano', 'onde', 'nuotare', 'nuoto', 'largo', 'naufrago', 'naufragio', 'acqua', 'galleggiare'],
    thumb: { sky: ['#7fb3e0', '#e4eff6'], ground: '#2f7f99', sil: 'beach', water: '#2f7f99' }, paint: paintOpen,
    weathers: SEA_WEATHERS, seasons: SEA_SEASONS,
    build(g) {
      const v = g.spec.variant;
      seabed(g, { depth: 18, islands: v === 1 ? g.rng.int(1, 3) : 0 });
      ocean(g);
      const F = field(g);
      if (g.rng.chance(0.65) || g.want('salvagente')) floatAdd(g, F, 'sea_salvagente', { pos: [g.rng.sign() * g.rng.range(1.8, 3), g.rng.range(-3, 0.5)], draft: 0.11 });
      if (g.rng.chance(0.5) || g.want('barca', 'barche')) floatAdd(g, F, 'sea_barca', { pos: [g.rng.sign() * g.rng.range(5, 9), -g.rng.range(5, 12)], yaw: g.rng.range(-PI, PI), draft: 0.12, color: g.rng.pick(['#2f5a8a', '#b3261e', '#f2f1ec', '#2f8a5a']) });
      if (g.rng.chance(0.45) || g.want('barile')) floatAdd(g, F, 'sea_barile', { pos: [g.rng.sign() * g.rng.range(3, 6), -g.rng.range(2, 8)], yaw: g.rng.range(-PI, PI), draft: 0.42, params: { height: 0.9 } });
      for (let i = 0; i < g.rng.int(1, 3); i++) { const [x, z] = dist(g, 70, 260); g.add('ls_barca', { pos: [x, z], yaw: g.rng.range(-PI, PI), y: 0, terrain: false, params: { kind: 'vela', length: g.rng.range(7, 13) }, color: '#f2f1ec' }); }
      if (g.rng.chance(0.35) || g.want('delfini', 'delfino', 'animali')) for (let i = 0; i < g.rng.int(1, 3); i++) { const [x, z] = dist(g, 9, 18, 50); g.animal('delfino', { pos: [x, z], y: F.height(x, z) - 0.35, r: 1.5 }); }
      if (g.want('squalo', 'squali')) { const [x, z] = dist(g, 8, 14, 60); g.animal('squalo', { pos: [x, z], y: F.height(x, z) - 1.2, r: 2 }); }
      g.view = { el: 6, focal: 30 };
    },
  },
  {
    id: 'veliero', label: 'Ponte del veliero', group: 'mare', variants: 2,
    tags: ['nave', 'veliero', 'ponte', 'vele', 'pirati', 'pirata', 'galeone', 'timone', 'capitano', 'albero', 'sartiame', 'navigare', 'bordo'],
    thumb: { sky: ['#86a9c9', '#e9eef2'], ground: '#8a6142', sil: 'beach', water: '#2c6a80' }, paint: paintShip,
    weathers: SEA_WEATHERS, seasons: SEA_SEASONS,
    build(g) {
      const L = 30, B = Math.max(5.5, L * 0.27), cx = 2;
      seabed(g, { depth: 22, islands: g.spec.variant === 1 ? g.rng.int(1, 2) : 0 });
      // the deck is the stage (y = 0); the sea 2.4 m below, calm along the hull, hidden inside it
      const level = -2.4;
      ocean(g, { level, calm: [{ x: cx, z: 0, hx: L / 2 + 1, hz: B / 2 + 0.6, k: 0.3, edge: 10 }], holes: [{ x: cx, z: 0, hx: L / 2 - 0.3, hz: B / 2 - 0.15 }] });
      g.seaLevel = level;
      g.add('sea_veliero', { pos: [cx, 0], y: 0, terrain: false, params: { length: L, masts: 3, sails: g.spec.sea === 'tempesta' ? 'raccolte' : 'spiegate', seed: g.rng.seedInt() } });
      g.occupyRect(cx, 0, L / 2, B / 2);
      // walkable deck (heightAt): rectangles inside the hull outline
      for (let i = 0; i < 10; i++) {
        const t0 = i / 10, t1 = (i + 1) / 10, w = Math.min(shipHalfW(B, t0), shipHalfW(B, t1)) - 0.12;
        if (w > 0.3) g.decks.push({ x: cx - L / 2 + ((t0 + t1) / 2) * L, z: 0, hx: L / 20, hz: w, yaw: 0, y: 0 });
      }
      // the helm near the stern, facing the bow; barrels, ropes, a life ring on deck
      g.add('sea_timone', { pos: [cx - L * 0.36, 0], yaw: -PI / 2, y: 0, terrain: false, params: { turn: g.rng.range(-20, 20) } });
      const deckSpot = (t, side) => [cx - L / 2 + t * L, side * (shipHalfW(B, t) - 0.75)];
      for (let i = 0; i < 4; i++) { const p = deckSpot(g.rng.range(0.25, 0.7), g.rng.sign()); if (Math.hypot(p[0], p[1]) > 2.4) g.add('sea_barile', { pos: p, y: 0, terrain: false, yaw: g.rng.range(-PI, PI), params: { height: g.rng.range(0.8, 1) } }); }
      for (let i = 0; i < 3; i++) { const p = deckSpot(g.rng.range(0.15, 0.75), g.rng.sign()); if (Math.hypot(p[0], p[1]) > 2) g.add('sea_cima', { pos: [p[0], p[1] * 0.85], y: 0, terrain: false, params: { turns: g.rng.int(5, 9) } }); }
      g.add('sea_salvagente', { pos: [cx - L * 0.2, (shipHalfW(B, 0.3) - 0.6)], y: 0, terrain: false, yaw: 0 });
      const F = field(g);
      for (let i = 0; i < g.rng.int(0, 2); i++) { const [x, z] = dist(g, 90, 300); g.add('ls_barca', { pos: [x, z], yaw: g.rng.range(-PI, PI), y: level + F.height(x, z), terrain: false, params: { kind: 'vela', length: g.rng.range(9, 14) }, color: '#f2f1ec' }); }
      g.view = { el: 8, focal: 26 };
    },
  },
  {
    id: 'barca_remi', label: 'Barca a remi', group: 'mare', variants: 2,
    tags: ['barca', 'remi', 'remare', 'scialuppa', 'canotto', 'mare', 'naufraghi', 'pescatore', 'costa', 'scogliera'],
    thumb: { sky: ['#f2b880', '#f7e3c8'], ground: '#3b7d92', sil: 'beach', water: '#3b7d92' }, paint: paintBoat,
    weathers: SEA_WEATHERS, seasons: SEA_SEASONS,
    build(g) {
      const v = g.spec.variant, L = 4.2, B = L * 0.36;
      seabed(g, { depth: 9, coast: v === 1 ? { z: g.rng.range(90, 160), H: g.rng.range(25, 60) } : null, islands: v === 0 ? g.rng.int(0, 2) : 0 });
      const level = 0.12;
      ocean(g, { level, calm: [{ x: 0, z: 0, hx: L / 2 + 0.8, hz: B / 2 + 0.6, k: 0.2, edge: 6 }], holes: [{ x: 0, z: 0, hx: L / 2 - 0.06, hz: B / 2 - 0.08 }] });
      g.add('sea_barca', { pos: [0, 0], y: 0, terrain: false, params: { length: L, oars: 'acqua' }, color: g.rng.pick(['#2f5a8a', '#b3261e', '#f2f1ec', '#2f8a5a', '#d8a23a']) });
      for (let i = 0; i < 4; i++) { const t0 = 0.1 + i * 0.2, t1 = t0 + 0.2; g.decks.push({ x: -L / 2 + (t0 + 0.1) * L, z: 0, hx: L * 0.1, hz: Math.min(rowboatHalfW(B, t0), rowboatHalfW(B, t1)) - 0.08, yaw: 0, y: 0 }); }
      g.occupyRect(0, 0, L / 2 + 0.3, B / 2 + 2.2);
      const F = field(g);
      if (g.rng.chance(0.5)) floatAdd(g, F, 'sea_salvagente', { pos: [g.rng.sign() * g.rng.range(3, 5), -g.rng.range(2, 6)], draft: 0.11 });
      for (let i = 0; i < g.rng.int(0, 2); i++) { const [x, z] = dist(g, 60, 220); g.add('ls_barca', { pos: [x, z], yaw: g.rng.range(-PI, PI), y: level + F.height(x, z), terrain: false, params: { kind: g.rng.pick(['vela', 'pesca']), length: g.rng.range(6, 11) }, color: '#f2f1ec' }); }
      g.view = { el: 12, focal: 30 };
    },
  },
  {
    id: 'sottacqua', label: 'Fondale (sott’acqua)', group: 'mare', variants: 2,
    tags: ['sott\'acqua', 'sottacqua', 'subacqueo', 'fondale', 'fondo', 'immersione', 'sub', 'coralli', 'corallo', 'barriera', 'alghe', 'pesci', 'abissi', 'nuotare', 'sirena'],
    thumb: { sky: ['#4fb3c9', '#0d3f55'], ground: '#c9b98f', sil: 'beach', water: '#13607a' }, paint: paintUnder,
    weathers: { sereno: 6, nuvoloso: 2, pioggia: 0.3, neve: 0, nebbia: 0.2 }, seasons: SEA_SEASONS, times: { alba: 0.5, mattino: 3, mezzogiorno: 3, tramonto: 1, sera: 0.4, notte: 0.4 },
    build(g) {
      const v = g.spec.variant, level = g.rng.range(6, 9);
      const n = makeNoise2(g.rng.seedInt());
      const height = (x, z) => {
        const r = Math.hypot(x, z);
        return n.fbm(x / 9, z / 9, 3) * 0.35 * ss(3, 9, r) - 5 * ss(25, 90, -z + r * 0.3) + Math.max(0, n.ridged(x / 14, z / 14, 3) - 0.55) * 6 * ss(8, 20, r) + Math.sin(x * 1.7 + n(x / 6, z / 6) * 3) * 0.03;
      };
      const sand = hex('#c9b98f', [0, 0, 0]), dark = hex('#7d8676', [0, 0, 0]), rock = hex('#7a756b', [0, 0, 0]);
      g.terrain = { height, roughness: 0.95, color: (x, z, h, slope, rgb) => { mix(sand, dark, ss(-0.5, -6, h), rgb); if (slope > 0.25) mix(rgb, rock, ss(0.25, 0.5, slope), rgb); } };
      ocean(g, { level, ground: 'seabed', state: g.spec.sea === 'tempesta' ? 'mosso' : g.spec.sea || 'calmo', seabed: height });
      // kelp, corals, rocks around the stage; an anchor or a barrel on the sand
      for (let i = 0; i < g.n(14, 6); i++) g.tryAdd('sea_alga', { r: 0.8, params: { height: g.rng.range(1.5, Math.min(level - 0.5, 7)), count: g.rng.int(3, 8), seed: g.rng.seedInt() } }, () => g.around(3, 22, 170), 8);
      for (let i = 0; i < g.n(12, 5); i++) g.tryAdd('sea_corallo', { r: 0.7, color: g.rng.pick(['#e0745a', '#f2a65a', '#d65a8a', '#9b6bd1', '#f2d06b', '#5ac2b0']), params: { kind: g.rng.pick(['ramificato', 'ramificato', 'ventaglio', 'cervello']), size: g.rng.range(0.4, 1.3), seed: g.rng.seedInt() } }, () => g.around(2.6, 16, 170), 8);
      for (let i = 0; i < g.n(6, 2); i++) g.tryAdd('es_roccia', { r: 1.3, sink: 0.15, params: { size: g.rng.range(0.6, 2.4), shape: g.rng.pick(['masso', 'masso', 'lastra', 'appuntita']), count: g.rng.int(1, 4), moss: true, seed: g.rng.seedInt() } }, () => g.around(4, 24, 170), 8);
      if (v === 1 || g.want('ancora')) g.tryAdd('sea_ancora', { r: 1.2, params: { size: g.rng.range(0.9, 1.6) }, yaw: g.rng.range(-PI, PI) }, () => g.around(3, 8, 90), 8);
      if (g.rng.chance(0.4)) g.tryAdd('sea_barile', { r: 0.6, params: { height: 0.9 }, yaw: g.rng.range(-PI, PI) }, () => g.around(3, 9, 120), 8);
      const fauna = ['tartaruga', 'delfino', 'squalo'];
      if (g.rng.chance(0.6) || g.want('animali', 'pesci', 'tartaruga', 'squalo', 'delfino')) for (let i = 0; i < g.rng.int(1, 2); i++) { const sp = g.want('squalo') ? 'squalo' : g.want('delfino') ? 'delfino' : g.rng.pick(fauna); const [x, z] = g.around(6, 14, 110).slice(0, 2); g.animal(sp, { pos: [x, z], y: g.rng.range(1.2, Math.max(1.5, level - 2)), r: 1.5 }); }
      g.view = { el: 6, focal: 28 };
    },
  },
];
