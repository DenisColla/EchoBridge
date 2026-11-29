import './ui/styles.css';
import * as THREE from 'three';
import { loadHumanModel } from './core/HumanModel.js';
import { App } from './app.js';
import { Shell } from './ui/shell.js';
import { materials } from './render/materials.js';
import { createBodyModule } from './body/bodyModule.js';
import { toast } from './ui/kit.js';

// Feature modules. Each entry file exports `create(app, shell)` returning a
// module object (see ARCHITECTURE.md). They are loaded independently so a
// failure in one module never prevents the app from starting.
// `?only=pose,clothing` loads a subset (useful while developing a module).
const MODULES = [
  ['render', () => import('./render/index.js')],
  ['scene', () => import('./scene/index.js')],
  ['ui', () => import('./io/index.js')],
  ['pose', () => import('./pose/index.js')],
  ['face', () => import('./face/index.js')],
  ['clothing', () => import('./clothing/index.js')],
  ['hair', () => import('./hair/index.js')],
  ['props', () => import('./props/index.js')],
  ['focus', () => import('./focus/index.js')],
  ['buildings', () => import('./buildings/index.js')],
  ['city', () => import('./city/index.js')],
  ['animals', () => import('./animals/index.js')],
  ['landscapes', () => import('./landscapes/index.js')],
  // Mare: sea props, floating, swimming, helm / oars (the sea itself is a landscape family)
  ['sea', () => import('./sea/index.js')],
  ['projects', () => import('./projects/index.js')],
  // traces on skin / garments (after clothing) and draped bedding (after props)
  ['traces', () => import('./traces/index.js')],
  ['bedding', () => import('./bedding/index.js')],
  // Regia (direction between characters): after the content modules it directs, before voice
  ['direction', () => import('./direction/index.js')],
  // Sequenza di vignette (filmstrip of panels, balloons, continuity): after Regia (voice hooks)
  ['sequence', () => import('./sequence/index.js')],
  // Schizzo -> posa (sketch pad, offline recognizer + lift); registers its voice hook on direction
  ['sketch', () => import('./sketch/index.js')],
  ['voice', () => import('./voice/index.js')],
];

async function boot() {
  // fetch the body data and the feature modules' code in parallel
  const only = new URLSearchParams(location.search).get('only');
  const wanted = only ? new Set(only.split(',')) : null;
  const imports = Promise.allSettled(MODULES.filter(([n]) => !wanted || wanted.has(n)).map(async ([name, load]) => [name, await load()]));
  const model = await loadHumanModel('./assets/');
  const root = document.getElementById('app');
  const shell = new Shell(null, root);
  const app = new App(shell.canvasHost, model);
  shell.app = app;
  app.shell = shell;
  app.holdRendering(true);

  const texLoader = new THREE.TextureLoader();
  texLoader.load('./assets/eye.png', (t) => { t.colorSpace = THREE.SRGBColorSpace; materials.setTexture('eye', t); app.invalidate(); });
  texLoader.load('./assets/skin.png', (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; materials.setTexture('skinDetail', t); app.invalidate(); });
  // anatomical relief (muscles, bony landmarks) as a tangent-space normal map in body UV space (optional asset)
  texLoader.load('./assets/skin_normal.png', (t) => { t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4; materials.setTexture('skinNormal', t); app.invalidate(); }, undefined, () => {});

  app.registerModule('body', createBodyModule(app, shell));

  const loaded = await imports;
  for (const r of loaded) {
    if (r.status !== 'fulfilled') { console.error('[PosaViva] module load failed', r.reason); continue; }
    const [name, mod] = r.value;
    try { app.registerModule(name, mod.create(app, shell) || {}); }
    catch (e) { console.error(`[PosaViva] module ${name} init failed`, e); }
  }

  // ---- initial scene (a module may replace it, e.g. by restoring the autosave) ----
  for (const m of Object.values(app.modules)) { try { if (m.provideInitialScene?.()) break; } catch (e) { console.error('[PosaViva] initial scene failed', e); } }
  if (!app.characters.length) {
    const ch = app.addCharacter({ preset: 'f_normal' });
    app.select(ch);
  }
  app.holdRendering(false);
  app.dispatchEvent({ type: 'ready' });
  app.history.reset();

  watchGpuContext(app);
  // Android onTrimMemory / onLowMemory (MainActivity): modules drop caches, GPU buffers come back on demand
  window.__onTrimMemory = (level) => { try { app.trimMemory(+level || 15); } catch (e) { console.warn('[PosaViva] trim memory failed', e); } };
  window.__pv = { app, shell, THREE, model, materials };
  revealWhenDrawn(app);
}

