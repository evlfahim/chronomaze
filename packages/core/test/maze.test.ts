import { describe, expect, it } from 'vitest';
import {
  WALL_E,
  WALL_S,
  deserializeMaze,
  generateMaze,
  mazeHash,
  mulberry32,
  serializeMaze,
} from '../src/maze.js';

/** Count open passages (wall bits cleared between adjacent cells). */
function countOpenings(maze: ReturnType<typeof generateMaze>): number {
  let openings = 0;
  for (let y = 0; y < maze.height; y++) {
    for (let x = 0; x < maze.width; x++) {
      const c = maze.cells[y! * maze.width + x]!;
      if (x + 1 < maze.width && !(c & WALL_E)) openings++;
      if (y + 1 < maze.height && !(c & WALL_S)) openings++;
    }
  }
  return openings;
}

describe('mulberry32', () => {
  it('is deterministic for the same seed', () => {
    const a = mulberry32(12345);
    const b = mulberry32(12345);
    for (let i = 0; i < 100; i++) {
      expect(a()).toBe(b());
    }
  });

  it('produces values in [0, 1)', () => {
    const rng = mulberry32(7);
    for (let i = 0; i < 1000; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('generateMaze', () => {
  it('rejects invalid dimensions', () => {
    expect(() => generateMaze(0, 5, 1)).toThrow(RangeError);
    expect(() => generateMaze(5, -1, 1)).toThrow(RangeError);
    expect(() => generateMaze(1.5, 5, 1)).toThrow(RangeError);
  });

  it('produces a fully connected maze (spanning tree) when unbraided', () => {
    // A spanning tree over w*h cells has exactly w*h - 1 openings.
    const maze = generateMaze(9, 7, 42, { braid: 0 });
    expect(countOpenings(maze)).toBe(9 * 7 - 1);
  });

  it('braiding adds loops beyond the spanning tree', () => {
    const maze = generateMaze(15, 15, 99, { braid: 0.5 });
    expect(countOpenings(maze)).toBeGreaterThan(15 * 15 - 1);
  });

  it('is deterministic: same seed and size give identical cells', () => {
    const a = generateMaze(11, 13, 2026);
    const b = generateMaze(11, 13, 2026);
    expect(Array.from(a.cells)).toEqual(Array.from(b.cells));
    expect(mazeHash(a)).toBe(mazeHash(b));
  });

  it('different seeds give different mazes', () => {
    const a = generateMaze(11, 13, 1);
    const b = generateMaze(11, 13, 2);
    expect(mazeHash(a)).not.toBe(mazeHash(b));
  });
});

describe('mazeHash stability across 100 seeds', () => {
  it('regenerates identical hashes for all 100 seeds', () => {
    const firstPass: string[] = [];
    for (let seed = 0; seed < 100; seed++) {
      firstPass.push(mazeHash(generateMaze(13, 13, seed)));
    }
    // Regenerate everything a second time: hashes must match exactly.
    for (let seed = 0; seed < 100; seed++) {
      expect(mazeHash(generateMaze(13, 13, seed))).toBe(firstPass[seed]);
    }
  });

  it('all 100 seeds produce distinct hashes', () => {
    const hashes = new Set<string>();
    for (let seed = 0; seed < 100; seed++) {
      hashes.add(mazeHash(generateMaze(13, 13, seed)));
    }
    expect(hashes.size).toBe(100);
  });

  it('hashes are 8-char lowercase hex', () => {
    for (let seed = 0; seed < 10; seed++) {
      expect(mazeHash(generateMaze(5, 5, seed))).toMatch(/^[0-9a-f]{8}$/);
    }
  });
});

describe('serializeMaze / deserializeMaze', () => {
  it('round-trips a maze exactly', () => {
    const maze = generateMaze(17, 11, 555);
    const restored = deserializeMaze(serializeMaze(maze));
    expect(restored.width).toBe(maze.width);
    expect(restored.height).toBe(maze.height);
    expect(restored.seed).toBe(maze.seed);
    expect(restored.braided).toBe(maze.braided);
    expect(Array.from(restored.cells)).toEqual(Array.from(maze.cells));
    expect(mazeHash(restored)).toBe(mazeHash(maze));
  });

  it('rejects malformed strings', () => {
    expect(() => deserializeMaze('not a maze')).toThrow(SyntaxError);
    expect(() => deserializeMaze('cm1:3x3:abc:b:ff')).toThrow(SyntaxError);
  });
});