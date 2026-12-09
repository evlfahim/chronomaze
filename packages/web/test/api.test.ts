/**
 * Step 17 verification: the plugin surface runs headlessly in plain Node.
 *
 * This test imports packages/web (which imports packages/core) with NO jsdom
 * and NO DOM globals, and drives 200 ticks of the ChronoMazeAPI. It also
 * covers the event bus, setInput validation, serialize/restore round-trips,
 * and the solver-driven replay.
 */

import { describe, expect, it } from 'vitest';
import {
  ACTION_IDLE,
  ACTION_LEFT,
  ACTION_RIGHT,
  ACTION_UP,
  ACTION_DOWN,
  HAND_TUNED_LEVELS,
  compileLevel,
} from '@chronomaze/core';
import type { Level } from '@chronomaze/core';
import { APIError, ChronoMazeAPI, resolveLevel } from '../src/api.js';

/** Build a tiny open 3x3 level: start (0,0), goal (2,2), no obstacles. */
function openLevel(): Level {
  return compileLevel(
    ['S  ', '   ', '  G'],
    { id: 'api-test', name: 'API test', loopBudget: 3, par: 1 },
  );
}

describe('ChronoMazeAPI (Node-only, no jsdom)', () => {
  it('drives 200 ticks headlessly with deterministic state hashes', () => {
    // No DOM globals exist in this environment.
    expect(typeof (globalThis as { window?: unknown }).window).toBe('undefined');
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');

    // A 5x5 open level with the goal in a corner: the script cycles safely
    // without ever reaching the goal (which would complete a loop and reset
    // the run).
    const level = compileLevel(
      ['S    ', '     ', '     ', '     ', '    G'],
      { id: 'api-200', name: '200 ticks', loopBudget: 3, par: 1 },
    );
    const api = ChronoMazeAPI.createGame(level, { seed: 42 });
    // RIGHT, DOWN, LEFT, UP cycles in the 2x2 area around (0,0)-(1,1),
    // never reaching the goal at (4,4).
    const script = [ACTION_RIGHT, ACTION_DOWN, ACTION_LEFT, ACTION_UP];
    const hashes: string[] = [];
    for (let i = 0; i < 200; i++) {
      api.setInput(script[i % script.length]!);
      api.tick();
      hashes.push(api.hash());
      if (api.getState().status !== 'playing') {
        const s = api.getState();
        throw new Error(
          `run ended early at tick ${s.tick}: ${s.status} at (${s.x},${s.y}) goal (${s.level.goal.x},${s.level.goal.y})`,
        );
      }
    }
    expect(api.getState().tick).toBe(200);

    // A second API driven with the same script produces identical hashes.
    const api2 = ChronoMazeAPI.createGame(level, { seed: 42 });
    for (let i = 0; i < 200; i++) {
      api2.setInput(script[i % script.length]!);
      api2.tick();
    }
    expect(api2.hash()).toBe(hashes[199]);
  });

  it('createGame resolves level ids, JSON, and parsed levels', () => {
    const byId = ChronoMazeAPI.createGame('hand-01', { seed: 1 });
    expect(byId.getLevel().id).toBe('hand-01');
    const byJson = ChronoMazeAPI.createGame(JSON.stringify(openLevel()), { seed: 1 });
    expect(byJson.getLevel().id).toBe('api-test');
    const byObject = ChronoMazeAPI.createGame(openLevel(), { seed: 1 });
    expect(byObject.getLevel().id).toBe('api-test');
    const defaultLevel = ChronoMazeAPI.createGame(undefined, { seed: 1 });
    expect(defaultLevel.getLevel().id).toBe(HAND_TUNED_LEVELS[0]!.id);
    expect(() => ChronoMazeAPI.createGame('not-a-level', { seed: 1 })).toThrow(APIError);
    expect(() => ChronoMazeAPI.createGame(openLevel(), { seed: 1.5 })).toThrow(APIError);
  });

  it('setInput rejects non-movement actions', () => {
    const api = ChronoMazeAPI.createGame(openLevel(), { seed: 0 });
    expect(() => api.setInput(99)).toThrow(APIError);
    expect(() => api.setInput(-1)).toThrow(APIError);
    // Default input is IDLE.
    api.tick();
    expect(api.getState().lastAction).toBe(ACTION_IDLE);
  });

  it('event bus delivers tick/move events and unsubscribes cleanly', () => {
    const api = ChronoMazeAPI.createGame(openLevel(), { seed: 0 });
    const seen: string[] = [];
    const off = api.onEvent((event) => {
      seen.push(event.type);
    });
    api.setInput(ACTION_RIGHT);
    api.tick();
    expect(seen).toEqual(['move', 'tick']);

    // Typed subscription fires only for its type.
    const moves: number[] = [];
    const offMove = api.on('move', () => {
      moves.push(api.getState().x);
    });
    api.setInput(ACTION_DOWN);
    api.tick();
    expect(moves).toEqual([1]);

    off();
    offMove();
    api.setInput(ACTION_DOWN);
    api.tick();
    expect(seen).toHaveLength(4); // no further events after unsubscribe
    expect(moves).toHaveLength(1);
  });

  it('emits paradox and failed events', () => {
    // An anchor sits between start and goal: walking into it is a paradox.
    // Budget 1 means the paradox fails the run.
    const withAnchor = compileLevel(['SaG'], {
      id: 'paradox-test',
      name: 'Paradox',
      loopBudget: 1,
      par: 1,
    });
    expect(withAnchor.width).toBe(3);

    const api = ChronoMazeAPI.createGame(withAnchor, { seed: 0 });
    const events: string[] = [];
    api.onEvent((event) => events.push(event.type));
    api.setInput(ACTION_RIGHT);
    api.tick();
    expect(events).toContain('paradox');
    expect(events).toContain('failed');
    expect(api.getState().status).toBe('failed');
    expect(api.getState().paradoxCount).toBe(1);
  });

  it('serialize/restore round-trips a run losslessly', () => {
    const api = ChronoMazeAPI.createGame(openLevel(), { seed: 7 });
    // Walk to the goal to record one echo.
    api.run([ACTION_RIGHT, ACTION_RIGHT, ACTION_DOWN, ACTION_DOWN]);
    expect(api.getState().status).toBe('solved');
    expect(api.getState().echoes.length).toBe(1);

    const snapshot = api.serialize();
    expect(snapshot.seed).toBe(7);
    expect((snapshot.level as { id: string }).id).toBe('api-test');
    expect(snapshot.echoes.length).toBe(1);

    const restored = ChronoMazeAPI.restore(snapshot);
    expect(restored.getState().echoes.length).toBe(1);
    expect(restored.getState().loopsUsed).toBe(1);
    expect(restored.getState().status).toBe('solved');
    // The restored echo timeline matches the original byte-for-byte.
    expect(restored.getState().echoes[0]!.ticks).toEqual(api.getState().echoes[0]!.ticks);
  });

  it('solve() replays the winning script and emits loop events', () => {
    const api = ChronoMazeAPI.createGame(openLevel(), { seed: 0 });
    const loops: number[] = [];
    api.on('loop', () => loops.push(api.getState().loopsUsed));
    const result = api.solve();
    expect(result.solvable).toBe(true);
    expect(result.minLoops).toBe(1);
    expect(api.getState().status).toBe('solved');
    expect(loops).toEqual([1]);
  });

  it('rewind and restart reset the run', () => {
    const api = ChronoMazeAPI.createGame(openLevel(), { seed: 0 });
    api.run([ACTION_RIGHT, ACTION_RIGHT, ACTION_DOWN, ACTION_DOWN]);
    expect(api.getState().status).toBe('solved');
    api.rewind();
    expect(api.getState().echoes.length).toBe(0);
    expect(api.getState().status).toBe('playing');
    api.run([ACTION_RIGHT]);
    api.restart();
    expect(api.getState().tick).toBe(0);
    expect(api.getState().status).toBe('playing');
  });

  it('resolveLevel rejects malformed input', () => {
    expect(() => resolveLevel('{"id": "broken"}')).toThrow(APIError);
    expect(resolveLevel(openLevel()).id).toBe('api-test');
  });
});