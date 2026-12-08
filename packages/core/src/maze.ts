/**
 * Seeded RNG + deterministic maze generation for ChronoMaze.
 *
 * Pure module: no DOM, no randomness sources other than the explicit seed.
 * The same (width, height, seed, options) always produces byte-identical
 * output, which is what makes runs shareable as "seed + level id".
 */

/** Wall bit flags stored per cell. */
export const WALL_N = 1;
export const WALL_E = 2;
export const WALL_S = 4;
export const WALL_W = 8;

/** A generated maze: a width x height grid of cells with wall bitmasks. */
export interface Maze {
  readonly width: number;
  readonly height: number;
  /** Row-major cell array; each entry is a bitmask of WALL_* flags. */
  readonly cells: Uint8Array;
  /** The seed this maze was generated from. */
  readonly seed: number;
  /** Whether the braid pass was applied. */
  readonly braided: boolean;
}

/** Options controlling maze generation. */
export interface MazeOptions {
  /**
   * Braid pass: remove a fraction (0..1) of dead ends by knocking out a wall
   * so loops exist. 0 disables braiding. Default 0.25.
   */
  readonly braid?: number;
}

/**
 * mulberry32: a tiny, fast, well-distributed 32-bit PRNG.
 * Returns a function producing floats in [0, 1) from an integer seed.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Returns an integer in [0, bound) using the given RNG. */
function randInt(rng: () => number, bound: number): number {
  return Math.floor(rng() * bound);
}

const DX = [0, 1, 0, -1]; // column delta for N, E, S, W
const DY = [-1, 0, 1, 0]; // row delta for N, E, S, W
const OPPOSITE = [2, 3, 0, 1]; // S<->N, W<->E

/**
 * Carve a perfect maze with an iterative recursive backtracker.
 * All wall bits start set; carving clears the wall between visited cells.
 */
function carvePerfectMaze(width: number, height: number, rng: () => number): Uint8Array {
  const cells = new Uint8Array(width * height).fill(WALL_N | WALL_E | WALL_S | WALL_W);
  const visited = new Uint8Array(width * height);

  const startX = randInt(rng, width);
  const startY = randInt(rng, height);
  const stack: number[] = [startY * width + startX];
  visited[startY! * width + startX!] = 1;

  while (stack.length > 0) {
    const current = stack[stack.length - 1]!;
    const cx = current % width;
    const cy = Math.floor(current / width);

    // Collect unvisited neighbors in fixed direction order (N, E, S, W)
    // so iteration order is deterministic.
    const candidates: number[] = [];
    for (let dir = 0; dir < 4; dir++) {
      const nx = cx + DX[dir]!;
      const ny = cy + DY[dir]!;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (visited[ny * width + nx]) continue;
      candidates.push(dir);
    }

    if (candidates.length === 0) {
      stack.pop();
      continue;
    }

    const dir = candidates[randInt(rng, candidates.length)]!;
    const nx = cx + DX[dir]!;
    const ny = cy + DY[dir]!;

    // Knock through the wall between current and neighbor.
    cells[current]! &= ~wallBit(dir);
    cells[ny * width + nx]! &= ~wallBit(OPPOSITE[dir]!);
    visited[ny * width + nx] = 1;
    stack.push(ny * width + nx);
  }

  return cells;
}

/** Wall bit for direction index (N, E, S, W). */
function wallBit(dir: number): number {
  return [WALL_N, WALL_E, WALL_S, WALL_W][dir]!;
}

/**
 * Braid pass: for a fraction of dead ends, remove one wall (preferring walls
 * that lead to another dead end or a longer corridor) to create loops.
 * Deterministic: uses the same seeded RNG stream.
 */
