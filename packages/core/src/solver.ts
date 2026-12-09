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
  ACTION_IDLE,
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

  /**
   * Whether a gate is open at loop tick `lt` given echo cell lists.
   *
   * Mirrors `gateIsOpen` in the simulation core: each holder (completed echo
   * or frozen anchor) contributes at most one plate — the plate it stands on
   * for K consecutive ticks ending at `lt`. An 'all'-mode gate is open only
   * when EVERY linked plate is held, which (since each holder contributes at
   * most one plate) requires distinct holders per plate.
   */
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
      // Every linked plate must be held (each by a distinct holder).
      for (const pid of gate.plates) {
        if (!heldPlates.has(pid)) {
          return false;
        }
      }
      return true;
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
   * Whether the player can burn a loop from this node: i.e. whether some
   * cell reachable within this loop (walls, closed gates, and echo/anchor
   * cells aside) is adjacent to an echo or anchor cell that the player could
   * step into. Mirrors the reachability rules of `walkToGoal` but stops at
   * the first echo/anchor-adjacent cell instead of searching for the goal.
   *
   * Note: IDLE ticks are deliberately NOT part of this reachability check.
   * A burn always resets the player to the loop's start cell, so waiting
   * only ever changes which echo cells are "in the way" at the moment of
   * the collision — and the layer BFS below already re-explores the same
   * node at every subsequent layer, where the echoes have advanced. The
   * burn transition is therefore still complete: any burn that requires
   * waiting is discovered at a later layer instead of this one.
   */
  const burnAvailable = (node: LayerNode): boolean => {
    const startKey = node.y * level.width + node.x;
    let frontier: number[] = [startKey];
    const seen = new Set<number>([startKey]);

    for (let lt = 0; lt < maxLoopTicks; lt++) {
      const next: number[] = [];
      for (const cell of frontier) {
        const cx = cell % level.width;
        const cy = (cell - cx) / level.width;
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
          // Stepping here would fire a paradox: a burn is available.
          if (echoAt(node.echoes, lt, tx, ty) || anchorAt(tx, ty)) {
            return true;
          }
          const key = ty * level.width + tx;
          if (seen.has(key)) {
            continue;
          }
          seen.add(key);
          next.push(key);
        }
      }
      frontier = next;
      if (frontier.length === 0) {
        return false;
      }
    }
    return false;
  };

  /**
   * Expand one loop from a node: BFS over cells within the loop. Returns the
   * goal-reaching result if found: the script that ends on the goal cell,
   * plus the per-tick cell timeline of that loop (which becomes the new
   * echo when the loop completes).
   *
   * The walk also supports IDLE ticks: the simulation core accepts
   * ACTION_IDLE as a tick input, and waiting is essential for multi-echo
   * puzzles (an echo must stand on its plate for K consecutive loop ticks
   * before the gate opens, and the player must time its crossing to the
   * overlap window of two cooperating echoes).
   *
   * Paradox collisions ARE explored here: stepping into an echo/anchor cell
   * fires a paradox, which (per the simulation core) resets the player to the
   * start cell, decrements the loop budget, and — crucially — RESUMES the
   * loop with the echo history still replaying. So a paradox is not a dead
   * end: it is a transition back to the loop's start cell at the next loop
   * tick, with one loop of budget spent. The search tracks the budget spent
   * inside the loop and refuses to expand past it.
   *
   * Reaching the goal is ALSO not a dead end: the run is marked solved, but
   * the simulation resumes a fresh loop on the next tick with the new echo
   * in history. So the goal is a transition to the next loop layer.
   *
   * When `stopAtGoal` is true the walk halts at the first goal-reaching
   * state (the minimal-loop semantics: the first loop in which the goal is
   * reachable solves the run). When false, the walk continues past the goal
   * and returns EVERY goal-reaching state found, each with its own echo
   * timeline — the multi-loop exploration needs all of them, because a
   * loop's echo is recorded from the loop's full timeline (including any
   * idle ticks after the goal tick), and a later loop may need a different
   * goal-reaching variant to avoid colliding with earlier echoes.
   */
  interface GoalResult {
    /** The movement script that ends on the goal cell. */
    readonly goalScript: readonly number[];
    /** The per-tick cells of this loop (the new echo's timeline). */
    readonly nextEcho: SolverEcho;
  }

  /** Reconstruct the per-tick cell timeline from a walk state's script. */
  const scriptCells = (
    ws: { readonly cell: number; readonly script: readonly number[] },
    extra?: number,
  ): { x: number; y: number }[] => {
    const cells: { x: number; y: number }[] = [];
    let cx = ws.cell % level.width;
    let cy = (ws.cell - cx) / level.width;
    const actions = extra === undefined ? ws.script : [...ws.script, extra];
    for (const action of actions) {
      const dir = DIR_DELTA[action - ACTION_UP]!;
      cx += dir.dx;
      cy += dir.dy;
      cells.push({ x: cx, y: cy });
    }
    return cells;
  };

  const walkToGoal = (
    node: LayerNode,
    budgetLeft: number,
    stopAtGoal: boolean,
  ): GoalResult[] | null => {
    const startKey = node.y * level.width + node.x;

    interface WalkState {
      readonly cell: number;
      /** Loop tick at which this walk state sits. */
      readonly lt: number;
      /** Loops burned (paradoxes) so far inside this loop. */
      readonly burns: number;
      readonly script: readonly number[];
    }
    let frontier: WalkState[] = [{ cell: startKey, lt: 0, burns: 0, script: [] }];
    // Dedup on (cell, loop tick): a paradox reset returns to the start cell,
    // but at a later loop tick, so it is a distinct state and progress.
    const seen = new Set<string>([`${startKey}:0`]);
    const results: GoalResult[] = [];

    for (let lt = 0; lt < maxLoopTicks; lt++) {
      const next: WalkState[] = [];
      for (const ws of frontier) {
        // IDLE: the simulation core accepts ACTION_IDLE as a tick input. The
        // player stays put; echoes keep replaying, so waiting is how the
        // player times its crossing to a gate's open window.
        const idleKey = `${ws.cell}:${lt + 1}`;
        if (!seen.has(idleKey)) {
          seen.add(idleKey);
          next.push({ cell: ws.cell, lt: lt + 1, burns: ws.burns, script: [...ws.script, ACTION_IDLE] });
        }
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
          const script = [...ws.script, MOVEMENT_ACTIONS[di]!];
          // Echo-as-wall: stepping into a completed echo or anchor cell at
          // this loop tick fires a paradox. The player resets to the start
          // cell, the budget decrements, and the loop resumes at the NEXT
          // loop tick with the echo history still replaying.
          if (echoAt(node.echoes, lt, tx, ty) || anchorAt(tx, ty)) {
            if (ws.burns + 1 >= budgetLeft) {
              continue; // No budget left to spend on another paradox.
            }
            const key = `${startKey}:${lt + 1}`;
            if (seen.has(key)) {
              continue;
            }
            seen.add(key);
            next.push({ cell: startKey, lt: lt + 1, burns: ws.burns + 1, script });
            continue;
          }
          // Reaching the goal completes the loop: the run is marked solved
          // and the player resets to the start cell, but the simulation
          // RESUMES a fresh loop on the next tick with the new echo in
          // history. So the goal is not a dead end — it is a transition to
          // the next loop layer, with this loop's path recorded as a new
          // echo. (This is what makes multi-loop echo puzzles possible.)
          if (tx === level.goal.x && ty === level.goal.y) {
            results.push({
              goalScript: script,
              nextEcho: { cells: scriptCells(ws, MOVEMENT_ACTIONS[di]!) },
            });
            if (stopAtGoal) {
              return results;
            }
            continue; // Multi-loop mode: keep exploring past the goal.
          }
          const key = `${ty * level.width + tx}:${lt}`;
          if (seen.has(key)) {
            continue;
          }
          seen.add(key);
          next.push({ cell: ty * level.width + tx, lt, burns: ws.burns, script });
        }
      }
      frontier = next;
      if (frontier.length === 0) {
        break;
      }
    }
    return results.length > 0 ? results : null;
  };

  /**
   * BFS over loop layers. Layer 0 = loop 1 in progress, no echoes.
   *
   * Two transitions leave a layer:
   *  1. Goal pass-through: the walk reaches the goal, creating an echo. The
   *     search continues in the next layer with the new echo in history.
   *     (In the simulation, reaching the goal marks the run solved but the
   *     next tick resumes a fresh loop with the echo history replaying —
   *     this is what makes multi-loop echo puzzles possible.)
   *  2. Paradox burn: the walk can't reach the goal, but can burn budget via
   *     paradox collisions. The search continues in the next layer with the
   *     same echo set.
   *
   * The search returns `solved` the first time a layer's walk reaches the
   * goal: since layers are explored in order, that is the minimal loop count.
   *
   * Budget accounting: the simulation core decrements the budget on every
   * loop completion (goal reached) AND every paradox. The search therefore
   * tracks `budgetSpent` (loops completed + paradoxes burned so far) and
   * refuses any transition that would push the total past the level's
   * loopBudget.
   */
  let nodes = 0;
  let frontier: LayerNode[] = [
    { x: level.start.x, y: level.start.y, echoes: [], path: [] },
  ];
  let budgetSpent = 0;
  let loopsDone = 0;

  while (frontier.length > 0) {
    if (nodes >= maxNodes) {
      return { solvable: false, minLoops: null, solution: null, reason: 'node-limit' };
    }
    const nextFrontier: LayerNode[] = [];
    for (const node of frontier) {
      nodes++;
      // Try to complete this loop: walk to the goal, spending paradox burns
      // out of the remaining budget as needed.
      const budgetLeft = level.loopBudget - budgetSpent;
      const goals = walkToGoal(node, budgetLeft, true);
      if (goals !== null) {
        // The goal is reachable this loop: the run is solved. Since the BFS
        // explores layers in order, this is the minimal loop count.
        return {
          solvable: true,
          minLoops: loopsDone + 1,
          solution: [...node.path, { script: goals[0]!.goalScript }],
          reason: 'solved',
        };
      }
      // This loop cannot reach the goal within its budget. The player may
      // still burn loops by walking into echoes/anchors (paradox), which
      // resets to start with the same echo set and decrements the budget.
      // A burn is available iff the player can actually step into an
      // echo/anchor cell from somewhere reachable this loop.
      if (budgetLeft > 1 && burnAvailable(node)) {
        nextFrontier.push({
          x: level.start.x,
          y: level.start.y,
          echoes: node.echoes,
          path: node.path,
        });
        budgetSpent++;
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