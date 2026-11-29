// Modal sheets of the io module: scene browser, save flow, unsaved-changes
// guard, image export, settings, info & credits.
import { h, icon, iconButton, button, segmented, toggle, section, toast, haptic, modal, confirmDialog, promptDialog, sheetMenu } from '../ui/kit.js';
import { formatBytes, store } from './storage.js';
import { sceneSlug } from './scenes.js';
import { stamp } from './exporter.js';
import { openTablet } from './tablet.js';

const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];

export function formatDate(t) {
  const d = new Date(t), now = new Date();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 864e5);
  if (diff === 0) return `Oggi, ${hm}`;
  if (diff === 1) return `Ieri, ${hm}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : ''}, ${hm}`;
}

/** Non-dismissable progress dialog. -> {close()} */
export function busy(text) {
  const m = modal({ body: h('div', { class: 'pv-io-busy' }, h('span', { class: 'pv-io-spinner' }), h('span', {}, text)), dismissable: false, className: 'pv-io-busy-card' });
  return { close: () => m.close(null), setText: (t) => { m.body.querySelector('span:last-child').textContent = t; } };
}

/** Shown when the storage is full. */
export function quotaDialog(ctx) {
  const P = ctx.app.projects;
  return modal({
    title: 'Memoria piena', icon: 'storage', danger: true,
    body: h('p', { class: 'pv-modal-text' }, P
      ? 'Non c\'è più spazio per salvare nell\'app. Elimina dai Progetti quello che non usi più, oppure esporta un progetto su file (.posaviva) e poi eliminalo.'
      : 'Non c\'è più spazio per salvare nell\'app. Elimina qualche scena che non usi più, oppure esportala su file (.json) e poi eliminala.'),
    actions: [{ label: 'Chiudi', variant: 'ghost', value: null }, { label: P ? 'Apri Progetti' : 'Gestisci scene', variant: 'primary', value: 'open', onClick: () => { setTimeout(() => openScenes(ctx), 0); } }],
  }).result;
}

/** «Progetto › Sezione» of a saved item (projects) or ''. */
export function whereText(ctx, item) {
  const P = ctx.app.projects;
  if (!P || !item?.projectId) return '';
  const p = P.get(item.projectId)?.name || '';
  const sct = item.sectionId ? P.section(item.sectionId)?.name : '';
  return sct ? `${p} › ${sct}` : p;
}

// ---------------------------------------------------------------- save / unsaved guard
/** Saves the current scene (asks a name the first time). -> true when saved */
export async function saveScene(ctx, { asNew = false, askName = false } = {}) {
  const s = ctx.scenes;
  const P = ctx.app.projects;
  // projects: a scene not saved yet (or "Salva come nuova") goes through "Salva in…" (project, section, name)
  if (P && (asNew || !s.current.id || !P.item(s.current.id))) {
    const suggestion = s.current.id || s.current.name !== 'Senza titolo' ? (asNew ? `${s.current.name} (copia)` : s.current.name) : '';
    const item = await P.openSaveSheet({ type: 'scene', name: suggestion, title: asNew ? 'Salva come nuova scena' : 'Salva scena' });
    if (!item) return false;
    haptic('success');
    toast(`Scena «${item.name}» salvata in ${whereText(ctx, item)}`, { kind: 'ok', ms: 2600 });
    return true;
  }
  let name = s.current.name;
  if (asNew || askName || !s.current.id) {
    const suggestion = !s.current.id && name === 'Senza titolo' ? `Scena ${s.list().length + 1}` : asNew ? `${name} (copia)` : name;
    name = await promptDialog('Nome della scena', suggestion, { title: asNew ? 'Salva come nuova scena' : 'Salva scena', okLabel: 'Salva', maxLength: 48 });
    if (!name) return false;
  }
  const b = busy('Salvataggio…');
  let r;
  try { r = await s.save({ name, asNew }); } finally { b.close(); }
  if (r.ok) {
    haptic('success');
    const where = whereText(ctx, r.entry);
    toast(`Scena «${r.entry.name}» salvata${where ? ` in ${where}` : ''}`, { kind: 'ok', action: asNew ? null : { label: 'Salva come nuova', onClick: () => saveScene(ctx, { asNew: true }) } });
    return true;
  }
  if (r.quota) await quotaDialog(ctx);
  else toast(`Salvataggio non riuscito: ${r.error?.message || 'errore'}`, { kind: 'error' });
  return false;
}

