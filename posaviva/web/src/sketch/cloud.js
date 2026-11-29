// "Interpreta con Claude" (opt-in): the sketch as a PNG + the offline joint guess go to Claude
// with vision; the answer (2D joints in image coordinates, a relative depth per joint, the
// facing and a short pose name) is validated and goes through the same lift as the offline
// result. Same configuration as the voice commands' cloud mode: the model constant of
// voice/cloud.js, the key stored on this device by the voice settings (posaviva.voice), the
// official SDK in the browser with structured output. Never called without a key.
import { CLOUD_MODEL } from '../voice/cloud.js';
import { loadSettings } from '../voice/settings.js';
import { JOINTS } from './recognize.js';

const FACING_IDS = ['front', 'q-left', 'p-left', 'q-right', 'p-right', 'back'];

const INSTRUCTIONS = `Sei il riconoscitore di schizzi di PosaViva, un'app per fumettisti che mette in posa personaggi 3D.
Ricevi l'immagine di uno schizzo a mano (omino stilizzato o disegno di gesto, tratti neri su bianco) e una prima stima automatica delle articolazioni.
Restituisci la posizione 2D di ogni articolazione nell'immagine (x e y da 0 a 1, origine in alto a sinistra, y verso il basso), una profondità relativa z da -1 a 1 (positiva = verso chi guarda, 0 = sul piano del bacino), l'orientamento del corpo e un nome breve della posa in italiano (2-4 parole).
Regole:
- "L" e "R" sono il lato sinistro e destro DEL PERSONAGGIO (se è di fronte, la sua sinistra è a destra nell'immagine).
- head = centro della testa, neck = base del collo, pelvis = centro del bacino, hand = polso/mano, foot = caviglia/piede.
- Se una parte non è disegnata, mettila in una posizione naturale coerente con il resto.
- facing: front (di fronte), back (di spalle), q-left / q-right (tre quarti verso sinistra / destra dell'immagine), p-left / p-right (di profilo verso sinistra / destra).
- Scegli la profondità che rende la posa anatomicamente naturale (le ginocchia si piegano all'indietro, i gomiti non si piegano al contrario).`;

/** Draws the strokes on a white square PNG. Returns {data (base64), box {x, y, size}}. */
export function sketchPNG(strokes, px = 512) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of strokes) for (const q of p) { minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x); minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y); }
  const size = Math.max(maxX - minX, maxY - minY, 1e-3) * 1.2;
  const box = { x: (minX + maxX) / 2 - size / 2, y: (minY + maxY) / 2 - size / 2, size };
  const cv = document.createElement('canvas');
  cv.width = cv.height = px;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, px, px);
  g.strokeStyle = '#111'; g.lineWidth = Math.max(3, px / 120); g.lineCap = 'round'; g.lineJoin = 'round';
  for (const p of strokes) {
    g.beginPath();
    p.forEach((q, i) => { const x = ((q.x - box.x) / size) * px, y = ((q.y - box.y) / size) * px; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.stroke();
  }
  return { data: cv.toDataURL('image/png').split(',')[1], box };
}

async function schemaOf() {
  const z = await import('zod/v4');
  const J = z.object({ x: z.number(), y: z.number(), z: z.number() });
  const shape = {};
  for (const n of JOINTS) shape[n.replace('.', '_')] = J;
  return z.object({ name: z.string().describe('nome breve della posa, in italiano'), facing: z.enum(FACING_IDS), joints: z.object(shape) });
}

/** true when the cloud reading can run (a key is stored by the voice settings) */
export function cloudReady() { return !!loadSettings().apiKey; }

/**
 * Asks Claude. strokes / guess in canvas-height units (y down). Returns {ok: true, joints, depth,
 * facing, name} (joints back in canvas units) or {ok: false, reason, message}.
 */
export async function interpretSketch(strokes, guess, { signal, client } = {}) {
  const { apiKey } = loadSettings();
  if (!apiKey && !client) return { ok: false, reason: 'nokey', message: 'Serve la chiave API di Claude: aggiungila in Impostazioni › Comandi vocali (modalità Ibrida)' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false && !client) return { ok: false, reason: 'offline', message: 'Sei offline' };
  if (!strokes?.length) return { ok: false, reason: 'empty', message: 'Disegna prima una figura' };
  let Anthropic, zodOutputFormat, schema;
  try {
    ({ zodOutputFormat } = await import('@anthropic-ai/sdk/helpers/zod'));
    if (!client) Anthropic = (await import('@anthropic-ai/sdk')).default;
    schema = await schemaOf();
  } catch (e) { return { ok: false, reason: 'sdk', message: String(e?.message || e) }; }
  const api = client || new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 60000 });
  const { data, box } = sketchPNG(strokes);
  const toImg = (q) => ({ x: +((q.x - box.x) / box.size).toFixed(3), y: +((q.y - box.y) / box.size).toFixed(3) });
  const guessTxt = guess ? JSON.stringify(Object.fromEntries(Object.entries(guess).map(([k, v]) => [k, toImg(v)]))) : '(nessuna)';
  let msg;
  try {
    msg = await api.messages.parse({
      model: CLOUD_MODEL,
      max_tokens: 16000,
      system: INSTRUCTIONS,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data } },
        { type: 'text', text: `Stima automatica (coordinate dell'immagine): ${guessTxt}` },
      ] }],
      output_config: { format: zodOutputFormat(schema), effort: 'low' },
    }, signal ? { signal } : undefined);
  } catch (e) {
    const st = e?.status;
    const message = e?.name === 'AbortError' ? 'Annullato' : st === 401 || st === 403 ? 'Chiave API non valida' : st === 429 ? 'Troppe richieste a Claude, riprova tra poco' : 'Claude non raggiungibile';
    return { ok: false, reason: 'api', message };
  }
  if (msg?.stop_reason === 'refusal') return { ok: false, reason: 'refusal', message: 'Claude ha rifiutato la richiesta' };
  return validate(msg?.parsed_output, box);
}

/** Validates the answer and maps it back to canvas units. Exported for tests. */
export function validate(out, box) {
  if (!out || typeof out !== 'object' || !out.joints) return { ok: false, reason: 'invalid', message: 'Risposta non valida' };
  const joints = {}, depth = {};
  for (const n of JOINTS) {
    const j = out.joints[n.replace('.', '_')];
    if (!j || ![j.x, j.y].every(Number.isFinite) || j.x < -0.2 || j.x > 1.2 || j.y < -0.2 || j.y > 1.2) return { ok: false, reason: 'invalid', message: 'Risposta non valida' };
    joints[n] = { x: box.x + j.x * box.size, y: box.y + j.y * box.size };
    depth[n] = Number.isFinite(j.z) ? Math.max(-1, Math.min(1, j.z)) : 0;
  }
  // a skeleton too small to be a figure
  const h = Math.hypot(joints.head.x - joints.pelvis.x, joints.head.y - joints.pelvis.y);
  if (h < box.size * 0.05) return { ok: false, reason: 'invalid', message: 'Risposta non valida' };
  const facing = FACING_IDS.includes(out.facing) ? out.facing : 'front';
  const name = String(out.name || '').trim().slice(0, 40);
  return { ok: true, joints, depth, facing, name };
}
