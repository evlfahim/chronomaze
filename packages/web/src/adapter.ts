/**
 * ChronoMaze UI adapter (step 15).
 *
 * Wires keyboard input to the pure simulation core and manages the run
 * lifecycle: movement (arrows/WASD), rewind-one-loop, restart, level select,
 * and URL-encoded seed sharing.
 *
 * The adapter is DOM-agnostic: it takes a `KeySource` (anything that can
 * deliver key events — a real window in the browser, a stub in tests) and a
 * `UrlTarget` (window.location-like), so the whole input pipeline is
 * integration-testable under plain node.
 *
 * Key bindings:
 *   ArrowUp / W / K        move up
 *   ArrowRight / D / L     move right
 *   ArrowDown / S / J      move down
 *   ArrowLeft / A / H      move left
 *   Z                      rewind one loop (undo the last completed loop)
 *   R                      restart the run
 *   [ / ]                  previous / next level
 *   - / =                  slower / faster playback speed (0.25x–4x)
 *   M                      toggle reduced motion
 *   P                      cycle colorblind-safe palette variant
 *   Enter                  confirm (no-op placeholder for future menus)
 *
 * Rewind semantics: the core's tick() is a pure function, so "rewind one
 * loop" is implemented by rebuilding the state from the echo history minus
 * its newest entry — the run returns to the state it was in just after the
 * most recent loop completed, with one fewer echo replaying.
 */

import {
  ACTION_IDLE,
  ACTION_LEFT,
  ACTION_RIGHT,
  ACTION_UP,
  ACTION_DOWN,
  createGame,
  tick,
  HAND_TUNED_LEVELS,
  GENERATED_LEVEL_COUNT,
  compileLevel,
  generateLevel,
} from '@chronomaze/core';
import type { Level, SimState } from '@chronomaze/core';
import { buildShareQuery, parseShareQuery, ShareError } from './share.js';
import {
  clampSpeed,
  DEFAULT_MOTION,
  nextSpeed,
  PALETTE_IDS,
  prevSpeed,
  speedToIntervalMs,
} from './a11y.js';
import type { MotionSettings, PaletteId } from './a11y.js';
import {
  DEFAULT_PREFERENCES,
  loadPreferences,
  loadProgress,
  recordCompletion,
  savePreferences,
  saveProgress,
} from './progress.js';
import type { Preferences, ProgressMap, StorageTarget } from './progress.js';

/** Error thrown when the adapter is driven with invalid input. */
export class UIError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UIError';
  }
}

/** A key event as the adapter sees it (KeyboardEvent-compatible). */
export interface KeyEvent {
  readonly key: string;
  /** Whether the event was consumed (so the host can preventDefault). */
  readonly handled?: boolean;
}

/**
 * Minimal key-event source. In the browser this is `window`; in tests it is a
 * stub that records listeners and lets the test dispatch synthetic events.
 */
export interface KeySource {
  addEventListener(type: 'keydown', listener: (event: KeyEvent) => void): void;
  removeEventListener(type: 'keydown', listener: (event: KeyEvent) => void): void;
}

/** Minimal URL target (window.location-compatible). */
export interface UrlTarget {
  readonly search: string;
  replace(url: string): void;
}

/** A level entry in the level select list. */
export interface LevelEntry {
  readonly id: string;
  readonly name: string;
  readonly level: Level;
}

/** Events the adapter emits (for hosts that want to react). */
export type UIEvent =
  | { readonly type: 'move'; readonly state: SimState }
  | { readonly type: 'rewind'; readonly state: SimState }
  | { readonly type: 'restart'; readonly state: SimState }
  | { readonly type: 'level'; readonly state: SimState }
  | { readonly type: 'share'; readonly url: string }
  | { readonly type: 'speed'; readonly speed: number }
  | { readonly type: 'motion'; readonly motion: MotionSettings }
  | { readonly type: 'palette'; readonly palette: PaletteId }
  | { readonly type: 'progress'; readonly progress: ProgressMap };

