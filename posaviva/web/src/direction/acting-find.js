// Regia › Recitazione — what a beat plays against in the set (owned by the Recitazione section):
// doors (a "Porta" prop, the door of a "Stanza", a "Muro" with a doorway), desks and tables
// (anything with the 'table' affordance: scrivanie, tavoli, banconi, cattedre…), walls and other
// vertical surfaces to lean on (rays against every prop: room walls, wardrobes, buildings,
// vehicles). Read-only: nothing here moves the set (the desk added when none is found is placed
// by addDesk, inside the caller's undo step).
import * as THREE from 'three';
import { affordancesOf } from '../props/actions.js';
import { topOf, obstacles, findFree, footprintOf, E, roomAt, toRoom, overlap } from '../voice/spatial.js';

const _v = new THREE.Vector3(), _w = new THREE.Vector3();
const hdist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const visibleProps = (app) => (app.props?.props || []).filter((p) => p.root.visible && !p.hold);

// ---------------------------------------------------------------- doors
/**
 * A door descriptor (world): {prop, kind: 'porta'|'stanza'|'muro', label, center (floor, middle of
 * the doorway), normal (horizontal unit toward the side the character stands on), along (unit
 * along the doorway, normal × up), width, height, handle (world point on that side) | null,
 * open (the leaf leaves the doorway free), jambs: [x-, x+] world points of the casing's face at
 * hand height (on the character's side), jamb: the one to hold (the latch side of an open leaf,
 * else the nearer one)}.
 */
function doorOf(app, p, from) {
  const id = p.type?.id;
  p.root.updateWorldMatrix(true, false);
  const M = p.root.matrixWorld, s = p.scale || 1;
  // a doorway in a local frame (x along it, z through it, y up), with optional room-level transform
  const make = (loc, { cx, w, h, zFace, handle, open, sides = [1, -1], label, kind, latch = 'near' }) => {
    // loc(x, y, z) -> world point; side: +1 = the local +z face
    const C = loc(cx, 0, 0), Cz = loc(cx, 0, 1);
    const nPlus = new THREE.Vector3(Cz.x - C.x, 0, Cz.z - C.z).normalize();
    const side0 = (from.x - C.x) * nPlus.x + (from.z - C.z) * nPlus.z >= 0 ? 1 : -1;
    const side = sides.includes(side0) ? side0 : sides[0];
    const normal = nPlus.clone().multiplyScalar(side);
    const along = new THREE.Vector3().crossVectors(normal, new THREE.Vector3(0, 1, 0)).normalize();
    const ax = loc(cx + 1, 0, 0);
    const xDir = new THREE.Vector3(ax.x - C.x, 0, ax.z - C.z).normalize(); // local +x in world
    const hy = Math.min(1.3, h * 0.6);
    const jamb = (sg) => loc(cx + sg * (w / 2 + 0.035), hy, side * zFace);
    const jambs = [jamb(-1), jamb(1)];
    const H = handle ? handle(side) : null;
    // the jamb to hold: an open leaf swings on the hinge side (x-), so the latch side (x+);
    // a bare doorway: the jamb nearer to where the character stands
    const near = (from.x - jambs[0].x) ** 2 + (from.z - jambs[0].z) ** 2 < (from.x - jambs[1].x) ** 2 + (from.z - jambs[1].z) ** 2 ? 0 : 1;
    const theJamb = jambs[latch === 'x+' ? 1 : near];
    const center = new THREE.Vector3(C.x, C.y, C.z);
    return { prop: p, kind, label, center, normal, along, xDir, width: w * s, height: h * s, handle: H, open: !!open, jambs, jamb: theJamb, side };
  };
  const local = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(M);
  if (id === 'porta') {
    const W = p.params.width, H = p.params.height, T = 0.04, lw = W - 0.01;
    const open = (p.params.open || 0) * Math.PI / 180;
    // leaf hinged at x = -W/2, turned by -open about Y (it swings toward +z)
    const leaf = (x, y, z) => {
      const c = Math.cos(-open), sn = Math.sin(-open);
      return local(-W / 2 + 0.005 + x * c + z * sn, y, -x * sn + z * c);
    };
    const handle = open < 25 * Math.PI / 180 ? (side) => leaf(lw - 0.07, 1.02, side * (T / 2 + 0.05)) : null;
    return make(local, { cx: 0, w: W, h: H, zFace: 0.06, handle, open: open >= 25 * Math.PI / 180, label: 'la porta', kind: 'porta', latch: 'x+' });
  }
  if (id === 'stanza') {
    const P = p.params, side = P.door;
    if (!side || side === 'nessuna') return null;
    const walls = P.walls === '4' ? ['fondo', 'sinistra', 'destra', 'davanti'] : P.walls === '2' ? ['fondo', 'sinistra'] : ['fondo', 'sinistra', 'destra'];
    if (!walls.includes(side)) return null;
    const Wd = P.width, D = P.depth, T = 0.12;
    const sides = { fondo: [Wd, 0, -D / 2 - T / 2, 0], sinistra: [D, -Wd / 2 - T / 2, 0, 90], destra: [D, Wd / 2 + T / 2, 0, -90] };
    const [L, wx, wz, ry] = sides[side];
    const cx = L * 0.25 * (side === 'fondo' ? 1 : -1);
    const r = ry * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
    // wall-local -> room-local (rotation about Y, then the wall's offset) -> world
    const loc = (x, y, z) => local(wx + x * c + z * sn, y, wz - x * sn + z * c);
    // the room is played from inside: the knob is on the inner face (+z of the wall)
    const handle = (sd) => (sd > 0 ? loc(cx + 0.45 - 0.09, 1.0, 0.012) : null);
    return make(loc, { cx, w: 0.9, h: 2.1, zFace: T / 2 + 0.014, handle, open: false, sides: [1], label: 'la porta della stanza', kind: 'stanza' });
  }
  if (id === 'muro' && p.params.opening === 'door') {
    const L = p.params.length, Hh = p.params.height, T = p.params.thickness;
    const ow = Math.min(0.9, L - 0.3), oh = Math.min(2.1, Hh - 0.15);
    const cx = p.params.offset * Math.max(0, (L - ow) / 2 - 0.12);
    return make(local, { cx, w: ow, h: oh, zFace: T / 2 + 0.014, handle: null, open: true, label: 'la porta', kind: 'muro' });
  }
  return null;
}

