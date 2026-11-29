// Offline recognizer of a stick figure / gesture drawing (Schizzo -> posa).
//
// Input: strokes = [[{x, y}, ...], ...] in isotropic units (client px / canvas height),
// y DOWN. Output: 2D joints {head, neck, shoulder.L/R, elbow.L/R, hand.L/R, pelvis, hip.L/R,
// knee.L/R, foot.L/R} as {x, y}, plus `guessed` (names placed by default, not drawn) and
// `method` ('graph' | 'line' | 'empty').
//
// Steps: resample -> head circle (a closed, round stroke or a loop inside a stroke) ->
// polylines (Ramer-Douglas-Peucker corners) -> stroke graph (close nodes merged, T junctions
// split, near components bridged) -> extremities (degree-1 nodes) by geodesic distance from
// the neck -> the pair of extremities whose paths share the longest prefix are the feet
// (that prefix is the spine, its end the pelvis), the two next longest are the hands ->
// elbows / knees at the corner of each limb path (else at mid length). Sides: the figure is
// assumed seen from the front (its left on the screen's right); the lift swaps them for a
// back view. Fallback without a usable graph: a single line of action (head at the top end).

export const JOINTS = ['head', 'neck', 'shoulder.L', 'shoulder.R', 'elbow.L', 'elbow.R', 'hand.L', 'hand.R', 'pelvis', 'hip.L', 'hip.R', 'knee.L', 'knee.R', 'foot.L', 'foot.R'];
export const JOINT_LABEL = {
  head: 'Testa', neck: 'Collo', pelvis: 'Bacino',
  'shoulder.L': 'Spalla sx', 'shoulder.R': 'Spalla dx', 'elbow.L': 'Gomito sx', 'elbow.R': 'Gomito dx', 'hand.L': 'Mano sx', 'hand.R': 'Mano dx',
  'hip.L': 'Anca sx', 'hip.R': 'Anca dx', 'knee.L': 'Ginocchio sx', 'knee.R': 'Ginocchio dx', 'foot.L': 'Piede sx', 'foot.R': 'Piede dx',
};
/** segments drawn between the joints (and used by the lift) */
export const BONES = [
  ['neck', 'head'], ['pelvis', 'neck'], ['shoulder.L', 'shoulder.R'], ['hip.L', 'hip.R'],
  ['shoulder.L', 'elbow.L'], ['elbow.L', 'hand.L'], ['shoulder.R', 'elbow.R'], ['elbow.R', 'hand.R'],
  ['hip.L', 'knee.L'], ['knee.L', 'foot.L'], ['hip.R', 'knee.R'], ['knee.R', 'foot.R'],
];
/** stick-figure proportions (fractions of the spine neck -> pelvis) used for the parts not drawn */
const PROP = { shoulderHalf: 0.33, hipHalf: 0.2, upperArm: 0.55, forearm: 0.5, thigh: 0.85, shin: 0.85, head: 0.32 };

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const add = (a, v, k = 1) => ({ x: a.x + v.x * k, y: a.y + v.y * k });
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const norm = (v) => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };
const cross = (a, b) => a.x * b.y - a.y * b.x;

export function pathLength(p) { let s = 0; for (let i = 1; i < p.length; i++) s += dist(p[i - 1], p[i]); return s; }

/** Uniform resampling of a polyline at spacing d. */
export function resample(pts, d) {
  if (pts.length < 2) return pts.slice();
  const out = [{ x: pts[0].x, y: pts[0].y }];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1]; const b = pts[i];
    let seg = dist(a, b);
    while (acc + seg >= d) {
      const t = (d - acc) / seg;
      const q = lerp(a, b, t);
      out.push(q); a = q; seg = dist(a, b); acc = 0;
    }
    acc += seg;
  }
  const last = pts[pts.length - 1];
  if (dist(out[out.length - 1], last) > d * 0.3) out.push({ x: last.x, y: last.y });
  return out;
}

