// Nonogram Line-Search Solver — original solver written for the make.fun
// nonogram-solver-01-run-20261202 bounty. Pure Node.js, no dependencies.
//
// Method: exact line solving by dynamic programming (every placement of a
// line's blocks consistent with the known cells is enumerated implicitly;
// cells equal in all of them are forced), iterated to a fixed point over
// all rows and columns; then full probing (each unknown cell is tried both
// ways — a value that contradicts is ruled out, and cells both trials
// agree on are set); then depth-first search branching on the first
// unknown cell of the line with the fewest unknowns. All budgets are
// counted in deterministic work units (nodes, trials, line solves), never
// in wall-clock time, so two runs produce byte-identical output.
//
// Usage: node main.ts  (reads $MAKEFUN_INPUT_DIR, default /input, writes
// $MAKEFUN_OUTPUT_DIR, default /output)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Search budgets, counted in deterministic work units, never wall time.
const NODE_BUDGET_PER_PUZZLE = 1500;
const LINE_SOLVE_BUDGET_TOTAL = 3000000;
const PROBE_TRIAL_BUDGET_PER_PUZZLE = 60000;
const PROBE_MAX_ROUNDS = 8;

let lineSolveCalls = 0;

// ---------------------------------------------------------------- puzzle
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

// ------------------------------------------------------- line DP solver
// Reusable scratch tables, grown as needed (avoids one allocation per
// line solve, which is the hot path).
let preBuf = new Uint8Array(0);
let sufBuf = new Uint8Array(0);
function lineSolve(clue, vals, n) {
  lineSolveCalls++;
  const k = clue.length;
  const W = k + 1;
  const need = (n + 1) * W;
  if (preBuf.length < need) {
    preBuf = new Uint8Array(need * 2);
    sufBuf = new Uint8Array(need * 2);
  }
  const pre = preBuf;
  const suf = sufBuf;
  pre.fill(0, 0, need);
  suf.fill(0, 0, need);
  const at = (a, i, j) => a[i * W + j];

  pre[0] = 1;
  for (let i = 1; i <= n; i++) {
    pre[i * W] = pre[(i - 1) * W] && vals[i - 1] !== 1 ? 1 : 0;
  }
  for (let j = 1; j <= k; j++) {
    const L = clue[j - 1];
    for (let i = 1; i <= n; i++) {
      let ok = 0;
      if (vals[i - 1] !== 1 && at(pre, i - 1, j)) ok = 1;
      if (!ok && i >= L) {
        let fits = 1;
        for (let t = i - L; t < i; t++) {
          if (vals[t] === 0) { fits = 0; break; }
        }
        if (fits && (i - L === 0 || vals[i - L - 1] !== 1) && at(pre, i - L === 0 ? 0 : i - L - 1, j - 1)) ok = 1;
      }
      pre[i * W + j] = ok;
    }
  }
  suf[n * W + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    suf[i * W + k] = suf[(i + 1) * W + k] && vals[i] !== 1 ? 1 : 0;
  }
  for (let j = k - 1; j >= 0; j--) {
    const L = clue[j];
    for (let i = n - 1; i >= 0; i--) {
      let ok = 0;
      if (vals[i] !== 1 && at(suf, i + 1, j)) ok = 1;
      if (!ok && i + L <= n) {
        let fits = 1;
        for (let t = i; t < i + L; t++) {
          if (vals[t] === 0) { fits = 0; break; }
        }
        if (fits && (i + L === n || vals[i + L] !== 1) && at(suf, Math.min(i + L + 1, n), j + 1)) ok = 1;
      }
      suf[i * W + j] = ok;
    }
  }
  if (!at(pre, n, k)) return { ok: false };

  const forced = [];
  for (let p = 0; p < n; p++) {
    if (vals[p] !== -1) continue;
    let canEmpty = false;
    for (let j = 0; j <= k; j++) {
      if (at(pre, p, j) && at(suf, p + 1, j)) { canEmpty = true; break; }
    }
    let canFill = false;
    for (let j = 0; j < k && !canFill; j++) {
      const L = clue[j];
      const sMin = Math.max(0, p - L + 1);
      const sMax = Math.min(p, n - L);
      for (let s = sMin; s <= sMax; s++) {
        let fits = 1;
        for (let t = s; t < s + L; t++) {
          if (vals[t] === 0) { fits = 0; break; }
        }
        if (!fits) continue;
        if (s > 0 && vals[s - 1] === 1) continue;
        if (s + L < n && vals[s + L] === 1) continue;
        if (!at(pre, s === 0 ? 0 : s - 1, j)) continue;
        if (!at(suf, Math.min(s + L + 1, n), j + 1)) continue;
        canFill = true;
        break;
      }
    }
    if (!canEmpty && !canFill) return { ok: false };
    if (canFill && !canEmpty) forced.push([p, 1]);
    else if (canEmpty && !canFill) forced.push([p, 0]);
  }
  return { ok: true, forced };
}