/**
 * What stands in the way of a doorway (a cabinet pushed against it, a sofa), or null: a strip
 * 0.15–0.7 m in front of the door, across the middle of its width, against the obstacles
 * (the character herself, the door, its wall and the room are not obstacles).
 */
function doorBlocker(app, door, ch) {
  const ignore = new Set([ch, door.prop]);
  for (const p of app.props?.props || []) if (p.type?.id === 'stanza') ignore.add(p);
  const c = door.center.clone().addScaledVector(door.normal, 0.42);
  const fp = { cx: c.x, cz: c.z, hx: Math.max(0.15, door.width * 0.32), hz: 0.27, yaw: Math.atan2(-door.xDir.z, door.xDir.x) };
  for (const o of obstacles(app, ignore)) {
    if (o.obj === ch || !o.obj?.type) continue; // people move; furniture does not
    if (overlap(fp, o.fp, 0)) return o.obj;
  }
  return null;
}

/**
 * Nearest usable door within `max` m of ch (horizontal, to the middle of the doorway), or null.
 * A doorway blocked by furniture is passed over for the next one; when every door around is
 * blocked the nearest comes back with `blocked` set to the prop in the way.
 */
export function findDoor(app, ch, { max = 7 } = {}) {
  const from = ch.root.position;
  const all = [];
  for (const p of visibleProps(app)) {
    const id = p.type?.id;
    if (id !== 'porta' && id !== 'stanza' && id !== 'muro') continue;
    let d0;
    try { d0 = doorOf(app, p, from); } catch (e) { console.warn('[acting] door', e); d0 = null; }
    if (!d0) continue;
    const d = hdist(d0.center, from);
    if (d < max) all.push([d, d0]);
  }
  all.sort((a, b) => a[0] - b[0]);
  for (const [, d0] of all) {
    d0.blocked = doorBlocker(app, d0, ch);
    if (!d0.blocked) return d0;
  }
  return all.length ? all[0][1] : null;
}

// ---------------------------------------------------------------- desks and tables
/** A table descriptor: {prop, top: {y, x, z, hx, hz, yaw}, center (Vector3 on the top), label}. */
function tableOf(p) {
  const top = topOf(p, { below: p.root.position.y + 1.25 }) || topOf(p);
  if (!top) return null;
  const h = top.y - p.root.position.y;
  if (h < 0.45 || h > 1.25) return null; // coffee tables and shelves are not for arguing at
  return { prop: p, top, center: new THREE.Vector3(top.x, top.y, top.z), label: p.type.label };
}

