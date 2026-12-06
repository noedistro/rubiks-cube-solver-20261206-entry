// Rubik's Cube solver for rubiks-cube-solver-01-run-20261206 (@shifa-aulia).
// Two-phase search after Herbert Kociemba's published algorithm, implemented
// from scratch for this entry: cubie model derived from 3D geometry below,
// coordinates and pruning tables generated at runtime, node-count budgets
// only (no clock, no randomness), every candidate replay-verified before it
// is written. Runs as `node /bot/main.ts` on Node 22; built-in modules only.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7), edges UR UF UL UB DR DF DL
// DB FR FL BL BR (0..11), Kociemba facelet order U R F D L B. A state holds
// cp/co (corner permutation/orientation) and ep/eo (edge ditto). Orientation
// 0 means the cubie's U/D sticker (corners, UD edges) or F/B sticker (slice
// edges) lies on a U/D resp. F/B face.
export const FACES = 'URFDLB';
const CPOS = [[1,1,1],[-1,1,1],[-1,1,-1],[1,1,-1],[1,-1,1],[-1,-1,1],[-1,-1,-1],[1,-1,-1]];
const EPOS = [[1,1,0],[0,1,1],[-1,1,0],[0,1,-1],[1,-1,0],[0,-1,1],[-1,-1,0],[0,-1,-1],[1,0,1],[-1,0,1],[-1,0,-1],[1,0,-1]];
// Facelet slots per cubie position: [faceletIndex, normal] in colour order.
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
  [[fidx('U',6),[0,1,0]],[fidx('R',2),[1,0,0]]], [[fidx('U',8),[0,1,0]],[fidx('F',2),[0,0,1]]],
  [[fidx('U',4),[0,1,0]],[fidx('L',2),[-1,0,0]]], [[fidx('U',2),[0,1,0]],[fidx('B',2),[0,0,-1]]],
  [[fidx('D',6),[0,-1,0]],[fidx('R',8),[1,0,0]]], [[fidx('D',2),[0,-1,0]],[fidx('F',8),[0,0,1]]],
  [[fidx('D',4),[0,-1,0]],[fidx('L',8),[-1,0,0]]], [[fidx('D',8),[0,-1,0]],[fidx('B',8),[0,0,-1]]],
  [[fidx('F',6),[0,0,1]],[fidx('R',4),[1,0,0]]], [[fidx('F',4),[0,0,1]],[fidx('L',6),[-1,0,0]]],
  [[fidx('B',6),[0,0,-1]],[fidx('L',4),[-1,0,0]]], [[fidx('B',4),[0,0,-1]],[fidx('R',6),[1,0,0]]],
];
const CCOL = ['URF','UFL','ULB','UBR','DFR','DLF','DBL','DRB'];
const ECOL = ['UR','UF','UL','UB','DR','DF','DL','DB','FR','FL','BL','BR'];
const FACE_NORMAL = [[0,1,0],[1,0,0],[0,0,1],[0,-1,0],[-1,0,0],[0,0,-1]]; // U R F D L B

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
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CSLOT[i][(n + s.co[i]) % 3][0]] = CCOL[s.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[ESLOT[i][(n + s.eo[i]) % 2][0]] = ECOL[s.ep[i]][n];
  return out.join('');
}
export function parseCube(str) {
  if (typeof str !== 'string') return null;
  const s = str.trim();
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedState();
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CSLOT[i][ori][0]] !== 'U' && s[CSLOT[i][ori][0]] !== 'D') ori++;
    if (ori === 3) return null;
    const j = CCOL.findIndex(cc => cc[0] === s[CSLOT[i][ori][0]] && cc[1] === s[CSLOT[i][(ori + 1) % 3][0]] && cc[2] === s[CSLOT[i][(ori + 2) % 3][0]]);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[ESLOT[i][0][0]], b = s[ESLOT[i][1][0]];
    let j = ECOL.findIndex(ec => ec[0] === a && ec[1] === b), o = 0;
    if (j < 0) { j = ECOL.findIndex(ec => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// Face turns as 3D layer rotations (clockwise seen from outside the face).
// Each cubie in the layer moves to the rotated position; its primary-sticker
// normal rotates with it, which fixes the new orientation value.
const ROTF = [
  (p) => [-p[2], p[1], p[0]],   // U: (x,z) -> (-z,x)
  (p) => [p[0], p[2], -p[1]],   // R: (y,z) -> (z,-y)
  (p) => [p[1], -p[0], p[2]],   // F: (x,y) -> (y,-x)
  (p) => [p[2], p[1], -p[0]],   // D: (x,z) -> (z,-x)
  (p) => [p[0], -p[2], p[1]],   // L: (y,z) -> (-z,y)
  (p) => [-p[1], p[0], p[2]],   // B: (x,y) -> (-y,x)
];
const LAYER = [(p) => p[1] === 1, (p) => p[0] === 1, (p) => p[2] === 1, (p) => p[1] === -1, (p) => p[0] === -1, (p) => p[2] === -1];
const TURN = ROTF.map((rot, f) => (p) => LAYER[f](p) ? rot(p) : p);
function posIndex(list, p) { for (let i = 0; i < list.length; i++) if (list[i][0] === p[0] && list[i][1] === p[1] && list[i][2] === p[2]) return i; return -1; }
function slotOf(slots, normal) { for (let i = 0; i < slots.length; i++) { const n = slots[i][1]; if (n[0] === normal[0] && n[1] === normal[1] && n[2] === normal[2]) return i; } return -1; }
function buildBasic(face) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const moved = LAYER[face](CPOS[i]);
    const to = posIndex(CPOS, moved ? ROTF[face](CPOS[i]) : CPOS[i]);
    cp[to] = i;
    co[to] = slotOf(CSLOT[to], moved ? ROTF[face](CSLOT[i][0][1]) : CSLOT[i][0][1]);
  }
  for (let i = 0; i < 12; i++) {
    const moved = LAYER[face](EPOS[i]);
    const to = posIndex(EPOS, moved ? ROTF[face](EPOS[i]) : EPOS[i]);
    ep[to] = i;
    eo[to] = slotOf(ESLOT[to], moved ? ROTF[face](ESLOT[i][0][1]) : ESLOT[i][0][1]);
  }
  return { cp, co, ep, eo };
}
const BASIC = [0,1,2,3,4,5].map(buildBasic);
// 18 moves as cubie states: move m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
function multiplyInto(s, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = s.cp[from]; co[to] = (s.co[from] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = s.ep[from]; eo[to] = (s.eo[from] + m.eo[to]) % 2; }
  s.cp = cp; s.co = co; s.ep = ep; s.eo = eo;
  return s;
}
const MOVECUBE = [];
for (let f = 0; f < 6; f++) {
  let cur = solvedState();
  for (let p = 0; p < 3; p++) { cur = multiplyInto(cloneState(cur), BASIC[f]); MOVECUBE.push(cloneState(cur)); }
}
export function applyMoves(s, moves) {
  const c = cloneState(s);
  for (const m of moves) multiplyInto(c, MOVECUBE[m]);
  return c;
}
export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
export function parseMoves(text) {
  const out = [];
  for (const tok of String(text).split(/\s+/)) {
    if (tok === '') continue;
    const mm = /^([URFDLB])([2']?)$/.exec(tok);
    if (mm === null) return null;
    out.push(FACES.indexOf(mm[1]) * 3 + (mm[2] === '' ? 0 : mm[2] === '2' ? 1 : 2));
  }
  return out;
}
export function invertMove(m) { const p = m % 3; return m - p + (p === 1 ? 1 : 2 - p); }
export function invertMoves(moves) { return moves.slice().reverse().map(invertMove); }
export function inverseState(s) {
  const inv = solvedState();
  for (let i = 0; i < 8; i++) inv.cp[s.cp[i]] = i;
  for (let to = 0; to < 8; to++) inv.co[to] = (3 - s.co[inv.cp[to]]) % 3;
  for (let i = 0; i < 12; i++) inv.ep[s.ep[i]] = i;
  for (let to = 0; to < 12; to++) inv.eo[to] = s.eo[inv.ep[to]];
  return inv;
}
// Whole-cube rotations for the relabelled views: view 1 turns the U/D axis
// onto F/B (rotate about the R/L axis), view 2 onto R/L (about the F/B axis).
const ROT = [
  (p) => p,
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
  for (let i = 0; i < 6; i++) cells.push({ idx: 9 * i + 4, pos: FACE_NORMAL[i], n: FACE_NORMAL[i] });
  for (let i = 0; i < 8; i++) for (let k = 0; k < 3; k++) cells.push({ idx: CSLOT[i][k][0], pos: CPOS[i], n: CSLOT[i][k][1] });
  for (let i = 0; i < 12; i++) for (let k = 0; k < 2; k++) cells.push({ idx: ESLOT[i][k][0], pos: EPOS[i], n: ESLOT[i][k][1] });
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
// A solution of the rotated cube, mapped back to the original orientation.
export function mapMovesBack(moves, view) {
  if (view === 0) return moves.slice();
  const fm = ROTFACE[view];
  const back = new Array(6);
  for (let f = 0; f < 6; f++) back[fm[f]] = f;
  return moves.map(m => back[(m / 3) | 0] * 3 + (m % 3));
}

// ------------------------------------------------------------- coordinates
// Phase 1: twist (3^7), flip (2^11), slice (C(12,4)=495). Phase 2 (inside
// the subgroup G1): corner permutation (8!), UD-edge permutation (8!),
// slice permutation (4!). All tables are generated here at runtime.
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
  s.eo[11] = (2 - (parity % 2)) % 2;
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
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (perm[j] < perm[i]) smaller++;
    idx += smaller * FACT[n - 1 - i];
  }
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

export const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN2 = new Uint8Array(18);
for (const m of MOVES2) IN2[m] = 1;
// Moves allowed after a move of face `last` (6 = start): never the same face
// twice, and on one axis only in the order U<D, R<L, F<B (same-axis moves
// commute, so every sequence has a canonical reordering no longer than it).
function nextList(phase2Only, reversed) {
  const lists = [];
  for (let last = 0; last < 7; last++) {
    const out = [];
    for (let m = 0; m < 18; m++) {
      if (phase2Only && !IN2[m]) continue;
      const face = (m / 3) | 0;
      if (last !== 6 && (face === last || face === last - 3)) continue;
      out.push(m);
    }
    if (reversed) out.reverse();
    lists.push(Int8Array.from(out));
  }
  return lists;
}
const NEXT1 = nextList(false, false), NEXT1R = nextList(false, true);
const NEXT2 = nextList(true, false), NEXT2R = nextList(true, true);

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
  // Phase-1 move tables.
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
  // Phase-2 move tables (10 moves, index by position in MOVES2).
  T.cornerMove = new Uint16Array(40320 * 10);
  T.edgeMove = new Uint16Array(40320 * 10);
  T.slicePermMove = new Uint8Array(24 * 10);
  for (let i = 0; i < 40320; i++) {
    const c = cubeFromCornerPerm(i);
    for (let k = 0; k < 10; k++) T.cornerMove[i * 10 + k] = cornerPermOf(applyMoves(c, [MOVES2[k]]));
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
  // Pruning tables (exact BFS distances on the projected coordinates).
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
  // Guidance tables for truncated deep search: corner permutation under all
  // 18 moves, slice-edge arrangement (combination x order, 11880 states),
  // and each one's phase-2 distance to solved (ordering keys only; search
  // correctness never depends on them).
  T.cornerMove18 = new Uint16Array(40320 * 18);
  for (let i = 0; i < 40320; i++) {
    const c = cubeFromCornerPerm(i);
    for (let m = 0; m < 18; m++) T.cornerMove18[i * 18 + m] = cornerPermOf(applyMoves(c, [m]));
  }
  T.frtoBRMove = new Uint16Array(11880 * 18);
  for (let i = 0; i < 11880; i++) {
    const c = cubeFromFrtoBR(i);
    for (let m = 0; m < 18; m++) T.frtoBRMove[i * 18 + m] = frtoBROf(applyMoves(c, [m]));
  }
  buildSubTables(T);
  tablesReady = true;
  return T;
}
export function frtoBROf(s) {
  const p = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) p.push(i);
  let comb = 0;
  for (let k = 0; k < 4; k++) comb += CNK[11 - p[3 - k]][k + 1];
  const ord = p.map(x => s.ep[x] - 8);
  return comb * 24 + permIndex(ord, 4);
}
export function cubeFromFrtoBR(idx) {
  const comb = (idx / 24) | 0, rank = idx % 24;
  const s = cubeFromSlice(comb);
  const p = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) p.push(i);
  const ord = permFromIndex(rank, 4, 8);
  for (let k = 0; k < 4; k++) s.ep[p[k]] = ord[k];
  return s;
}
// Subcoordinates: positions+order of a tracked set of edge cubies
// (combinadic x permutation rank), used by the ordered deep search.
export function subCoordOf(ep, edges) {
  const pos = edges.map((e) => ep.indexOf(e));
  const sorted = pos.slice().sort((x, y) => x - y);
  let a = 0;
  for (let i = 0; i < edges.length; i++) a += CNK[sorted[i]][i + 1];
  const byPos = pos.map((p, i) => [p, i]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
  let b = 0;
  for (let i = 0; i < edges.length; i++) { let c = 0; for (let j = i + 1; j < edges.length; j++) if (byPos[j] < byPos[i]) c++; b = b * (edges.length - i) + c; }
  return a * FACT[edges.length] + b;
}
export function cubeFromSubCoord(idx, edges) {
  const s = solvedState();
  const k = edges.length;
  let a = (idx / FACT[k]) | 0; const b = idx % FACT[k];
  const pos = [];
  for (let i = k; i >= 1; i--) { let p = i - 1; while (CNK[p + 1][i] <= a) p++; pos.unshift(p); a -= CNK[p][i]; }
  const avail = [];
  for (let i = 0; i < k; i++) avail.push(i);
  const order = [];
  let bb = b;
  for (let i = 0; i < k; i++) { const f = FACT[k - 1 - i]; const c = (bb / f) | 0; bb %= f; order.push(avail.splice(c, 1)[0]); }
  const ep = new Array(12).fill(-1);
  for (let i = 0; i < k; i++) ep[pos[i]] = edges[order[i]];
  const rest = [];
  for (let e = 0; e < 12; e++) if (!edges.includes(e)) rest.push(e);
  let ri = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = rest[ri++];
  s.ep = ep;
  return s;
}
const UR_EDGES = [0, 1, 2], UB_EDGES = [3, 4, 5], DL_EDGES = [6, 7];
export const urOf = (s) => subCoordOf(s.ep, UR_EDGES);
export const ubOf = (s) => subCoordOf(s.ep, UB_EDGES);
export const dlOf = (s) => subCoordOf(s.ep, DL_EDGES);
function buildSubTables(T) {
  T.urMove = new Uint16Array(1320 * 18);
  T.ubMove = new Uint16Array(1320 * 18);
  for (let i = 0; i < 1320; i++) {
    const c1 = cubeFromSubCoord(i, UR_EDGES), c2 = cubeFromSubCoord(i, UB_EDGES);
    for (let m = 0; m < 18; m++) { T.urMove[i * 18 + m] = urOf(applyMoves(c1, [m])); T.ubMove[i * 18 + m] = ubOf(applyMoves(c2, [m])); }
  }
  T.dlMove = new Uint16Array(132 * 18);
  for (let i = 0; i < 132; i++) {
    const c = cubeFromSubCoord(i, DL_EDGES);
    for (let m = 0; m < 18; m++) T.dlMove[i * 18 + m] = dlOf(applyMoves(c, [m]));
  }
  // Position decoders: packed positions of tracked cubies per subcoord.
  const decode = (size, repOf, edges) => {
    const tab = new Int32Array(size);
    for (let v = 0; v < size; v++) {
      const ep = repOf(v);
      let packed = 0;
      for (let k = edges.length - 1; k >= 0; k--) packed = packed * 16 + ep.indexOf(edges[k]);
      tab[v] = packed;
    }
    return tab;
  };
  T.urDec = decode(1320, (v) => cubeFromSubCoord(v, UR_EDGES).ep, UR_EDGES);
  T.ubDec = decode(1320, (v) => cubeFromSubCoord(v, UB_EDGES).ep, UB_EDGES);
  T.dlDec = decode(132, (v) => cubeFromSubCoord(v, DL_EDGES).ep, DL_EDGES);
  T.frDec = decode(11880, (v) => cubeFromFrtoBR(v).ep, [8, 9, 10, 11]);
  // Joint 18-move distance on (URtoUL, UBtoDF): ordering guidance only.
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
function h2Of(cp, ep, sp) {
  const T = TABLES;
  const a = T.cornerSlice[cp * 24 + sp];
  const b = T.edgeSlice[ep * 24 + sp];
  return a > b ? a : b;
}
// Phase-2 coordinates at a G1 node, recovered by replaying the phase-1 path
// on the permutations only (orientations are zero in G1 by definition).
// Scratch arrays are reused; the result is written into `out` (no allocation
// per G1 node in the hot path).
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
function phase2Coords(state, path, d1) { return phase2CoordsInto(state, path, d1, {}); }

// ------------------------------------------------------------------ search
const MOVE2IDX = new Int8Array(18).fill(-1);
MOVES2.forEach((m, k) => { MOVE2IDX[m] = k; });
// From a G1 node, only non-phase-2 moves can leave G1 (phase-2 moves keep
// the cube inside G1), so deeper phase-1 paths continue with these only.
const NEXTNP = (() => {
  const lists = [];
  for (let last = 0; last < 7; last++) {
    const out = [];
    for (let m = 0; m < 18; m++) {
      if (IN2[m]) continue;
      const face = (m / 3) | 0;
      if (last !== 6 && (face === last || face === last - 3)) continue;
      out.push(m);
    }
    lists.push(Int8Array.from(out));
  }
  return lists;
})();

// Phase 2: IDA* over the 10 subgroup moves. Returns {moves, nodes, capped}
// where capped means the node cap stopped the search (not a proof). Tables
// and per-node index bases are hoisted into locals; h2 is inlined.
function phase2Search(cp0, ep0, sp0, maxDepth, nodeCap, lastFace, reversed) {
  const CM = TABLES.cornerMove, EM = TABLES.edgeMove, SM = TABLES.slicePermMove;
  const CS = TABLES.cornerSlice, ES = TABLES.edgeSlice;
  const NEXT = reversed ? NEXT2R : NEXT2;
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
    const list = NEXT[last];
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

// Enumerate phase-1 paths of exactly d1 moves ending in G1 (iterative DFS,
// one node counted per generated child, drawn on the shared budget
// {cap, spent}). onLeaf(path) may return true to stop early. Returns
// {aborted} where aborted means the budget hit. The current frame (coords,
// index bases, move list) lives in locals; the spent counter is synced to
// the budget only at leaves, where phase-2 work may draw on it too.
function enumPhase1(state, d1, budget, reversed, onLeaf) {
  const TM = TABLES.twistMove, FM = TABLES.flipMove, SM = TABLES.sliceMove;
  const TF = TABLES.twistFlip, ST = TABLES.sliceTwist, SF = TABLES.sliceFlip;
  const NEXT = reversed ? NEXT1R : NEXT1;
  const tw0 = twistOf(state), fl0 = flipOf(state), sl0 = sliceOf(state);
  if (h1Of(tw0, fl0, sl0) > d1) return { aborted: false };
  const stTw = new Int32Array(20), stFl = new Int32Array(20), stSl = new Int32Array(20);
  const stNext = new Int32Array(20), stLast = new Int32Array(20);
  const path = new Int8Array(20);
  let tw = tw0, fl = fl0, sl = sl0, last = 6, nextIdx = 0, depth = 0;
  let tw18 = tw * 18, fl18 = fl * 18, sl18 = sl * 18;
  let list = (tw === 0 && fl === 0 && sl === 0) ? NEXTNP[last] : NEXT[last];
  let listLen = list.length;
  let spent = budget.spent;
  const cap = budget.cap;
  while (depth >= 0) {
    if (depth === d1) {
      if (tw === 0 && fl === 0 && sl === 0 && (d1 === 0 || !IN2[path[d1 - 1]])) {
        budget.spent = spent;
        if (onLeaf(path)) { budget.spent = Math.max(budget.spent, spent); return { aborted: false }; }
        spent = budget.spent;
      }
      depth--;
      if (depth >= 0) {
        tw = stTw[depth]; fl = stFl[depth]; sl = stSl[depth]; last = stLast[depth]; nextIdx = stNext[depth];
        tw18 = tw * 18; fl18 = fl * 18; sl18 = sl * 18;
        list = (tw === 0 && fl === 0 && sl === 0) ? NEXTNP[last] : NEXT[last];
        listLen = list.length;
      }
      continue;
    }
    if (nextIdx >= listLen) {
      depth--;
      if (depth >= 0) {
        tw = stTw[depth]; fl = stFl[depth]; sl = stSl[depth]; last = stLast[depth]; nextIdx = stNext[depth];
        tw18 = tw * 18; fl18 = fl * 18; sl18 = sl * 18;
        list = (tw === 0 && fl === 0 && sl === 0) ? NEXTNP[last] : NEXT[last];
        listLen = list.length;
      }
      continue;
    }
    const m = list[nextIdx++];
    if (++spent > cap) { budget.spent = spent; return { aborted: true }; }
    const ntw = TM[tw18 + m], nfl = FM[fl18 + m], nsl = SM[sl18 + m];
    const remaining = d1 - depth - 1;
    if (TF[ntw * 2048 + nfl] > remaining) continue;
    if (ST[ntw * 495 + nsl] > remaining) continue;
    if (SF[nfl * 495 + nsl] > remaining) continue;
    stTw[depth] = tw; stFl[depth] = fl; stSl[depth] = sl; stLast[depth] = last; stNext[depth] = nextIdx;
    path[depth] = m;
    tw = ntw; fl = nfl; sl = nsl; last = (m / 3) | 0; nextIdx = 0;
    tw18 = tw * 18; fl18 = fl * 18; sl18 = sl * 18;
    list = (tw === 0 && fl === 0 && sl === 0) ? NEXTNP[last] : NEXT[last];
    listLen = list.length;
    depth++;
  }
  budget.spent = spent;
  return { aborted: false };
}

// (Improvement search below drives enumPhase1 layer by layer in
// increasing depth1, so shallow G1 leaves — the ones with the smallest
// lower bounds — are reached and tried before deep subtrees are walked.)

function lexCompare(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

// First solution of at most maxLen moves (phase 0), or null within the cap.
export function solveCube(state, opts) {
  initTables();
  const maxLen = opts.maxLen ?? 22;
  const budget = { cap: opts.nodes ?? Infinity, spent: 0 };
  if (isSolved(state)) return { moves: [], nodes: 0 };
  const h10 = h1Of(twistOf(state), flipOf(state), sliceOf(state));
  const scratch = {};
  for (let d1 = h10; d1 <= 12 && d1 <= maxLen; d1++) {
    let found = null;
    const r = enumPhase1(state, d1, budget, false, (path) => {
      phase2CoordsInto(state, path, d1, scratch);
      const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
      const p2 = phase2Search(scratch.cp, scratch.ep, scratch.sp, maxLen - d1, budget.cap - budget.spent, last, false);
      budget.spent += p2.nodes;
      if (p2.moves) { found = Array.from(path.subarray(0, d1)).concat(p2.moves); return true; }
      return budget.spent > budget.cap;
    });
    if (found) return { moves: found, nodes: budget.spent };
    if (r.aborted) break;
  }
  return { moves: null, nodes: budget.spent };
}

// Improvement search on one view (best-first lower-bound order): phase 1
// is enumerated layer by layer in increasing depth1; within each layer,
// G1 leaves are tried in ascending lower-bound order (depth1 + h2, ties
// by lexicographic path — a total order), in chunks as enumeration
// proceeds so phase-2 work interleaves with the walk. Leaves sharing
// phase-2 coordinates and last face are deduplicated across layers
// (phase 2 depends only on those; earlier layers hold the smaller lower
// bound). Phase 2 runs with a per-attempt cap; cap failures are retried
// once at 10x in lower-bound order. Only solutions strictly shorter than
// incumbentLen are returned.
export function searchImprove(state, incumbentLen, nodeCap, maxD1, reversed, minD1 = 0) {
  initTables();
  let best = null, bestLen = incumbentLen;
  const budget = { cap: nodeCap, spent: 0 };
  const CS = TABLES.cornerSlice, ES = TABLES.edgeSlice;
  const seen = new Set();
  const scratch = {};
  const failedCap = [];
  let pending = [], candCount = 0, unresolved = false, aborted = false;
  let p2Nodes = 0, p2Attempts = 0, p2Capped = 0, lastFlushSpent = 0;
  function processPending() {
    lastFlushSpent = budget.spent;
    if (!pending.length) return;
    pending.sort((x, y) => (x.lb - y.lb) || lexCompare(x.path, y.path));
    const batch = pending;
    pending = [];
    for (const cand of batch) {
      if (cand.lb >= bestLen) continue;
      if (budget.spent >= budget.cap) { unresolved = true; return; }
      const p2 = phase2Search(cand.cp, cand.ep, cand.sp, bestLen - 1 - cand.d1, Math.min(30000, budget.cap - budget.spent), cand.last, reversed);
      budget.spent += p2.nodes; p2Nodes += p2.nodes; p2Attempts++;
      if (p2.moves) { best = cand.path.concat(p2.moves); bestLen = best.length; }
      else if (p2.capped) { failedCap.push(cand); p2Capped++; }
    }
  }
  const h10 = h1Of(twistOf(state), flipOf(state), sliceOf(state));
  for (let d1 = Math.max(h10, minD1); d1 <= maxD1; d1++) {
    if (d1 >= bestLen) break;
    if (budget.spent >= budget.cap) { unresolved = true; break; }
    const r = enumPhase1(state, d1, budget, reversed, (path) => {
      phase2CoordsInto(state, path, d1, scratch);
      const a = CS[scratch.cp * 24 + scratch.sp], b = ES[scratch.ep * 24 + scratch.sp];
      const lb = d1 + (a > b ? a : b);
      if (lb >= bestLen) return false;
      const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
      const key = ((scratch.cp * 40320 + scratch.ep) * 24 + scratch.sp) * 7 + last;
      if (seen.has(key)) return false;
      seen.add(key);
      candCount++;
      pending.push({ path: Array.from(path.subarray(0, d1)), d1, cp: scratch.cp, ep: scratch.ep, sp: scratch.sp, lb, last });
      if (pending.length >= 200 || budget.spent - lastFlushSpent >= 2000000) processPending();
      return budget.spent > budget.cap;
    });
    processPending();
    if (r.aborted) { aborted = true; break; }
  }
  failedCap.sort((x, y) => (x.lb - y.lb) || lexCompare(x.path, y.path));
  for (const cand of failedCap) {
    if (cand.lb >= bestLen) continue;
    if (budget.spent >= budget.cap) { unresolved = true; break; }
    const p2 = phase2Search(cand.cp, cand.ep, cand.sp, bestLen - 1 - cand.d1, Math.min(300000, budget.cap - budget.spent), cand.last, reversed);
    budget.spent += p2.nodes;
    if (p2.moves) { best = cand.path.concat(p2.moves); bestLen = best.length; }
    else if (p2.capped) unresolved = true;
  }
  const exhausted = !aborted && !unresolved && minD1 === 0 && maxD1 >= bestLen - 1;
  return { moves: best, nodes: budget.spent, exhausted, candidates: candCount, p2Nodes, p2Attempts, p2Capped };
}

// Ordered deep search: phase-1 enumeration layer by layer like
// searchImprove, but children are visited in ascending guidance-key order
// (phase-1 bound plus a phase-2 distance estimate from maintained
// permutation coordinates), so a node-capped prefix reaches G1 leaves
// with small phase-2 distance first. One node is counted per descend;
// the caller weights descends against the plain-enumeration budget by
// their measured cost ratio. Ordering never affects completeness of a
// full layer; it only shapes truncated prefixes. Ties break by move
// number, keeping the walk deterministic.
export function orderedImprove(state, incumbentLen, descendCap, maxD1, minD1 = 0) {
  initTables();
  const T = TABLES;
  const TM = T.twistMove, FM = T.flipMove, SM = T.sliceMove, TF = T.twistFlip, ST = T.sliceTwist, SF = T.sliceFlip;
  const CM = T.cornerMove18, BM = T.frtoBRMove, UM = T.urMove, VM = T.ubMove, DM = T.dlMove, CS = T.cornerSlice, ES = T.edgeSlice, EJ = T.edgeJoint;
  let best = null, bestLen = incumbentLen;
  let nodes = 0, p2Nodes = 0, p2Attempts = 0, p2Capped = 0, candCount = 0;
  let aborted = false;
  const seen = new Set();
  const scratch = {};
  const failedCap = [];
  const w0 = new Uint32Array(20 * 18), w1 = new Uint32Array(20 * 18), w2 = new Uint32Array(20 * 18);
  const cM = new Int8Array(20 * 18), cKey = new Int16Array(20 * 18), cOrd = new Int8Array(20 * 18);
  const sW0 = new Uint32Array(20), sW1 = new Uint32Array(20), sW2 = new Uint32Array(20);
  const sNext = new Int32Array(20), sCnt = new Int32Array(20), sLast = new Int32Array(20);
  const path = new Int8Array(20);
  const rootTw = twistOf(state), rootFl = flipOf(state), rootSl = sliceOf(state);
  const rootCp = cornerPermOf(state), rootFr = frtoBROf(state), rootUr = urOf(state), rootUb = ubOf(state), rootDl = dlOf(state);
  const h10 = h1Of(rootTw, rootFl, rootSl);
  for (let d1 = Math.max(h10, minD1); d1 <= maxD1 && !aborted; d1++) {
    if (d1 >= bestLen) break;
    let tw = rootTw, fl = rootFl, sl = rootSl, cp = rootCp, fr = rootFr, ur = rootUr, ub = rootUb, dl = rootDl;
    let last = 6, depth = 0, nextIdx = 0, cnt = 0, ready = false;
    while (depth >= 0) {
      if (depth === d1) {
        if (tw === 0 && fl === 0 && sl === 0 && (d1 === 0 || !IN2[path[d1 - 1]])) {
          phase2CoordsInto(state, path, d1, scratch);
          const a = CS[scratch.cp * 24 + scratch.sp], b = ES[scratch.ep * 24 + scratch.sp];
          const lb = d1 + (a > b ? a : b);
          if (lb < bestLen) {
            const lastF = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
            const key = ((scratch.cp * 40320 + scratch.ep) * 24 + scratch.sp) * 7 + lastF;
            if (!seen.has(key)) {
              seen.add(key);
              candCount++;
              p2Attempts++;
              const p2 = phase2Search(scratch.cp, scratch.ep, scratch.sp, bestLen - 1 - d1, 30000, lastF, false);
              p2Nodes += p2.nodes;
              if (p2.moves) { best = Array.from(path.subarray(0, d1)).concat(p2.moves); bestLen = best.length; }
              else if (p2.capped) { failedCap.push({ path: Array.from(path.subarray(0, d1)), d1, cp: scratch.cp, ep: scratch.ep, sp: scratch.sp, lb, last: lastF }); p2Capped++; }
            }
          }
        }
        depth--;
        if (depth >= 0) {
          const a = sW0[depth], b = sW1[depth], c = sW2[depth];
          tw = a >>> 20; fl = (a >>> 9) & 2047; sl = a & 511; cp = b >>> 14; fr = b & 16383; ur = c >>> 19; ub = (c >>> 8) & 2047; dl = c & 255;
          last = sLast[depth]; nextIdx = sNext[depth]; cnt = sCnt[depth]; ready = true;
        }
        continue;
      }
      if (!ready) {
        const list = (tw === 0 && fl === 0 && sl === 0) ? NEXTNP[last] : NEXT1[last];
        const remaining = d1 - depth - 1;
        const base = depth * 18;
        const tw18 = tw * 18, fl18 = fl * 18, sl18 = sl * 18, cp18 = cp * 18, fr18 = fr * 18, ur18 = ur * 18, ub18 = ub * 18, dl18 = dl * 18;
        cnt = 0;
        for (let i = 0; i < list.length; i++) {
          const m = list[i];
          const ntw = TM[tw18 + m], nfl = FM[fl18 + m], nsl = SM[sl18 + m];
          const hA = TF[ntw * 2048 + nfl];
          if (hA > remaining) continue;
          const hB = ST[ntw * 495 + nsl];
          if (hB > remaining) continue;
          const hC = SF[nfl * 495 + nsl];
          if (hC > remaining) continue;
          const h1 = hA > hB ? (hA > hC ? hA : hC) : (hB > hC ? hB : hC);
          if (depth + 1 + h1 >= bestLen) continue;
          const ncp = CM[cp18 + m], nfr = BM[fr18 + m], nur = UM[ur18 + m], nub = VM[ub18 + m], ndl = DM[dl18 + m];
          let key = h1 * 16;
          if (depth >= 6) {
            const est = Math.max(CS[ncp * 24 + (nfr % 24)], EJ[nur * 1320 + nub]);
            key += est;
          }
          const at = base + cnt;
          w0[at] = (ntw << 20) | (nfl << 9) | nsl;
          w1[at] = (ncp << 14) | nfr;
          w2[at] = (nur << 19) | (nub << 8) | ndl;
          cM[at] = m; cKey[at] = key; cOrd[at] = cnt;
          cnt++;
        }
        for (let i = 1; i < cnt; i++) {
          const oi = cOrd[base + i], ki = cKey[base + oi], mi = cM[base + oi];
          let j = i - 1;
          while (j >= 0) {
            const oj = cOrd[base + j];
            if (cKey[base + oj] < ki || (cKey[base + oj] === ki && cM[base + oj] < mi)) break;
            cOrd[base + j + 1] = oj;
            j--;
          }
          cOrd[base + j + 1] = oi;
        }
        sCnt[depth] = cnt;
        ready = true;
      }
      if (nextIdx >= cnt) {
        depth--;
        if (depth >= 0) {
          const a = sW0[depth], b = sW1[depth], c = sW2[depth];
          tw = a >>> 20; fl = (a >>> 9) & 2047; sl = a & 511; cp = b >>> 14; fr = b & 16383; ur = c >>> 19; ub = (c >>> 8) & 2047; dl = c & 255;
          last = sLast[depth]; nextIdx = sNext[depth]; cnt = sCnt[depth]; ready = true;
        }
        continue;
      }
      if (++nodes > descendCap) { aborted = true; break; }
      const ci = depth * 18 + cOrd[depth * 18 + nextIdx++];
      sW0[depth] = (tw << 20) | (fl << 9) | sl;
      sW1[depth] = (cp << 14) | fr;
      sW2[depth] = (ur << 19) | (ub << 8) | dl;
      sLast[depth] = last; sNext[depth] = nextIdx;
      path[depth] = cM[ci];
      const a = w0[ci], b = w1[ci], c = w2[ci];
      tw = a >>> 20; fl = (a >>> 9) & 2047; sl = a & 511; cp = b >>> 14; fr = b & 16383; ur = c >>> 19; ub = (c >>> 8) & 2047; dl = c & 255;
      last = (cM[ci] / 3) | 0;
      depth++; nextIdx = 0; ready = false;
    }
  }
  failedCap.sort((x, y) => (x.lb - y.lb) || lexCompare(x.path, y.path));
  for (const cand of failedCap) {
    if (cand.lb >= bestLen) continue;
    const p2 = phase2Search(cand.cp, cand.ep, cand.sp, bestLen - 1 - cand.d1, 300000, cand.last, false);
    p2Nodes += p2.nodes;
    if (p2.moves) { best = cand.path.concat(p2.moves); bestLen = best.length; }
  }
  return { moves: best, nodes, aborted, candidates: candCount, p2Nodes, p2Attempts, p2Capped };
}

// ------------------------------------------------------------------- views
function viewState(state, view) {
  if (view === 0) return state;
  if (view === 1) return inverseState(state);
  if (view === 2) return rotateState(state, 1);
  if (view === 3) return rotateState(state, 2);
  if (view === 4) return inverseState(rotateState(state, 1));
  return inverseState(rotateState(state, 2));
}
function viewMovesBack(moves, view) {
  if (view === 0) return moves.slice();
  if (view === 1) return invertMoves(moves);
  if (view === 2) return mapMovesBack(moves, 1);
  if (view === 3) return mapMovesBack(moves, 2);
  if (view === 4) return mapMovesBack(invertMoves(moves), 1);
  return mapMovesBack(invertMoves(moves), 2);
}

// ------------------------------------------------------------- orchestration
// Global node cap from the measured-rate formula in the plan:
// cap = floor((25 - tableBuild - 1.0) * rate * 0.92). The constants below
// are the measured values for this build (see README); the cap is a plain
// node count, never a clock reading.
export const GLOBAL_CAP = 760000000;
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
  const p0 = { name: 'phase0', nodes: 0, gains: 0 };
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
  function runWave(name, view, minD1, maxD1, reversed, capPerCube, waveCap, minLen) {
    const stat = { name, nodes: 0, gains: 0, gainMoves: 0, p2Nodes: 0, p2Attempts: 0, p2Capped: 0 };
    let waveSpent = 0;
    for (const i of longestFirst()) {
      if (spent >= GLOBAL_CAP || spent >= waveCap) break;
      if (incumbents[i].length < minLen) continue;
      const cap = Math.min(capPerCube, GLOBAL_CAP - spent, waveCap - spent);
      if (cap <= 0) break;
      const before = incumbents[i].length;
      const r = searchImprove(viewState(states[i], view), before, cap, maxD1, reversed, minD1);
      stat.nodes += r.nodes; waveSpent += r.nodes; spent += r.nodes;
      stat.p2Nodes += r.p2Nodes; stat.p2Attempts += r.p2Attempts; stat.p2Capped += r.p2Capped;
      if (r.moves && accept(i, viewMovesBack(r.moves, view))) { stat.gains++; stat.gainMoves += before - incumbents[i].length; }
      if (r.exhausted && view === 0) done[i] = true;
    }
    STATS.waves.push(stat);
    return stat;
  }
  // Ordered deep waves: descends are weighted by their measured cost
  // ratio against plain-enumeration nodes (ORD_COST plain nodes each).
  const ORD_COST = 17;
  function runOrdered(name, view, minD1, maxD1, capPerCube, waveCap, minLen) {
    const stat = { name, nodes: 0, gains: 0, gainMoves: 0, p2Nodes: 0, p2Attempts: 0, p2Capped: 0 };
    let waveSpent = 0;
    for (const i of longestFirst()) {
      if (spent >= GLOBAL_CAP || spent >= waveCap) break;
      if (incumbents[i].length < minLen) continue;
      const cap = Math.min(capPerCube, Math.floor((GLOBAL_CAP - spent) / ORD_COST), Math.floor((waveCap - spent) / ORD_COST));
      if (cap <= 0) break;
      const before = incumbents[i].length;
      const r = orderedImprove(viewState(states[i], view), before, cap, maxD1, minD1);
      const cost = r.nodes * ORD_COST + r.p2Nodes;
      stat.nodes += cost; waveSpent += cost; spent += cost;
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
  // complete depth-12 layers on all six views first (cheap, most of the
  // gain), then complete depth-13 layers on the two strongest views for
  // the longest cubes, then ordered depth-14..16 prefixes (truncated
  // plain prefixes miss the rare low-bound leaves; ordering reaches
  // them first), then remaining depth-13 views with leftover budget.
  for (const view of [0, 1, 2, 4]) {
    runWave('d12-view' + view, view, 0, 12, false, 80000000, GLOBAL_CAP, 0);
  }
  runWave('d13-rotFB', 2, 13, 13, false, 150000000, GLOBAL_CAP, 18);
  runOrdered('ord-rotFB', 2, 14, 16, 5000000, GLOBAL_CAP, 17);
  runOrdered('ord-inverse', 1, 14, 16, 5000000, GLOBAL_CAP, 17);
  runWave('d13-invrotFB', 4, 13, 13, false, 150000000, GLOBAL_CAP, 18);
  runWave('d13-inverse', 1, 13, 13, false, 150000000, GLOBAL_CAP, 18);
  runOrdered('ord-direct', 0, 14, 16, 5000000, GLOBAL_CAP, 17);
  runWave('d13-direct', 0, 13, 13, false, 150000000, GLOBAL_CAP, 18);
  runOrdered('ord-invrotFB', 4, 15, 16, 4000000, GLOBAL_CAP, 17);
  runOrdered('ord-rotRL', 3, 15, 16, 4000000, GLOBAL_CAP, 17);
  runPremove(500000, Math.floor(GLOBAL_CAP * 0.04), 18);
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
