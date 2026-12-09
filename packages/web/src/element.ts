/**
 * The `<chrono-maze>` custom element (step 17).
 *
 * A self-contained embeddable game element: drop `<chrono-maze level="hand-01"
 * seed="123456"></chrono-maze>` into any page and it renders the canvas,
 * handles keyboard input, and drives the ChronoMazeAPI on a timer. Hosts can
 * reach the underlying API via `getApi()` and subscribe to events via the
 * element's own `onEvent()` (which forwards the API's event bus).
 *
 * This is the only DOM-dependent module of the plugin surface. It is loaded
 * lazily by `registerElement()` in api.ts so Node hosts never import it.
 */

import { ACTION_IDLE, ACTION_LEFT, ACTION_RIGHT, ACTION_UP, ACTION_DOWN } from '@chronomaze/core';
import type { Level, SimState } from '@chronomaze/core';
import { ChronoMazeAPI, APIError } from './api.js';
import type { GameEvent, GameEventType, Unsubscribe } from './api.js';
import { renderFrame, DEFAULT_PALETTE } from './renderer.js';
import type { DrawContext, RenderOptions } from './renderer.js';
import { BASE_TICK_INTERVAL_MS, clampSpeed } from './a11y.js';

/** Key bindings for keyboard-only play inside the element. */
const KEY_TO_ACTION: Readonly<Record<string, number>> = {
  arrowup: ACTION_UP,
  w: ACTION_UP,
  arrowright: ACTION_RIGHT,
  d: ACTION_RIGHT,
  arrowdown: ACTION_DOWN,
  s: ACTION_DOWN,
  arrowleft: ACTION_LEFT,
  a: ACTION_LEFT,
};

/** Minimal canvas surface the element needs. */
interface CanvasLike {
  width: number;
  height: number;
  getContext(contextId: string): unknown;
}

/**
 * Define (once) and return the `<chrono-maze>` custom element constructor.
 * The class extends HTMLElement when available; in DOM-less environments it
 * falls back to a plain base class so the module can still be imported and
 * its logic inspected.
 */
export function defineChronoMazeElement(): CustomElementConstructor {
  const registry = (globalThis as { customElements?: CustomElementRegistry }).customElements;
  if (registry === undefined) {
    throw new APIError('custom element registration requires a DOM environment');
  }
  if (registry.get('chrono-maze') === undefined) {
    const HTMLElementCtor = (globalThis as { HTMLElement?: { new (): object } }).HTMLElement;
    if (HTMLElementCtor === undefined) {
      throw new APIError('chrono-maze element requires a DOM environment');
    }
    const Base = HTMLElementCtor;
    registry.define('chrono-maze', buildElementClass(Base));
  }
  const ctor = registry.get('chrono-maze');
  if (ctor === undefined) {
    throw new APIError('failed to define <chrono-maze>');
  }
  return ctor;
}

/**
 * Build the element class. `Base` is HTMLElement in the browser or a plain
 * class in DOM-less environments. The returned class implements the
 * ChronoMazeElementHost interface below.
 */
