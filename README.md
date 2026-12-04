# Nonogram solver — make.fun nonogram-solver-01-run-20261202

Hand-written nonogram solver (Node 22, plain JavaScript in `main.ts`,
no dependencies, no install). One run answers all 10 puzzles of a set.

## Method (r3)

1. **Exact line DP in O(n·k)** — forward/backward DP over block
   placements plus a difference array over valid block starts; a cell
   is forced when it has the same value in every consistent placement.
   Propagation is incremental (dirty queue) and never skips a line, so
   a fully assigned line is always verified against its clues.
2. **DFS with trail-based backtracking** (no grid copies) and
   marginal-guided branching: the most biased unknown cell of the most
   constrained line, more likely value first. A fully assigned grid is
   verified clue-for-clue before acceptance. Budgets are sized by
   puzzle size (500 nodes phase A for ≤ 2500 cells, 100 for the 60–70
   ones — DFS cannot crack those at any affordable budget).
3. **Iterated full probing** (try both values of every unknown cell;
   force the survivor), gated: only for puzzles ≤ 2500 cells, only
   continued past round 1 if round 1 forced ≥ 1.5% of the unknowns,
   and always rooted at the root-propagated grid (probing from the
   post-DFS grid is unsound — see STUDY.md §7.3).
4. **Fallback**: a valid-format best-guess grid from per-line marginals,
   so every instance is always answered.

All budgets are work counts, never wall-clock time, so two runs are
byte-identical. See `STUDY.md` for the full study (candidates tried,
trade-offs, measured results — including six local-search / exact
methods that were measured and rejected on the 60–70 puzzles in r3).

## Practice-set results (r3)

| puzzle | result |
|---|---|
| i001–i006 | solved (1000 each) |
| i007–i010 | 0 (best guess) |

**6/10 solved → 600,000 / 1,000,000** (house baseline line-guess: 200,000).
Same score as r2 — the four 60–70 puzzles resisted every method tried
in this revision (see STUDY.md §7.2) — but the engine is faster and
sounder: total wall time ≈ 7 s locally (limit 60 s; r2 took 13.5 s),
outputs byte-identical to r2's. Two runs byte-identical (grade-local
reproduced byte for byte).

## Run locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Files

- `main.ts` — the solver (only code file)
- `STUDY.md` — study evidence (required reading: candidates, trade-offs, results)
- `LICENSE` — MIT
- `.makefun/owner.json` — claim file (wallet 7dqS1TvuGfbpASwj7L2z7w2fbtE2xK7Buh2VVCQ2ANsY)
