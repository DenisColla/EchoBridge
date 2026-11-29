// Regia › Dialogo — Italian voice / text commands (offline, through app.direction.registerVoice).
// Each run is one undo step ('comando vocale'); the matchers are specific (a dialogue verb and
// the people it names) so scene commands still reach the parser.
//   "Marco parla con Anna", "Marco dice ad Anna, indicandola", "Anna sussurra a Marco"
//   "Anna risponde", "Anna risponde ironica", "scambia la battuta", "ora parla lei"
//   "guardatevi", "Anna e Marco si guardano", "Anna guarda Marco", "Luca guarda la camera",
//   "tutti guardano Anna", "smettete di guardarvi", "scollega gli sguardi"
//   "Anna annuisce", "Marco ascolta perplesso", "Anna ascolta sorpresa" (reactions)
//   "bocca aperta" / "bocca a O" / "labbra chiuse", "conta con le dita", "a mano aperta"

/** adjectives / adverbs -> face preset of who speaks */
const FACE_WORDS = [
  [/\b(ironic[oaie]|ironicamente|con ironia|sarcastic[oa])\b/, 'irony'],
  [/\b(sospettos[oa]|con sospetto|sospettando|diffident[ei])\b/, 'suspicion'],
  [/\b(sollevat[oa]|con sollievo)\b/, 'relief'],
  [/\b(stanc[oa]|stanchezza|esaust[oa]|sfinit[oa])\b/, 'tired'],
  [/\b(dubbios[oa]|con dubbio|incert[oa])\b/, 'doubt'],
  [/\b(sussurr\w*|sottovoce|bisbigli\w*|a bassa voce)\b/, 'whisper'],
  [/\b(rassegnat[oa]|con rassegnazione)\b/, 'resigned'],
  [/\b(imbarazzat[oa]|con imbarazzo|timid[oa])\b/, 'shy'],
  [/\b(arrabbiat[oa]|furios[oa]|infuriat[oa]|con rabbia|seccat[oa])\b/, 'angry'],
  [/\b(trist[ei]|con tristezza|abbattut[oa])\b/, 'sad'],
  [/\b(stupit[oa]|stupore|meravigliat[oa])\b/, 'surprised'],
  [/\b(sorridente|sorridendo|sorriso|allegr[oa]|felice)\b/, 'smile'],
  [/\b(seri[oa]|neutr[oa]|impassibile)\b/, 'neutral'],
];
/** listener reactions */
const REACT_WORDS = [
  [/\b(annuisce|annuiscono|annuendo|fa si con la testa|dice di si)\b/, 'nod'],
  [/\b(sorpres[oa]|stupit[oa]|sbalordit[oa])\b/, 'surprised'],
  [/\b(scettic[oa]|perpless[oa]|poco convint[oa])\b/, 'skeptical'],
  [/\b(sorride|sorridente|sorridendo)\b/, 'smile'],
  [/\b(offes[oa]|si offende|risentit[oa]|permalos[oa])\b/, 'offended'],
  [/\b(pensieros[oa]|pensa|riflette|assort[oa])\b/, 'thinking'],
  [/\b(ascolta|ascoltano|attent[oa])\b/, 'listen'],
];
const GESTURE_WORDS = [
  [/\b(indicandol[oa]|indica(ndo)?|puntando il dito)\b/, 'point'],
  [/\b(palm[oi] in su|palmi aperti|allarga le braccia)\b/, 'palm'],
  [/\b(mano aperta|a mano aperta|gesticola\w*)\b/, 'open'],
  [/\b(pugno|pugni|col pugno|con il pugno)\b/, 'fist'],
  [/\b(conta\w*( con| sulle)? (le )?dita|contando)\b/, 'count'],
  [/\b(senza gest\w*|nessun gesto|mani ferme)\b/, 'none'],
];
const MOUTH_WORDS = [
  [/\b(bocca (a |ad )?o|labbra (a |ad )?o|bocca tonda|labbra tonde)\b/, 'O'],
  [/\b(bocca (a |ad )?e|labbra larghe)\b/, 'E'],
  [/\b(bocca chiusa|labbra chiuse|bocca (a |ad )?m|labbra strette)\b/, 'M'],
  [/\b(bocca (a |ad )?a|bocca aperta|a bocca aperta)\b/, 'A'],
  [/\b(bocca a riposo|bocca rilassata|smette di parlare)\b/, 'rest'],
];
const find = (list, s) => { for (const [re, id] of list) if (re.test(s)) return id; return null; };

