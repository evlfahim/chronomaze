/**
 * Node-only (no jsdom) integration test for the plugin surface.
 *
 * This file imports ONLY from packages/core/src/index.ts, proving the core
 * barrel is DOM-free and can drive a full game headlessly: create a game,
 * run 200 ticks of a deterministic input script, and assert that
 *  - state hashes are stable (identical across re-runs and across seeds),
 *  - the per-tick hash sequence is reproducible tick by tick,
 *  - lifecycle "events" fire correctly: reaching the goal records an echo
 *    whose final tick carries ACTION_SOLVED (the 'solved' event), and
 *    colliding with a replayed echo fires a paradox (the 'paradox' event),
 *    recorded as an ACTION_PARADOX tick with the loop budget decremented.
 */

import { describe, expect, it } from 'vitest';
import {
  ACTION_DOWN,
  ACTION_IDLE,
  ACTION_LEFT,
  ACTION_PARADOX,
  ACTION_RIGHT,
  ACTION_SOLVED,
  ACTION_UP,
  createGame,
  loadLevel,
  stateHash,
  tick,
} from '../src/index.js';
import type { Level, SimState } from '../src/index.js';

/**
 * A small open 5x4 level with a plate, a gate, and an anchor, so the headless
 * run exercises the full rule set (walls, gates, anchors, echoes) without any
 * DOM involvement.
 */
function pluginTestLevel(): Level {
  return loadLevel({
    id: 'plugin-headless',
    name: 'Plugin Headless Test',
    width: 5,
    height: 4,
    walls: new Array(5 * 4).fill(0),
    start: { x: 0, y: 0 },
    goal: { x: 4, y: 3 },
    plates: [{ id: 'p1', at: { x: 2, y: 1 } }],
    gates: [{ id: 'g1', at: { x: 3, y: 2 }, plates: ['p1'], holdTicks: 2, mode: 'any' }],
    anchors: [{ at: { x: 1, y: 2 } }],
    loopBudget: 3,
    par: 2,
  });
}

/**
 * A deterministic 200-tick input script that oscillates the player in the
 * 2x2 area around the start cell (0,0)-(1,1), far from the goal at (4,3), so
 * the run never completes a loop and never exhausts the budget. The cycle is
 * fixed (fully deterministic) and includes an idle tick for coverage.
 */
function deterministicScript(length = 200): number[] {
  const cycle = [ACTION_RIGHT, ACTION_DOWN, ACTION_LEFT, ACTION_UP, ACTION_IDLE];
  const script: number[] = [];
  for (let i = 0; i < length; i++) {
    script.push(cycle[i % cycle.length]!);
  }
  return script;
}

/** Run a script from a fresh game, optionally capturing per-tick hashes. */
function runScript(
  level: Level,
  seed: number,
  script: number[],
  hashes?: string[],
): SimState {
  let state = createGame(level, seed);
  for (const input of script) {
    state = tick(state, input);
    hashes?.push(stateHash(state));
  }
  return state;
}

describe('plugin headless: 200-tick deterministic run', () => {
  it('drives 200 ticks and produces a stable final state hash', () => {
    const level = pluginTestLevel();
    const script = deterministicScript(200);

    const hashesA: string[] = [];
    const finalA = runScript(level, 1, script, hashesA);
    expect(hashesA).toHaveLength(200);
    expect(finalA.tick).toBe(200);

    // Re-running the same script must reproduce the exact same final hash.
    const finalB = runScript(level, 1, script);
    expect(stateHash(finalB)).toBe(stateHash(finalA));

    // The seed is run metadata: every seed yields the same hash sequence.
    for (let seed = 2; seed <= 10; seed++) {
      const hashes: string[] = [];
      const final = runScript(level, seed, script, hashes);
      expect(stateHash(final)).toBe(stateHash(finalA));
      expect(hashes).toEqual(hashesA);
    }
  });

  it('produces an identical per-tick hash sequence on re-run', () => {
    const level = pluginTestLevel();
    const script = deterministicScript(200);

    const hashesA: string[] = [];
    runScript(level, 7, script, hashesA);
    const hashesB: string[] = [];
    runScript(level, 7, script, hashesB);

    expect(hashesA).toEqual(hashesB);
    // Sanity: the sequence is not degenerate (not all identical hashes).
    expect(new Set(hashesA).size).toBeGreaterThan(1);
  });

  it('rejects invalid tick input even in headless mode', () => {
    const level = pluginTestLevel();
    const state = createGame(level, 1);
    expect(() => tick(state, 99)).toThrow();
    expect(() => tick(state, ACTION_PARADOX)).toThrow();
  });
});

