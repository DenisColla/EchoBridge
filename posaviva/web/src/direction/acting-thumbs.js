// Regia › Recitazione — live thumbnails of the three takes (owned by the Recitazione section).
//
// Same approach as pose/thumbs.js (an offscreen sRGB render target read back into a small data
// URL, cached), but of the REAL set seen from the CURRENT camera: the take is played on the real
// characters inside a held undo step, the scene is rendered cropped around them (the camera's
// own perspective, through setViewOffset), and everything is put back exactly (ch.fromJSON + the
// modules' deserializeCharacter, as undo does) before the next frame is drawn. One take per
// animation frame; nothing is recorded in the history.
import * as THREE from 'three';
import { characterBounds } from '../scene/bounds.js';

const MAX = 36; // cached thumbnails (data URLs, ~6-10 KB each)

export class TakeThumbs {
  constructor(app) {
    this.app = app;
    this.W = 128; this.H = 160; this.SS = 2;
    const w = this.W * this.SS, h = this.H * this.SS;
    this.rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: true });
    this.rt.texture.colorSpace = THREE.SRGBColorSpace;
    this.buf = new Uint8Array(w * h * 4);
    this.cam = new THREE.PerspectiveCamera();
    this._big = document.createElement('canvas'); this._big.width = w; this._big.height = h;
    this._out = document.createElement('canvas'); this._out.width = this.W; this._out.height = this.H;
    this.cache = new Map();
    this.stats = { renders: 0, ms: 0, last: 0 };
  }

  get aspect() { return this.W / this.H; }

  /** cached url | undefined */
  get(key) { return this.cache.get(key); }
  put(key, url) {
    this.cache.delete(key);
    this.cache.set(key, url);
    while (this.cache.size > MAX) this.cache.delete(this.cache.keys().next().value);
  }

  /**
   * Crop (pixels of the full view, camera without view offset) around world boxes, at the
   * thumbnail's aspect, with a margin. null when nothing projects in front of the camera.
   */
  crop(boxes, margin = 0.16) {
    const app = this.app, cam = this.cam;
    const fw = app.canvas.clientWidth || 1, fh = app.canvas.clientHeight || 1;
    cam.copy(app.camera);
    cam.clearViewOffset();
    cam.aspect = fw / fh;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0;
    const v = new THREE.Vector3(), view = new THREE.Vector3();
    for (const b of boxes) {
      if (!b || b.isEmpty()) continue;
      for (let i = 0; i < 8; i++) {
        v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z);
        view.copy(v).applyMatrix4(cam.matrixWorldInverse);
        if (view.z > -cam.near) continue; // behind the camera
        v.project(cam);
        const px = (v.x + 1) / 2 * fw, py = (1 - v.y) / 2 * fh;
        x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
        n++;
      }
    }
    if (!n) return null;
    let w = Math.max(24, x1 - x0), h = Math.max(30, y1 - y0);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    w *= 1 + margin; h *= 1 + margin;
    if (w / h > this.aspect) h = w / this.aspect; else w = h * this.aspect;
    return { fw, fh, x: cx - w / 2, y: cy - h / 2, w, h };
  }

  /** Boxes of characters (posed bodies), for crop(). */
  boxesOf(chars) {
    return chars.filter(Boolean).map((c) => characterBounds(c, new THREE.Box3(), 0.06));
  }

  /** Renders the scene now, cropped (or the whole view when crop is null). Returns a data URL. */
  shoot(crop) {
    const t0 = performance.now();
    const app = this.app, r = app.renderer, cam = this.cam;
    const fw = app.canvas.clientWidth || 1, fh = app.canvas.clientHeight || 1;
    cam.copy(app.camera);
    cam.clearViewOffset();
    cam.aspect = fw / fh;
    if (crop) cam.setViewOffset(crop.fw, crop.fh, crop.x, crop.y, crop.w, crop.h);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    app.scene.updateMatrixWorld();
    const W = this.W * this.SS, H = this.H * this.SS;
    const prevRT = r.getRenderTarget(), prevColor = r.getClearColor(new THREE.Color()), prevAlpha = r.getClearAlpha();
    const prevAuto = r.autoClear, prevShadow = r.shadowMap.autoUpdate;
    try {
      r.shadowMap.autoUpdate = false; // the shadows of the frame on screen are good enough at this size
      r.setRenderTarget(this.rt);
      r.setClearColor(prevColor, 1);
      r.autoClear = true;
      r.clear(true, true, true);
      r.render(app.scene, cam);
      r.readRenderTargetPixels(this.rt, 0, 0, W, H, this.buf);
    } finally {
      r.setRenderTarget(prevRT);
      r.setClearColor(prevColor, prevAlpha);
      r.autoClear = prevAuto;
      r.shadowMap.autoUpdate = prevShadow;
    }
    const g = this._big.getContext('2d');
    const img = g.createImageData(W, H);
    const row = W * 4;
    for (let y = 0; y < H; y++) img.data.set(this.buf.subarray((H - 1 - y) * row, (H - y) * row), y * row);
    g.putImageData(img, 0, 0);
    const o = this._out.getContext('2d');
    o.imageSmoothingQuality = 'high';
    o.clearRect(0, 0, this.W, this.H);
    o.drawImage(this._big, 0, 0, this.W, this.H);
    let url = this._out.toDataURL('image/webp', 0.86);
    if (!url.startsWith('data:image/webp')) url = this._out.toDataURL('image/png');
    const ms = performance.now() - t0;
    this.stats.renders++; this.stats.ms += ms; this.stats.last = ms;
    return url;
  }

  dispose() { this.rt.dispose(); this.cache.clear(); }
}

/** Key of the camera view (position, orientation, canvas size), rounded. */
export function viewKey(app) {
  app.camera.updateMatrixWorld();
  const e = app.camera.matrixWorld.elements;
  let s = `${app.canvas.clientWidth}x${app.canvas.clientHeight}|${app.camera.fov.toFixed(1)}`;
  for (let i = 0; i < 16; i++) if (i % 4 !== 3) s += ',' + e[i].toFixed(2);
  return s;
}

/** Key of the set (props moved, added or removed change it), cheap. */
export function setKey(app) {
  let n = 0, sx = 0, sz = 0, sy = 0;
  for (const p of app.props?.props || []) {
    if (!p.root.visible) continue;
    n++; sx += p.root.position.x * (1 + (n % 7)); sz += p.root.position.z * (1 + (n % 5)); sy += p.root.rotation.y + (p.params?.open || 0) * 0.01;
  }
  return `${n}:${sx.toFixed(2)}:${sz.toFixed(2)}:${sy.toFixed(2)}`;
}
