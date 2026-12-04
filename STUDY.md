# STUDY.md — nonogram-solver-01-run-20261202

Blind round: 0 entries, no leaderboard at build time. This file is the
evidence of the study behind the solver in `main.ts`: what the brief and
the kit say, which approaches were considered, why the chosen one won,
and what each approach actually measured on the practice set.

## 1. What the brief + kit say (RULES.txt, competition.yaml, practice set)

- One program answers 10 puzzles in one run, ≤ 60 s wall for the whole
  set, 1 CPU / 512 MB, no network, `node /bot/main.ts` (Node 22).
- Output: `/output/<id>/solution.txt`, one line per row, `#`/` .`, exact
  width per row. A puzzle scores 1000 iff every row and column clue is
  satisfied (any satisfying grid counts, not just the planted one);
  otherwise 0. Final score = 1000 × mean(points) over 10 puzzles
  (max 1,000,000). All 10 must be answered in format (`passed`), and a
  reward needs a score strictly above the house baseline line-guess 1.0.0.
- Sizes per set: 2× 15–25, 2× 20–30, 2× 40–50, 4× 60–70 (a side).
  Practice set: 22×17, 23×20, 30×24, 26×21, 44×43, 49×40, 61×66,
  60×67, 65×69, 65×68.
- Every puzzle is drawn by planting a random grid and deriving its
  clues, and is kept only if line solving alone cannot finish it — so
  search is mandatory. A puzzle may have several solutions.
- Two executions must write byte-identical outputs: **budget the work
  by node/probe counts, never by the wall clock.** The program must not
  read the clock, the environment, or anything outside /input, /output,
  /bot, /tmp as a source of variation.
- Repo ≤ 1 MiB. Named strong public tools (study their approach only,
  do not copy their code): nonosolve (FastNonogramSolver), pbnsolve
  (line solving + probing + backtracking), LalaFrogKK (propagation +
  fully probing + backtracking).
- Puzzle format (`puzzle.txt`): first line `W H`, then H lines of row
  clues, then W lines of column clues; a clue of `0` means an empty
  line. Verified against the kit's practice inputs and its checker
  (clue `0` → `[]`).
- Practice-set facts measured by hand: planted density ≈ 0.51–0.59,
  most blocks are size 1–3, ~6 blocks/row on small puzzles and ~16 on
  the 60–70 ones. That is, the puzzles are near-random grids: line
  solving forces almost nothing on the big ones (after line-only
  propagation, i005 still had 1874/1892 cells unknown, i007 4024/4026,
  i009 4484/4485), while on the small ones it nearly finishes the job
  (i001: 8 unknown, i002: 18, i003: 4, i004: 8).

## 2. Baseline (measured, not assumed)

The house baseline `baselines/line-guess` (line solving + guessing) was
run on the practice set with my own checker (clue-for-clue, same rules
as the kit checker): **2000 points** — it solves i001 and i003 only
(2/10). Anything above 2000 beats it; the target was far above that.

## 3. Candidates considered (and what each measured)

### A. Exact line DP + propagation + DFS on a single cell (chosen core)
Line solving by forward/backward DP over block placements (no placement
enumeration): a cell is forced iff it has the same value in every
placement consistent with the clues and the known cells. Propagation is
incremental (dirty queue: only lines crossed by a changed cell are
re-solved). DFS branches on one cell, taken from the line with the
fewest unknown cells, preferring the cell whose row+column are most
constrained; filled tried first. Work budget = node count.
- Line DP verified against brute-force placement enumeration on 2487
  random lines (sizes 5–19, random clues and known cells): **0 mismatches**
  (this caught a real bug during development: in the suffix DP the first
  remaining block is `clues[k-j]`, not `clues[j-1]`).
- Optimised version (reused flat DP buffers, incremental propagation
  starting from only the branched row/column): 300 nodes on the whole
  practice set in 3.7 s (was 24 s with allocating DP arrays).
