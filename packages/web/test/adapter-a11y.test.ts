/**
 * Adapter accessibility tests (step 16): playback speed, reduced motion,
 * palette cycling, and localStorage-backed progress persistence.
 */

import { describe, expect, it } from 'vitest';
import { solveLevel } from '@chronomaze/core';
import { UIAdapter, MemoryStorage, PROGRESS_KEY, PREFS_KEY } from '../src/index.js';
import type { SimState } from '@chronomaze/core';

/** Movement action -> key name (for replaying solver scripts). */
const KEY_BY_ACTION: Readonly<Record<number, string>> = {
  1: 'ArrowUp',
  2: 'ArrowRight',
  3: 'ArrowDown',
  4: 'ArrowLeft',
};

/**
 * Solve the adapter's current (seeded) level with the core solver and replay
 * the proof through the keyboard path. Since step 21 the seed shapes the
 * maze, so tests that need a solve use the solver instead of a hardcoded
 * corridor walk.
 */
function solveViaKeys(adapter: UIAdapter): void {
  const result = solveLevel(adapter.getState().level);
  expect(result.solvable).toBe(true);
  const script: number[] = [];
  for (const loop of result.solution!) script.push(...loop.script);
  for (const a of script) {
    adapter.handleKey(KEY_BY_ACTION[a]!);
  }
}

describe('playback speed', () => {
  it('defaults to 1x and clamps out-of-range values', () => {
    const a = new UIAdapter();
    expect(a.getSpeed()).toBe(1);
    expect(a.setSpeed(99)).toBe(4);
    expect(a.setSpeed(-3)).toBe(0.25);
    expect(a.getTickIntervalMs()).toBeGreaterThan(0);
  });

  it('the = and - keys walk the speed ladder', () => {
    const a = new UIAdapter();
    a.setSpeed(1);
    a.handleKey('=');
    expect(a.getSpeed()).toBe(2);
    a.handleKey('-');
    expect(a.getSpeed()).toBe(1);
    a.handleKey('-');
    expect(a.getSpeed()).toBe(0.5);
  });

  it('emits a speed event', () => {
    const events: string[] = [];
    const a = new UIAdapter({
      onEvent: (e) => {
        if (e.type === 'speed') {
          events.push(String(e.speed));
        }
      },
    });
    a.setSpeed(2);
    expect(events).toEqual(['2']);
  });
});

describe('reduced motion', () => {
  it('toggles and emits a motion event', () => {
    const seen: boolean[] = [];
    const a = new UIAdapter({
      onEvent: (e) => {
        if (e.type === 'motion') {
          seen.push(e.motion.enabled);
        }
      },
    });
    expect(a.getMotion().enabled).toBe(false);
    a.handleKey('m');
    expect(a.getMotion().enabled).toBe(true);
    a.handleKey('m');
    expect(a.getMotion().enabled).toBe(false);
    expect(seen).toEqual([true, false]);
  });
});

describe('palette', () => {
  it('cycles through all palette variants', () => {
    const a = new UIAdapter();
    expect(a.getPalette()).toBe('default');
    expect(a.cyclePalette()).toBe('high-contrast');
    expect(a.cyclePalette()).toBe('deuteranopia');
    expect(a.cyclePalette()).toBe('default');
  });

  it('setPalette rejects unknown ids', () => {
    const a = new UIAdapter();
    expect(() => a.setPalette('neon' as 'default')).toThrow();
  });
});

describe('progress persistence', () => {
  it('solving a level records progress in storage', () => {
    const storage = new MemoryStorage();
    const a = new UIAdapter({ storage });
    const levelId = a.getLevelId();
    solveViaKeys(a);
    expect(a.getState().status).toBe('solved');
    expect(storage.getItem(PROGRESS_KEY)).not.toBeNull();
    const rec = a.getProgress()[levelId];
    expect(rec?.completed).toBe(true);
    expect(rec?.bestLoops).toBeGreaterThanOrEqual(1);
    expect(rec?.stars).toBeGreaterThanOrEqual(1);
  });

  it('progress survives a new adapter instance on the same storage', () => {
    const storage = new MemoryStorage();
    const first = new UIAdapter({ storage });
    solveViaKeys(first);
    expect(first.getState().status).toBe('solved');
    const second = new UIAdapter({ storage });
    expect(second.getProgress()[first.getLevelId()]?.completed).toBe(true);
  });

  it('preferences survive a new adapter instance on the same storage', () => {
    const storage = new MemoryStorage();
    const first = new UIAdapter({ storage });
    first.setSpeed(2);
    first.toggleReducedMotion();
    first.setPalette('high-contrast');
    expect(storage.getItem(PREFS_KEY)).not.toBeNull();

    const second = new UIAdapter({ storage });
    expect(second.getSpeed()).toBe(2);
    expect(second.getMotion().enabled).toBe(true);
    expect(second.getPalette()).toBe('high-contrast');
  });

  it('without storage, progress stays in memory only', () => {
    const a = new UIAdapter();
    solveViaKeys(a);
    expect(a.getState().status).toBe('solved');
    expect(Object.keys(a.getProgress()).length).toBe(1);
  });
});