/** Ramer-Douglas-Peucker: indices of the kept points. */
export function rdp(p, eps) {
  const keep = new Uint8Array(p.length); keep[0] = 1; keep[p.length - 1] = 1;
  const stack = [[0, p.length - 1]];
  while (stack.length) {
    const [i0, i1] = stack.pop();
    let best = -1, bd = eps;
    const a = p[i0], b = p[i1], ab = sub(b, a), L = Math.hypot(ab.x, ab.y) || 1e-9;
    for (let i = i0 + 1; i < i1; i++) {
      const d = Math.abs(cross(ab, sub(p[i], a))) / L;
      if (d > bd) { bd = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([i0, best], [best, i1]); }
  }
  const out = [];
  for (let i = 0; i < p.length; i++) if (keep[i]) out.push(i);
  return out;
}

/** Circle fit quality of a closed path: {c, r, score} (score 0 = perfect circle) or null. */
function circleOf(p) {
  if (p.length < 8) return null;
  let cx = 0, cy = 0;
  for (const q of p) { cx += q.x; cy += q.y; }
  const c = { x: cx / p.length, y: cy / p.length };
  let r = 0; for (const q of p) r += dist(q, c); r /= p.length;
  if (r <= 1e-6) return null;
  let v = 0; for (const q of p) v += (dist(q, c) - r) ** 2;
  const sd = Math.sqrt(v / p.length) / r;
  // angular coverage around the centre (a closed loop covers 360 degrees)
  const bins = new Uint8Array(12);
  for (const q of p) bins[Math.min(11, Math.floor(((Math.atan2(q.y - c.y, q.x - c.x) + Math.PI) / (2 * Math.PI)) * 12))] = 1;
  let cov = 0; for (const b of bins) cov += b;
  if (cov < 10) return null;
  return { c, r, score: sd };
}

/** Finds the head: a closed round stroke, or a loop inside a stroke. Returns {head, rest (strokes without it)}. */
function findHead(strokes, S) {
  let best = null;
  strokes.forEach((p, si) => {
    const L = pathLength(p);
    if (L < S * 0.12) return;
    // whole stroke closed
    if (dist(p[0], p[p.length - 1]) < Math.max(L * 0.22, S * 0.03)) {
      const c = circleOf(p);
      if (c && c.score < 0.3 && c.r > S * 0.025 && c.r < S * 0.3) {
        const sc = c.score + c.c.y / (S * 50);
        if (!best || sc < best.sc) best = { sc, c: c.c, r: c.r, si, i0: 0, i1: p.length - 1 };
      }
    }
    // a loop inside the stroke (head drawn together with the body)
    const step = 2;
    for (let i = 0; i < p.length; i += step) {
      for (let j = i + 10; j < p.length; j += step) {
        if (dist(p[i], p[j]) > S * 0.025) continue;
        const loop = p.slice(i, j + 1);
        const ll = pathLength(loop);
        if (ll < S * 0.12) continue;
        const c = circleOf(loop);
        if (c && c.score < 0.3 && c.r > S * 0.025 && c.r < S * 0.3) {
          const sc = c.score + c.c.y / (S * 50);
          if (!best || sc < best.sc) best = { sc, c: c.c, r: c.r, si, i0: i, i1: j };
        }
        break;
      }
    }
  });
  if (!best) return { head: null, rest: strokes };
  const rest = [];
  strokes.forEach((p, si) => {
    if (si !== best.si) { rest.push(p); return; }
    const a = p.slice(0, best.i0 + 1), b = p.slice(best.i1);
    if (pathLength(a) > S * 0.04) rest.push(a);
    if (pathLength(b) > S * 0.04) rest.push(b);
  });
  return { head: { c: best.c, r: best.r }, rest };
}

/** Undirected graph of the strokes: nodes [{x, y}], adj [[{to, w, pts}]] (pts = dense path along the edge). */
function buildGraph(polys, dense, tol) {
  const nodes = [], edges = [];
  const addNode = (q) => { nodes.push({ x: q.x, y: q.y }); return nodes.length - 1; };
  polys.forEach((idx, k) => {
    const p = dense[k];
    let prev = addNode(p[idx[0]]);
    for (let m = 1; m < idx.length; m++) {
      const n = addNode(p[idx[m]]);
      edges.push({ a: prev, b: n, pts: p.slice(idx[m - 1], idx[m] + 1), stroke: k });
      prev = n;
    }
  });
  // T junctions: an end node close to the middle of another stroke's edge splits that edge
  const deg = new Array(nodes.length).fill(0);
  for (const e of edges) { deg[e.a]++; deg[e.b]++; }
  for (let n = 0; n < nodes.length; n++) {
    if (deg[n] !== 1) continue;
    let bestE = -1, bestT = 0, bd = tol;
    edges.forEach((e, ei) => {
      if (e.a === n || e.b === n) return;
      const A = nodes[e.a], B = nodes[e.b], ab = sub(B, A), L2 = ab.x * ab.x + ab.y * ab.y;
      if (L2 < 1e-12) return;
      const t = Math.max(0, Math.min(1, ((nodes[n].x - A.x) * ab.x + (nodes[n].y - A.y) * ab.y) / L2));
      if (t < 0.08 || t > 0.92) return; // ends are merged below
      const d = dist(nodes[n], lerp(A, B, t));
      if (d < bd) { bd = d; bestE = ei; bestT = t; }
    });
    if (bestE >= 0) {
      const e = edges[bestE];
      const q = lerp(nodes[e.a], nodes[e.b], bestT);
      const m = addNode(q);
      // split the dense path at the closest sample
      let k = 0, kd = Infinity;
      e.pts.forEach((s, i) => { const d = dist(s, q); if (d < kd) { kd = d; k = i; } });
      k = Math.max(1, Math.min(e.pts.length - 2, k));
      edges.push({ a: m, b: e.b, pts: e.pts.slice(k), stroke: e.stroke });
      e.pts = e.pts.slice(0, k + 1); e.b = m;
      edges.push({ a: n, b: m, pts: [nodes[n], q], stroke: -1 });
      deg.push(0);
    }
  }
  // merge close nodes (union-find)
  const parent = nodes.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    if (dist(nodes[i], nodes[j]) < tol) parent[find(j)] = find(i);
  }
  const map = new Map(), out = [];
  for (let i = 0; i < nodes.length; i++) {
    const r = find(i);
    if (!map.has(r)) { map.set(r, out.length); out.push({ x: 0, y: 0, n: 0 }); }
    const o = out[map.get(r)]; o.x += nodes[i].x; o.y += nodes[i].y; o.n++;
  }
  for (const o of out) { o.x /= o.n; o.y /= o.n; delete o.n; }
  const adj = out.map(() => []);
  for (const e of edges) {
    const a = map.get(find(e.a)), b = map.get(find(e.b));
    if (a === b) continue;
    const w = Math.max(1e-6, pathLength(e.pts));
    adj[a].push({ to: b, w, pts: e.pts });
    adj[b].push({ to: a, w, pts: e.pts.slice().reverse() });
  }
  return { nodes: out, adj };
}

