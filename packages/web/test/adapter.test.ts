/**
 * Integration test for the UI adapter (step 15).
 *
 * Drives the adapter with synthetic keyboard events through a stub KeySource
 * and asserts the resulting simulation state transitions: movement,
 * rewind-one-loop, restart, level select, and URL-encoded seed sharing.
 *
 * Runs under plain node (no jsdom): the adapter is DOM-agnostic by design.
 */

import { describe, expect, it } from 'vitest';
import {
  ACTION_IDLE,
  ACTION_LEFT,
  ACTION_RIGHT,
  ACTION_UP,
  ACTION_DOWN,
  createGame,
  tick,
} from '@chronomaze/core';
import { UIAdapter, UIError, levelList, type KeyEvent, type KeySource } from '../src/adapter.js';
import {
  ShareError,
  buildShareQuery,
  decodeSeed,
  encodeSeed,
  isKnownLevelId,
  parseShareQuery,
  resolveLevelById,
} from '../src/share.js';

/** A stub key source that records listeners and dispatches synthetic events. */
function makeKeySource(): KeySource & { dispatch(key: string): void; listenerCount(): number } {
  const listeners: ((event: KeyEvent) => void)[] = [];
  return {
    addEventListener(_type, listener) {
      listeners.push(listener);
    },
    removeEventListener(_type, listener) {
      const i = listeners.indexOf(listener);
      if (i >= 0) listeners.splice(i, 1);
    },
    dispatch(key) {
      for (const l of listeners.slice()) l({ key });
    },
    listenerCount() {
      return listeners.length;
    },
  };
}

/** A stub URL target that records replace() calls. */
function makeUrlTarget(search = ''): { search: string; replaced: string[]; replace(url: string): void } {
  return {
    search,
    replaced: [],
    replace(url) {
      this.replaced.push(url);
      this.search = url.startsWith('?') ? url.slice(1) : url;
    },
  };
}