- **Result at 300 nodes: 5/10 solved (i001, i002, i003, i004, i006),
  5000 points.** i006 solved in 97 nodes / 0.85 s. At 5000 nodes the
  remaining puzzles still failed (i005 8.9 s, i007 11 s, i008 15.8 s,
  i009 20.4 s, i010 20.3 s) — blind cell branching cannot crack the big
  random puzzles: propagation forces almost nothing, so the search is
  effectively blind guessing and contradictions surface only very deep.

### B. DLX / exact-cover formulation
Model each row placement as a row in an exact-cover matrix and solve
with Algorithm X. Rejected: the number of placements of a 65-cell line
with ~16 blocks is astronomically large (tens of billions), so the
matrix cannot even be built. The DP in (A) is the placement-free way
to get the same information.

### C. SAT-style DPLL with line DP as unit propagation
That is exactly what (A) is (line DP = unit propagation over the
run-length constraints). Considered as a separate framing; no extra
power beyond (A) — the weakness is the branching heuristic, not the
propagation, so it was folded into (A) rather than built separately.

### D. Marginal-guided branching / decimation (belief propagation)
Count placements per line with a float DP (counts ≤ ~1e20 fit in a
double) to get each cell's filled probability, combine row and column
marginals (odds product), branch on the most biased cell with its more
likely value first; also tried pure greedy decimation (assign the most
biased cell, propagate, repeat, no backtracking).
- Greedy decimation: i005 reached 191 assignments before contradiction
  (at a cell with combined p = 0.944 — the marginals are overconfident),
  i007 reached 254 assignments, then contradiction. So the ordering is
  informative but not reliable enough to trust without backtracking.
- Marginal DFS: 100 nodes failed on i005 and i007; 200 nodes failed on
  i008, i009, i010, at ~7–14 ms/node (marginal computation for all lines
  each node). Much slower per node than (A) and no better hit rate.
  Rejected as the main search; the float marginal DP was kept only for
  the fallback guess (fill an unknown cell when its row marginal ≥ 0.5).

### E. Simulated annealing / local search (rows always satisfied)
Start from random valid row placements; cost = sum over columns of the
minimum flips needed to satisfy the column clues (min-flip DP);
moves shift one block by one cell in its row. Rejected: initial cost
440 on i005, only 440 → 400 after 50,000 iterations (8 s), and each
iteration costs two column-DP evaluations. The landscape is too flat
for block-shift moves at this size, and the per-iteration cost is too
high for the 60 s budget. (A faster cost with bigger moves might work,
but it was not competitive with probing in the time available.)

### F. Full probing, iterated (LalaFrog-style) — chosen, as phase B
For every unknown cell, try both values with propagation; if one
contradicts, force the other. Repeat round after round (cells forced
earlier in a round are already in the grid when later cells are
probed, so the cascade compounds).
- Root probing round 1, forced cells: i001 0, i002 1, i003 0, i004 0,
  **i005 60** (0.58 s), i006 1724 (but 25 s — each probe cascades),
  **i007 1** (1.3 s), i008 41 (1.6 s), i009 0 (1.4 s), i010 24 (2.1 s).
- i005, iterated: unknowns 1874 → 1814 → 1732 → 1648 → 1547 → 1410 →
  1072 → 843 → 467 → 305 → 56 → 26, then a short DFS finishes it.
  **Probing + DFS solves i005.**
- i007/i009: probing forces ~0% — abandoned after round 1.
- i008/i010: probing forces ~1% / 0.5% — abandoned after round 1.
- Lesson: probing is the strongest tool on the 40–50 puzzles, useless
  on the 60–70 ones in this set. Hence the adaptive rule in `main.ts`:
  probe only puzzles ≤ 2500 cells, and only continue past round 1 if
  round 1 forced ≥ 1.5% of the unknowns. (i006 never reaches probing:
  plain DFS already solves it in 97 nodes, so its 25 s probing cost is
  never paid.)

## 4. Why the chosen design is the strongest for this brief

- The scoring is all-or-nothing per puzzle (1000 or 0), so the design
  optimises for *solving whole puzzles*, not partial credit: exact
  propagation (A) + probing (F) are the two mechanisms that actually
  force cells on these near-random instances, and DFS finishes the
  small remainders. Stochastic local search (E) and marginal decimation
  (D) both get close but never produce a fully satisfying grid, which
  is worth 0 under this scorer.