function components(adj) {
  const comp = new Array(adj.length).fill(-1); let k = 0;
  for (let i = 0; i < adj.length; i++) {
    if (comp[i] >= 0) continue;
    const st = [i]; comp[i] = k;
    while (st.length) { const n = st.pop(); for (const e of adj[n]) if (comp[e.to] < 0) { comp[e.to] = k; st.push(e.to); } }
    k++;
  }
  return { comp, count: k };
}

/** Bridges separate pieces whose closest nodes are near (strokes that do not quite touch). */
function bridge(g, maxGap) {
  for (let iter = 0; iter < 8; iter++) {
    const { comp, count } = components(g.adj);
    if (count <= 1) return;
    let best = null;
    for (let i = 0; i < g.nodes.length; i++) for (let j = 0; j < g.nodes.length; j++) {
      if (comp[i] === comp[j] || i > j) continue;
      const d = dist(g.nodes[i], g.nodes[j]);
      if (d < maxGap && (!best || d < best.d)) best = { i, j, d };
    }
    if (!best) return;
    const p = [g.nodes[best.i], g.nodes[best.j]];
    g.adj[best.i].push({ to: best.j, w: best.d, pts: p });
    g.adj[best.j].push({ to: best.i, w: best.d, pts: p.slice().reverse() });
  }
}