describe('UIAdapter keyboard integration', () => {
  it('arrow keys and WASD produce the expected movement state transitions', () => {
    const keys = makeKeySource();
    const adapter = new UIAdapter({ keys, seed: 7, levelId: 'hand-01' });

    // hand-01 is a straight corridor: 'S   G' (goal at x=4). Four RIGHTs
    // reach the goal.
    keys.dispatch('ArrowRight');
    expect(adapter.getState().x).toBe(1);
    expect(adapter.getState().y).toBe(0);

    keys.dispatch('d');
    expect(adapter.getState().x).toBe(2);

    keys.dispatch('ArrowRight');
    expect(adapter.getState().x).toBe(3);

    keys.dispatch('ArrowRight');
    // Goal reached: loop 1 recorded, run solved, player reset to start.
    const solved = adapter.getState();
    expect(solved.status).toBe('solved');
    expect(solved.echoes.length).toBe(1);
    expect(solved.x).toBe(0);
    expect(solved.y).toBe(0);

    // W/S/A/D also work: resume loop 2 and move down (blocked by wall -> no move).
    keys.dispatch('w');
    expect(adapter.getState().status).toBe('playing');
    expect(adapter.getState().x).toBe(0);

    // Up is blocked by the border wall: position unchanged, tick advanced.
    const before = adapter.getState();
    keys.dispatch('ArrowUp');
    const after = adapter.getState();
    expect(after.x).toBe(before.x);
    expect(after.y).toBe(before.y);
    expect(after.tick).toBe(before.tick + 1);

    adapter.detach();
    expect(keys.listenerCount()).toBe(0);
  });

  it('unhandled keys are ignored and reported as unconsumed', () => {
    const adapter = new UIAdapter({ seed: 1, levelId: 'hand-01' });
    const before = adapter.getState();
    expect(adapter.handleKey('q')).toBe(false);
    expect(adapter.getState()).toBe(before);
    expect(adapter.handleKey('ArrowRight')).toBe(true);
    expect(adapter.getState().x).toBe(1);
  });

  it('Z rewinds one loop: drops the newest echo and restores the budget', () => {
    const adapter = new UIAdapter({ seed: 3, levelId: 'hand-01' });

    // Complete loop 1 (hand-01 corridor: goal at x=4, so 4 RIGHTs).
    adapter.handleKey('ArrowRight');
    adapter.handleKey('ArrowRight');
    adapter.handleKey('ArrowRight');
    adapter.handleKey('ArrowRight');
    const solved = adapter.getState();
    expect(solved.status).toBe('solved');
    expect(solved.echoes.length).toBe(1);
    expect(solved.loopsRemaining).toBe(2);

    // Start loop 2 with a tick so there is a live loop in progress. The
    // echo's tick-0 cell is (1,0) (the first recorded tick is the first
    // MOVE), so moving RIGHT would paradox; hand-01 is a single row, so
    // DOWN is blocked by the border wall. IDLE advances the loop safely.
    adapter.handleKey('ArrowDown');
    expect(adapter.getState().x).toBe(0);
    expect(adapter.getState().y).toBe(0);
    expect(adapter.getState().status).toBe('playing');

    // Rewind: the newest echo is dropped, budget restored, player at start.
    adapter.handleKey('z');
    const rewound = adapter.getState();
    expect(rewound.echoes.length).toBe(0);
    expect(rewound.loopsUsed).toBe(0);
    expect(rewound.loopsRemaining).toBe(3);
    expect(rewound.x).toBe(0);
    expect(rewound.y).toBe(0);
    expect(rewound.status).toBe('playing');

    // Rewinding with no echoes is a no-op.
    const frozen = adapter.getState();
    adapter.handleKey('z');
    expect(adapter.getState()).toBe(frozen);
  });

  it('R restarts the run with the same seed', () => {
    const adapter = new UIAdapter({ seed: 11, levelId: 'hand-01' });
    adapter.handleKey('ArrowRight');
    adapter.handleKey('ArrowRight');
    adapter.handleKey('ArrowRight');
    adapter.handleKey('ArrowRight');
    expect(adapter.getState().status).toBe('solved');

    adapter.handleKey('r');
    const fresh = adapter.getState();
    expect(fresh.status).toBe('playing');
    expect(fresh.echoes.length).toBe(0);
    expect(fresh.tick).toBe(0);
    expect(fresh.seed).toBe(11);
    expect(fresh.level.id).toBe('hand-01');
  });

  it('bracket keys select levels and clamp at the pack bounds', () => {
    const adapter = new UIAdapter({ seed: 5, levelId: 'hand-01' });
    expect(adapter.getLevelId()).toBe('hand-01');

    adapter.handleKey(']');
    expect(adapter.getLevelId()).toBe('hand-02');
    expect(adapter.getState().level.id).toBe('hand-02');
    expect(adapter.getState().tick).toBe(0);

    adapter.handleKey('[');
    expect(adapter.getLevelId()).toBe('hand-01');

    // Clamped at the low bound.
    adapter.handleKey('[');
    expect(adapter.getLevelId()).toBe('hand-01');

    // Jump to the last level via selectLevelById.
    adapter.selectLevelById('gen-20');
    expect(adapter.getLevelId()).toBe('gen-20');
    expect(() => adapter.selectLevelById('nope')).toThrow(UIError);
  });

  it('level select list contains 12 hand-tuned + 20 generated levels', () => {
    const list = levelList();
    expect(list.length).toBe(32);
    expect(list[0]!.id).toBe('hand-01');
    expect(list[11]!.id).toBe('hand-12');
    expect(list[12]!.id).toBe('gen-01');
    expect(list[31]!.id).toBe('gen-20');
  });

  it('emits move/rewind/restart/level/share events', () => {
    const events: string[] = [];
    const url = makeUrlTarget();
    const adapter = new UIAdapter({
      seed: 9,
      levelId: 'hand-01',
      url,
      onEvent: (e) => events.push(e.type),
    });
    adapter.handleKey('ArrowRight');
    adapter.handleKey('ArrowRight');
    adapter.handleKey('ArrowRight');
    adapter.handleKey('ArrowRight');
    // The 4th move completes hand-01, which also emits a 'progress' event.
    adapter.handleKey('z');
    adapter.handleKey('r');
    adapter.handleKey(']');
    adapter.share();
    expect(events).toEqual([
      'move', 'move', 'move', 'progress', 'move', 'rewind', 'restart', 'level', 'share',
    ]);
  });

  it('failed runs are frozen: movement is a no-op until restart', () => {
    // hand-03 has a wall column; the direct route is blocked, but the level
    // is solvable around it. To exercise the freeze rule deterministically,
    // burn the loop budget with paradoxes: complete loop 1 (walking the
    // corridor), then walk the same path back into the recorded echo.
    const adapter = new UIAdapter({ seed: 2, levelId: 'hand-03' });
    // hand-03 map: row0 'S     ', row1 '  #   ', row2 '  #   ', row3 '     G'.
    // Goal at (5,3). Path: RIGHT x5 then DOWN x3 (rows 0 and 3 are clear).
    for (const k of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight',
                     'ArrowDown', 'ArrowDown', 'ArrowDown']) {
      adapter.handleKey(k);
    }
    expect(adapter.getState().status).toBe('solved');
    // Loop 2: the echo's tick-0 cell is (1,0) (the first recorded tick is
    // the first MOVE), so walking RIGHT immediately paradoxes. Each paradox
    // burns a loop; hand-03's budget is 4 (1 spent on loop 1), so three
    // paradoxes exhaust it.
    for (let i = 0; i < 3; i++) {
      adapter.handleKey('ArrowRight');
    }
    const failed = adapter.getState();
    expect(failed.status).toBe('failed');
    expect(failed.paradoxCount).toBe(3);
    // A failed run is frozen: further movement is a no-op.
    const frozenTick = failed.tick;
    adapter.handleKey('ArrowRight');
    expect(adapter.getState().tick).toBe(frozenTick);
    // Restart clears the freeze.
    adapter.handleKey('r');
    expect(adapter.getState().status).toBe('playing');
    expect(adapter.getState().tick).toBe(0);
  });
});

