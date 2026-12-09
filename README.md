# ChronoMaze

A seeded browser maze where every completed loop replays your past self as a solid echo — and the real puzzle is deliberately walking the path that makes your own history open the gates you need next time.

- **Deterministic**: fully seeded; any run is shareable as a 12-character seed + level id.
- **Echo-as-wall**: past selves are solid tiles; colliding with one fires a paradox that burns a loop from your budget.
- **Plate-and-gate puzzles**: a gate opens only while an echo has stood on its plate for K consecutive ticks — your own history is the tool.
- **Machine-validated levels**: a state-space solver proves every bundled and generated level solvable before it ships.
- **Zero runtime dependencies in the core**; the web package is the only thing that touches the DOM.
- **Plugin surface**: a `<chrono-maze>` custom element plus a `ChronoMazeAPI` for embedding in any host.

## Monorepo layout

```
chronomaze/
├── packages/
│   ├── core/   @chronomaze/core — pure, deterministic simulation. Zero DOM imports.
│   └── web/    @chronomaze/web  — canvas renderer + UI adapter + plugin API (the only DOM-touching package).
├── scripts/
│   └── docs-check.mjs   README documentation checker (npm run docs:check)
├── eslint.config.js     ESLint 9 flat config (typescript-eslint strict)
├── vitest.config.ts     Vitest, aliases workspace packages to source
├── tsconfig.base.json   Shared strict TypeScript settings
└── tsconfig.json        Root project for config files
```

## Requirements

- Node 20+ (developed on Node 22)
- npm 10+

## Run instructions

```bash
npm install          # install all workspace dependencies
npm test             # run the full Vitest suite (core + web)
npm run lint         # ESLint over the whole repo
npm run typecheck    # strict tsc project-references check
npm run build        # build core then web
npm run validate:levels   # solver-validate all 32 levels (12 hand-tuned + 20 generated)
npm run check:a11y   # accessibility audit (zero violations required)
npm run docs:check   # verify this README: no truncated sections, all commands exist
npx vitest run packages/core/test/probe.test.ts   # probe audit: advertised behaviors as assertions
```

Tests create no persistent artifacts; build output goes to `dist/` (gitignored).

### CI

`.github/workflows/ci.yml` runs the full verification pipeline on every push
and pull request: typecheck, lint, the full test suite, the probe audit suite
(`packages/core/test/probe.test.ts` — the advertised behaviors asserted as
executable checks: seed changes gameplay, serialize/restore round-trip
fidelity, hand-tuned pack integrity, paradox/budget mechanics, share-URL
fidelity), level-pack validation (32/32 solvable and within par), the
accessibility audit, and the docs check.

### Controls

| Key | Action |
| --- | --- |
| Arrow keys / WASD | Move |
| `Z` | Rewind one loop (drop the newest echo, restore its budget) |
| `R` | Restart the run |
| `[` / `]` | Previous / next level |
| `-` / `=` | Slower / faster playback speed (0.25x–4x) |
| `M` | Toggle reduced motion (skips echo trails) |
| `P` | Cycle colorblind-safe palettes |

## Level JSON format

A level is a single JSON document validated by the zod schema in
`packages/core/src/level.ts` (`loadLevel` / `loadLevelFromJSON` reject malformed
input with descriptive errors). Example — `packages/core/sample-level.json`:

```json
{
  "id": "sample-01",
  "name": "Sample Level",
  "width": 5,
  "height": 4,
  "walls": [9, 3, 13, 5, 3, 10, 12, 5, 7, 10, 10, 9, 3, 9, 2, 12, 6, 12, 6, 14],
  "start": { "x": 0, "y": 0 },
  "goal": { "x": 4, "y": 3 },
  "plates": [{ "id": "p1", "at": { "x": 2, "y": 1 } }],
  "gates": [{ "id": "g1", "at": { "x": 3, "y": 2 }, "plates": ["p1"], "holdTicks": 3 }],
  "anchors": [],
  "loopBudget": 5,
  "par": 3
}
```

