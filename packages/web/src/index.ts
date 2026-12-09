/**
 * @chronomaze/web — thin adapter over the pure core.
 *
 * This is the only package that touches the DOM. It re-exports the core API
 * so hosts can depend on a single package while still getting the pure core.
 */
export { CORE_VERSION, fnv1a } from '@chronomaze/core';

export {
  renderFrame,
  DEFAULT_PALETTE,
  RenderError,
} from './renderer.js';
export type { DrawContext, RenderOptions, Palette } from './renderer.js';

export {
  UIAdapter,
  UIError,
  levelList,
} from './adapter.js';
export type {
  UIAdapterOptions,
  UIEvent,
  KeyEvent,
  KeySource,
  UrlTarget,
  LevelEntry,
} from './adapter.js';

export {
  SEED_LENGTH,
  ShareError,
  encodeSeed,
  decodeSeed,
  buildShareQuery,
  parseShareQuery,
  resolveLevelById,
  isKnownLevelId,
} from './share.js';
export type { ShareInfo } from './share.js';

export {
  PALETTES,
  PALETTE_IDS,
  DEFAULT_MOTION,
  SPEEDS,
  MIN_SPEED,
  MAX_SPEED,
  DEFAULT_SPEED,
  BASE_TICK_INTERVAL_MS,
  speedToIntervalMs,
  clampSpeed,
  nextSpeed,
  prevSpeed,
} from './a11y.js';
export type { PaletteId, MotionSettings } from './a11y.js';

export {
  PROGRESS_KEY,
  PREFS_KEY,
  DEFAULT_PREFERENCES,
  recordCompletion,
  getProgress,
  loadProgress,
  saveProgress,
  clearProgress,
  loadPreferences,
  savePreferences,
  clearPreferences,
  MemoryStorage,
} from './progress.js';
export type { LevelProgress, ProgressMap, Preferences, StorageTarget } from './progress.js';

export {
  APIError,
  ChronoMazeAPI,
  resolveLevel,
  registerElement,
} from './api.js';
export type {
  CreateGameOptions,
  GameEvent,
  GameEventType,
  RunSnapshot,
  Unsubscribe,
} from './api.js';

export { defineChronoMazeElement } from './element.js';
export type { ChronoMazeElementHost } from './element.js';

/** Returns the web adapter version string. */
export const WEB_VERSION = '0.1.0';