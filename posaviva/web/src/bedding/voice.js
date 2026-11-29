// Voice / text commands for the bed covers (offline matcher on app.direction.registerVoice):
//   "rimbocca le coperte", "copri Anna fino alle spalle", "coperta fino alla vita",
//   "metti il piumone sul letto", "togli la coperta", "disfa il letto", "rifai il letto".
const TO = [['spalle', /spall\w*|collo|mento/], ['petto', /petto|seno|torace/], ['vita', /vita|fianchi|pancia/], ['piedi', /piedi|caviglie|gambe/]];

export function registerBedVoice(app, api) {
  const dir = app.direction;
  if (!dir?.registerVoice) return;
  dir.registerVoice({
    id: 'bedding', priority: 4,
    match(text, ctx) {
      const s = ctx.s;
      if (!(app.props?.props || []).some((p) => p.type?.id === 'letto')) return null;
      const patch = {};
      if (/(^| )rimbocc\w*/.test(s)) patch.tuck = !/(non|senza|togli)\s.*rimbocc/.test(s);
      if (/(^| )(disfa|disfai|sfatto|spettinat\w*)( |$)/.test(s)) patch.made = false;
      if (/(^| )(rifai|rifatto|ordina) (il )?letto/.test(s)) patch.made = true;
      if (/(togli|leva|rimuovi|via) (la |il |le )?(coperta|coperte|piumone|lenzuol\w*)/.test(s)) patch.cover = 'nessuna';
      else {
        const verb = /(^| )(metti|usa|cambia|copri|aggiungi)( |$)/.test(s) || /fino (a|al|alla|alle|ai)( |$)/.test(s);
        if (verb && /piumone/.test(s)) patch.cover = 'piumone';
        else if (verb && /lenzuol/.test(s)) patch.cover = 'lenzuolo';
        else if (verb && /coperta|coperte/.test(s)) patch.cover = 'coperta';
      }
      if (/fino (a|al|alla|alle|ai|agli)( |$)|(^| )copri( |$)/.test(s)) {
        const t = TO.find(([, re]) => re.test(s));
        if (t) patch.coverTo = t[0];
        if (!patch.cover && /(^| )copri( |$)/.test(s)) patch.cover = 'keep';
      }
      if (!Object.keys(patch).length) return null;
      // "copri" alone needs the bed or a person in it
      const who = ctx.findPeople()[0] || ctx.selected;
      const bed = api.bedOf(who);
      if (!bed) return null;
      return { bed, patch };
    },
    run(m) {
      const patch = { ...m.patch };
      if (patch.cover === 'keep') patch.cover = m.bed.params.cover === 'nessuna' || m.bed.params.cover === 'fissa' ? 'coperta' : m.bed.params.cover;
      if (patch.coverTo || patch.tuck !== undefined) patch.cover ||= m.bed.params.cover === 'fissa' || m.bed.params.cover === 'nessuna' ? 'coperta' : m.bed.params.cover;
      m.bed.setParams(patch);
      app.props.dispatchEvent?.({ type: 'change', prop: m.bed });
      app.commit('coperte');
      const parts = [];
      if (patch.cover) parts.push(patch.cover === 'nessuna' ? 'coperte tolte' : patch.cover);
      if (patch.coverTo) parts.push('fino a ' + patch.coverTo);
      if (patch.tuck !== undefined) parts.push(patch.tuck ? 'rimboccate' : 'non rimboccate');
      if (patch.made !== undefined) parts.push(patch.made ? 'letto rifatto' : 'letto disfatto');
      return 'Letto: ' + parts.join(', ');
    },
  });
}
