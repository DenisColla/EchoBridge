// Offline Italian voice commands for the sequence, through the Regia voice hooks
// (app.direction.registerVoice: matched before the scene parser, run as one undo step).
//   "vignetta successiva" / "nuova vignetta"          "continua la vignetta"
//   "duplica la vignetta"   "elimina la vignetta (3)"  "sposta la vignetta a sinistra / a destra"
//   "vai alla vignetta 3 / precedente / successiva / prima / ultima"
//   "prima e dopo" / "confronta con la precedente"    "lettura in miniatura" / "mostra la pagina"
//   "controlla la continuità"                          "allinea alla vignetta precedente"
//   "aggiungi un balloon (a Marco) (che dice …)"       "inizia la sequenza"

const NUM = { uno: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10,
  prima: 1, primo: 1, seconda: 2, secondo: 2, terza: 3, terzo: 3, quarta: 4, quarto: 4, quinta: 5, quinto: 5,
  sesta: 6, sesto: 6, settima: 7, ottava: 8, nona: 9, decima: 10 };
const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, "'").replace(/[.,;:!?"«»]/g, ' ').replace(/\s+/g, ' ').trim();
const V = '(?:vignetta|vignette|riquadro|inquadratura del fumetto)';

function which(word, seq) {
  if (!word) return null;
  if (/^\d+$/.test(word)) return +word - 1;
  if (/precedente|indietro/.test(word)) return seq.cur - 1;
  if (/successiva|seguente|dopo|avanti/.test(word)) return seq.cur + 1;
  if (/ultima/.test(word)) return seq.count - 1;
  if (NUM[word]) return NUM[word] - 1;
  return null;
}

export function registerVoice(app, seq) {
  const dir = app.direction;
  if (!dir?.registerVoice) return;
  dir.registerVoice({
    id: 'sequence',
    priority: 5,
    match(text) {
      const s = norm(text);
      if (!/vignett|balloon|nuvolett|fumett|prima e dopo|miniatura|continuita|pagina|sequenza/.test(s)) return null;
      let m;
      if ((m = s.match(new RegExp(`(?:vai|torna|passa|apri|mostra(?:mi)?)\\s+(?:alla|la|l')?\\s*${V}\\s+(\\d+|\\w+)`)))) {
        const i = which(m[1], seq);
        if (i != null) return { op: 'go', i };
      }
      if ((m = s.match(new RegExp(`^(?:alla )?${V} (precedente)$`))) && seq.count) {
        return { op: 'go', i: which(m[1], seq) };
      }
      if (/(?:inizia|comincia|crea|avvia)\s+(?:la |una )?sequenza/.test(s)) return { op: 'start' };
      if (/continua\s+(?:la\s+)?vignetta/.test(s)) return { op: 'continue' };
      if (new RegExp(`(?:nuova|altra|aggiungi (?:una )?(?:nuova )?)\\s*${V}|${V} successiva|${V} dopo`).test(s)) return { op: 'next' };
      if ((m = s.match(new RegExp(`duplica\\s+(?:la\\s+)?${V}(?:\\s+(\\d+|\\w+))?`)))) return { op: 'dup', i: which(m[1], seq) ?? seq.cur };
      if ((m = s.match(new RegExp(`(?:elimina|cancella|togli|rimuovi)\\s+(?:la\\s+)?${V}(?:\\s+(\\d+|\\w+))?`)))) return { op: 'del', i: which(m[1], seq) ?? seq.cur };
      if ((m = s.match(new RegExp(`sposta\\s+(?:la\\s+)?${V}(?:\\s+\\d+)?\\s+(?:a |in |piu )?(sinistra|destra|prima|dopo|indietro|avanti)`)))) {
        const n = s.match(new RegExp(`${V}\\s+(\\d+)`));
        return { op: 'move', i: n ? +n[1] - 1 : seq.cur, d: /sinistra|prima|indietro/.test(m[1]) ? -1 : 1 };
      }
      if (/prima e dopo|confronta(?:la)?\s+(?:con\s+)?(?:la\s+)?(?:vignetta\s+)?precedente/.test(s)) return { op: 'compare' };
      if (/lettura in miniatura|(?:mostra|vedi|apri|fammi vedere)\s+(?:la\s+)?pagina|anteprima (?:della )?pagina|tutte le vignette/.test(s)) return { op: 'page' };
      if (/allinea\s+(?:alla\s+)?(?:vignetta\s+)?precedente|stessa continuita/.test(s)) return { op: 'align' };
      if (/controlla\s+(?:la\s+)?continuita|errori di continuita/.test(s)) return { op: 'check' };
      if ((m = s.match(/(?:aggiungi|metti|crea)\s+(?:un |una )?(balloon|nuvoletta|fumetto|pensiero|didascalia)(?:\s+(?:a|per|di|sopra)\s+(?!che\b)(\S+))?(?:\s+che (?:dice|pensa|urla)\s+(.+))?$/))) {
        if (m[1] === 'fumetto' && !m[2] && !m[3]) return null; // "un fumetto" can be an object
        const kind = m[1] === 'pensiero' || /che pensa/.test(s) ? 'pensa' : m[1] === 'didascalia' ? 'didascalia' : /che urla/.test(s) ? 'urla' : 'parla';
        // the original casing of the spoken line
        const raw = String(text).match(/che\s+(?:dice|pensa|urla)\s+(.+)$/i);
        return { op: 'balloon', who: m[2] || null, text: raw ? raw[1].trim().replace(/^["«]|["»]$/g, '') : '', kind };
      }
      return null;
    },
    async run(m) {
      const fail = (t) => { throw Object.assign(new Error(t), { direction: true }); };
      const range = (i) => { if (i == null || i < 0 || i >= seq.count) fail(seq.count ? `Non c'è la vignetta ${i == null ? '' : i + 1}`.trim() : 'Non ci sono vignette: di\' "nuova vignetta"'); };
      switch (m.op) {
        case 'start': await seq.start(); return 'Sequenza iniziata: vignetta 1';
        case 'next': await seq.next(); return `Vignetta ${seq.cur + 1} creata`;
        case 'continue': await seq.continueNext(); return `Vignetta ${seq.cur + 1}: cambia quello che serve`;
        case 'dup': if (seq.count) range(m.i); await seq.duplicate(m.i); return `Vignetta ${m.i + 1} duplicata`;
        case 'del': range(m.i); await seq.remove(m.i); return `Vignetta ${m.i + 1} eliminata`;
        case 'move': range(m.i); range(m.i + m.d); await seq.move(m.i, m.d); return `Vignetta spostata ${m.d < 0 ? 'prima' : 'dopo'}`;
        case 'go': range(m.i); if (m.i === seq.cur) return `Sei già sulla vignetta ${m.i + 1}`; await seq.go(m.i); return `Vignetta ${m.i + 1}`;
        case 'compare': if (seq.cur < 1) fail('Il confronto è disponibile dalla seconda vignetta'); seq.compare(); return 'Prima / Dopo';
        case 'page': range(0); seq.page(); return 'Lettura in miniatura';
        case 'check': range(0); seq.openContinuity(); return 'Controllo della continuità';
        case 'align': if (seq.cur < 1) fail('Serve una vignetta precedente'); await seq.align(seq.cur); return 'Vestiti, capelli, oggetti e luci come nella vignetta precedente';
        case 'balloon': {
          let anchor;
          if (m.who) {
            const ch = app.characters.find((c) => norm(c.name) === norm(m.who)) || app.characters.find((c) => norm(c.name).startsWith(norm(m.who)));
            if (!ch && !/^(lui|lei|questo|questa)$/.test(norm(m.who))) fail(`Non trovo ${m.who}`);
            anchor = ch ? ch.id : undefined;
          }
          await seq.addBalloon({ text: m.text, kind: m.kind, anchor });
          return m.text ? `Balloon: «${m.text}»` : 'Balloon aggiunto: scrivi il testo';
        }
        default: return null;
      }
    },
  });
}
