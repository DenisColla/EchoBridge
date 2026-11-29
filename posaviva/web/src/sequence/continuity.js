// Continuity between two consecutive panels, read from their scene JSON (app.serialize()
// without the sequence): who changes clothes, hair or what is held in hand, a different time
// of day, and the camera crossing the 180° line of a pair (the line through the two people
// of the pair, the Regia rule — app.direction.axis on the live scene).
// Pure functions: no scene access.

const sig = (v) => JSON.stringify(v ?? null);
const name = (cj, i) => (cj?.name || '').trim() || `Personaggio ${i + 1}`;

function clothes(cj) {
  const items = cj?.data?.clothing?.items;
  return Array.isArray(items) ? items.map((it) => [it.id, it.color || '']).sort((a, b) => (a[0] < b[0] ? -1 : 1)) : [];
}
function hair(cj) {
  const hd = cj?.data?.hair;
  return hd ? [hd.style, hd.color, hd.beard, hd.beardColor] : null;
}
function held(json, id) {
  const items = json?.scene?.props?.items;
  if (!Array.isArray(items)) return [];
  return items.filter((p) => p.hold?.characterId === id).map((p) => p.type + ':' + (p.hold.side || '')).sort();
}
function timeOfDay(json) {
  const l = json?.scene?.landscapes?.cur;
  const t = l?.resolved?.time ?? l?.spec?.time ?? l?.resolved?.env?.time ?? null;
  return t;
}
function pos(cj) {
  const p = cj?.placement?.position;
  return Array.isArray(p) ? [p[0], p[2]] : null;
}

/**
 * Warnings between panel A (before) and B (after).
 * camA / camB: {p: [x, y, z]} camera positions. pair: optional [idA, idB] (Regia pair).
 * -> [{kind: 'clothes'|'hair'|'held'|'time'|'axis', text, id?}]
 */
export function compare(A, B, camA, camB, pair = null) {
  const out = [];
  if (!A || !B) return out;
  const chA = new Map((A.characters || []).map((c) => [c.id, c]));
  const common = [];
  (B.characters || []).forEach((cb, i) => {
    const ca = chA.get(cb.id);
    if (!ca) return;
    common.push(cb.id);
    const who = name(cb, i);
    const ka = clothes(ca), kb = clothes(cb);
    if (sig(ka) !== sig(kb)) {
      const ida = new Set(ka.map((x) => x[0])), idb = new Set(kb.map((x) => x[0]));
      const sameSet = ida.size === idb.size && [...ida].every((x) => idb.has(x));
      out.push({ kind: 'clothes', id: cb.id, text: sameSet ? `${who}: colore dei vestiti diverso` : `${who}: cambia vestiti` });
    }
    if (sig(hair(ca)) !== sig(hair(cb))) out.push({ kind: 'hair', id: cb.id, text: `${who}: capelli o barba diversi` });
    if (sig(held(A, cb.id)) !== sig(held(B, cb.id))) out.push({ kind: 'held', id: cb.id, text: `${who}: oggetto in mano diverso` });
  });
  const ta = timeOfDay(A), tb = timeOfDay(B);
  if (ta != null && tb != null && sig(ta) !== sig(tb)) out.push({ kind: 'time', text: 'Ora del giorno diversa' });
  // 180° rule: the camera stays on one side of the line through the pair
  let ids = pair && pair.every((id) => common.includes(id)) ? pair : common.slice(0, 2);
  if (ids.length === 2 && camA?.p && camB?.p) {
    const side = (json, cam) => {
      const byId = new Map((json.characters || []).map((c) => [c.id, c]));
      const a = pos(byId.get(ids[0])), b = pos(byId.get(ids[1]));
      if (!a || !b) return 0;
      const dx = b[0] - a[0], dz = b[1] - a[1];
      if (Math.hypot(dx, dz) < 0.25) return 0;
      const c = dx * (cam.p[2] - a[1]) - dz * (cam.p[0] - a[0]);
      return Math.abs(c) < 0.05 ? 0 : Math.sign(c);
    };
    const sa = side(A, camA), sb = side(B, camB);
    if (sa && sb && sa !== sb) {
      const byId = new Map((B.characters || []).map((c, i) => [c.id, name(c, i)]));
      out.push({ kind: 'axis', text: `La camera scavalca la linea dei 180° tra ${byId.get(ids[0])} e ${byId.get(ids[1])}` });
    }
  }
  return out;
}

/**
 * Carries the look of `from` into `to` (both scene JSON, `to` is returned modified): for the
 * characters in both, clothes, hair and the objects held in hand; plus the lights.
 * Poses, places, camera and everything else of `to` stay.
 */
export function carryLook(from, to) {
  const chF = new Map((from.characters || []).map((c) => [c.id, c]));
  const ids = new Set();
  for (const ct of to.characters || []) {
    const cf = chF.get(ct.id);
    if (!cf) continue;
    ids.add(ct.id);
    ct.data = ct.data || {};
    if (cf.data?.clothing) ct.data.clothing = JSON.parse(JSON.stringify(cf.data.clothing)); else delete ct.data.clothing;
    if (cf.data?.hair) ct.data.hair = JSON.parse(JSON.stringify(cf.data.hair)); else delete ct.data.hair;
  }
  const pf = from.scene?.props, pt = to.scene?.props;
  if (pf && pt && Array.isArray(pt.items)) {
    const keep = pt.items.filter((p) => !(p.hold && ids.has(p.hold.characterId)));
    const taken = new Set(keep.map((p) => p.id));
    for (const p of pf.items || []) {
      if (!p.hold || !ids.has(p.hold.characterId)) continue;
      const q = JSON.parse(JSON.stringify(p));
      if (taken.has(q.id)) { const i = keep.findIndex((k) => k.id === q.id); keep.splice(i, 1); }
      keep.push(q);
    }
    pt.items = keep;
  }
  if (from.scene?.scene?.lights && to.scene?.scene) to.scene.scene.lights = JSON.parse(JSON.stringify(from.scene.scene.lights));
  return to;
}
