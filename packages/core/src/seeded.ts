/**
 * Seed-driven level generation for ChronoMaze (step 21).
 *
 * This module is what makes the seed a real gameplay input instead of inert
 * metadata: `generateLevelFromSeed(seed)` derives the grid, walls, plate,
 * gate, and anchor placement from the seeded RNG, so distinct seeds yield
 * distinct mazes and the "daily maze" use case (rotate the seed per day)
 * actually works.
 *
 * The generation pipeline is shared with the bundled generated pack
 * (`generateLevel(index)` in generated.ts), which is simply
 * `generateLevelFromSeed(GENERATED_BASE_SEED + index)` with a difficulty
 * ramp — one code path, one behavior.
 *
 * Solvability is guaranteed by construction: gates and anchors are only
 * placed on cells that keep the goal reachable with every existing blocker
 * in place, so a closed gate or a frozen anchor can never seal the goal off.
 * The solver (`solveLevel`) still validates every generated level, and
 * `npm run validate:levels` enforces it across the whole pack.
 *
 * Pure module: no DOM, no randomness beyond the explicit seed.
 */

import { generateMaze, mulberry32 } from './maze.js';
import { loadLevel } from './level.js';
import type { Level } from './level.js';

/** Base seed for the bundled generated pack; level i uses baseSeed + i. */
export const GENERATED_BASE_SEED = 0xc401a00;

/** Options controlling seed-driven level generation. */
export interface SeededLevelOptions {
  /**
   * Difficulty band. 'auto' (default) picks a band from the seed so larger
   * seeds tend to produce larger mazes; explicit values pin the band.
   */
  readonly difficulty?: 'auto' | 'easy' | 'medium' | 'hard';
  /** Grid width (overrides the difficulty band). */
  readonly width?: number;
  /** Grid height (overrides the difficulty band). */
  readonly height?: number;
  /** Plate count (overrides the difficulty band). */
  readonly plates?: number;
  /** Gate count (overrides the difficulty band). */
  readonly gates?: number;
  /** Anchor count (overrides the difficulty band). */
  readonly anchors?: number;
  /** Consecutive ticks a plate must be held before a gate opens. */
  readonly holdTicks?: number;
  /** Loop budget (default: 4 + band budget). */
  readonly loopBudget?: number;
  /** Target loop count for a 3-star rating (default 1). */
  readonly par?: number;
  /** Level id (default `seeded-<seed36>`). */
  readonly id?: string;
  /** Level name (default `Seeded <seed36>`). */
  readonly name?: string;
}

/** The resolved difficulty spec for a band. */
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

/** Difficulty bands: grid size, plate count, gate count, anchor count. */
function bandSpec(band: 'easy' | 'medium' | 'hard'): GenSpec {
  if (band === 'easy') {
    return { width: 7, height: 7, plates: 1, gates: 1, anchors: 0, holdTicks: 2, par: 1, loopBudget: 4 };
  }
  if (band === 'medium') {
    return { width: 9, height: 7, plates: 2, gates: 1, anchors: 1, holdTicks: 3, par: 1, loopBudget: 5 };
  }
  return { width: 9, height: 9, plates: 2, gates: 2, anchors: 1, holdTicks: 3, par: 1, loopBudget: 6 };
}

/** Pick a difficulty band from the seed (deterministic). */
function bandForSeed(seed: number): 'easy' | 'medium' | 'hard' {
  const roll = mulberry32(seed ^ 0x9e3779b9)();
  if (roll < 0.4) return 'easy';
  if (roll < 0.75) return 'medium';
  return 'hard';
}

/** Manhattan distance helper. */
function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.abs(ax - bx) + Math.abs(ay - by);
}

/**
 * Generate a fully seeded level: grid, walls, plates, gates, and anchors are
 * all derived from the seed via the seeded RNG. The same seed (with the same
 * options) always produces the same level document; different seeds produce
 * different mazes.
 *
 * Throws RangeError for invalid seeds or dimensions.
 */
export function generateLevelFromSeed(seed: number, options: SeededLevelOptions = {}): Level {
  if (!Number.isInteger(seed)) {
    throw new RangeError(`seed must be an integer, got ${seed}`);
  }
  const band = options.difficulty ?? 'auto';
  const base = band === 'auto' ? bandSpec(bandForSeed(seed)) : bandSpec(band);
  const spec: GenSpec = {
    width: options.width ?? base.width,
    height: options.height ?? base.height,
    plates: options.plates ?? base.plates,
    gates: options.gates ?? base.gates,
    anchors: options.anchors ?? base.anchors,
    holdTicks: options.holdTicks ?? base.holdTicks,
    par: options.par ?? base.par,
    loopBudget: options.loopBudget ?? base.loopBudget,
  };
  if (!Number.isInteger(spec.width) || spec.width <= 0 || !Number.isInteger(spec.height) || spec.height <= 0) {
    throw new RangeError(`width/height must be positive integers, got ${spec.width}x${spec.height}`);
  }
  if (spec.width * spec.height < 4) {
    throw new RangeError(`grid must have at least 4 cells, got ${spec.width}x${spec.height}`);
  }

  const maze = generateMaze(spec.width, spec.height, seed, { braid: 0.3 });
  // A second, decorrelated stream for placement so wall carving and
  // decoration do not share RNG draws.
  const rng = mulberry32((seed ^ 0x51a5e) >>> 0);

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
   * every seeded level is solvable in loop 1 by construction (the solver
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

  const seed36 = (seed >>> 0).toString(36);
  return loadLevel({
    id: options.id ?? `seeded-${seed36}`,
    name: options.name ?? `Seeded ${seed36}`,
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