/**
 * Keeps the splash screen up until the first scene is complete: the outfits are
 * built over several frames and the first full frame compiles the shaders (a
 * hitch of up to a second or two on a phone GPU). Revealing after that avoids a
 * character that pops from bare to dressed and a frozen first touch. Never waits
 * more than MAX_SPLASH_MS.
 */
const MAX_SPLASH_MS = 3500;
const SPLASH_BUILD_BUDGET_MS = 40; // nothing is drawn behind the splash: frames are pure garment building
function revealWhenDrawn(app) {
  const loading = document.getElementById('pv-loading');
  if (!loading) return;
  let done = false;
  // While the splash hides the canvas and garments are still building, frames only run the
  // build (no drawing: a hidden half-dressed scene is wasted GPU time on every frame) with a
  // larger time budget. Drawing resumes when the queue drains (the next frames compile the
  // programs) or at the latest when the splash goes.
  const mgr = app.clothing?.manager;
  const budget0 = mgr && typeof mgr.budget === 'number' ? mgr.budget : null;
  const resumeDrawing = () => {
    if (!app.drawSuspended) return;
    app.drawSuspended = false;
    if (budget0 !== null && mgr.budget === SPLASH_BUILD_BUDGET_MS) mgr.budget = budget0;
    app.invalidate();
  };
  const reveal = () => {
    if (done) return;
    done = true;
    resumeDrawing();
    loading.style.opacity = 0;
    setTimeout(() => loading.remove(), 450);
  };
  setTimeout(reveal, MAX_SPLASH_MS);
  const built = app.clothing?.whenIdle?.() || Promise.resolve();
  if (mgr && budget0 !== null) { app.drawSuspended = true; mgr.budget = SPLASH_BUILD_BUDGET_MS; }
  // the driver compiles the programs of what already exists (body, hair, props) on its
  // own threads while the garments build on the main thread
  precompile(app);
  built.then(async () => {
    await precompile(app); // the garments' programs
    resumeDrawing();
    // two complete frames after the build queue drained (the first one links what is left)
    let frames = 0;
    const off = app.addAfterRenderHook(() => { if (++frames >= 2) { off(); requestAnimationFrame(reveal); } else app.invalidate(); });
    app.invalidate();
  }, () => { resumeDrawing(); reveal(); });
}

/**
 * Parallel shader compilation (KHR_parallel_shader_compile, available on Adreno / Mali
 * WebViews): compiles the scene's programs without blocking, so the first frames do not
 * stall for each new material. Resolves when done (at most PRECOMPILE_MAX_MS); without the
 * extension it does nothing (compileAsync would block just like the first frame).
 */
const PRECOMPILE_MAX_MS = 2500;
function precompile(app) {
  const r = app.renderer;
  if (!r.compileAsync || !r.extensions.has('KHR_parallel_shader_compile') || app.contextLost) return Promise.resolve();
  return Promise.race([
    r.compileAsync(app.scene, app.camera).catch(() => {}),
    new Promise((res) => setTimeout(res, PRECOMPILE_MAX_MS)),
  ]);
}

/**
 * The browser normally gives a lost WebGL context back within a second or two
 * (App redraws by itself then). If it does not (repeated GPU resets make Chrome
 * refuse new contexts for the page), offer a reload: the scene is autosaved and
 * comes back on start.
 */
function watchGpuContext(app) {
  let timer = 0, note = null;
  app.addEventListener('contextlost', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!app.contextLost) return;
      try { app.modules.ui?.scenes?.flushAutosave?.(true); } catch (e) { console.warn('[PosaViva] autosave before reload failed', e); }
      note = toast('La grafica si è interrotta.', {
        kind: 'warning', ms: 60000,
        action: { label: 'Ricarica', onClick: () => { try { app.modules.ui?.scenes?.flushAutosave?.(true); } catch { /* reload anyway */ } location.reload(); } },
      });
    }, 4000);
  });
  app.addEventListener('contextrestored', () => { clearTimeout(timer); note?._dismiss?.(); note = null; });
}

boot().catch((e) => {
  console.error(e);
  document.getElementById('pv-loading').innerHTML = `<div style="padding:24px;color:#ff8a8a">Errore di avvio: ${e.message}</div>`;
});