/** Nearest desk / table to a point (within `max` m of its edge), or null. */
export function findTable(app, point, { max = 6 } = {}) {
  let best = null, bd = max;
  for (const p of visibleProps(app)) {
    if (!affordancesOf(p).includes('table')) continue;
    const fp = footprintOf(E('prop', p));
    const d = Math.max(0, Math.hypot(fp.cx - point.x, fp.cz - point.z) - Math.min(fp.hx, fp.hz));
    if (d >= bd) continue;
    const t = tableOf(p);
    if (t) { bd = d; best = t; }
  }
  return best;
}

/**
 * The four edges of a top: [{out (unit, outward), mid (world, on the edge at top height),
 * half (half length), lat (unit along the edge)}].
 */
export function edgesOf(t) {
  const { top } = t, c = Math.cos(top.yaw), s = Math.sin(top.yaw);
  const ex = new THREE.Vector3(c, 0, -s), ez = new THREE.Vector3(s, 0, c);
  const out = [];
  for (const [dir, h, half] of [[ex, top.hx, top.hz], [ex.clone().negate(), top.hx, top.hz], [ez, top.hz, top.hx], [ez.clone().negate(), top.hz, top.hx]]) {
    const mid = new THREE.Vector3(top.x, top.y, top.z).addScaledVector(dir, h);
    out.push({ out: dir.clone(), mid, half, lat: new THREE.Vector3(-dir.z, 0, dir.x) });
  }
  // a round top: also the four places between its axes (the chairs of a round table usually
  // stand on the axes, so the free places to lean on are in between)
  const p = t.prop;
  if (p && (p.params?.diameter || /rotond|tond/.test(p.type?.id || '')) && Math.abs(top.hx - top.hz) < 0.08) {
    const R = Math.min(top.hx, top.hz);
    for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const dir = ex.clone().multiplyScalar(a).addScaledVector(ez, b).normalize();
      const mid = new THREE.Vector3(top.x, top.y, top.z).addScaledVector(dir, R);
      out.push({ out: dir, mid, half: R * 0.45, lat: new THREE.Vector3(-dir.z, 0, dir.x) });
    }
  }
  return out;
}

/**
 * Adds a desk ("Scrivania") between a and b, across their line (each on one long side).
 * Returns the table descriptor or null. Runs inside the caller's undo step.
 */
export function addDesk(app, a, b) {
  const M = app.props;
  if (!M?.add) return null;
  const pa = a.root.position, pb = b ? b.root.position : null;
  const dir = pb ? new THREE.Vector3(pb.x - pa.x, 0, pb.z - pa.z) : new THREE.Vector3(Math.sin(a.root.rotation.y), 0, Math.cos(a.root.rotation.y));
  if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
  dir.normalize();
  const mid = pb ? new THREE.Vector3((pa.x + pb.x) / 2, 0, (pa.z + pb.z) / 2) : pa.clone().addScaledVector(dir, 0.9);
  const p = M.add('scrivania', { near: null, select: false });
  if (!p) return null;
  // a clear top to lean on (a monitor would be where the leaning head goes)
  M.setParams?.(p, { pc: 'nessuno', clutter: 0.35 });
  const yaw = Math.atan2(dir.x, dir.z); // the desk's depth (local z) runs from a to b
  M.setYaw(p, yaw);
  p.root.updateWorldMatrix(true, true);
  const fp = footprintOf(E('prop', p));
  const obs = obstacles(app, new Set([p, a, ...(b ? [b] : [])]));
  const f = findFree(app, mid.x, mid.z, { ...fp, cx: 0, cz: 0, yaw }, { obstacles: obs, step: 0.2 });
  M.moveTo(p, f.x, f.z);
  p.root.position.y = M.floorUnder?.(p) ?? 0;
  M.ground?.(p);
  p.root.updateWorldMatrix(true, true);
  return tableOf(p);
}

// ---------------------------------------------------------------- free standing spots
/**
 * Nearest spot where ch can stand near (x, z): props, other characters and animals avoided except
 * `ignore` (the table one leans on, the person one whispers to: closeness to them is the point),
 * inside the room it is in. {x, z, free, moved (m)}.
 */
