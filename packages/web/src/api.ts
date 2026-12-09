/**
 * ChronoMaze plugin surface (step 17).
 *
 * `ChronoMazeAPI` is the embedding contract for host applications: a small,
 * DOM-free facade over the pure core plus a typed event bus. A host creates a
 * game, drives it with `tick()` from its own loop (or `requestAnimationFrame`),
 * feeds input with `setInput()`, snapshots runs with `serialize()`, and
 * subscribes to game events with `onEvent()`.
 *
 * This module never touches DOM, window, or canvas APIs, so it runs unchanged
 * in Node, a worker, or a browser. The `<chrono-maze>` custom element
 * (element.ts) is the only DOM-dependent piece of the plugin surface and is
 * registered lazily via `registerElement()`.
 */

import {
  ACTION_IDLE,
  ACTION_LEFT,
  ACTION_RIGHT,
  ACTION_UP,
  ACTION_DOWN,
  createGame,
  tick,
  stateHash,
  serializeTimeline,
  deserializeTimeline,
  solveLevel,
  HAND_TUNED_LEVELS,
  GENERATED_LEVEL_COUNT,
  compileLevel,
  generateLevel,
  loadLevelFromJSON,
  gateIsOpen,
  anchorEchoes,
} from '@chronomaze/core';
import type { Level, SimState, SolveResult, SolutionLoop } from '@chronomaze/core';

/** Error thrown when the plugin API is driven with invalid input. */
export class APIError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'APIError';
  }
}

/**
 * A game event as emitted on the bus. Hosts subscribe with `onEvent()` to
 * render their own HUD:
 *  - 'tick':    every simulation tick (state included)
 *  - 'move':    a movement tick that changed the player's position
 *  - 'blocked': a movement tick blocked by a wall or a closed gate
 *  - 'gate':    a gate changed open/closed state (gateId + nowOpen)
 *  - 'paradox': an echo collision fired (budget decremented)
 *  - 'loop':    a loop completed (the run is solved; echo recorded)
 *  - 'failed':  the loop budget hit zero
 *  - 'rewind':  one loop was rewound (newest echo dropped)
 *  - 'restart': the run restarted with the same seed
 *  - 'level':   a new level was loaded
 */
export type GameEvent =
  | { readonly type: 'tick'; readonly state: SimState }
  | { readonly type: 'move'; readonly state: SimState }
  | { readonly type: 'blocked'; readonly state: SimState }
  | { readonly type: 'gate'; readonly state: SimState; readonly gateId: string; readonly nowOpen: boolean }
  | { readonly type: 'paradox'; readonly state: SimState }
  | { readonly type: 'loop'; readonly state: SimState }
  | { readonly type: 'failed'; readonly state: SimState }
  | { readonly type: 'rewind'; readonly state: SimState }
  | { readonly type: 'restart'; readonly state: SimState }
  | { readonly type: 'level'; readonly state: SimState };

/** A game event type, for `onEvent(type, handler)` subscriptions. */
export type GameEventType = GameEvent['type'];

/** An event-bus unsubscribe function. */
export type Unsubscribe = () => void;

/** Options for `createGame`. */
export interface CreateGameOptions {
  /** Run seed (default 0). Identifies the run for sharing. */
  readonly seed?: number;
  /**
   * Level to play. Either a parsed Level, a level JSON string, or a level id
   * from the bundled pack ('hand-01'..'hand-12', 'gen-01'..'gen-20').
   * Defaults to the first hand-tuned level.
   */
  readonly level?: Level | string;
}

/** A compact, shareable snapshot of a run. */
export interface RunSnapshot {
  /** Run seed. */
  readonly seed: number;
  /** Level id. */
  readonly levelId: string;
  /**
   * The full level document, embedded so `restore()` works for custom levels
   * that are not part of the bundled pack.
   */
  readonly level?: Level;
  /** Total ticks elapsed. */
  readonly tick: number;
  /** Completed loops. */
  readonly loopsUsed: number;
  /** Loops remaining. */
  readonly loopsRemaining: number;
  /** Lifecycle status. */
  readonly status: SimState['status'];
  /** Paradox collisions so far. */
  readonly paradoxCount: number;
  /** Completed echo timelines, compactly serialized (oldest first). */
  readonly echoes: readonly string[];
}

/** Movement action codes accepted by `setInput`. */
const MOVEMENT_ACTIONS: ReadonlySet<number> = new Set([
  ACTION_IDLE,
  ACTION_UP,
  ACTION_RIGHT,
  ACTION_DOWN,
  ACTION_LEFT,
]);

/**
 * Resolve a level reference (parsed Level, JSON string, or bundled-pack id)
 * into a Level. Throws APIError for unknown ids or malformed JSON.
 *
 * Note: the returned level is the pack's authored document; the run seed is
 * applied afterwards by `createGame`, which re-derives bundled-pack mazes
 * from the seed (step 21).
 */
