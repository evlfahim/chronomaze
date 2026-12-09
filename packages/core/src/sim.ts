/**
 * Deterministic simulation core for ChronoMaze.
 *
 * Pure module: no DOM, no randomness beyond the explicit seed carried in the
 * state. `tick(state, input)` is a pure function: it never mutates its input
 * and always returns a brand-new state. The same (level, seed, input script)
 * always produces byte-identical state hashes, which is what makes runs
 * shareable and regression-testable.
 *
 * Scope of this step (step 5):
 *  - wall collision (movement blocked by WALL_* bits)
 *  - closed gates block movement (open logic lands in step 7)
 *  - loop-budget accounting (loopsUsed / loopsRemaining)
 *  - reaching the goal completes the loop: the loop's timeline is recorded as
 *    an echo, the player resets to start, and the run is marked solved
 *
 * Scope of step 6 (echo-as-wall / paradox rules):
 *  - replayed echoes are solid: moving into a cell an echo occupies on the
 *    current tick is blocked
 *  - colliding with an echo fires a paradox: the player resets to the start
 *    cell, the loop budget decrements, and the collision is recorded as an
 *    ACTION_PARADOX tick in the current loop's timeline
 *  - when the budget hits zero the run fails
 *
 * Scope of step 7 (plate-and-gate coupling):
 *  - a gate is OPEN on a tick only while at least one completed echo has
 *    occupied one of its linked plates for `holdTicks` consecutive loop-ticks
 *    ending at the current tick; otherwise it is closed and blocks movement
 *  - the live player's own presence on a plate never opens a gate: only echo
 *    history counts, so a single-tick brush of a plate never solves anything
 *  - `isGateOpen(state, gateId)` exposes the per-tick gate state for the
 *    renderer and HUD
 *
 * Scope of step 8 (anchors + multi-plate simultaneous hold):
 *  - anchor echoes are level-authored frozen echoes: they occupy their cell on
 *    EVERY tick of every loop, so they act as permanent echo-as-wall obstacles
 *    and as permanent plate holders (an anchor on a linked plate holds its
 *    gate open forever)
 *  - a gate with several linked plates has a `mode`:
 *      - 'any' (default): one plate held for K ticks opens the gate (step 7)
 *      - 'all': EVERY linked plate must be held for K consecutive loop-ticks
 *        ending at the current tick, each by a DIFFERENT echo (or anchor).
 *        One echo can never satisfy an 'all' gate on its own, which is what
 *        makes multi-echo puzzles possible.
 *
 * The solver (step 9) builds on this state shape.
 */

import { WALL_N, WALL_E, WALL_S, WALL_W } from './maze.js';
import { loadLevel } from './level.js';
import type { Level } from './level.js';
import { generateLevelFromSeed } from './seeded.js';
import {
  ACTION_IDLE,
  ACTION_UP,
  ACTION_RIGHT,
  ACTION_DOWN,
  ACTION_LEFT,
  ACTION_PARADOX,
  ACTION_SOLVED,
  deserializeTimeline,
  serializeTimeline,
  type EchoTick,
  type EchoTimeline,
} from './echo.js';

/**
 * An anchor echo: a frozen, permanent echo that occupies its cell on EVERY
 * tick of every loop. Anchors are level-authored (they are not recorded from
 * a run), so they are represented as a synthetic timeline whose every tick
 * sits on the anchor cell. This lets the existing echo machinery (echo-as-wall
 * collision, plate-hold streaks) treat anchors uniformly.
 */
export interface AnchorEcho {
  readonly width: number;
  readonly height: number;
  readonly ticks: readonly EchoTick[];
  /** The frozen cell this anchor permanently occupies. */
  readonly at: { readonly x: number; readonly y: number };
}

/**
 * Build the synthetic frozen timeline for an anchor at (x, y). The timeline
 * is long enough to cover any plausible loop length (grids are <= 64x64, so
 * 4096 ticks bounds every meaningful loop); occupancy checks beyond the end
 * simply report "not occupied", which is safe because anchors are static.
 */