/** Before replacing the scene: 'proceed' | null (cancelled). */
export async function guardUnsaved(ctx, what = 'continuare') {
  if (!ctx.scenes.dirty) return 'proceed';
  const v = await modal({
    title: 'Modifiche non salvate', icon: 'warning',
    body: h('p', { class: 'pv-modal-text' }, `La scena «${ctx.scenes.current.name}» ha modifiche non salvate. Vuoi salvarla prima di ${what}?`),
    actions: [
      { label: 'Annulla', value: null, variant: 'ghost' },
      { label: 'Non salvare', value: 'discard', variant: 'danger' },
      { label: 'Salva', value: 'save', variant: 'primary', icon: 'save' },
    ],
  }).result;
  if (v === 'discard') return 'proceed';
  if (v === 'save') return (await saveScene(ctx)) ? 'proceed' : null;
  return null;
}

export async function newScene(ctx) {
  if (!(await guardUnsaved(ctx, 'creare una nuova scena'))) return;
  ctx.scenes.newScene();
  ctx.shell.closePanel();
  haptic('success');
  toast('Nuova scena', { kind: 'ok', ms: 1500 });
}

export async function openSavedScene(ctx, id) {
  if (ctx.scenes.current.id === id && !ctx.scenes.dirty) return true;
  if (!(await guardUnsaved(ctx, 'aprire un\'altra scena'))) return false;
  try {
    const e = await ctx.scenes.open(id);
    haptic('success');
    toast(`Aperta «${e.name}»`, { kind: 'ok', ms: 1600 });
    return true;
  } catch (err) {
    toast(`Impossibile aprire la scena: ${err.message}`, { kind: 'error' });
    return false;
  }
}

// ---------------------------------------------------------------- files
export function exportSceneFile(ctx) {
  const name = `${sceneSlug(ctx.scenes.current.name)}.posaviva.json`;
  const r = ctx.exporter.saveText(ctx.scenes.exportText(), name, 'application/json');
  if (r.ok) { haptic('success'); toast(`File scena salvato in ${r.where}`, { kind: 'ok' }); }
  else toast(`Esportazione non riuscita: ${r.error}`, { kind: 'error' });
}

export async function importSceneFile(ctx) {
  const f = await ctx.exporter.pickTextFile();
  if (!f) return;
  if (f.error) { toast(`Impossibile leggere il file: ${f.error}`, { kind: 'error' }); return; }
  let parsed;
  try { parsed = ctx.scenes.parseFile(f.text, f.name); } catch (e) { haptic('error'); toast(e.message, { kind: 'error', ms: 3200 }); return; }
  if (!(await guardUnsaved(ctx, 'importare la scena'))) return;
  try {
    ctx.scenes.load(parsed.json, { id: null, name: parsed.name, clean: false });
    haptic('success');
    toast(`Importata «${parsed.name}»`, { kind: 'ok', action: { label: 'Salva', onClick: () => saveScene(ctx) } });
  } catch (e) { toast(`Importazione non riuscita: ${e.message}`, { kind: 'error' }); }
}

/** Replaces the scene with a saved scene's data (asks about unsaved changes first). -> true when loaded */
export async function loadScene(ctx, json, { id = null, name, guard = true } = {}) {
  const same = !!id && ctx.scenes.current.id === id;
  if (same && !ctx.scenes.dirty) { toast(`«${name}» è già aperta`, 1600); return true; }
  if (guard && !(await guardUnsaved(ctx, same ? 'tornare alla versione salvata' : 'aprire un\'altra scena'))) return false;
  try {
    ctx.scenes.load(json, { id, name, clean: true });
    ctx.shell.closePanel();
    haptic('success');
    toast(`Aperta «${name}»`, { kind: 'ok', ms: 1600 });
    return true;
  } catch (err) {
    toast(`Impossibile aprire la scena: ${err.message}`, { kind: 'error' });
    return false;
  }
}

