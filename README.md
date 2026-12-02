![Bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)
![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Akd170396/nonogram-solver-01-run-20261202-bot/rank.svg)
![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Akd170396/nonogram-solver-01-run-20261202-bot/reward.svg)

# Nonogram Line-Search Solver

An original nonogram solver for the [make.fun bounty "Build the best nonogram solver"](https://make.fun/bounty/nonogram-solver-01-run-20261202) — one program answers all 10 puzzles of a set in a single run.

## How it works

- **Exact line solving** by dynamic programming: for every row and column, all block placements consistent with the known cells are considered implicitly, and any cell that is the same in every placement is forced. Iterated to a fixed point over all rows and columns.
- **Full probing**: every unknown cell is tried filled and empty; a value that contradicts the clues is ruled out, and cells both trials agree on are set. Repeated until a full pass settles nothing.
- **Depth-first search** branching on the first unknown cell of the line with the fewest unknowns, once probing is stuck.

All budgets are counted in deterministic work units (search nodes, probe trials, line solves) — never in wall-clock time — so two executions produce byte-identical output.

## Running it

```sh
node main.ts
```

It reads puzzles from `$MAKEFUN_INPUT_DIR` (default `/input`, one `puzzle.txt` per instance) and writes `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (default `/output`) — one `#`/`.` grid line per puzzle row.

## Local results (practice set)

- **6 of 10 puzzles solved, score 600,000** (baseline line-guess 1.0.0 scores 200,000 on the same set), in about 9 seconds for the whole set.
- Two independently drawn fresh sets from the kit generator: 6/10 and 5/10, same solver, no tuning to the practice set.
- Two runs on the practice set produce byte-identical output.

## License

MIT — see [LICENSE](LICENSE).

---

Built for the make.fun bounty. My referral link: https://make.fun/r/s3svssng
