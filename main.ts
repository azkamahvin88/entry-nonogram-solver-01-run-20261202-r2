// Nonogram solver — hand-written in this session for make.fun
// nonogram-solver-01-run-20261202 (revision r3).
//
// Approach (see STUDY.md for the full study, including the methods that
// were measured and rejected on the 60-70 puzzles):
//   1. Exact line solving with a forward/backward DP over block
//      placements, in O(n*k) per line: a cell is forced when it has the
//      same value in every placement consistent with the clues and the
//      cells known so far. Forced cells are found with prefix/suffix
//      feasibility tables plus a difference array over the valid starts
//      of each block (no per-cell placement enumeration). Lines are
//      re-solved only when a crossing line changed (dirty queue).
//   2. Depth-first search with trail-based backtracking (no grid copies)
//      and marginal-guided branching: the branching cell is the most
//      biased unknown cell of the most constrained line, and the more
//      likely value is tried first. A fully assigned grid is verified
//      clue-for-clue before it is accepted.
//   3. Full probing (LalaFrog-style) for the medium puzzles: for every
//      unknown cell, try both values with propagation; if one
//      contradicts, the other is forced. Probing is repeated round after
//      round, but only when the first round proves it pays.
//   4. A best-guess grid from per-line marginals is always written, so
//      every instance is answered in the stated format.
//
// All budgets are counted in work (nodes / probe calls), never in wall
// time, so two executions write identical bytes. No randomness, no clock,
// no environment, no network, no file reads outside /input (or
// MAKEFUN_INPUT_DIR) and no writes outside /output (or
// MAKEFUN_OUTPUT_DIR). Plain JavaScript in a .ts file (Node 22 runs it
// as-is).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- parsing
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [W, H] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (l) => {
    l = l.trim();
    return l === '0' || l === '' ? [] : l.split(/\s+/).map(Number);
  };
  return {
    W,
    H,
    rows: lines.slice(1, 1 + H).map(clue),
    cols: lines.slice(1 + H, 1 + H + W).map(clue),
  };
}

// ------------------------------------------------------- line DP (exact)
// Scratch buffers, reused by every line solve (single-threaded, and
// solveLineInto is never re-entered, so reuse is safe).
const MAXN = 80;
const MAXK = 40;
const STR = MAXK + 1;
const pref = new Uint8Array((MAXN + 1) * STR);
const suff = new Uint8Array((MAXN + 1) * STR);
const noE = new Int32Array(MAXN + 1); // prefix count of known-empty cells
const diff = new Int32Array(MAXN + 1);
const forcedBuf = new Int8Array(MAXN);
const lineBuf = new Int8Array(MAXN);