- Work is budgeted by counts (DFS nodes, probe calls), never by the
  clock, so the two grader executions are byte-identical (verified:
  two runs over the practice set diffed identical).
- The solver always writes a valid-format grid (marginal best-guess
  fallback), so `passed` is never lost on an unsolved puzzle.
- Time is spent where it pays: plain DFS first (cheap, solves 5/10),
  probing only when round 1 proves it pays (solves the 6th), nothing
  expensive wasted on the 60–70 puzzles where every tested method
  failed.

## 5. Final results on the practice set (main.ts, this repo)

| puzzle | size | result | method |
|---|---|---|---|
| i001 | 22×17 | 1000 | DFS, 2 nodes |
| i002 | 23×20 | 1000 | DFS, 5 nodes |
| i003 | 30×24 | 1000 | DFS, 2 nodes |
| i004 | 26×21 | 1000 | DFS, 3 nodes |
| i005 | 44×43 | 1000 | probing (11 rounds) + DFS, 6 nodes |
| i006 | 49×40 | 1000 | DFS, 97 nodes |
| i007 | 61×66 | 0 | best guess (DFS 400 + probing abandoned) |
| i008 | 60×67 | 0 | best guess |
| i009 | 65×69 | 0 | best guess |
| i010 | 65×68 | 0 | best guess |

- **Solved 6/10 → score 600,000 / 1,000,000** (baseline: 200,000).
- Total wall time ≈ 15 s on this machine (i005 ≈ 8.3 s, the four
  60–70 puzzles ≈ 1.7–2.2 s each, the rest < 1 s each), inside the
  60 s budget with headroom for a slower grader machine.
- Determinism: two runs over the practice set produce byte-identical
  outputs (`diff -r` clean).
- Repo size: well under 1 MiB (main.ts ≈ 17 KB + STUDY.md + README.md
  + LICENSE + .makefun/owner.json).

## 7. Revision r3 (4 Des 2026, builder-only revision of r2)

Goal: lift the entry off #10.059/13.337 (600,000) by cracking the four
60-70 puzzles. Outcome, stated plainly: **no score improvement —
practice stays 600,000 (i001-i006 solved, i007-i010 at 0)**. What r3
does deliver is a faster, sounder engine (full practice run 13.5 s →
7.2 s wall) and two real bugs found and fixed in r2's design (below).
The outputs are byte-identical to r2's (grade-local result_sha256
1b9f0edf…d50, same as r2), so the revision is strictly better-or-equal
on every measured axis, but it does not move the rank.

### 7.1 Study of the live top 10 (4 Des ~11:30 WIB)
- Top 100 entries all score 1,000,000 (10/10 solved); rank 1 is 367
  bytes, rank 2 386 bytes ("opt-Brotli") — tiny compressed solvers.
- All top entries are `source_withheld: true`, so no top repo could be
  cloned or read. Study was therefore by leaderboard data + the brief +
  our own experiments, not by reading winners' code.
- The bar for the prize zone is 1,000,000 + smallest size. 600,000
  cannot reach it; only solving all four 60-70 puzzles would.

### 7.2 Methods measured on the 60-70 puzzles in this revision (all failed)
Planted grids are iid Bernoulli(0.49-0.53) per cell (generator
`subject/generate.mjs`), so there is no structure to exploit beyond the
clues; solutions are numerous but the constraints are weak and
unstructured. Every method below was prototyped and measured on i007
(61x66) before being rejected:
- **WalkSAT / min-conflicts, min-flip line cost** (exact DP cost,
  validated 3000/3000 vs brute force): cost 938 -> 318 in 20,000 flips
  (~98 s). Still decreasing but far too slow (~5 ms/flip) and
  plateauing.
- **Min-conflicts, block-edit line cost** (O(n) per line): 1166 -> 276
  in 100,000 flips (~122 s). Best trajectory of the cell-flip family,
  still plateauing well above 0.
- **Row-placement simulated annealing** (rows always valid, cost =
  column block-edit): 1166 -> 712 in 50,000 iters (~15 s). Steady but
  far too slow to converge.
