/**
 * Step 24 verification: serializeState / restoreState capture the COMPLETE
 * simulation state, and a round-trip produces a byte-identical state hash.
 *
 * The snapshot must carry every gameplay-relevant field: the tick counter,
 * player position, loop budget (loopsUsed / loopsRemaining), lifecycle
 * status, last action, completed echo timelines, the loop currently in
 * progress, the loop start tick / active flag, and the paradox counter.
 * Anchor freezes live in the embedded level document, and gate open/closed
 * state is a pure function of (level, echoes, loopStartTick, tick), so the
 * restored state must also agree on gate state and keep ticking in lockstep
 * with the original.
 */

import { describe, expect, it } from 'vitest';
import {
  ACTION_DOWN,
  ACTION_IDLE,
  ACTION_LEFT,
  ACTION_RIGHT,
  ACTION_UP,
} from '../src/echo.js';
import { loadLevel } from '../src/level.js';
import type { Level } from '../src/level.js';
import {
  createGame,
  gateIsOpen,
  isGateOpen,
  restoreState,
  serializeState,
  stateHash,
  tick,
} from '../src/sim.js';
import type { SimState } from '../src/sim.js';

/**
 * A 5x3 level with a plate/gate puzzle:
 *
 *   start (0,1) -> corridor east; the gate at (3,1) blocks the goal (4,1).
 *   Plate 'p1' sits at (1,0), reachable from the corridor.
 *
 * Loop 1: stand on the plate for K ticks so the echo holds the gate open,
 * then reach the goal. Loop 2: the recorded echo replays and the gate opens
 * again while it stands on the plate.
 */
function gateLevel(): Level {
  return loadLevel({
    id: 'serialize-test',
    name: 'Serialize Round-Trip',
    width: 5,
    height: 3,
    walls: new Array(5 * 3).fill(0),
    start: { x: 0, y: 1 },
    goal: { x: 4, y: 1 },
    plates: [{ id: 'p1', at: { x: 1, y: 0 } }],
    gates: [{ id: 'g1', at: { x: 3, y: 1 }, plates: ['p1'], holdTicks: 3, mode: 'any' }],
    anchors: [],
    loopBudget: 4,
    par: 2,
  });
}

/**
 * Solve loop 1 of `gateLevel`: UP onto the plate, hold it for 4 consecutive
 * ticks (streak >= holdTicks 3), then DOWN and east through the corridor.
 * The gate at (3,1) is open while the echo's trailing plate streak reaches 3,
 * so the player walks through it. Returns the solved state (echo recorded).
 */
function solveGateLoop1(level: Level, seed: number): SimState {
  let state = createGame(level, seed);
  state = tick(state, ACTION_UP); // t0: (0,0)
  state = tick(state, ACTION_RIGHT); // t1: (1,0) plate
  state = tick(state, ACTION_IDLE); // t2: plate
  state = tick(state, ACTION_IDLE); // t3: plate
  state = tick(state, ACTION_IDLE); // t4: plate (streak t1..t4 = 4 >= 3)
  state = tick(state, ACTION_DOWN); // t5: (1,1)
  state = tick(state, ACTION_RIGHT); // t6: (2,1)
  state = tick(state, ACTION_RIGHT); // t7: (3,1) through the open gate
  state = tick(state, ACTION_RIGHT); // t8: (4,1) goal -> solved
  return state;
}

/**
 * A tiny 3x2 level for anchor scenarios: start (0,0), goal (2,1), and an
 * anchor at (1,1) that freezes permanently as a wall. The player must route
 * around it: RIGHT, RIGHT, DOWN, DOWN, LEFT.
 */
function anchorLevel(): Level {
  return loadLevel({
    id: 'serialize-anchor',
    name: 'Serialize Anchor',
    width: 3,
    height: 2,
    walls: new Array(3 * 2).fill(0),
    start: { x: 0, y: 0 },
    goal: { x: 2, y: 1 },
    plates: [],
    gates: [],
    anchors: [{ at: { x: 1, y: 1 } }],
    loopBudget: 3,
    par: 1,
  });
}

/** Drive a script through the sim and return the final state. */
function runScript(level: Level, seed: number, script: readonly number[]): SimState {
  let state = createGame(level, seed);
  for (const input of script) {
    state = tick(state, input);
  }
  return state;
}

/**
 * Assert two states are byte-identical: same hash, same field-by-field
 * equality, and identical gate states for every gate.
 */
