// Rubik's Cube solver for rubiks-cube-solver-01-run-20261206 (@shifa-aulia).
// Two-phase search after Herbert Kociemba's published algorithm, implemented
// from scratch: cubie model derived from 3D geometry, coordinates and
// pruning tables generated at runtime, node-count budgets only (no clock,
// no randomness), every candidate replay-verified before it is written.
// Deep phase-1 layers use admissible f-pruning (f = depth + max(h1,
// edgeJoint18, cornerDist18)) with children ordered by (f,h) and G1 leaves
// tried in lower-bound order. Runs as `node /bot/main.ts` on Node 22.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7), edges UR UF UL UB DR DF DL
// DB FR FL BL BR (0..11), Kociemba facelet order U R F D L B. A state holds
// cp/co (corner permutation/orientation) and ep/eo (edge ditto).
export const FACES = 'URFDLB';
const CPOS = [[1,1,1],[-1,1,1],[-1,1,-1],[1,1,-1],[1,-1,1],[-1,-1,1],[-1,-1,-1],[1,-1,-1]];
const EPOS = [[1,1,0],[0,1,1],[-1,1,0],[0,1,-1],[1,-1,0],[0,-1,1],[-1,-1,0],[0,-1,-1],[1,0,1],[-1,0,1],[-1,0,-1],[1,0,-1]];
const fidx = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CSLOT = [
  [[fidx('U',9),[0,1,0]],[fidx('R',1),[1,0,0]],[fidx('F',3),[0,0,1]]],
  [[fidx('U',7),[0,1,0]],[fidx('F',1),[0,0,1]],[fidx('L',3),[-1,0,0]]],
  [[fidx('U',1),[0,1,0]],[fidx('L',1),[-1,0,0]],[fidx('B',3),[0,0,-1]]],
  [[fidx('U',3),[0,1,0]],[fidx('B',1),[0,0,-1]],[fidx('R',3),[1,0,0]]],
  [[fidx('D',3),[0,-1,0]],[fidx('F',9),[0,0,1]],[fidx('R',7),[1,0,0]]],
  [[fidx('D',1),[0,-1,0]],[fidx('L',9),[-1,0,0]],[fidx('F',7),[0,0,1]]],
  [[fidx('D',7),[0,-1,0]],[fidx('B',9),[0,0,-1]],[fidx('L',7),[-1,0,0]]],
  [[fidx('D',9),[0,-1,0]],[fidx('R',9),[1,0,0]],[fidx('B',7),[0,0,-1]]],
];
const ESLOT = [
  [[fidx('U',6),[0,1,0]],[fidx('R',2),[1,0,0]]],
  [[fidx('U',8),[0,1,0]],[fidx('F',2),[0,0,1]]],
  [[fidx('U',4),[0,1,0]],[fidx('L',2),[-1,0,0]]],
  [[fidx('U',2),[0,1,0]],[fidx('B',2),[0,0,-1]]],
  [[fidx('D',6),[0,-1,0]],[fidx('R',8),[1,0,0]]],
  [[fidx('D',2),[0,-1,0]],[fidx('F',8),[0,0,1]]],
  [[fidx('D',4),[0,-1,0]],[fidx('L',8),[-1,0,0]]],
  [[fidx('D',8),[0,-1,0]],[fidx('B',8),[0,0,-1]]],
  [[fidx('F',6),[0,0,1]],[fidx('R',4),[1,0,0]]],
  [[fidx('F',4),[0,0,1]],[fidx('L',6),[-1,0,0]]],
  [[fidx('B',6),[0,0,-1]],[fidx('L',4),[-1,0,0]]],
  [[fidx('B',4),[0,0,-1]],[fidx('R',6),[1,0,0]]],
];
const CCOL = ['URF','UFL','ULB','UBR','DFR','DLF','DBL','DRB'];
const ECOL = ['UR','UF','UL','UB','DR','DF','DL','DB','FR','FL','BL','BR'];
const FACE_NORMAL = [[0,1,0],[1,0,0],[0,0,1],[0,-1,0],[-1,0,0],[0,0,-1]];
export function solvedState() {
  return { cp: [0,1,2,3,4,5,6,7], co: [0,0,0,0,0,0,0,0], ep: [0,1,2,3,4,5,6,7,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] };
}
export function cloneState(s) { return { cp: s.cp.slice(), co: s.co.slice(), ep: s.ep.slice(), eo: s.eo.slice() }; }
export function isSolved(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}
export function toFacelets(s) {
  const out = new Array(54);
  for (let f = 0; f < 6; f++) out[9 * f + 4] = FACES[f];
  for (let i = 0; i < 8; i++) {
    const cubie = CCOL[s.cp[i]], ori = s.co[i];
    for (let k = 0; k < 3; k++) out[CSLOT[i][k][0]] = cubie[(k - ori + 3) % 3];
  }
  for (let i = 0; i < 12; i++) {
    const cubie = ECOL[s.ep[i]], ori = s.eo[i];
    out[ESLOT[i][0][0]] = cubie[ori];
    out[ESLOT[i][1][0]] = cubie[1 - ori];
  }
  return out.join('');
}
// Strict parse: returns null (never throws) for anything that is not a
// reachable cube: wrong length/alphabet, wrong centers, unknown or
// duplicated cubies, orientation/parity sums that cannot occur.
export function parseCube(str) {
  if (typeof str !== 'string') return null;
  const s = str.trim();
  if (s.length !== 54 || /[^URFDLB]/.test(s)) return null;
  for (let f = 0; f < 6; f++) if (s[9 * f + 4] !== FACES[f]) return null;
  const c = solvedState();
  const seenC = new Set(), seenE = new Set();
  let coSum = 0, eoSum = 0;
  for (let i = 0; i < 8; i++) {
    let found = -1, ori = -1;
    for (let o = 0; o < 3; o++) {
      const a = s[CSLOT[i][o][0]], b = s[CSLOT[i][(o + 1) % 3][0]], d = s[CSLOT[i][(o + 2) % 3][0]];
      const j = CCOL.findIndex(cc => cc[0] === a && cc[1] === b && cc[2] === d);
      if (j >= 0) { found = j; ori = o; break; }
    }
    if (found < 0 || seenC.has(found)) return null;
    seenC.add(found); c.cp[i] = found; c.co[i] = ori; coSum += ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[ESLOT[i][0][0]], b = s[ESLOT[i][1][0]];
    let j = ECOL.indexOf(a + b), ori = 0;
    if (j < 0) { j = ECOL.indexOf(b + a); ori = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = ori; eoSum += ori;
  }
  if (coSum % 3 !== 0 || eoSum % 2 !== 0) return null;
  const parity = (p) => { let par = 0; for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) par ^= 1; return par; };
  if (parity(c.cp) !== parity(c.ep)) return null;
  if (toFacelets(c) !== s) return null;
  return c;
}
// Quarter turns as 3D rotations of the turned layer (clockwise seen from
// outside the face): U (y=1) x->-z,z->x; R (x=1) y->z,z->-y; F (z=1)
// x->y,y->-x; D (y=-1) x->z,z->-x; L (x=-1) y->-z,z->y; B (z=-1) x->-y,y->x.
const ROTF = [
  (p) => [-p[2], p[1], p[0]],
  (p) => [p[0], p[2], -p[1]],
  (p) => [p[1], -p[0], p[2]],
  (p) => [p[2], p[1], -p[0]],
  (p) => [p[0], -p[2], p[1]],
  (p) => [-p[1], p[0], p[2]],
];
const LAYER = [(p) => p[1] === 1, (p) => p[0] === 1, (p) => p[2] === 1, (p) => p[1] === -1, (p) => p[0] === -1, (p) => p[2] === -1];
function posIndex(list, p) { for (let i = 0; i < list.length; i++) if (list[i][0] === p[0] && list[i][1] === p[1] && list[i][2] === p[2]) return i; return -1; }
function slotOf(slots, normal) { for (let i = 0; i < slots.length; i++) { const n = slots[i][1]; if (n[0] === normal[0] && n[1] === normal[1] && n[2] === normal[2]) return i; } return -1; }
function buildBasic(face) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const moved = LAYER[face](CPOS[i]);
    const to = posIndex(CPOS, moved ? ROTF[face](CPOS[i]) : CPOS[i]);
    cp[to] = i;
    co[to] = moved ? slotOf(CSLOT[to], ROTF[face](CSLOT[i][0][1])) : 0;
  }
  for (let i = 0; i < 12; i++) {
    const moved = LAYER[face](EPOS[i]);
    const to = posIndex(EPOS, moved ? ROTF[face](EPOS[i]) : EPOS[i]);
    ep[to] = i;
    eo[to] = moved ? slotOf(ESLOT[to], ROTF[face](ESLOT[i][0][1])) : 0;
  }
  return { cp, co, ep, eo };
}
const BASIC = [0,1,2,3,4,5].map(buildBasic);
function multiplyInto(s, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = s.cp[from]; co[to] = (s.co[from] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = s.ep[from]; eo[to] = (s.eo[from] + m.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
const MOVECUBE = [];
for (let f = 0; f < 6; f++) {
  const q = BASIC[f], h = multiplyInto(q, q), t = multiplyInto(h, q);
  MOVECUBE.push(q, h, t);
}
export function applyMoves(s, moves) {
  let c = cloneState(s);
  for (const m of moves) c = multiplyInto(c, MOVECUBE[m]);
  return c;
}
export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
export function parseMoves(text) {
  const out = [];
  const t = text.trim();
  if (t === '') return out;
  for (const tok of t.split(/\s+/)) {
    const mm = /^([URFDLB])([2']?)$/.exec(tok);
    if (!mm) throw new Error('bad move ' + tok);
    out.push(FACES.indexOf(mm[1]) * 3 + (mm[2] === '2' ? 1 : mm[2] === "'" ? 2 : 0));
  }
  return out;
}
export function invertMove(m) { const p = m % 3; return m - p + (p === 1 ? 1 : 2 - p); }
export function invertMoves(moves) { return moves.slice().reverse().map(invertMove); }
export function inverseState(s) {
  const inv = solvedState();
  for (let i = 0; i < 8; i++) { inv.cp[s.cp[i]] = i; inv.co[s.cp[i]] = (3 - s.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[s.ep[i]] = i; inv.eo[s.ep[i]] = s.eo[i]; }
  return inv;
}

// --------------------------------------------------------------------- views
// Whole-cube rotations relabel the cube so the same two-phase search sees a
// different subgroup axis: view 2 rotates F<->U (the rotFB axis), view 3
// rotates R<->U (rotRL); views 4/5 are their inverses. Views 0/1 are the
// direct cube and its inverse. A solution found on a view is mapped back
// move by move and replay-verified on the original cube.
const ROT = [
  (p) => p.slice(),
  (p) => [p[0], p[2], -p[1]],
  (p) => [-p[1], p[0], p[2]],
];
const ROTFACE = ROT.map(rot => FACE_NORMAL.map(n => {
  const rn = rot(n);
  return FACE_NORMAL.findIndex(m => m[0] === rn[0] && m[1] === rn[1] && m[2] === rn[2]);
}));
function faceletPerm(view) {
  const rot = ROT[view];
  const cells = [];
  for (let i = 0; i < 8; i++) for (let k = 0; k < 3; k++) cells.push({ idx: CSLOT[i][k][0], pos: CPOS[i], n: CSLOT[i][k][1] });
  for (let i = 0; i < 12; i++) for (let k = 0; k < 2; k++) cells.push({ idx: ESLOT[i][k][0], pos: EPOS[i], n: ESLOT[i][k][1] });
  for (let f = 0; f < 6; f++) cells.push({ idx: 9 * f + 4, pos: FACE_NORMAL[f], n: FACE_NORMAL[f] });
  const byKey = new Map(cells.map(c => [c.pos.join(',') + '|' + c.n.join(','), c.idx]));
  const perm = new Array(54);
  for (const c of cells) perm[byKey.get(rot(c.pos).join(',') + '|' + rot(c.n).join(','))] = c.idx;
  return perm;
}
const ROTPERM = [faceletPerm(0), faceletPerm(1), faceletPerm(2)];
const ROTPERM_INV = ROTPERM.map(perm => { const inv = new Array(54); for (let i = 0; i < 54; i++) inv[perm[i]] = i; return inv; });
// Rotating the whole cube moves the centres too; renaming each colour by
// the face its centre moved to restores the fixed-centre frame (the result
// is the conjugate cube, whose solutions map back by the inverse face map).
function rotateBy(s, perm, faceMap) {
  const str = toFacelets(s), out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = FACES[faceMap[FACES.indexOf(str[perm[i]])]];
  return parseCube(out.join(''));
}
export function rotateState(s, view) {
  if (view === 0) return cloneState(s);
  return rotateBy(s, ROTPERM[view], ROTFACE[view]);
}
export function rotateStateBack(s, view) {
  if (view === 0) return cloneState(s);
  const fm = ROTFACE[view], back = new Array(6);
  for (let f = 0; f < 6; f++) back[fm[f]] = f;
  return rotateBy(s, ROTPERM_INV[view], back);
}
export function mapMovesBack(moves, view) {
  if (view === 0) return moves.slice();
  const fm = ROTFACE[view];
  const back = new Array(6);
  for (let f = 0; f < 6; f++) back[fm[f]] = f;
  return moves.map(m => back[(m / 3) | 0] * 3 + (m % 3));
}
export function viewState(state, view) {
  if (view === 0) return state;
  if (view === 1) return inverseState(state);
  if (view === 2) return rotateState(state, 1);
  if (view === 3) return rotateState(state, 2);
  if (view === 4) return inverseState(rotateState(state, 1));
  return inverseState(rotateState(state, 2));
}
export function viewMovesBack(moves, view) {
  if (view === 0) return moves.slice();
  if (view === 1) return invertMoves(moves);
  if (view === 2) return mapMovesBack(moves, 1);
  if (view === 3) return mapMovesBack(moves, 2);
  if (view === 4) return mapMovesBack(invertMoves(moves), 1);
  return mapMovesBack(invertMoves(moves), 2);
}

// --------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const CNK = [];
for (let n = 0; n <= 12; n++) { CNK.push([]); for (let k = 0; k <= 12; k++) CNK[n].push(k > n ? 0 : FACT[n] / (FACT[k] * FACT[n - k])); }
export function twistOf(s) { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + s.co[i]; return v; }
export function flipOf(s) { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + s.eo[i]; return v; }
export function sliceOf(s) {
  const p = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) p.push(i);
  let idx = 0;
  for (let k = 0; k < 4; k++) idx += CNK[11 - p[3 - k]][k + 1];
  return idx;
}
export function cubeFromTwist(tw) {
  const s = solvedState(); let parity = 0;
  for (let i = 6; i >= 0; i--) { const o = tw % 3; tw = (tw / 3) | 0; s.co[i] = o; parity += o; }
  s.co[7] = (3 - (parity % 3)) % 3;
  return s;
}
export function cubeFromFlip(fl) {
  const s = solvedState(); let parity = 0;
  for (let i = 10; i >= 0; i--) { const o = fl % 2; fl = (fl / 2) | 0; s.eo[i] = o; parity += o; }
  s.eo[11] = parity % 2;
  return s;
}
export function cubeFromSlice(idx) {
  const s = solvedState();
  const q = [0, 0, 0, 0];
  let rest = idx;
  for (let k = 3; k >= 0; k--) {
    let v = k;
    while (CNK[v + 1][k + 1] <= rest) v++;
    q[k] = v; rest -= CNK[v][k + 1];
  }
  const p = [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
  const isSlicePos = new Array(12).fill(false);
  for (const x of p) isSlicePos[x] = true;
  let ud = 0, sl = 8;
  for (let i = 0; i < 12; i++) s.ep[i] = isSlicePos[i] ? sl++ : ud++;
  return s;
}
function permIndex(perm, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) { let s = 0; for (let j = i + 1; j < n; j++) if (perm[j] < perm[i]) s++; idx += s * FACT[n - 1 - i]; }
  return idx;
}
function permFromIndex(idx, n, base) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(base + i);
  const out = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (idx / f) | 0;
    idx -= k * f;
    out.push(avail.splice(k, 1)[0]);
  }
  return out;
}
export function cornerPermOf(s) { return permIndex(s.cp, 8); }
export function edgePermOf(s) { return permIndex(s.ep.slice(0, 8), 8); }
export function slicePermOf(s) { return permIndex(s.ep.slice(8, 12).map(x => x - 8), 4); }
export function cubeFromCornerPerm(idx) { const s = solvedState(); s.cp = permFromIndex(idx, 8, 0); return s; }
function subCoordOf(ep, edges) {
  const pos = edges.map((e) => ep.indexOf(e));
  const sorted = pos.slice().sort((x, y) => x - y);
  let comb = 0;
  for (let i = 0; i < edges.length; i++) comb += CNK[sorted[i]][i + 1];
  const byPos = pos.map((p, i) => [p, i]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
  return comb * FACT[edges.length] + permIndex(byPos, edges.length);
}
function cubeFromSubCoord(idx, edges) {
  const s = solvedState();
  const k = edges.length;
  let a = (idx / FACT[k]) | 0; const b = idx % FACT[k];
  const pos = [];
  for (let i = k; i >= 1; i--) { let p = i - 1; while (CNK[p + 1][i] <= a) p++; pos.unshift(p); a -= CNK[p][i]; }
  const order = permFromIndex(b, k, 0);
  const ep = new Array(12).fill(-1);
  for (let i = 0; i < k; i++) ep[pos[i]] = edges[order[i]];
  const rest = [];
  for (let e = 0; e < 12; e++) if (!edges.includes(e)) rest.push(e);
  let ri = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = rest[ri++];
  s.ep = ep;
  return s;
}
const UR_EDGES = [0, 1, 2], UB_EDGES = [3, 4, 5];
export const urOf = (s) => subCoordOf(s.ep, UR_EDGES);
export const ubOf = (s) => subCoordOf(s.ep, UB_EDGES);

export const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN2 = new Uint8Array(18);
for (const m of MOVES2) IN2[m] = 1;
// Moves allowed after a move of face `last` (6 = start): never the same face
// twice, and on one axis only in the order U<D, R<L, F<B (same-axis moves
// commute, so every sequence has a canonical reordering no longer than it).
function nextList(phase2Only, nonPhase2Only) {
  const lists = [];
  for (let last = 0; last < 7; last++) {
    const out = [];
    for (let m = 0; m < 18; m++) {
      if (phase2Only && !IN2[m]) continue;
      if (nonPhase2Only && IN2[m]) continue;
      const face = (m / 3) | 0;
      if (last !== 6 && (face === last || face === last - 3)) continue;
      out.push(m);
    }
    lists.push(Int8Array.from(out));
  }
  return lists;
}
const NEXT1 = nextList(false, false);
const NEXTNP = nextList(false, true);
const NEXT2 = nextList(true, false);

// -------------------------------------------------------------------- tables
export const TABLES = {};
let tablesReady = false;
function bfsPrune(size, expand) {
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  table[0] = 0; queue[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const cur = queue[head++];
    const d = table[cur] + 1;
    expand(cur, (nxt) => { if (table[nxt] === 255) { table[nxt] = d; queue[tail++] = nxt; } });
  }
  return table;
}
export function initTables() {
  if (tablesReady) return TABLES;
  const T = TABLES;
  T.twistMove = new Uint16Array(2187 * 18);
  T.flipMove = new Uint16Array(2048 * 18);
  T.sliceMove = new Uint16Array(495 * 18);
  for (let i = 0; i < 2187; i++) { const c = cubeFromTwist(i); for (let m = 0; m < 18; m++) T.twistMove[i * 18 + m] = twistOf(applyMoves(c, [m])); }
  for (let i = 0; i < 2048; i++) { const c = cubeFromFlip(i); for (let m = 0; m < 18; m++) T.flipMove[i * 18 + m] = flipOf(applyMoves(c, [m])); }
  for (let i = 0; i < 495; i++) {
    const c = cubeFromSlice(i);
    const occ = [];
    for (let p = 0; p < 12; p++) if (c.ep[p] >= 8) occ.push(p);
    for (let m = 0; m < 18; m++) {
      const mc = MOVECUBE[m], np = [];
      for (let to = 0; to < 12; to++) if (occ.includes(mc.ep[to])) np.push(to);
      const probe = solvedState();
      const isS = new Array(12).fill(false);
      for (const x of np) isS[x] = true;
      let ud = 0, sl = 8;
      for (let p = 0; p < 12; p++) probe.ep[p] = isS[p] ? sl++ : ud++;
      T.sliceMove[i * 18 + m] = sliceOf(probe);
    }
  }
  T.cornerMove = new Uint16Array(40320 * 10);
  T.edgeMove = new Uint16Array(40320 * 10);
  T.slicePermMove = new Uint8Array(24 * 10);
  T.cornerMove18 = new Uint16Array(40320 * 18);
  for (let i = 0; i < 40320; i++) {
    const c = cubeFromCornerPerm(i);
    for (let k = 0; k < 10; k++) T.cornerMove[i * 10 + k] = cornerPermOf(applyMoves(c, [MOVES2[k]]));
    for (let m = 0; m < 18; m++) T.cornerMove18[i * 18 + m] = cornerPermOf(applyMoves(c, [m]));
  }
  for (let i = 0; i < 40320; i++) {
    const c = solvedState();
    const perm = permFromIndex(i, 8, 0);
    for (let p = 0; p < 8; p++) c.ep[p] = perm[p];
    for (let k = 0; k < 10; k++) T.edgeMove[i * 10 + k] = edgePermOf(applyMoves(c, [MOVES2[k]]));
  }
  for (let i = 0; i < 24; i++) {
    const c = solvedState();
    const perm = permFromIndex(i, 4, 8);
    for (let p = 0; p < 4; p++) c.ep[8 + p] = perm[p];
    for (let k = 0; k < 10; k++) T.slicePermMove[i * 10 + k] = slicePermOf(applyMoves(c, [MOVES2[k]]));
  }
  T.urMove = new Uint16Array(1320 * 18);
  T.ubMove = new Uint16Array(1320 * 18);
  for (let i = 0; i < 1320; i++) {
    const c1 = cubeFromSubCoord(i, UR_EDGES), c2 = cubeFromSubCoord(i, UB_EDGES);
    for (let m = 0; m < 18; m++) { T.urMove[i * 18 + m] = urOf(applyMoves(c1, [m])); T.ubMove[i * 18 + m] = ubOf(applyMoves(c2, [m])); }
  }
  // Pruning tables: exact BFS distances on closed projections, hence
  // admissible lower bounds. sliceTwist/sliceFlip/twistFlip bound the
  // phase-1 distance (h1); cornerSlice/edgeSlice bound phase 2 (h2);
  // edgeJoint18 and cornerDist18 bound the total remaining moves and feed
  // the f-prune of the deep layer search. A 255 entry means the projected
  // state is unreachable in that projection's move set and is never used
  // as a distance.
  T.sliceTwist = bfsPrune(495 * 2187, (cur, push) => {
    const sl = cur % 495, tw = (cur / 495) | 0;
    for (let m = 0; m < 18; m++) push(T.twistMove[tw * 18 + m] * 495 + T.sliceMove[sl * 18 + m]);
  });
  T.sliceFlip = bfsPrune(495 * 2048, (cur, push) => {
    const sl = cur % 495, fl = (cur / 495) | 0;
    for (let m = 0; m < 18; m++) push(T.flipMove[fl * 18 + m] * 495 + T.sliceMove[sl * 18 + m]);
  });
  T.twistFlip = bfsPrune(2187 * 2048, (cur, push) => {
    const fl = cur % 2048, tw = (cur / 2048) | 0;
    for (let m = 0; m < 18; m++) push(T.twistMove[tw * 18 + m] * 2048 + T.flipMove[fl * 18 + m]);
  });
  T.cornerSlice = bfsPrune(40320 * 24, (cur, push) => {
    const sp = cur % 24, cp = (cur / 24) | 0;
    for (let k = 0; k < 10; k++) push(T.cornerMove[cp * 10 + k] * 24 + T.slicePermMove[sp * 10 + k]);
  });
  T.edgeSlice = bfsPrune(40320 * 24, (cur, push) => {
    const sp = cur % 24, ep = (cur / 24) | 0;
    for (let k = 0; k < 10; k++) push(T.edgeMove[ep * 10 + k] * 24 + T.slicePermMove[sp * 10 + k]);
  });
  T.cornerDist18 = bfsPrune(40320, (cur, push) => {
    for (let m = 0; m < 18; m++) push(T.cornerMove18[cur * 18 + m]);
  });
  {
    const dist = new Uint8Array(1320 * 1320).fill(255);
    const queue = new Int32Array(1320 * 1320);
    const s0 = urOf(solvedState()) * 1320 + ubOf(solvedState());
    dist[s0] = 0; queue[0] = s0;
    let head = 0, tail = 1;
    while (head < tail) {
      const cur = queue[head++];
      const d = dist[cur] + 1;
      const ub = cur % 1320, ur = (cur / 1320) | 0;
      for (let m = 0; m < 18; m++) {
        const nxt = T.urMove[ur * 18 + m] * 1320 + T.ubMove[ub * 18 + m];
        if (dist[nxt] === 255) { dist[nxt] = d; queue[tail++] = nxt; }
      }
    }
    T.edgeJoint = dist;
  }
  tablesReady = true;
  return T;
}
export function h1Of(tw, fl, sl) {
  const T = TABLES;
  let h = T.twistFlip[tw * 2048 + fl];
  const a = T.sliceTwist[tw * 495 + sl];
  if (a > h) h = a;
  const b = T.sliceFlip[fl * 495 + sl];
  if (b > h) h = b;
  return h;
}

// -------------------------------------------------------------------- search
const MOVE2IDX = new Int8Array(18).fill(-1);
MOVES2.forEach((m, k) => { MOVE2IDX[m] = k; });
// Phase-2 coordinates at a G1 node, recovered by replaying the phase-1 path
// on the permutations only (orientations are zero in G1 by definition).
const _cpA = new Int8Array(8), _cpB = new Int8Array(8), _epA = new Int8Array(12), _epB = new Int8Array(12);
function permIndex8(p) {
  let idx = 0;
  for (let i = 0; i < 8; i++) { let s = 0; for (let j = i + 1; j < 8; j++) if (p[j] < p[i]) s++; idx += s * FACT[7 - i]; }
  return idx;
}
function phase2CoordsInto(state, path, d1, out) {
  let cp = _cpA, ncp = _cpB, ep = _epA, nep = _epB;
  for (let i = 0; i < 8; i++) cp[i] = state.cp[i];
  for (let i = 0; i < 12; i++) ep[i] = state.ep[i];
  for (let i = 0; i < d1; i++) {
    const mc = MOVECUBE[path[i]];
    for (let to = 0; to < 8; to++) ncp[to] = cp[mc.cp[to]];
    for (let to = 0; to < 12; to++) nep[to] = ep[mc.ep[to]];
    const tc = cp; cp = ncp; ncp = tc;
    const te = ep; ep = nep; nep = te;
  }
  out.cp = permIndex8(cp);
  out.ep = permIndex8(ep);
  let sp = 0;
  for (let i = 0; i < 4; i++) { let s = 0; for (let j = i + 1; j < 4; j++) if (ep[8 + j] < ep[8 + i]) s++; sp += s * FACT[3 - i]; }
  out.sp = sp;
  return out;
}
// Phase 2: IDA* over the 10 subgroup moves. Returns {moves, nodes, capped}
// where capped means the node cap stopped the search (not a proof).
function phase2Search(cp0, ep0, sp0, maxDepth, nodeCap, lastFace) {
  const CM = TABLES.cornerMove, EM = TABLES.edgeMove, SM = TABLES.slicePermMove;
  const CS = TABLES.cornerSlice, ES = TABLES.edgeSlice;
  const path = new Int8Array(24);
  let nodes = 0, capped = false;
  const a0 = CS[cp0 * 24 + sp0], b0 = ES[ep0 * 24 + sp0];
  const h20 = a0 > b0 ? a0 : b0;
  if (h20 > maxDepth) return { moves: null, nodes: 0, capped: false };
  function dfs(cp, ep, sp, depth, remaining, last) {
    if (++nodes > nodeCap) { capped = true; return false; }
    if (remaining === 0) return cp === 0 && ep === 0 && sp === 0;
    if (CS[cp * 24 + sp] > remaining) return false;
    if (ES[ep * 24 + sp] > remaining) return false;
    const list = NEXT2[last];
    const cp10 = cp * 10, ep10 = ep * 10, sp10 = sp * 10;
    for (let i = 0; i < list.length; i++) {
      const m = list[i], k = MOVE2IDX[m];
      path[depth] = m;
      if (dfs(CM[cp10 + k], EM[ep10 + k], SM[sp10 + k], depth + 1, remaining - 1, (m / 3) | 0)) return true;
      if (capped) return false;
    }
    return false;
  }
  for (let limit = h20; limit <= maxDepth; limit++) {
    if (dfs(cp0, ep0, sp0, 0, limit, lastFace)) return { moves: Array.from(path.subarray(0, limit)), nodes, capped: false };
    if (capped) return { moves: null, nodes, capped: true };
  }
  return { moves: null, nodes, capped: false };
}
// Deep layer search: enumerate phase-1 paths of exactly d1 moves ending in
// G1, with combined pruning (layer prune h1 <= remaining, and total-bound
// prune f = depth + max(h1, edgeJoint18, cornerDist18) < bestLen; every f
// component is an exact BFS distance on a closed projection, so the prune
// never removes a path that could beat the incumbent). Children are
// visited in ascending (f,h) order so a node-capped prefix reaches the
// low-bound G1 leaves first; leaves are tried with exact phase 2 in
// ascending lower-bound order (lb = d1 + h2). One node is counted per
// generated child. opts.first stops at the first solution found (phase 0).
export function layerSearch(state, incumbentLen, nodeCap, d1, opts = {}) {
  initTables();
  const T = TABLES;
  const TM = T.twistMove, FM = T.flipMove, SM = T.sliceMove;
  const CM18 = T.cornerMove18, UM = T.urMove, VM = T.ubMove;
  const TF = T.twistFlip, ST = T.sliceTwist, SF = T.sliceFlip, EJ = T.edgeJoint, CD = T.cornerDist18;
  const CS = T.cornerSlice, ES = T.edgeSlice;
  let bestLen = incumbentLen, best = null;
  let nodes = 0, p2Nodes = 0, p2Attempts = 0, p2Capped = 0, leavesSeen = 0;
  let aborted = false;
  let leaves = [], leafSeq = 0;
  const seenLeaf = new Set();
  const cappedLeaves = [];
  const scratch = {};
  function tryLeaf(lf, cap) {
    if (lf.lb >= bestLen) return false;
    const p2 = phase2Search(lf.cp, lf.ep, lf.sp, bestLen - 1 - lf.depth, cap, lf.last);
    p2Nodes += p2.nodes; p2Attempts++;
    if (p2.moves) {
      const cand = lf.path.concat(p2.moves);
      if (cand.length < bestLen && isSolved(applyMoves(state, cand))) { best = cand; bestLen = cand.length; return true; }
    } else if (p2.capped) { p2Capped++; cappedLeaves.push(lf); }
    return false;
  }
  function processLeaves(force) {
    if (!leaves.length || (!force && leaves.length < 64)) return false;
    leaves.sort((x, y) => (x.lb - y.lb) || (x.seq - y.seq));
    const batch = leaves; leaves = [];
    for (const lf of batch) if (tryLeaf(lf, opts.p2Cap ?? 30000) && opts.first) return true;
    return false;
  }
  const MAXD = 20;
  const sTw = new Int32Array(MAXD), sFl = new Int32Array(MAXD), sSl = new Int32Array(MAXD);
  const sCp = new Int32Array(MAXD), sUr = new Int32Array(MAXD), sUb = new Int32Array(MAXD);
  const sLast = new Int32Array(MAXD), sNext = new Int32Array(MAXD), sCnt = new Int32Array(MAXD);
  const sReady = new Uint8Array(MAXD);
  const cTw = new Int32Array(MAXD * 18), cFl = new Int32Array(MAXD * 18), cSl = new Int32Array(MAXD * 18);
  const cCp = new Int32Array(MAXD * 18), cUr = new Int32Array(MAXD * 18), cUb = new Int32Array(MAXD * 18);
  const cMove = new Int8Array(MAXD * 18), cKey = new Int16Array(MAXD * 18), cOrd = new Int8Array(MAXD * 18);
  const path = new Int8Array(MAXD);
  sTw[0] = twistOf(state); sFl[0] = flipOf(state); sSl[0] = sliceOf(state);
  sCp[0] = cornerPermOf(state); sUr[0] = urOf(state); sUb[0] = ubOf(state);
  sLast[0] = 6; sReady[0] = 0;
  if (d1 === 0 && sTw[0] === 0 && sFl[0] === 0 && sSl[0] === 0) {
    phase2CoordsInto(state, path, 0, scratch);
    const a = CS[scratch.cp * 24 + scratch.sp], b = ES[scratch.ep * 24 + scratch.sp];
    leaves.push({ path: [], depth: 0, cp: scratch.cp, ep: scratch.ep, sp: scratch.sp, last: 6, lb: a > b ? a : b, seq: leafSeq++ });
    leavesSeen++;
    processLeaves(true);
    return { moves: best, bestLen, nodes, p2Nodes, p2Attempts, p2Capped, leavesSeen, aborted: false, complete: true };
  }
  let depth = 0;
  while (depth >= 0) {
    if (nodes > nodeCap) { aborted = true; break; }
    if (depth === d1) { depth--; continue; }
    if (!sReady[depth]) {
      const tw = sTw[depth], fl = sFl[depth], sl = sSl[depth], cp = sCp[depth];
      const ur = sUr[depth], ub = sUb[depth], last = sLast[depth];
      const list = (tw === 0 && fl === 0 && sl === 0) ? NEXTNP[last] : NEXT1[last];
      const tw18 = tw * 18, fl18 = fl * 18, sl18 = sl * 18, cp18 = cp * 18, ur18 = ur * 18, ub18 = ub * 18;
      const base = depth * 18;
      const remaining = d1 - depth - 1;
      let cnt = 0;
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        nodes++;
        const ntw = TM[tw18 + m], nfl = FM[fl18 + m], nsl = SM[sl18 + m];
        const hA = TF[ntw * 2048 + nfl]; if (hA > remaining) continue;
        const hB = ST[ntw * 495 + nsl]; if (hB > remaining) continue;
        const hC = SF[nfl * 495 + nsl]; if (hC > remaining) continue;
        const ncp = CM18[cp18 + m], nur = UM[ur18 + m], nub = VM[ub18 + m];
        let h = hA > hB ? (hA > hC ? hA : hC) : (hB > hC ? hB : hC);
        const ej = EJ[nur * 1320 + nub]; if (ej !== 255 && ej > h) h = ej;
        const cd = CD[ncp]; if (cd !== 255 && cd > h) h = cd;
        const f = depth + 1 + h;
        if (f >= bestLen) continue;
        if (depth + 1 === d1) {
          if (ntw === 0 && nfl === 0 && nsl === 0 && !IN2[m]) {
            path[depth] = m;
            phase2CoordsInto(state, path, d1, scratch);
            const a = CS[scratch.cp * 24 + scratch.sp], b = ES[scratch.ep * 24 + scratch.sp];
            const lb = d1 + (a > b ? a : b);
            if (lb < bestLen) {
              const face = (m / 3) | 0;
              const key = ((scratch.cp * 40320 + scratch.ep) * 24 + scratch.sp) * 7 + face;
              if (!seenLeaf.has(key)) {
                seenLeaf.add(key); leavesSeen++;
                leaves.push({ path: Array.from(path.subarray(0, d1)), depth: d1, cp: scratch.cp, ep: scratch.ep, sp: scratch.sp, last: face, lb, seq: leafSeq++ });
              }
            }
          }
          continue;
        }
        const at = base + cnt;
        cTw[at] = ntw; cFl[at] = nfl; cSl[at] = nsl; cCp[at] = ncp; cUr[at] = nur; cUb[at] = nub;
        cMove[at] = m; cKey[at] = f * 32 + h; cOrd[at] = cnt;
        cnt++;
      }
      for (let i = 1; i < cnt; i++) {
        const oi = cOrd[base + i], ki = cKey[base + oi], mi = cMove[base + oi];
        let j = i - 1;
        while (j >= 0) {
          const oj = cOrd[base + j];
          if (cKey[base + oj] < ki || (cKey[base + oj] === ki && cMove[base + oj] < mi)) break;
          cOrd[base + j + 1] = oj; j--;
        }
        cOrd[base + j + 1] = oi;
      }
      sCnt[depth] = cnt; sNext[depth] = 0; sReady[depth] = 1;
      if (processLeaves(false)) return { moves: best, bestLen, nodes, p2Nodes, p2Attempts, p2Capped, leavesSeen, aborted: false, complete: false };
      continue;
    }
    if (sNext[depth] >= sCnt[depth]) { depth--; continue; }
    const ci = depth * 18 + cOrd[depth * 18 + sNext[depth]++];
    path[depth] = cMove[ci];
    depth++;
    sTw[depth] = cTw[ci]; sFl[depth] = cFl[ci]; sSl[depth] = cSl[ci];
    sCp[depth] = cCp[ci]; sUr[depth] = cUr[ci]; sUb[depth] = cUb[ci];
    sLast[depth] = (cMove[ci] / 3) | 0; sReady[depth] = 0;
  }
  processLeaves(true);
  if (!opts.first) {
    cappedLeaves.sort((x, y) => (x.lb - y.lb) || (x.seq - y.seq));
    for (const lf of cappedLeaves) tryLeaf(lf, 300000);
  }
  return { moves: best, bestLen, nodes, p2Nodes, p2Attempts, p2Capped, leavesSeen, aborted, complete: !aborted };
}
// Improvement search over layers minD1..maxD1 sharing one node budget
// (phase-2 nodes draw on the same budget). Only solutions strictly
// shorter than incumbentLen are returned.
export function searchImprove(state, incumbentLen, nodeCap, maxD1, reversed, minD1 = 0) {
  initTables();
  let best = null, bestLen = incumbentLen, spent = 0;
  let p2Nodes = 0, p2Attempts = 0, p2Capped = 0, candCount = 0;
  let aborted = false, complete = true;
  const h10 = h1Of(twistOf(state), flipOf(state), sliceOf(state));
  for (let d1 = Math.max(h10, minD1); d1 <= maxD1; d1++) {
    if (d1 >= bestLen) break;
    if (spent >= nodeCap) { aborted = true; complete = false; break; }
    const r = layerSearch(state, bestLen, nodeCap - spent, d1);
    spent += r.nodes + r.p2Nodes;
    p2Nodes += r.p2Nodes; p2Attempts += r.p2Attempts; p2Capped += r.p2Capped; candCount += r.leavesSeen;
    if (r.moves && r.bestLen < bestLen) { best = r.moves; bestLen = r.bestLen; }
    if (r.aborted) { aborted = true; complete = false; break; }
  }
  const exhausted = complete && minD1 === 0 && maxD1 >= bestLen - 1;
  return { moves: best, nodes: spent, exhausted, candidates: candCount, p2Nodes, p2Attempts, p2Capped, aborted };
}
// First solution of at most maxLen moves (phase 0), or null within the cap.
export function solveCube(state, opts) {
  initTables();
  const maxLen = opts.maxLen ?? 22;
  let cap = opts.nodes ?? Infinity;
  if (isSolved(state)) return { moves: [], nodes: 0 };
  const h10 = h1Of(twistOf(state), flipOf(state), sliceOf(state));
  let spent = 0;
  for (let d1 = h10; d1 <= 12 && d1 <= maxLen; d1++) {
    const r = layerSearch(state, maxLen + 1, cap - spent, d1, { first: true, p2Cap: cap - spent });
    spent += r.nodes + r.p2Nodes;
    if (r.moves) return { moves: r.moves, nodes: spent };
    if (r.aborted || spent >= cap) break;
  }
  return { moves: null, nodes: spent };
}

// ------------------------------------------------------------- orchestration
// Global node cap from the measured-rate formula in the plan:
// cap = floor((27 - tableBuild - 1.0) * rate * 0.92) for the 27 s design
// wall (gate 30 s). The constants below are the measured values for this
// build (see README); the cap is a plain node count, never a clock reading.
export const GLOBAL_CAP = 520000000;
export const STATS = { waves: [] };

export function solveSet(states, onSolution) {
  initTables();
  const n = states.length;
  const incumbents = new Array(n).fill(null);
  const done = new Array(n).fill(false);
  let spent = 0;
  function accept(i, moves) {
    if (!moves) return false;
    if (incumbents[i] && moves.length >= incumbents[i].length) return false;
    if (!isSolved(applyMoves(states[i], moves))) return false;
    incumbents[i] = moves;
    onSolution(i, moves);
    return true;
  }
  // Phase 0: a first solution of at most 22 moves for every cube, written
  // immediately so every instance is answered from here on.
  const p0 = { name: 'phase0', nodes: 0, gains: 0, gainMoves: 0 };
  for (let i = 0; i < n; i++) {
    if (!states[i]) continue;
    if (isSolved(states[i])) { incumbents[i] = []; onSolution(i, []); done[i] = true; continue; }
    const r = solveCube(states[i], { maxLen: 22, nodes: 100000000 });
    p0.nodes += r.nodes; spent += r.nodes;
    if (r.moves) { incumbents[i] = r.moves; onSolution(i, r.moves); }
  }
  STATS.waves.push(p0);
  const longestFirst = () => states.map((_, i) => i)
    .filter(i => states[i] && !done[i] && incumbents[i])
    .sort((a, b) => (incumbents[b].length - incumbents[a].length) || (a - b));
  function runWave(name, view, minD1, maxD1, capPerCube, minLen) {
    const stat = { name, nodes: 0, gains: 0, gainMoves: 0, p2Nodes: 0, p2Attempts: 0, p2Capped: 0 };
    for (const i of longestFirst()) {
      if (spent >= GLOBAL_CAP) break;
      if (incumbents[i].length < minLen) continue;
      const cap = Math.min(capPerCube, GLOBAL_CAP - spent);
      if (cap <= 0) break;
      const before = incumbents[i].length;
      const r = searchImprove(viewState(states[i], view), before, cap, maxD1, false, minD1);
      stat.nodes += r.nodes; spent += r.nodes;
      stat.p2Nodes += r.p2Nodes; stat.p2Attempts += r.p2Attempts; stat.p2Capped += r.p2Capped;
      if (r.moves && accept(i, viewMovesBack(r.moves, view))) { stat.gains++; stat.gainMoves += before - incumbents[i].length; }
      if (r.exhausted && view === 0) done[i] = true;
    }
    STATS.waves.push(stat);
    return stat;
  }
  function runLayer(name, view, d1, capPerCube, minLen) {
    const stat = { name, nodes: 0, gains: 0, gainMoves: 0, p2Nodes: 0, p2Attempts: 0, p2Capped: 0 };
    for (const i of longestFirst()) {
      if (spent >= GLOBAL_CAP) break;
      if (incumbents[i].length < minLen) continue;
      const cap = Math.min(capPerCube, GLOBAL_CAP - spent);
      if (cap <= 0) break;
      const before = incumbents[i].length;
      const r = layerSearch(viewState(states[i], view), before, cap, d1);
      const cost = r.nodes + r.p2Nodes;
      stat.nodes += cost; spent += cost;
      stat.p2Nodes += r.p2Nodes; stat.p2Attempts += r.p2Attempts; stat.p2Capped += r.p2Capped;
      if (r.moves && accept(i, viewMovesBack(r.moves, view))) { stat.gains++; stat.gainMoves += before - incumbents[i].length; }
    }
    STATS.waves.push(stat);
    return stat;
  }
  function runPremove(capPerPremove, waveCap, minLen) {
    const stat = { name: 'premove1', nodes: 0, gains: 0, gainMoves: 0 };
    let waveSpent = 0;
    for (const i of longestFirst()) {
      if (spent >= GLOBAL_CAP || waveSpent >= waveCap) break;
      if (incumbents[i].length < minLen) continue;
      for (let p = 0; p < 18; p++) {
        if (spent >= GLOBAL_CAP || waveSpent >= waveCap) break;
        const cap = Math.min(capPerPremove, GLOBAL_CAP - spent, waveCap - waveSpent);
        if (cap <= 0) break;
        const before = incumbents[i].length;
        const shifted = applyMoves(states[i], [p]);
        const r = searchImprove(shifted, before - 1, cap, 12, false);
        stat.nodes += r.nodes; waveSpent += r.nodes; spent += r.nodes;
        if (r.moves && accept(i, [p].concat(r.moves))) { stat.gains++; stat.gainMoves += before - incumbents[i].length; }
      }
    }
    STATS.waves.push(stat);
    return stat;
  }
  // Wave order follows measured gain per million nodes (see README):
  // complete depth-12 layers on four views first, then deep layers
  // 13..16 per view with per-cube slice caps, longest cubes first, then
  // premoves with leftover budget.
  for (const view of [0, 1, 2, 4]) runWave('d12-view' + view, view, 0, 12, 60000000, 0);
  const SLICE = { 13: 120000000, 14: 120000000, 15: 80000000, 16: 50000000 };
  for (const d1 of [13, 14, 15, 16]) {
    for (const view of [2, 1, 0, 4]) runLayer('d' + d1 + '-view' + view, view, d1, SLICE[d1], 14);
  }
  runPremove(1000000, Math.floor(GLOBAL_CAP * 0.05), 18);
  STATS.spent = spent;
  return incumbents;
}

// ---------------------------------------------------------------- entrypoint
const IDS = ['i001','i002','i003','i004','i005','i006','i007','i008','i009','i010'];
function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const states = [];
  for (const id of IDS) {
    mkdirSync(join(outputDir, id), { recursive: true });
    let state = null;
    try { state = parseCube(readFileSync(join(inputDir, id, 'cube.txt'), 'utf8')); } catch { state = null; }
    states.push(state);
    // Format-valid fallback first: every instance is answered even if the
    // input is unreadable or names no cube.
    writeFileSync(join(outputDir, id, 'solution.txt'), '\n');
  }
  initTables();
  solveSet(states, (i, moves) => {
    const text = moves.map(moveName).join(' ') + '\n';
    if (Buffer.byteLength(text, 'utf8') > 1024) return;
    writeFileSync(join(outputDir, IDS[i], 'solution.txt'), text);
  });
}
const invokedAsMain = process.argv[1] && process.argv[1].endsWith('main.ts');
if (invokedAsMain) main();
