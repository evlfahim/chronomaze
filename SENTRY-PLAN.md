# ChronoMaze

> A seeded browser maze where every completed loop replays your past self as a solid echo — and the real puzzle is deliberately walking the path that makes your own history open the gates you need next time.

Task: ChronoMaze: browser maze where each run leaves an echo of your past self that blocks or holds open tiles on the next loop; better than generic mazes by making your own history the mechanic #game #web _(idea from Jarvis)_

## Why it is better than what exists
- Echo-Maze's ghost is a pure obstacle to dodge; here echoes are load-bearing puzzle pieces that hold pressure plates open, so your past self is both threat and tool
- No level authoring or proof of solvability — ChronoMaze ships a state-space solver that validates every bundled and generated level before it can ship
- Echo-Maze has no loop budget, no gates, no progression; ChronoMaze has a finite loop count, escalating multi-echo plate puzzles, and 12 hand-tuned + 20 validated generated levels
- Non-deterministic feel — ChronoMaze is fully seeded and deterministic, so any run is shareable as a 12-character seed + level id
- Monolithic canvas script with no testable core — ChronoMaze splits pure simulation from rendering so the mechanic is unit-tested and reusable as a plugin
- Trivially triggered mechanics — gates require sustained multi-tick, multi-echo presence, verified by tests across many seeds
- No accessibility — ChronoMaze has a colorblind-safe palette, keyboard-only play, reduced-motion mode, and slow-mo

## Features
- Deterministic seeded maze generation (recursive backtracker + braid pass) with a stable maze hash for regression tests
- Echo recorder: per-tick occupancy and action timeline, compactly serialized so a whole run is a shareable string
- Echo-as-wall rule: past selves are solid, and colliding with one triggers a paradox reset that burns a loop from your budget
- Plate-and-gate coupling: a gate opens only while at least one echo has stood on its plate for K consecutive ticks, so a single brush past a plate never solves anything
- Multi-echo puzzles: later levels require two plates held simultaneously, which is impossible without routing your earlier loops to cooperate
- Anchor echoes: some loops freeze permanently as walls, permanently reshaping the maze you have to thread
- Finite loop budget with per-level par, star rating, and a rewind-one-loop affordance so failures teach rather than punish
- State-space solver (BFS over player position x echo timeline offsets) that proves solvability and reports the minimal loop count
- Level pack: 12 hand-tuned levels plus 20 procedurally generated levels, all machine-validated by `npm run validate:levels`
- Canvas renderer with echo trails, gate/plate states, tick HUD, and a debug overlay showing the solver's proof path
- Shareable runs: seed + level id + echo timeline encoded in the URL, so a solved puzzle can be sent as a link
- Accessibility: colorblind-safe palette, full keyboard control, reduced-motion mode, adjustable playback speed
- Zero runtime dependencies in the core package; the web package is the only thing that touches the DOM
- Plugin surface: a `<chrono-maze>` custom element plus a `ChronoMazeAPI` (createGame, tick, setInput, serialize, onEvent) for embedding in any host

## Stack
TypeScript (strict) on Node 20, npm workspaces monorepo: packages/core (pure simulation, zero DOM imports) and packages/web (Vite + HTML5 canvas UI), Vitest + jsdom for tests, zod for the level schema, no paid services or network calls at runtime

## Becoming a plugin
packages/core never imports DOM, window, or canvas, so it runs unchanged in Node, a worker, or a browser. The web package is a thin adapter that feeds keyboard events into ChronoMazeAPI.setInput and paints the state the core returns. To wrap as a plugin: (1) `import { ChronoMazeAPI } from 'chronomaze/core'`, (2) call `createGame(levelJSON, { seed })` and drive it with your host's tick loop or `requestAnimationFrame`, (3) subscribe to `onEvent('gate'|'paradox'|'solved')` to render your host's own HUD, (4) mount the bundled `<chrono-maze>` custom element if you want the canvas for free. Concrete hosts: a browser-extension content script that overlays a daily ChronoMaze on a new-tab page, an Obsidian/Electron plugin panel, or a `<iframe>`-free embed in any static site by copying the two built bundles.