// ---------------------------------------------------------------- scene browser
export function openScenes(ctx) {
  // with the projects archive the scenes are browsed in Progetti
  if (ctx.app.projects?.open) return ctx.app.projects.open({ type: 'scene' });
  const s = ctx.scenes;
  const grid = h('div', { class: 'pv-io-scene-grid' });
  const usage = h('div', { class: 'pv-modal-subtitle' });
  const saveBtn = button({ label: 'Salva scena corrente', icon: 'save', variant: 'primary', onClick: async () => { if (await saveScene(ctx, { askName: !s.current.id })) render(); } });
  const importBtn = button({ label: 'Importa', icon: 'upload', onClick: () => { m.close(null); importSceneFile(ctx); } });
  const body = h('div', {}, h('div', { class: 'pv-io-scene-actions' }, saveBtn, importBtn), grid);
  const m = modal({ title: 'Le mie scene', icon: 'folder', kind: 'sheet', body, className: 'pv-io-scenes' });
  m.card.querySelector('.pv-modal-titles').appendChild(usage);

  function render() {
    const list = s.list();
    usage.textContent = `${list.length === 1 ? '1 scena salvata' : `${list.length} scene salvate`} · ${formatBytes(store.usage())} usati`;
    grid.replaceChildren();
    if (!list.length) {
      grid.appendChild(h('div', { class: 'pv-io-empty wide' }, icon('folder', 36), h('strong', {}, 'Nessuna scena salvata'),
        h('span', {}, 'Salva la scena corrente per ritrovarla qui con personaggi, pose, luci e camera.')));
      return;
    }
    for (const e of list) {
      const isCur = e.id === s.current.id;
      const more = iconButton({ icon: 'more', title: 'Azioni', onClick: (ev) => { ev.stopPropagation(); actions(e, more); } });
      const card = h('div', { class: `pv-io-scene ${isCur ? 'current' : ''}`.trim(), role: 'button', tabindex: '0' },
        h('div', { class: 'pv-io-scene-thumb' }, e.thumb ? h('img', { src: e.thumb, alt: '', loading: 'lazy' }) : icon('image', 30),
          isCur ? h('span', { class: 'pv-io-scene-badge' }, s.dirty ? 'Aperta · modificata' : 'Aperta') : null,
          h('span', { class: 'pv-io-scene-count', title: 'Personaggi' }, icon('user', 13), String(e.data.characters.length))),
        h('div', { class: 'pv-io-scene-meta' },
          h('div', { class: 'pv-io-scene-text' }, h('div', { class: 'pv-io-scene-name' }, e.name), h('div', { class: 'pv-io-scene-date' }, formatDate(e.date))),
          more));
      card.addEventListener('click', async () => { haptic('tick'); if (await openSavedScene(ctx, e.id)) m.close(e.id); });
      grid.appendChild(card);
    }
  }

  async function actions(e, anchor) {
    await sheetMenu([
      { id: 'open', label: 'Apri', icon: 'folder', onClick: async () => { if (await openSavedScene(ctx, e.id)) m.close(e.id); } },
      { id: 'rename', label: 'Rinomina', icon: 'edit', onClick: async () => {
        const n = await promptDialog('Nome della scena', e.name, { title: 'Rinomina scena', okLabel: 'Salva', maxLength: 48 });
        if (n && n !== e.name) { const r = s.rename(e.id, n); if (!r.ok && r.quota) quotaDialog(ctx); render(); }
      } },
      { id: 'dup', label: 'Duplica', icon: 'copy', onClick: () => { const r = s.duplicate(e.id); if (!r.ok && r.quota) quotaDialog(ctx); render(); } },
      { id: 'file', label: 'Esporta file (.json)', icon: 'download', onClick: () => {
        const r = ctx.exporter.saveText(JSON.stringify({ ...e.data, name: e.name }), `${sceneSlug(e.name)}.posaviva.json`);
        if (r.ok) toast(`File salvato in ${r.where}`, { kind: 'ok' }); else toast(`Esportazione non riuscita: ${r.error}`, { kind: 'error' });
      } },
      { separator: true },
      { id: 'del', label: 'Elimina', icon: 'trash', danger: true, onClick: async () => {
        if (await confirmDialog(`«${e.name}» verrà eliminata definitivamente.`, { title: 'Eliminare la scena?', okLabel: 'Elimina', danger: true, icon: 'trash' })) {
          s.remove(e.id); render(); toast('Scena eliminata', 1600);
        }
      } },
    ], { title: e.name, anchor });
  }

  const onChange = () => render();
  s.addEventListener('change', onChange);
  m.result.then(() => s.removeEventListener('change', onChange));
  render();
  return m;
}

// ---------------------------------------------------------------- export image
/** Export layers (F21): same camera and size, the PNGs stack pixel-perfect. */
export const EXPORT_LAYERS = [
  { id: 'all', label: 'Scena completa', icon: 'image', suffix: 'scena' },
  { id: 'characters', label: 'Solo personaggi', icon: 'user', suffix: 'personaggi' },
  { id: 'environment', label: 'Solo ambiente', icon: 'mountain', suffix: 'ambiente' },
  { id: 'set', label: 'Tutti i livelli', icon: 'layers', suffix: '' },
];
export const EXPORT_SCALES = [1, 2, 3, 4];

