// Regia › Posti — the top-down map of the set (drawing + touch), used by direction/blocking.js.
//
// The map is a 2D canvas in the panel. "Up" on the map is where the camera looks when the map is
// fitted (on show and with Adatta), so left on the map is left on the screen. It draws:
//  - the room (a 'stanza' prop) with its walls, door and window; other props as their oriented
//    footprints (rugs and floors lighter), held props never;
//  - the characters as discs with their facing arrow and name (A violet, B teal);
//  - the camera with its view cone and its target;
//  - the marks (A, B, C…) with an optional facing arrow and who is assigned to them.
// Touch: drag a disc = move the person, drag its arrow = turn it, drag the camera = move it (it
// keeps aiming at its target), drag the target = aim; a mark or its arrow likewise; one finger on
// empty space pans (or, in "Segna posti", a tap drops a mark), two fingers zoom. The map only
// reports gestures (callbacks); blocking.js turns them into undo steps.
import * as THREE from 'three';

const TAU = Math.PI * 2;
const COLORS = { a: '#a89dff', b: '#4fd1c5', other: '#c9ccd8', mark: '#ffb547', cam: '#ffd166', wall: '#9aa0b2' };
const HIT = 24; // touch radius (px) of handles and discs
const _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _box = new THREE.Box3(), _b2 = new THREE.Box3();
const DOOR_W = 0.9;

/** oriented footprint (4 world corners, x/z) of a prop, from the local bounds of its meshes (cached) */
const footCache = new WeakMap();
function footprint(p) {
  const key = `${JSON.stringify(p.params || {})}|${p.scale}|${p.meshes?.length || 0}|${p.meshes?.[0]?.uuid || ''}`;
  let c = footCache.get(p);
  if (!c || c.key !== key) {
    p.root.updateMatrixWorld(true);
    const inv = _m.copy(p.root.matrixWorld).invert();
    const box = new THREE.Box3();
    for (const m of p.meshes || []) {
      const g = m.geometry;
      if (!g) continue;
      if (!g.boundingBox) g.computeBoundingBox();
      _b2.copy(g.boundingBox).applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      box.union(_b2);
    }
    c = { key, box };
    footCache.set(p, c);
  }
  if (c.box.isEmpty()) return null;
  const b = c.box, M = p.root.matrixWorld;
  return [[b.min.x, b.min.z], [b.max.x, b.min.z], [b.max.x, b.max.z], [b.min.x, b.max.z]]
    .map(([x, z]) => { _v.set(x, (b.min.y + b.max.y) / 2, z).applyMatrix4(M); return { x: _v.x, z: _v.z }; });
}