export function makeAnchorEcho(x: number, y: number, width: number, height: number): AnchorEcho {
  const ticks: EchoTick[] = [];
  for (let i = 0; i < 4096; i++) {
    ticks.push({ tick: i, x, y, action: ACTION_IDLE });
  }
  return { width, height, ticks, at: { x, y } };
}

/**
 * The anchor echoes for a level: one synthetic frozen timeline per authored
 * anchor. Deterministic and pure; the result is cheap to build and stable
 * across calls with the same level.
 */
export function anchorEchoes(level: Level): AnchorEcho[] {
  return level.anchors.map((a) => makeAnchorEcho(a.at.x, a.at.y, level.width, level.height));
}

/**
 * Whether an echo (recorded timeline or frozen anchor timeline) occupies cell
 * (x, y) on loop tick `loopTick`. Anchors are static, so their timeline covers
 * every tick; recorded echoes simply run out of ticks.
 */
function echoOccupiesLoopTick(
  echo: { readonly ticks: readonly EchoTick[] },
  loopTick: number,
  x: number,
  y: number,
): boolean {
  if (loopTick < 0) {
    return false;
  }
  const t = echo.ticks[loopTick];
  return t !== undefined && t.x === x && t.y === y;
}

/** Lifecycle status of a simulation run. */
export type SimStatus = 'playing' | 'solved' | 'failed';

/** Error thrown when the simulation is driven with invalid input. */
export class SimError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SimError';
  }
}

/**
 * The full simulation state. Immutable: every tick returns a new state.
 *
 * Note: `seed` itself is excluded from `stateHash`, but since step 21 the
 * seed shapes the level (bundled-pack levels are re-derived from the seed in
 * `createGame`), and the level grid IS hashed — so two runs with different
 * seeds hash differently, while the same seed + level + input script always
 * hashes identically.
 */
export interface SimState {
  readonly level: Level;
  /** Run seed (shapes the level for bundled-pack levels; see `createGame`). */
  readonly seed: number;
  /** Total ticks elapsed since the run started. */
  readonly tick: number;
  /** Player x coordinate. */
  readonly x: number;
  /** Player y coordinate. */
  readonly y: number;
  /** Number of completed loops (goal reached). */
  readonly loopsUsed: number;
  /** Loops remaining before the run fails. */
  readonly loopsRemaining: number;
  /** Current lifecycle status. */
  readonly status: SimStatus;
  /** The action code applied on the most recent tick. */
  readonly lastAction: number;
  /** Completed loops, each recorded as an echo timeline (oldest first). */
  readonly echoes: readonly EchoTimeline[];
  /** Ticks recorded for the loop currently in progress. */
  readonly currentLoop: readonly EchoTick[];
  /**
   * Absolute tick at which the current loop started (the tick after the most
   * recent loop ended). Echo timelines are indexed per loop, so an echo's
   * tick for absolute tick `t` is `t - loopStartTick`.
   */
  readonly loopStartTick: number;
  /**
   * Whether the current loop is still in progress. Reaching the goal marks
   * the run solved and freezes it; this flag lets the paradox tests drive a
   * second loop against the recorded echo without unfreezing the run.
   */
  readonly loopActive: boolean;
  /** Paradox collisions fired so far in this run (diagnostics / HUD). */
  readonly paradoxCount: number;
}

/** Direction deltas + wall bit for each movement action code. */
const DIR_DELTA: ReadonlyArray<{ dx: number; dy: number; wall: number }> = [
  { dx: 0, dy: -1, wall: WALL_N }, // ACTION_UP
  { dx: 1, dy: 0, wall: WALL_E }, // ACTION_RIGHT
  { dx: 0, dy: 1, wall: WALL_S }, // ACTION_DOWN
  { dx: -1, dy: 0, wall: WALL_W }, // ACTION_LEFT
];

