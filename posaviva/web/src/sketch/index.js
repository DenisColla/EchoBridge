// Schizzo -> posa (C10): sketch a stick figure / gesture over the view, the offline recognizer
// fits a 2D skeleton (recognize.js), the lift maps it onto the selected character's rig with
// plausible depth (lift.js), applied as ONE undo step. Joints are draggable ("Correggi punti"),
// limbs can be flipped front / back, the body view chosen; optional "Interpreta con Claude"
// (cloud.js, same configuration as the voice commands). The last sketch of a character is kept
// in ch.data.sketch (saved with the scene, restored by undo) and reopens with it.
//
// app.sketch = {
//   open(ch?), close(), isOpen, pad              UI
//   recognize(strokes) -> {joints, guessed, method}   offline recognizer (canvas-height units)
//   apply(ch, state) -> Promise<bool>            lift + one undo step ('posa da schizzo')
//   interpret(state, signal) -> Promise<{ok,…}>  cloud reading (needs the voice key)
// }
import './sketch.css';
import { toast } from '../ui/kit.js';
import { SketchPad } from './pad.js';
import { recognize } from './recognize.js';
import { applyLift } from './lift.js';

export function create(app) {
  let pad = null;
  const getPad = () => {
    if (!pad) {
      pad = new SketchPad({
        app,
        onApply: (st) => api.apply(pad.ch, st),
        onCloud: (st, signal) => api.interpret(st, signal),
        cloudReady: () => { try { return !!JSON.parse(localStorage.getItem('posaviva.voice') || '{}').apiKey; } catch { return false; } },
      });
    }
    return pad;
  };

  const api = {
    get isOpen() { return !!pad?.isOpen; },
    get pad() { return getPad(); },
    open(ch = app.selection.character) {
      ch = ch || app.characters[0];
      if (!ch) { toast('Aggiungi prima un personaggio', { kind: 'info' }); return false; }
      if (app.selection.character !== ch) app.select(ch, null);
      app.voice?.close?.();
      getPad().open(ch, ch.data?.sketch || null);
      return true;
    },
    close: () => pad?.close(),
    recognize: (strokes) => recognize(strokes),
    async apply(ch, st) {
      if (!ch || !app.characters.includes(ch) || !st?.joints) return false;
      const pk = pad && pad.ch === ch ? pad.pack() : { ...st };
      try {
        await app.history.batch('posa da schizzo', async () => {
          app.posing.resetPose(ch); // rest pose, contacts released
          applyLift(app, ch, st);
          if (st.ground !== false) app.posing.dropToGround(ch);
          ch.data.sketch = JSON.parse(JSON.stringify(pk));
          ch.dispatchEvent({ type: 'placement' });
          app.dispatchEvent({ type: 'placement', character: ch });
          ch.dispatchEvent({ type: 'pose' });
          app.commit('posa da schizzo');
        });
      } catch (e) {
        console.error('[sketch] apply', e);
        toast('Non sono riuscito ad applicare la posa', { kind: 'error' });
        return false;
      }
      app.invalidate();
      toast(st.name ? `Posa applicata: ${st.name}` : 'Posa applicata (Annulla per tornare indietro)', { kind: 'ok', ms: 1800 });
      return true;
    },
    async interpret(st, signal) {
      const { interpretSketch, cloudReady } = await import('./cloud.js');
      if (!cloudReady()) {
        toast('«Interpreta con Claude» usa la tua chiave API: aggiungila in Comandi vocali › Ibrida. Senza chiave lo schizzo è riconosciuto offline.', {
          kind: 'info', action: app.voice ? { label: 'Impostazioni', onClick: () => app.voice.openSettings() } : undefined,
        });
        return { ok: false, reason: 'nokey' };
      }
      const r = await interpretSketch(st.strokes, st.joints, { signal });
      if (!r.ok) { toast(`${r.message || 'Errore'}: resta il riconoscimento offline`, { kind: 'warning' }); return r; }
      // the pad keeps the front-view convention (the figure's left on the screen's right): a
      // figure seen from behind comes back with its own sides, swapped here
      if (r.facing === 'back') {
        const sw = (o) => Object.fromEntries(Object.entries(o).map(([n, v]) => [n.replace(/\.(L|R)$/, (m, s) => (s === 'L' ? '.R' : '.L')), v]));
        r.joints = sw(r.joints); r.depth = sw(r.depth);
      }
      toast(r.name ? `Claude: ${r.name}` : 'Schizzo interpretato da Claude', { kind: 'ok', ms: 1600 });
      return r;
    },
  };
  app.sketch = api;

  // voice: "disegna la posa", "schizzo", "posa da schizzo di Anna"
  app.direction?.registerVoice?.({
    id: 'sketch',
    priority: 5,
    match(text, ctx) {
      const s = ctx.s || String(text).toLowerCase();
      if (!/\b(schizz\w*|disegn\w* (la |una )?(posa|figura|omino))\b/.test(s)) return null;
      const who = ctx.findPeople?.(text)?.[0] || ctx.selected || app.characters[0] || null;
      return { ch: who };
    },
    run(m) {
      if (!m.ch) return { done: [], failed: ['non c\'è un personaggio a cui dare la posa'] };
      setTimeout(() => api.open(m.ch), 0);
      return `Disegna la posa di ${m.ch.name}`;
    },
  });

  return {
    onCharacterRemoved(ch) { if (pad?.ch === ch) pad.close(); },
  };
}