// ---------------------------------------------------------------- solver
class Solver {
  constructor(puzzle) {
    this.W = puzzle.width;
    this.H = puzzle.height;
    this.rows = puzzle.rows;
    this.cols = puzzle.cols;
    this.grid = new Int8Array(this.W * this.H).fill(-1);
    this.unknown = this.W * this.H;
    this.rowUnknown = new Int32Array(this.H).fill(this.W);
    this.colUnknown = new Int32Array(this.W).fill(this.H);
    this.nodes = 0;
    this.trials = 0;
    this.rowVals = new Int8Array(this.W);
    this.colVals = new Int8Array(this.H);
  }

  cell(r, c) { return this.grid[r * this.W + c]; }

  setCell(r, c, v) {
    const i = r * this.W + c;
    if (this.grid[i] !== -1) return false;
    this.grid[i] = v;
    this.unknown--;
    this.rowUnknown[r]--;
    this.colUnknown[c]--;
    return true;
  }

  // Propagate forced cells starting from the queued lines. Queue entries
  // are row indices 0..H-1 and column indices H..H+W-1. Returns false on
  // contradiction.
  propagate(queue) {
    const inQ = new Uint8Array(this.H + this.W);
    for (const q of queue) inQ[q] = 1;
    let head = 0;
    while (head < queue.length) {
      const key = queue[head++];
      inQ[key] = 0;
      const isRow = key < this.H;
      const idx = isRow ? key : key - this.H;
      const n = isRow ? this.W : this.H;
      if ((isRow ? this.rowUnknown[idx] : this.colUnknown[idx]) === 0) continue;
      const vals = isRow ? this.rowVals : this.colVals;
      if (isRow) {
        for (let c = 0; c < this.W; c++) vals[c] = this.grid[idx * this.W + c];
      } else {
        for (let r = 0; r < this.H; r++) vals[r] = this.grid[r * this.W + idx];
      }
      const res = lineSolve(isRow ? this.rows[idx] : this.cols[idx], vals, n);
      if (!res.ok) return false;
      for (const [p, v] of res.forced) {
        const r = isRow ? idx : p;
        const c = isRow ? p : idx;
        if (!this.setCell(r, c, v)) continue;
        const rk = isRow ? this.H + c : r;
        if (!inQ[rk]) { queue.push(rk); inQ[rk] = 1; }
      }
    }
    return true;
  }

  allLinesQueue() {
    const q = [];
    for (let r = 0; r < this.H; r++) q.push(r);
    for (let c = 0; c < this.W; c++) q.push(this.H + c);
    return q;
  }

  snapshot() {
    return {
      grid: this.grid.slice(),
      unknown: this.unknown,
      rowUnknown: this.rowUnknown.slice(),
      colUnknown: this.colUnknown.slice(),
    };
  }
  restore(s) {
    this.grid = s.grid;
    this.unknown = s.unknown;
    this.rowUnknown = s.rowUnknown;
    this.colUnknown = s.colUnknown;
  }