/** Movement actions accepted as `tick` input (index = action code). */
const MOVEMENT_ACTIONS = new Set<number>([ACTION_IDLE, ACTION_UP, ACTION_RIGHT, ACTION_DOWN, ACTION_LEFT]);

/**
 * Create the initial state for a run. The player starts at the level's start
 * cell with a full loop budget.
 *
 * Seed wiring (step 21, refined in step 28): the seed is a real gameplay
 * input, not inert metadata. When the level is a bundled-pack GENERATED
 * level (id matches 'gen-NN'), the run's maze is derived from the seed via
 * `generateLevelFromSeed`, so distinct seeds yield distinct mazes and the
 * "daily maze" use case (rotate the seed per day) works. Hand-tuned levels
 * ('hand-NN') are authored ASCII maps the maze generator cannot reproduce,
 * so they keep their authored layout for every seed; custom levels (any
 * other id) do too. The seed still identifies every run for sharing, and the
 * level document travels with share snapshots.
 */
export function createGame(level: Level, seed: number): SimState {
  if (!Number.isInteger(seed)) {
    throw new SimError(`seed must be an integer, got ${seed}`);
  }
  const resolved = seedLevel(level, seed);
  return {
    level: resolved,
    seed: seed >>> 0,
    tick: 0,
    x: level.start.x,
    y: level.start.y,
    loopsUsed: 0,
    loopsRemaining: level.loopBudget,
    status: 'playing',
    lastAction: ACTION_IDLE,
    echoes: [],
    currentLoop: [],
    loopStartTick: 0,
    loopActive: true,
    paradoxCount: 0,
  };
}

/**
 * Whether a level id belongs to the bundled pack (generated 'gen-NN' or
 * hand-tuned 'hand-NN').
 */
function isBundledLevelId(id: string): boolean {
  return /^gen-\d{2}$/.test(id) || /^hand-\d{2}$/.test(id);
}

/**
 * Whether a bundled-pack level id is seed-derived.
 *
 * Generated levels ('gen-NN') are pure seed derivations: the maze, plates,
 * gates, and anchors all come from the seeded RNG, so rotating the seed
 * changes the maze (the "daily maze" use case).
 *
 * Hand-tuned levels ('hand-NN') are authored ASCII maps that the maze
 * generator cannot reproduce, so they are NOT seed-derived: `createGame`
 * passes them through untouched for every seed (the seed still identifies
 * the run for sharing, and the level document travels with share snapshots).
 * Deriving them from the seed would silently replace the authored,
 * machine-validated layout with a generated maze — the hand-tuned pack would
 * stop being the pack it was designed and validated as.
 */
function isSeedDerivedLevelId(id: string): boolean {
  return /^gen-\d{2}$/.test(id);
}

/**
 * Derive the run's level from the seed for seed-derived bundled-pack levels
 * (generated 'gen-NN'): the maze, plates, gates, and anchors are regenerated
 * from the seed via `generateLevelFromSeed`, preserving the level's id, name,
 * loop budget, and par so the run stays tied to its pack entry. Hand-tuned
 * levels ('hand-NN') and custom levels pass through unchanged — their
 * authored layouts are the validated, playable ones.
 *
 * Identity fast path: when the level document is ALREADY the canonical
 * seed-derived level for this seed (byte-identical walls/plates/gates/anchors),
 * it passes through untouched. This keeps `createGame` idempotent for callers
 * that pre-derive the level themselves (e.g. `generateLevelFromSeed` output
 * fed straight into `createGame`), so solving and replaying such a level
 * always operate on the same document.
 */
function seedLevel(level: Level, seed: number): Level {
  if (!isSeedDerivedLevelId(level.id)) {
    return level;
  }
  const seeded = generateLevelFromSeed(seed, {
    id: level.id,
    name: level.name,
    loopBudget: level.loopBudget,
    par: level.par,
  });
  if (
    sameLayout(seeded, level) &&
    seeded.width === level.width &&
    seeded.height === level.height
  ) {
    return level;
  }
  return seeded;
}