export class BlockingMap {
  /**
   * P: {app, dir, marks() -> list, cbs: {moveChar(ch, x, z, phase), turnChar(ch, yaw, phase),
   *   moveCam(p, t, phase), addMark(x, z), moveMark(id, x, z, phase), turnMark(id, yaw, phase),
   *   tapMark(mark, cx, cy), tapChar(ch, cx, cy)}} — phase 'start' | 'move' | 'end'
   */
  constructor(P) {
    this.P = P;
    this.app = P.app;
    this.dir = P.dir;
    this.mode = 'move'; // 'move' | 'marks'
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'pv-dir-blocking-canvas';
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Pianta della scena vista dall’alto');
    this.canvas.__pvMap = this; // (debug / tests)
    this.g = this.canvas.getContext('2d');
    this.view = { cx: 0, cz: 0, s: 60, a: 0 }; // center (m), px per m, yaw of "up"
    this.W = 300; this.H = 260;
    this.ptrs = new Map();
    this.drag = null;
    this._raf = 0;
    this.visible = false;
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this._down(e));
    c.addEventListener('pointermove', (e) => this._move(e));
    c.addEventListener('pointerup', (e) => this._up(e, false));
    c.addEventListener('pointercancel', (e) => this._up(e, true));
    c.addEventListener('wheel', (e) => { e.preventDefault(); this._zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    if (typeof ResizeObserver !== 'undefined') {
      this._ro = new ResizeObserver(() => this.resize());
      this._ro.observe(c);
    }
  }

  // ------------------------------------------------------------------ view transform
  /** world (x, z) -> map px */
  toMap(x, z, out = {}) {
    const v = this.view, dx = x - v.cx, dz = z - v.cz;
    const fx = Math.sin(v.a), fz = Math.cos(v.a); // "up" direction (camera forward)
    const rx = -fz, rz = fx; // right of it (seen from above)
    out.x = this.W / 2 + v.s * (dx * rx + dz * rz);
    out.y = this.H / 2 - v.s * (dx * fx + dz * fz);
    return out;
  }
  /** map px -> world {x, z} */
  toWorld(px, py, out = {}) {
    const v = this.view;
    const fx = Math.sin(v.a), fz = Math.cos(v.a), rx = -fz, rz = fx;
    const r = (px - this.W / 2) / v.s, f = -(py - this.H / 2) / v.s;
    out.x = v.cx + r * rx + f * fx;
    out.z = v.cz + r * rz + f * fz;
    return out;
  }
  /** a world yaw (0 = +Z) as a map angle for drawing (radians, canvas: 0 = right, + = clockwise) */
  mapAngle(yaw) {
    const a = this.toMap(0, 0), b = this.toMap(Math.sin(yaw), Math.cos(yaw));
    return Math.atan2(b.y - a.y, b.x - a.x);
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const W = Math.max(50, Math.round(r.width)), H = Math.max(50, Math.round(r.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (W !== this.W || H !== this.H || this.canvas.width !== Math.round(W * dpr)) {
      const k = this.W ? W / this.W : 1;
      this.W = W; this.H = H;
      this.canvas.width = Math.round(W * dpr); this.canvas.height = Math.round(H * dpr);
      this.dpr = dpr;
      if (!this._fitted) this.fit(); else { this.view.s *= Math.min(k, 1.5); this.draw(); }
    }
  }

  /** everything that should be on the map: people, the camera, marks, nearby furniture, the room */
  fit({ keepAngle = false } = {}) {
    const app = this.app, box = new THREE.Box3();
    for (const ch of this.dir.people()) { ch.root.updateMatrixWorld(true); box.expandByPoint(_v.setFromMatrixPosition(ch.bones[0].matrixWorld)); }
    for (const m of this.P.marks()) box.expandByPoint(_v.set(m.x, 0, m.z));
    const core = box.isEmpty() ? null : box.clone();
    if (core) core.expandByScalar(1.2);
    for (const p of app.props?.props || []) {
      if (!p.root.visible || p.hold) continue;
      if (p.type?.id === 'stanza') { box.union(p.worldBox(_box)); continue; }
      if (!core) continue;
      p.worldBox(_box);
      if (_box.isEmpty() || p.type?.id === 'pavimento') continue;
      if (core.intersectsBox(_box)) box.union(_box);
    }
    const cam = app.camera.position, t = app.controls.target;
    if (!box.isEmpty() && Math.hypot(cam.x - t.x, cam.z - t.z) < 12) box.expandByPoint(_v.set(cam.x, 0, cam.z));
    if (box.isEmpty()) box.setFromCenterAndSize(_v.set(t.x, 0, t.z), new THREE.Vector3(4, 0, 4));
    // up = the camera's view direction
    if (!keepAngle) {
      const fx = t.x - cam.x, fz = t.z - cam.z;
      this.view.a = Math.hypot(fx, fz) > 1e-4 ? Math.atan2(fx, fz) : 0;
    }
    const c = box.getCenter(new THREE.Vector3());
    this.view.cx = c.x; this.view.cz = c.z;
    // extent along the map axes
    let w = 0, h = 0;
    const corners = [[box.min.x, box.min.z], [box.max.x, box.min.z], [box.max.x, box.max.z], [box.min.x, box.max.z]];
    this.view.s = 1;
    for (const [x, z] of corners) { const p = this.toMap(x, z); w = Math.max(w, Math.abs(p.x - this.W / 2)); h = Math.max(h, Math.abs(p.y - this.H / 2)); }
    const m = 22;
    this.view.s = Math.max(8, Math.min(400, Math.min((this.W / 2 - m) / Math.max(w, 0.5), (this.H / 2 - m) / Math.max(h, 0.5))));
    this._fitted = true;
    this.draw();
  }

  _zoomAt(px, py, k) {
    const before = this.toWorld(px, py);
    this.view.s = Math.max(8, Math.min(400, this.view.s * k));
    const after = this.toWorld(px, py);
    this.view.cx += before.x - after.x; this.view.cz += before.z - after.z;
    this.draw();
  }

  // ------------------------------------------------------------------ scene reading
  /** {ch, x, z, yaw (facing of the hips), r, color, role, seated} for every visible person */
  people() {
    const [a, b] = this.dir.pair();
    return this.dir.people().map((ch) => {
      // after a render the bone matrices are current
      const P = _v.setFromMatrixPosition(ch.bones[0].matrixWorld);
      const f = this.dir.forward(ch, { part: 'chest' });
      const k = ch.root.scale.y || 1;
      const role = ch === a ? 'a' : ch === b ? 'b' : 'other';
      return { ch, x: P.x, z: P.z, yaw: Math.atan2(f.x, f.z), r: 0.24 * k, color: COLORS[role], role, seated: this._seated(ch) };
    });
  }

  /** not standing (seated, kneeling, lying): checked at most twice a second per person (feet tests) */
  _seated(ch) {
    const now = performance.now();
    let c = this._st?.get(ch);
    if (!this._st) this._st = new WeakMap();
    if (!c || now - c.t > 500) { c = { t: now, v: !this.dir.isStanding(ch) }; this._st.set(ch, c); }
    return c.v;
  }

  cameraInfo() {
    const app = this.app, cam = app.camera, t = app.controls.target;
    const rig = app.sceneTools?.camera;
    const a = cam.aspect || 1, f = rig?.focal || 50;
    let tanX = (35 / (2 * f * Math.max(a, 1))) * a;
    const R = app.sceneTools?.guides?.getFrameRectNormalized?.();
    if (R) tanX *= R.w;
    return { x: cam.position.x, z: cam.position.z, tx: t.x, tz: t.z, half: Math.atan(tanX), f };
  }

  // ------------------------------------------------------------------ drawing
  draw() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this._draw(); });
  }

