// Ocean of the sea landscapes (Mare): a Gerstner surface on a polar grid around the
// landscape anchor (dense near the characters, coarse to the horizon), vertex-coloured
// (deep water, lighter crests, foam), cheap reflections (low roughness + ripple normal
// map, managed material kind 'ground': every render style), and the underwater look
// ("Sott'acqua") switched on when the camera dips below the surface: blue fog and
// background, an underside of the surface, caustics on the sea floor, a few light shafts,
// suspended particles and bubbles, a cool fill light. Everything is rebuilt from the
// landscape description (no state of its own); the environment layer owns it
// (landscapes/env/index.js) and app.sea reads it.
import * as THREE from 'three';
import { makeWaves } from './waves.js';
import { waterNormal, flakeSprite } from '../landscapes/env/textures.js';

const _c = new THREE.Color(), _c2 = new THREE.Color(), _v = new THREE.Vector3();
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Ring radii of the grid: fine near the stage, geometric growth to the horizon. */
function rings(outerR, fine) {
  const r = [0];
  let x = fine, step = fine;
  while (x < outerR) { r.push(x); step = Math.max(fine, x * 0.055); x += step; }
  r.push(outerR);
  return r;
}

// ------------------------------------------------------------------ textures (cached)
const _tex = new Map();
function canvasTex(key, S, Hh, paint, wrap = true) {
  if (_tex.has(key)) return _tex.get(key);
  const c = document.createElement('canvas');
  c.width = S; c.height = Hh;
  paint(c.getContext('2d'), S, Hh);
  const t = new THREE.CanvasTexture(c);
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  _tex.set(key, t);
  return t;
}
/** Caustics: bright network of a tileable Voronoi (F2 - F1 close to 0). */
export function causticsTexture() {
  return canvasTex('caustics', 256, 256, (g, S) => {
    const n = 9, pts = [];
    let a = 1234567;
    const r = () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pts.push([(i + 0.15 + r() * 0.7) / n, (j + 0.15 + r() * 0.7) / n]);
    const img = g.createImageData(S, S), d = img.data;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      let f1 = 9, f2 = 9;
      const ci = Math.floor(u * n), cj = Math.floor(v * n);
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = (ci + di + n) % n, jj = (cj + dj + n) % n, p = pts[jj * n + ii];
        const px = p[0] + Math.floor((ci + di) / n), py = p[1] + Math.floor((cj + dj) / n);
        const dx = u - px, dy = v - py, q = dx * dx + dy * dy;
        if (q < f1) { f2 = f1; f1 = q; } else if (q < f2) f2 = q;
      }
      const e = Math.sqrt(f2) - Math.sqrt(f1);
      const k = Math.pow(1 - ss(0, 0.045, e), 2.2);
      const o = (y * S + x) * 4;
      d[o] = d[o + 1] = d[o + 2] = Math.round(255 * k); d[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  });
}
/** Light shaft: bright at the top, fading down, soft sides. */
function shaftTexture() {
  return canvasTex('shaft', 64, 256, (g, W, H) => {
    const img = g.createImageData(W, H), d = img.data;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = y / H, u = x / W;
      const k = Math.pow(1 - v, 1.6) * Math.pow(Math.sin(Math.PI * u), 2.5);
      const o = (y * W + x) * 4;
      d[o] = d[o + 1] = d[o + 2] = Math.round(255 * k); d[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, false);
}
/** Bubble: thin bright rim, small highlight, clear centre. */
function bubbleTexture() {
  return canvasTex('bubble', 64, 64, (g, S) => {
    const gr = g.createRadialGradient(S / 2, S / 2, S * 0.2, S / 2, S / 2, S / 2);
    gr.addColorStop(0, 'rgba(255,255,255,0.05)'); gr.addColorStop(0.72, 'rgba(255,255,255,0.25)'); gr.addColorStop(0.88, 'rgba(255,255,255,0.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.arc(S * 0.38, S * 0.36, S * 0.08, 0, Math.PI * 2); g.fill();
  }, false);
}

// ------------------------------------------------------------------ ocean
export class Ocean {
  /**
   * cfg: {state, seed, wind, level (y of the mean surface), calm: [zones], holes: [rects] (local
   * frame: the surface sinks there, inside a hull), ground: 'surface'|'seabed', color, night,
   * seabed(x, z) local floor height (for caustics), fine (grid step near the stage)}
   */
  constructor(app, env) {
    this.app = app;
    this.env = env;
    this.group = new THREE.Group();
    this.group.name = 'landscape:ocean';
    this.cfg = null;
    this.field = null;
    this.mesh = null;
    this.under = false;
    this.fx = null;
    this._saved = null;
    this._hook = null;
  }

  get active() { return !!this.cfg; }

  build(cfg, frame) {
    this.dispose();
    this.cfg = cfg;
    this.frame = frame;
    this.level = cfg.level || 0;
    this.field = makeWaves({ state: cfg.state, seed: cfg.seed, wind: cfg.wind, calm: cfg.calm });
    const app = this.app, F = this.field, S = F.S;
    const lowTier = app.quality?.tier === 'low' || app.tier === 'low';
    const R = rings(1500, cfg.fine || (S.id === 'calmo' ? 0.35 : 0.28)), SEG = lowTier ? 128 : 192;
    const NV = 1 + (R.length - 1) * SEG;
    const pos = new Float32Array(NV * 3), nrm = new Float32Array(NV * 3), col = new Float32Array(NV * 3), uv = new Float32Array(NV * 2);
    const holes = (cfg.holes || []).map((h) => ({ ...h, c: Math.cos(h.yaw || 0), s: Math.sin(h.yaw || 0) }));
    const inHole = (x, z) => holes.some((h) => { const dx = x - h.x, dz = z - h.z, lx = dx * h.c - dz * h.s, lz = dx * h.s + dz * h.c; return (lx * lx) / (h.hx * h.hx) + (lz * lz) / (h.hz * h.hz) < 1; });
    // colours: deep water, lighter (subsurface) crests, foam
    const night = !!cfg.night;
    const deep = new THREE.Color(cfg.color || (S.id === 'tempesta' ? '#20363f' : S.id === 'mosso' ? '#174a5e' : '#165a70'));
    if (night) deep.multiplyScalar(0.35);
    const crest = deep.clone().lerp(_c.set(S.id === 'tempesta' ? '#4f7f78' : '#3f98a2'), night ? 0.25 : 0.55);
    const foamC = _c2.set(night ? '#7d8a99' : '#eef4f2');
    const D = [0, 0, 0], N = [0, 1, 0];
    let k = 0;
    const put = (x, z) => {
      const hole = inHole(x, z);
      F.displace(x, z, D);
      pos[k * 3] = D[0]; pos[k * 3 + 1] = hole ? this.level - 1.5 : this.level + D[1]; pos[k * 3 + 2] = D[2];
      F.normal(x, z, N);
      nrm[k * 3] = N[0]; nrm[k * 3 + 1] = N[1]; nrm[k * 3 + 2] = N[2];
      const h = F.amp > 0 ? D[1] / F.amp : 0;
      _v.set(deep.r, deep.g, deep.b);
      const tc = ss(-0.1, 0.8, h) * 0.8;
      let r = deep.r + (crest.r - deep.r) * tc, g = deep.g + (crest.g - deep.g) * tc, b = deep.b + (crest.b - deep.b) * tc;
      const fo = F.foam(x, z) * (1 - ss(120, 400, Math.hypot(x, z)));
      r += (foamC.r - r) * fo; g += (foamC.g - g) * fo; b += (foamC.b - b) * fo;
      col[k * 3] = r; col[k * 3 + 1] = g; col[k * 3 + 2] = b;
      uv[k * 2] = D[0] / 5.5; uv[k * 2 + 1] = D[2] / 5.5;
      k++;
    };
    put(0, 0);
    for (let i = 1; i < R.length; i++) {
      const r = R[i], off = (i % 2) * 0.5;
      for (let j = 0; j < SEG; j++) { const a = ((j + off) / SEG) * Math.PI * 2; put(Math.cos(a) * r, Math.sin(a) * r); }
    }
    const idx = [];
    for (let j = 0; j < SEG; j++) idx.push(0, 1 + ((j + 1) % SEG), 1 + j);
    for (let i = 1; i < R.length - 1; i++) {
      const a0 = 1 + (i - 1) * SEG, b0 = 1 + i * SEG;
      for (let j = 0; j < SEG; j++) {
        const j1 = (j + 1) % SEG;
        if (i % 2) { idx.push(a0 + j, a0 + j1, b0 + j); idx.push(a0 + j1, b0 + j1, b0 + j); }
        else { idx.push(a0 + j, b0 + j1, b0 + j); idx.push(a0 + j, a0 + j1, b0 + j1); }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(NV > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    const mesh = new THREE.Mesh(geo);
    mesh.name = 'landscape:sea';
    mesh.receiveShadow = true;
    mesh.userData.isGround = true;
    mesh.userData.noBounds = true;
    mesh.userData.landscape = 'water';
    mesh.position.set(frame.x, 0, frame.z);
    mesh.rotation.y = frame.yaw;
    app.materials.apply(mesh, { kind: 'ground', color: '#ffffff', vertexColors: true, normalMap: waterNormal(), normalScale: S.ripple, roughness: S.id === 'tempesta' ? 0.16 : 0.06, metalness: 0.04 });
    this.mesh = mesh;
    this.group.add(mesh);
    // underside (seen from below the surface)
    const under = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#5cb6c4', side: THREE.BackSide, fog: true }));
    under.name = 'landscape:sea-under';
    under.userData.isGround = true;
    under.userData.noBounds = true;
    under.userData.landscape = 'water';
    under.position.copy(mesh.position);
    under.rotation.copy(mesh.rotation);
    under.visible = false;
    under.raycast = () => {};
    this.underMesh = under;
    this.group.add(under);
    // cool fill light used underwater (always present: toggling a light would recompile)
    this.fill = new THREE.HemisphereLight('#8fdcef', '#0a2a3a', 0);
    this.fill.name = 'landscape:sea-fill';
    this.group.add(this.fill);
    this._hook = app.addRenderHook(() => { this._check(); return false; });
    this.under = false;
    this._check();
    return this.group;
  }

  /** Local frame <-> world. */
  toLocal(x, z) { const f = this.frame, dx = x - f.x, dz = z - f.z, c = Math.cos(f.yaw), s = Math.sin(f.yaw); return [dx * c - dz * s, dx * s + dz * c]; }

  /** Water surface height at a world position (waves included). */
  heightAt(x, z) {
    if (!this.field) return -Infinity;
    const [lx, lz] = this.toLocal(x, z);
    return this.level + this.field.height(lx, lz);
  }

  /** Surface normal at a world position (world axes). */
  normalAt(x, z, out = new THREE.Vector3()) {
    if (!this.field) return out.set(0, 1, 0);
    const [lx, lz] = this.toLocal(x, z), n = this.field.normal(lx, lz);
    const c = Math.cos(this.frame.yaw), s = Math.sin(this.frame.yaw);
    return out.set(n[0] * c + n[2] * s, n[1], -n[0] * s + n[2] * c).normalize();
  }

  /** Is the world point (x, z) over open water (not inside a hull hole)? */
  overWater(x, z) {
    if (!this.cfg) return false;
    const [lx, lz] = this.toLocal(x, z);
    return !(this.cfg.holes || []).some((h) => { const c = Math.cos(h.yaw || 0), s = Math.sin(h.yaw || 0), dx = lx - h.x, dz = lz - h.z, a = dx * c - dz * s, b = dx * s + dz * c; return (a * a) / (h.hx * h.hx) + (b * b) / (h.hz * h.hz) < 1; });
  }

  // ---------------------------------------------------------------- underwater look
  _check() {
    if (!this.cfg) return;
    const cam = this.app.camera.position;
    const under = cam.y < this.heightAt(cam.x, cam.z) - 0.04;
    if (under !== this.under) this.setUnder(under);
    if (this.under && this.fx) this._faceShafts();
  }

  /** Switches the underwater look (fog, background, sky, effects). */
  setUnder(on) {
    const app = this.app, scene = app.scene;
    this.under = !!on;
    if (on) {
      if (!this._saved) this._saved = { fog: scene.fog, bg: scene.background };
      this._buildFx();
      this.applyStyle();
    } else if (this._saved) {
      scene.fog = this._saved.fog;
      scene.background = this._saved.bg;
      this._saved = null;
    }
    if (this.env.sky?.mesh) this.env.sky.mesh.visible = !on;
    this.underMesh.visible = !!on;
    this.fill.intensity = on ? 1.15 : 0;
    if (this.fx) this.fx.visible = !!on;
    if (!on) this.env.applyStyle?.();
    app.dispatchEvent({ type: 'underwater', on: !!on });
    app.invalidate();
  }

  /** Underwater fog / background by render style (no fog in line art, grey-blue in clay). */
  applyStyle() {
    if (!this.under) return;
    const app = this.app, style = app.materials.style;
    const night = !!this.cfg.night, depthK = this.cfg.ground === 'seabed' ? 0.85 : 1;
    _c.set(night ? '#06202b' : this.field.S.id === 'tempesta' ? '#1d4650' : '#13607a');
    if (style === 'clay') { const l = _c.r * 0.2126 + _c.g * 0.7152 + _c.b * 0.0722; _c2.setRGB(l, l, l); _c.lerp(_c2, 0.6); }
    if (style === 'lines') { app.scene.fog = null; app.scene.background = new THREE.Color('#e9f3f6'); return; }
    if (!this._fog) this._fog = new THREE.FogExp2(0, 0.07);
    this._fog.color.copy(_c);
    this._fog.density = (this.field.S.id === 'tempesta' ? 0.095 : 0.065) * depthK;
    app.scene.fog = this._fog;
    app.scene.background = _c.clone();
  }

  /** Caustics on the floor, light shafts, suspended particles, bubbles (built once per ocean). */
  _buildFx() {
    if (this.fx) { this.refreshBubbles(); return; }
    const app = this.app, fx = new THREE.Group();
    fx.name = 'landscape:sea-fx';
    const f = this.frame, c = Math.cos(f.yaw), s = Math.sin(f.yaw);
    const floor = this.cfg.seabed || (() => -30);
    // ---- caustics on the sea floor (when the floor is within reach of the light)
    const depth0 = this.level - floor(0, 0);
    if (depth0 < 32) {
      const n = 44, size = 44, P = [], UV = [], I = [];
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
        const lx = (i / n - 0.5) * size, lz = (j / n - 0.5) * size;
        const wx = f.x + lx * c + lz * s, wz = f.z - lx * s + lz * c;
        P.push(wx, floor(lx, lz) + 0.035, wz);
        UV.push(wx / 3.4, wz / 3.4);
      }
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + n + 1; I.push(a, b, a + 1, a + 1, b, b + 1); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
      g.setIndex(I);
      g.computeBoundingSphere();
      const k = (1 - ss(4, 32, depth0)) * (this.cfg.night ? 0.25 : 1);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: causticsTexture(), color: _c.set('#9fe6ff').multiplyScalar(0.55 * k), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      m.name = 'landscape:sea-caustics';
      m.userData.export = true;
      m.userData.noBounds = true;
      m.raycast = () => {};
      fx.add(m);
    }
    // ---- light shafts from the surface
    const rnd = ((a) => () => { a = (a * 16807) % 2147483647; return a / 2147483647; })((this.cfg.seed || 7) % 2147483647 || 7);
    this.shafts = [];
    if (!this.cfg.night) {
      const sm = new THREE.MeshBasicMaterial({ map: shaftTexture(), color: _c.set('#bfeeff').multiplyScalar(this.field.S.id === 'tempesta' ? 0.08 : 0.16), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide });
      const pg = new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0);
      const Hs = Math.min(18, this.level - floor(0, 0) + 2);
      for (let i = 0; i < 7; i++) {
        const m = new THREE.Mesh(pg, sm);
        const a = rnd() * Math.PI * 2, r = 2 + rnd() * 12;
        m.position.set(f.x + Math.cos(a) * r, this.level, f.z + Math.sin(a) * r);
        m.scale.set(0.8 + rnd() * 2.2, Hs * (0.7 + rnd() * 0.5), 1);
        m.userData.tilt = (rnd() - 0.5) * 0.35;
        m.userData.export = true;
        m.raycast = () => {};
        this.shafts.push(m);
        fx.add(m);
      }
    }
    // ---- suspended particles
    {
      const N = (app.quality?.tier === 'low' ? 350 : 700), P = new Float32Array(N * 3);
      const top = this.level - 0.2, bot = Math.max(floor(0, 0), this.level - 26);
      for (let i = 0; i < N; i++) {
        const r = Math.pow(rnd(), 0.7) * 16, a = rnd() * Math.PI * 2;
        P[i * 3] = f.x + Math.cos(a) * r; P[i * 3 + 1] = bot + rnd() * (top - bot); P[i * 3 + 2] = f.z + Math.sin(a) * r;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P, 3));
      const pts = new THREE.Points(g, new THREE.PointsMaterial({ map: flakeSprite(), color: '#d8f2f6', size: 0.045, sizeAttenuation: true, transparent: true, opacity: 0.55, depthWrite: false, fog: true }));
      pts.name = 'landscape:sea-particles';
      pts.userData.export = true;
      pts.frustumCulled = false;
      pts.raycast = () => {};
      fx.add(pts);
    }
    this.fx = fx;
    this.group.add(fx);
    this.refreshBubbles();
  }

  /** Bubble columns rising from the heads of the characters under water. */
  refreshBubbles() {
    if (!this.fx) return;
    if (this.bubbles) { this.bubbles.geometry.dispose(); this.bubbles.removeFromParent(); this.bubbles = null; }
    const P = [];
    let a = 99;
    const r = () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
    for (const ch of this.app.characters) {
      if (!ch.root.visible) continue;
      const head = ch.boneByName?.get('head');
      if (!head) continue;
      head.getWorldPosition(_v);
      const top = this.heightAt(_v.x, _v.z);
      if (_v.y > top - 0.15) continue;
      const n = 14;
      for (let i = 0; i < n; i++) {
        const t = i / n, y = _v.y + 0.05 + t * Math.min(2.6, top - _v.y - 0.1);
        P.push(_v.x + 0.08 + Math.sin(t * 9 + r()) * 0.05 * (1 + t * 2), y, _v.z + 0.06 + Math.cos(t * 7 + r()) * 0.05 * (1 + t * 2));
      }
    }
    if (!P.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    const pts = new THREE.Points(g, this._bubbleMat || (this._bubbleMat = new THREE.PointsMaterial({ map: bubbleTexture(), color: '#ffffff', size: 0.07, sizeAttenuation: true, transparent: true, opacity: 0.85, depthWrite: false, fog: true })));
    pts.name = 'landscape:sea-bubbles';
    pts.userData.export = true;
    pts.frustumCulled = false;
    pts.raycast = () => {};
    this.bubbles = pts;
    this.fx.add(pts);
    this.app.invalidate();
  }

  _faceShafts() {
    const cam = this.app.camera.position;
    for (const m of this.shafts || []) {
      m.rotation.set(0, Math.atan2(cam.x - m.position.x, cam.z - m.position.z), m.userData.tilt, 'YXZ');
    }
  }

  dispose() {
    if (this.under) this.setUnder(false);
    if (this._hook) { this._hook(); this._hook = null; }
    if (this.mesh) {
      this.app.materials.release(this.mesh);
      this.mesh.geometry.dispose();
      this.underMesh.material.dispose();
    }
    if (this.fx) this.fx.traverse((o) => { if (o.geometry && o !== this.bubbles) o.geometry.dispose(); if (o.material && o.material !== this._bubbleMat) o.material.dispose?.(); });
    if (this.bubbles) this.bubbles.geometry.dispose();
    this.group.clear();
    this.group.removeFromParent();
    this.mesh = this.underMesh = this.fx = this.bubbles = this.fill = null;
    this.shafts = [];
    this.cfg = this.field = null;
  }
}
