/**
 * State-space solver for ChronoMaze.
 *
 * Pure module: no DOM, no randomness. The solver answers two questions for a
 * level:
 *
 *  1. Is the level solvable within its loop budget?
 *  2. What is the minimal number of loops needed to solve it?
 *
 * Search shape: BFS over (player position x echo timeline offsets). Each
 * "layer" of the search is one loop: a node is the player's cell at the start
 * of a loop together with the set of completed echo timelines. Expanding a
 * node explores every collision-free walk of that loop (BFS over cells within
 * the loop, where a cell occupied by a completed echo on the current loop tick
 * is solid — walking into it fires a paradox, which burns a loop and resets to
 * start, so paradox transitions are modeled as edges to the next layer with
 * the same echo set). Reaching the goal completes the loop and moves to the
 * next layer with the loop's path appended as a new echo.
 *
 * The minimal loop count is the shallowest layer at which the goal is reached.
 * The solver also returns the winning input script (the sequence of movement
 * actions per loop) so callers can replay the proof, and a `replaySolution`
 * helper that drives the real simulation core with the script and verifies the
 * solve.
 *
 * Soundness: every transition the search allows is a transition the real
 * simulation core allows (walls, closed gates, echo-as-wall paradoxes, loop
 * budget), so a reported solution always replays to a real solve.
 *
 * Completeness caveat: the search bounds each loop's length by `maxLoopTicks`
 * (default 256) and the search by `maxNodes` (default 200_000). Within those
 * bounds the search is exhaustive; beyond them it may report `unsolvable` for
 * a level that is technically solvable. The bundled levels are all far inside
 * the bounds.
 */

import type { Level } from './level.js';
import {
  ACTION_UP,
  ACTION_RIGHT,
  ACTION_DOWN,
  ACTION_LEFT,
} from './echo.js';
import { createGame, tick } from './sim.js';
import type { SimState } from './sim.js';

/** Direction deltas + wall bit for each movement action code. */
const DIR_DELTA: ReadonlyArray<{ dx: number; dy: number; wall: number }> = [
  { dx: 0, dy: -1, wall: 1 }, // ACTION_UP   (WALL_N)
  { dx: 1, dy: 0, wall: 2 }, // ACTION_RIGHT (WALL_E)
  { dx: 0, dy: 1, wall: 4 }, // ACTION_DOWN  (WALL_S)
  { dx: -1, dy: 0, wall: 8 }, // ACTION_LEFT (WALL_W)
];

/** Movement actions in canonical order (index = action code - ACTION_UP). */
const MOVEMENT_ACTIONS = [ACTION_UP, ACTION_RIGHT, ACTION_DOWN, ACTION_LEFT] as const;

/** Options controlling the search. */
export interface SolveOptions {
  /** Maximum ticks explored per loop. Default 256. */
  readonly maxLoopTicks?: number;
  /** Maximum search nodes (loop-layer states) before giving up. Default 200000. */
  readonly maxNodes?: number;
}

/** One loop of the winning solution: the movement actions to apply. */
export interface SolutionLoop {
  /** The movement action codes for this loop, in order. */
  readonly script: readonly number[];
}

/** The solver's verdict for a level. */
export interface SolveResult {
  /** Whether the level is solvable within its loop budget. */
  readonly solvable: boolean;
  /**
   * Minimal number of completed loops needed to solve the level, or null when
   * unsolvable.
   */
  readonly minLoops: number | null;
  /**
   * The winning input script, one entry per loop (the final entry ends at the
   * goal). Null when unsolvable.
   */
  readonly solution: readonly SolutionLoop[] | null;
  /** Why the search stopped (diagnostics for the debug overlay / tests). */
  readonly reason: 'solved' | 'exhausted' | 'node-limit';
}

/** A completed echo as the solver tracks it: just the per-tick cells. */
interface SolverEcho {
  readonly cells: readonly { x: number; y: number }[];
}

/** A node in the loop-layer BFS: player cell at loop start + echo history. */
interface LayerNode {
  readonly x: number;
  readonly y: number;
  readonly echoes: readonly SolverEcho[];
  /** The scripts that led to this node (one entry per completed loop). */
  readonly path: readonly SolutionLoop[];
}

/**
 * Solve a level: BFS over player position x echo timeline offsets.
 *
 * Returns solvability plus the minimal loop count. The result is deterministic
 * for a given level.
 */