function braidMaze(
  cells: Uint8Array,
  width: number,
  height: number,
  rng: () => number,
  fraction: number,
): void {
  const deadEnds: number[] = [];
  for (let i = 0; i < cells.length; i++) {
    let bits = 0;
    const c = cells[i]!;
    if (c & WALL_N) bits++;
    if (c & WALL_E) bits++;
    if (c & WALL_S) bits++;
    if (c & WALL_W) bits++;
    if (bits === 3) deadEnds.push(i);
  }

  const target = Math.floor(deadEnds.length * fraction);
  for (let k = 0; k < target; k++) {
    const idx = deadEnds[randInt(rng, deadEnds.length)]!;
    const cx = idx % width;
    const cy = Math.floor(idx / width);

    // Gather directions whose wall is still present and leads inside bounds.
    const openable: number[] = [];
    for (let dir = 0; dir < 4; dir++) {
      if (!(cells[idx]! & wallBit(dir))) continue;
      const nx = cx + DX[dir]!;
      const ny = cy + DY[dir]!;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      openable.push(dir);
    }
    if (openable.length === 0) continue;

    const dir = openable[randInt(rng, openable.length)]!;
    const nx = cx + DX[dir]!;
    const ny = cy + DY[dir]!;
    cells[idx]! &= ~wallBit(dir);
    cells[ny * width + nx]! &= ~wallBit(OPPOSITE[dir]!);
  }
}

/**
 * Generate a deterministic maze from a seed.
 *
 * Throws if width/height are not positive integers.
 */
export function generateMaze(width: number, height: number, seed: number, options: MazeOptions = {}): Maze {
  if (!Number.isInteger(width) || width <= 0) {
    throw new RangeError(`width must be a positive integer, got ${width}`);
  }
  if (!Number.isInteger(height) || height <= 0) {
    throw new RangeError(`height must be a positive integer, got ${height}`);
  }
  const braid = options.braid ?? 0.25;
  if (braid < 0 || braid > 1) {
    throw new RangeError(`braid fraction must be in [0, 1], got ${braid}`);
  }

  const rng = mulberry32(seed);
  const cells = carvePerfectMaze(width, height, rng);
  const braided = braid > 0;
  if (braided) {
    braidMaze(cells, width, height, rng, braid);
  }

  return { width, height, cells, seed: seed >>> 0, braided };
}

/**
 * Stable hash of a maze: FNV-1a over a canonical serialization of the grid.
 * Returns an 8-character lowercase hex string. Identical mazes always
 * produce identical hashes; different mazes (with overwhelming probability)
 * produce different hashes.
 */
export function mazeHash(maze: Maze): string {
  const parts: string[] = [
    `cm1`,
    `${maze.width}x${maze.height}`,
    maze.seed.toString(36),
    maze.braided ? 'b' : 'n',
  ];
  for (let i = 0; i < maze.cells.length; i++) {
    parts.push(maze.cells[i]!.toString(16));
  }
  return fnv1aHex(parts.join(','));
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
 * Serialize a maze to a compact string (for URLs / save files).
 * Format: `cm1:<w>x<h>:<seed36>:<b|n>:<hex cells>`
 */
export function serializeMaze(maze: Maze): string {
  let hex = '';
  for (let i = 0; i < maze.cells.length; i++) {
    hex += maze.cells[i]!.toString(16).padStart(2, '0');
  }
  return `cm1:${maze.width}x${maze.height}:${maze.seed.toString(36)}:${maze.braided ? 'b' : 'n'}:${hex}`;
}

/** Parse a serialized maze string. Throws on malformed input. */
export function deserializeMaze(text: string): Maze {
  const m = /^cm1:(\d+)x(\d+):([0-9a-z]+):([bn]):([0-9a-f]+)$/.exec(text);
  if (!m) throw new SyntaxError(`malformed maze string: ${text.slice(0, 40)}`);
  const width = Number(m[1]);
  const height = Number(m[2]);
  const seed = parseInt(m[3]!, 36);
  const braided = m[4] === 'b';
  const hex = m[5]!;
  if (hex.length !== width * height * 2) {
    throw new SyntaxError('maze cell data length does not match dimensions');
  }
  const cells = new Uint8Array(width * height);
  for (let i = 0; i < cells.length; i++) {
    cells[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return { width, height, cells, seed: seed >>> 0, braided };
}