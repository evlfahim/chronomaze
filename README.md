# ChronoMaze

A seeded browser maze where every completed loop replays your past self as a solid echo — and the real puzzle is deliberately walking the path that makes your own history open the gates you need next time.

## Monorepo layout

```
chronomaze/
├── packages/
│   ├── core/   @chronomaze/core — pure, deterministic simulation. Zero DOM imports.
│   └── web/    @chronomaze/web  — canvas renderer + UI adapter (the only DOM-touching package).
├── eslint.config.js   ESLint 9 flat config (typescript-eslint strict)
├── vitest.config.ts   Vitest, aliases workspace packages to source
├── tsconfig.base.json Shared strict TypeScript settings
└── tsconfig.json      Root project for config files
```

## Requirements

- Node 20+ (developed on Node 22)
- npm 10+

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | Install all workspace dependencies |
| `npm test` | Run the full Vitest suite (core + web smoke tests) |
| `npm run lint` | ESLint over the whole repo (strict typescript-eslint) |
| `npm run typecheck` | `tsc -b` project references check, no emit surprises |
| `npm run build` | Build core then web with project references |
| `npm run validate:levels` | Solver-validate all 32 levels (12 hand-tuned + 20 generated) |
| `npm run check:a11y` | Accessibility audit: palettes, keyboard bindings, reduced motion, playback speed, progress persistence (zero violations required) |

## Architecture notes

- **packages/core** never imports `document`, `window`, or canvas APIs, so it runs unchanged in Node, a worker, or a browser. It exposes `CORE_VERSION`, a deterministic `fnv1a` hash, the maze module (`src/maze.ts`): `mulberry32` seeded RNG, `generateMaze(width, height, seed, { braid })` (iterative recursive backtracker + optional braid pass), `mazeHash` (stable 8-char hex), and `serializeMaze`/`deserializeMaze` for compact maze strings. The level module (`src/level.ts`) defines the zod schema for level documents (grid, walls, plates, gates, anchors, loop budget, par) and exports `loadLevel`/`loadLevelFromJSON` which reject malformed input with descriptive errors. The echo module (`src/echo.ts`) provides the pure `EchoRecorder` (per-tick occupancy + action capture with bounds/action validation), `serializeTimeline`/`deserializeTimeline` for a compact lossless string format (`ce1:<w>x<h>:<n>:<payload>`, 5 chars per tick), `timelineHash`, `occupancyGrid`, and `firstOccupancyTick` helpers. The simulation module (`src/sim.ts`) exposes `createGame(level, seed)` and the pure `tick(state, input)` transition (wall collision, closed gates block movement, loop-budget accounting, goal completion records an echo timeline and resets the player), plus `stateHash` — a stable 8-char hex hash over the simulation-relevant state (seed excluded, so identical input scripts hash identically across seeds). Echo-as-wall and paradox rules are implemented: a replayed echo is solid on the exact tick it occupies a cell, and moving into one fires a paradox that resets the player to start, decrements the loop budget, and records an `ACTION_PARADOX` tick; a solved run resumes the next loop on the following tick so the echo history can be walked against, and exhausting the budget fails the run. Plate-and-gate coupling is implemented: a gate is open on a tick only while at least one completed echo has occupied one of its linked plates for `holdTicks` consecutive loop-ticks ending at that tick — the live player's presence never opens a gate, so a single-tick brush of a plate never solves anything; `gateIsOpen`/`isGateOpen` expose the per-tick gate state for the renderer and HUD. Anchor echoes are implemented: level-authored frozen echoes that occupy their cell on every tick of every loop — they act as permanent echo-as-wall obstacles (walking into one fires a paradox) and as permanent plate holders (an anchor on a linked plate holds its gate open forever); `makeAnchorEcho`/`anchorEchoes` build their synthetic timelines. Gates also support a `mode` field: `'any'` (default) opens when one linked plate is held for K ticks, while `'all'` requires every linked plate to be held simultaneously, each by a different echo/anchor — one echo can never satisfy an `'all'` gate, which is what makes multi-echo puzzles possible. Later steps add the solver and the level pack.
- **packages/web** is a thin adapter that re-exports the core and hosts the canvas renderer (`src/renderer.ts`): `renderFrame(ctx, state, options)` is a pure drawing layer that paints a `SimState` (plus an optional solver proof) onto any 2D context — background, floor, goal, plates (held/idle), gates (open/closed), anchor echoes, echo trails, walls, the player, a loop-budget HUD, and a solver-proof debug overlay. It takes a minimal `DrawContext` surface (satisfied by `CanvasRenderingContext2D`), uses a colorblind-safe Okabe–Ito-derived `DEFAULT_PALETTE`, and is fully deterministic: identical states always produce identical draw-call sequences (asserted by the jsdom smoke test in `test/renderer.test.ts` against a recording context stub). The UI adapter (`src/adapter.ts`) wires keyboard input to the core: `UIAdapter` translates arrow/WASD keys into `tick()` calls, `Z` rewinds one loop (drops the newest echo and restores the budget), `R` restarts, `[`/`]` select levels across the 32-level pack (12 hand-tuned + 20 generated), and `share()` writes a URL-encoded run link. It is DOM-agnostic — it takes a `KeySource` and a `UrlTarget` interface, so the whole input pipeline is integration-tested under plain node (`test/adapter.test.ts`). The share module (`src/share.ts`) encodes a run as `?seed=<12-char base36>&level=<level id>` with `encodeSeed`/`decodeSeed`/`buildShareQuery`/`parseShareQuery`/`resolveLevel` helpers. Vitest aliases `@chronomaze/core` to its source so tests never require a prior build.
- **Accessibility (step 16)**: `packages/web/src/a11y.ts` ships three colorblind-safe palette variants (`PALETTES`: default Okabe–Ito dark, high-contrast light, deuteranopia-tuned) — every game element is shape-coded so no information is carried by hue alone. `renderFrame` accepts `reducedMotion`, which skips echo trails entirely so frames never flicker. Playback speed is a 0.25x–4x ladder (`SPEEDS`, `speedToIntervalMs`, `clampSpeed`, `nextSpeed`/`prevSpeed`). `packages/web/src/progress.ts` persists per-level progress (completed, best loops, stars) and preferences (palette, reduced motion, speed) behind a minimal `StorageTarget` interface (localStorage-compatible, with a `MemoryStorage` for tests); all loads are defensive against corrupt data. The `UIAdapter` gained keys `-`/`=` (speed), `M` (reduced motion), `P` (palette cycle), automatic progress recording on solve, and `speed`/`motion`/`palette`/`progress` events. `npm run check:a11y` runs a 40-check audit over all of the above and exits non-zero on any violation.
- TypeScript is strict everywhere, including `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, and `noImplicitOverride`.
- Build output goes to `dist/` (gitignored); tests create no persistent artifacts.

## Roadmap

See `SENTRY-PLAN.md` for the full 15-step build plan (seeded maze generation, echo mechanics, plate/gate puzzles, solver, level pack, renderer, accessibility, plugin surface, docs).