### Field reference

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | Unique level id (bundled pack uses `hand-01`..`hand-12`, `gen-01`..`gen-20`) |
| `name` | string | Display name |
| `width`, `height` | int 1–64 | Grid dimensions |
| `walls` | int[] | Row-major per-cell wall bitmask, exactly `width*height` entries. Bits: `WALL_N=1`, `WALL_E=2`, `WALL_S=4`, `WALL_W=8` |
| `start`, `goal` | `{x, y}` | Player start and goal cell (in bounds) |
| `plates` | `{id, at}[]` | Tiles an echo must stand on to hold a gate open |
| `gates` | `{id, at, plates, holdTicks, mode?}[]` | Passable only while linked plate(s) are held. `holdTicks` = consecutive ticks required; `mode` is `'any'` (default: one plate suffices) or `'all'` (every linked plate held simultaneously, each by a different echo/anchor) |
| `anchors` | `{at}[]` | Frozen echoes: occupy their cell on every tick of every loop — permanent walls and permanent plate holders |
| `loopBudget` | int ≥ 1 | Loops available before the run fails |
| `par` | int ≥ 1 | Target loop count for a 3-star rating |

Every bundled level is solver-validated: `npm run validate:levels` runs the
state-space solver (`solveLevel` in `packages/core/src/solver.ts`) over all 32
levels and reports solvability and minimal loop count against par. Each level
is solved and replayed on its canonical seed (`bundledLevelSeed` in
`packages/core/src/hand-tuned.ts`: `gen-NN` → `GENERATED_BASE_SEED + (NN - 1)`,
`hand-NN` → `PACK_SEED`), the same seed `createGame` uses to derive the maze,
so the solver's proof and the game's level document always agree.

## Architecture notes

- **packages/core** never imports `document`, `window`, or canvas APIs, so it
  runs unchanged in Node, a worker, or a browser. Modules:
  - `src/maze.ts` — `mulberry32` seeded RNG, `generateMaze(width, height, seed, { braid })`
    (iterative recursive backtracker + optional braid pass), stable `mazeHash`,
    and compact `serializeMaze`/`deserializeMaze`.
  - `src/level.ts` — zod level schema and `loadLevel`/`loadLevelFromJSON`.
  - `src/echo.ts` — pure `EchoRecorder` (per-tick occupancy + actions), compact
    lossless timeline format (`ce1:<w>x<h>:<n>:<payload>`, 5 chars per tick),
    `serializeTimeline`/`deserializeTimeline`, `timelineHash`, `occupancyGrid`.
  - `src/sim.ts` — `createGame(level, seed)` and the pure `tick(state, input)`
    transition: wall collision, closed gates block movement, loop-budget
    accounting, goal completion records an echo timeline and resets the player.
    Echo-as-wall + paradox rules: a replayed echo is solid on the exact tick it
    occupied a cell; walking into one resets the player, decrements the budget,
    and records an `ACTION_PARADOX` tick. Plate-and-gate coupling: a gate is
    open only while a completed echo has held a linked plate for `holdTicks`
    consecutive loop-ticks — the live player never opens a gate. Anchor echoes
    (`makeAnchorEcho`/`anchorEchoes`) are synthetic frozen timelines.
    `stateHash` is a stable 8-char hex hash over simulation-relevant state.
  - `src/solver.ts` — `solveLevel` (BFS over player position × echo timeline
    offsets), `replaySolution`, `SolveResult`/`SolutionLoop`/`SolveOptions`.
  - `src/generated.ts` / `src/hand-tuned.ts` / `src/levels.ts` — the 32-level
    pack (12 hand-tuned + 20 procedurally generated), all solver-validated.
- **packages/web** is the only DOM-touching package:
  - `src/renderer.ts` — `renderFrame(ctx, state, options)` pure drawing layer
    (grid, player, echo trails, plates, gates, anchors, HUD, solver-proof
    overlay) onto any 2D context; deterministic draw-call sequences;
    colorblind-safe Okabe–Ito-derived `DEFAULT_PALETTE`; `reducedMotion` skips
    echo trails.
  - `src/adapter.ts` — `UIAdapter` wires keyboard input to the core through a
    `KeySource`/`UrlTarget` interface (integration-tested under plain node).
  - `src/share.ts` — `?seed=<12-char base36>&level=<id>` run links.
  - `src/a11y.ts` — palettes, reduced motion, 0.25x–4x playback speed ladder.
  - `src/progress.ts` — localStorage progress + preferences behind a minimal
    `StorageTarget` interface.
  - `src/api.ts` — `ChronoMazeAPI`, the DOM-free plugin facade with a typed
    event bus (see below).
  - `src/element.ts` — the `<chrono-maze>` custom element, loaded lazily so
    Node hosts never import DOM code.