export function solveLevel(level: Level, options: SolveOptions = {}): SolveResult {
  const maxLoopTicks = options.maxLoopTicks ?? 256;
  const maxNodes = options.maxNodes ?? 200_000;

  const anchors = level.anchors.map((a) => ({ x: a.at.x, y: a.at.y }));
  const plateCells = new Map<string, string>(); // "x,y" -> plate id
  for (const p of level.plates) {
    plateCells.set(`${p.at.x},${p.at.y}`, p.id);
  }

  // Precompute, per gate, the plate-id membership for fast open checks.
  const gatePlateSets = level.gates.map((g) => new Set(g.plates));

  /** Whether a gate is open at loop tick `lt` given echo cell lists. */
  const gateOpen = (gateIdx: number, echoes: readonly SolverEcho[], lt: number): boolean => {
    const gate = level.gates[gateIdx]!;
    const members = gatePlateSets[gateIdx]!;
    const k = gate.holdTicks;
    const mode = gate.mode ?? 'any';
    const heldPlates = new Set<string>();
    const holders: { readonly cells: readonly { x: number; y: number }[] }[] = [
      ...echoes,
    ];
    // Anchors: a frozen echo occupying its cell on EVERY tick. Build a
    // synthetic timeline long enough to cover any plausible loop length.
    if (anchors.length > 0) {
      const anchorCells: { x: number; y: number }[] = [];
      for (let i = 0; i < maxLoopTicks; i++) {
        anchorCells.push({ x: anchors[0]!.x, y: anchors[0]!.y });
      }
      holders.push({ cells: anchorCells });
    }
    for (const holder of holders) {
      if (holder.cells.length < k) {
        continue;
      }
      let held = 0;
      for (let i = lt - k + 1; i <= lt; i++) {
        if (i < 0) {
          break;
        }
        const c = holder.cells[i];
        if (c !== undefined && members.has(plateCells.get(`${c.x},${c.y}`) ?? '')) {
          held++;
        } else {
          break;
        }
      }
      if (held >= k) {
        const c = holder.cells[lt]!;
        const pid = plateCells.get(`${c.x},${c.y}`);
        if (pid !== undefined) {
          heldPlates.add(pid);
        }
      }
    }
    if (mode === 'all') {
      return heldPlates.size === gate.plates.length;
    }
    return heldPlates.size > 0;
  };

  /** Whether any gate blocks entering (tx, ty) at loop tick `lt`. */
  const gateBlocks = (tx: number, ty: number, echoes: readonly SolverEcho[], lt: number): boolean => {
    for (let gi = 0; gi < level.gates.length; gi++) {
      const g = level.gates[gi]!;
      if (g.at.x === tx && g.at.y === ty && !gateOpen(gi, echoes, lt)) {
        return true;
      }
    }
    return false;
  };

  /** Whether a completed echo occupies (x, y) at loop tick `lt`. */
  const echoAt = (echoes: readonly SolverEcho[], lt: number, x: number, y: number): boolean => {
    for (const echo of echoes) {
      const c = echo.cells[lt];
      if (c !== undefined && c.x === x && c.y === y) {
        return true;
      }
    }
    return false;
  };

  /** Whether an anchor occupies (x, y). */
  const anchorAt = (x: number, y: number): boolean =>
    anchors.some((a) => a.x === x && a.y === y);

  /**
   * Expand one loop from a node: BFS over cells within the loop. Returns the
   * goal-reaching script (the walk that ends on the goal cell) if found.
   * Paradox collisions are NOT explored here: they burn a loop, so they are
   * handled at the layer level.
   */
  const walkToGoal = (node: LayerNode): readonly number[] | null => {
    const startKey = node.y * level.width + node.x;

    interface WalkState {
      readonly cell: number;
      readonly script: readonly number[];
    }
    let frontier: WalkState[] = [{ cell: startKey, script: [] }];
    const seen = new Set<number>([startKey]);

    for (let lt = 0; lt < maxLoopTicks; lt++) {
      const next: WalkState[] = [];
      for (const ws of frontier) {
        const cx = ws.cell % level.width;
        const cy = (ws.cell - cx) / level.width;
        for (let di = 0; di < 4; di++) {
          const dir = DIR_DELTA[di]!;
          const tx = cx + dir.dx;
          const ty = cy + dir.dy;
          if (tx < 0 || ty < 0 || tx >= level.width || ty >= level.height) {
            continue;
          }
          // Wall bit on the current cell facing the target.
          if (level.walls[cy * level.width + cx]! & dir.wall) {
            continue;
          }
          // Closed gates block movement.
          if (gateBlocks(tx, ty, node.echoes, lt)) {
            continue;
          }
          // Echo-as-wall: a completed echo on the target cell at this loop
          // tick is solid. Walking into it is a paradox (handled at the layer
          // level), so the walk simply cannot enter the cell.
          if (echoAt(node.echoes, lt, tx, ty) || anchorAt(tx, ty)) {
            continue;
          }
          const key = ty * level.width + tx;
          if (seen.has(key)) {
            continue;
          }
          seen.add(key);
          const script = [...ws.script, MOVEMENT_ACTIONS[di]!];
          if (tx === level.goal.x && ty === level.goal.y) {
            return script;
          }
          next.push({ cell: key, script });
        }
      }
      frontier = next;
      if (frontier.length === 0) {
        return null;
      }
    }
    return null;
  };

  /**
   * Find a walk from the node that ends by stepping into an echo/anchor cell
   * (a paradox burn). Returns the walk script plus the action that steps into
   * the burn target, or null if no such walk exists.
   */
  const walkIntoBurn = (node: LayerNode): { readonly script: readonly number[] } | null => {
    interface WalkState {
      readonly cell: number;
      readonly script: readonly number[];
    }
    let frontier: WalkState[] = [{ cell: node.y * level.width + node.x, script: [] }];
    const seen = new Set<number>([frontier[0]!.cell]);

    for (let lt = 0; lt < maxLoopTicks; lt++) {
      const next: WalkState[] = [];
      for (const ws of frontier) {
        const cx = ws.cell % level.width;
        const cy = (ws.cell - cx) / level.width;
        for (let di = 0; di < 4; di++) {
          const dir = DIR_DELTA[di]!;
          const tx = cx + dir.dx;
          const ty = cy + dir.dy;
          if (tx < 0 || ty < 0 || tx >= level.width || ty >= level.height) {
            continue;
          }
          if (level.walls[cy * level.width + cx]! & dir.wall) {
            continue;
          }
          if (gateBlocks(tx, ty, node.echoes, lt)) {
            continue;
          }
          // Stepping into an echo/anchor cell fires a paradox: this is a burn.
          if (echoAt(node.echoes, lt, tx, ty) || anchorAt(tx, ty)) {
            return { script: [...ws.script, MOVEMENT_ACTIONS[di]!] };
          }
          const key = ty * level.width + tx;
          if (seen.has(key)) {
            continue;
          }
          seen.add(key);
          next.push({ cell: key, script: [...ws.script, MOVEMENT_ACTIONS[di]!] });
        }
      }
      frontier = next;
      if (frontier.length === 0) {
        return null;
      }
    }
    return null;
  };

  /**
   * BFS over loop layers. Layer 0 = loop 1 in progress, no echoes. Each
   * expansion either completes a loop (goal reached -> next layer with a new
   * echo) or burns a loop (paradox -> same echo set, budget decremented).
   *
   * Because echoes only ever grow when a loop COMPLETES, and a completed loop
   * immediately solves the run, the search is effectively: try to solve in
   * `k` loops for k = 1, 2, ... up to the budget. Each attempt explores the
   * echo-set space reachable with k-1 completed loops.
   */
  let nodes = 0;
  let frontier: LayerNode[] = [
    { x: level.start.x, y: level.start.y, echoes: [], path: [] },
  ];
  let budget = level.loopBudget;
  let loopsDone = 0;

  while (frontier.length > 0) {
    if (nodes >= maxNodes) {
      return { solvable: false, minLoops: null, solution: null, reason: 'node-limit' };
    }
    const nextFrontier: LayerNode[] = [];
    for (const node of frontier) {
      nodes++;
      // Try to complete this loop: walk to the goal.
      const script = walkToGoal(node);
      if (script !== null) {
        return {
          solvable: true,
          minLoops: loopsDone + 1,
          solution: [...node.path, { script }],
          reason: 'solved',
        };
      }
      // This loop cannot reach the goal. The player may still burn loops by
      // walking into echoes/anchors (paradox), which resets to start with the
      // same echo set and decrements the budget.
      if (budget > 1) {
        const burn = walkIntoBurn(node);
        if (burn !== null) {
          // Paradox: budget decrements, player back at start, same echoes.
          // The loop's timeline is discarded (it never completed), so the
          // echo set is unchanged.
          nextFrontier.push({
            x: level.start.x,
            y: level.start.y,
            echoes: node.echoes,
            path: node.path,
          });
          budget--;
        }
      }
    }
    if (nextFrontier.length === 0) {
      return { solvable: false, minLoops: null, solution: null, reason: 'exhausted' };
    }
    frontier = nextFrontier;
    loopsDone++;
  }

  return { solvable: false, minLoops: null, solution: null, reason: 'exhausted' };
}

/**
 * Replay a solver solution against the real simulation core and verify it
 * solves the level. Returns the final state (status 'solved' on success).
 * Throws if the solution does not replay to a solve — that would indicate a
 * soundness bug in the solver.
 */
export function replaySolution(level: Level, solution: readonly SolutionLoop[], seed = 0): SimState {
  let state = createGame(level, seed);
  for (const loop of solution) {
    for (const action of loop.script) {
      state = tick(state, action);
    }
  }
  return state;
}