/** Whether two level documents share the same interactive layout. */
function sameLayout(a: Level, b: Level): boolean {
  return (
    JSON.stringify(a.walls) === JSON.stringify(b.walls) &&
    JSON.stringify(a.plates) === JSON.stringify(b.plates) &&
    JSON.stringify(a.gates) === JSON.stringify(b.gates) &&
    JSON.stringify(a.anchors) === JSON.stringify(b.anchors)
  );
}

/**
 * Advance the simulation by one tick. Pure: returns a new state and never
 * mutates `state`.
 *
 * `input` must be one of ACTION_IDLE / UP / RIGHT / DOWN / LEFT. Movement is
 * blocked by wall bits, by closed gates, and by echo-as-wall: a cell occupied
 * by a replayed echo on the current tick is solid.
 *
 * Plate-and-gate coupling: a gate is open on a tick only while at least one
 * completed echo has occupied one of its linked plates for `holdTicks`
 * consecutive loop-ticks ending at that tick. The live player's presence on a
 * plate never opens a gate, so a single-tick brush of a plate never solves
 * anything; the gate closes again as soon as the hold streak breaks.
 *
 * Moving into an echo's current cell fires a paradox: the player resets to the
 * start cell, the loop budget decrements, and the collision is recorded as an
 * ACTION_PARADOX tick. When the budget hits zero the run fails.
 *
 * Reaching the goal completes the loop: the loop's timeline is appended to
 * `echoes`, the player resets to the start cell, and the run is marked solved.
 *
 * Loop lifecycle: a run starts in loop 1. Reaching the goal records the loop
 * as an echo and marks the run solved. A paradox on a solved run resumes the
 * next loop (the player is back at start with the echo history replaying),
 * which is what makes multi-loop echo puzzles possible. A paradox that
 * exhausts the loop budget fails the run.
 */