export function standSpot(app, ch, x, z, { ignore = [], dir = null } = {}) {
  const s = ch.root.scale.y || 1;
  const held = (app.props?.props || []).filter((p) => p.hold && p.hold.ch === ch);
  const obs = obstacles(app, new Set([ch, ...held, ...ignore]));
  const room = roomAt(app, x, z);
  const inRoom = room && (() => { const l = toRoom(room, x, z); return Math.abs(l.x) <= room.W / 2 && Math.abs(l.z) <= room.D / 2; })();
  const fp = { cx: 0, cz: 0, hx: 0.19 * s, hz: 0.19 * s, yaw: 0 };
  const f = findFree(app, x, z, fp, { obstacles: obs, step: 0.06, room: inRoom ? room : null, ...(dir ? { dx: dir.x, dz: dir.z } : {}) });
  return { x: f.x, z: f.z, free: f.free, moved: Math.hypot(f.x - x, f.z - z) };
}

// ---------------------------------------------------------------- walls
const _ray = new THREE.Raycaster();
/**
 * Vertical surfaces around ch at chest height within `max` m, nearest first: [{point, normal
 * (horizontal, toward the character), distance, prop}]. Rays against every visible prop (room
 * walls, wardrobes, buildings, vehicles…); on each ray the first surface that is a wall worth
 * leaning on wins, so open or low things in front of it (a whiteboard on legs, a desk, a plant)
 * are looked past. Flat things (rugs, floors) and held props are skipped.
 */
export function findWalls(app, ch, { max = 4, exclude = [] } = {}) {
  const meshes = [];
  for (const p of visibleProps(app)) {
    if (exclude.includes(p)) continue;
    p.root.updateWorldMatrix(true, true);
    for (const m of p.meshes || []) meshes.push(m);
  }
  if (!meshes.length) return [];
  const s = ch.root.scale.y || 1;
  const O = new THREE.Vector3(ch.root.position.x, ch.root.position.y + 1.05 * s, ch.root.position.z);
  const D = new THREE.Vector3();
  const found = [];
  const N = 32;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    D.set(Math.sin(a), 0, Math.cos(a));
    _ray.set(O, D);
    _ray.far = max;
    for (const hit of _ray.intersectObjects(meshes, false)) {
      if (!hit.face) continue;
      const n = _w.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
      if (Math.abs(n.y) > 0.35) continue;
      n.y = 0; n.normalize();
      if (n.dot(D) > 0) n.negate(); // toward the character
      // a wall worth leaning on: still there half a metre lower and higher, at the same depth
      // (not a table edge, not a board on legs)
      const d0 = hit.distance;
      const ok = [-0.45, 0.4].every((dy) => {
        _ray.set(_v.set(O.x, O.y + dy * s, O.z), D);
        _ray.far = d0 + 0.12;
        return _ray.intersectObjects(meshes, false).some((h) => h.distance > d0 - 0.12);
      });
      if (!ok) continue;
      let prop = null;
      for (let o = hit.object; o && !prop; o = o.parent) prop = (app.props?.props || []).find((q) => q.root === o) || null;
      found.push({ point: hit.point.clone(), normal: n.clone(), distance: d0, prop });
      break;
    }
  }
  found.sort((x, y) => x.distance - y.distance);
  // one candidate per stretch of wall (neighbouring rays on the same plane are the same choice)
  const out = [];
  for (const w of found) {
    const same = out.some((k) => k.normal.dot(w.normal) > 0.97 && k.point.distanceTo(w.point) < 0.7
      && Math.abs((w.point.x - k.point.x) * k.normal.x + (w.point.z - k.point.z) * k.normal.z) < 0.05);
    if (!same) out.push(w);
  }
  return out;
}
/** The nearest of findWalls, or null. */
export function findWall(app, ch, opts) { return findWalls(app, ch, opts)[0] || null; }

/** Distance to the first prop surface from `from` along `dirV` within `far` m, or null. */
export function surfaceAhead(app, from, dirV, far) {
  const meshes = [];
  for (const p of visibleProps(app)) for (const m of p.meshes || []) meshes.push(m);
  _ray.set(from, dirV);
  _ray.far = far;
  const hit = _ray.intersectObjects(meshes, false)[0];
  return hit ? hit.distance : null;
}

/** Ground height under (x, z) like the rest of Regia (landscape, exterior pieces). */
export function floorAt(dir, x, z) { return dir.groundAt(x, z); }
