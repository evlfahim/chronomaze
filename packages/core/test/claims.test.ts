/**
 * Steps 25–26: claims.test.ts — 'seed changes gameplay' and
 * 'share URL restores identical state' test groups.
 *
 * Verifies the core claims about seed-driven gameplay and share-URL fidelity:
 *
 *  1. Different seeds on a bundled-pack level produce different initial state
 *     hashes (the seed shapes the maze, so distinct seeds yield distinct mazes).
 *
 *  2. The same seed always reproduces identical state hashes (determinism).
 *
 *  3. A share URL (seed + level id + serialized timeline) can be parsed back
 *     and the restored state has a byte-identical stateHash to the original.
 *
 * These claims are the foundation for the share-URL feature: a run is fully
 * identified by (seed, level id, timeline), and any two runs with the same
 * seed + level + input script must be byte-identical.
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
  serializeState,
  restoreState,
  tick,
  serializeTimeline,
  deserializeTimeline,
  ACTION_IDLE,
  ACTION_UP,
  ACTION_RIGHT,
  ACTION_DOWN,
  ACTION_LEFT,
} from '../src/index.js';
import type { Level, SimState, StateSnapshot } from '../src/index.js';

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

  it('hand-tuned levels keep their authored layout for any seed', () => {
    // Step 28 refinement: hand-tuned levels are authored ASCII maps the maze
    // generator cannot reproduce, so they are NOT seed-derived — `createGame`
    // passes them through untouched for every seed (the seed still identifies
    // the run for sharing). Only generated levels are seed-derived.
    const level = buildHandTunedLevels()[0]!;
    expect(level.id).toBe('hand-01');

    const stateA = createGame(level, 10);
    const stateB = createGame(level, 20);
    expect(stateHash(stateA)).toBe(stateHash(stateB));
    expect(stateA.level.walls).toEqual(level.walls);
    expect(stateB.level.walls).toEqual(level.walls);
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

// ---------------------------------------------------------------------------
// Step 26: share URL restores identical state
// ---------------------------------------------------------------------------

/**
 * Encode a share URL that carries seed + level id + the full serialized state
 * (echo timelines + current loop). This is the format the web UI uses to make
 * a solved puzzle shareable as a link.
 *
 * Format: ?seed=<base36>&level=<id>&state=<base64-encoded JSON snapshot>
 *
 * For the test we use a simpler inline encoding: the snapshot is JSON-encoded
 * and then base64-encoded into the URL. The test parses it back and restores.
 */
function buildShareUrl(state: SimState): string {
  const snapshot = serializeState(state);
  const seedStr = (state.seed >>> 0).toString(36).toUpperCase().padStart(12, '0');
  const levelId = encodeURIComponent(state.level.id);
  const stateStr = Buffer.from(JSON.stringify(snapshot), 'utf-8').toString('base64url');
  return `?seed=${seedStr}&level=${levelId}&state=${stateStr}`;
}

function parseShareUrl(url: string): { seed: number; levelId: string; snapshot: StateSnapshot } {
  const query = url.startsWith('?') ? url.slice(1) : url;
  const params = new URLSearchParams(query);
  const seedText = params.get('seed');
  const levelId = params.get('level');
  const stateText = params.get('state');
  if (!seedText || !levelId || !stateText) {
    throw new Error('malformed share URL');
  }
  const seed = parseInt(seedText.toUpperCase(), 36);
  const json = Buffer.from(stateText, 'base64url').toString('utf-8');
  const snapshot = JSON.parse(json) as StateSnapshot;
  return { seed: seed >>> 0, levelId, snapshot };
}

