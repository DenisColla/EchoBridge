// Regia — Italian voice / text commands between characters (offline path of the voice module).
//
// Sections register matchers with app.direction.registerVoice({id, match(text, ctx), run(match, ctx), priority}).
// voice/engine.js asks app.direction.voiceMatch(text) after the object actions (props/actions.js)
// had their turn and before the scene parser / the cloud: a match is run by voiceRun() as ONE undo
// step ('comando vocale'), and the voice panel shows its summary and its Annulla.
// Helpers for matchers: norm(text) (lower case, no accents, plain spaces) and findPeople(text):
// the characters a command names, in the order they are named.

/** Lower case, accents removed, typographic apostrophes unified, punctuation to spaces. */
export function norm(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[’`´‘]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** generic words for a person of a sex ("la donna", "lui"…): used when no name matches */
const BY_SEX = [
  ['F', /(^|\s)(la donna|una donna|la ragazza|la signora|lei)(?=\s|$)/],
  ['M', /(^|\s)(l'uomo|l uomo|un uomo|il ragazzo|il signore|lui)(?=\s|$)/],
];

/**
 * Characters named in `text`, in the order they are named (unique). Names match whole words
 * ("Anna", "Uomo 2"); "la donna" / "lei" and "l'uomo" / "lui" pick the first character of that
 * sex not named otherwise (the selected one first).
 */
export function findPeople(people, text, selected = null) {
  const s = norm(text);
  if (!s) return [];
  const hits = [];
  const named = new Set();
  // longer names first ("Uomo 2" before "Uomo")
  for (const c of [...people].sort((a, b) => (b.name || '').length - (a.name || '').length)) {
    const n = norm(c.name);
    if (!n) continue;
    const re = new RegExp(`(^|[\\s'])${esc(n)}(?=[\\s']|$)`);
    const m = re.exec(s);
    if (!m) continue;
    // a shorter name inside a longer one already taken ("Uomo" in "Uomo 2") does not count
    if (hits.some((h) => m.index >= h.i && m.index < h.i + h.len)) continue;
    hits.push({ i: m.index, len: m[0].length, c });
    named.add(c);
  }
  for (const [sex, re] of BY_SEX) {
    const m = re.exec(s);
    if (!m) continue;
    const pool = people.filter((c) => c.sex === sex && !named.has(c));
    const c = pool.includes(selected) ? selected : pool[0];
    if (!c) continue;
    hits.push({ i: m.index, len: m[0].length, c });
    named.add(c);
  }
  return hits.sort((a, b) => a.i - b.i).map((h) => h.c);
}

/**
 * Voice registry: {register, match, run}. `env` = {app, dir, people(), batch, act}.
 * A hook's run(match, ctx) returns a string (what was done, Italian), {done: [..], failed: [..]},
 * true, or false / throws (dir.fail(message) for an Italian reason).
 */
export function createVoice(env) {
  const hooks = [];
  const context = (text) => {
    const { app, dir } = env;
    const people = env.people();
    const selected = app.selection.character && people.includes(app.selection.character) ? app.selection.character : null;
    return {
      app, dir, text, s: norm(text), people, selected, pair: dir.pair(),
      norm, findPeople: (t = text) => findPeople(people, t, selected),
    };
  };
  return {
    register(hook) {
      if (!hook || typeof hook.match !== 'function' || typeof hook.run !== 'function') throw new Error('registerVoice: {match, run} required');
      const h = { priority: 0, ...hook };
      hooks.push(h);
      hooks.sort((a, b) => b.priority - a.priority);
      return () => { const i = hooks.indexOf(h); if (i >= 0) hooks.splice(i, 1); };
    },
    /** First hook that understands `text` -> {hook, match, text} | null (never throws). */
    match(text) {
      if (!hooks.length || !norm(text)) return null;
      const ctx = context(text);
      for (const hook of hooks) {
        let m = null;
        try { m = hook.match(text, ctx); } catch (e) { console.warn('[direction] voice match', hook.id || '', e); }
        if (m) return { hook, match: m, text };
      }
      return null;
    },
    /** Runs a match as ONE undo step; the voice panel's result {done, failed, unknown, undoIndex, created}. */
    async run(vm) {
      const { app } = env;
      const H = app.history, before = H.index;
      const failed = [];
      let out = null;
      try {
        out = await env.act('comando vocale', () => vm.hook.run(vm.match, context(vm.text)), { toast: false, rethrow: true });
      } catch (e) {
        failed.push(e?.direction ? e.message : 'non sono riuscito a farlo');
        if (!e?.direction) console.error('[direction] voice run', e);
      }
      const done = typeof out === 'string' ? [out] : Array.isArray(out?.done) ? out.done.slice() : out === true ? ['Fatto'] : [];
      if (out && Array.isArray(out.failed)) failed.push(...out.failed);
      if (!done.length && !failed.length) failed.push('non sono riuscito a farlo');
      return { done, failed, unknown: [], undoIndex: H.index !== before ? H.index : null, created: 0 };
    },
    get hooks() { return hooks.slice(); },
  };
}