/**
 * Renders the chosen layer(s) -> [{name, blob, layer}] (also kept as exporter.lastExports
 * for "Invia al tablet"). opts: {layer, scale, transparent, crop, guides, base}
 */
export async function renderExports(ctx, { layer = 'all', scale = 2, transparent = false, crop = false, guides = false, base = stamp() } = {}) {
  const { exporter, app } = ctx;
  const g = app.sceneTools?.guides;
  const frameRect = crop ? g?.getFrameRectNormalized?.() || null : null;
  const ids = layer === 'set' ? ['all', 'characters', 'environment'] : [layer];
  const out = [];
  for (const id of ids) {
    let canvas = await exporter.capture({ scale, transparent: id === 'characters' ? true : transparent, layer: id });
    if (guides && id === 'all' && typeof g?.drawOnCapture === 'function') g.drawOnCapture(canvas, { crop: !!frameRect });
    if (frameRect) canvas = exporter.crop(canvas, frameRect);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) throw new Error('immagine troppo grande');
    const L = EXPORT_LAYERS.find((x) => x.id === id);
    out.push({ name: ids.length > 1 || id !== 'all' ? `${base}-${L.suffix}.png` : `${base}.png`, blob, layer: id });
  }
  exporter.lastExports = out;
  return out;
}

