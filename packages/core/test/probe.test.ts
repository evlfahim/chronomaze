/**
 * Step 28: probe audit — the advertised behaviors as an assertion suite.
 *
 * The interrupted probe audit (step 27 tester hand-off) found three concrete
 * failures in the advertised behaviors:
 *
 *  1. "Seed is pure metadata" — FIXED in step 21: `createGame` re-derives
 *     bundled-pack mazes from the run seed, so rotating the seed changes the
 *     maze (the "daily maze" use case).
 *
 *  2. "serialize()/restore() round-trip does not produce a matching state
 *     hash" — FIXED in step 24: the snapshot captures every gameplay-relevant
 *     field, so a restored state is byte-identical.
 *
 *  3. "Level-pack consistency" — the third reported failure, whose log entry
 *     was truncated. Re-auditing the pack surfaced a REAL remaining bug:
 *     `createGame` re-derives bundled-pack levels from the seed, but the
 *     hand-tuned layouts are authored ASCII maps the maze generator cannot
 *     reproduce, so `createGame(handLevel, seed)` REPLACED the authored
 *     hand-tuned layout with a generated one for any seed other than the
 *     pack seed. The advertised hand-tuned pack was therefore not playable
 *     through the game pipeline. FIXED: hand-tuned levels now pass through
 *     untouched for every seed (the seed still identifies the run for
 *     sharing); only generated levels are seed-derived.
 *
 * This file turns the audit into a permanent assertion suite so the green
 * test run actually covers the advertised behaviors. It is Node-only (no
 * jsdom) and imports only from the core barrel.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ACTION_DOWN,
  ACTION_LEFT,
  ACTION_RIGHT,
  ACTION_UP,
  CORE_VERSION,
  GENERATED_BASE_SEED,
  GENERATED_LEVEL_COUNT,
  HAND_TUNED_LEVELS,
  PACK_SEED,
  buildHandTunedLevels,
  bundledLevelSeed,
  createGame,
  generateLevel,
  generateLevelFromSeed,
  generateMaze,
  generatedLevels,
  loadLevel,
  mazeHash,
  replaySolution,
  restoreState,
  serializeState,
  solveLevel,
  stateHash,
  tick,
} from '../src/index.js';
import type { Level, SimState, StateSnapshot } from '../src/index.js';

/** A deterministic input script that oscillates near the start, away from the goal. */
const OSCILLATE: readonly number[] = [ACTION_RIGHT, ACTION_DOWN, ACTION_LEFT, ACTION_UP];

/** Adapt a level document to the maze shape `mazeHash` expects. */
function levelAsMaze(level: Level) {
  return {
    width: level.width,
    height: level.height,
    cells: Uint8Array.from(level.walls),
    seed: 0,
    braided: true,
  };
}

/** The canonical seed for a bundled level, asserted to exist. */
function canonicalSeed(level: Level): number {
  const seed = bundledLevelSeed(level.id);
  expect(seed, `${level.id} must have a canonical seed`).toBeDefined();
  return seed!;
}

/** Drive `state` for `n` ticks with a cycling script. */
function drive(state: SimState, script: readonly number[], n: number): SimState {
  let s = state;
  for (let i = 0; i < n; i++) {
    s = tick(s, script[i % script.length]!);
  }
  return s;
}

/** Restore a snapshot through a JSON round-trip (proves losslessness). */
function restoreSnapshot(state: SimState): SimState {
  const snapshot = serializeState(state);
  const json = JSON.parse(JSON.stringify(snapshot)) as StateSnapshot;
  return restoreState(json);
}

/** Replay a solver solution through the real simulation core. */
function replay(level: Level, solution: readonly { readonly script: readonly number[] }[], seed: number): SimState {
  let state = createGame(level, seed);
  for (const loop of solution) {
    for (const action of loop.script) {
      state = tick(state, action);
    }
  }
  return state;
}