- **Genetic algorithm** (population 40 row-valid grids, row-wise
  crossover, mutation = re-place 1-2 rows): 1070 -> 744 in 1000
  generations (~13 s). Population converges, progress stalls.
- **Alternating projections** (each column/row replaced by its closest
  valid placement, min-Hamming DP validated 2000/2000): reaches a
  fixed point at 61 bad lines in ~7 ms per sweep and never leaves it,
  even with random kicks / restarts. The row and column constraint sets
  are too far apart for projection to bridge.
- **Fast exact DFS** (O(n*k) line solver + trail backtracking +
  marginal branching, ~2 ms/node): 5000 nodes on i005 leave 1738/1892
  cells unknown; the search descends ~45 levels, contradicts, and
  re-descends — the tree is astronomically large because propagation
  forces almost nothing on these puzzles.
- **Greedy-alignment cost + iterated local search**: fast (0.13
  ms/flip) but the cost landscape is too crude; best 780, stuck.
Scoring is all-or-nothing per puzzle, so a local search that plateaus
above 0 scores 0 — none of these methods is worth shipping for the big
puzzles. They are documented here so the next revision does not retry
them blindly.

### 7.3 Two bugs found and fixed (r2 design flaws)
- **Full lines were never verified.** Propagation skipped any line
  with zero unknown cells, so DFS could assign the last cell of a line
  to a value that violates that line's clues, and nobody noticed. The
  line solver itself verifies fully-known lines correctly (validated
  4000/4000 vs brute force); the skip just never called it. Fix: never
  skip a line in propagation (a full line is only re-solved when it
  just became full, so the cost is negligible).
- **Probing from the post-DFS grid is unsound in practice.** The DFS
  leaves a partial assignment that is locally feasible but globally
  dead (a string of guesses, mostly wrong, not yet contradicted).
  Probing from it forced 1717/1773 cells on i005 and then contradicted
  (r2 probed from the root grid and forced 60). Fix: probing always
  starts from the root-propagated grid, which is what r2's code did
  and what this revision restores.
Both fixes were verified: probing from the root grid forces 60 cells
on i005 round 1 (as r2 measured) and the full run scores 600,000.

### 7.4 What changed in the engine (r3 vs r2)
- Line solver rewritten to O(n*k) with prefix/suffix feasibility
  tables + a difference array over valid block starts (no per-cell
  placement enumeration). Validated 4000/4000 random lines vs brute
  force (0 mismatches).
- Trail-based DFS (no grid copies) with incremental per-line unknown
  counts and marginal-guided branching (most biased cell of the most
  constrained line; more likely value first). A fully assigned grid is
  verified clue-for-clue before acceptance.
- DFS budgets sized by puzzle size: 500 nodes (phase A) for
  <= 2500-cell puzzles, 100 nodes for the 60-70 ones (DFS cannot crack
  them at any affordable budget, so no wall time is wasted there).
- Probing kept with r2's adaptive gate (<= 2500 cells, round 1 must
  force >= 1.5% of unknowns), now correctly rooted at the
  root-propagated grid.
- Result: practice 600,000 in 7.2 s wall (3.4 s CPU) vs r2's 13.5 s;
  two runs byte-identical; grade-local reproduced byte for byte.

## 6. Known limits / what did not work

- The four 60–70 puzzles are unsolved by every method tried here
  (plain DFS to 5000 nodes, marginal DFS to 200 nodes, full probing,
  greedy decimation, simulated annealing). Their lines are long enough
  that a single cell almost never forces anything, and their search
  trees are effectively blind. A solver that cracks them would need a
  fundamentally stronger global method (e.g. row-placement search with
  column-prefix forward checking, or a much faster local search with
  larger moves) — not attempted further, because it risked the 60 s
  budget and the 6 solved puzzles.
- The final scored set is drawn from a different drand round, so its
  puzzles will differ; the adaptive budgets (DFS 400 nodes, probing
  gated by round-1 yield, DFS 3000 after probing) are sized by work,
  not by practice-set luck, and should transfer to any puzzle of the
  same size classes.
