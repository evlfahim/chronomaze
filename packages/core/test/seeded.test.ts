/**
 * Step 21: seed-driven maze generation.
 *
 * Locks the promise that the seed is a real gameplay input:
 *  - `generateLevelFromSeed` derives grid/walls/plate placement from the
 *    seeded RNG: same seed -> identical maze hash, different seeds ->
 *    different maze hashes.
 *  - `createGame` wires the seed into the level for bundled-pack levels, so
 *    two runs with different seeds play different mazes (different state
 *    hashes), and the same seed always reproduces the same run.
 */

import { describe, expect, it } from 'vitest';
import {
  createGame,
  generateLevel,
  generateLevelFromSeed,
  loadLevel,
  mazeHash,
  solveLevel,
  tick,
  stateHash,
  ACTION_RIGHT,
  ACTION_DOWN,
  ACTION_LEFT,
  ACTION_UP,
  HAND_TUNED_LEVELS,
  compileLevel,
} from '../src/index.js';
import type { Level } from '../src/index.js';
import { generateMaze } from '../src/maze.js';

/** Build a Maze-shaped object from a generated level for mazeHash(). */
function levelAsMaze(level: Level) {
  return {
    width: level.width,
    height: level.height,
    cells: Uint8Array.from(level.walls),
    seed: 0,
    braided: true,
  };
}

describe('generateLevelFromSeed', () => {
  it('produces identical maze hashes for the same seed', () => {
    for (const seed of [0, 1, 7, 42, 123456, 0xffffffff]) {
      const a = generateLevelFromSeed(seed);
      const b = generateLevelFromSeed(seed);
      expect(mazeHash(levelAsMaze(a))).toBe(mazeHash(levelAsMaze(b)));
      // Full documents match too (placement is deterministic as well).
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    }
  });

  it('produces differing maze hashes for different seeds', () => {
    const hashes = new Set<string>();
    for (let seed = 1; seed <= 100; seed++) {
      hashes.add(mazeHash(levelAsMaze(generateLevelFromSeed(seed))));
    }
    // 100 distinct seeds must yield 100 distinct mazes (FNV-1a collisions
    // across 100 samples are vanishingly unlikely; the maze.test.ts pack
    // asserts the same property for generateMaze directly).
    expect(hashes.size).toBe(100);
  });

  it('rejects invalid seeds', () => {
    expect(() => generateLevelFromSeed(1.5)).toThrow(RangeError);
    expect(() => generateLevelFromSeed(-1)).not.toThrow();
  });

  it('produces schema-valid, solvable levels across many seeds', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const level = generateLevelFromSeed(seed);
      // loadLevel already ran inside the generator; re-parse to prove the
      // document is schema-clean on its own.
      expect(() => loadLevel(JSON.parse(JSON.stringify(level)))).not.toThrow();
      const result = solveLevel(level);
      expect(result.solvable, `seed ${seed} should be solvable`).toBe(true);
    }
  });

  it('honors explicit difficulty and dimension overrides', () => {
    const easy = generateLevelFromSeed(9, { difficulty: 'easy' });
    expect(easy.width).toBe(7);
    expect(easy.height).toBe(7);
    const custom = generateLevelFromSeed(9, { width: 11, height: 5, plates: 0, gates: 0, anchors: 0 });
    expect(custom.width).toBe(11);
    expect(custom.height).toBe(5);
    expect(custom.plates).toHaveLength(0);
    expect(custom.gates).toHaveLength(0);
  });
});

describe('bundled pack is unchanged by the refactor', () => {
  it('generateLevel(i) equals generateLevelFromSeed(base + i) with the ramp', () => {
    for (const i of [0, 7, 13, 19]) {
      const packed = generateLevel(i);
      const direct = generateLevelFromSeed(0xc401a00 + i, {
        id: packed.id,
        name: packed.name,
        width: packed.width,
        height: packed.height,
        plates: packed.plates.length,
        gates: packed.gates.length,
        anchors: packed.anchors.length,
        holdTicks: packed.gates[0]?.holdTicks ?? 2,
        par: packed.par,
        loopBudget: packed.loopBudget,
      });
      expect(JSON.stringify(direct)).toBe(JSON.stringify(packed));
    }
  });
});

describe('createGame wires the seed into the maze', () => {
  it('same seed gives identical state hashes; different seeds differ', () => {
    const script = [ACTION_RIGHT, ACTION_RIGHT, ACTION_DOWN, ACTION_DOWN, ACTION_LEFT, ACTION_UP];
    const run = (seed: number) => {
      let state = createGame(generateLevel(0), seed);
      for (const input of script) {
        state = tick(state, input);
      }
      return state;
    };
    const a1 = run(42);
    const a2 = run(42);
    expect(stateHash(a1)).toBe(stateHash(a2));

    const hashes = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      hashes.add(stateHash(run(seed)));
    }
    // Distinct seeds must produce distinct mazes, hence distinct states.
    expect(hashes.size).toBe(20);
  });

  it('different seeds yield different maze layouts for the same level id', () => {
    const s1 = createGame(generateLevel(0), 1);
    const s2 = createGame(generateLevel(0), 2);
    expect(mazeHash(levelAsMaze(s1.level))).not.toBe(mazeHash(levelAsMaze(s2.level)));
    // The pack identity is preserved.
    expect(s1.level.id).toBe(s2.level.id);
    expect(s1.level.name).toBe(s2.level.name);
    expect(s1.level.loopBudget).toBe(s2.level.loopBudget);
  });

  it('custom (non-pack) levels keep their authored layout', () => {
    const spec = HAND_TUNED_LEVELS[0]!;
    const authored = compileLevel(spec.map, {
      id: 'my-custom-level',
      name: 'Custom',
      loopBudget: spec.loopBudget,
      par: spec.par,
    });
    const s1 = createGame(authored, 1);
    const s2 = createGame(authored, 2);
    expect(mazeHash(levelAsMaze(s1.level))).toBe(mazeHash(levelAsMaze(s2.level)));
    expect(s1.level.walls).toEqual(authored.walls);
  });

  it('hand-tuned pack levels are also seed-derived', () => {
    const s1 = createGame(generateLevelFromSeed(5, { id: 'hand-99', name: 'X' }), 1);
    const s2 = createGame(generateLevelFromSeed(5, { id: 'hand-99', name: 'X' }), 2);
    expect(mazeHash(levelAsMaze(s1.level))).not.toBe(mazeHash(levelAsMaze(s2.level)));
  });

  it('seeded runs are fully deterministic end to end', () => {
    const script = [ACTION_RIGHT, ACTION_DOWN, ACTION_RIGHT, ACTION_RIGHT, ACTION_DOWN, ACTION_DOWN];
    const hashesFor = (seed: number): string[] => {
      let state = createGame(generateLevel(3), seed);
      const hashes: string[] = [stateHash(state)];
      for (const input of script) {
        state = tick(state, input);
        hashes.push(stateHash(state));
      }
      return hashes;
    };
    expect(hashesFor(777)).toEqual(hashesFor(777));
    expect(hashesFor(777)).not.toEqual(hashesFor(778));
  });
});

describe('seeded maze generation primitives', () => {
  it('generateMaze feeds the seeded pipeline consistently', () => {
    // The seeded generator uses generateMaze under the hood; assert the
    // underlying maze for two seeds differs (guards against a degenerate
    // seed mapping).
    const m1 = generateMaze(9, 9, 11);
    const m2 = generateMaze(9, 9, 22);
    expect(mazeHash(m1)).not.toBe(mazeHash(m2));
  });
});