/** UI adapter options. */
export interface UIAdapterOptions {
  /** Key-event source (default: none — call `handleKey` directly). */
  readonly keys?: KeySource;
  /** URL target for share links (default: none). */
  readonly url?: UrlTarget;
  /** Initial seed (default: 0). */
  readonly seed?: number;
  /** Initial level id (default: first hand-tuned level). */
  readonly levelId?: string;
  /**
   * Persistence target (localStorage in the browser). When provided, the
   * adapter loads/saves progress and accessibility preferences, and records
   * completions automatically when a run is solved.
   */
  readonly storage?: StorageTarget;
  /** Event sink. */
  readonly onEvent?: (event: UIEvent) => void;
}

/** Movement action per key (lowercase key names). */
const KEY_TO_ACTION: Readonly<Record<string, number>> = {
  arrowup: ACTION_UP,
  w: ACTION_UP,
  k: ACTION_UP,
  arrowright: ACTION_RIGHT,
  d: ACTION_RIGHT,
  l: ACTION_RIGHT,
  arrowdown: ACTION_DOWN,
  s: ACTION_DOWN,
  j: ACTION_DOWN,
  arrowleft: ACTION_LEFT,
  a: ACTION_LEFT,
  h: ACTION_LEFT,
};

/** Keys the adapter consumes (for preventDefault decisions). */
const CONSUMED_KEYS: ReadonlySet<string> = new Set([
  ...Object.keys(KEY_TO_ACTION),
  'z',
  'r',
  '[',
  ']',
  '-',
  '=',
  'm',
  'p',
]);

/** Build the full level-select list: 12 hand-tuned + 20 generated. */
export function levelList(): LevelEntry[] {
  const entries: LevelEntry[] = [];
  for (const spec of HAND_TUNED_LEVELS) {
    entries.push({
      id: spec.id,
      name: spec.name,
      level: compileLevel(spec.map, {
        id: spec.id,
        name: spec.name,
        loopBudget: spec.loopBudget,
        par: spec.par,
      }),
    });
  }
  for (let i = 0; i < GENERATED_LEVEL_COUNT; i++) {
    const level = generateLevel(i);
    entries.push({ id: level.id, name: level.name, level });
  }
  // Generated ids are 1-based ('gen-01'..'gen-20'); the list order matches.
  return entries;
}

/**
 * The UI adapter: owns the current SimState and translates key events into
 * core ticks, rewinds, restarts, level switches, and share links.
 */
export class UIAdapter {
  private state: SimState;
  private readonly keys: KeySource | undefined;
  private readonly url: UrlTarget | undefined;
  private readonly onEvent: ((event: UIEvent) => void) | undefined;
  private readonly levels: readonly LevelEntry[];
  private levelIndex: number;
  private readonly listener: (event: KeyEvent) => void;
  private attached = false;
  private readonly storage: StorageTarget | undefined;
  private progress: ProgressMap;
  private prefs: Preferences;
  private motion: MotionSettings;
  private speed: number;
  private paletteId: PaletteId;

  constructor(options: UIAdapterOptions = {}) {
    this.keys = options.keys;
    this.url = options.url;
    this.onEvent = options.onEvent;
    this.levels = levelList();
    this.storage = options.storage;

    // Load persisted progress and accessibility preferences (defaults when
    // no storage target is attached or the stored data is corrupt).
    this.progress = this.storage !== undefined ? loadProgress(this.storage) : {};
    this.prefs = this.storage !== undefined ? loadPreferences(this.storage) : DEFAULT_PREFERENCES;
    this.motion = { enabled: this.prefs.reducedMotion || DEFAULT_MOTION.enabled };
    this.speed = clampSpeed(this.prefs.speed);
    this.paletteId = PALETTE_IDS.includes(this.prefs.palette)
      ? this.prefs.palette
      : DEFAULT_PREFERENCES.palette;

    // Resolve the starting level: explicit id > URL share query > first level.
    let seed = options.seed ?? 0;
    let levelId = options.levelId;
    if (levelId === undefined && this.url !== undefined && this.url.search.length > 0) {
      try {
        const share = parseShareQuery(this.url.search);
        seed = share.seed;
        levelId = share.levelId;
      } catch (e) {
        if (!(e instanceof ShareError)) throw e;
        // Malformed share query: fall back to defaults.
      }
    }
    if (levelId === undefined) {
      levelId = this.levels[0]!.id;
    }
    const index = this.levels.findIndex((entry) => entry.id === levelId);
    if (index < 0) {
      throw new UIError(`unknown level id: ${levelId}`);
    }
    this.levelIndex = index;
    this.state = createGame(this.levels[index]!.level, seed);

    this.listener = (event: KeyEvent): void => {
      this.handleKey(event.key);
    };
    if (this.keys !== undefined) {
      this.keys.addEventListener('keydown', this.listener);
      this.attached = true;
    }
  }

