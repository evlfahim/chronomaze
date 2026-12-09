/**
 * Step 25: claims.test.ts — 'seed changes gameplay' test group.
 *
 * Verifies the two core claims about seed-driven gameplay:
 *
 *  1. Different seeds on a bundled-pack level produce different initial state
 *     hashes (the seed shapes the maze, so distinct seeds yield distinct mazes).
 *
 *  2. The same seed always reproduces identical state hashes (determinism).
 *
 * These claims are the foundation for the share-URL feature: a run is fully
 * identified by (seed, level id), and any two runs with the same seed + level
 * + input script must be byte-identical.
 */

import { describe, expect, it } from 'vitest';
import {
  createGame,
  stateHash,
  bundledLevelSeed,
  generateLevel,
  buildHandTunedLevels,
  generatedLevels,
  PACK_SEED,
  GENERATED_BASE_SEED,
} from '../src/index.js';
import type { Level } from '../src/index.js';

describe('seed changes gameplay', () => {
  it('different seeds on a bundled-pack level produce different initial state hashes', () => {
    // Use a generated level (gen-01) as the bundled-pack level.
    const level = generateLevel(0);
    expect(level.id).toBe('gen-01');

    // Two different seeds must produce different mazes, hence different hashes.
    const stateA = createGame(level, 1);
    const stateB = createGame(level, 2);
    expect(stateHash(stateA)).not.toBe(stateHash(stateB));

    // Verify across multiple seed pairs for robustness.
    const hashes = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      hashes.add(stateHash(createGame(level, seed)));
    }
    // 20 distinct seeds must yield 20 distinct initial state hashes.
    expect(hashes.size).toBe(20);
  });

  it('the same seed always reproduces identical state hashes', () => {
    const level = generateLevel(0);

    // Repeated calls with the same seed must produce identical hashes.
    const hash1 = stateHash(createGame(level, 42));
    const hash2 = stateHash(createGame(level, 42));
    const hash3 = stateHash(createGame(level, 42));
    expect(hash1).toBe(hash2);
    expect(hash2).toBe(hash3);

    // Also verify across multiple seeds: each seed is deterministic.
    for (const seed of [0, 1, 7, 100, 0xffffffff]) {
      const a = stateHash(createGame(level, seed));
      const b = stateHash(createGame(level, seed));
      expect(a).toBe(b);
    }
  });

  it('bundledLevelSeed returns the canonical seed for hand-tuned levels', () => {
    for (const level of buildHandTunedLevels()) {
      expect(bundledLevelSeed(level.id)).toBe(PACK_SEED);
    }
  });

  it('bundledLevelSeed returns GENERATED_BASE_SEED + (NN - 1) for generated levels', () => {
    for (const level of generatedLevels()) {
      const index = Number(level.id.slice(4)) - 1;
      expect(bundledLevelSeed(level.id)).toBe(GENERATED_BASE_SEED + index);
    }
  });

  it('createGame with the canonical seed produces a deterministic initial state', () => {
    // For every bundled-pack level, the canonical seed must produce a stable
    // initial state hash across repeated calls.
    const pack: Level[] = [...buildHandTunedLevels(), ...generatedLevels()];
    expect(pack).toHaveLength(32);

    for (const level of pack) {
      const seed = bundledLevelSeed(level.id);
      expect(seed, `bundled level ${level.id} must have a canonical seed`).toBeDefined();

      const hash1 = stateHash(createGame(level, seed!));
      const hash2 = stateHash(createGame(level, seed!));
      expect(hash1).toBe(hash2);
    }
  });

  it('different seeds on hand-tuned levels also produce different state hashes', () => {
    // Hand-tuned levels are also seed-derived (step 21), so different seeds
    // must produce different mazes.
    const level = buildHandTunedLevels()[0]!;
    expect(level.id).toBe('hand-01');

    const stateA = createGame(level, 10);
    const stateB = createGame(level, 20);
    expect(stateHash(stateA)).not.toBe(stateHash(stateB));
  });

  it('the same seed on different bundled levels produces different state hashes', () => {
    // Two different levels with the same seed must produce different states
    // (different level documents).
    const handLevel = buildHandTunedLevels()[0]!;
    const genLevel = generateLevel(0);

    const stateHand = createGame(handLevel, 42);
    const stateGen = createGame(genLevel, 42);
    expect(stateHash(stateHand)).not.toBe(stateHash(stateGen));
  });
});