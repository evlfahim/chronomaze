/**
 * Accessibility settings tests (step 16): palettes, reduced motion, and
 * playback speed.
 */

import { describe, expect, it } from 'vitest';
import {
  BASE_TICK_INTERVAL_MS,
  clampSpeed,
  DEFAULT_MOTION,
  DEFAULT_SPEED,
  MAX_SPEED,
  MIN_SPEED,
  nextSpeed,
  PALETTES,
  PALETTE_IDS,
  prevSpeed,
  speedToIntervalMs,
  SPEEDS,
} from '../src/a11y.js';
import { DEFAULT_PALETTE } from '../src/renderer.js';

describe('palettes', () => {
  it('ships every declared palette id', () => {
    for (const id of PALETTE_IDS) {
      expect(PALETTES[id]).toBeDefined();
    }
  });

  it('default palette is the renderer default', () => {
    expect(PALETTES['default']).toBe(DEFAULT_PALETTE);
  });

  it('every palette has distinguishable echo trails', () => {
    for (const id of PALETTE_IDS) {
      const trails = PALETTES[id]!.echoTrails;
      expect(new Set(trails.map((c) => c.toLowerCase())).size).toBe(trails.length);
    }
  });
});

describe('reduced motion', () => {
  it('defaults to full motion', () => {
    expect(DEFAULT_MOTION).toEqual({ enabled: false });
  });
});

describe('playback speed', () => {
  it('converts speed to a tick interval', () => {
    expect(speedToIntervalMs(1)).toBe(BASE_TICK_INTERVAL_MS);
    expect(speedToIntervalMs(2)).toBe(BASE_TICK_INTERVAL_MS / 2);
    expect(speedToIntervalMs(0.25)).toBe(BASE_TICK_INTERVAL_MS * 4);
  });

  it('rejects out-of-range speeds', () => {
    expect(() => speedToIntervalMs(0)).toThrow(RangeError);
    expect(() => speedToIntervalMs(MAX_SPEED + 1)).toThrow(RangeError);
    expect(() => speedToIntervalMs(Number.NaN)).toThrow(RangeError);
  });

  it('clamps into range', () => {
    expect(clampSpeed(100)).toBe(MAX_SPEED);
    expect(clampSpeed(-1)).toBe(MIN_SPEED);
    expect(clampSpeed(Number.NaN)).toBe(DEFAULT_SPEED);
    expect(clampSpeed(1.5)).toBe(1.5);
  });

  it('cycles the ladder in both directions', () => {
    expect(nextSpeed(1)).toBe(2);
    expect(nextSpeed(MAX_SPEED)).toBe(MIN_SPEED);
    expect(prevSpeed(1)).toBe(0.5);
    expect(prevSpeed(MIN_SPEED)).toBe(MAX_SPEED);
    expect(nextSpeed(12345)).toBe(DEFAULT_SPEED);
  });

  it('intervals decrease monotonically with speed', () => {
    let prev = Infinity;
    for (const speed of SPEEDS) {
      const interval = speedToIntervalMs(speed);
      expect(interval).toBeLessThan(prev);
      prev = interval;
    }
  });
});