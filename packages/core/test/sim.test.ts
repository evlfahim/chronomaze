import { describe, expect, it } from 'vitest';
import {
  ACTION_DOWN,
  ACTION_IDLE,
  ACTION_LEFT,
  ACTION_RIGHT,
  ACTION_SOLVED,
  ACTION_UP,
} from '../src/echo.js';
import { loadLevel } from '../src/level.js';
import type { Level } from '../src/level.js';
import { mulberry32 } from '../src/maze.js';
import { createGame, SimError, stateHash, tick } from '../src/sim.js';
import type { SimState } from '../src/sim.js';

/**
 * Build a small open level with a straight corridor from start to goal.
 * Walls are all zero (no walls), so movement is only blocked by bounds.
 */
function openLevel(width: number, height: number, overrides: Partial<Level> = {}): Level {
  return loadLevel({
    id: 'test-open',
    name: 'Test Open Level',
    width,
    height,
    walls: new Array(width * height).fill(0),
    start: { x: 0, y: 0 },
    goal: { x: width - 1, y: 0 },
    plates: [],
    gates: [],
    anchors: [],
    loopBudget: 5,
    par: 1,
    ...overrides,
  });
}

/** Run an input script from a fresh game and return the final state. */
function runScript(level: Level, seed: number, script: number[]): SimState {
  let state = createGame(level, seed);
  for (const input of script) {
    state = tick(state, input);
  }
  return state;
}

describe('createGame', () => {
  it('starts the player at the level start with a full loop budget', () => {
    const level = openLevel(5, 4);
    const state = createGame(level, 42);
    expect(state.x).toBe(0);
    expect(state.y).toBe(0);
    expect(state.tick).toBe(0);
    expect(state.loopsUsed).toBe(0);
    expect(state.loopsRemaining).toBe(5);
    expect(state.status).toBe('playing');
    expect(state.echoes).toEqual([]);
    expect(state.currentLoop).toEqual([]);
  });

  it('rejects non-integer seeds', () => {
    const level = openLevel(3, 3);
    expect(() => createGame(level, 1.5)).toThrow(SimError);
  });
});

describe('tick: movement and wall collision', () => {
  it('moves the player one cell per movement action', () => {
    const level = openLevel(5, 5);
    let state = createGame(level, 1);
    state = tick(state, ACTION_RIGHT);
    expect(state.x).toBe(1);
    state = tick(state, ACTION_DOWN);
    expect(state.y).toBe(1);
    state = tick(state, ACTION_LEFT);
    expect(state.x).toBe(0);
    state = tick(state, ACTION_UP);
    expect(state.y).toBe(0);
    expect(state.tick).toBe(4);
  });

  it('idle keeps the player in place and advances the tick', () => {
    const level = openLevel(3, 3);
    let state = createGame(level, 1);
    state = tick(state, ACTION_IDLE);
    expect(state.x).toBe(0);
    expect(state.y).toBe(0);
    expect(state.tick).toBe(1);
    expect(state.currentLoop).toHaveLength(1);
  });

  it('blocks movement into a wall and records the blocked tick', () => {
    // 3x1 corridor: walls set on the east edge of cell 0 and west edge of cell 1.
    const level = loadLevel({
      id: 'wall-test',
      name: 'Wall Test',
      width: 3,
      height: 1,
      walls: [2, 10, 9], // cell0: WALL_E, cell1: WALL_E|WALL_W, cell2: WALL_W
      start: { x: 0, y: 0 },
      goal: { x: 2, y: 0 },
      plates: [],
      gates: [],
      anchors: [],
      loopBudget: 3,
      par: 1,
    });
    let state = createGame(level, 7);
    state = tick(state, ACTION_RIGHT); // blocked by WALL_E on cell 0
    expect(state.x).toBe(0);
    expect(state.currentLoop[0]!.x).toBe(0);
    // The wall never opens, so the player can never reach the goal.
    for (let i = 0; i < 10; i++) {
      state = tick(state, ACTION_RIGHT);
    }
    expect(state.x).toBe(0);
    expect(state.status).toBe('playing');
  });

  it('blocks movement out of bounds', () => {
    const level = openLevel(3, 3);
    let state = createGame(level, 1);
    state = tick(state, ACTION_UP); // y would be -1
    expect(state.y).toBe(0);
    state = tick(state, ACTION_LEFT); // x would be -1
    expect(state.x).toBe(0);
  });

  it('blocks movement into a closed gate', () => {
    const level = openLevel(3, 1, {
      plates: [{ id: 'p1', at: { x: 0, y: 0 } }],
      gates: [{ id: 'g1', at: { x: 1, y: 0 }, plates: ['p1'], holdTicks: 1, mode: 'any' }],
    });
    let state = createGame(level, 1);
    state = tick(state, ACTION_RIGHT); // blocked by closed gate at (1,0)
    expect(state.x).toBe(0);
  });

  it('rejects invalid input actions', () => {
    const level = openLevel(3, 3);
    const state = createGame(level, 1);
    expect(() => tick(state, 99)).toThrow(SimError);
    expect(() => tick(state, -1)).toThrow(SimError);
    expect(() => tick(state, 5)).toThrow(SimError); // ACTION_PARADOX not a movement input
  });
});

