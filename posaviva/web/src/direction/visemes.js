// Regia › Dialogo — mouth shapes (visemes) and brow accents of a character who speaks.
//
// A layer over the face preset (app.face.addLayer): the emotion stays (smile corners, frown,
// eyes), the shape of the lips is the spoken sound's. State in ch.data.face.talk = {m, b, k}
// (saved with the character, restored by undo with the composed weights):
//   m  mouth: 'A' | 'E' | 'O' | 'M' (lips closed: M, B, P) | absent (rest: the preset's mouth)
//   b  brows: 'up' (alzate) | 'frown' (aggrottate) | 'flat' (neutre) | absent (the preset's)
//   k  amount 0..1 (the Dialogo intensity)
// Weights measured with close-up renders on f_normal and m_normal (see the face unit notes in
// face/expressions.js: mouth units are symmetric, below ~0.4 compression the teeth show).

/** mouth shapes: id, Italian label, unit weights at full amount */
export const VISEMES = [
  { id: 'A', label: 'A', hint: 'Bocca aperta', w: { 'mouth-open': 0.42, 'mouth-parling': 0.3 } },
  { id: 'E', label: 'E', hint: 'Labbra larghe', w: { 'mouth-retraction': 0.38, 'mouth-parling': 0.4, 'mouth-open': 0.14, 'mouth-upward-retraction': 0.12 } },
  { id: 'O', label: 'O', hint: 'Labbra tonde', w: { 'mouth-protusion': 0.55, 'mouth-pursing': 0.32, 'mouth-open': 0.18 } },
  { id: 'M', label: 'M', hint: 'Labbra chiuse', w: { 'mouth-compression': 0.78 } },
];
export const VISEME_BY_ID = new Map(VISEMES.map((v) => [v.id, v]));

/** brow accents (replace the preset's brows) */
export const BROWS = [
  { id: 'up', label: 'Alzate', w: { 'eyebrows-left-up': 0.62, 'eyebrows-right-up': 0.62, 'eyebrows-left-inner-up': 0.12, 'eyebrows-right-inner-up': 0.12 } },
  { id: 'frown', label: 'Aggrottate', w: { 'eyebrows-left-down': 0.72, 'eyebrows-right-down': 0.72, 'nose-compression': 0.2 } },
  { id: 'flat', label: 'Neutre', w: {} },
];
export const BROW_BY_ID = new Map(BROWS.map((b) => [b.id, b]));

/** units that shape the lips: a mouth shape replaces them (the emotion units stay) */
const SHAPE = new Set(['mouth-open', 'mouth-parling', 'mouth-compression', 'mouth-protusion', 'mouth-pursing', 'mouth-retraction', 'mouth-part-later', 'mouth-eversion']);
/** emotion units of the mouth, softened under a rounded or closed shape (a wide smile cannot say O) */
const SOFTEN = { O: 0.55, M: 0.25, E: 0.15, A: 0.1 };
const MOUTH_EMOTION = ['mouth-corner-puller', 'mouth-upward-retraction', 'mouth-depression', 'mouth-depression-retraction', 'mouth-elevation'];
const isBrow = (u) => u.startsWith('eyebrows-');

/** Applies the talk layer of a face state to composed unit weights (in place). */
export function applyTalk(st, w) {
  const t = st && st.talk;
  if (!t || typeof t !== 'object') return w;
  const k = Math.max(0, Math.min(1, Number.isFinite(t.k) ? t.k : 1));
  if (!k) return w;
  const v = VISEME_BY_ID.get(t.m);
  if (v) {
    const keys = new Set([...Object.keys(w).filter((u) => SHAPE.has(u)), ...Object.keys(v.w)]);
    for (const u of keys) w[u] = (w[u] || 0) * (1 - k) + (v.w[u] || 0) * k;
    const s = (SOFTEN[v.id] || 0) * k;
    if (s) for (const u of MOUTH_EMOTION) if (w[u]) w[u] *= 1 - s;
  }
  const b = BROW_BY_ID.get(t.b);
  if (b) {
    const keys = new Set([...Object.keys(w).filter(isBrow), ...Object.keys(b.w)]);
    for (const u of keys) w[u] = (w[u] || 0) * (1 - k) + (b.w[u] || 0) * k;
    // 'frown' also brings the nose; the others leave it to the preset
  }
  return w;
}

/** Registers the talk layer on the face module (idempotent). */
export function installTalkLayer(app) {
  if (!app.face?.addLayer) return () => {};
  return app.face.addLayer({
    id: 'talk',
    apply: (st, w) => applyTalk(st, w),
    reset: (st) => { delete st.talk; },
  });
}

/** Current talk layer state of a character ({m, b, k} | null). */
export function talkOf(ch) {
  const t = ch?.data?.face?.talk;
  return t && typeof t === 'object' ? t : null;
}

/**
 * Sets (or clears, with null) the talk layer of ch and re-composes its face now. Records
 * nothing (the caller's step does). Returns true when something changed.
 */
export function setTalk(app, ch, talk) {
  if (!ch || !app.face) return false;
  const st = app.face.state(ch);
  const next = talk && (talk.m || talk.b) ? {
    ...(VISEME_BY_ID.has(talk.m) ? { m: talk.m } : {}),
    ...(BROW_BY_ID.has(talk.b) ? { b: talk.b } : {}),
    k: Math.round(Math.max(0, Math.min(1, Number.isFinite(talk.k) ? talk.k : 1)) * 100) / 100,
  } : null;
  const cur = st.talk || null;
  if (JSON.stringify(cur) === JSON.stringify(next)) return false;
  if (next && (next.m || next.b)) st.talk = next; else delete st.talk;
  app.face.applyExpression(ch, true);
  return true;
}