// line[0..n) holds -1 unknown / 0 empty / 1 filled; clues has k blocks.
// Writes forced cells for unknown positions into forcedBuf (else -1).
// Returns -1 on contradiction, else the number of forced cells.
function solveLineInto(line, n, clues, k) {
  const S = k + 1;
  noE[0] = 0;
  for (let i = 0; i < n; i++) noE[i + 1] = noE[i] + (line[i] === 0 ? 1 : 0);
  // pref[i][j]: the first j blocks can be placed within the first i cells.
  for (let j = 0; j <= k; j++) pref[j] = j === 0 ? 1 : 0;
  for (let i = 1; i <= n; i++) {
    const base = i * S, pb = (i - 1) * S;
    pref[base] = line[i - 1] !== 1 && pref[pb] ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      let ok = 0;
      if (line[i - 1] !== 1 && pref[pb + j]) ok = 1;
      if (!ok) {
        const b = clues[j - 1];
        if (i >= b) {
          const s = i - b;
          if (noE[i] - noE[s] === 0) {
            if (s === 0) { if (pref[j - 1]) ok = 1; }
            else if (line[s - 1] !== 1 && pref[(s - 1) * S + j - 1]) ok = 1;
          }
        }
      }
      pref[base + j] = ok;
    }
  }
  if (!pref[n * S + k]) return -1;
  // suff[i][j]: the last j blocks can be placed in cells i..n-1. The first
  // block remaining is clues[k-j] (blocks are counted from the end here).
  for (let j = 0; j <= k; j++) suff[n * S + j] = j === 0 ? 1 : 0;
  for (let i = n - 1; i >= 0; i--) {
    const base = i * S, nb = (i + 1) * S;
    suff[base] = line[i] !== 1 && suff[nb] ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      let ok = 0;
      if (line[i] !== 1 && suff[nb + j]) ok = 1;
      if (!ok) {
        const b = clues[k - j];
        if (i + b <= n) {
          if (noE[i + b] - noE[i] === 0) {
            if (i + b === n) { if (suff[n * S + j - 1]) ok = 1; }
            else if (line[i + b] !== 1 && suff[(i + b + 1) * S + j - 1]) ok = 1;
          }
        }
      }
      suff[base + j] = ok;
    }
  }
  // canF[i]: cell i is filled in some consistent placement. A block j
  // starting at s covers i when s <= i < s+b; the block is placeable when
  // its cells hold no known-empty, the j blocks before it fit in the cells
  // before s (with cell s-1 empty as separator), and the remaining blocks
  // fit after s+b (with cell s+b empty as separator). A difference array
  // marks every covered cell once per valid (block, start) pair.
  for (let i = 0; i <= n; i++) diff[i] = 0;
  for (let j = 0; j < k; j++) {
    const b = clues[j];
    for (let s = 0; s + b <= n; s++) {
      if (noE[s + b] - noE[s] !== 0) continue;
      const before = s === 0 ? (j === 0 ? 1 : 0)
        : (line[s - 1] !== 1 && pref[(s - 1) * S + j]);
      if (!before) continue;
      const after = s + b === n ? (k - j - 1 === 0 ? 1 : 0)
        : (line[s + b] !== 1 && suff[(s + b + 1) * S + k - j - 1]);
      if (!after) continue;
      diff[s]++; diff[s + b]--;
    }
  }
  let forced = 0, run = 0;
  for (let i = 0; i < n; i++) {
    run += diff[i];
    const canF = run > 0;
    let canE = 0;
    for (let j = 0; j <= k; j++) {
      if (pref[i * S + j] && suff[(i + 1) * S + k - j]) { canE = 1; break; }
    }
    forcedBuf[i] = -1;
    if (line[i] !== -1) {
      if (line[i] === 1 && !canF) return -1;
      if (line[i] === 0 && !canE) return -1;
      continue;
    }
    if (!canE && !canF) return -1;
    if (canF && !canE) { forcedBuf[i] = 1; forced++; }
    else if (canE && !canF) { forcedBuf[i] = 0; forced++; }
  }
  return forced;
}

// ------------------------------------------------------- marginals (float)
// Counting DP: probability that each cell of a line is filled, over all
// placements consistent with the known cells. Counts fit in a double
// (at most ~1e20 placements for a 70-cell line). Used only to choose the
// branching cell and for the fallback guess — never to force a cell.
const fp = new Float64Array((MAXN + 1) * STR);
const fs = new Float64Array((MAXN + 1) * STR);
const marg = new Float64Array(MAXN);
function lineMarginals(line, n, clues, k, out) {
  const S = k + 1;
  for (let j = 0; j <= k; j++) fp[j] = j === 0 ? 1 : 0;
  for (let i = 1; i <= n; i++) {
    const base = i * S, pb = (i - 1) * S;
    fp[base] = line[i - 1] !== 1 ? fp[pb] : 0;
    for (let j = 1; j <= k; j++) {
      let v = 0;
      if (line[i - 1] !== 1) v += fp[pb + j];
      const b = clues[j - 1];
      if (i >= b) {
        const s = i - b;
        if (noE[i] - noE[s] === 0) {
          if (s === 0) v += fp[j - 1];
          else if (line[s - 1] !== 1) v += fp[(s - 1) * S + j - 1];
        }
      }
      fp[base + j] = v;
    }
  }
  // fp[n][k] already counts every placement, including those whose last
  // block ends exactly at n-1.
  const total = fp[n * S + k];
  if (total === 0 || !isFinite(total)) return false;
  for (let j = 0; j <= k; j++) fs[n * S + j] = j === 0 ? 1 : 0;
  for (let i = n - 1; i >= 0; i--) {
    const base = i * S, nb = (i + 1) * S;
    fs[base] = line[i] !== 1 ? fs[nb] : 0;
    for (let j = 1; j <= k; j++) {
      let v = 0;
      if (line[i] !== 1) v += fs[nb + j];
      const b = clues[k - j];
      if (i + b <= n) {
        if (noE[i + b] - noE[i] === 0) {
          if (i + b === n) v += fs[n * S + j - 1];
          else if (line[i + b] !== 1) v += fs[(i + b + 1) * S + j - 1];
        }
      }
      fs[base + j] = v;
    }
  }
  for (let i = 0; i < n; i++) {
    if (line[i] === 1) { out[i] = 1; continue; }
    if (line[i] === 0) { out[i] = 0; continue; }
    let num = 0;
    for (let j = 0; j < k; j++) {
      const b = clues[j];
      for (let s = Math.max(0, i - b + 1); s <= i && s + b <= n; s++) {
        if (noE[s + b] - noE[s] !== 0) continue;
        const before = s === 0 ? fp[j] : (line[s - 1] !== 1 ? fp[(s - 1) * S + j] : 0);
        const after = s + b === n ? fs[n * S + k - j - 1]
          : (line[s + b] !== 1 ? fs[(s + b + 1) * S + k - j - 1] : 0);
        num += before * after;
      }
    }
    out[i] = num / total;
  }
  return true;
}