function dijkstra(adj, src) {
  const n = adj.length, d = new Array(n).fill(Infinity), prev = new Array(n).fill(-1), done = new Uint8Array(n);
  d[src] = 0;
  for (;;) {
    let u = -1, best = Infinity;
    for (let i = 0; i < n; i++) if (!done[i] && d[i] < best) { best = d[i]; u = i; }
    if (u < 0) break;
    done[u] = 1;
    for (const e of adj[u]) if (d[u] + e.w < d[e.to]) { d[e.to] = d[u] + e.w; prev[e.to] = u; }
  }
  return { d, prev };
}

/** node path src -> t (array of node indices) */
function nodePath(prev, t) { const p = []; for (let n = t; n >= 0; n = prev[n]) p.push(n); return p.reverse(); }

/** dense polyline along a node path */
function densePath(g, np) {
  const out = [g.nodes[np[0]]];
  for (let i = 1; i < np.length; i++) {
    const e = g.adj[np[i - 1]].find((x) => x.to === np[i]);
    const pts = e ? e.pts : [g.nodes[np[i - 1]], g.nodes[np[i]]];
    for (let k = 1; k < pts.length; k++) out.push(pts[k]);
  }
  return out;
}

/** point at arc-length fraction t of a polyline */
export function along(p, t) {
  const L = pathLength(p); if (L <= 0) return { ...p[0] };
  let target = L * t;
  for (let i = 1; i < p.length; i++) {
    const s = dist(p[i - 1], p[i]);
    if (target <= s) return lerp(p[i - 1], p[i], s > 0 ? target / s : 0);
    target -= s;
  }
  return { ...p[p.length - 1] };
}

/** middle joint of a limb path (elbow / knee): the sharpest corner, else at fraction `mid` of the length */
function bendOf(p, mid = 0.5) {
  if (p.length < 3) return along(p, mid);
  const a = p[0], b = p[p.length - 1], ab = sub(b, a), L = Math.hypot(ab.x, ab.y) || 1e-9;
  let bi = -1, bd = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const d = Math.abs(cross(ab, sub(p[i], a))) / L;
    if (d > bd) { bd = d; bi = i; }
  }
  if (bi > 0 && bd > L * 0.1) return { ...p[bi] };
  return along(p, mid);
}

/**
 * Recognizes a stick figure. Returns {joints, guessed: Set, method, head: {c, r} | null}.
 * strokes: [[{x, y}]] (y down, isotropic units).
 */
