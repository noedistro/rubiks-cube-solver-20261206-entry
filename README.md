# Rubik's Cube Solver — make.fun rubiks-cube-solver-01-run-20261206

A two-phase Kociemba solver written from scratch in a single `main.ts`
(Node 22 erasable syntax, built-in modules only). All move and pruning
tables are generated at runtime; nothing large is committed.

## How it works

- Cubie model derived from 3D geometry; facelet input parsed strictly
  (54 letters, Kociemba U,R,F,D,L,B order).
- Phase 1 coordinates: twist (2187), flip (2048), slice (495), with
  combined pruning tables (slice×twist, slice×flip, twist×flip).
- Phase 2 coordinates: corner permutation (40320), UD edge permutation
  (40320), slice permutation (24), with corner×slice and edge×slice
  pruning tables.
- Search: layered phase-1 enumeration per phase-1 depth across six
  views (direct/inverse × three axis relabels), each phase-1 leaf
  finished by an IDA* phase-2 search with per-attempt caps and a 10×
  retry for the lowest-bound candidates that hit the cap; ordered-DFS
  waves and a premove-1 wave run when budget remains.
- Budget is node-count only (760M nodes, calibrated from measured
  enumeration rate), so both grading executions are byte-identical.
  Every candidate solution is replay-verified before it replaces the
  incumbent; invalid or missing input still yields a format-valid
  output file.

## Measured results (local, kit grade-local --driver process)

- Practice score: 736,744 (answered 10/10, valid, reproduced).
- Practice moves: 19,18,18,19,19,19,19,18,19,16 against pars
  16,14,15,14,16,14,16,15,15,15.
- Wall: 28.9 s and 27.3 s for the two grading executions (limit 60 s);
  table build ≈ 2.6 s; enumeration rate ≈ 31M nodes/s.
- Three self-made test sets (random 16–18 move scrambles, seeds
  20261206 / 11235813 / 99887766): 792,070 / 766,378 / 819,924,
  all solved, each beating the kit house baseline on the same set by
  +203,505 / +208,196 / +230,658.
- Peak memory 164 MB (limit 512 MB). Unit tests 117/117 pass;
  determinism, mounted-output, and corrupt-input checks pass.

## Run

`node main.ts` with `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` set
(defaults `/input`, `/output`); writes `<output>/<id>/solution.txt`
for ids i001..i010.