// ------------------------------------------------------------ solver state
// One solver instance per puzzle. The grid is an Int8Array (-1/0/1).
// Assignments are recorded on a trail so DFS can undo them without
// copying the grid; probing works on scratch copies instead.
function makeSolver(puz) {
  const { W, H, rows, cols } = puz;
  const grid = new Int8Array(W * H).fill(-1);
  const trail = new Int32Array(W * H);
  let trailLen = 0;
  const rowUnk = new Int32Array(H).fill(W);
  const colUnk = new Int32Array(W).fill(H);
  let unk = W * H;
  const rowDirty = new Uint8Array(H);
  const colDirty = new Uint8Array(W);
  const rowQ = [];
  const colQ = [];

  function setCell(cell, v) {
    grid[cell] = v;
    trail[trailLen++] = cell;
    unk--;
    rowUnk[(cell / W) | 0]--;
    colUnk[cell % W]--;
  }
  function undoTo(cp) {
    while (trailLen > cp) {
      const cell = trail[--trailLen];
      grid[cell] = -1;
      unk++;
      rowUnk[(cell / W) | 0]++;
      colUnk[cell % W]++;
    }
  }

  // Propagates forced cells to a fixpoint. Returns false on contradiction.
  // Only lines in the dirty queues are solved; a solved line that forces
  // cells marks the crossing lines dirty.
  function propagate() {
    while (rowQ.length || colQ.length) {
      while (rowQ.length) {
        const y = rowQ.pop(); rowDirty[y] = 0;
        for (let x = 0; x < W; x++) lineBuf[x] = grid[y * W + x];
        const r = solveLineInto(lineBuf, W, rows[y], rows[y].length);
        if (r < 0) return false;
        if (r > 0) {
          for (let x = 0; x < W; x++) {
            if (forcedBuf[x] !== -1 && grid[y * W + x] === -1) {
              setCell(y * W + x, forcedBuf[x]);
              if (!colDirty[x]) { colDirty[x] = 1; colQ.push(x); }
            }
          }
        }
      }
      while (colQ.length) {
        const x = colQ.pop(); colDirty[x] = 0;
        for (let y = 0; y < H; y++) lineBuf[y] = grid[y * W + x];
        const r = solveLineInto(lineBuf, H, cols[x], cols[x].length);
        if (r < 0) return false;
        if (r > 0) {
          for (let y = 0; y < H; y++) {
            if (forcedBuf[y] !== -1 && grid[y * W + x] === -1) {
              setCell(y * W + x, forcedBuf[y]);
              if (!rowDirty[y]) { rowDirty[y] = 1; rowQ.push(y); }
            }
          }
        }
      }
    }
    return true;
  }

  function markAllDirty() {
    for (let y = 0; y < H; y++) if (!rowDirty[y]) { rowDirty[y] = 1; rowQ.push(y); }
    for (let x = 0; x < W; x++) if (!colDirty[x]) { colDirty[x] = 1; colQ.push(x); }
  }

  function verifyGrid() {
    for (let y = 0; y < H; y++) {
      let run = 0, j = 0;
      const cl = rows[y];
      for (let x = 0; x < W; x++) {
        if (grid[y * W + x] === 1) run++;
        else if (run > 0) {
          if (j >= cl.length || run !== cl[j]) return false;
          j++; run = 0;
        }
      }
      if (run > 0) { if (j >= cl.length || run !== cl[j]) return false; j++; }
      if (j !== cl.length) return false;
    }
    for (let x = 0; x < W; x++) {
      let run = 0, j = 0;
      const cl = cols[x];
      for (let y = 0; y < H; y++) {
        if (grid[y * W + x] === 1) run++;
        else if (run > 0) {
          if (j >= cl.length || run !== cl[j]) return false;
          j++; run = 0;
        }
      }
      if (run > 0) { if (j >= cl.length || run !== cl[j]) return false; j++; }
      if (j !== cl.length) return false;
    }
    return true;
  }

  // The branching cell: the most biased unknown cell of the most
  // constrained line (fewest unknowns). Returns {cell, val} or null.
  function chooseBranch() {
    let bestLine = -1, bestUnk = 1e9, isRow = true;
    for (let y = 0; y < H; y++) {
      const u = rowUnk[y];
      if (u > 0 && u < bestUnk) { bestUnk = u; bestLine = y; isRow = true; }
    }
    for (let x = 0; x < W; x++) {
      const u = colUnk[x];
      if (u > 0 && u < bestUnk) { bestUnk = u; bestLine = x; isRow = false; }
    }
    if (bestLine < 0) return null;
    const n = isRow ? W : H;
    const clues = isRow ? rows[bestLine] : cols[bestLine];
    for (let i = 0; i < n; i++) {
      lineBuf[i] = isRow ? grid[bestLine * W + i] : grid[i * W + bestLine];
    }
    if (!lineMarginals(lineBuf, n, clues, clues.length, marg)) {
      for (let i = 0; i < n; i++) {
        if (lineBuf[i] === -1) {
          return { cell: isRow ? bestLine * W + i : i * W + bestLine, val: 1 };
        }
      }
      return null;
    }
    let bestCell = -1, bestBias = -1, bestVal = 1;
    for (let i = 0; i < n; i++) {
      if (lineBuf[i] !== -1) continue;
      const p = marg[i];
      const bias = p >= 0.5 ? p - 0.5 : 0.5 - p;
      if (bias > bestBias) {
        bestBias = bias;
        bestCell = isRow ? bestLine * W + i : i * W + bestLine;
        bestVal = p >= 0.5 ? 1 : 0;
      }
    }
    return { cell: bestCell, val: bestVal };
  }

  // Depth-first search with a node budget (deterministic). Returns true
  // when the grid is solved, false when the budget runs out or the tree
  // is exhausted.
  function dfs(nodeBudget, stats) {
    const stack = [];
    while (true) {
      if (unk === 0) {
        if (verifyGrid()) return true;
        if (!backtrack(stack)) return false;
        if (!propagateAfterBacktrack(stack)) return false;
        continue;
      }
      if (stats.nodes >= nodeBudget) return false;
      stats.nodes++;
      const br = chooseBranch();
      if (!br) return unk === 0 && verifyGrid();
      const cp = trailLen;
      stack.push({ cp, cell: br.cell, val: br.val, triedSecond: false });
      setCell(br.cell, br.val);
      const y = (br.cell / W) | 0, x = br.cell % W;
      if (!rowDirty[y]) { rowDirty[y] = 1; rowQ.push(y); }
      if (!colDirty[x]) { colDirty[x] = 1; colQ.push(x); }
      for (;;) {
        if (propagate()) break;
        if (!backtrack(stack)) return false;
      }
    }
  }

  function backtrack(stack) {
    while (stack.length) {
      const f = stack[stack.length - 1];
      undoTo(f.cp);
      if (!f.triedSecond) {
        f.triedSecond = true;
        setCell(f.cell, 1 - f.val);
        const y = (f.cell / W) | 0, x = f.cell % W;
        if (!rowDirty[y]) { rowDirty[y] = 1; rowQ.push(y); }
        if (!colDirty[x]) { colDirty[x] = 1; colQ.push(x); }
        return true;
      }
      stack.pop();
    }
    return false;
  }

  function propagateAfterBacktrack(stack) {
    for (;;) {
      if (propagate()) return true;
      if (!backtrack(stack)) return false;
    }
  }

  return { grid, W, H, rows, cols, propagate, markAllDirty, verifyGrid, dfs, setCell, undoTo, get unk() { return unk; }, get trailLen() { return trailLen; } };
}