export function openExport(ctx, { share = false, layer: layer0 = null } = {}) {
  const { exporter, settings, app } = ctx;
  let scale = EXPORT_SCALES.includes(settings.get('exportScale')) ? settings.get('exportScale') : 2;
  let transparent = !!settings.get('exportTransparent');
  let layer = EXPORT_LAYERS.some((l) => l.id === layer0) ? layer0 : EXPORT_LAYERS.some((l) => l.id === settings.get('exportLayer')) ? settings.get('exportLayer') : 'all';
  const guides = app.sceneTools?.guides;
  const frameRect = guides?.getFrameRectNormalized?.() || null;
  let crop = frameRect ? settings.get('exportCrop') !== false : false;
  // perspective guides drawn into the picture (only offered while some guide is shown)
  const guidesShown = !!guides?.active && typeof guides.drawOnCapture === 'function';
  let withGuides = guidesShown && settings.get('exportGuides') === true;
  const previewLayer = () => (layer === 'set' ? 'all' : layer);
  const transpOf = (l) => (l === 'characters' ? true : transparent);
  /** capture -> optional guides -> optional crop to the comic panel */
  const compose = (canvas) => {
    if (withGuides && previewLayer() === 'all') guides.drawOnCapture(canvas, { crop: crop && !!frameRect });
    if (previewLayer() === 'all') app.sequence?.drawBalloons?.(canvas); // the panel's speech balloons belong to the picture
    return crop && frameRect ? exporter.crop(canvas, frameRect) : canvas;
  };

  const preview = h('div', { class: 'pv-io-export-preview' }, h('span', { class: 'pv-io-spinner' }));
  const sizeLabel = h('div', { class: 'pv-io-export-size' });
  const updateSize = () => {
    const sz = exporter.exportSize(scale);
    const w = crop && frameRect ? Math.round(sz.w * frameRect.w) : sz.w, hh = crop && frameRect ? Math.round(sz.h * frameRect.h) : sz.h;
    const n = layer === 'set' ? ' · 3 file allineati' : '';
    sizeLabel.textContent = `${w} × ${hh} px · PNG${transpOf(previewLayer()) ? ' con trasparenza' : ''}${n}`;
  };
  // content: 2 × 2 grid of large buttons (44 px+ targets)
  const layerBtns = new Map();
  const layerGrid = h('div', { class: 'pv-io-layer-grid', role: 'radiogroup', 'aria-label': 'Contenuto' });
  for (const L of EXPORT_LAYERS) {
    const b = h('button', { type: 'button', class: 'pv-io-layer', role: 'radio' }, icon(L.icon, 18), h('span', {}, L.label));
    b.addEventListener('click', () => { haptic('tick'); setLayer(L.id); });
    layerBtns.set(L.id, b);
    layerGrid.appendChild(b);
  }
  const layerNote = h('p', { class: 'pv-io-note' });
  const scaleSeg = segmented({ options: EXPORT_SCALES.map((v) => ({ value: v, label: `${v}×` })), value: scale,
    onChange: (v) => { haptic('tick'); scale = +v; settings.set('exportScale', scale); updateSize(); } });
  const transpToggle = toggle({ label: 'Sfondo trasparente', value: transparent, onChange: (v) => { if (layer === 'characters') return; transparent = v; settings.set('exportTransparent', v); updateSize(); renderPreview(); } });
  const cropToggle = frameRect ? toggle({ label: 'Ritaglia alla vignetta', value: crop, onChange: (v) => { crop = v; settings.set('exportCrop', v); updateSize(); renderPreview(); } }) : null;
  const guidesToggle = guidesShown ? toggle({ label: 'Includi le guide prospettiche', value: withGuides, onChange: (v) => { withGuides = v; settings.set('exportGuides', v); renderPreview(); } }) : null;
  const note = h('p', { class: 'pv-io-note' }, guidesShown
    ? 'Maniglie, selezione e altri strumenti a schermo non compaiono nell\'immagine. Le guide vanno solo nella scena completa.'
    : 'Gli strumenti a schermo non compaiono nell\'immagine. Le guide prospettiche si attivano in Camera › Guide.');
  const tabletBtn = button({ label: 'Invia al tablet', icon: 'tablet', onClick: () => run('tablet') });
  tabletBtn.classList.add('pv-io-export-tablet');

  function setLayer(id) {
    layer = id;
    settings.set('exportLayer', id);
    for (const [k, b] of layerBtns) { b.classList.toggle('active', k === id); b.setAttribute('aria-checked', String(k === id)); }
    layerNote.textContent = {
      all: 'Tutto quello che vedi, come sullo schermo.',
      characters: 'Solo i personaggi e gli oggetti che tengono in mano, su sfondo trasparente. Luci e ombre portate dall\'ambiente restano.',
      environment: 'La scena senza personaggi: ambienti, oggetti, paesaggio e sfondo.',
      set: 'Tre PNG con la stessa inquadratura e dimensione (scena, personaggi, ambiente): sovrapponili come livelli.',
    }[id];
    const forced = id === 'characters';
    transpToggle.setValue(forced || transparent);
    const inp = transpToggle.querySelector('input');
    if (inp) inp.disabled = forced;
    updateSize();
    renderPreview();
  }

  const body = h('div', { class: 'pv-io-export' },
    preview,
    h('div', { class: 'pv-io-export-opts' },
      section('Contenuto', [layerGrid, layerNote]),
      section('Risoluzione', [scaleSeg, sizeLabel]),
      section('Opzioni', [transpToggle, cropToggle, guidesToggle, note]),
      tabletBtn));
  const m = modal({
    title: share ? 'Condividi immagine' : 'Esporta immagine', icon: share ? 'share' : 'image', kind: 'sheet', body, className: 'pv-io-export-sheet',
    actions: share
      ? [{ label: 'Salva', icon: 'download', variant: 'ghost', onClick: () => { run('save'); return false; } }, { label: 'Condividi', icon: 'share', variant: 'primary', onClick: () => { run('share'); return false; } }]
      : [{ label: 'Condividi', icon: 'share', variant: 'ghost', onClick: () => { run('share'); return false; } }, { label: exporter.hasBridge ? 'Salva in Galleria' : 'Scarica PNG', icon: 'download', variant: 'primary', onClick: () => { run('save'); return false; } }],
  });

  let prevToken = 0, ready = false;
  async function renderPreview() {
    if (!ready) return;
    const tok = ++prevToken;
    try {
      const c = app.canvas;
      const l = previewLayer();
      const big = await exporter.capture({ height: Math.min(360, Math.round((c.clientHeight || 360) * 0.6)), transparent: transpOf(l), layer: l });
      if (tok !== prevToken) return;
      const out = compose(big);
      out.className = 'pv-io-export-canvas';
      preview.classList.toggle('checker', transpOf(l));
      preview.replaceChildren(out);
    } catch (e) { console.warn('[PosaViva] preview failed', e); preview.replaceChildren(icon('image', 30)); }
  }
  setLayer(layer);
  // after the enter transition: the capture blocks the main thread briefly
  setTimeout(() => { ready = true; renderPreview(); }, 260);

  let running = false;
  async function run(mode) {
    if (running) return;
    running = true;
    haptic('tick');
    const b = busy(layer === 'set' ? 'Preparo i livelli…' : 'Preparo l\'immagine…');
    try {
      await new Promise((r) => setTimeout(r, 30)); // let the progress dialog paint
      const files = await renderExports(ctx, { layer, scale, transparent, crop: crop && !!frameRect, guides: withGuides });
      if (mode === 'tablet') { b.close(); m.close('tablet'); await openTablet(ctx, files); return; }
      const r = mode === 'share' ? await exporter.shareFiles(files) : await exporter.saveFiles(files);
      b.close();
      if (r.ok) {
        m.close(mode);
        haptic('success');
        if (!r.shared) toast(files.length > 1 ? `${files.length} livelli salvati in ${r.where}` : `Immagine salvata in ${r.where}`, { kind: 'ok', ms: 2800 });
      } else if (!r.cancelled) toast(`Esportazione non riuscita: ${r.error}`, { kind: 'error', ms: 3500 });
    } catch (e) {
      b.close();
      (app.contextLost ? console.warn : console.error)(e);
      toast(`Esportazione non riuscita: ${e.message || e}`, { kind: 'error', ms: 3500 });
    } finally { running = false; }
  }
  return m;
}