export function recognize(strokes) {
  const raw = (strokes || []).filter((p) => p && p.length >= 2);
  if (!raw.length) return { joints: null, guessed: new Set(JOINTS), method: 'empty', head: null };
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of raw) for (const q of p) { minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x); minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y); }
  const S = Math.max(maxX - minX, maxY - minY, 1e-3);
  const dense = raw.map((p) => resample(p, S / 120)).filter((p) => p.length >= 2 && pathLength(p) > S * 0.02);
  if (!dense.length) return { joints: null, guessed: new Set(JOINTS), method: 'empty', head: null };
  const { head, rest } = findHead(dense, S);
  const lines = rest.filter((p) => p.length >= 2);
  if (!lines.length) {
    if (!head) return { joints: null, guessed: new Set(JOINTS), method: 'empty', head: null };
    return defaultsBelow(head);
  }
  const polys = lines.map((p) => rdp(p, S * 0.035));
  const g = buildGraph(polys, lines, S * 0.05);
  bridge(g, S * 0.18);
  // neck: the node closest to the head circle (below it), else the top end
  let neck = -1;
  if (head) {
    let bd = Infinity;
    g.nodes.forEach((n, i) => {
      const d = Math.abs(dist(n, head.c) - head.r) + Math.max(0, head.c.y - n.y) * 0.5;
      if (d < bd) { bd = d; neck = i; }
    });
  } else {
    let by = Infinity;
    g.nodes.forEach((n, i) => { if (g.adj[i].length <= 1 && n.y < by) { by = n.y; neck = i; } });
    if (neck < 0) g.nodes.forEach((n, i) => { if (n.y < by) { by = n.y; neck = i; } });
  }
  const { d, prev } = dijkstra(g.adj, neck);
  const ext = [];
  g.nodes.forEach((n, i) => { if (i !== neck && g.adj[i].length === 1 && Number.isFinite(d[i]) && d[i] > S * 0.08) ext.push(i); });
  const paths = new Map(ext.map((e) => [e, nodePath(prev, e)]));
  const lcaDepth = (a, b) => {
    const pa = paths.get(a), pb = paths.get(b);
    let k = 0; while (k < pa.length && k < pb.length && pa[k] === pb[k]) k++;
    return { node: pa[k - 1], depth: d[pa[k - 1]] };
  };
  if (ext.length < 2) return lineOfAction(lines, head, S);
  // feet: the pair sharing the longest prefix (the spine); hands: the two farthest of the rest
  let feet = null;
  for (let i = 0; i < ext.length; i++) for (let j = i + 1; j < ext.length; j++) {
    const l = lcaDepth(ext[i], ext[j]);
    const score = l.depth + 0.25 * Math.min(d[ext[i]], d[ext[j]]);
    if (!feet || score > feet.score) feet = { a: ext[i], b: ext[j], pelvis: l.node, depth: l.depth, score };
  }
  if (ext.length === 2 && feet.depth < S * 0.12) {
    // two ends branching at the neck: arms with no legs, or a "V" of legs drawn from the head
    const lowA = g.nodes[feet.a].y, lowB = g.nodes[feet.b].y, ny = g.nodes[neck].y;
    if (Math.min(lowA, lowB) - ny < S * 0.35) return lineOfAction(lines, head, S);
  }
  const guessed = new Set();
  const J = {};
  const neckP = { ...g.nodes[neck] };
  let pelvisP = { ...g.nodes[feet.pelvis] };
  const spinePath = densePath(g, nodePath(prev, feet.pelvis));
  let spineLen = pathLength(spinePath);
  if (spineLen < S * 0.1) {
    // legs straight from the neck: a short body below it
    spineLen = S * 0.3;
    pelvisP = add(neckP, { x: 0, y: 1 }, spineLen);
    guessed.add('pelvis');
  }
  J.neck = neckP; J.pelvis = pelvisP;
  const down = norm(sub(pelvisP, neckP));
  // screen side of the figure's LEFT when seen from the front (screen right for an upright figure)
  const right = { x: down.y, y: -down.x };
  J.head = head ? { ...head.c } : add(neckP, down, -spineLen * PROP.head);
  if (!head) {
    // no circle: the top end is the head top, the head centre a little below it
    J.head = add(neckP, down, 0);
    const top = neckP;
    J.neck = add(top, down, spineLen * 0.2);
    guessed.add('neck');
  }
  // legs
  const legPath = (e) => densePath(g, nodePath(prev, e).slice(nodePath(prev, e).indexOf(feet.pelvis)));
  const legs = [feet.a, feet.b].map((e) => ({ e, p: legPath(e) }));
  const sgn = (v) => { const s = Math.sign(v.x * right.x + v.y * right.y); return s || 1; };
  legs.forEach((l) => { const tip = g.nodes[l.e]; const k = bendOf(l.p); l.k = k; l.f = { ...tip }; l.s = sgn(sub(lerp(k, tip, 0.5), pelvisP)); });
  legs.sort((a, b) => (b.s - a.s) || ((b.k.x - a.k.x) * right.x + (b.k.y - a.k.y) * right.y));
  // screen right (front view) = the figure's left
  const hipHalf = spineLen * PROP.hipHalf;
  J['hip.L'] = add(pelvisP, right, hipHalf); J['hip.R'] = add(pelvisP, right, -hipHalf);
  guessed.add('hip.L'); guessed.add('hip.R');
  J['knee.L'] = legs[0].k; J['foot.L'] = legs[0].f;
  J['knee.R'] = legs[1].k; J['foot.R'] = legs[1].f;
  // arms
  const others = ext.filter((e) => e !== feet.a && e !== feet.b).sort((a, b) => d[b] - d[a]).slice(0, 2);
  const shoulderBase = (e) => {
    const l = lcaDepth(e, feet.a);
    // the branch point on the spine (never below 45 % of it: arms from the hips are still arms)
    const t = Math.min(0.45, Math.max(0.12, l.depth / Math.max(1e-6, d[feet.pelvis])));
    return { node: l.node, base: along(spinePath, t) };
  };
  const arms = others.map((e) => {
    const sb = shoulderBase(e);
    const np = nodePath(prev, e);
    const k = np.indexOf(sb.node);
    const p = densePath(g, np.slice(Math.max(0, k)));
    p[0] = sb.base;
    return { e, p, base: sb.base, h: { ...g.nodes[e] }, el: bendOf(p, 0.5) };
  });
  const chestBase = arms.length ? arms.reduce((s, a) => add(s, a.base, 1 / arms.length), { x: 0, y: 0 }) : along(spinePath, 0.15);
  const shHalf = spineLen * PROP.shoulderHalf;
  J['shoulder.L'] = add(chestBase, right, shHalf); J['shoulder.R'] = add(chestBase, right, -shHalf);
  guessed.add('shoulder.L'); guessed.add('shoulder.R');
  arms.forEach((a) => { a.s = (a.el.x - chestBase.x) * right.x + (a.el.y - chestBase.y) * right.y + 0.5 * ((a.h.x - chestBase.x) * right.x + (a.h.y - chestBase.y) * right.y); });
  arms.sort((a, b) => b.s - a.s);
  const hang = (sideK, name) => {
    const sh = J['shoulder.' + name];
    J['elbow.' + name] = add(add(sh, down, spineLen * PROP.upperArm), right, sideK * spineLen * 0.05);
    J['hand.' + name] = add(add(sh, down, spineLen * (PROP.upperArm + PROP.forearm)), right, sideK * spineLen * 0.08);
    guessed.add('elbow.' + name); guessed.add('hand.' + name);
  };
  if (arms.length === 2) {
    J['elbow.L'] = arms[0].el; J['hand.L'] = arms[0].h; J['elbow.R'] = arms[1].el; J['hand.R'] = arms[1].h;
  } else if (arms.length === 1) {
    const a = arms[0];
    const name = a.s >= 0 ? 'L' : 'R';
    J['elbow.' + name] = a.el; J['hand.' + name] = a.h;
    hang(name === 'L' ? -1 : 1, name === 'L' ? 'R' : 'L');
  } else { hang(1, 'L'); hang(-1, 'R'); }
  return { joints: J, guessed, method: 'graph', head };
}