  // Full probing: for every unknown cell, try it filled and empty (each
  // trial propagates from that cell's row and column). A trial that
  // contradicts rules its value out; cells both trials agree on are set.
  // Repeats until a full pass sets nothing. Returns 'solved', 'stuck' or
  // 'contradiction'. Bounded by a deterministic trial budget.
  probe() {
    if (!this.propagate(this.allLinesQueue())) return 'contradiction';
    if (this.unknown === 0) return 'solved';
    for (let round = 0; round < PROBE_MAX_ROUNDS; round++) {
      let moved = false;
      const startUnknown = this.unknown;
      for (let cell = 0; cell < this.grid.length; cell++) {
        if (this.trials >= PROBE_TRIAL_BUDGET_PER_PUZZLE) return this.unknown === 0 ? 'solved' : 'stuck';
        if (this.grid[cell] !== -1) continue;
        const r = (cell / this.W) | 0;
        const c = cell % this.W;
        const grids = [];
        let contra = [false, false];
        let solvedGrid = null;
        for (let vi = 0; vi < 2; vi++) {
          const v = vi === 0 ? 1 : 0;
          this.trials++;
          const snap = this.snapshot();
          this.setCell(r, c, v);
          const ok = this.propagate([r, this.H + c]);
          if (!ok) contra[vi] = true;
          else if (this.unknown === 0) solvedGrid = this.grid.slice();
          else grids.push(this.grid.slice());
          this.restore(snap);
        }
        if (solvedGrid) {
          this.grid = solvedGrid;
          this.unknown = 0;
          return 'solved';
        }
        if (contra[0] && contra[1]) return 'contradiction';
        if (contra[0] || contra[1]) {
          const v = contra[0] ? 0 : 1;
          this.setCell(r, c, v);
          if (!this.propagate([r, this.H + c])) return 'contradiction';
          if (this.unknown === 0) return 'solved';
          moved = true;
          continue;
        }
        // Both trials consistent: set every cell they agree on.
        const [g1, g2] = grids;
        let changed = false;
        for (let i = 0; i < this.grid.length; i++) {
          if (this.grid[i] === -1 && g1[i] !== -1 && g1[i] === g2[i]) {
            this.grid[i] = g1[i];
            this.unknown--;
            this.rowUnknown[(i / this.W) | 0]--;
            this.colUnknown[i % this.W]--;
            changed = true;
          }
        }
        if (changed) {
          if (!this.propagate(this.allLinesQueue())) return 'contradiction';
          if (this.unknown === 0) return 'solved';
          moved = true;
        }
      }
      if (!moved) break;
      // A round that settled almost nothing is not worth repeating.
      if (startUnknown - this.unknown < Math.max(1, startUnknown >> 6)) break;
    }
    return this.unknown === 0 ? 'solved' : 'stuck';
  }

  // The unknown cell to branch on: the first unknown cell of the line
  // (row or column) with the fewest unknown cells.
  branchCell() {
    let best = -1;
    let bestCount = Infinity;
    for (let r = 0; r < this.H; r++) {
      const n = this.rowUnknown[r];
      if (n > 0 && n < bestCount) {
        bestCount = n;
        best = r * this.W + this.grid.subarray(r * this.W, (r + 1) * this.W).indexOf(-1);
      }
    }
    for (let c = 0; c < this.W; c++) {
      const n = this.colUnknown[c];
      if (n > 0 && n < bestCount) {
        bestCount = n;
        for (let r = 0; r < this.H; r++) {
          if (this.grid[r * this.W + c] === -1) { best = r * this.W + c; break; }
        }
      }
    }
    return best;
  }

  search(queue) {
    this.nodes++;
    if (this.nodes > NODE_BUDGET_PER_PUZZLE || lineSolveCalls > LINE_SOLVE_BUDGET_TOTAL) return 'budget';
    if (!this.propagate(queue)) return null;
    if (this.unknown === 0) return 'solved';
    const cell = this.branchCell();
    const r = (cell / this.W) | 0;
    const c = cell % this.W;
    for (const v of [1, 0]) {
      const snap = this.snapshot();
      this.setCell(r, c, v);
      const res = this.search([r, this.H + c]);
      if (res === 'solved' || res === 'budget') return res;
      this.restore(snap);
    }
    return null;
  }

  solve() {
    const pr = this.probe();
    if (pr === 'solved') return true;
    if (pr === 'contradiction') return false;
    return this.search(this.allLinesQueue()) === 'solved';
  }

  render() {
    const out = [];
    for (let r = 0; r < this.H; r++) {
      let line = '';
      for (let c = 0; c < this.W; c++) line += this.cell(r, c) === 1 ? '#' : '.';
      out.push(line);
    }
    return out.join('\n') + '\n';
  }
}

// ------------------------------------------------------------------ main
const ids = readdirSync(INPUT_DIR).sort();
for (const id of ids) {
  const puzzle = parsePuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'));
  const solver = new Solver(puzzle);
  solver.solve();
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), solver.render());
}