function expectIdentical(a: SimState, b: SimState): void {
  expect(stateHash(b)).toBe(stateHash(a));
  expect(b.tick).toBe(a.tick);
  expect(b.x).toBe(a.x);
  expect(b.y).toBe(a.y);
  expect(b.loopsUsed).toBe(a.loopsUsed);
  expect(b.loopsRemaining).toBe(a.loopsRemaining);
  expect(b.status).toBe(a.status);
  expect(b.lastAction).toBe(a.lastAction);
  expect(b.loopStartTick).toBe(a.loopStartTick);
  expect(b.loopActive).toBe(a.loopActive);
  expect(b.paradoxCount).toBe(a.paradoxCount);
  expect(b.echoes.length).toBe(a.echoes.length);
  expect(b.currentLoop.length).toBe(a.currentLoop.length);
  for (const gate of a.level.gates) {
    expect(isGateOpen(b, gate.id)).toBe(isGateOpen(a, gate.id));
    expect(
      gateIsOpen(b.level, b.echoes, b.loopStartTick, b.tick, gate),
    ).toBe(gateIsOpen(a.level, a.echoes, a.loopStartTick, a.tick, gate));
  }
}

describe('serializeState / restoreState round-trip (step 24)', () => {
  it('round-trips a mid-run state byte-identically (tick, position, budget, echoes)', () => {
    const level = gateLevel();
    // Solve loop 1 (plate hold + gate passage), then start loop 2 and stop
    // mid-loop so the snapshot carries an echo AND a partial current loop.
    let state = solveGateLoop1(level, 11);
    expect(state.status).toBe('solved');
    expect(state.echoes.length).toBe(1);
    state = tick(state, ACTION_IDLE); // loop 2 tick 0
    state = tick(state, ACTION_RIGHT); // loop 2 tick 1

    const snapshot = serializeState(state);
    const restored = restoreState(snapshot);
    expectIdentical(state, restored);
  });

  it('round-trips a state mid-loop with a partially recorded current loop', () => {
    const level = gateLevel();
    // Stop mid-loop: the current loop has ticks recorded but no echo yet.
    const state = runScript(level, 3, [ACTION_UP, ACTION_RIGHT, ACTION_IDLE]);
    expect(state.status).toBe('playing');
    expect(state.echoes.length).toBe(0);
    expect(state.currentLoop.length).toBe(3);

    const restored = restoreState(serializeState(state));
    expectIdentical(state, restored);
    expect(restored.currentLoop).toEqual(state.currentLoop);
  });

  it('round-trips a paradox state (budget decremented, paradox tick recorded)', () => {
    const level = gateLevel();
    // Solve loop 1, then on loop 2 walk straight back into the replaying
    // echo's tick-0 cell (0,0): paradox fires, budget decrements.
    let state = solveGateLoop1(level, 5);
    state = tick(state, ACTION_UP); // loop 2 tick 0: target (0,0), echo t0 => paradox
    expect(state.paradoxCount).toBe(1);
    expect(state.loopsRemaining).toBe(level.loopBudget - 1);
    expect(state.status).toBe('playing');

    const restored = restoreState(serializeState(state));
    expectIdentical(state, restored);
    expect(restored.paradoxCount).toBe(state.paradoxCount);
  });

  it('round-trips a state with anchor freezes (anchors live in the level document)', () => {
    const level = anchorLevel();
    // Route around the anchor at (1,1): RIGHT, RIGHT, DOWN, DOWN, LEFT.
    const state = runScript(level, 9, [
      ACTION_RIGHT,
      ACTION_RIGHT,
      ACTION_DOWN,
      ACTION_DOWN,
      ACTION_LEFT,
    ]);
    expect(state.status).toBe('solved');
    expect(state.echoes.length).toBe(1);

    const restored = restoreState(serializeState(state));
    expectIdentical(state, restored);
    // The anchor is still a permanent obstacle in the restored level.
    expect(restored.level.anchors.length).toBe(1);
    expect(restored.level.anchors[0]!.at).toEqual({ x: 1, y: 1 });
  });

  it('keeps ticking in lockstep: restored state + same script hashes identically', () => {
    const level = gateLevel();
    const mid = solveGateLoop1(level, 21);
    const suffix = [ACTION_IDLE, ACTION_RIGHT, ACTION_RIGHT, ACTION_RIGHT, ACTION_IDLE];

    const restored = restoreState(serializeState(mid));
    let a = mid;
    let b = restored;
    for (const input of suffix) {
      a = tick(a, input);
      b = tick(b, input);
      expect(stateHash(b)).toBe(stateHash(a));
    }
    expectIdentical(a, b);
  });

  it('snapshot survives a JSON round-trip (plain data, no class instances)', () => {
    const level = gateLevel();
    const state = solveGateLoop1(level, 33);
    const snapshot = serializeState(state);
    const viaJson = restoreState(JSON.parse(JSON.stringify(snapshot)));
    expectIdentical(state, viaJson);
  });

  it('rejects malformed snapshots', () => {
    expect(() => restoreState(null as never)).toThrow();
    expect(() => restoreState({ v: 2 } as never)).toThrow();
    expect(() =>
      restoreState({ ...serializeState(createGame(gateLevel(), 0)), v: 2 } as never),
    ).toThrow();
  });
});