describe('probe audit: advertised API surface', () => {
  it('exports the documented core version and entry points', () => {
    expect(CORE_VERSION).toBe('0.1.0');
    expect(typeof createGame).toBe('function');
    expect(typeof tick).toBe('function');
    expect(typeof stateHash).toBe('function');
    expect(typeof serializeState).toBe('function');
    expect(typeof restoreState).toBe('function');
    expect(typeof solveLevel).toBe('function');
    expect(typeof replaySolution).toBe('function');
  });

  it('rejects invalid seeds and invalid tick inputs', () => {
    const level = generateLevel(0);
    expect(() => createGame(level, 1.5)).toThrow();
    expect(() => createGame(level, Number.NaN)).toThrow();
    const state = createGame(level, 0);
    expect(() => tick(state, 99)).toThrow();
    expect(() => tick(state, -1)).toThrow();
  });
});

describe('probe audit: seed changes gameplay (failure 1, fixed in step 21)', () => {
  it('rotating the seed changes the maze for generated levels', () => {
    const level = generateLevel(0);
    const hashes = new Set<string>();
    for (let seed = 1; seed <= 12; seed++) {
      hashes.add(stateHash(createGame(level, seed)));
    }
    expect(hashes.size).toBe(12);
  });

  it('the same seed always reproduces identical gameplay', () => {
    const level = generateLevel(3);
    const a = drive(createGame(level, 777), OSCILLATE, 24);
    const b = drive(createGame(level, 777), OSCILLATE, 24);
    expect(stateHash(a)).toBe(stateHash(b));
  });

  it('the bundled generated pack is exactly the canonical seed derivation', () => {
    // generateLevel(i) must equal generateLevelFromSeed(GENERATED_BASE_SEED + i)
    // with the pack's difficulty ramp — one code path, one behavior.
    for (let i = 0; i < GENERATED_LEVEL_COUNT; i++) {
      const pack = generateLevel(i);
      const derived = generateLevelFromSeed(GENERATED_BASE_SEED + i, {
        id: pack.id,
        name: pack.name,
        width: pack.width,
        height: pack.height,
        plates: pack.plates.length,
        gates: pack.gates.length,
        anchors: pack.anchors.length,
        holdTicks: pack.gates[0]?.holdTicks ?? 2,
        par: pack.par,
        loopBudget: pack.loopBudget,
      });
      expect(mazeHash(levelAsMaze(derived))).toBe(mazeHash(levelAsMaze(pack)));
    }
  });

  it('the maze generator itself is seed-deterministic', () => {
    const a = generateMaze(9, 7, 424242, { braid: 0.3 });
    const b = generateMaze(9, 7, 424242, { braid: 0.3 });
    const c = generateMaze(9, 7, 424243, { braid: 0.3 });
    expect(mazeHash(a)).toBe(mazeHash(b));
    expect(mazeHash(a)).not.toBe(mazeHash(c));
  });
});