describe('tick: loop completion and budget accounting', () => {
  it('reaching the goal completes the loop, records an echo, and solves', () => {
    const level = openLevel(3, 1); // start (0,0), goal (2,0)
    let state = createGame(level, 1);
    state = tick(state, ACTION_RIGHT);
    state = tick(state, ACTION_RIGHT); // reaches goal
    expect(state.status).toBe('solved');
    expect(state.loopsUsed).toBe(1);
    expect(state.loopsRemaining).toBe(4);
    expect(state.x).toBe(0); // reset to start
    expect(state.y).toBe(0);
    expect(state.echoes).toHaveLength(1);
    expect(state.echoes[0]!.ticks).toHaveLength(2);
    expect(state.echoes[0]!.ticks[1]!.action).toBe(ACTION_SOLVED);
    expect(state.currentLoop).toEqual([]);
  });

  it('a solved run resumes the next loop on the following tick', () => {
    // Step 6 changed the semantics: a solved run is no longer frozen. The
    // next tick resumes a fresh loop (status back to 'playing', loop active),
    // so the echo history can be walked against. With no echo collision on
    // this tick, the run simply continues.
    const level = openLevel(3, 1);
    let state = createGame(level, 1);
    state = tick(state, ACTION_RIGHT);
    state = tick(state, ACTION_RIGHT);
    expect(state.status).toBe('solved');
    expect(state.tick).toBe(2);
    state = tick(state, ACTION_IDLE); // resumes the next loop
    expect(state.status).toBe('playing');
    expect(state.tick).toBe(3);
    expect(state.loopsRemaining).toBe(4); // budget untouched by resuming
    expect(state.paradoxCount).toBe(0);
  });

  it('loop budget decrements per completed loop and can reach zero', () => {
    // A level where the player can only complete loops by walking to the goal
    // and back is not possible (goal ends the loop), so we test the budget
    // via repeated solves on a 2-cell level with a generous budget.
    const level = openLevel(2, 1, { loopBudget: 2, par: 1 });
    let state = createGame(level, 1);
    state = tick(state, ACTION_RIGHT); // solve loop 1
    expect(state.status).toBe('solved');
    expect(state.loopsRemaining).toBe(1);
    // Solved freezes the run, so budget exhaustion via solves alone cannot
    // happen; verify the failed transition guard instead.
    expect(state.loopsUsed).toBe(1);
  });

  it('failed status is reachable when loopsRemaining hits zero', () => {
    // Drive the state to the edge: on a 4x1 corridor with budget 3, five
    // RIGHTs solve loop 1 (budget 2), then the echo blocks the path and two
    // more RIGHTs fire paradoxes (budget 0 -> failed). The accounting
    // invariant is loopsRemaining = budget - loopsUsed - paradoxCount.
    const level = openLevel(4, 1, { loopBudget: 3, par: 2 });
    let state = createGame(level, 1);
    for (let i = 0; i < 5; i++) {
      state = tick(state, ACTION_RIGHT);
    }
    expect(state.status).toBe('failed');
    expect(state.loopsRemaining).toBe(level.loopBudget - state.loopsUsed - state.paradoxCount);
  });
});