/** Only a head: a standing figure below it. */
function defaultsBelow(head) {
  const s = head.r / PROP.head;
  const neck = { x: head.c.x, y: head.c.y + head.r * 1.15 };
  const J = defaultFigure(neck, s);
  J.head = { ...head.c };
  const guessed = new Set(JOINTS); guessed.delete('head');
  return { joints: J, guessed, method: 'line', head };
}

/** Upright default figure under a neck point, spine length s. */
export function defaultFigure(neck, s) {
  const J = { neck: { ...neck }, head: { x: neck.x, y: neck.y - s * PROP.head } };
  J.pelvis = { x: neck.x, y: neck.y + s };
  const ch = { x: neck.x, y: neck.y + s * 0.15 };
  J['shoulder.L'] = { x: ch.x + s * PROP.shoulderHalf, y: ch.y }; J['shoulder.R'] = { x: ch.x - s * PROP.shoulderHalf, y: ch.y };
  for (const [n, k] of [['L', 1], ['R', -1]]) {
    const sh = J['shoulder.' + n];
    J['elbow.' + n] = { x: sh.x + k * s * 0.05, y: sh.y + s * PROP.upperArm };
    J['hand.' + n] = { x: sh.x + k * s * 0.08, y: sh.y + s * (PROP.upperArm + PROP.forearm) };
    const hip = { x: J.pelvis.x + k * s * PROP.hipHalf, y: J.pelvis.y };
    J['hip.' + n] = hip;
    J['knee.' + n] = { x: hip.x, y: hip.y + s * PROP.thigh };
    J['foot.' + n] = { x: hip.x, y: hip.y + s * (PROP.thigh + PROP.shin) };
  }
  return J;
}