const TALK_VERB = /(^|\s)(parla|parlano|dice|chiede|domanda|spiega|racconta|sussurra|bisbiglia|grida|urla|si rivolge|discute)(\s|$)/;

export function registerDialogueVoice(dir, { gaze, talk, actions }) {
  /** the other person of a command: named second, else the pair partner of `a`, else the nearest */
  const partnerOf = (a, named, ctx) => {
    const b = named.find((c) => c !== a);
    if (b) return b;
    const [p, q] = ctx.pair;
    if (p === a && q) return q;
    if (q === a && p) return p;
    return ctx.people.filter((c) => c !== a).sort((x, y) => ctx.dir.distance(a, x) - ctx.dir.distance(a, y))[0] || null;
  };
  const opts = (s) => {
    const o = {};
    const f = find(FACE_WORDS, s); if (f) o.face = f;
    const g = find(GESTURE_WORDS, s); if (g) o.g = g;
    const m = find(MOUTH_WORDS, s); if (m) o.m = m;
    return o;
  };
  const say = (r) => { if (r === false) throw new Error('azione non riuscita'); return r; };

  // ---- "scambia la battuta", "ora parla lei", "tocca a Marco" (before the talk matcher)
  dir.registerVoice({
    id: 'dialogue-swap', priority: 3,
    match(text, ctx) {
      const s = ctx.s;
      if (/\bscambia(te)? (la |le )?(battut[ae]|ruoli|i ruoli)\b|\binverti (i )?ruoli\b/.test(s)) return { kind: 'swap' };
      const m = /\b(ora|adesso) (parla|risponde) (lui|lei|l'altr[oa]|l altr[oa])\b/.test(s) || /\btocca a\b/.test(s);
      if (m && talk.active()) {
        const named = ctx.findPeople();
        return { kind: 'swap', who: named[0] || null };
      }
      return null;
    },
    async run(m, ctx) {
      if (!talk.active()) ctx.dir.fail('Nessuna battuta da scambiare: prima fai parlare qualcuno');
      if (m.who && m.who === talk.speaker()) return `Parla già ${m.who.name}`;
      return say(await actions.swap());
    },
  });

  // ---- "X risponde [ironica]"
  dir.registerVoice({
    id: 'dialogue-reply', priority: 2,
    match(text, ctx) {
      if (!/(^|\s)(risponde|ribatte|replica)(\s|$)/.test(ctx.s)) return null;
      const named = ctx.findPeople();
      const a = named[0] || (talk.active() ? talk.listener() : null);
      return a ? { a, named, o: opts(ctx.s) } : null;
    },
    async run({ a, named, o }, ctx) {
      if (talk.active() && talk.listener() === a) {
        await actions.swap();
        if (Object.keys(o).length) await actions.set(o, 'battuta');
        return o.face ? `${a.name} risponde ${faceLabel(o.face)}` : `${a.name} risponde`;
      }
      if (talk.active() && talk.speaker() === a) { if (Object.keys(o).length) await actions.set(o, 'battuta'); return `${a.name} risponde`; }
      const b = partnerOf(a, named, ctx);
      if (!b) ctx.dir.fail('Serve un altro personaggio in scena');
      return say(await actions.start(a, b, o)) && `${a.name} risponde a ${b.name}`;
    },
  });

  // ---- "X parla con Y", "X dice a Y …", "X sussurra a Y"
  dir.registerVoice({
    id: 'dialogue-talk', priority: 1,
    match(text, ctx) {
      if (!TALK_VERB.test(ctx.s)) return null;
      // whispering into someone's ear and arguing at a desk are acting beats (Recitazione):
      // the whisperer leans to the ear with a cupped hand, the two lean on the desk
      if (/(^|\s)(sussurr\w*|bisbigli\w*)(\s|$)|orecchio/.test(ctx.s)) return null;
      if (/(^|\s)(discut\w*|litig\w*)(\s|$)/.test(ctx.s) && /(scrivania|tavolo|cattedra|bancone|banco|ufficio)/.test(ctx.s)) return null;
      const named = ctx.findPeople();
      if (!named.length) return null;
      // "parla con" needs someone to speak to: a second name, or the pair
      return { a: named[0], named, o: opts(ctx.s) };
    },
    async run({ a, named, o }, ctx) {
      const b = partnerOf(a, named, ctx);
      if (!b) ctx.dir.fail('Serve un altro personaggio in scena');
      if (/(^|\s)(sussurra|bisbiglia)(\s|$)/.test(ctx.s) && !o.face) o.face = 'whisper';
      if (/(^|\s)(grida|urla)(\s|$)/.test(ctx.s) && !o.face) { o.face = 'angry'; o.m = o.m || 'A'; o.b = 'frown'; }
      const r = say(await actions.start(a, b, o));
      const verb = /(^|\s)(sussurra|bisbiglia)(\s|$)/.test(ctx.s) ? 'sussurra' : /(^|\s)(grida|urla)(\s|$)/.test(ctx.s) ? 'grida' : null;
      return verb ? `${a.name} ${verb} a ${b.name}` : r;
    },
  });

  // ---- reactions: "Anna annuisce", "Marco ascolta perplesso", "Anna è scettica" (in a talk)
  dir.registerVoice({
    id: 'dialogue-react', priority: 1,
    match(text, ctx) {
      const s = ctx.s;
      const r = find(REACT_WORDS, s);
      if (!r) return null;
      const named = ctx.findPeople();
      const a = named[0];
      if (!a) return null;
      const explicit = /(^|\s)(ascolta|ascoltano|annuisce|annuiscono)(\s|$)/.test(s);
      // plain moods ("Anna sorride") stay the scene parser's unless Anna is in the talk
      if (!explicit && !(talk.active() && (talk.listener() === a || talk.speaker() === a))) return null;
      return { a, r, named };
    },
    async run({ a, r, named }, ctx) {
      if (talk.active() && talk.listener() === a) return say(await actions.set({ r }, 'reazione')) && `${a.name} ${reactLabel(r)}`;
      if (talk.active() && talk.speaker() === a) {
        // the speaker reacts: it becomes the listener
        await actions.swap();
        return say(await actions.set({ r }, 'reazione')) && `${a.name} ${reactLabel(r)}`;
      }
      const b = partnerOf(a, named, ctx);
      if (!b) ctx.dir.fail('Serve un altro personaggio in scena');
      return say(await actions.start(b, a, { r })) && `${b.name} parla, ${a.name} ${reactLabel(r)}`;
    },
  });

  // ---- gaze: "guardatevi", "Anna e Marco si guardano", "occhi negli occhi"
  dir.registerVoice({
    id: 'dialogue-mutual', priority: 2,
    match(text, ctx) {
      if (!/\b(guardatevi|si guardano|si guardino|guardarsi|si fissano|occhi negli occhi|guardatevi negli occhi|collega (gli )?sguardi)\b/.test(ctx.s)) return null;
      const named = ctx.findPeople();
      return { named };
    },
    async run({ named }, ctx) {
      let [a, b] = named;
      if (!a || !b) { const [p, q] = ctx.pair; a = a || p; b = b && b !== a ? b : (p === a ? q : p); }
      if (!a || !b || a === b) ctx.dir.fail('Servono due personaggi');
      return say(await actions.linkPair(a, b));
    },
  });

  // ---- "smettete di guardarvi", "scollega gli sguardi", "Anna smette di guardare"
  dir.registerVoice({
    id: 'dialogue-unlink', priority: 2,
    match(text, ctx) {
      if (!/\b(scollega\w* (gli |lo )?sguard\w*|smett\w* di guardar\w*|non (si )?guard\w* piu|sguard\w* liber\w*|guarda(no)? davanti( a se)?)\b/.test(ctx.s)) return null;
      return { named: ctx.findPeople() };
    },
    async run({ named }) {
      return say(await actions.unlink(named.length ? named : null));
    },
  });

  // ---- "tutti guardano Anna"
  dir.registerVoice({
    id: 'dialogue-all', priority: 2,
    match(text, ctx) {
      if (!/\b(tutti( quanti)? (guardano|guardino|fissano)|guardate tutti|tutti si girano verso)\b/.test(ctx.s)) return null;
      const t = ctx.findPeople()[0] || (talk.active() ? talk.speaker() : null);
      return t ? { t } : null;
    },
    async run({ t }) { return say(await actions.lookAll(t)); },
  });

  // ---- "Luca guarda la camera" / "Anna guarda Marco"
  dir.registerVoice({
    id: 'dialogue-look', priority: 1,
    match(text, ctx) {
      const s = ctx.s;
      if (!/(^|\s)(guarda|guardi|fissa|osserva|guarda verso|si gira verso|si volta verso)(\s|$)/.test(s)) return null;
      const named = ctx.findPeople();
      const cam = /\b(la camera|in camera|l'obiettivo|l obiettivo|in macchina|verso di noi|il lettore|in camera|l'osservatore|lo spettatore|verso lo spettatore)\b/.test(s);
      if (cam) { const a = named[0] || ctx.selected || ctx.pair[0]; return a ? { a, cam: true } : null; }
      const [a, b] = named;
      return a && b && a !== b ? { a, b } : null;
    },
    async run({ a, b, cam }) {
      return say(await actions.link(a, cam ? 'camera' : b));
    },
  });

  // ---- mouth / gesture modifiers on the current talk: "bocca a O", "conta con le dita"
  dir.registerVoice({
    id: 'dialogue-detail', priority: 0,
    match(text, ctx) {
      const s = ctx.s;
      const m = find(MOUTH_WORDS, s), g = /\b(gesto|mano|mani|dita|pugno|palmo|indica)\b/.test(s) ? find(GESTURE_WORDS, s) : null;
      if (!m && !g) return null;
      // only for a talk (or with a speaker named): otherwise it is a face / pose command
      const named = ctx.findPeople();
      if (!talk.active() && !named.length) return null;
      if (!talk.active() && !/(^|\s)(parla|dice)(\s|$)/.test(s)) return null;
      return { m, g, named };
    },
    async run({ m, g, named }, ctx) {
      const patch = {};
      if (m) patch.m = m;
      if (g) patch.g = g;
      if (!talk.active()) {
        const a = named[0], b = partnerOf(a, named, ctx);
        if (!b) ctx.dir.fail('Serve un altro personaggio in scena');
        return say(await actions.start(a, b, patch));
      }
      const who = named[0];
      if (who && who === talk.listener()) await actions.swap();
      await actions.set(patch, m ? 'bocca' : 'gesto');
      return m ? `Bocca: ${m === 'rest' ? 'a riposo' : m}` : `Gesto: ${gestureLabel(g)}`;
    },
  });
}

const LABELS = {
  irony: 'con ironia', suspicion: 'con sospetto', relief: 'con sollievo', tired: 'con stanchezza', doubt: 'con un dubbio', whisper: 'sottovoce',
  resigned: 'con rassegnazione', shy: 'con imbarazzo', angry: 'con rabbia', sad: 'con tristezza', surprised: 'con stupore', smile: 'sorridendo', neutral: 'seriamente',
};
const faceLabel = (id) => LABELS[id] || id;
const REACT = { listen: 'ascolta', nod: 'annuisce', surprised: 'ascolta con stupore', skeptical: 'ascolta con scetticismo', smile: 'ascolta sorridendo', offended: 'si offende', thinking: 'ci pensa su' };
const reactLabel = (id) => REACT[id] || id;
const GEST = { none: 'nessuno', open: 'mano aperta', point: 'indica', palm: 'palmo in su', fist: 'pugno', count: 'conta con le dita' };
const gestureLabel = (id) => GEST[id] || id;