  /** Detach the key listener (idempotent). */
  detach(): void {
    if (this.attached && this.keys !== undefined) {
      this.keys.removeEventListener('keydown', this.listener);
      this.attached = false;
    }
  }

  /** The current simulation state. */
  getState(): SimState {
    return this.state;
  }

  /** The current level id. */
  getLevelId(): string {
    return this.levels[this.levelIndex]!.id;
  }

  /** All levels available for selection. */
  getLevels(): readonly LevelEntry[] {
    return this.levels;
  }

  /**
   * Handle one key press. Returns true if the key was consumed by the
   * adapter (movement, rewind, restart, level select).
   */
  handleKey(key: string): boolean {
    const lower = key.toLowerCase();

    const action = KEY_TO_ACTION[lower];
    if (action !== undefined) {
      this.step(action);
      return true;
    }

    switch (lower) {
      case 'z':
        this.rewind();
        return true;
      case 'r':
        this.restart();
        return true;
      case '[':
        this.selectLevel(this.levelIndex - 1);
        return true;
      case ']':
        this.selectLevel(this.levelIndex + 1);
        return true;
      case '-':
        this.setSpeed(prevSpeed(this.speed));
        return true;
      case '=':
        this.setSpeed(nextSpeed(this.speed));
        return true;
      case 'm':
        this.toggleReducedMotion();
        return true;
      case 'p':
        this.cyclePalette();
        return true;
      default:
        return CONSUMED_KEYS.has(lower) ? true : false;
    }
  }

  /** Apply one movement tick to the simulation. */
  step(action: number): void {
    if (this.state.status === 'failed') {
      // A failed run is frozen; the player must restart or rewind.
      return;
    }
    const prev = this.state;
    this.state = tick(this.state, action);
    // Record progress when a run transitions into 'solved'.
    if (prev.status !== 'solved' && this.state.status === 'solved') {
      this.recordSolved();
    }
    this.onEvent?.({ type: 'move', state: this.state });
  }

  /**
   * Rewind one loop: drop the newest completed echo and return to the state
   * just after the previous loop completed. No-op when no loops are
   * completed. The rewind restores the loop budget spent by the dropped loop.
   */
  rewind(): void {
    if (this.state.echoes.length === 0) {
      return;
    }
    const echoes = this.state.echoes.slice(0, -1);
    // Rebuild the state as it was right after the dropped loop completed:
    // player back at start, budget restored, echoes minus the newest.
    this.state = {
      ...this.state,
      echoes,
      currentLoop: [],
      x: this.state.level.start.x,
      y: this.state.level.start.y,
      loopsUsed: this.state.loopsUsed - 1,
      loopsRemaining: this.state.loopsRemaining + 1,
      status: 'playing',
      lastAction: ACTION_IDLE,
      loopActive: true,
      // The tick counter keeps advancing (it is metadata for the HUD); the
      // echo timelines are indexed per loop, so alignment is preserved.
      loopStartTick: this.state.tick + 1,
    };
    this.onEvent?.({ type: 'rewind', state: this.state });
  }

  /** Restart the current level with the same seed. */
  restart(): void {
    this.state = createGame(this.state.level, this.state.seed);
    this.onEvent?.({ type: 'restart', state: this.state });
  }

  /**
   * Select a level by index (clamped to the pack bounds). No-op when the
   * index is out of range.
   */
  selectLevel(index: number): void {
    if (index < 0 || index >= this.levels.length) {
      return;
    }
    this.levelIndex = index;
    this.state = createGame(this.levels[index]!.level, this.state.seed);
    this.onEvent?.({ type: 'level', state: this.state });
  }