// ------------------------------------------------------- probing (copies)
// One full probing round over a grid copy: for every unknown cell, try
// both values with propagation; if one contradicts, force the other.
// Works on a standalone grid (no trail) so it can run on copies.
// Returns the number of cells forced, or -1 on contradiction.
function probeRound(puz, grid, stats) {
  const { W, H, rows, cols } = puz;
  let forced = 0;
  const g = new Int8Array(W * H);
  for (let cell = 0; cell < W * H; cell++) {
    if (grid[cell] !== -1) continue;
    if (stats.probeCalls >= 40000) return forced;
    const y = (cell / W) | 0, x = cell % W;
    stats.probeCalls++;
    g.set(grid); g[cell] = 1;
    if (!propagateCopy(puz, g, y, x)) { grid[cell] = 0; forced++; continue; }
    stats.probeCalls++;
    g.set(grid); g[cell] = 0;
    if (!propagateCopy(puz, g, y, x)) { grid[cell] = 1; forced++; }
  }
  return forced;
}

// Propagation on a standalone grid copy, starting dirty from one row and
// one column (the probed cell's). No trail: assignments are written
// directly into g. Returns false on contradiction.
function propagateCopy(puz, g, initRow, initCol) {
  const { W, H, rows, cols } = puz;
  const rowDirty = new Uint8Array(H), colDirty = new Uint8Array(W);
  const rowQ = [initRow], colQ = [initCol];
  rowDirty[initRow] = 1; colDirty[initCol] = 1;
  while (rowQ.length || colQ.length) {
    while (rowQ.length) {
      const y = rowQ.pop(); rowDirty[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) { lineBuf[x] = g[y * W + x]; if (lineBuf[x] === -1) unk++; }
      const r = solveLineInto(lineBuf, W, rows[y], rows[y].length);
      if (r < 0) return false;
      if (r > 0) {
        for (let x = 0; x < W; x++) {
          if (forcedBuf[x] !== -1 && g[y * W + x] === -1) {
            g[y * W + x] = forcedBuf[x];
            if (!colDirty[x]) { colDirty[x] = 1; colQ.push(x); }
          }
        }
      }
    }
    while (colQ.length) {
      const x = colQ.pop(); colDirty[x] = 0;
      let unk = 0;
      for (let y = 0; y < H; y++) { lineBuf[y] = g[y * W + x]; if (lineBuf[y] === -1) unk++; }
      const r = solveLineInto(lineBuf, H, cols[x], cols[x].length);
      if (r < 0) return false;
      if (r > 0) {
        for (let y = 0; y < H; y++) {
          if (forcedBuf[y] !== -1 && g[y * W + x] === -1) {
            g[y * W + x] = forcedBuf[y];
            if (!rowDirty[y]) { rowDirty[y] = 1; rowQ.push(y); }
          }
        }
      }
    }
  }
  return true;
}

