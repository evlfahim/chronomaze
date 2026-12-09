/**
 * @chronomaze/core — pure simulation core.
 *
 * This package must never import DOM, window, or canvas APIs so it can run
 * unchanged in Node, a worker, or a browser.
 */

/** Returns the ChronoMaze core version string. */
export const CORE_VERSION = '0.1.0';

/**
 * Smoke-test helper: a tiny deterministic hash used by early regression tests.
 * Later steps replace this with the real maze/sim state hashing.
 */
export function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export {
  WALL_N,
  WALL_E,
  WALL_S,
  WALL_W,
  mulberry32,
  generateMaze,
  mazeHash,
  serializeMaze,
  deserializeMaze,
} from './maze.js';
export type { Maze, MazeOptions } from './maze.js';

export { levelSchema, loadLevel, loadLevelFromJSON, LevelParseError } from './level.js';
export type { Level } from './level.js';

export {
  ACTION_IDLE,
  ACTION_UP,
  ACTION_RIGHT,
  ACTION_DOWN,
  ACTION_LEFT,
  ACTION_PARADOX,
  ACTION_REWIND,
  ACTION_SOLVED,
  EchoRecorder,
  EchoError,
  serializeTimeline,
  deserializeTimeline,
  timelineHash,
  occupancyGrid,
  firstOccupancyTick,
} from './echo.js';
export type { EchoTick, EchoTimeline } from './echo.js';

export {
  createGame,
  tick,
  stateHash,
  serializeState,
  restoreState,
  gateIsOpen,
  isGateOpen,
  makeAnchorEcho,
  anchorEchoes,
  SimError,
} from './sim.js';
export type { SimState, SimStatus, AnchorEcho, StateSnapshot } from './sim.js';

export {
  GENERATED_LEVEL_COUNT,
  generateLevel,
  generatedLevels,
  GENERATED_BASE_SEED,
} from './generated.js';

export { generateLevelFromSeed } from './seeded.js';
export type { SeededLevelOptions } from './seeded.js';

export { compileLevel, renderLevel } from './levels.js';
export { HAND_TUNED_LEVELS, buildHandTunedLevels, PACK_SEED, bundledLevelSeed } from './hand-tuned.js';
export type { HandTunedSpec } from './hand-tuned.js';

export { solveLevel, replaySolution } from './solver.js';
export type { SolveResult, SolutionLoop, SolveOptions } from './solver.js';