/**
 * ChronoMaze accessibility settings (step 16).
 *
 * Pure, DOM-agnostic settings objects:
 *
 *  - Colorblind-safe palettes: the default palette is Okabe–Ito derived and
 *    every game element is shape-coded (player/anchors = circles, goal =
 *    outlined square, plates = squares, gates = bars vs. outlines), so no
 *    information is carried by hue alone. `PALETTES` offers three
 *    colorblind-safe variants (default dark, high-contrast light, and a
 *    deuteranopia-tuned variant) that hosts can switch between.
 *
 *  - Reduced motion: when enabled, the renderer skips the animated echo
 *    trails and the current-loop trail (the static maze, plates, gates, and
 *    HUD are unchanged), so the screen never flickers between frames.
 *
 *  - Playback speed: the adapter's tick cadence is expressed as a
 *    `PlaybackSpeed` (0.25x–4x). `speedToIntervalMs` converts a speed to the
 *    milliseconds between ticks; `clampSpeed` keeps values in range.
 */

import { DEFAULT_PALETTE } from './renderer.js';
import type { Palette } from './renderer.js';

/** Named colorblind-safe palette variants. */
export type PaletteId = 'default' | 'high-contrast' | 'deuteranopia';

/** All shipped palettes. Every variant is colorblind-safe and shape-coded. */
export const PALETTES: Readonly<Record<PaletteId, Palette>> = {
  default: DEFAULT_PALETTE,
  /**
   * High-contrast light theme: near-black walls on white, maximum luminance
   * separation. Echo trails are muted grays so motion never competes with
   * the player.
   */
  'high-contrast': {
    background: '#ffffff',
    floor: '#f2f2f2',
    wall: '#000000',
    goal: '#b8860b',
    plateIdle: '#0057b8',
    plateHeld: '#006b3f',
    gateOpen: '#0057b8',
    gateClosed: '#a03000',
    anchor: '#7a1f6e',
    player: '#000000',
    hudText: '#000000',
    proofPath: '#0057b8',
    echoTrails: ['#9aa4b2', '#c2c9d3', '#7d8794', '#aab3bf', '#8f98a5', '#b6bec9'],
  },
  /**
   * Deuteranopia-tuned: avoids red/green confusion entirely — plates use
   * blue (idle) vs. yellow (held), gates use blue (open) vs. black bar
   * (closed), and echo trails stay in the blue–yellow–purple range.
   */
  deuteranopia: {
    background: '#101423',
    floor: '#1a2033',
    wall: '#e8ecf4',
    goal: '#f0e442',
    plateIdle: '#56b4e9',
    plateHeld: '#f0e442',
    gateOpen: '#0072b2',
    gateClosed: '#11141d',
    anchor: '#cc79a7',
    player: '#ffffff',
    hudText: '#e8ecf4',
    proofPath: '#00d1ff',
    echoTrails: ['#56b4e9', '#f0e442', '#cc79a7', '#0072b2', '#e69f00', '#8fd0ff'],
  },
};

/** All palette ids, in stable order. */
export const PALETTE_IDS: readonly PaletteId[] = ['default', 'high-contrast', 'deuteranopia'];

/**
 * Reduced-motion settings. When `enabled` is true the renderer omits echo
 * trails and the current-loop trail; everything else is unchanged.
 */
export interface MotionSettings {
  /** Whether reduced motion is on. */
  readonly enabled: boolean;
}

/** Default motion settings: full motion. */
export const DEFAULT_MOTION: MotionSettings = { enabled: false };

/** Playback speed multipliers (1 = normal cadence). */
export const SPEEDS: readonly number[] = [0.25, 0.5, 1, 2, 4];

/** Minimum allowed playback speed. */
export const MIN_SPEED = 0.25;

/** Maximum allowed playback speed. */
export const MAX_SPEED = 4;

/** Default playback speed. */
export const DEFAULT_SPEED = 1;

/** Base tick interval in milliseconds at 1x speed. */
export const BASE_TICK_INTERVAL_MS = 120;

/**
 * Convert a playback speed to the milliseconds between ticks.
 * Throws RangeError for non-finite or out-of-range speeds.
 */
export function speedToIntervalMs(speed: number): number {
  if (!Number.isFinite(speed) || speed < MIN_SPEED || speed > MAX_SPEED) {
    throw new RangeError(`playback speed out of range [${MIN_SPEED}, ${MAX_SPEED}]: ${speed}`);
  }
  return Math.max(1, Math.round(BASE_TICK_INTERVAL_MS / speed));
}

/** Clamp a speed into the allowed range. */
export function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) {
    return DEFAULT_SPEED;
  }
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
}

/**
 * Cycle to the next speed in the SPEEDS ladder (wrapping). Returns the
 * default speed for non-finite input.
 */
export function nextSpeed(current: number): number {
  const idx = SPEEDS.indexOf(current);
  if (idx < 0) {
    return DEFAULT_SPEED;
  }
  return SPEEDS[(idx + 1) % SPEEDS.length]!;
}

/**
 * Cycle to the previous speed in the SPEEDS ladder (wrapping). Returns the
 * default speed for non-finite input.
 */
export function prevSpeed(current: number): number {
  const idx = SPEEDS.indexOf(current);
  if (idx < 0) {
    return DEFAULT_SPEED;
  }
  return SPEEDS[(idx - 1 + SPEEDS.length) % SPEEDS.length]!;
}