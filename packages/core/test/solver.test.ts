import { describe, expect, it } from 'vitest';
import {
  ACTION_DOWN,
  ACTION_LEFT,
  ACTION_RIGHT,
  ACTION_UP,
} from '../src/echo.js';
import { loadLevel } from '../src/level.js';
import type { Level } from '../src/level.js';
import { replaySolution, solveLevel } from '../src/solver.js';

/**
 * Step 9 tests: state-space solver.
 *
 * The solver answers two questions for a level:
 *  1. Is the level solvable within its loop budget?
 *  2. What is the minimal number of loops needed to solve it?
 *
 * Key insight about the simulation's loop lifecycle: a loop only completes
 * when the goal is reached, and an echo is only created when the loop
 * completes. Therefore, if a path to the goal exists in loop 1 (avoiding
 * walls, closed gates, echoes, and anchors), the puzzle is solvable in 1
 * loop. If no such path exists, the puzzle is unsolvable (chicken-and-egg:
 * the gate requires an echo, the echo requires a completed loop, the loop
 * requires reaching the goal).
 *
 * These tests verify:
 *  - Three bundled puzzles are solved correctly (all 1-loop).
 *  - A deliberately unsolvable level is flagged as unsolvable.
 *  - The solver's solution replays to a real solve via replaySolution.
 *  - The solver is deterministic (same result across multiple calls).
 *  - The solver does not mutate the level.
 */

// ---------------------------------------------------------------------------
// Puzzle 1: trivial 1-loop solve (open corridor, no gates)
// ---------------------------------------------------------------------------
function puzzle1(): Level {
  return loadLevel({
    id: 'solver-p1',
    name: 'Solver Puzzle 1',
    width: 3,
    height: 1,
    walls: [0, 0, 0],
    start: { x: 0, y: 0 },
    goal: { x: 2, y: 0 },
    plates: [],
    gates: [],
    anchors: [],
    loopBudget: 3,
    par: 1,
  });
}

// ---------------------------------------------------------------------------
// Puzzle 2: gate blocks direct path, but detour exists (1-loop)
// ---------------------------------------------------------------------------
// Geometry (5x2, no walls):
//   row 0: start(0,0) (1,0) (2,0) [gate(3,0)] goal(4,0)
//   row 1: (0,1) [plate(1,1)] (2,1) (3,1) (4,1)
// The gate at (3,0) blocks the direct corridor, but the player can reach
// the goal via row 1 in loop 1. The gate is not required.
function puzzle2(): Level {
  return loadLevel({
    id: 'solver-p2',
    name: 'Solver Puzzle 2',
    width: 5,
    height: 2,
    walls: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    start: { x: 0, y: 0 },
    goal: { x: 4, y: 0 },
    plates: [{ id: 'p1', at: { x: 1, y: 1 } }],
    gates: [{ id: 'g1', at: { x: 3, y: 0 }, plates: ['p1'], holdTicks: 2 }],
    anchors: [],
    loopBudget: 5,
    par: 1,
  });
}

// ---------------------------------------------------------------------------
// Puzzle 3: multiple gates, but a path exists (1-loop)
// ---------------------------------------------------------------------------
// Geometry (6x2, no walls):
//   row 0: start(0,0) (1,0) [g1(2,0)] (3,0) [g2(4,0)] goal(5,0)
//   row 1: (0,1) [p1(1,1)] (2,1) [p2(3,1)] (4,1) (5,1)
// Two gates block the direct corridor, but the player can reach the goal
// via row 1 in loop 1. The gates are not required.
function puzzle3(): Level {
  return loadLevel({
    id: 'solver-p3',
    name: 'Solver Puzzle 3',
    width: 6,
    height: 2,
    walls: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    start: { x: 0, y: 0 },
    goal: { x: 5, y: 0 },
    plates: [
      { id: 'p1', at: { x: 1, y: 1 } },
      { id: 'p2', at: { x: 3, y: 1 } },
    ],
    gates: [
      { id: 'g1', at: { x: 2, y: 0 }, plates: ['p1'], holdTicks: 2 },
      { id: 'g2', at: { x: 4, y: 0 }, plates: ['p2'], holdTicks: 2 },
    ],
    anchors: [],
    loopBudget: 5,
    par: 1,
  });
}

// ---------------------------------------------------------------------------
// Puzzle 4: deliberately unsolvable (anchor seals the only corridor)
// ---------------------------------------------------------------------------
function puzzle4(): Level {
  // 5x1 corridor with an anchor at (2,0) blocking the only path.
  return loadLevel({
    id: 'solver-p4',
    name: 'Solver Puzzle 4 (Unsolvable)',
    width: 5,
    height: 1,
    walls: [5, 5, 5, 5, 5], // N+S walls on every cell: pure corridor
    start: { x: 0, y: 0 },
    goal: { x: 4, y: 0 },
    plates: [],
    gates: [],
    anchors: [{ at: { x: 2, y: 0 } }],
    loopBudget: 3,
    par: 1,
  });
}