- TypeScript is strict everywhere, including `noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes`, and `noImplicitOverride`.
- Vitest aliases `@chronomaze/core` to its source so tests never require a
  prior build.

## Plugin wrapping guide

The embedding contract is `ChronoMazeAPI` (exported from `@chronomaze/web`,
which re-exports the core): a DOM-free facade with `createGame()`, `tick()`,
`setInput()`, `serialize()`/`restore()`, `solve()`, and an `onEvent()` bus
emitting `tick`, `move`, `blocked`, `gate`, `paradox`, `loop`, `failed`,
`rewind`, `restart`, and `level` events. The `<chrono-maze>` custom element is
the optional canvas-for-free path.

### 1. Browser-extension content script (daily maze overlay)

1. Build the bundles: `npm run build` (outputs `packages/core/dist` and
   `packages/web/dist`).
2. In your extension, bundle `@chronomaze/web` with your normal bundler (esbuild/rollup/webpack). The core is DOM-free, so it is safe in any context.
3. In the content script, create the game and drive it from your own loop:

```js
import { ChronoMazeAPI, ACTION_UP, ACTION_RIGHT, ACTION_DOWN, ACTION_LEFT } from '@chronomaze/web';

const game = ChronoMazeAPI.createGame('hand-01', { seed: 42 });
game.on('paradox', (e) => console.log('paradox!', e.state.loopsRemaining));
game.on('loop', (e) => console.log('loop complete', e.state.tick));

// Feed input from your host's key handling:
game.setInput(ACTION_RIGHT);
game.tick();
```

4. For the canvas for free, call `registerElement()` once and drop
   `<chrono-maze level="hand-01" seed="42"></chrono-maze>` into the page; reach
   the API via `element.getApi()` and subscribe via `element.onEvent()`.
5. Ship the daily maze by rotating the seed per day — runs are fully
   deterministic, so every user gets the same maze for a given seed.

### 2. Obsidian / Electron plugin panel

1. Add `@chronomaze/web` to your plugin's dependencies and build it with your
   plugin bundler (Obsidian plugins use esbuild).
2. In `onload()`, mount the element into a view or modal:

```js
import { Plugin } from 'obsidian';
import { registerElement } from '@chronomaze/web';

export default class ChronoMazePlugin extends Plugin {
  async onload() {
    registerElement();
    const el = document.createElement('chrono-maze');
    el.setAttribute('level', 'gen-03');
    el.setAttribute('seed', '123456');
    this.addRibbonIcon('maze', 'Open ChronoMaze', () => el.focus());
    this.app.workspace.onLayoutReady(() => this.app.workspace.activeLeaf?.view?.containerEl.appendChild(el));
    el.onEvent((e) => { if (e.type === 'loop') this.updateStatus(); });
  }
}
```

3. In `onunload()`, remove the element — `disconnectedCallback()` stops the
   tick timer automatically.
4. Persist player progress with the `progress.ts` helpers (`recordCompletion`,
   `getProgress`) against any `StorageTarget` — in Obsidian, wrap
   `vault.adapter` or `localStorage` behind that two-method interface.

### 3. iframe-free embed in any static site

1. Build: `npm run build`.
2. Copy the two built bundles (`packages/core/dist` and `packages/web/dist`)
   into your site, or bundle them with your site tooling — no runtime
   dependencies are needed beyond them.
3. Register the element and drop it into the page:

```html
<script type="module">
  import { registerElement } from './chronomaze-web.js';
  registerElement();
</script>
<chrono-maze level="hand-05" seed="7"></chrono-maze>
```

4. Attributes: `level` (bundled id `hand-01`..`hand-12` / `gen-01`..`gen-20`,
   or a full level JSON string) and `seed` (base36). Call `setSpeed()` on the
   element for adjustable playback, and `getApi()` for full control
   (`serialize()`/`restore()` for shareable runs, `solve()` for a proof replay).

## Roadmap

See `SENTRY-PLAN.md` for the full 20-step build plan (seeded maze generation,
echo mechanics, plate/gate puzzles, solver, level pack, renderer,
accessibility, plugin surface, docs).