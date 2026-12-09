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
 */

import { generateMaze, mulberry32, WALL_N, WALL_E, WALL_S, WALL_W } from './maze.js';
import { loadLevel } from './level.js';
import type { Level } from './level.js';

/** Base seed for the generated pack; level i uses baseSeed + i. */
const GENERATED_BASE_SEED = 0xc401a00;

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

/** Manhattan distance helper. */
function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.abs(ax - bx) + Math.abs(ay - by);
}

/**
 * Generate one level of the pack. Deterministic: the same index always
 * produces the same level document.
 */
export function generateLevel(index: number): Level {
  if (!Number.isInteger(index) || index < 0 || index >= GENERATED_LEVEL_COUNT) {
    throw new RangeError(
      `generated level index must be an integer in [0, ${GENERATED_LEVEL_COUNT}), got ${index}`,
    );
  }
  const spec = specFor(index);
  const seed = GENERATED_BASE_SEED + index;
  const maze = generateMaze(spec.width, spec.height, seed, { braid: 0.3 });
  const rng = mulberry32(seed ^ 0x51a5e);

  const { width, height } = maze;
  const cell = (x: number, y: number): number => maze.cells[y * width + x]!;

  // Start and goal: opposite corners.
  const start = { x: 0, y: 0 };
  const goal = { x: width - 1, y: height - 1 };

  // Candidate cells for plates/gates/anchors: not start, not goal, not
  // adjacent to start (keeps loop 1 clean).
  const taken = new Set<string>([`${start.x},${start.y}`, `${goal.x},${goal.y}`]);
  const candidates: { x: number; y: number }[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (taken.has(`${x},${y}`)) continue;
      if (dist(x, y, start.x, start.y) <= 1) continue;
      candidates.push({ x, y });
    }
  }

  const pick = (): { x: number; y: number } | null => {
    if (candidates.length === 0) return null;
    const idx = Math.floor(rng() * candidates.length);
    return candidates.splice(idx, 1)[0]!;
  };

  const plates: { id: string; at: { x: number; y: number } }[] = [];
  for (let p = 0; p < spec.plates; p++) {
    const c = pick();
    if (c) plates.push({ id: `p${p + 1}`, at: c });
  }

  // Wall-bit helpers for the articulation check below.
  const hasWall = (x: number, y: number, dir: number): boolean =>
    (cell(x, y) & (1 << dir)) !== 0;
  const openNeighbors = (x: number, y: number): { x: number; y: number }[] => {
    const out: { x: number; y: number }[] = [];
    if (!hasWall(x, y, 0) && y > 0) out.push({ x, y: y - 1 });
    if (!hasWall(x, y, 1) && x < width - 1) out.push({ x: x + 1, y });
    if (!hasWall(x, y, 2) && y < height - 1) out.push({ x, y: y + 1 });
    if (!hasWall(x, y, 3) && x > 0) out.push({ x: x - 1, y });
    return out;
  };

  /**
   * Whether the goal is reachable from start with `blocked` cells treated as
   * impassable. Gates and anchors are only placed on cells that pass this
   * check, so a closed gate or a frozen anchor can never seal the goal off —
   * every generated level is solvable in loop 1 by construction (the solver
   * still validates it, and the validator enforces it).
   */
  const goalReachable = (blocked: ReadonlySet<string>): boolean => {
    const seen = new Set<string>([`${start.x},${start.y}`]);
    const queue: { x: number; y: number }[] = [start];
    while (queue.length > 0) {
      const c = queue.shift()!;
      if (c.x === goal.x && c.y === goal.y) return true;
      for (const n of openNeighbors(c.x, c.y)) {
        const key = `${n.x},${n.y}`;
        if (blocked.has(key) || seen.has(key)) continue;
        seen.add(key);
        queue.push(n);
      }
    }
    return false;
  };

  // Cumulative blocker set: every cell that is impassable while its gate is
  // closed (gates) or permanently (anchors). Each new gate/anchor is only
  // placed when the goal stays reachable with ALL blockers in place, so the
  // combination can never seal the goal off.
  const blockers = new Set<string>();

  const gates: {
    id: string;
    at: { x: number; y: number };
    plates: string[];
    holdTicks: number;
  }[] = [];
  for (let g = 0; g < spec.gates; g++) {
    if (plates.length === 0) break;
    // Try candidates until one keeps the goal reachable alongside every
    // existing blocker. Deterministic: same RNG stream, same result. A
    // candidate that fails stays in the pool for later gates.
    let placed = false;
    while (candidates.length > 0 && !placed) {
      const idx = Math.floor(rng() * candidates.length);
      const c = candidates[idx]!;
      const probe = new Set(blockers);
      probe.add(`${c.x},${c.y}`);
      if (!goalReachable(probe)) continue;
      candidates.splice(idx, 1);
      blockers.add(`${c.x},${c.y}`);
      const linked: string[] = [];
      for (const p of plates) {
        if (rng() < 0.7) linked.push(p.id);
      }
      if (linked.length === 0) linked.push(plates[0]!.id);
      gates.push({ id: `g${g + 1}`, at: c, plates: linked, holdTicks: spec.holdTicks });
      placed = true;
    }
    if (!placed) break;
  }

  const anchors: { at: { x: number; y: number } }[] = [];
  for (let a = 0; a < spec.anchors; a++) {
    // Anchors are permanent walls: only place one where the goal stays
    // reachable alongside every existing blocker.
    while (candidates.length > 0) {
      const idx = Math.floor(rng() * candidates.length);
      const c = candidates[idx]!;
      const probe = new Set(blockers);
      probe.add(`${c.x},${c.y}`);
      if (!goalReachable(probe)) continue;
      candidates.splice(idx, 1);
      blockers.add(`${c.x},${c.y}`);
      anchors.push({ at: c });
      break;
    }
  }

  return loadLevel({
    id: `gen-${String(index + 1).padStart(2, '0')}`,
    name: `Generated ${index + 1}`,
    width,
    height,
    walls: Array.from(maze.cells),
    start,
    goal,
    plates,
    gates,
    anchors,
    loopBudget: spec.loopBudget,
    par: spec.par,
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

// Re-export wall bits for consumers that build levels by hand.
export { WALL_N, WALL_E, WALL_S, WALL_W };