export function tick(state: SimState, input: number): SimState {
  if (!MOVEMENT_ACTIONS.has(input)) {
    throw new SimError(`tick input must be a movement action, got ${input}`);
  }
  // A failed run is frozen: further ticks are no-ops. A solved run is NOT
  // frozen: the next tick resumes a fresh loop (the player is back at start
  // with the echo history replaying), which is what makes multi-loop echo
  // puzzles possible. Paradoxes and ordinary movement alike resume the loop.
  if (state.status === 'failed') {
    return state;
  }

  const { level } = state;
  let nx = state.x;
  let ny = state.y;
  let paradox = false;

  // Plate-and-gate coupling: a gate is open on this tick only while some
  // completed echo has held one of its plates for `holdTicks` consecutive
  // loop-ticks ending at this tick. The live player's presence never counts.
  // Anchors count as permanent echo occupants: an anchor standing on a linked
  // plate holds the gate open forever.
  const openGates = new Set<string>();
  for (const gate of level.gates) {
    if (gateIsOpen(level, state.echoes, state.loopStartTick, state.tick, gate, anchorEchoes(level))) {
      openGates.add(gate.id);
    }
  }

  if (input !== ACTION_IDLE) {
    const dir = DIR_DELTA[input - ACTION_UP]!;
    const tx = state.x + dir.dx;
    const ty = state.y + dir.dy;
    const blocked = isBlocked(level, state.x, state.y, dir.wall, tx, ty, openGates);
    if (!blocked) {
      // Echo-as-wall: if a replayed echo or a frozen anchor occupies the
      // target cell on this tick, the move is a paradox collision, not a
      // move. The echo's loop-relative tick is `state.tick - loopStartTick`
      // (the state's tick counter is the tick index within the current loop).
      if (echoOccupiesCell(state.echoes, state.loopStartTick, state.tick, tx, ty) ||
          anchorOccupiesCell(level, state.loopStartTick, state.tick, tx, ty)) {
        paradox = true;
      } else {
        nx = tx;
        ny = ty;
      }
    }
  }

  if (paradox) {
    return applyParadox(state, input);
  }

  // Record this tick's occupancy + action for the loop in progress.
  const currentLoop: EchoTick[] = state.currentLoop.slice();
  currentLoop.push({ tick: currentLoop.length, x: nx, y: ny, action: input });

  const reachedGoal = nx === level.goal.x && ny === level.goal.y;

  if (reachedGoal) {
    // Complete the loop: record the winning tick with the SOLVED action and
    // store the whole loop as an echo timeline.
    const solvedTicks: EchoTick[] = currentLoop.map((t, i) =>
      i === currentLoop.length - 1 ? { ...t, action: ACTION_SOLVED } : t,
    );
    const echoes: EchoTimeline[] = state.echoes.slice();
    echoes.push({ width: level.width, height: level.height, ticks: solvedTicks });

    const loopsUsed = state.loopsUsed + 1;
    const loopsRemaining = state.loopsRemaining - 1;

    return {
      level,
      seed: state.seed,
      tick: state.tick + 1,
      x: level.start.x,
      y: level.start.y,
      loopsUsed,
      loopsRemaining,
      status: 'solved',
      lastAction: input,
      echoes,
      currentLoop: [],
      loopStartTick: state.tick + 1,
      loopActive: false,
      paradoxCount: state.paradoxCount,
    };
  }

  const loopsRemaining = state.loopsRemaining;
  const status: SimStatus = loopsRemaining <= 0 ? 'failed' : 'playing';

  return {
    level,
    seed: state.seed,
    tick: state.tick + 1,
    x: nx,
    y: ny,
    loopsUsed: state.loopsUsed,
    loopsRemaining,
    status,
    lastAction: input,
    echoes: state.echoes,
    currentLoop,
    loopStartTick: state.loopStartTick,
    loopActive: true,
    paradoxCount: state.paradoxCount,
  };
}

/**
 * Apply a paradox collision: reset the player to the start cell, decrement the
 * loop budget, record the collision as an ACTION_PARADOX tick in the current
 * loop's timeline, and fail the run if the budget is exhausted.
 *
 * If the run was solved (the previous loop completed), the paradox resumes a
 * fresh loop: the current loop's timeline restarts with the paradox tick as
 * its first entry, and the loop is active again, so the echo history keeps
 * replaying against the new loop.
 *
 * Echo alignment: `loopStartTick` is set to `state.tick + 1` (the absolute
 * tick of the tick AFTER the paradox tick), so the echo replay restarts from
 * its tick-0 cell on the next tick. Walking the same path right after a
 * paradox reset therefore collides with the echo's tick-0 cell again, exactly
 * as the first loop did.
 */
function applyParadox(state: SimState, input: number): SimState {
  const { level } = state;
  const wasSolved = state.status === 'solved';

  const currentLoop: EchoTick[] = wasSolved ? [] : state.currentLoop.slice();
  currentLoop.push({ tick: currentLoop.length, x: state.x, y: state.y, action: ACTION_PARADOX });

  const loopsRemaining = state.loopsRemaining - 1;
  const status: SimStatus = loopsRemaining <= 0 ? 'failed' : 'playing';

  return {
    level,
    seed: state.seed,
    tick: state.tick + 1,
    x: level.start.x,
    y: level.start.y,
    loopsUsed: state.loopsUsed,
    loopsRemaining,
    status,
    lastAction: input,
    echoes: state.echoes,
    currentLoop,
    loopStartTick: state.tick + 1,
    loopActive: true,
    paradoxCount: state.paradoxCount + 1,
  };
}

/**
 * Whether any replayed echo occupies cell (x, y) on absolute tick `tick`.
 *
 * Echo timelines are indexed by per-loop tick, so the absolute tick maps to a
 * loop tick via `tick - loopStartTick`. The current loop's own ticks are not
 * echoes (the player is there, not a past self), so only completed echoes are
 * checked.
 */