function buildElementClass(Base: { new (): object }): CustomElementConstructor {
  // The base class is opaque (HTMLElement in the browser, a plain class in
  // DOM-less environments), so the returned class is cast through unknown to
  // satisfy CustomElementConstructor's HTMLElement requirements.
  return class ChronoMazeElement extends Base implements ChronoMazeElementHost {
    private game: ChronoMazeAPI | null = null;
    private timer: ReturnType<typeof setInterval> | null = null;
    private speed = 1;
    private readonly keyHandler = (event: Event): void => {
      const key = (event as { key?: string }).key?.toLowerCase();
      if (key === undefined) return;
      const action = KEY_TO_ACTION[key];
      if (action !== undefined) {
        this.game?.setInput(action);
        this.game?.tick();
        this.render();
        return;
      }
      if (key === 'r') {
        this.game?.restart();
        this.render();
      }
    };

    connectedCallback(): void {
      if (this.game !== null) return;
      const attrs = (this as unknown as { getAttribute(name: string): string | null });
      const level = attrs.getAttribute('level') ?? undefined;
      const seedAttr = attrs.getAttribute('seed');
      const seed = seedAttr !== null ? Number.parseInt(seedAttr, 36) >>> 0 : 0;
      this.game = ChronoMazeAPI.createGame(level, { seed });
      this.attachShadow();
      this.attachInput();
      this.startLoop();
      this.render();
    }

    disconnectedCallback(): void {
      this.stopLoop();
      this.game = null;
    }

    /** The underlying plugin API (null before connectedCallback). */
    getApi(): ChronoMazeAPI | null {
      return this.game;
    }

    /** Forward the API event bus to a host handler. */
    onEvent(handler: (event: GameEvent) => void): Unsubscribe {
      if (this.game === null) {
        throw new APIError('element not connected');
      }
      return this.game.onEvent(handler);
    }

    /** Subscribe to one event type on the API bus. */
    on(type: GameEventType, handler: (event: GameEvent) => void): Unsubscribe {
      if (this.game === null) {
        throw new APIError('element not connected');
      }
      return this.game.on(type, handler);
    }

    /** Set the playback speed (0.25–4). */
    setSpeed(speed: number): void {
      this.speed = clampSpeed(speed);
      this.startLoop();
    }

    private attachShadow(): void {
      const root = (this as unknown as { shadowRoot: ShadowRoot | null }).shadowRoot;
      if (root !== null) return;
      const host = this as unknown as { attachShadow(init: { mode: string }): ShadowRoot };
      const shadow = host.attachShadow({ mode: 'open' });
      const canvas = document.createElement('canvas');
      canvas.setAttribute('tabindex', '0');
      canvas.setAttribute('role', 'application');
      canvas.setAttribute('aria-label', 'ChronoMaze game');
      shadow.appendChild(canvas);
    }

    private attachInput(): void {
      (this as unknown as { addEventListener(type: string, l: (e: Event) => void): void }).addEventListener(
        'keydown',
        this.keyHandler,
      );
    }

    private startLoop(): void {
      this.stopLoop();
      if (this.game === null) return;
      const interval = Math.max(16, Math.round(BASE_TICK_INTERVAL_MS / this.speed));
      this.timer = setInterval(() => {
        this.game?.setInput(ACTION_IDLE);
        this.game?.tick();
        this.render();
      }, interval);
    }

    private stopLoop(): void {
      if (this.timer !== null) {
        clearInterval(this.timer);
        this.timer = null;
      }
    }

    private render(): void {
      const game = this.game;
      if (game === null) return;
      const root = (this as unknown as { shadowRoot: ShadowRoot | null }).shadowRoot;
      const canvas = root?.querySelector('canvas') as unknown as CanvasLike | null;
      if (canvas === null) return;
      const state: SimState = game.getState();
      const level: Level = state.level;
      const cellSize = 24;
      canvas.width = level.width * cellSize + 16;
      canvas.height = level.height * cellSize + 16;
      const ctx = canvas.getContext('2d') as unknown as DrawContext | null;
      if (ctx === null) return;
      const options: RenderOptions = { cellSize, palette: DEFAULT_PALETTE };
      renderFrame(ctx, state, options);
    }
  } as unknown as CustomElementConstructor;
}

/** The public surface of the `<chrono-maze>` element (for hosts + tests). */
export interface ChronoMazeElementHost {
  connectedCallback(): void;
  disconnectedCallback(): void;
  getApi(): ChronoMazeAPI | null;
  onEvent(handler: (event: GameEvent) => void): Unsubscribe;
  on(type: GameEventType, handler: (event: GameEvent) => void): Unsubscribe;
  setSpeed(speed: number): void;
}

// Define the element at module load when a DOM registry exists.
if ((globalThis as { customElements?: CustomElementRegistry }).customElements !== undefined) {
  defineChronoMazeElement();
}