## Steps
- [x] 1. Scaffold the npm-workspace monorepo with packages/core and packages/web, strict tsconfig, Vitest, ESLint, and a smoke test; verify with `npm test` and `npm run lint` both green.
- [x] 2. Implement the seeded RNG and deterministic maze generator (recursive backtracker plus braid pass) in packages/core/maze.ts with a stable maze hash; verify with a test asserting identical hashes across 100 seeds and different hashes for different seeds.
- [x] 3. Define the zod level schema (grid, walls, plates, gates, anchors, loop budget, par) and a loader that rejects malformed input; verify with tests that accept the bundled sample level and reject five malformed variants.
- [x] 4. Implement the pure echo recorder that captures per-tick occupancy and actions into a compact timeline with serialize/deserialize; verify with a round-trip test over 500 recorded ticks.
- [x] 5. Implement the deterministic simulation core in packages/core/sim.ts: tick(state, input) returning the next state with wall collision and loop-budget accounting; verify with a test asserting byte-identical state hashes across 50 seeds for the same input script.
- [x] 6. Implement the echo-as-wall and paradox rules: replayed echoes become solid tiles and colliding with one resets position and decrements the loop budget; verify with a test that a scripted collision fires exactly one reset and one budget decrement.
- [x] 7. Implement plate-and-gate coupling where a gate opens only while an echo has occupied its plate for K consecutive ticks; verify with a test asserting the gate stays closed after a single-tick brush and opens only past the K-tick threshold.
- [x] 8. Implement anchor echoes that freeze permanently as walls and the multi-plate simultaneous-hold rule; verify with a test across 20 seeds that no single echo can satisfy a two-plate level.
- [x] 9. Export solver from packages/core/src/index.ts (add solveLevel, replaySolution, SolveResult, SolutionLoop, SolveOptions to the barrel export), then verify with `npm run typecheck` passing clean.
- [x] 10. Write packages/core/test/solver.test.ts with two test cases: (1) solve a simple 1-loop puzzle (direct path to goal, no gates) asserting solvable=true and minimalLoops=1, (2) solve a gate-requiring 2-loop puzzle (gate needs plate held by echo from loop 1) asserting solvable=true and minimalLoops=2; verify with `npx vitest run packages/core/test/solver.test.ts` passing.
- [x] 11. Write two more test cases in solver.test.ts: (3) solve a multi-echo 3-loop puzzle requiring two cooperating echoes on plates for an 'all'-mode gate, asserting solvable=true and minimalLoops=3, (4) flag a deliberately unsolvable level (e.g. goal walled off with no possible echo path) asserting solvable=false; verify with `npx vitest run packages/core/test/solver.test.ts` all passing.
- [x] 12. Run full test suite and lint: `npm test` and `npm run lint` both green with all solver tests included; fix any remaining issues until both commands exit 0.
- [x] 13. Author the level pack: 12 hand-tuned levels plus 20 procedurally generated ones, each passed through the solver; verify with `npm run validate:levels` reporting 32/32 solvable and within par.
- [x] 14. Build the canvas renderer in packages/web: grid, player, echo trails, gate and plate states, loop-budget HUD, and a solver-proof debug overlay; verify with a jsdom smoke test asserting draw calls for a fixed state snapshot.
- [x] 15. Wire input and the UI adapter: arrow/WASD movement, rewind-one-loop, restart, level select, and URL-encoded seed sharing; verify with an integration test that keyboard events produce the expected state transitions.
- [x] 16. Add polish and accessibility: colorblind-safe palette, keyboard-only play, reduced-motion mode, adjustable playback speed, and localStorage progress; verify with `npm run check:a11y` passing with zero violations.
- [x] 17. Fix the 200-tick headless test in packages/web/test/api.test.ts: change the cycling input script to one that never reaches the goal (e.g. RIGHT, DOWN, LEFT, UP cycling in a 2×2 area away from the goal), then verify with `npx vitest run packages/web/test/api.test.ts` all 9 tests passing.
- [x] 18. Add a Node-only (no jsdom) integration test file packages/core/test/plugin-headless.test.ts that imports only from packages/core/src/index.ts, creates a game via ChronoMazeAPI or the core sim directly, drives 200 ticks with a deterministic input script, and asserts state hashes are stable and events fire correctly; verify with `npx vitest run packages/core/test/plugin-headless.test.ts` passing.
- [x] 19. Run the full test suite (`npm test`) and lint (`npm run lint`) to confirm the new tests integrate cleanly with no regressions; fix any type errors or lint violations until both commands exit 0.
- [x] 20. Write the README with run instructions, the level JSON format, architecture notes, and a step-by-step plugin wrapping guide for browser-extension, Obsidian, and iframe-free embed hosts; verify with `npm run docs:check` confirming no truncated sections and that every documented command exists.
- [x] 21. Fix validate-levels.ts so that replaySolution uses the correct seed per level (gen-NN uses GENERATED_BASE_SEED + index, hand-N uses PACK_SEED or a dedicated hand-level seed), and ensure createGame receives the same seed so the maze it derives matches the level document the solver proved on; verify with `npm run validate:levels` reporting 32/32 solvable and within par.
- [x] 22. Add a test in seeded.test.ts (or a new integration test) that asserts createGame with a bundled-pack level and the correct seed produces a state whose initial maze hash matches the level document's maze hash, proving the seed-to-maze derivation is consistent between the solver pipeline and the game pipeline; verify with `npx vitest run packages/core/test/seeded.test.ts` all passing.
- [x] 23. Run the full test suite (`npm test`) and lint (`npm run lint`) to confirm no regressions from the validate-levels fix and new consistency test; fix any type errors or lint violations until both commands exit 0.
- [x] 24. Fix serialize/restore to capture the complete state (tick counter, echo timelines and anchor freezes, gate/plate hold counters, loop budget, position) and add a round-trip test asserting byte-identical state hashes before and after restore.
- [x] 25. Write packages/core/test/claims.test.ts with the 'seed changes gameplay' test group: import createGame, stateHash, bundledLevelSeed from core; assert that createGame with two different seeds on a bundled-pack level produces different initial state hashes, and that the same seed always reproduces identical hashes; verify with `npx vitest run packages/core/test/claims.test.ts` passing.
- [x] 26. Add the 'share URL restores identical state' test to claims.test.ts: run a game with a fixed seed+level+input script for N ticks, serialize the state, encode a share URL (seed + level id + timeline), parse it back, restore the state, and assert stateHash matches the original; verify with `npx vitest run packages/core/test/claims.test.ts` all passing.
- [x] 27. Run `npm test` and `npm run lint` to confirm the new claims.test.ts integrates cleanly with no regressions; fix any type errors or lint violations until both commands exit 0.
- [ ] 28. Finish the interrupted probe audit, fix the third reported failure, and add a CI step that runs the probe as an assertion suite so green tests actually cover the advertised behaviors.
