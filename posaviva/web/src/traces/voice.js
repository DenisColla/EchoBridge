// Voice / text commands for the traces (offline matcher on app.direction.registerVoice):
//   "sporca di fango le gambe di Marco", "Anna è bagnata fradicia", "sangue sul viso di lui",
//   "strappa i jeans di Luca", "metti la polvere su tutti", "pulisci Anna", "Marco dopo la battaglia".
const TYPE_WORDS = [
  ['mud', /(^| )(fango|fangos\w*|infang\w*|melma)( |$)/],
  ['dust', /(^| )(polver\w*|impolver\w*)( |$)/],
  ['blood', /(^| )(sangue|insanguin\w*|sanguinant\w*)( |$)/],
  ['wear', /(^| )(usur\w*|strapp\w*|logor\w*|lacer\w*)( |$)/],
  ['wet', /(^| )(bagnat\w*|bagna|fradici\w*|zupp\w*|gocciolant\w*)( |$)/],
  ['soot', /(^| )(fuliggine|cenere|annerit\w*|anneris\w*|bruciacchiat\w*)( |$)/],
];
const REGION_WORDS = [
  ['legs', /(^| )(gamb\w*|pied\w*|ginocch\w*|scarpe|pantaloni)( |$)/],
  ['arms', /(^| )(bracci\w*|mani|mano|gomit\w*|maniche)( |$)/],
  ['head', /(^| )(viso|faccia|volto|testa|fronte)( |$)/],
  ['torso', /(^| )(busto|petto|torso|schiena|pancia|maglia\w*)( |$)/],
];
const VERB = /(^| )(sporc\w*|metti|aggiungi|copri|infang\w*|insanguin\w*|impolver\w*|bagna\w*|strapp\w*|anneris\w*|tracce|traccia|di|e|sono|ha|hanno)( |$)/;
const CLEAN = /(^| )(pulisci|lava|ripulisci|togli le tracce|rimuovi le tracce|senza tracce)( |$)/;
const LOOK_WORDS = [
  ['battaglia', /dopo la battaglia|reduce dalla battaglia/],
  ['pioggia', /sotto la pioggia|bagnat\w* dalla pioggia/],
  ['incendio', /dall'incendio|dall incendio|dopo l'incendio|dopo l incendio/],
  ['deserto', /nel deserto/],
];

function amountOf(s) {
  if (/(^| )(poco|un po|leggerment\w*|appena|qualche)( |$)/.test(s)) return 0.35;
  if (/(^| )(molto|tanto|tantissim\w*|complet\w*|tutt[oa] sporc\w*|fradici\w*|zupp\w*|pien\w*|coperto|coperta)( |$)/.test(s)) return 1;
  return 0.7;
}

export function registerTraceVoice(app, api) {
  const dir = app.direction;
  if (!dir?.registerVoice) return;
  const garments = (ch) => api.targets(ch).filter((t) => t.key !== 'all' && t.key !== 'body');
  const whoOf = (ctx) => {
    const named = ctx.findPeople();
    if (/(^| )(tutti|tutte|ognuno)( |$)/.test(ctx.s)) return ctx.people.slice();
    if (named.length) return named;
    return ctx.selected ? [ctx.selected] : ctx.people.length === 1 ? [ctx.people[0]] : [];
  };
  dir.registerVoice({
    id: 'traces', priority: 3,
    match(text, ctx) {
      const s = ctx.s;
      // "pulisci Anna" / "togli le tracce": only with a person or the word tracce
      if (CLEAN.test(s)) {
        const who = ctx.findPeople();
        if (!who.length && !/tracce|sporco|sporca|fango|sangue/.test(s)) return null;
        return { op: 'clear', who: whoOf(ctx) };
      }
      for (const [id, re] of LOOK_WORDS) if (re.test(s) && (ctx.findPeople().length || ctx.selected)) return { op: 'look', id, who: whoOf(ctx) };
      const types = TYPE_WORDS.filter(([, re]) => re.test(s)).map(([id]) => id);
      if (!types.length || !VERB.test(s)) return null;
      // "metti una donna bagnata accanto al tavolo" adds someone: the scene parser's job
      if (/(^| )(metti|aggiungi|crea|inserisci) (un|una|uno|due|tre|quattro)( |$)/.test(s)) return null;
      // not a scene request ("metti un letto bagnato"?): needs a person or a selected character
      const who = whoOf(ctx);
      if (!who.length) return null;
      const region = REGION_WORDS.find(([, re]) => re.test(s))?.[0] || 'all';
      let target = 'all';
      for (const g of garments(who[0])) if (s.includes(ctx.norm(g.label))) target = g.key;
      if (target === 'all' && / pelle( |$)/.test(s)) target = 'body';
      return { op: 'set', who, types, region, target, amount: amountOf(s) };
    },
    run(m) {
      const names = m.who.map((c) => c.name).join(', ');
      if (!m.who.length) return { failed: ['non so a chi'] };
      if (m.op === 'clear') { for (const ch of m.who) api.clear(ch, 'all', null, false); return `Tracce tolte a ${names}`; }
      if (m.op === 'look') { for (const ch of m.who) api.look(ch, m.id, false); return `${names}: ${api.LOOKS.find((l) => l.id === m.id).label.toLowerCase()}`; }
      for (const ch of m.who) for (const type of m.types) api.set(ch, { target: m.target, type, region: m.region, amount: m.amount }, false);
      const tl = m.types.map((t) => api.TYPES.find((x) => x.id === t).label.toLowerCase()).join(' e ');
      const rl = api.REGIONS.find((r) => r.id === m.region).label.toLowerCase();
      app.commit('tracce');
      return `${tl[0].toUpperCase() + tl.slice(1)} su ${names} (${rl})`;
    },
  });
}