describe('plugin headless: lifecycle events', () => {
  it('fires the solved event: reaching the goal records an echo ending in ACTION_SOLVED', () => {
    // 5x1 corridor: start (0,0), goal (4,0). Four RIGHTs complete loop 1.
    const level = loadLevel({
      id: 'plugin-solved',
      name: 'Plugin Solved Test',
      width: 5,
      height: 1,
      walls: new Array(5).fill(0),
      start: { x: 0, y: 0 },
      goal: { x: 4, y: 0 },
      plates: [],
      gates: [],
      anchors: [],
      loopBudget: 3,
      par: 1,
    });

    let state = createGame(level, 1);
    for (let i = 0; i < 4; i++) {
      state = tick(state, ACTION_RIGHT);
    }

    // 'solved' event: status flipped, budget decremented, echo recorded.
    expect(state.status).toBe('solved');
    expect(state.loopsUsed).toBe(1);
    expect(state.loopsRemaining).toBe(2);
    expect(state.echoes).toHaveLength(1);
    const echo = state.echoes[0]!;
    expect(echo.ticks).toHaveLength(4);
    // The final tick of the echo carries the SOLVED action at the goal cell.
    expect(echo.ticks[3]!.action).toBe(ACTION_SOLVED);
    expect(echo.ticks[3]!.x).toBe(4);
    expect(echo.ticks[3]!.y).toBe(0);
    // The player was reset to start for the next loop.
    expect(state.x).toBe(0);
    expect(state.y).toBe(0);
  });

  it('fires the paradox event: colliding with a replayed echo resets and decrements the budget', () => {
    // Same corridor. After solving, the echo replays from (1,0) on the next
    // loop's tick 0, so walking RIGHT again collides with the echo.
    const level = loadLevel({
      id: 'plugin-paradox',
      name: 'Plugin Paradox Test',
      width: 5,
      height: 1,
      walls: new Array(5).fill(0),
      start: { x: 0, y: 0 },
      goal: { x: 4, y: 0 },
      plates: [],
      gates: [],
      anchors: [],
      loopBudget: 3,
      par: 1,
    });

    let state = createGame(level, 1);
    for (let i = 0; i < 4; i++) {
      state = tick(state, ACTION_RIGHT); // solve loop 1
    }
    expect(state.status).toBe('solved');

    // Resume the next loop and walk into the echo's tick-0 cell at (1,0).
    state = tick(state, ACTION_RIGHT);

    // 'paradox' event: player reset to start, budget decremented, collision
    // recorded as an ACTION_PARADOX tick.
    expect(state.paradoxCount).toBe(1);
    expect(state.x).toBe(0);
    expect(state.y).toBe(0);
    expect(state.loopsRemaining).toBe(1);
    expect(state.currentLoop).toHaveLength(1);
    expect(state.currentLoop[0]!.action).toBe(ACTION_PARADOX);
    expect(state.status).toBe('playing');
  });

  it('fires the failed event: exhausting the loop budget ends the run', () => {
    // Budget 2: solve loop 1 (budget 1), then two paradoxes exhaust it.
    const level = loadLevel({
      id: 'plugin-failed',
      name: 'Plugin Failed Test',
      width: 5,
      height: 1,
      walls: new Array(5).fill(0),
      start: { x: 0, y: 0 },
      goal: { x: 4, y: 0 },
      plates: [],
      gates: [],
      anchors: [],
      loopBudget: 2,
      par: 1,
    });

    let state = createGame(level, 1);
    for (let i = 0; i < 4; i++) {
      state = tick(state, ACTION_RIGHT); // solve loop 1, budget 1
    }
    state = tick(state, ACTION_RIGHT); // paradox 1, budget 0 -> failed
    expect(state.status).toBe('failed');
    expect(state.paradoxCount).toBe(1);
    expect(state.loopsRemaining).toBe(0);

    // A failed run is frozen: further ticks are no-ops.
    const frozen = stateHash(state);
    state = tick(state, ACTION_IDLE);
    expect(stateHash(state)).toBe(frozen);
  });
});