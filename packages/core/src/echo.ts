/**
 * Pure echo recorder for ChronoMaze.
 *
 * Captures per-tick occupancy (player position) and the action taken on that
 * tick into a compact, deterministic timeline that can be serialized to a
 * short string (for URLs / save files) and deserialized back losslessly.
 *
 * Pure module: no DOM, no randomness. The same sequence of record() calls
 * always produces byte-identical serialization.
 */

/** Actions the player (or an echo) can take on a tick. */
export const ACTION_IDLE = 0;
export const ACTION_UP = 1;
export const ACTION_RIGHT = 2;
export const ACTION_DOWN = 3;
export const ACTION_LEFT = 4;
/** Collided with a past-self echo: paradox reset fired this tick. */
export const ACTION_PARADOX = 5;
/** Player rewound one loop. */
export const ACTION_REWIND = 6;
/** Player reached the goal; loop complete. */
export const ACTION_SOLVED = 7;

/** Numeric action code -> single character used in serialization. */
const ACTION_CHARS = '01234567' as const;
/** Character -> numeric action code. */
const ACTION_FROM_CHAR: Record<string, number> = {};
for (let i = 0; i < ACTION_CHARS.length; i++) {
  ACTION_FROM_CHAR[ACTION_CHARS[i]!] = i;
}

/** A single recorded tick: occupancy + action. */
export interface EchoTick {
  /** Zero-based tick index within the timeline. */
  readonly tick: number;
  /** Player x coordinate on this tick. */
  readonly x: number;
  /** Player y coordinate on this tick. */
  readonly y: number;
  /** One of the ACTION_* constants. */
  readonly action: number;
}

/** A complete echo timeline: an ordered list of ticks over a grid. */
export interface EchoTimeline {
  readonly width: number;
  readonly height: number;
  readonly ticks: readonly EchoTick[];
}

/** Error thrown when recording or deserializing invalid echo data. */
export class EchoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EchoError';
  }
}

/**
 * Records a run tick by tick. Each call appends one tick; positions are
 * validated against the grid bounds and actions against the known set.
 */
export class EchoRecorder {
  readonly width: number;
  readonly height: number;
  private readonly recorded: EchoTick[] = [];

  constructor(width: number, height: number) {
    if (!Number.isInteger(width) || width <= 0 || width > 64) {
      throw new EchoError(`width must be an integer in [1, 64], got ${width}`);
    }
    if (!Number.isInteger(height) || height <= 0 || height > 64) {
      throw new EchoError(`height must be an integer in [1, 64], got ${height}`);
    }
    this.width = width;
    this.height = height;
  }

  /** Number of ticks recorded so far. */
  get length(): number {
    return this.recorded.length;
  }

  /** All recorded ticks (immutable snapshot view). */
  get ticks(): readonly EchoTick[] {
    return this.recorded;
  }

  /**
   * Record one tick. Throws EchoError if the position is out of bounds or
   * the action is not a known action code.
   */
  record(x: number, y: number, action: number): void {
    if (!Number.isInteger(x) || x < 0 || x >= this.width) {
      throw new EchoError(`x=${x} out of bounds for width ${this.width}`);
    }
    if (!Number.isInteger(y) || y < 0 || y >= this.height) {
      throw new EchoError(`y=${y} out of bounds for height ${this.height}`);
    }
    if (!Number.isInteger(action) || action < 0 || action >= ACTION_CHARS.length) {
      throw new EchoError(`unknown action code ${action}`);
    }
    this.recorded.push({ tick: this.recorded.length, x, y, action });
  }

  /** Build the timeline object for everything recorded so far. */
  toTimeline(): EchoTimeline {
    return {
      width: this.width,
      height: this.height,
      ticks: this.recorded.map((t) => ({ ...t })),
    };
  }

  /** Serialize the recorded timeline to a compact string. */
  serialize(): string {
    return serializeTimeline(this.toTimeline());
  }
}

/**
 * Serialize a timeline to a compact string.
 *
 * Format: `ce1:<w>x<h>:<n>:<hex payload>` where the payload holds, per tick,
 * one action char followed by x and y as two hex bytes (grids are <= 64x64,
 * so one byte per coordinate is enough).
 */
export function serializeTimeline(timeline: EchoTimeline): string {
  const { width, height, ticks } = timeline;
  let payload = '';
  for (const t of ticks) {
    if (t.action < 0 || t.action >= ACTION_CHARS.length) {
      throw new EchoError(`tick ${t.tick}: unknown action code ${t.action}`);
    }
    payload += ACTION_CHARS[t.action]!;
    payload += t.x.toString(16).padStart(2, '0');
    payload += t.y.toString(16).padStart(2, '0');
  }
  return `ce1:${width}x${height}:${ticks.length}:${payload}`;
}

/**
 * Parse a serialized timeline string. Throws EchoError on malformed input.
 * The result is losslessly equal to the timeline that was serialized.
 */
export function deserializeTimeline(text: string): EchoTimeline {
  const m = /^ce1:(\d+)x(\d+):(\d+):([0-9a-f]*)$/.exec(text);
  if (!m) {
    throw new EchoError(`malformed echo timeline: ${text.slice(0, 40)}`);
  }
  const width = Number(m[1]);
  const height = Number(m[2]);
  const count = Number(m[3]!);
  const payload = m[4]!;
  if (width < 1 || width > 64 || height < 1 || height > 64) {
    throw new EchoError(`grid dimensions out of range: ${width}x${height}`);
  }
  if (payload.length !== count * 5) {
    throw new EchoError(
      `payload length ${payload.length} does not match tick count ${count} (expected ${count * 5})`,
    );
  }
  const ticks: EchoTick[] = [];
  for (let i = 0; i < count; i++) {
    const actionChar = payload[i * 5]!;
    const action = ACTION_FROM_CHAR[actionChar];
    if (action === undefined) {
      throw new EchoError(`tick ${i}: unknown action char "${actionChar}"`);
    }
    const x = parseInt(payload.slice(i * 5 + 1, i * 5 + 3), 16);
    const y = parseInt(payload.slice(i * 5 + 3, i * 5 + 5), 16);
    if (x >= width) throw new EchoError(`tick ${i}: x=${x} out of bounds for width ${width}`);
    if (y >= height) throw new EchoError(`tick ${i}: y=${y} out of bounds for height ${height}`);
    ticks.push({ tick: i, x, y, action });
  }
  return { width, height, ticks };
}

/**
 * Stable hash of a timeline: FNV-1a over its canonical serialization.
 * Returns an 8-character lowercase hex string.
 */
export function timelineHash(timeline: EchoTimeline): string {
  return fnv1aHex(serializeTimeline(timeline));
}

/** FNV-1a 32-bit hash rendered as 8-char lowercase hex. */
function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Per-cell occupancy counts across the whole timeline: how many ticks each
 * cell was occupied. Row-major, length width*height. Useful for rendering
 * echo trails and for the simulation core's echo-as-wall checks.
 */
export function occupancyGrid(timeline: EchoTimeline): Uint8Array {
  const grid = new Uint8Array(timeline.width * timeline.height);
  for (const t of timeline.ticks) {
    grid[t.y * timeline.width + t.x] = (grid[t.y * timeline.width + t.x]! + 1) % 256;
  }
  return grid;
}

/**
 * Find the tick index at which the player first occupied a given cell, or -1
 * if never. Used by the solver to reason about echo positions.
 */
export function firstOccupancyTick(timeline: EchoTimeline, x: number, y: number): number {
  for (const t of timeline.ticks) {
    if (t.x === x && t.y === y) return t.tick;
  }
  return -1;
}