describe('URL-encoded seed sharing', () => {
  it('round-trips a seed through encode/decode', () => {
    for (const seed of [0, 1, 42, 0xdeadbeef, 0xffffffff]) {
      expect(decodeSeed(encodeSeed(seed))).toBe(seed);
    }
    expect(encodeSeed(42)).toHaveLength(12);
    expect(() => encodeSeed(-1)).toThrow(ShareError);
    expect(() => encodeSeed(1.5)).toThrow(ShareError);
    expect(() => decodeSeed('toomanychars13')).toThrow(ShareError);
    expect(() => decodeSeed('bad seed!')).toThrow(ShareError);
  });

  it('buildShareQuery + parseShareQuery round-trip', () => {
    const query = buildShareQuery(0x1234abcd, 'hand-05');
    expect(query).toBe('seed=00000051UOCT&level=hand-05');
    const parsed = parseShareQuery(`?${query}`);
    expect(parsed.seed).toBe(0x1234abcd);
    expect(parsed.levelId).toBe('hand-05');
    // Leading '?' is optional.
    expect(parseShareQuery(query).seed).toBe(0x1234abcd);
    // Malformed queries throw.
    expect(() => parseShareQuery('level=hand-01')).toThrow(ShareError);
    expect(() => parseShareQuery('seed=000000000001')).toThrow(ShareError);
  });

  it('the adapter reads the share query from the URL on startup', () => {
    const url = makeUrlTarget('seed=000000000016&level=hand-02');
    const adapter = new UIAdapter({ url });
    expect(adapter.getState().seed).toBe(42);
    expect(adapter.getLevelId()).toBe('hand-02');
  });

  it('the adapter writes the share URL when sharing', () => {
    const url = makeUrlTarget();
    const adapter = new UIAdapter({ url, seed: 42, levelId: 'hand-02' });
    const query = adapter.share();
    expect(query).toBe('seed=000000000016&level=hand-02');
    expect(url.replaced).toEqual(['?seed=000000000016&level=hand-02']);
    // The written URL parses back to the same run.
    const parsed = parseShareQuery(url.search);
    expect(parsed.seed).toBe(42);
    expect(parsed.levelId).toBe('hand-02');
  });

  it('a malformed share query falls back to defaults', () => {
    const url = makeUrlTarget('seed=!!!&level=hand-01');
    const adapter = new UIAdapter({ url, seed: 5 });
    expect(adapter.getState().seed).toBe(5);
    expect(adapter.getLevelId()).toBe('hand-01');
  });

  it('resolveLevelById builds generated levels and validates ids', () => {
    const level = resolveLevelById('gen-01');
    expect(level.id).toBe('gen-01');
    expect(() => resolveLevelById('gen-99')).toThrow(ShareError);
    expect(() => resolveLevelById('hand-01')).toThrow(ShareError); // host-compiled
    expect(isKnownLevelId('hand-12')).toBe(true);
    expect(isKnownLevelId('hand-13')).toBe(false);
    expect(isKnownLevelId('gen-20')).toBe(true);
    expect(isKnownLevelId('gen-21')).toBe(false);
    expect(isKnownLevelId('gen-00')).toBe(false);
    expect(isKnownLevelId('bogus')).toBe(false);
  });
});

describe('adapter + core consistency', () => {
  it('adapter movement matches the pure core tick-for-tick', () => {
    const adapter = new UIAdapter({ seed: 13, levelId: 'hand-02' });
    let state = createGame(adapter.getState().level, 13);
    const script = ['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'a', 'w'];
    const actions = [ACTION_RIGHT, ACTION_RIGHT, ACTION_DOWN, ACTION_DOWN, ACTION_LEFT, ACTION_UP];
    for (const [i, key] of script.entries()) {
      adapter.handleKey(key);
      state = tick(state, actions[i]!);
      expect(adapter.getState().x).toBe(state.x);
      expect(adapter.getState().y).toBe(state.y);
      expect(adapter.getState().tick).toBe(state.tick);
      expect(adapter.getState().status).toBe(state.status);
    }
    // IDLE is the adapter's implicit no-op key path.
    expect(ACTION_IDLE).toBe(0);
  });
});