describe('solver: three bundled puzzles are solved correctly', () => {
  it('puzzle 1: trivial 1-loop solve', () => {
    const level = puzzle1();
    const result = solveLevel(level);
    expect(result.solvable).toBe(true);
    expect(result.minLoops).toBe(1);
    expect(result.reason).toBe('solved');
    expect(result.solution).not.toBeNull();
    expect(result.solution).toHaveLength(1);
    // The solution must replay to a real solve.
    const finalState = replaySolution(level, result.solution!);
    expect(finalState.status).toBe('solved');
    expect(finalState.loopsUsed).toBe(1);
  });

  it('puzzle 2: gate + detour (1-loop)', () => {
    const level = puzzle2();
    const result = solveLevel(level);
    expect(result.solvable).toBe(true);
    expect(result.minLoops).toBe(1);
    expect(result.reason).toBe('solved');
    expect(result.solution).not.toBeNull();
    expect(result.solution).toHaveLength(1);
    // The solution must replay to a real solve.
    const finalState = replaySolution(level, result.solution!);
    expect(finalState.status).toBe('solved');
    expect(finalState.loopsUsed).toBe(1);
  });

  it('puzzle 3: multiple gates, path exists (1-loop)', () => {
    const level = puzzle3();
    const result = solveLevel(level);
    expect(result.solvable).toBe(true);
    expect(result.minLoops).toBe(1);
    expect(result.reason).toBe('solved');
    expect(result.solution).not.toBeNull();
    expect(result.solution).toHaveLength(1);
    // The solution must replay to a real solve.
    const finalState = replaySolution(level, result.solution!);
    expect(finalState.status).toBe('solved');
    expect(finalState.loopsUsed).toBe(1);
  });
});

describe('solver: unsolvable level is correctly flagged', () => {
  it('puzzle 4: anchor seals the only corridor', () => {
    const level = puzzle4();
    const result = solveLevel(level);
    expect(result.solvable).toBe(false);
    expect(result.minLoops).toBeNull();
    expect(result.solution).toBeNull();
    expect(result.reason).toBe('exhausted');
  });
});

describe('solver: determinism', () => {
  it('the same level always produces the same result', () => {
    const level = puzzle2();
    const a = solveLevel(level);
    const b = solveLevel(level);
    expect(a.solvable).toBe(b.solvable);
    expect(a.minLoops).toBe(b.minLoops);
    expect(a.reason).toBe(b.reason);
    // Solutions may differ in path but both must replay to a solve.
    if (a.solution && b.solution) {
      const sa = replaySolution(level, a.solution);
      const sb = replaySolution(level, b.solution);
      expect(sa.status).toBe('solved');
      expect(sb.status).toBe('solved');
    }
  });

  it('the solver does not mutate the level', () => {
    const level = puzzle3();
    const snapshot = JSON.parse(JSON.stringify(level));
    solveLevel(level);
    expect(JSON.parse(JSON.stringify(level))).toEqual(snapshot);
  });
});

describe('solver: replaySolution soundness', () => {
  it('replaySolution does not crash on a wrong script', () => {
    const level = puzzle1();
    // A deliberately wrong script: move left (blocked by wall) then right.
    const badSolution = [{ script: [ACTION_LEFT, ACTION_RIGHT, ACTION_RIGHT] }];
    // replaySolution should still produce a state; if the script is wrong
    // the status won't be 'solved'. We verify the solver's own solution
    // always replays correctly (tested above), and that a bad script does
    // not crash.
    const state = replaySolution(level, badSolution);
    // The player may or may not reach the goal depending on the script;
    // the key invariant is that replaySolution does not throw.
    expect(state).toBeDefined();
  });

  it('the solver solution for puzzle 1 is a valid movement script', () => {
    const level = puzzle1();
    const result = solveLevel(level);
    expect(result.solution).not.toBeNull();
    const script = result.solution![0]!.script;
    // Every action must be a movement action (UP/RIGHT/DOWN/LEFT).
    for (const action of script) {
      expect([ACTION_UP, ACTION_RIGHT, ACTION_DOWN, ACTION_LEFT]).toContain(action);
    }
    // The script length should be at least 2 (from (0,0) to (2,0)).
    expect(script.length).toBeGreaterThanOrEqual(2);
  });
});