  /** Select a level by id. Throws UIError for unknown ids. */
  selectLevelById(levelId: string): void {
    const index = this.levels.findIndex((entry) => entry.id === levelId);
    if (index < 0) {
      throw new UIError(`unknown level id: ${levelId}`);
    }
    this.selectLevel(index);
  }

  /**
   * Build the share URL for the current run and (when a URL target is
   * attached) replace the current URL with it. Returns the query string.
   */
  share(): string {
    const query = buildShareQuery(this.state.seed, this.getLevelId());
    if (this.url !== undefined) {
      this.url.replace(`?${query}`);
    }
    this.onEvent?.({ type: 'share', url: `?${query}` });
    return query;
  }

  // ---------------------------------------------------------------------
  // Accessibility: playback speed, reduced motion, palette, progress.
  // ---------------------------------------------------------------------

  /**
   * Set the playback speed (clamped to 0.25–4). Persists when a storage
   * target is attached. Returns the applied speed.
   */
  setSpeed(speed: number): number {
    this.speed = clampSpeed(speed);
    this.persistPrefs();
    this.onEvent?.({ type: 'speed', speed: this.speed });
    return this.speed;
  }

  /** The current playback speed multiplier. */
  getSpeed(): number {
    return this.speed;
  }

  /** Milliseconds between ticks at the current speed (for host tick loops). */
  getTickIntervalMs(): number {
    return speedToIntervalMs(this.speed);
  }

  /** Toggle reduced motion. Persists when a storage target is attached. */
  toggleReducedMotion(): MotionSettings {
    this.motion = { enabled: !this.motion.enabled };
    this.persistPrefs();
    this.onEvent?.({ type: 'motion', motion: this.motion });
    return this.motion;
  }

  /** The current motion settings. */
  getMotion(): MotionSettings {
    return this.motion;
  }

  /** Cycle to the next colorblind-safe palette variant. Persists. */
  cyclePalette(): PaletteId {
    const idx = PALETTE_IDS.indexOf(this.paletteId);
    this.paletteId = PALETTE_IDS[(idx + 1) % PALETTE_IDS.length]!;
    this.persistPrefs();
    this.onEvent?.({ type: 'palette', palette: this.paletteId });
    return this.paletteId;
  }

  /** Set the palette variant by id. Throws UIError for unknown ids. */
  setPalette(palette: PaletteId): void {
    if (!PALETTE_IDS.includes(palette)) {
      throw new UIError(`unknown palette id: ${palette}`);
    }
    this.paletteId = palette;
    this.persistPrefs();
    this.onEvent?.({ type: 'palette', palette });
  }

  /** The current palette variant id. */
  getPalette(): PaletteId {
    return this.paletteId;
  }

  /** The persisted progress map (empty when no storage is attached). */
  getProgress(): ProgressMap {
    return this.progress;
  }

  /** The current accessibility preferences snapshot. */
  getPreferences(): Preferences {
    return { palette: this.paletteId, reducedMotion: this.motion.enabled, speed: this.speed };
  }

  /**
   * Record the current run as completed: loops used = loops spent so far,
   * stars derived from the level's par (3 = at or under par, 2 = par + 1,
   * 1 = deeper). Persists when a storage target is attached.
   */
  recordSolved(): void {
    const loopsUsed = this.state.level.loopBudget - this.state.loopsRemaining;
    const par = this.state.level.par;
    const stars = loopsUsed <= par ? 3 : loopsUsed <= par + 1 ? 2 : 1;
    this.progress = recordCompletion(this.progress, this.getLevelId(), loopsUsed, stars);
    if (this.storage !== undefined) {
      saveProgress(this.storage, this.progress);
    }
    this.onEvent?.({ type: 'progress', progress: this.progress });
  }

  /** Persist the current preferences snapshot (no-op without storage). */
  private persistPrefs(): void {
    if (this.storage !== undefined) {
      savePreferences(this.storage, this.getPreferences());
    }
  }
}