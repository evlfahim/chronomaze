/**
 * Procedurally generated level pack (step 13).
 *
 * 20 deterministic levels derived from the seeded maze generator: each level
 * i is generated from seed 0xC401A00 + i, sized by a difficulty ramp, then
 * decorated with plates, gates, and anchors chosen by the same seeded RNG
 * stream. The decoration is placement-only (no wall edits), and gates and
 * anchors are only placed on cells that are NOT cut vertices of the maze, so
 * a closed gate or a frozen anchor can never seal the goal off — every
 * generated level is solvable in loop 1 by construction, while
 * gates/plates/anchors still shape the puzzle (an anchor can force a detour;
 * a gate can block the direct corridor and reward echo-assisted routes).
 *
 * The pack is machine-validated by `npm run validate:levels`: every level is
 * schema-checked, solved by the state-space solver, replayed through the real
 * simulation core, and checked to be within par.
 *
 * Since step 21 the generation pipeline itself lives in seeded.ts
 * (`generateLevelFromSeed`); this pack is simply that pipeline with a fixed
 * difficulty ramp, so bundled levels and seed-driven levels share one code
 * path and one behavior.
 */

import { generateLevelFromSeed, GENERATED_BASE_SEED } from './seeded.js';
import type { Level } from './level.js';
import { WALL_N, WALL_E, WALL_S, WALL_W } from './maze.js';

/** Number of generated levels in the pack. */
export const GENERATED_LEVEL_COUNT = 20;

/** Difficulty ramp: grid size, plate count, gate count, anchor count. */
interface GenSpec {
  readonly width: number;
  readonly height: number;
  readonly plates: number;
  readonly gates: number;
  readonly anchors: number;
  readonly holdTicks: number;
  readonly par: number;
  readonly loopBudget: number;
}

function specFor(i: number): GenSpec {
  // Three difficulty bands across the 20 levels.
  if (i < 7) {
    return { width: 7, height: 7, plates: 1, gates: 1, anchors: 0, holdTicks: 2, par: 1, loopBudget: 4 };
  }
  if (i < 14) {
    return { width: 9, height: 7, plates: 2, gates: 1, anchors: 1, holdTicks: 3, par: 1, loopBudget: 5 };
  }
  return { width: 9, height: 9, plates: 2, gates: 2, anchors: 1, holdTicks: 3, par: 1, loopBudget: 6 };
}

/**
 * Generate one level of the pack. Deterministic: the same index always
 * produces the same level document. Delegates to `generateLevelFromSeed`
 * with the pack's fixed difficulty ramp.
 */
export function generateLevel(index: number): Level {
  if (!Number.isInteger(index) || index < 0 || index >= GENERATED_LEVEL_COUNT) {
    throw new RangeError(
      `generated level index must be an integer in [0, ${GENERATED_LEVEL_COUNT}), got ${index}`,
    );
  }
  const spec = specFor(index);
  return generateLevelFromSeed(GENERATED_BASE_SEED + index, {
    id: `gen-${String(index + 1).padStart(2, '0')}`,
    name: `Generated ${index + 1}`,
    width: spec.width,
    height: spec.height,
    plates: spec.plates,
    gates: spec.gates,
    anchors: spec.anchors,
    holdTicks: spec.holdTicks,
    par: spec.par,
    loopBudget: spec.loopBudget,
  });
}

/** The full generated pack: 20 deterministic levels. */
export function generatedLevels(): Level[] {
  const levels: Level[] = [];
  for (let i = 0; i < GENERATED_LEVEL_COUNT; i++) {
    levels.push(generateLevel(i));
  }
  return levels;
}

// Re-export wall bits and the pack base seed for consumers that build levels
// by hand or need to reproduce the pack's seed range.
export { WALL_N, WALL_E, WALL_S, WALL_W, GENERATED_BASE_SEED };