export function resolveLevel(level: Level | string | undefined): Level {
  if (level === undefined) {
    const spec = HAND_TUNED_LEVELS[0]!;
    return compileLevel(spec.map, {
      id: spec.id,
      name: spec.name,
      loopBudget: spec.loopBudget,
      par: spec.par,
    });
  }
  if (typeof level !== 'string') {
    return level;
  }
  // Bundled-pack ids: hand-tuned first, then generated.
  for (const spec of HAND_TUNED_LEVELS) {
    if (spec.id === level) {
      return compileLevel(spec.map, {
        id: spec.id,
        name: spec.name,
        loopBudget: spec.loopBudget,
        par: spec.par,
      });
    }
  }
  for (let i = 0; i < GENERATED_LEVEL_COUNT; i++) {
    const generated = generateLevel(i);
    if (generated.id === level) {
      return generated;
    }
  }
  // Otherwise treat the string as level JSON.
  try {
    return loadLevelFromJSON(level);
  } catch {
    throw new APIError(`unknown level id or malformed level JSON: ${level.slice(0, 40)}`);
  }
}

/**
 * The ChronoMaze plugin API: a DOM-free facade over the pure core with a
 * typed event bus. Create one with `createGame()`, drive it with `tick()`,
 * and subscribe to events with `onEvent()`.
 */
export class ChronoMazeAPI {
  private state: SimState;
  private readonly listeners: Array<(event: GameEvent) => void> = [];
  private readonly typedListeners: Map<GameEventType, Set<(event: GameEvent) => void>> = new Map();
  /** Gate open/closed state per gate id, tracked for 'gate' events. */
  private readonly gateOpen: Map<string, boolean> = new Map();

  private constructor(state: SimState) {
    this.state = state;
    this.syncGateState();
  }

  /**
   * Create a game for a level. `level` may be a parsed Level, a level JSON
   * string, or a bundled-pack level id; `options.seed` sets the run seed.
   */
  static createGame(level: Level | string | undefined, options: CreateGameOptions = {}): ChronoMazeAPI {
    const resolved = resolveLevel(level);
    const seed = options.seed ?? 0;
    if (!Number.isInteger(seed)) {
      throw new APIError(`seed must be an integer, got ${seed}`);
    }
    return new ChronoMazeAPI(createGame(resolved, seed));
  }

  /** The current simulation state (immutable snapshot). */
  getState(): SimState {
    return this.state;
  }

  /** The current level. */
  getLevel(): Level {
    return this.state.level;
  }

  /** The run seed. */
  getSeed(): number {
    return this.state.seed;
  }

  /** The current lifecycle status. */
  getStatus(): SimState['status'] {
    return this.state.status;
  }

  /** Stable hash of the current state (regression tests / HUD). */
  hash(): string {
    return stateHash(this.state);
  }

  /**
   * Queue the input for the next tick. `input` must be one of the ACTION_*
   * movement codes (default ACTION_IDLE). Returns this API for chaining.
   */
  setInput(input: number = ACTION_IDLE): this {
    if (!MOVEMENT_ACTIONS.has(input)) {
      throw new APIError(`setInput expects a movement action, got ${input}`);
    }
    this.pendingInput = input;
    return this;
  }

  private pendingInput: number = ACTION_IDLE;

  /**
   * Advance the simulation by one tick using the queued input (or IDLE), then
   * emit the resulting events on the bus. Returns the new state.
   */
  tick(): SimState {
    const input = this.pendingInput;
    this.pendingInput = ACTION_IDLE;
    const prev = this.state;
    const next = tick(prev, input);
    this.state = next;

    // Gate transitions: emit one event per gate that changed state.
    this.syncGateState();

    if (next.paradoxCount > prev.paradoxCount) {
      this.emit({ type: 'paradox', state: next });
      if (next.status === 'failed' && prev.status !== 'failed') {
        this.emit({ type: 'failed', state: next });
      }
    } else if (next.status === 'solved' && prev.status !== 'solved') {
      this.emit({ type: 'loop', state: next });
    } else if (next.status === 'failed' && prev.status !== 'failed') {
      this.emit({ type: 'failed', state: next });
    } else if (input !== ACTION_IDLE) {
      const moved = next.x !== prev.x || next.y !== prev.y;
      this.emit({ type: moved ? 'move' : 'blocked', state: next });
    }
    this.emit({ type: 'tick', state: next });
    return next;
  }

  /**
   * Drive N ticks headlessly with the given input script (one action per
   * tick; shorter scripts repeat IDLE). Returns the final state.
   */
  run(script: readonly number[]): SimState {
    for (let i = 0; i < script.length; i++) {
      this.setInput(script[i]!);
      this.tick();
    }
    return this.state;
  }