// ------------------------------------------------- marginals (fallback)
// Best-guess grid from a partially solved state: known cells kept, each
// unknown cell filled when its row marginal is >= 0.5. Always a valid
// format grid, even if it does not satisfy the clues.
function guessGrid(puz, grid) {
  const { W, H, rows } = puz;
  const out = new Int8Array(W * H);
  for (let i = 0; i < W * H; i++) out[i] = grid[i];
  const tmp = new Float64Array(Math.max(W, H));
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) lineBuf[x] = grid[y * W + x];
    if (!lineMarginals(lineBuf, W, rows[y], rows[y].length, tmp)) {
      for (let x = 0; x < W; x++) if (out[y * W + x] === -1) out[y * W + x] = 0;
      continue;
    }
    for (let x = 0; x < W; x++) if (out[y * W + x] === -1) out[y * W + x] = tmp[x] >= 0.5 ? 1 : 0;
  }
  return out;
}

// Full propagation on a standalone grid copy: every line starts dirty.
// Returns false on contradiction.
function propagateFullCopy(puz, g) {
  const { W, H, rows, cols } = puz;
  const rowDirty = new Uint8Array(H), colDirty = new Uint8Array(W);
  const rowQ = [], colQ = [];
  for (let y = 0; y < H; y++) { rowDirty[y] = 1; rowQ.push(y); }
  for (let x = 0; x < W; x++) { colDirty[x] = 1; colQ.push(x); }
  while (rowQ.length || colQ.length) {
    while (rowQ.length) {
      const y = rowQ.pop(); rowDirty[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) { lineBuf[x] = g[y * W + x]; if (lineBuf[x] === -1) unk++; }
      const r = solveLineInto(lineBuf, W, rows[y], rows[y].length);
      if (r < 0) return false;
      if (r > 0) {
        for (let x = 0; x < W; x++) {
          if (forcedBuf[x] !== -1 && g[y * W + x] === -1) {
            g[y * W + x] = forcedBuf[x];
            if (!colDirty[x]) { colDirty[x] = 1; colQ.push(x); }
          }
        }
      }
    }
    while (colQ.length) {
      const x = colQ.pop(); colDirty[x] = 0;
      let unk = 0;
      for (let y = 0; y < H; y++) { lineBuf[y] = g[y * W + x]; if (lineBuf[y] === -1) unk++; }
      const r = solveLineInto(lineBuf, H, cols[x], cols[x].length);
      if (r < 0) return false;
      if (r > 0) {
        for (let y = 0; y < H; y++) {
          if (forcedBuf[y] !== -1 && g[y * W + x] === -1) {
            g[y * W + x] = forcedBuf[y];
            if (!rowDirty[y]) { rowDirty[y] = 1; rowQ.push(y); }
          }
        }
      }
    }
  }
  return true;
}