  _draw() {
    if (!this.visible) return;
    const g = this.g, W = this.W, H = this.H, dpr = this.dpr || 1, v = this.view;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#15171c'; g.fillRect(0, 0, W, H);
    this._grid(g);
    const app = this.app;
    const props = (app.props?.props || []).filter((p) => p.root.visible && !p.hold);
    for (const p of props) if (p.type?.id === 'stanza') this._room(g, p);
    for (const p of props) if (p.type?.id !== 'stanza') this._prop(g, p);
    if (this.P.axisPair) this._axis(g);
    this._camera(g);
    for (const m of this.P.marks()) this._mark(g, m);
    this._hits = [];
    for (const p of this.people()) this._person(g, p);
    // the scale bar (1 m)
    const len = v.s;
    if (len > 14 && len < W * 0.5) {
      g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = 2; g.setLineDash([]);
      g.beginPath(); g.moveTo(12, H - 12); g.lineTo(12 + len, H - 12); g.moveTo(12, H - 16); g.lineTo(12, H - 8); g.moveTo(12 + len, H - 16); g.lineTo(12 + len, H - 8); g.stroke();
      g.fillStyle = 'rgba(255,255,255,.65)'; g.font = '11px system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'bottom';
      g.fillText('1 m', 16 + len, H - 6);
    }
  }

