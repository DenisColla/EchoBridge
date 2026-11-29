// Entry point of the "ui" module (folder io/). See posaviva/ARCHITECTURE.md.
//
// - top bar: selected-character chip, undo / redo, main menu
// - "Personaggi" tool: character list + add flow (max 8)
// - scenes: save / open / rename / delete in localStorage, autosave + restore at startup,
//   new scene, .json export / import
// - image export (PNG 1x/2x/3x, transparent background, comic-panel crop) and sharing
// - settings (quality, vibration, tips, language, tutorial), info & credits
// - first-run onboarding and first-use tips per tool group
// - "Guida": in-app step-by-step guide (menu › Guida, "?" in the top bar), see guide.js / guideData.js
// - keeps the 3D subject visible when the sheet / side panel is open (camera view offset)
// - S Pen on tablets: palm rejection, barrel button orbits, hover highlight (pen.js; Impostazioni › Penna)
//
// Public API: app.modules.ui = { scenes, exporter, settings, thumbs, viewOffset, people,
//   openPeople({add}), addCharacter(presetId), saveScene(), newScene(), openScenes(), openExport({share}),
//   exportSceneFile(), importSceneFile(), openSettings(), openInfo(), openGuide({topic, query, context}),
//   openProjects({projectId, type, query}), saveIn({type, ...}), loadScene(json, {id, name, guard}),
//   guardUnsaved(what), showOnboarding(), tip(groupId) }
// Saved scenes live in the projects archive (app.projects) when that module is loaded.
import './io.css';
import './export.css';
import { toast } from '../ui/kit.js';
import { Settings } from './storage.js';
import { BodyThumbs } from './thumbs.js';
import { ViewOffset } from './viewOffset.js';
import { Exporter } from './exporter.js';
import { SceneManager } from './scenes.js';
import { PeopleTool, setCharacterHidden, isDefaultName, SEX_LABEL } from './people.js';
import { TopBar } from './topbar.js';
import { PenInput } from './pen.js';
import { showOnboarding, isOnboarded, resetOnboarding } from './onboarding.js';
import * as S from './sheets.js';
import { exportProjectFile, importProjectFile, importProjectText, buildProjectPackage } from './projectFile.js';
import { openTablet } from './tablet.js';
import { registerExportVoice } from './exportVoice.js';

/** First-use tips, shown once per tool group (Impostazioni › Suggerimenti). */
const TIPS = {
  people: 'Tocca un personaggio per selezionarlo',
  pose: 'Tocca una parte del corpo e trascina gli anelli',
  look: 'Forma, capelli e vestiti del selezionato',
  scene: 'Trascina le luci per spostarle',
  camera: 'Scegli obiettivo e punto focale',
  style: 'Prova lo stile Fumetto per la china',
};

