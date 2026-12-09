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
  | { readonly type: 'share'; readonly url: string };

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

  constructor(options: UIAdapterOptions = {}) {
    this.keys = options.keys;
    this.url = options.url;
    this.onEvent = options.onEvent;
    this.levels = levelList();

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
    this.state = tick(this.state, action);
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
}