  _grid(g) {
    const v = this.view, W = this.W, H = this.H;
    const step = v.s < 25 ? 5 : 1;
    const c0 = this.toWorld(0, 0), c1 = this.toWorld(W, 0), c2 = this.toWorld(0, H), c3 = this.toWorld(W, H);
    const xs = [c0.x, c1.x, c2.x, c3.x], zs = [c0.z, c1.z, c2.z, c3.z];
    const x0 = Math.floor(Math.min(...xs) / step) * step, x1 = Math.max(...xs), z0 = Math.floor(Math.min(...zs) / step) * step, z1 = Math.max(...zs);
    g.strokeStyle = 'rgba(255,255,255,.05)'; g.lineWidth = 1; g.setLineDash([]);
    g.beginPath();
    for (let x = x0; x <= x1 && x - x0 < 400; x += step) { const a = this.toMap(x, z0), b = this.toMap(x, z1); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); }
    for (let z = z0; z <= z1 && z - z0 < 400; z += step) { const a = this.toMap(x0, z), b = this.toMap(x1, z); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); }
    g.stroke();
  }

  _poly(g, pts) {
    g.beginPath();
    pts.forEach((p, i) => { const q = this.toMap(p.x, p.z); if (i) g.lineTo(q.x, q.y); else g.moveTo(q.x, q.y); });
    g.closePath();
  }

  _room(g, p) {
    const W = p.params.width * (p.scale || 1), D = p.params.depth * (p.scale || 1);
    const yaw = p.root.rotation.y, cx = p.root.position.x, cz = p.root.position.z;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    // room-local (x right, z toward the open front) -> world
    const w = (lx, lz) => ({ x: cx + lx * c + lz * s, z: cz - lx * s + lz * c });
    this._poly(g, [w(-W / 2, -D / 2), w(W / 2, -D / 2), w(W / 2, D / 2), w(-W / 2, D / 2)]);
    g.fillStyle = 'rgba(255,255,255,.045)'; g.fill();
    const walls = p.params.walls === '4' ? ['fondo', 'sinistra', 'destra', 'davanti'] : p.params.walls === '2' ? ['fondo', 'sinistra'] : ['fondo', 'sinistra', 'destra'];
    const seg = { fondo: [w(-W / 2, -D / 2), w(W / 2, -D / 2)], destra: [w(W / 2, -D / 2), w(W / 2, D / 2)], davanti: [w(W / 2, D / 2), w(-W / 2, D / 2)], sinistra: [w(-W / 2, D / 2), w(-W / 2, -D / 2)] };
    const lw = Math.max(3, 0.12 * this.view.s);
    for (const [name, [a, b]] of Object.entries(seg)) {
      const A = this.toMap(a.x, a.z), B = this.toMap(b.x, b.z);
      if (!walls.includes(name)) {
        g.strokeStyle = 'rgba(255,255,255,.18)'; g.lineWidth = 1; g.setLineDash([5, 5]);
        g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke(); g.setLineDash([]);
        continue;
      }
      g.strokeStyle = COLORS.wall; g.lineWidth = lw; g.lineCap = 'square';
      g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke();
      const L = Math.hypot(B.x - A.x, B.y - A.y) / this.view.s;
      const along = (t) => ({ x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t });
      // window: a light blue stretch; door: a gap with the swing
      if (p.params.window === name) {
        const wl = Math.min(1.4, L - 0.6) / L, t0 = p.params.door === name ? 0.3 : 0.5;
        const P0 = along(t0 - wl / 2), P1 = along(t0 + wl / 2);
        g.strokeStyle = '#7fc8ff'; g.lineWidth = Math.max(2, lw * 0.5);
        g.beginPath(); g.moveTo(P0.x, P0.y); g.lineTo(P1.x, P1.y); g.stroke();
      }
      if (p.params.door === name) {
        const dl = DOOR_W / L, t0 = name === 'fondo' ? 0.75 : 0.25;
        const P0 = along(t0 - dl / 2), P1 = along(t0 + dl / 2);
        g.strokeStyle = '#15171c'; g.lineWidth = lw + 1;
        g.beginPath(); g.moveTo(P0.x, P0.y); g.lineTo(P1.x, P1.y); g.stroke();
        g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1;
        const r = Math.hypot(P1.x - P0.x, P1.y - P0.y), a0 = Math.atan2(P1.y - P0.y, P1.x - P0.x);
        // swing into the room (the room's center side)
        const C = this.toMap(cx, cz), side = Math.sign((P1.x - P0.x) * (C.y - P0.y) - (P1.y - P0.y) * (C.x - P0.x)) || 1;
        g.beginPath(); g.moveTo(P0.x, P0.y); g.arc(P0.x, P0.y, r, a0, a0 + side * Math.PI / 2, side < 0); g.stroke();
      }
    }
    g.lineCap = 'butt';
  }

  _prop(g, p) {
    const pts = footprint(p);
    if (!pts) return;
    p.worldBox(_box);
    const flat = _box.max.y - _box.min.y < 0.06 || p.type?.id === 'pavimento';
    this._poly(g, pts);
    if (flat) { g.fillStyle = 'rgba(255,255,255,.035)'; g.fill(); return; }
    g.fillStyle = 'rgba(160,168,190,.20)'; g.fill();
    g.strokeStyle = 'rgba(205,210,225,.55)'; g.lineWidth = 1.2; g.setLineDash([]); g.stroke();
    // its name when there is room for it
    const A = this.toMap(pts[0].x, pts[0].z), C = this.toMap(pts[2].x, pts[2].z);
    const size = Math.min(Math.hypot(this.toMap(pts[1].x, pts[1].z).x - A.x, this.toMap(pts[1].x, pts[1].z).y - A.y), Math.hypot(this.toMap(pts[3].x, pts[3].z).x - A.x, this.toMap(pts[3].x, pts[3].z).y - A.y));
    const label = p.type?.label;
    if (label && size > 34) {
      g.font = '10.5px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const tw = g.measureText(label).width;
      if (tw < Math.hypot(C.x - A.x, C.y - A.y) * 0.9) { g.fillStyle = 'rgba(220,224,235,.7)'; g.fillText(label, (A.x + C.x) / 2, (A.y + C.y) / 2); }
    }
  }

  _axis(g) {
    const [a, b] = this.dir.pair();
    if (!a || !b) return;
    const pa = _v.setFromMatrixPosition(a.bones[0].matrixWorld), A = this.toMap(pa.x, pa.z);
    const pb = _v.setFromMatrixPosition(b.bones[0].matrixWorld), B = this.toMap(pb.x, pb.z);
    const L = Math.hypot(B.x - A.x, B.y - A.y);
    if (L < 4) return;
    const ux = (B.x - A.x) / L, uy = (B.y - A.y) / L, e = Math.max(this.W, this.H);
    g.strokeStyle = 'rgba(255,181,71,.55)'; g.lineWidth = 1.5; g.setLineDash([6, 6]);
    g.beginPath(); g.moveTo(A.x - ux * e, A.y - uy * e); g.lineTo(B.x + ux * e, B.y + uy * e); g.stroke();
    g.setLineDash([]);
  }

  _camera(g) {
    const c = this.cameraInfo();
    const P = this.toMap(c.x, c.z), T = this.toMap(c.tx, c.tz);
    const dirA = Math.atan2(T.y - P.y, T.x - P.x);
    const reach = Math.max(Math.hypot(T.x - P.x, T.y - P.y) + 0.8 * this.view.s, 60);
    // the view cone
    g.beginPath();
    g.moveTo(P.x, P.y);
    g.lineTo(P.x + Math.cos(dirA - c.half) * reach, P.y + Math.sin(dirA - c.half) * reach);
    g.lineTo(P.x + Math.cos(dirA + c.half) * reach, P.y + Math.sin(dirA + c.half) * reach);
    g.closePath();
    g.fillStyle = 'rgba(255,209,102,.10)'; g.fill();
    g.strokeStyle = 'rgba(255,209,102,.55)'; g.lineWidth = 1.2; g.setLineDash([]);
    g.beginPath();
    g.moveTo(P.x + Math.cos(dirA - c.half) * reach, P.y + Math.sin(dirA - c.half) * reach); g.lineTo(P.x, P.y);
    g.lineTo(P.x + Math.cos(dirA + c.half) * reach, P.y + Math.sin(dirA + c.half) * reach);
    g.stroke();
    // target (aim handle)
    g.strokeStyle = COLORS.cam; g.lineWidth = 1.5;
    g.beginPath(); g.arc(T.x, T.y, 6, 0, TAU); g.moveTo(T.x - 10, T.y); g.lineTo(T.x + 10, T.y); g.moveTo(T.x, T.y - 10); g.lineTo(T.x, T.y + 10); g.stroke();
    // the camera body: a rounded box with its lens toward the target
    g.save();
    g.translate(P.x, P.y); g.rotate(dirA);
    g.fillStyle = '#1d1f26'; g.strokeStyle = COLORS.cam; g.lineWidth = 2;
    roundRect(g, -13, -9, 18, 18, 4); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(5, -5); g.lineTo(13, -9); g.lineTo(13, 9); g.lineTo(5, 5); g.closePath(); g.fill(); g.stroke();
    g.restore();
    this._camHit = { P, T };
  }

  _mark(g, m) {
    const P = this.toMap(m.x, m.z);
    if (Number.isFinite(m.yaw)) {
      const a = this.mapAngle(m.yaw), L = Math.max(30, 0.5 * this.view.s);
      g.strokeStyle = COLORS.mark; g.lineWidth = 2; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(P.x, P.y); g.lineTo(P.x + Math.cos(a) * L, P.y + Math.sin(a) * L); g.stroke(); g.setLineDash([]);
      arrowHead(g, P.x + Math.cos(a) * L, P.y + Math.sin(a) * L, a, 7, COLORS.mark);
    }
    g.save();
    g.translate(P.x, P.y); g.rotate(Math.PI / 4);
    g.fillStyle = COLORS.mark; g.strokeStyle = '#15171c'; g.lineWidth = 2;
    roundRect(g, -9, -9, 18, 18, 3); g.fill(); g.stroke();
    g.restore();
    g.fillStyle = '#1b1406'; g.font = '700 12px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(m.label, P.x, P.y + 0.5);
    const who = m.who ? this.dir.byId(m.who) : null;
    if (who) label(g, who.name, P.x, P.y + 21, 'rgba(255,181,71,.95)');
  }

  _person(g, p) {
    const P = this.toMap(p.x, p.z);
    const r = Math.max(10, p.r * this.view.s);
    const a = this.mapAngle(p.yaw);
    const L = Math.max(r + 20, 0.6 * this.view.s);
    const H = { x: P.x + Math.cos(a) * L, y: P.y + Math.sin(a) * L };
    // arrow
    g.strokeStyle = p.color; g.lineWidth = 2.5; g.setLineDash([]);
    g.beginPath(); g.moveTo(P.x + Math.cos(a) * r, P.y + Math.sin(a) * r); g.lineTo(H.x, H.y); g.stroke();
    arrowHead(g, H.x, H.y, a, 8, p.color);
    g.beginPath(); g.arc(H.x + Math.cos(a) * 9, H.y + Math.sin(a) * 9, 6, 0, TAU);
    g.fillStyle = 'rgba(21,23,28,.85)'; g.fill(); g.strokeStyle = p.color; g.lineWidth = 2; g.stroke();
    // disc
    g.beginPath(); g.arc(P.x, P.y, r, 0, TAU);
    g.fillStyle = hexA(p.color, 0.3); g.fill();
    g.lineWidth = p.ch === this.app.selection.character ? 3 : 2; g.strokeStyle = p.color;
    if (p.seated) g.setLineDash([4, 3]);
    g.stroke(); g.setLineDash([]);
    label(g, p.ch.name, P.x, P.y + r + 11, '#fff');
    this._hits.push({ kind: 'turn', ch: p.ch, x: H.x + Math.cos(a) * 9, y: H.y + Math.sin(a) * 9, r: 18 });
    this._hits.push({ kind: 'char', ch: p.ch, x: P.x, y: P.y, r: Math.max(r, HIT) });
  }

  // ------------------------------------------------------------------ touch
  _local(e) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  hitTest(x, y, touch = true) {
    const k = touch ? 1 : 0.6;
    let best = null, bd = Infinity;
    const consider = (h, d, pr) => { if (d <= h.r * k && d + pr < bd) { bd = d + pr; best = h; } };
    for (const h of this._hits || []) consider(h, Math.hypot(h.x - x, h.y - y), h.kind === 'turn' ? -6 : 0);
    for (const m of this.P.marks()) {
      const P = this.toMap(m.x, m.z);
      if (Number.isFinite(m.yaw)) {
        const a = this.mapAngle(m.yaw), L = Math.max(30, 0.5 * this.view.s);
        consider({ kind: 'markTurn', mark: m, r: 18 }, Math.hypot(P.x + Math.cos(a) * L - x, P.y + Math.sin(a) * L - y), -5);
      }
      consider({ kind: 'mark', mark: m, r: HIT }, Math.hypot(P.x - x, P.y - y), 2);
    }
    if (this._camHit) {
      consider({ kind: 'target', r: 20 }, Math.hypot(this._camHit.T.x - x, this._camHit.T.y - y), 3);
      consider({ kind: 'camera', r: HIT }, Math.hypot(this._camHit.P.x - x, this._camHit.P.y - y), 1);
    }
    return best;
  }

  _down(e) {
    if (e.button > 0) return;
    e.preventDefault();
    // (a pointer already gone — a very quick tap, a cancelled touch — cannot be captured)
    try { this.canvas.setPointerCapture?.(e.pointerId); } catch { /* not active any more */ }
    const p = this._local(e);
    this.ptrs.set(e.pointerId, p);
    if (this.ptrs.size === 2) {
      // two fingers: zoom / pan (an object drag in progress ends where it is)
      if (this.drag?.obj) this._endObj(false);
      const [a, b] = [...this.ptrs.values()];
      this.drag = { pinch: true, d0: Math.hypot(a.x - b.x, a.y - b.y), s0: this.view.s, m0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, w0: this.toWorld((a.x + b.x) / 2, (a.y + b.y) / 2) };
      return;
    }
    if (this.ptrs.size > 2) return;
    const hit = this.hitTest(p.x, p.y, e.pointerType !== 'mouse');
    this.drag = { id: e.pointerId, x0: p.x, y0: p.y, hit, moved: false, obj: null, w0: this.toWorld(p.x, p.y), v0: { cx: this.view.cx, cz: this.view.cz } };
  }

  _move(e) {
    if (!this.ptrs.has(e.pointerId)) return;
    const p = this._local(e);
    this.ptrs.set(e.pointerId, p);
    const d = this.drag;
    if (!d) return;
    if (d.pinch) {
      if (this.ptrs.size < 2) return;
      const [a, b] = [...this.ptrs.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      this.view.s = Math.max(8, Math.min(400, d.s0 * (dist / Math.max(1, d.d0))));
      const w = this.toWorld(m.x, m.y);
      this.view.cx += d.w0.x - w.x; this.view.cz += d.w0.z - w.z;
      this.draw();
      return;
    }
    if (e.pointerId !== d.id) return;
    d.last = p;
    if (!d.moved && Math.hypot(p.x - d.x0, p.y - d.y0) < 8) return;
    const first = !d.moved;
    d.moved = true;
    const h = d.hit, W = this.toWorld(p.x, p.y);
    const cb = this.P.cbs;
    if (!h) {
      // one finger on empty space: pan
      this.view.cx = d.v0.cx; this.view.cz = d.v0.cz;
      const now = this.toWorld(p.x, p.y), then = this.toWorld(d.x0, d.y0);
      this.view.cx += then.x - now.x; this.view.cz += then.z - now.z;
      this.draw();
      return;
    }
    d.obj = h;
    const phase = first ? 'start' : 'move';
    if (h.kind === 'char') cb.moveChar(h.ch, W.x, W.z, phase);
    else if (h.kind === 'turn') {
      const P = _v.setFromMatrixPosition(h.ch.bones[0].matrixWorld);
      cb.turnChar(h.ch, Math.atan2(W.x - P.x, W.z - P.z), phase, W);
    } else if (h.kind === 'camera') cb.moveCam({ x: W.x, z: W.z }, null, phase);
    else if (h.kind === 'target') cb.moveCam(null, { x: W.x, z: W.z }, phase); else if (h.kind === 'mark') cb.moveMark(h.mark.id, W.x, W.z, phase);
    else if (h.kind === 'markTurn') cb.turnMark(h.mark.id, Math.atan2(W.x - h.mark.x, W.z - h.mark.z), phase);
    this.draw();
  }

  _endObj(cancelled) {
    const d = this.drag, h = d?.obj;
    if (!h) return;
    const cb = this.P.cbs, p = d.last || this.ptrs.get(d.id) || { x: d.x0, y: d.y0 }, W = this.toWorld(p.x, p.y);
    if (h.kind === 'char') cb.moveChar(h.ch, W.x, W.z, 'end', cancelled);
    else if (h.kind === 'turn') { const P = _v.setFromMatrixPosition(h.ch.bones[0].matrixWorld); cb.turnChar(h.ch, Math.atan2(W.x - P.x, W.z - P.z), 'end', W); }
    else if (h.kind === 'camera') cb.moveCam({ x: W.x, z: W.z }, null, 'end');
    else if (h.kind === 'target') cb.moveCam(null, { x: W.x, z: W.z }, 'end');
    else if (h.kind === 'mark') cb.moveMark(h.mark.id, W.x, W.z, 'end');
    else if (h.kind === 'markTurn') cb.turnMark(h.mark.id, Math.atan2(W.x - h.mark.x, W.z - h.mark.z), 'end');
    d.obj = null;
  }

  _up(e, cancelled) {
    const d = this.drag;
    const p = this._local(e);
    this.ptrs.delete(e.pointerId);
    if (!d) return;
    if (e.pointerId === d.id && !cancelled) d.last = p;
    if (d.pinch) { if (this.ptrs.size === 0) this.drag = null; return; }
    if (e.pointerId !== d.id) return;
    if (d.obj) this._endObj(cancelled);
    else if (!d.moved && !cancelled && p) {
      // a tap
      const r = this.canvas.getBoundingClientRect(), cx = r.left + p.x, cy = r.top + p.y;
      const h = d.hit, cb = this.P.cbs;
      if (h?.kind === 'mark' || h?.kind === 'markTurn') cb.tapMark(h.mark, cx, cy);
      else if (h?.kind === 'char' || h?.kind === 'turn') cb.tapChar(h.ch, cx, cy);
      else if (this.mode === 'marks') { const W = this.toWorld(p.x, p.y); cb.addMark(W.x, W.z); }
      else if (h?.kind === 'camera' || h?.kind === 'target') cb.tapCamera?.(cx, cy);
      else cb.tapEmpty?.(cx, cy);
    }
    this.drag = null;
    this.draw();
  }

  dispose() { this._ro?.disconnect(); cancelAnimationFrame(this._raf); }
}

// ------------------------------------------------------------------ drawing helpers
function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.arcTo(x + w, y, x + w, y + r, r);
  g.lineTo(x + w, y + h - r); g.arcTo(x + w, y + h, x + w - r, y + h, r);
  g.lineTo(x + r, y + h); g.arcTo(x, y + h, x, y + h - r, r);
  g.lineTo(x, y + r); g.arcTo(x, y, x + r, y, r); g.closePath();
}
function arrowHead(g, x, y, a, s, color) {
  g.beginPath();
  g.moveTo(x + Math.cos(a) * s, y + Math.sin(a) * s);
  g.lineTo(x + Math.cos(a + 2.5) * s, y + Math.sin(a + 2.5) * s);
  g.lineTo(x + Math.cos(a - 2.5) * s, y + Math.sin(a - 2.5) * s);
  g.closePath(); g.fillStyle = color; g.fill();
}
function label(g, text, x, y, color) {
  g.font = '600 11.5px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 3; g.strokeStyle = 'rgba(15,16,20,.9)'; g.lineJoin = 'round';
  g.strokeText(text, x, y); g.fillStyle = color; g.fillText(text, x, y);
}
function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
