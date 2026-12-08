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
 * Echo-as-wall / paradox rules (step 6), plate-and-gate coupling (step 7),
 * and anchors (step 8) build on this state shape.
 */

import { WALL_N, WALL_E, WALL_S, WALL_W } from './maze.js';
import type { Level } from './level.js';
import {
  ACTION_IDLE,
  ACTION_UP,
  ACTION_RIGHT,
  ACTION_DOWN,
  ACTION_LEFT,
  ACTION_SOLVED,
  type EchoTick,
  type EchoTimeline,
} from './echo.js';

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
 * Note: `seed` is metadata (it identifies the run for sharing) and is
 * deliberately excluded from `stateHash`, so two runs of the same level with
 * the same input script hash identically regardless of seed.
 */
export interface SimState {
  readonly level: Level;
  /** Run seed (metadata for sharing; does not affect simulation). */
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
 */
export function createGame(level: Level, seed: number): SimState {
  if (!Number.isInteger(seed)) {
    throw new SimError(`seed must be an integer, got ${seed}`);
  }
  return {
    level,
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
  };
}

/**
 * Advance the simulation by one tick. Pure: returns a new state and never
 * mutates `state`.
 *
 * `input` must be one of ACTION_IDLE / UP / RIGHT / DOWN / LEFT. Movement is
 * blocked by wall bits and by closed gates (gates are always closed until the
 * plate-and-gate logic lands in step 7). Reaching the goal completes the
 * loop: the loop's timeline is appended to `echoes`, the player resets to the
 * start cell, and the run is marked solved.
 */
export function tick(state: SimState, input: number): SimState {
  if (!MOVEMENT_ACTIONS.has(input)) {
    throw new SimError(`tick input must be a movement action, got ${input}`);
  }
  // A finished run is frozen: further ticks are no-ops.
  if (state.status !== 'playing') {
    return state;
  }

  const { level } = state;
  let nx = state.x;
  let ny = state.y;

  if (input !== ACTION_IDLE) {
    const dir = DIR_DELTA[input - ACTION_UP]!;
    const tx = state.x + dir.dx;
    const ty = state.y + dir.dy;
    const blocked = isBlocked(level, state.x, state.y, dir.wall, tx, ty);
    if (!blocked) {
      nx = tx;
      ny = ty;
    }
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
  };
}

/**
 * Whether moving from (cx, cy) in direction `wall` into (tx, ty) is blocked
 * by a wall bit or a closed gate.
 */
function isBlocked(level: Level, cx: number, cy: number, wall: number, tx: number, ty: number): boolean {
  // Out-of-bounds target is always blocked (defensive; wall bits should cover it).
  if (tx < 0 || ty < 0 || tx >= level.width || ty >= level.height) {
    return true;
  }
  // Wall bit on the current cell facing the target direction.
  const cell = level.walls[cy * level.width + cx]!;
  if (cell & wall) {
    return true;
  }
  // Closed gates block movement (open logic lands in step 7).
  for (const gate of level.gates) {
    if (gate.at.x === tx && gate.at.y === ty) {
      return true;
    }
  }
  return false;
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