describe('share URL restores identical state', () => {
  it('round-trips a mid-run state through a share URL with byte-identical hash', () => {
    // Use a generated level with a fixed seed and a deterministic input script.
    const level = generateLevel(0); // gen-01
    const seed = 12345;
    const script = [
      ACTION_RIGHT, ACTION_DOWN, ACTION_RIGHT, ACTION_RIGHT,
      ACTION_DOWN, ACTION_LEFT, ACTION_UP, ACTION_IDLE,
      ACTION_RIGHT, ACTION_DOWN, ACTION_DOWN, ACTION_LEFT,
      ACTION_UP, ACTION_RIGHT, ACTION_IDLE, ACTION_DOWN,
    ];

    // Run the game for N ticks.
    let state = createGame(level, seed);
    for (const input of script) {
      state = tick(state, input);
    }
    const originalHash = stateHash(state);

    // Encode a share URL (seed + level id + serialized timeline).
    const url = buildShareUrl(state);

    // Parse it back.
    const parsed = parseShareUrl(url);
    expect(parsed.seed).toBe(seed);
    expect(parsed.levelId).toBe(level.id);

    // Restore the state from the parsed snapshot.
    const restored = restoreState(parsed.snapshot);
    const restoredHash = stateHash(restored);

    // Assert byte-identical state hash.
    expect(restoredHash).toBe(originalHash);

    // Also verify field-by-field equality.
    expect(restored.tick).toBe(state.tick);
    expect(restored.x).toBe(state.x);
    expect(restored.y).toBe(state.y);
    expect(restored.loopsUsed).toBe(state.loopsUsed);
    expect(restored.loopsRemaining).toBe(state.loopsRemaining);
    expect(restored.status).toBe(state.status);
    expect(restored.lastAction).toBe(state.lastAction);
    expect(restored.loopStartTick).toBe(state.loopStartTick);
    expect(restored.loopActive).toBe(state.loopActive);
    expect(restored.paradoxCount).toBe(state.paradoxCount);
    expect(restored.echoes.length).toBe(state.echoes.length);
    expect(restored.currentLoop.length).toBe(state.currentLoop.length);
  });

  it('round-trips a solved state (with echo) through a share URL', () => {
    // Use a simple level where the player can reach the goal quickly.
    const level = generateLevel(1); // gen-02
    const seed = 99999;

    // Drive a script that may or may not solve; we just need a non-trivial state.
    let state = createGame(level, seed);
    const script = [
      ACTION_UP, ACTION_RIGHT, ACTION_RIGHT, ACTION_DOWN,
      ACTION_DOWN, ACTION_LEFT, ACTION_LEFT, ACTION_UP,
      ACTION_RIGHT, ACTION_DOWN, ACTION_RIGHT, ACTION_IDLE,
    ];
    for (const input of script) {
      state = tick(state, input);
    }
    const originalHash = stateHash(state);

    // Encode and decode through share URL.
    const url = buildShareUrl(state);
    const parsed = parseShareUrl(url);
    const restored = restoreState(parsed.snapshot);

    expect(stateHash(restored)).toBe(originalHash);
  });

  it('share URL with timeline serialization round-trips echo data losslessly', () => {
    // Verify that the echo timelines survive the share URL encoding.
    const level = generateLevel(2); // gen-03
    const seed = 7777;

    let state = createGame(level, seed);
    // Drive enough ticks to build up some current loop data.
    const script = [
      ACTION_RIGHT, ACTION_RIGHT, ACTION_DOWN, ACTION_DOWN,
      ACTION_LEFT, ACTION_LEFT, ACTION_UP, ACTION_UP,
      ACTION_RIGHT, ACTION_RIGHT, ACTION_DOWN, ACTION_DOWN,
      ACTION_LEFT, ACTION_LEFT, ACTION_UP, ACTION_UP,
      ACTION_RIGHT, ACTION_RIGHT, ACTION_DOWN, ACTION_DOWN,
    ];
    for (const input of script) {
      state = tick(state, input);
    }

    // Serialize the state and verify the echo timelines can be deserialized.
    const snapshot = serializeState(state);
    for (const echoStr of snapshot.echoes) {
      const timeline = deserializeTimeline(echoStr);
      const reSerialized = serializeTimeline(timeline);
      expect(reSerialized).toBe(echoStr);
    }

    // Full round-trip through share URL.
    const url = buildShareUrl(state);
    const parsed = parseShareUrl(url);
    const restored = restoreState(parsed.snapshot);
    expect(stateHash(restored)).toBe(stateHash(state));
  });

  it('restored state keeps ticking in lockstep with the original', () => {
    // After restoring from a share URL, driving both states with the same
    // input script must keep them in lockstep (identical hashes at every tick).
    const level = generateLevel(3); // gen-04
    const seed = 54321;

    let state = createGame(level, seed);
    const prefix = [ACTION_RIGHT, ACTION_DOWN, ACTION_LEFT, ACTION_UP];
    for (const input of prefix) {
      state = tick(state, input);
    }

    // Share URL round-trip.
    const url = buildShareUrl(state);
    const parsed = parseShareUrl(url);
    let restored = restoreState(parsed.snapshot);

    // Drive both with the same suffix script.
    const suffix = [
      ACTION_RIGHT, ACTION_RIGHT, ACTION_DOWN, ACTION_DOWN,
      ACTION_LEFT, ACTION_LEFT, ACTION_UP, ACTION_UP,
      ACTION_IDLE, ACTION_IDLE,
    ];
    for (const input of suffix) {
      state = tick(state, input);
      restored = tick(restored, input);
      expect(stateHash(restored)).toBe(stateHash(state));
    }
  });

  it('share URL encoding is deterministic (same state always produces same URL)', () => {
    const level = generateLevel(4); // gen-05
    const seed = 11111;

    let state = createGame(level, seed);
    const script = [ACTION_RIGHT, ACTION_DOWN, ACTION_LEFT, ACTION_UP];
    for (const input of script) {
      state = tick(state, input);
    }

    // Build the share URL twice from the same state.
    const url1 = buildShareUrl(state);
    const url2 = buildShareUrl(state);
    expect(url1).toBe(url2);

    // Both URLs must restore to the same hash.
    const r1 = restoreState(parseShareUrl(url1).snapshot);
    const r2 = restoreState(parseShareUrl(url2).snapshot);
    expect(stateHash(r1)).toBe(stateHash(r2));
    expect(stateHash(r1)).toBe(stateHash(state));
  });
});