// ---------------------------------------------------------------- settings
export const QUALITY_OPTS = [{ value: 'auto', label: 'Auto' }, { value: 'alta', label: 'Alta' }, { value: 'media', label: 'Media' }, { value: 'bassa', label: 'Bassa' }];
export const QUALITY_CAP = { auto: 2, alta: 2, media: 1.5, bassa: 1 };

export function currentQuality(ctx) {
  const rp = ctx.app.modules.render?.prefs;
  if (rp) return rp.auto ? 'auto' : (rp.quality || 'alta');
  return ctx.settings.get('quality') || 'auto';
}

/** Applies a quality level (render module when present, else a pixel-ratio cap). */
export function applyQuality(ctx, q) {
  const render = ctx.app.modules.render;
  ctx.settings.set('quality', q);
  if (typeof render?.setQuality === 'function') render.setQuality(q);
  else if (typeof ctx.app.setQuality === 'function') ctx.app.setQuality(q);
  else {
    const r = ctx.app.renderer;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY_CAP[q] || 2));
    ctx.app.invalidate();
  }
}

export function openSettings(ctx) {
  const { settings, scenes, app } = ctx;
  const P = app.projects;
  // voice commands (voice module): app.voice, also app.modules.voice; absent with ?only=…
  const voice = typeof app.voice?.openSettings === 'function' ? app.voice : app.modules.voice;
  const usage = h('div', { class: 'pv-io-setting-value' });
  const refreshUsage = () => {
    if (P) {
      const n = P.list().length, items = P.items().length;
      usage.textContent = `${n === 1 ? '1 progetto' : `${n} progetti`} · ${items === 1 ? '1 elemento' : `${items} elementi`} · ${formatBytes(P.usage())}`;
    } else { const n = scenes.list().length; usage.textContent = `${n === 1 ? '1 scena' : `${n} scene`} · ${formatBytes(store.usage())}`; }
  };
  refreshUsage();
  const row = (ic, label, sub, btnLabel, onClick) => h('div', { class: 'pv-io-setting-row' }, icon(ic, 20), h('div', { class: 'pv-io-setting-text' }, h('span', {}, label), h('small', {}, sub)),
    button({ label: btnLabel, small: true, onClick }));
  const body = h('div', { class: 'pv-io-settings' },
    section('Grafica', [
      h('div', { class: 'pv-io-setting-label' }, icon('gauge', 20), h('span', {}, 'Qualità di resa')),
      segmented({ options: QUALITY_OPTS, value: currentQuality(ctx), onChange: (v) => { haptic('tick'); applyQuality(ctx, v); } }),
      h('p', { class: 'pv-io-note' }, 'Auto: sceglie da sola in base al dispositivo. Alta: massimo dettaglio. Media: 60 fps, occlusione a riposo. Bassa: più fluida e consuma meno batteria.'),
    ]),
    section('Interazione', [
      settingToggle('vibrate', 'Vibrazione', 'Piccolo feedback al tocco', settings.get('haptics') !== false, (v) => { settings.set('haptics', v); if (v) haptic('medium'); }),
      settingToggle('sparkle', 'Suggerimenti', 'Consigli brevi la prima volta che apri uno strumento', settings.get('tips') !== false, (v) => settings.set('tips', v)),
      // pose module ("Tocco diretto": drag hands, feet and limbs by touching the body); absent with ?only=…
      typeof app.posing?.setPref === 'function'
        ? settingToggle('tap', 'Tocco diretto', 'Tocca e trascina mani, piedi, braccia e gambe direttamente sul corpo', app.posing.state.direct !== false, (v) => app.posing.setPref('direct', v))
        : null,
      // the voice module may be missing (?only=…) or still loading: the row appears only when it can open
      typeof voice?.openSettings === 'function'
        ? row('mic', 'Comandi vocali', 'Lingua, modalità offline / ibrida, chiave API Claude', 'Apri', () => { m.close(null); setTimeout(() => voice.openSettings(), 0); })
        : null,
    ]),
    // tablets / a pen already used here: S Pen options (io/pen.js)
    ctx.pen && (ctx.shell?.tablet || ctx.pen.state.seen) ? section('Penna (S Pen)', [
      settingToggle('hand', 'Ignora il palmo', 'Mentre la penna tocca o sfiora la vista, le dita e il palmo appoggiati non contano', ctx.pen.opt('penPalm'), (v) => ctx.pen.setOption('penPalm', v)),
      settingToggle('orbit', 'Tasto laterale: ruota la vista', 'Tieni premuto il tasto della penna e trascina per girare attorno alla scena', ctx.pen.opt('penBarrel'), (v) => ctx.pen.setOption('penBarrel', v)),
      settingToggle('pen', 'La penna non muove la vista', 'La penna serve solo a posare: la vista si gira con le dita (o con il tasto laterale)', ctx.pen.opt('penNoOrbit'), (v) => ctx.pen.setOption('penNoOrbit', v)),
      settingToggle('eye', 'Evidenzia la parte sotto la penna', 'In Posa e Mani, la parte del corpo sotto la punta si illumina prima del tocco', ctx.pen.opt('penHover'), (v) => ctx.pen.setOption('penHover', v)),
    ]) : null,
    section('Lingua', [
      h('div', { class: 'pv-io-setting-row static' }, icon('globe', 20), h('div', { class: 'pv-io-setting-text' }, h('span', {}, 'Lingua dell\'app'), h('small', {}, 'Altre lingue in arrivo')), h('span', { class: 'pv-io-setting-value' }, 'Italiano')),
    ]),
    section('Aiuto', [
      row('help', 'Guida', 'Istruzioni passo per passo di tutte le funzioni', 'Apri', () => { m.close(null); ctx.actions.openGuide(); }),
      row('bookOpen', 'Tutorial iniziale', 'Rivedi le schede di benvenuto e riattiva i suggerimenti', 'Ripristina', () => { m.close(null); ctx.actions.restartTutorial(); }),
    ]),
    section('Archivio', [
      h('div', { class: 'pv-io-setting-row' }, icon('storage', 20), h('div', { class: 'pv-io-setting-text' }, h('span', {}, P ? 'Progetti salvati' : 'Scene salvate'), usage),
        button({ label: 'Gestisci', small: true, onClick: () => { m.close(null); openScenes(ctx); } })),
      P && !P.persistent ? h('p', { class: 'pv-io-note warn' }, 'Questo dispositivo non permette di conservare l\'archivio: quello che salvi resta solo fino alla chiusura dell\'app. Esporta i progetti su file per non perderli.') : null,
      button({ label: P ? 'Elimina tutti i progetti' : 'Elimina tutte le scene salvate', icon: 'trash', variant: 'danger', small: true, onClick: async () => {
        const empty = P ? !P.items().length && P.list().length <= 1 && !P.sections(P.list()[0]?.id).length : !scenes.list().length;
        if (empty) { toast(P ? 'L\'archivio è già vuoto' : 'Non ci sono scene salvate', 1600); return; }
        const text = P ? 'Tutti i progetti, con sezioni, scene, paesaggi, personaggi e pose, verranno eliminati definitivamente. La scena aperta resta sullo schermo.'
          : 'Tutte le scene salvate verranno eliminate definitivamente. La scena aperta resta sullo schermo.';
        if (await confirmDialog(text, { title: P ? 'Eliminare tutti i progetti?' : 'Eliminare tutte le scene?', okLabel: 'Elimina tutto', danger: true, icon: 'trash' })) {
          await scenes.removeAll(); refreshUsage(); toast(P ? 'Archivio svuotato' : 'Scene eliminate', 1600);
        }
      } }),
    ]),
    h('button', { type: 'button', class: 'pv-io-about-link', onClick: () => { m.close(null); openInfo(ctx); } }, icon('info', 18), 'Info e crediti'),
  );
  const m = modal({ title: 'Impostazioni', icon: 'settings', kind: 'sheet', body, className: 'pv-io-settings-sheet' });
  return m;
}

