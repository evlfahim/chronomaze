/**
 * ChronoMaze progress persistence (step 16).
 *
 * Stores per-level progress (best loops used, star rating, completion flag)
 * and accessibility preferences (palette, reduced motion, playback speed)
 * behind a minimal `StorageTarget` interface (localStorage-compatible), so
 * everything is testable under plain node with an in-memory stub.
 *
 * All reads are defensive: corrupt or malformed stored JSON is ignored and
 * treated as empty progress rather than throwing.
 */

import { clampSpeed, DEFAULT_SPEED, PALETTE_IDS } from './a11y.js';
import type { PaletteId } from './a11y.js';

/** Minimal storage surface (localStorage satisfies it). */
export interface StorageTarget {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** localStorage key for progress records. */
export const PROGRESS_KEY = 'chronomaze.progress.v1';

/** localStorage key for accessibility preferences. */
export const PREFS_KEY = 'chronomaze.prefs.v1';

/** Per-level progress record. */
export interface LevelProgress {
  /** Whether the level has been completed at least once. */
  readonly completed: boolean;
  /** Fewest loops used in any completed run (Infinity-free: null when unsolved). */
  readonly bestLoops: number | null;
  /** Star rating 0–3 from the most recent completed run. */
  readonly stars: number;
}

/** The full progress map: level id -> record. */
export type ProgressMap = Readonly<Record<string, LevelProgress>>;

/** Accessibility preferences. */
export interface Preferences {
  /** Colorblind-safe palette variant. */
  readonly palette: PaletteId;
  /** Whether reduced motion is enabled. */
  readonly reducedMotion: boolean;
  /** Playback speed multiplier (0.25–4). */
  readonly speed: number;
}

/** Default preferences. */
export const DEFAULT_PREFERENCES: Preferences = {
  palette: 'default',
  reducedMotion: false,
  speed: DEFAULT_SPEED,
};

/**
 * Record a completed run. Keeps the best (lowest) loop count and the latest
 * star rating. `loopsUsed` must be a positive integer; `stars` is clamped
 * to 0–3.
 */
export function recordCompletion(
  progress: ProgressMap,
  levelId: string,
  loopsUsed: number,
  stars: number,
): ProgressMap {
  if (!Number.isInteger(loopsUsed) || loopsUsed < 1) {
    throw new RangeError(`loopsUsed must be a positive integer, got: ${loopsUsed}`);
  }
  const clampedStars = Math.min(3, Math.max(0, Math.trunc(stars)));
  const prev = progress[levelId];
  const bestLoops = prev?.bestLoops === null || prev?.bestLoops === undefined
    ? loopsUsed
    : Math.min(prev.bestLoops, loopsUsed);
  return {
    ...progress,
    [levelId]: { completed: true, bestLoops, stars: clampedStars },
  };
}

/** Look up a level's progress (empty record when never played). */
export function getProgress(progress: ProgressMap, levelId: string): LevelProgress {
  return progress[levelId] ?? { completed: false, bestLoops: null, stars: 0 };
}

/** Validate and coerce a parsed progress record. Returns null when malformed. */
function coerceRecord(value: unknown): LevelProgress | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const rec = value as Record<string, unknown>;
  if (typeof rec['completed'] !== 'boolean') {
    return null;
  }
  let bestLoops: number | null = null;
  if (rec['bestLoops'] !== null) {
    if (typeof rec['bestLoops'] !== 'number' || !Number.isInteger(rec['bestLoops']) || (rec['bestLoops'] as number) < 1) {
      return null;
    }
    bestLoops = rec['bestLoops'];
  }
  let stars = 0;
  if (rec['stars'] !== undefined) {
    if (typeof rec['stars'] !== 'number' || !Number.isFinite(rec['stars'])) {
      return null;
    }
    stars = Math.min(3, Math.max(0, Math.trunc(rec['stars'])));
  }
  return { completed: rec['completed'], bestLoops, stars };
}

/** Load the progress map from storage. Corrupt data yields an empty map. */
export function loadProgress(storage: StorageTarget): ProgressMap {
  const raw = storage.getItem(PROGRESS_KEY);
  if (raw === null) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {};
  }
  const out: Record<string, LevelProgress> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    const rec = coerceRecord(value);
    if (rec !== null) {
      out[key] = rec;
    }
  }
  return out;
}

/** Save the progress map to storage. */
export function saveProgress(storage: StorageTarget, progress: ProgressMap): void {
  storage.setItem(PROGRESS_KEY, JSON.stringify(progress));
}

/** Clear all stored progress. */
export function clearProgress(storage: StorageTarget): void {
  storage.removeItem(PROGRESS_KEY);
}

/** Validate and coerce parsed preferences. Malformed fields fall back to defaults. */
function coercePreferences(value: unknown): Preferences {
  if (typeof value !== 'object' || value === null) {
    return DEFAULT_PREFERENCES;
  }
  const rec = value as Record<string, unknown>;
  const palette = PALETTE_IDS.includes(rec['palette'] as PaletteId)
    ? (rec['palette'] as PaletteId)
    : DEFAULT_PREFERENCES.palette;
  const reducedMotion =
    typeof rec['reducedMotion'] === 'boolean' ? rec['reducedMotion'] : DEFAULT_PREFERENCES.reducedMotion;
  const speed =
    typeof rec['speed'] === 'number' ? clampSpeed(rec['speed']) : DEFAULT_PREFERENCES.speed;
  return { palette, reducedMotion, speed };
}

/** Load preferences from storage. Corrupt data yields the defaults. */
export function loadPreferences(storage: StorageTarget): Preferences {
  const raw = storage.getItem(PREFS_KEY);
  if (raw === null) {
    return DEFAULT_PREFERENCES;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT_PREFERENCES;
  }
  return coercePreferences(parsed);
}

/** Save preferences to storage. */
export function savePreferences(storage: StorageTarget, prefs: Preferences): void {
  storage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

/** Clear stored preferences. */
export function clearPreferences(storage: StorageTarget): void {
  storage.removeItem(PREFS_KEY);
}

/**
 * In-memory StorageTarget for tests and Node hosts without localStorage.
 */
export class MemoryStorage implements StorageTarget {
  private readonly map = new Map<string, string>();

  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }
}