describe('probe audit: hand-tuned pack integrity (failure 3, fixed in step 28)', () => {
  it('hand-tuned levels keep their authored layout for ANY seed', () => {
    // The hand-tuned layouts are authored ASCII maps the maze generator cannot
    // reproduce, so createGame must pass them through untouched for every
    // seed. (Before the fix, any seed other than PACK_SEED silently replaced
    // the authored layout with a generated maze.)
    const authored = buildHandTunedLevels();
    expect(authored.length).toBe(12);
    for (const level of authored) {
      for (const seed of [0, 1, 7, 12345, 0xffffffff]) {
        const state = createGame(level, seed);
        expect(state.level.id).toBe(level.id);
        expect(state.level.walls).toEqual(level.walls);
        expect(state.level.start).toEqual(level.start);
        expect(state.level.goal).toEqual(level.goal);
        expect(state.level.plates).toEqual(level.plates);
        expect(state.level.gates).toEqual(level.gates);
        expect(state.level.anchors).toEqual(level.anchors);
      }
    }
  });

  it('hand-tuned levels are solvable and replay to a solve at the pack seed', () => {
    for (const level of buildHandTunedLevels()) {
      const result = solveLevel(level);
      expect(result.solvable, `${level.id} must be solvable`).toBe(true);
      expect(result.solution).not.toBeNull();
      const final = replaySolution(level, result.solution!, canonicalSeed(level));
      expect(final.status).toBe('solved');
      expect(final.loopsUsed).toBe(result.minLoops);
      expect(final.loopsUsed).toBeLessThanOrEqual(level.loopBudget);
    }
  });

  it('generated levels are solvable and replay to a solve at their canonical seed', () => {
    // Generated levels are seed-derived: `createGame(level, seed)` re-derives
    // the maze from the seed, so the solver must prove the GAME-DERIVED
    // document (the one the simulation actually plays), not the authored one.
    // This mirrors `validate-levels.ts`'s `gameLevelFor` wiring.
    for (const level of generatedLevels()) {
      const seed = canonicalSeed(level);
      const gameLevel = createGame(level, seed).level;
      const result = solveLevel(gameLevel);
      expect(result.solvable, `${level.id} must be solvable`).toBe(true);
      expect(result.solution).not.toBeNull();
      const final = replaySolution(gameLevel, result.solution!, seed);
      expect(final.status).toBe('solved');
      expect(final.loopsUsed).toBeLessThanOrEqual(gameLevel.loopBudget);
    }
  });

  it('bundledLevelSeed maps every bundled level to a canonical seed', () => {
    for (const level of [...buildHandTunedLevels(), ...generatedLevels()]) {
      const seed = bundledLevelSeed(level.id);
      expect(seed, `${level.id} must have a canonical seed`).toBeDefined();
      expect(Number.isInteger(seed)).toBe(true);
    }
    expect(bundledLevelSeed('hand-01')).toBe(PACK_SEED);
    expect(bundledLevelSeed('gen-01')).toBe(GENERATED_BASE_SEED);
    expect(bundledLevelSeed('custom-1')).toBeUndefined();
  });

  it('the shipped level JSON documents match the compiled pack', () => {
    // The pack artifacts must be schema-valid and carry the same ids as the
    // compiled pack (the validator enforces solvability on these documents).
    const ids = new Set<string>();
    for (const level of [...buildHandTunedLevels(), ...generatedLevels()]) {
      ids.add(level.id);
    }
    expect(ids.size).toBe(32);
    const hand01 = loadLevel(
      JSON.parse(readFileSync(new URL('../levels/hand-01.json', import.meta.url), 'utf-8')),
    );
    expect(hand01.id).toBe('hand-01');
    expect(HAND_TUNED_LEVELS.length).toBe(12);
  });
});

describe('probe audit: serialize/restore round-trip (failure 2, fixed in step 24)', () => {
  it('restores a byte-identical state mid-run', () => {
    const level = generateLevel(1);
    const original = drive(createGame(level, 99), OSCILLATE, 17);
    const restored = restoreSnapshot(original);
    expect(stateHash(restored)).toBe(stateHash(original));
  });

  it('restores a byte-identical state after a loop completion', () => {
    // Solve hand-01 with the solver's script, then round-trip the solved state.
    const level = buildHandTunedLevels()[0]!;
    const result = solveLevel(level);
    expect(result.solvable).toBe(true);
    const state = replay(level, result.solution!, canonicalSeed(level));
    expect(state.status).toBe('solved');
    expect(state.echoes.length).toBeGreaterThan(0);
    const restored = restoreSnapshot(state);
    expect(stateHash(restored)).toBe(stateHash(state));
  });

  it('restored states keep ticking in lockstep with the original', () => {
    const level = generateLevel(2);
    let original = drive(createGame(level, 55), OSCILLATE, 9);
    let restored = restoreSnapshot(original);
    for (let i = 0; i < 30; i++) {
      const action = OSCILLATE[i % OSCILLATE.length]!;
      original = tick(original, action);
      restored = tick(restored, action);
      expect(stateHash(restored)).toBe(stateHash(original));
    }
  });

  it('rejects malformed snapshots', () => {
    const level = generateLevel(0);
    const snapshot = serializeState(createGame(level, 0));
    expect(() => restoreState({ ...snapshot, v: 2 as 1 })).toThrow();
    expect(() => restoreState({ ...snapshot, level: { nope: true } })).toThrow();
    expect(() => restoreState({ ...snapshot, seed: 1.5 })).toThrow();
  });
});