function settingToggle(ic, label, sub, value, onChange) {
  const t = toggle({ label: '', value, onChange: (v) => { haptic('tick'); onChange(v); } });
  t.classList.add('pv-io-setting-row');
  t.prepend(icon(ic, 20), h('div', { class: 'pv-io-setting-text' }, h('span', {}, label), h('small', {}, sub)));
  t.querySelector(':scope > span:not(.pv-toggle-track):not(.pv-io-setting-text)')?.remove();
  return t;
}

// ---------------------------------------------------------------- info & credits
export function appVersion() {
  try { const d = JSON.parse(window.AndroidBridge?.getDeviceInfo?.() || '{}'); return { version: d.appVersion || '1.0', device: d }; } catch { return { version: '1.0', device: {} }; }
}

/** App logo: the splash / launcher artwork (wooden mannequin) when available. */
function brandLogo(ctx) {
  if (!ctx.logoSVG) return h('div', { class: 'pv-io-logo' }, icon('pose', 34));
  const el = h('div', { class: 'pv-io-logo art', 'aria-hidden': 'true' });
  el.innerHTML = ctx.logoSVG;
  return el;
}

export function openInfo(ctx) {
  const { version, device } = appVersion();
  const dev = device.model ? `${device.manufacturer ? device.manufacturer + ' ' : ''}${device.model} · Android ${device.release || ''}${device.maxRefreshRate ? ` · ${Math.round(device.maxRefreshRate)} Hz` : ''}` : null;
  const body = h('div', { class: 'pv-io-info' },
    h('div', { class: 'pv-io-brand' }, brandLogo(ctx), h('div', {}, h('div', { class: 'pv-io-brand-name' }, 'PosaViva'), h('div', { class: 'pv-io-brand-sub' }, `Versione ${version} · Manichini 3D posabili per fumettisti`))),
    section('Gesti', [
      h('ul', { class: 'pv-io-gestures' },
        h('li', {}, icon('tap', 20), h('span', {}, h('b', {}, 'Tocca'), ' una parte del corpo per selezionarla')),
        h('li', {}, icon('rotate', 20), h('span', {}, h('b', {}, 'Trascina gli anelli'), ' per ruotare l\'articolazione')),
        h('li', {}, icon('orbit', 20), h('span', {}, h('b', {}, 'Un dito'), ' sullo sfondo per girare attorno alla scena')),
        h('li', {}, icon('pinch', 20), h('span', {}, h('b', {}, 'Due dita'), ' per spostare e zoomare')),
        h('li', {}, icon('zoom', 20), h('span', {}, h('b', {}, 'Zoom rapido'), ' (in basso a destra) per inquadrare testa, mani o piedi'))),
      button({ label: 'Apri la guida completa', icon: 'help', small: true, onClick: () => { m.close(null); ctx.actions.openGuide(); } }),
    ]),
    section('Crediti', [
      h('p', { class: 'pv-io-credit' }, h('b', {}, 'Modello umano: MakeHuman. '), 'Mesh di base, target delle forme, scheletro ed occhi provengono dal progetto MakeHuman (makehumancommunity.org) e sono rilasciati con licenza ', h('b', {}, 'CC0 1.0'), ' (pubblico dominio). Grazie alla comunità MakeHuman!'),
      h('p', { class: 'pv-io-credit' }, h('b', {}, 'Motore 3D: three.js '), '(licenza MIT).'),
      h('p', { class: 'pv-io-credit' }, h('b', {}, 'Anatomia dei corpi: Blender Studio "Human Base Meshes". '), 'Corpi realistici di Dan Ulrich, licenza ', h('b', {}, 'CC0'), ' (pubblico dominio); forma e dettaglio scolpito trasferiti sul corpo MakeHuman.'),
      h('p', { class: 'pv-io-credit' }, h('b', {}, 'Oggetti, piante e rocce realistici: Poly Haven. '), 'Modelli 3D di polyhaven.com con licenza ', h('b', {}, 'CC0'), ' (pubblico dominio); elenco completo degli autori in assets/props/CREDITS.txt e assets/city/CREDITS.txt.'),
      h('p', { class: 'pv-io-credit' }, h('b', {}, 'Animali, edifici, veicoli e strade '), 'sono generati dal codice di PosaViva.'),
      h('p', { class: 'pv-io-credit muted' }, 'Il codice di PosaViva è originale: non include codice del programma MakeHuman.'),
      dev ? h('p', { class: 'pv-io-credit muted' }, `Dispositivo: ${dev}`) : null,
    ]),
  );
  const m = modal({ title: 'Info e crediti', icon: 'info', kind: 'sheet', body, className: 'pv-io-info-sheet' });
  return m;
}