  /**
   * Rewind one loop: drop the newest completed echo and restore the loop
   * budget it spent. No-op when no loops are completed.
   */
  rewind(): void {
    if (this.state.echoes.length === 0) {
      return;
    }
    const echoes = this.state.echoes.slice(0, -1);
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
      loopStartTick: this.state.tick + 1,
    };
    this.pendingInput = ACTION_IDLE;
    this.syncGateState();
    this.emit({ type: 'rewind', state: this.state });
  }

  /** Restart the run with the same level and seed. */
  restart(): void {
    this.state = createGame(this.state.level, this.state.seed);
    this.pendingInput = ACTION_IDLE;
    this.syncGateState();
    this.emit({ type: 'restart', state: this.state });
  }

  /**
   * Load a new level (Level object, JSON string, or bundled-pack id), keeping
   * the current seed. Throws APIError for unknown ids.
   */
  setLevel(level: Level | string): void {
    this.state = createGame(resolveLevel(level), this.state.seed);
    this.pendingInput = ACTION_IDLE;
    this.syncGateState();
    this.emit({ type: 'level', state: this.state });
  }

  /**
   * Serialize the run into a compact, shareable snapshot: seed + level id +
   * the compactly serialized echo timelines. The level document itself is
   * embedded so `restore()` works for custom levels too.
   */
  serialize(): RunSnapshot {
    return {
      seed: this.state.seed,
      levelId: this.state.level.id,
      level: this.state.level,
      tick: this.state.tick,
      loopsUsed: this.state.loopsUsed,
      loopsRemaining: this.state.loopsRemaining,
      status: this.state.status,
      paradoxCount: this.state.paradoxCount,
      echoes: this.state.echoes.map((echo) => serializeTimeline(echo)),
    };
  }

  /**
   * Restore a run from a snapshot produced by `serialize()`. The embedded
   * level document and the echo timelines are deserialized losslessly.
   */
  static restore(snapshot: RunSnapshot): ChronoMazeAPI {
    const level = snapshot.level !== undefined ? resolveLevel(snapshot.level) : resolveLevel(snapshot.levelId);
    const api = ChronoMazeAPI.createGame(level, { seed: snapshot.seed });
    const echoes = snapshot.echoes.map((text) => deserializeTimeline(text));
    api.state = {
      ...api.state,
      echoes,
      tick: snapshot.tick,
      loopsUsed: snapshot.loopsUsed,
      loopsRemaining: snapshot.loopsRemaining,
      status: snapshot.status,
      paradoxCount: snapshot.paradoxCount,
      loopStartTick: snapshot.tick + 1,
    };
    api.syncGateState();
    return api;
  }

  /**
   * Solve the current level with the core's state-space solver and replay the
   * winning script through this API, emitting events as it goes. Returns the
   * solver's verdict.
   */
  solve(): SolveResult {
    const result = solveLevel(this.state.level);
    if (result.solvable && result.solution !== null) {
      const script: number[] = [];
      for (const loop of result.solution as readonly SolutionLoop[]) {
        script.push(...loop.script);
      }
      this.run(script);
    }
    return result;
  }

  /**
   * Subscribe to every game event. Returns an unsubscribe function.
   */
  onEvent(handler: (event: GameEvent) => void): Unsubscribe {
    this.listeners.push(handler);
    return () => {
      const i = this.listeners.indexOf(handler);
      if (i >= 0) {
        this.listeners.splice(i, 1);
      }
    };
  }

  /**
   * Subscribe to one event type. Returns an unsubscribe function.
   */
  on(type: GameEventType, handler: (event: GameEvent) => void): Unsubscribe {
    let set = this.typedListeners.get(type);
    if (set === undefined) {
      set = new Set();
      this.typedListeners.set(type, set);
    }
    set.add(handler);
    return () => {
      set!.delete(handler);
    };
  }

  /** Remove every listener (used on teardown). */
  removeAllListeners(): void {
    this.listeners.length = 0;
    this.typedListeners.clear();
  }

  /** Emit one event to all subscribers (snapshot of the listener list). */
  private emit(event: GameEvent): void {
    for (const handler of this.listeners.slice()) {
      handler(event);
    }
    const set = this.typedListeners.get(event.type);
    if (set !== undefined) {
      for (const handler of [...set]) {
        handler(event);
      }
    }
  }

  /** Recompute per-gate open state and emit 'gate' events for transitions. */
  private syncGateState(): void {
    const { level } = this.state;
    const anchors = anchorEchoes(level);
    for (const gate of level.gates) {
      const open = gateIsOpen(level, this.state.echoes, this.state.loopStartTick, this.state.tick, gate, anchors);
      const prev = this.gateOpen.get(gate.id);
      if (prev !== undefined && prev !== open) {
        this.emit({ type: 'gate', state: this.state, gateId: gate.id, nowOpen: open });
      }
      this.gateOpen.set(gate.id, open);
    }
  }
}

/**
 * Register the `<chrono-maze>` custom element. Safe to call in any environment
 * with `customElements` defined; throws APIError otherwise. Returns the
 * constructor so hosts can extend or introspect it.
 */
export function registerElement(): CustomElementConstructor {
  const registry = (globalThis as { customElements?: CustomElementRegistry }).customElements;
  if (registry === undefined) {
    throw new APIError('custom element registration requires a DOM environment');
  }
  if (registry.get('chrono-maze') !== undefined) {
    return registry.get('chrono-maze')!;
  }
  // Lazy import keeps this module DOM-free at load time.
  void import('./element.js');
  const ctor = registry.get('chrono-maze');
  if (ctor === undefined) {
    throw new APIError('failed to register <chrono-maze>');
  }
  return ctor;
}