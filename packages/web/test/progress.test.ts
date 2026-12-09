/**
 * Progress persistence tests (step 16): records, preferences, and defensive
 * loading against corrupt storage.
 */

import { describe, expect, it } from 'vitest';
import {
  clearPreferences,
  clearProgress,
  DEFAULT_PREFERENCES,
  getProgress,
  loadPreferences,
  loadProgress,
  MemoryStorage,
  PREFS_KEY,
  PROGRESS_KEY,
  recordCompletion,
  savePreferences,
  saveProgress,
  type ProgressMap,
} from '../src/progress.js';

describe('progress records', () => {
  it('records completions and keeps the best loop count', () => {
    let progress: ProgressMap = {};
    progress = recordCompletion(progress, 'hand-01', 3, 2);
    progress = recordCompletion(progress, 'hand-01', 1, 3);
    progress = recordCompletion(progress, 'hand-01', 2, 1);
    const rec = getProgress(progress, 'hand-01');
    expect(rec.completed).toBe(true);
    expect(rec.bestLoops).toBe(1);
    expect(rec.stars).toBe(1); // latest stars win
  });

  it('clamps stars to 0-3', () => {
    const progress = recordCompletion({}, 'x', 1, 99);
    expect(getProgress(progress, 'x').stars).toBe(3);
    expect(getProgress(recordCompletion({}, 'y', 1, -5), 'y').stars).toBe(0);
  });

  it('rejects invalid loop counts', () => {
    expect(() => recordCompletion({}, 'x', 0, 1)).toThrow(RangeError);
    expect(() => recordCompletion({}, 'x', 1.5, 1)).toThrow(RangeError);
  });

  it('returns an empty record for unknown levels', () => {
    expect(getProgress({}, 'nope')).toEqual({ completed: false, bestLoops: null, stars: 0 });
  });
});

describe('storage round-trips', () => {
  it('round-trips progress through a storage target', () => {
    const storage = new MemoryStorage();
    const progress = recordCompletion({}, 'hand-01', 2, 3);
    saveProgress(storage, progress);
    expect(loadProgress(storage)).toEqual(progress);
  });

  it('round-trips preferences through a storage target', () => {
    const storage = new MemoryStorage();
    const prefs = { palette: 'deuteranopia' as const, reducedMotion: true, speed: 2 };
    savePreferences(storage, prefs);
    expect(loadPreferences(storage)).toEqual(prefs);
  });

  it('clears progress and preferences', () => {
    const storage = new MemoryStorage();
    saveProgress(storage, recordCompletion({}, 'hand-01', 1, 3));
    savePreferences(storage, DEFAULT_PREFERENCES);
    clearProgress(storage);
    clearPreferences(storage);
    expect(storage.getItem(PROGRESS_KEY)).toBeNull();
    expect(storage.getItem(PREFS_KEY)).toBeNull();
    expect(loadProgress(storage)).toEqual({});
    expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
  });
});

describe('corrupt storage handling', () => {
  it('ignores malformed progress JSON', () => {
    const storage = new MemoryStorage();
    storage.setItem(PROGRESS_KEY, '{{{');
    expect(loadProgress(storage)).toEqual({});
  });

  it('ignores malformed preference fields, keeping defaults', () => {
    const storage = new MemoryStorage();
    storage.setItem(PREFS_KEY, JSON.stringify({ palette: 'neon', speed: 'fast' }));
    expect(loadPreferences(storage)).toEqual(DEFAULT_PREFERENCES);
  });

  it('drops individual malformed progress records but keeps good ones', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      PROGRESS_KEY,
      JSON.stringify({
        'hand-01': { completed: true, bestLoops: 2, stars: 3 },
        'hand-02': { completed: 'yes' },
      }),
    );
    const loaded = loadProgress(storage);
    expect(loaded['hand-01']).toEqual({ completed: true, bestLoops: 2, stars: 3 });
    expect(loaded['hand-02']).toBeUndefined();
  });
});