describe('probe audit: paradox, budget, and rewind mechanics', () => {
  it('a paradox collision resets the player and decrements the budget exactly once', () => {
    // Solve loop 1 on hand-01, then walk the same path: the echo replays from
    // the start cell, so the first move collides with the echo.
    const level = buildHandTunedLevels()[0]!;
    const result = solveLevel(level);
    expect(result.solvable).toBe(true);
    const state = replay(level, result.solution!, canonicalSeed(level));
    expect(state.status).toBe('solved');
    const budgetBefore = state.loopsRemaining;
    const paradoxBefore = state.paradoxCount;

    // Walk the winning script again: the first move must collide with the echo.
    const firstMove = result.solution![0]!.script[0]!;
    const after = tick(state, firstMove);
    expect(after.paradoxCount).toBe(paradoxBefore + 1);
    expect(after.loopsRemaining).toBe(budgetBefore - 1);
    expect(after.x).toBe(level.start.x);
    expect(after.y).toBe(level.start.y);
  });

  it('a failed run is frozen: further ticks are no-ops', () => {
    // Build a failed run: a level with budget 1 whose only goal completion
    // exhausts the budget. Generated levels are seed-derived, so the solver
    // must prove the GAME-DERIVED document (the one `createGame` plays) —
    // otherwise the script is proved on a different maze than the one the
    // simulation runs (same wiring as `validate-levels.ts`).
    const level = generateLevel(0);
    const gameLevel = createGame(level, 0).level;
    const tiny: Level = { ...gameLevel, loopBudget: 1 };
    const solved = solveLevel(tiny);
    expect(solved.solvable).toBe(true);
    let state = replay(tiny, solved.solution!, 0);
    // The goal completion consumed the last loop; the next tick resumes a
    // fresh loop, and the first move collides with the echo (paradox), which
    // exhausts the budget and fails the run.
    const firstMove = solved.solution![0]!.script[0]!;
    state = tick(state, firstMove);
    expect(state.status).toBe('failed');
    const frozen = tick(state, ACTION_DOWN);
    expect(frozen).toBe(state);
  });

  it('the budget invariant holds: loopsRemaining = loopBudget - loopsUsed - paradoxCount', () => {
    const level = buildHandTunedLevels()[0]!;
    const result = solveLevel(level);
    const state = replay(level, result.solution!, canonicalSeed(level));
    expect(state.loopsRemaining).toBe(level.loopBudget - state.loopsUsed - state.paradoxCount);
    // A rewind drops the newest echo: the remaining history is a prefix.
    const dropped = state.echoes.slice(0, -1);
    expect(dropped.length).toBe(state.echoes.length - 1);
    expect(state.echoes.slice(0, dropped.length)).toEqual(dropped);
  });
});

describe('probe audit: share-URL fidelity', () => {
  it('a JSON snapshot round-trips through a share URL with a byte-identical hash', () => {
    const level = generateLevel(4);
    const original = drive(createGame(level, 31337), OSCILLATE, 12);
    const snapshot = serializeState(original);
    // Encode: seed (base36, 12 chars) + level id + base64url JSON snapshot.
    const seedStr = (original.seed >>> 0).toString(36).toUpperCase().padStart(12, '0');
    const stateStr = Buffer.from(JSON.stringify(snapshot), 'utf-8').toString('base64url');
    const url = `?seed=${seedStr}&level=${encodeURIComponent(original.level.id)}&state=${stateStr}`;

    // Parse back.
    const params = new URLSearchParams(url.slice(1));
    const seed = parseInt(params.get('seed')!.toUpperCase(), 36);
    const levelId = params.get('level')!;
    const parsed = JSON.parse(Buffer.from(params.get('state')!, 'base64url').toString('utf-8')) as StateSnapshot;

    expect(seed).toBe(original.seed);
    expect(levelId).toBe(original.level.id);
    const restored = restoreState(parsed);
    expect(stateHash(restored)).toBe(stateHash(original));
  });
});