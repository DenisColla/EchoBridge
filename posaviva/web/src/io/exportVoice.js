// Offline Italian voice commands for export, camera lens shift and the "Due toni" style.
// Registered through the shared voice hook (app.direction.registerVoice: matched before the
// scene parser; each run is ONE undo step 'comando vocale').
//   "esporta solo i personaggi" / "esporta solo l'ambiente" / "esporta tutti i livelli"
//   "esporta l'immagine" · "invia al tablet" · "esporta il progetto"
//   "stile due toni" · "verticali dritte" · "decentra in alto / in basso / a destra / a sinistra"
//   "azzera il decentramento" · "china più spessa / più sottile"
import { openTablet } from './tablet.js';
import { exportProjectFile } from './projectFile.js';

const N = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’`´‘]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();

const RULES = [
  { id: 'tablet', re: /\b(invia|manda|spedisci|passa)\b.*\btablet\b/ },
  { id: 'project', re: /\b(esporta|salva su file|condividi)\b.*\bprogett/ },
  { id: 'set', re: /\b(esporta|salva)\b.*\b(tutti i livelli|i livelli|livelli separati|per livelli)\b/ },
  { id: 'characters', re: /\b(esporta|salva)\b.*\bsolo\b.*\b(personagg|persone|figure)/ },
  { id: 'environment', re: /\b(esporta|salva)\b.*\bsolo\b.*\b(ambiente|sfondo|scenografia|fondale)/ },
  { id: 'image', re: /^(esporta|salva) (l'|la |un'|una )?(immagine|png|scena in png|vignetta)$/ },
  { id: 'twotone', re: /\b(stile|resa|passa a|metti)\b.*\bdue toni\b|^due toni$/ },
  { id: 'level', re: /\b(verticali|camera) (dritte|dritta|in bolla|parallele)\b|\braddrizza (le )?verticali\b/ },
  { id: 'shiftReset', re: /\b(azzera|togli|rimuovi)\b.*\bdecentr/ },
  { id: 'shift', re: /\bdecentr\w* (in |verso )?(alto|su|basso|giu|destra|sinistra)\b/ },
  { id: 'inkUp', re: /\b(china|linea|linee|contorni)\b.*\b(piu spess|piu grosse|piu grossa|piu marcat)/ },
  { id: 'inkDown', re: /\b(china|linea|linee|contorni)\b.*\b(piu sottil|piu fin|meno marcat)/ },
];

export function registerExportVoice(ctx) {
  const { app } = ctx;
  const reg = app.direction?.registerVoice;
  if (typeof reg !== 'function') return null;
  return reg({
    id: 'export',
    priority: -1,
    match(text) {
      const s = N(text);
      for (const r of RULES) { const m = s.match(r.re); if (m) return { id: r.id, s, m }; }
      return null;
    },
    async run({ id, s }) {
      const ui = app.modules.ui;
      const cam = app.sceneTools?.camera;
      const render = app.modules.render;
      switch (id) {
        case 'tablet': setTimeout(() => openTablet(ctx), 0); return 'Apro «Invia al tablet»';
        case 'project': setTimeout(() => exportProjectFile(ctx), 0); return 'Esporto il progetto';
        case 'set': case 'characters': case 'environment': case 'image': {
          const layer = id === 'image' ? 'all' : id;
          setTimeout(() => ui?.openExport({ layer }), 0);
          return { set: 'Esportazione: tutti i livelli', characters: 'Esportazione: solo personaggi', environment: 'Esportazione: solo ambiente', all: 'Esportazione: scena completa' }[layer];
        }
        case 'twotone':
          if (!render) return { failed: ['stili non disponibili'] };
          await render.setStyle('twotone');
          return 'Stile «Due toni»';
        case 'level':
          if (!cam?.levelVerticals) return { failed: ['camera non disponibile'] };
          return cam.levelVerticals({ commit: true }) ? 'Verticali dritte' : { failed: ['inclinazione troppo forte per raddrizzare le verticali'] };
        case 'shiftReset': cam?.setShift(0, 0, { commit: true }); return 'Decentramento azzerato';
        case 'shift': {
          if (!cam?.setShift) return { failed: ['camera non disponibile'] };
          const d = 0.1;
          if (/alto|su\b/.test(s)) cam.setShift(cam.shift.x, cam.shift.y + d, { commit: true });
          else if (/basso|giu/.test(s)) cam.setShift(cam.shift.x, cam.shift.y - d, { commit: true });
          else if (/destra/.test(s)) cam.setShift(cam.shift.x + d, cam.shift.y, { commit: true });
          else cam.setShift(cam.shift.x - d, cam.shift.y, { commit: true });
          return `Decentramento ${Math.round(cam.shift.y * 100)}% verticale, ${Math.round(cam.shift.x * 100)}% orizzontale`;
        }
        case 'inkUp': case 'inkDown': {
          if (!render) return { failed: ['stili non disponibili'] };
          const st = render.getSettings();
          const w = Math.max(0.5, Math.min(8, (st.inkWidth || 1.5) + (id === 'inkUp' ? 0.5 : -0.5)));
          render.set({ inkWidth: w, outline: { [st.style]: true } });
          return `Spessore china ${String(w).replace('.', ',')} px`;
        }
        default: return false;
      }
    },
  });
}