export function create(app, shell) {
  const settings = new Settings();
  const thumbs = new BodyThumbs(app.model);
  const viewOffset = new ViewOffset(app, shell);
  const exporter = new Exporter(app, viewOffset);
  const scenes = new SceneManager(app, { thumbnail: () => exporter.thumbnail() });
  // the splash artwork (index.html), reused as the logo in "Info e crediti" (the splash is removed after start-up)
  const splashSvg = document.querySelector('#pv-loading .logo svg');
  const logoSVG = splashSvg ? splashSvg.outerHTML.replace(/\bpvl(g|r)\b/g, 'pvInfo$1') : null;
  const ctx = { app, shell, settings, thumbs, viewOffset, exporter, scenes, logoSVG };
  // S Pen / stylus: palm rejection, barrel button = orbit, hover highlight (pen.js)
  const pen = new PenInput(ctx);
  ctx.pen = pen;

  const actions = {
    newScene: () => S.newScene(ctx),
    saveScene: () => S.saveScene(ctx),
    openScenes: () => S.openScenes(ctx),
    exportImage: (share) => S.openExport(ctx, { share }),
    exportSceneFile: () => S.exportSceneFile(ctx),
    importSceneFile: () => S.importSceneFile(ctx),
    /** .posaviva project package (scene + Progetti archive + custom poses + settings) */
    exportProject: () => exportProjectFile(ctx),
    importProject: () => importProjectFile(ctx),
    /** 'Invia al tablet' with the last export (or a fresh full-scene PNG) */
    sendToTablet: (files) => openTablet(ctx, files),
    openSettings: () => S.openSettings(ctx),
    /** Progetti (projects module); without it, the scene browser */
    openProjects: (o) => (app.projects?.open ? app.projects.open(o) : S.openScenes(ctx)),
    /** "Salva in…": scene, landscape, character or pose into a project / section */
    saveIn: (o = {}) => (app.projects?.openSaveSheet ? app.projects.openSaveSheet(o) : S.saveScene(ctx, { asNew: true })),
    openInfo: () => S.openInfo(ctx),
    /** "Comandi" panel of the voice module (guide: "Apri Comandi"); without the module, a notice */
    openVoice: () => {
      const v = typeof app.voice?.open === 'function' ? app.voice : app.modules.voice;
      if (typeof v?.open === 'function') return v.open();
      toast('I comandi vocali non sono disponibili', { kind: 'info' });
      return null;
    },
    restartTutorial: () => { resetOnboarding(); settings.set('tipsSeen', {}); settings.set('tips', true); onboarding(); },
    /** Guida: opts {topic, query, context: true (topic of the open tool / pose mode)} */
    openGuide: (o = {}) => loadGuide().then((g) => g.openGuide(ctx, o)).catch((e) => {
      console.error('[PosaViva] guide failed', e);
      toast('Impossibile aprire la guida', { kind: 'error' });
      return null;
    }),
  };
  ctx.actions = actions;

  // the guide is a separate chunk (bundled in the app: works offline), fetched on first use
  // or when the app is idle after start-up, so that the first "?" opens instantly
  let guideMod = null;
  const loadGuide = () => (guideMod ||= import('./guide.js'));
  const onboarding = () => showOnboarding({ openGuide: (o) => actions.openGuide(o) });

  const people = new PeopleTool(ctx);
  ctx.people = people;
  const topbar = new TopBar(ctx);

  // ---- tips: once per group, the first time it is opened
  function tip(group) {
    if (!group || settings.get('tips') === false) return;
    const seen = settings.get('tipsSeen') || {};
    if (seen[group] || !TIPS[group]) return;
    settings.set('tipsSeen', { ...seen, [group]: true });
    shell.hint(TIPS[group], 4200);
  }
  // (not under automation: keeps e2e / screenshot runs of other modules clean; ?tour=1 forces them)
  const automated = navigator.webdriver && !/[?&]tour=1\b/.test(location.search);
  app.addEventListener('tool', (e) => {
    if (!e.id || automated || !isOnboarded()) return;
    const t = shell.tools.find((x) => x.id === e.id);
    tip(t?.group || t?.id);
  });

  scenes.addEventListener('autosave-error', (e) => {
    toast(e.quota ? 'Memoria piena: il salvataggio automatico è sospeso. Elimina qualche scena salvata.' : 'Salvataggio automatico non riuscito', { kind: 'warning', ms: 4200, action: e.quota ? { label: 'Gestisci', onClick: actions.openScenes } : null });
  });

  // ---- startup: restore the autosave once every module is registered. Deferred to a
  // microtask so every module's 'ready' listener and main.js's history.reset() have run
  // (no frame is drawn in between, so the default scene never flashes).
  // voice commands for export / lens shift / Due toni (shared hook of the Regia module)
  app.addEventListener('ready', () => { try { registerExportVoice(ctx); } catch (e) { console.warn('[PosaViva] export voice', e); } });

  app.addEventListener('ready', () => queueMicrotask(() => {
    // "Nuova scena" template: the default startup scene. When the autosave replaced it,
    // the scene on screen is the user's: newScene() then rebuilds from scenes.baseScene.
    if (!earlyRestored) { try { scenes.pristine = app.serialize(); } catch { scenes.pristine = null; } }
    // the render module owns quality when present; otherwise apply our own cap
    if (!app.modules.render && settings.get('quality')) S.applyQuality(ctx, settings.get('quality'));
    const restored = earlyRestored || scenes.restoreAutosave();
    if (restored) console.info('[PosaViva] autosave restored');
    else scenes.markClean();
    const forceTour = /[?&]tour=1\b/.test(location.search);
    if (forceTour || (!isOnboarded() && !navigator.webdriver)) {
      // after the loading screen has faded; e2e scripts may set the flag meanwhile
      setTimeout(() => { if (forceTour || !isOnboarded()) onboarding(); }, 750);
    }
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1500));
    setTimeout(() => idle(() => loadGuide().catch(() => { guideMod = null; })), 4000);
  }));

  // ---- per-character listeners (chip / list refresh on preset or skin changes)
  const listeners = new WeakMap();
  let earlyRestored = false;
  const mod = {
    /** main.js asks modules for the initial scene before creating the default character */
    provideInitialScene() {
      // module defaults (lights, camera, guides, style, no props), before anything is restored
      try { scenes.baseScene = app.serialize(); } catch { scenes.baseScene = null; }
      earlyRestored = scenes.restoreAutosave();
      return earlyRestored;
    },
    // public API
    scenes, exporter, settings, thumbs, viewOffset, people, actions, pen,
    openPeople: (o) => people.open(o),
    addCharacter: (presetId) => people.add(presetId),
    saveScene: actions.saveScene, newScene: actions.newScene, openScenes: actions.openScenes,
    openProjects: actions.openProjects, saveIn: actions.saveIn,
    /** Replaces the scene with saved data (projects: open a saved scene). -> Promise<boolean> */
    loadScene: (json, meta = {}) => S.loadScene(ctx, json, meta),
    guardUnsaved: (what) => S.guardUnsaved(ctx, what),
    openExport: (o = {}) => S.openExport(ctx, o),
    /** layered export without UI: {layer: 'all'|'characters'|'environment'|'set', scale, transparent, crop, guides} -> [{name, blob, layer}] */
    renderExports: (o = {}) => S.renderExports(ctx, o),
    exportSceneFile: actions.exportSceneFile, importSceneFile: actions.importSceneFile,
    exportProject: actions.exportProject, importProject: actions.importProject,
    importProjectText: (text, o) => importProjectText(ctx, text, o), buildProjectPackage: () => buildProjectPackage(ctx),
    sendToTablet: actions.sendToTablet,
    openSettings: actions.openSettings, openInfo: actions.openInfo,
    openGuide: actions.openGuide,
    showOnboarding: onboarding, tip,

    // module hooks
    onCharacterAdded(ch, opts = {}) {
      // characters created without a name (start-up, "Nuova scena", other modules) get
      // "Donna 1" / "Uomo 2" instead of the body-type label
      if (!opts?.json && !opts?.name) ch.name = people.defaultName(ch.sex, ch);
      let last = '';
      const fn = (e) => {
        // an automatic name follows a change of sex (Corpo › Sesso): "Donna 1" -> "Uomo 1"
        if (e?.type === 'shape' && isDefaultName(ch.name) && !ch.name.startsWith(SEX_LABEL[ch.sex] + ' ')) {
          ch.name = people.defaultName(ch.sex, ch); // the chip and the list refresh below
        }
        const key = `${ch.presetId}|${ch.appearance.skin}|${ch.name}`;
        if (key === last) return;
        last = key;
        topbar.refresh();
        people.refresh();
      };
      listeners.set(ch, fn);
      ch.addEventListener('shape', fn);
      ch.addEventListener('appearance', fn);
      mod.deserializeCharacter(ch);
    },
    onCharacterRemoved(ch) {
      const fn = listeners.get(ch);
      if (fn) { ch.removeEventListener('shape', fn); ch.removeEventListener('appearance', fn); }
    },
    deserializeCharacter(ch) {
      const hidden = !!ch.data?.ui?.hidden;
      if (ch.root.visible === hidden) setCharacterHidden(ch, hidden);
    },
  };
  return mod;
}