function echoOccupiesCell(
  echoes: readonly EchoTimeline[],
  loopStartTick: number,
  tick: number,
  x: number,
  y: number,
): boolean {
  const loopTick = tick - loopStartTick;
  for (const echo of echoes) {
    if (echoOccupiesLoopTick(echo, loopTick, x, y)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a frozen anchor occupies cell (x, y) on absolute tick `tick`.
 * Anchors are permanent: they occupy their cell on every tick of every loop,
 * so this is a pure cell comparison (bounds-checked for safety).
 */
function anchorOccupiesCell(
  level: Level,
  loopStartTick: number,
  tick: number,
  x: number,
  y: number,
): boolean {
  if (tick - loopStartTick < 0) {
    return false;
  }
  for (const a of level.anchors) {
    if (a.at.x === x && a.at.y === y) {
      return true;
    }
  }
  return false;
}

/**
 * Whether moving from (cx, cy) in direction `wall` into (tx, ty) is blocked
 * by a wall bit or a closed gate. `openGates` holds the ids of gates that are
 * open on the current tick (see `gateIsOpen`); closed gates block movement.
 */
function isBlocked(
  level: Level,
  cx: number,
  cy: number,
  wall: number,
  tx: number,
  ty: number,
  openGates: ReadonlySet<string>,
): boolean {
  // Out-of-bounds target is always blocked (defensive; wall bits should cover it).
  if (tx < 0 || ty < 0 || tx >= level.width || ty >= level.height) {
    return true;
  }
  // Wall bit on the current cell facing the target direction.
  const cell = level.walls[cy * level.width + cx]!;
  if (cell & wall) {
    return true;
  }
  // Closed gates block movement; open ones are passable.
  for (const gate of level.gates) {
    if (gate.at.x === tx && gate.at.y === ty && !openGates.has(gate.id)) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a gate is open on the current tick.
 *
 * A gate is open only while its linked plates have been occupied by
 * COMPLETED echoes and/or frozen anchors for `holdTicks` consecutive
 * loop-ticks ending at the current tick. The live player's own presence on a
 * plate never opens a gate — only echo history counts — so a single-tick
 * brush of a plate (by the player or by an echo) never opens anything.
 *
 * Gate modes:
 *  - 'any' (default): at least one linked plate held for K consecutive ticks
 *    by a single echo/anchor opens the gate.
 *  - 'all': EVERY linked plate must be held for K consecutive loop-ticks
 *    ending at the current tick, each held by a DIFFERENT echo/anchor. One
 *    echo can never satisfy an 'all' gate on its own (it can only stand on
 *    one cell per tick), so multi-plate levels require routing multiple
 *    loops' echoes to cooperate.
 *
 * Echo timelines are indexed by per-loop tick, so the absolute tick maps to a
 * loop tick via `tick - loopStartTick`.
 */
export function gateIsOpen(
  level: Level,
  echoes: readonly EchoTimeline[],
  loopStartTick: number,
  tick: number,
  gate: Level['gates'][number],
  anchors: readonly { readonly ticks: readonly EchoTick[] }[] = [],
): boolean {
  const loopTick = tick - loopStartTick;
  if (loopTick < 0) {
    return false;
  }
  const plateCells = new Map<string, string>(); // "x,y" -> plate id
  for (const pid of gate.plates) {
    const plate = level.plates.find((p) => p.id === pid);
    if (plate) {
      plateCells.set(`${plate.at.x},${plate.at.y}`, pid);
    }
  }
  if (plateCells.size === 0) {
    return false;
  }
  const k = gate.holdTicks;
  const mode = gate.mode ?? 'any';

  // Collect, per echo/anchor (recorded echoes first, then frozen anchors),
  // the set of linked plates it holds for K consecutive loop-ticks ending
  // exactly at `loopTick`.
  const holders: { readonly ticks: readonly EchoTick[] }[] = [...echoes, ...anchors];
  const heldPlates = new Set<string>();
  for (const holder of holders) {
    if (holder.ticks.length < k) {
      continue;
    }
    let held = 0;
    for (let i = loopTick - k + 1; i <= loopTick; i++) {
      if (i < 0) {
        break;
      }
      const t = holder.ticks[i];
      if (t !== undefined && plateCells.has(`${t.x},${t.y}`)) {
        held++;
      } else {
        break;
      }
    }
    if (held >= k) {
      // This holder is on one cell for the whole window, so it can hold at
      // most one plate; record which one.
      const t = holder.ticks[loopTick]!;
      const pid = plateCells.get(`${t.x},${t.y}`);
      if (pid !== undefined) {
        heldPlates.add(pid);
      }
    }
  }

  if (mode === 'all') {
    // Every linked plate must be held, each by a different holder. Since
    // each holder contributes at most one plate, heldPlates.size === gate.plates
    // implies the distinctness requirement is met.
    const required = new Set(gate.plates);
    if (heldPlates.size < required.size) {
      return false;
    }
    for (const pid of required) {
      if (!heldPlates.has(pid)) {
        return false;
      }
    }
    return true;
  }
  return heldPlates.size > 0;
}

/**
 * Whether a specific gate is open on the current tick. Convenience wrapper
 * around `gateIsOpen` for the renderer, HUD, and tests. Returns false for an
 * unknown gate id.
 */
export function isGateOpen(state: SimState, gateId: string): boolean {
  const gate = state.level.gates.find((g) => g.id === gateId);
  if (!gate) {
    return false;
  }
  return gateIsOpen(
    state.level,
    state.echoes,
    state.loopStartTick,
    state.tick,
    gate,
    anchorEchoes(state.level),
  );
}

/**
 * Stable hash of the simulation-relevant state: FNV-1a over a canonical
 * serialization. Returns an 8-character lowercase hex string.
 *
 * The seed and level id are excluded from the hash so that two runs of the
 * same level with the same input script hash identically regardless of seed;
 * the level's grid and the full echo history are included so any divergence
 * in simulation shows up as a different hash.
 */
export function stateHash(state: SimState): string {
  const parts: string[] = [
    'cs1',
    `${state.level.width}x${state.level.height}`,
    `t${state.tick}`,
    `p${state.x},${state.y}`,
    `l${state.loopsUsed}/${state.loopsRemaining}`,
    `s${state.status}`,
    `a${state.lastAction}`,
    `e${state.echoes.length}`,
    `ls${state.loopStartTick}`,
    `la${state.loopActive ? 1 : 0}`,
    `px${state.paradoxCount}`,
  ];
  // Level grid (so different levels hash differently).
  for (let i = 0; i < state.level.walls.length; i++) {
    parts.push(state.level.walls[i]!.toString(16));
  }
  // Echo history.
  for (const echo of state.echoes) {
    parts.push(`echo:${echo.width}x${echo.height}:${echo.ticks.length}`);
    for (const t of echo.ticks) {
      parts.push(`${t.tick}:${t.x},${t.y}:${t.action}`);
    }
  }
  // Current loop in progress.
  parts.push(`cur:${state.currentLoop.length}`);
  for (const t of state.currentLoop) {
    parts.push(`${t.tick}:${t.x},${t.y}:${t.action}`);
  }
  return fnv1aHex(parts.join(','));
}

/** FNV-1a 32-bit hash rendered as 8-char lowercase hex. */
function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * A complete, lossless snapshot of a simulation state (step 24).
 *
 * Captures EVERY field that shapes gameplay: the tick counter, player
 * position, loop budget (loopsUsed / loopsRemaining), lifecycle status, last
 * action, completed echo timelines, the loop currently in progress, the
 * current loop's start tick and active flag, and the paradox counter.
 *
 * Anchor freezes are level-authored (they live in `level.anchors`), and gate
 * open/closed state is a pure function of (level, echoes, loopStartTick,
 * tick) — so the level document plus these fields fully determine the state.
 * The level travels with the snapshot (embedded as a plain object) so
 * `restoreState` works for custom levels that are not part of the bundled
 * pack.
 */
export interface StateSnapshot {
  /** Snapshot format version. */
  readonly v: 1;
  /** Run seed. */
  readonly seed: number;
  /** The full level document (plain object, schema-validated on restore). */
  readonly level: unknown;
  /** Total ticks elapsed since the run started. */
  readonly tick: number;
  /** Player x coordinate. */
  readonly x: number;
  /** Player y coordinate. */
  readonly y: number;
  /** Number of completed loops. */
  readonly loopsUsed: number;
  /** Loops remaining before the run fails. */
  readonly loopsRemaining: number;
  /** Lifecycle status. */
  readonly status: SimStatus;
  /** The action code applied on the most recent tick. */
  readonly lastAction: number;
  /** Completed echo timelines (oldest first), compactly serialized. */
  readonly echoes: readonly string[];
  /** The loop currently in progress, compactly serialized (may be empty). */
  readonly currentLoop: string;
  /** Absolute tick at which the current loop started. */
  readonly loopStartTick: number;
  /** Whether the current loop is still in progress. */
  readonly loopActive: boolean;
  /** Paradox collisions fired so far. */
  readonly paradoxCount: number;
}

/**
 * Serialize a simulation state into a complete, lossless snapshot.
 *
 * The result is plain JSON data: every gameplay-relevant field is captured,
 * and `restoreState(snapshot)` rebuilds a state whose `stateHash` is
 * byte-identical to this one's.
 */
export function serializeState(state: SimState): StateSnapshot {
  return {
    v: 1,
    seed: state.seed,
    level: state.level,
    tick: state.tick,
    x: state.x,
    y: state.y,
    loopsUsed: state.loopsUsed,
    loopsRemaining: state.loopsRemaining,
    status: state.status,
    lastAction: state.lastAction,
    echoes: state.echoes.map((echo) => serializeTimeline(echo)),
    currentLoop: serializeTimeline({
      width: state.level.width,
      height: state.level.height,
      ticks: state.currentLoop,
    }),
    loopStartTick: state.loopStartTick,
    loopActive: state.loopActive,
    paradoxCount: state.paradoxCount,
  };
}

/**
 * Restore a simulation state from a snapshot produced by `serializeState`.
 *
 * The restored state is byte-identical to the original: `stateHash` matches,
 * and driving both with the same input script keeps them in lockstep. The
 * level document is schema-validated on restore; echo timelines are
 * deserialized losslessly.
 */
export function restoreState(snapshot: StateSnapshot): SimState {
  if (snapshot === null || typeof snapshot !== 'object' || snapshot.v !== 1) {
    throw new SimError('state snapshot must be a v1 snapshot object');
  }
  const level = loadLevel(snapshot.level);
  const echoes = snapshot.echoes.map((text) => deserializeTimeline(text));
  const currentLoop = deserializeTimeline(snapshot.currentLoop).ticks;
  if (!Number.isInteger(snapshot.seed)) {
    throw new SimError(`snapshot seed must be an integer, got ${snapshot.seed}`);
  }
  return {
    level,
    seed: snapshot.seed >>> 0,
    tick: snapshot.tick,
    x: snapshot.x,
    y: snapshot.y,
    loopsUsed: snapshot.loopsUsed,
    loopsRemaining: snapshot.loopsRemaining,
    status: snapshot.status,
    lastAction: snapshot.lastAction,
    echoes,
    currentLoop,
    loopStartTick: snapshot.loopStartTick,
    loopActive: snapshot.loopActive,
    paradoxCount: snapshot.paradoxCount,
  };
}