/**
 * Line of action: the longest stroke is the body line from the head (its upper end) down
 * the spine to the leading foot; the other leg and the arms are placed by default.
 */
function lineOfAction(lines, head, S) {
  let p = lines.reduce((a, b) => (pathLength(b) > pathLength(a) ? b : a));
  if (head) { if (dist(p[p.length - 1], head.c) < dist(p[0], head.c)) p = p.slice().reverse(); } else if (p[p.length - 1].y < p[0].y) p = p.slice().reverse();
  const L = pathLength(p);
  const J = {};
  const guessed = new Set(JOINTS);
  const top = p[0];
  J.head = head ? { ...head.c } : { ...top };
  J.neck = head ? { ...top } : along(p, 0.12);
  J.pelvis = along(p, 0.5);
  J['knee.L'] = along(p, 0.75); J['foot.L'] = { ...p[p.length - 1] };
  for (const n of ['head', 'neck', 'pelvis', 'knee.L', 'foot.L']) guessed.delete(n);
  const s = Math.max(dist(J.neck, J.pelvis), L * 0.25);
  const down = norm(sub(J.pelvis, J.neck));
  const right = { x: down.y, y: -down.x };
  const chest = lerp(J.neck, J.pelvis, 0.15);
  J['shoulder.L'] = add(chest, right, s * PROP.shoulderHalf); J['shoulder.R'] = add(chest, right, -s * PROP.shoulderHalf);
  J['hip.L'] = add(J.pelvis, right, s * PROP.hipHalf); J['hip.R'] = add(J.pelvis, right, -s * PROP.hipHalf);
  for (const [n, k] of [['L', 1], ['R', -1]]) {
    const sh = J['shoulder.' + n];
    J['elbow.' + n] = add(add(sh, down, s * PROP.upperArm), right, k * s * 0.06);
    J['hand.' + n] = add(add(sh, down, s * (PROP.upperArm + PROP.forearm)), right, k * s * 0.1);
  }
  // the other leg straight below its hip (world down, not along the body line)
  const hr = J['hip.R'];
  J['knee.R'] = { x: hr.x, y: hr.y + s * PROP.thigh };
  J['foot.R'] = { x: hr.x, y: hr.y + s * (PROP.thigh + PROP.shin) };
  return { joints: J, guessed, method: 'line', head };
}
