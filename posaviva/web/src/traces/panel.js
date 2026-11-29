// "Tracce" tool (Aspetto › Tracce): where (skin / a garment / everything), which trace,
// which body zone and how much; a paint brush; ready-made looks.
import { h, section, slider, segmented, chips, toggle, button, haptic, icon } from '../ui/kit.js';

export function buildTracesPanel(el, app, api) {
  let ch = null;
  const ui = { target: 'all', type: 'mud', region: 'legs' };

  const targetHost = h('div', { class: 'pv-tr-targets' });
  let targetChips = null;
  const typeChips = chips({
    items: api.TYPES.map((t) => ({ id: t.id, label: t.label })), value: ui.type,
    onSelect: (id) => { haptic('tick'); ui.type = id; if (api.paint.on) api.setPaint({ type: id, erase: false }); sync(); },
  });
  const regionSeg = segmented({
    options: api.REGIONS.map((r) => ({ value: r.id, label: r.label })), value: ui.region,
    onChange: (v) => { haptic('tick'); ui.region = v; sync(); },
  });
  const amount = slider({
    label: 'Quantità', min: 0, max: 1, step: 0.01, value: 0,
    format: (v) => Math.round(v * 100) + '%',
    onInput: (v) => { if (ch) api.set(ch, { target: ui.target, type: ui.type, region: ui.region, amount: v }, false); },
    onChange: () => { if (ch) app.commit('tracce'); refreshMeta(); },
  });

  // brush
  const paintBtn = button({ label: 'Dipingi', icon: 'edit', onClick: () => {
    haptic('tick');
    const on = !api.paint.on;
    api.setPaint({ on, type: ui.type, target: ui.target });
    if (on) app.shell?.hint?.('Trascina sul personaggio per dipingere; fuori dal corpo la vista ruota', 3200);
  } });
  const eraseT = toggle({ label: 'Gomma', value: false, onChange: (v) => api.setPaint({ erase: v }) });
  const sizeS = slider({
    label: 'Pennello', min: 0.01, max: 0.12, step: 0.005, value: api.paint.size,
    format: (v) => Math.round(v * 100) + ' cm',
    onInput: (v) => api.setPaint({ size: v }),
  });

  const looks = chips({
    items: api.LOOKS.map((l) => ({ id: l.id, label: l.label })), value: null,
    onSelect: (id) => { if (!ch) return; haptic('tick'); api.look(ch, id, 'tracce: ' + api.LOOKS.find((l) => l.id === id).label.toLowerCase()); sync(); },
  });
  const clearBtn = button({ label: 'Pulisci qui', icon: 'reset', small: true, onClick: () => { if (!ch) return; haptic('tick'); api.clear(ch, ui.target); sync(); } });
  const meta = h('div', { class: 'pv-tr-meta' });

  const empty = h('div', { class: 'pv-body-empty' },
    icon('user', 30),
    h('strong', {}, 'Nessun personaggio selezionato'),
    h('span', {}, 'Tocca un personaggio nella scena o sceglilo dall\'elenco.'));
  const body = h('div', { class: 'pv-tr-panel' },
    section('Su', [targetHost]),
    section('Traccia', [typeChips, h('div', { class: 'pv-tr-label' }, 'Zona'), regionSeg, amount]),
    section('Pennello', [h('div', { class: 'pv-tr-row' }, paintBtn, eraseT), sizeS, h('div', { class: 'pv-tr-hint' }, 'Con Dipingi attivo trascina il dito sul personaggio: la traccia scelta si deposita dove passi.')]),
    section('Look pronti', [looks, h('div', { class: 'pv-tr-row' }, clearBtn, meta)]),
  );
  el.append(empty, body);

  function buildTargets() {
    const items = api.targets(ch).map((t) => ({ id: t.key, label: t.label }));
    if (!items.some((t) => t.id === ui.target)) ui.target = 'all';
    const key = items.map((t) => t.id).join('|');
    if (targetChips && targetChips.dataset.key === key) { targetChips.setValue(ui.target); return; }
    targetChips = chips({ items, value: ui.target, onSelect: (id) => { haptic('tick'); ui.target = id; if (api.paint.on) api.setPaint({ target: id }); sync(); } });
    targetChips.dataset.key = key;
    targetHost.replaceChildren(targetChips);
  }

  function refreshMeta() { meta.textContent = ch && api.has(ch) ? 'Tracce presenti' : 'Nessuna traccia'; }

  function sync() {
    ch = app.selection.character;
    empty.style.display = ch ? 'none' : '';
    body.style.display = ch ? '' : 'none';
    if (!ch) return;
    buildTargets();
    typeChips.setValue(ui.type);
    regionSeg.setValue(ui.region);
    amount.setValue(api.get(ch, ui.target, ui.type, ui.region));
    paintBtn.classList.toggle('primary', api.paint.on);
    paintBtn.querySelector('span').textContent = api.paint.on ? 'Dipingi: attivo' : 'Dipingi';
    eraseT.querySelector('input').checked = api.paint.erase;
    refreshMeta();
  }

  const onApp = () => { if (el.isConnected) sync(); };
  app.addEventListener('selection', onApp);
  app.addEventListener('loaded', onApp);
  app.addEventListener('history', onApp);
  app.clothing?.manager?.addEventListener?.('change', onApp);
  api.on(onApp);
  return { onShow: sync, onHide: () => { if (api.paint.on) api.setPaint({ on: false }); } };
}