function countUnknownGrid(g) {
  let n = 0;
  for (let i = 0; i < g.length; i++) if (g[i] === -1) n++;
  return n;
}

// ------------------------------------------------------------ per puzzle
function solveOne(puz) {
  const { W, H } = puz;
  const stats = { nodes: 0, probeCalls: 0 };
  const s = makeSolver(puz);
  s.markAllDirty();
  if (!s.propagate()) return new Int8Array(W * H).fill(0);
  if (s.unk === 0) return s.grid;
  // Keep the root-propagated grid: probing must start from it, NOT from
  // the post-DFS grid. The DFS's partial assignment is a string of guesses
  // (mostly wrong, just not yet contradicted); probing from it forces
  // hundreds of spurious cells and then contradicts. Probing from the
  // root grid is sound and is what cracks the medium puzzles.
  const rootGrid = s.grid.slice();
  const rootUnk = s.unk;

  // Phase A — plain DFS, small work budget. Solves the small puzzles and
  // usually one medium puzzle on its own. The 60-70 puzzles cannot be
  // cracked by DFS at any affordable budget, so they get only a token
  // budget here; the wall time is spent where it pays instead.
  const dfsBudgetA = W * H <= 2500 ? 500 : 100;
  if (s.dfs(dfsBudgetA, stats)) return s.grid;

  // Phase B — full probing, but only for puzzles up to ~2500 cells and
  // only if the first round proves it pays (forces >= 1.5% of unknowns).
  // This is what cracks the remaining medium puzzle; on the 60-70
  // puzzles probing forces ~0% and is abandoned after round 1.
  if (W * H <= 2500) {
    const g = rootGrid.slice();
    const unk0 = rootUnk;
    const forced1 = probeRound(puz, g, stats);
    if (forced1 > 0 && forced1 * 1000 >= unk0 * 15) {
      if (!propagateFullCopy(puz, g)) return guessGrid(puz, rootGrid);
      for (let round = 1; round < 40; round++) {
        if (countUnknownGrid(g) === 0) return g;
        const f = probeRound(puz, g, stats);
        if (f <= 0) break;
        if (!propagateFullCopy(puz, g)) return guessGrid(puz, rootGrid);
      }
      if (countUnknownGrid(g) === 0) return g;
      // Load the probed grid into the trail solver and finish with DFS.
      const s2 = makeSolver(puz);
      for (let i = 0; i < W * H; i++) {
        if (g[i] !== -1) s2.setCell(i, g[i]);
      }
      s2.markAllDirty();
      if (!s2.propagate()) return guessGrid(puz, rootGrid);
      if (s2.unk === 0) return s2.grid;
      if (s2.dfs(20000, stats)) return s2.grid;
      return guessGrid(puz, s2.grid);
    }
  }
  return guessGrid(puz, rootGrid);
}

// ------------------------------------------------------------------- main
const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(IN).sort()) {
  const puz = parsePuzzle(readFileSync(join(IN, id, 'puzzle.txt'), 'utf8'));
  const grid = solveOne(puz);
  const rows = [];
  for (let y = 0; y < puz.H; y++) {
    let s = '';
    for (let x = 0; x < puz.W; x++) s += grid[y * puz.W + x] === 1 ? '#' : '.';
    rows.push(s);
  }
  mkdirSync(join(OUT, id), { recursive: true });
  writeFileSync(join(OUT, id, 'solution.txt'), rows.join('\n') + '\n');
}
