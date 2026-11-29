// Project package (.posaviva, F24): ONE file with everything needed to continue the work on
// another device:
//   {app: 'PosaViva', kind: 'project', format: 'posaviva-project', version: 2, exported,
//    project, sections, items,          <- the current Progetti archive (same as version 1)
//    scene: {name, data},               <- the scene on screen (all modules: Regia, panels…)
//    poses: [{name, data, from}],       <- custom poses saved in OTHER projects
//    settings: {export: {...}, render: {quality, adaptive}}}   <- preferences, as references
// Version 1 files (Progetti › Esporta) import too. Import always creates a NEW project and,
// when the file carries a scene, opens it (after the unsaved-changes question).
import { toast, haptic, confirmDialog } from '../ui/kit.js';
import { sceneSlug } from './scenes.js';
import { busy, guardUnsaved, loadScene } from './sheets.js';

export const PROJECT_FORMAT = 'posaviva-project';
export const PROJECT_VERSION = 2;
const EXPORT_KEYS = ['exportScale', 'exportTransparent', 'exportLayer', 'exportCrop', 'exportGuides'];

/** Builds the package object. */
export async function buildProjectPackage(ctx) {
  const { app, scenes, settings } = ctx;
  const P = app.projects;
  let archive = null;
  if (P?.store?.exportProject) {
    await P.ready;
    const cur = P.current || P.list()[0];
    if (cur) archive = await P.store.exportProject(cur.id);
  }
  const sceneName = scenes.current?.name || 'Scena';
  const pkg = {
    app: 'PosaViva', kind: 'project', format: PROJECT_FORMAT, version: PROJECT_VERSION, exported: new Date().toISOString(),
    project: archive?.project || { name: sceneName, created: Date.now(), updated: Date.now() },
    sections: archive?.sections || [],
    items: archive?.items || [],
    scene: { name: sceneName, data: app.serialize() },
    poses: [],
    settings: { export: Object.fromEntries(EXPORT_KEYS.map((k) => [k, settings.get(k)]).filter(([, v]) => v !== undefined)) },
  };
  // custom poses of the other projects (the pose library travels with the project)
  if (P?.items) {
    const inPkg = new Set(pkg.items.map((i) => i.id));
    const others = P.items({ type: 'pose' }).filter((i) => !inPkg.has(i.id));
    for (const h of others) {
      try { const it = await P.getItem(h.id); if (it?.data) pkg.poses.push({ name: it.name, data: it.data, from: P.get(it.projectId)?.name || '' }); } catch { /* skip unreadable */ }
    }
  }
  const rp = app.modules.render?.prefs;
  if (rp) pkg.settings.render = { quality: rp.auto ? 'auto' : rp.quality, adaptive: rp.adaptive !== false };
  return pkg;
}

/**
 * Validates a parsed package (version 1 or 2). -> normalized object; throws an Italian Error.
 */
export function validateProjectPackage(j) {
  if (!j || typeof j !== 'object' || j.app !== 'PosaViva' || j.kind !== 'project') throw new Error('Il file non è un progetto di PosaViva');
  const v = Number(j.version) || 1;
  if (v > PROJECT_VERSION) throw new Error('Il progetto è stato creato da una versione più recente di PosaViva: aggiorna l\'app');
  if (!j.project || typeof j.project !== 'object') throw new Error('Il file del progetto è incompleto (manca il progetto)');
  if (!Array.isArray(j.items)) throw new Error('Il file del progetto è incompleto (mancano gli elementi)');
  if (j.sections !== undefined && !Array.isArray(j.sections)) throw new Error('Il file del progetto è danneggiato (sezioni)');
  let scene = null;
  if (j.scene != null) {
    if (typeof j.scene !== 'object' || !j.scene.data || !Array.isArray(j.scene.data.characters)) throw new Error('Il file del progetto è danneggiato (scena)');
    scene = { name: String(j.scene.name || 'Scena importata').slice(0, 80), data: j.scene.data };
  }
  const poses = Array.isArray(j.poses) ? j.poses.filter((p) => p && p.data && typeof p.data === 'object') : [];
  return { ...j, version: v, sections: j.sections || [], scene, poses, settings: j.settings && typeof j.settings === 'object' ? j.settings : {} };
}

/** "Esporta progetto": writes the .posaviva file. */
export async function exportProjectFile(ctx) {
  const b = busy('Preparo il progetto…');
  try {
    await new Promise((r) => setTimeout(r, 30));
    const pkg = await buildProjectPackage(ctx);
    const name = `${sceneSlug(pkg.project.name || pkg.scene.name)}.posaviva`;
    const r = ctx.exporter.saveText(JSON.stringify(pkg), name, 'application/json');
    b.close();
    if (r.ok) {
      haptic('success');
      const n = pkg.items.length + pkg.poses.length;
      toast(`Progetto «${pkg.project.name}» esportato in ${r.where}${n ? ` (scena + ${n} elementi)` : ''}`, { kind: 'ok', ms: 3200 });
    } else toast(`Esportazione non riuscita: ${r.error}`, { kind: 'error' });
    return r;
  } catch (e) {
    b.close();
    toast(`Esportazione non riuscita: ${e.message || e}`, { kind: 'error' });
    return { ok: false, error: e.message };
  }
}

/** Imports a package from text. -> {project?, scene: boolean} ; throws an Italian Error. */
export async function importProjectText(ctx, text, { openScene = null } = {}) {
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('Il file non è un progetto di PosaViva valido'); }
  const pkg = validateProjectPackage(j);
  const { app, settings } = ctx;
  const P = app.projects;
  let project = null;
  if (P?.store?.importProject) {
    await P.ready;
    const items = pkg.items.slice();
    for (const p of pkg.poses) items.push({ id: `pose-${items.length}`, type: 'pose', name: p.name || 'Posa', sectionId: null, data: p.data, thumb: null, meta: {} });
    project = await P.store.importProject({ ...pkg, items });
  }
  for (const [k, v] of Object.entries(pkg.settings.export || {})) if (EXPORT_KEYS.includes(k)) settings.set(k, v);
  let opened = false;
  if (pkg.scene) {
    const ask = openScene ?? (project ? await confirmDialog(`Aprire anche la scena «${pkg.scene.name}» del progetto?`, { title: 'Progetto importato', okLabel: 'Apri la scena', cancelLabel: 'Non ora', icon: 'folder' }) : true);
    if (ask && (await guardUnsaved(ctx, 'aprire la scena del progetto'))) opened = await loadScene(ctx, pkg.scene.data, { id: null, name: pkg.scene.name, guard: false });
  }
  return { project, scene: opened, version: pkg.version };
}

/** "Importa progetto": file picker (WebView chooser on Android) -> import. */
export async function importProjectFile(ctx) {
  const f = await ctx.exporter.pickTextFile('.posaviva,.json,application/json,application/octet-stream', 200 * 1024 * 1024);
  if (!f) return null;
  if (f.error) { toast(`Impossibile leggere il file: ${f.error}`, { kind: 'error' }); return null; }
  try {
    const r = await importProjectText(ctx, f.text);
    haptic('success');
    if (r.project) toast(`Importato il progetto «${r.project.name}» (${r.project.itemCount} elementi)`, { kind: 'ok', ms: 3000, action: ctx.app.projects?.open ? { label: 'Apri', onClick: () => ctx.app.projects.open({ projectId: r.project.id }) } : null });
    else if (r.scene) toast('Scena del progetto aperta', { kind: 'ok' });
    return r;
  } catch (e) {
    haptic('error');
    toast(e.message || String(e), { kind: 'error', ms: 3600 });
    return null;
  }
}