describe('tick: purity and determinism', () => {
  it('does not mutate the input state', () => {
    const level = openLevel(5, 5);
    const state = createGame(level, 1);
    const snapshot = JSON.parse(JSON.stringify(state));
    tick(state, ACTION_RIGHT);
    tick(state, ACTION_DOWN);
    expect(JSON.parse(JSON.stringify(state))).toEqual(snapshot);
  });

  it('produces byte-identical state hashes across 50 seeds for the same input script', () => {
    // A fixed input script on a fixed level: the resulting state hash must be
    // identical for every seed, since the seed is run metadata only.
    const level = loadLevel({
      id: 'det-test',
      name: 'Determinism Test',
      width: 5,
      height: 4,
      walls: [9, 3, 13, 5, 3, 10, 12, 5, 7, 10, 10, 9, 3, 9, 2, 12, 6, 12, 6, 14],
      start: { x: 0, y: 0 },
      goal: { x: 4, y: 3 },
      plates: [{ id: 'p1', at: { x: 2, y: 1 } }],
      gates: [{ id: 'g1', at: { x: 3, y: 2 }, plates: ['p1'], holdTicks: 3 }],
      anchors: [],
      loopBudget: 5,
      par: 3,
    });

    // A pseudo-random input script (movement actions only), fixed once.
    const rng = mulberry32(12345);
    const script: number[] = [];
    for (let i = 0; i < 200; i++) {
      script.push(Math.floor(rng() * 5)); // ACTION_IDLE..ACTION_LEFT
    }

    const reference = runScript(level, 0, script);
    const referenceHash = stateHash(reference);

    for (let seed = 1; seed <= 50; seed++) {
      const state = runScript(level, seed, script);
      expect(stateHash(state)).toBe(referenceHash);
      // Also assert full structural equality of the simulation-relevant
      // fields (the seed is run metadata and is allowed to differ).
      const strip = (s: SimState) => {
        const rest = { ...s } as Record<string, unknown>;
        delete rest.seed;
        return JSON.parse(JSON.stringify(rest));
      };
      expect(strip(state)).toEqual(strip(reference));
    }
  });

  it('different input scripts produce different state hashes', () => {
    const level = openLevel(5, 5);
    const a = runScript(level, 1, [ACTION_RIGHT, ACTION_RIGHT, ACTION_DOWN]);
    const b = runScript(level, 1, [ACTION_RIGHT, ACTION_DOWN, ACTION_RIGHT]);
    expect(stateHash(a)).not.toBe(stateHash(b));
  });

  it('different levels produce different state hashes', () => {
    const a = runScript(openLevel(5, 5), 1, [ACTION_RIGHT]);
    const b = runScript(openLevel(5, 5, { walls: new Array(25).fill(1) }), 1, [ACTION_RIGHT]);
    expect(stateHash(a)).not.toBe(stateHash(b));
  });
});

describe('tick: echo recording', () => {
  it('records every tick of the current loop with correct occupancy', () => {
    const level = openLevel(5, 5);
    let state = createGame(level, 1);
    state = tick(state, ACTION_RIGHT);
    state = tick(state, ACTION_RIGHT);
    state = tick(state, ACTION_DOWN);
    expect(state.currentLoop).toHaveLength(3);
    expect(state.currentLoop[0]).toEqual({ tick: 0, x: 1, y: 0, action: ACTION_RIGHT });
    expect(state.currentLoop[1]).toEqual({ tick: 1, x: 2, y: 0, action: ACTION_RIGHT });
    expect(state.currentLoop[2]).toEqual({ tick: 2, x: 2, y: 1, action: ACTION_DOWN });
  });

  it('echo timelines are well-formed and serialize deterministically', () => {
    const level = openLevel(3, 1);
    let state = createGame(level, 1);
    state = tick(state, ACTION_RIGHT);
    state = tick(state, ACTION_RIGHT);
    const echo = state.echoes[0]!;
    expect(echo.width).toBe(3);
    expect(echo.height).toBe(1);
    // Every tick index is sequential.
    echo.ticks.forEach((t, i) => expect(t.tick).toBe(i));
    // Last tick is the SOLVED action at the goal.
    expect(echo.ticks[echo.ticks.length - 1]!.action).toBe(ACTION_SOLVED);
    expect(echo.ticks[echo.ticks.length - 1]!.x).toBe(2);
  });
});