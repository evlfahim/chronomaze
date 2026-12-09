/**
 * Level pack validator (step 13, fixed in step 21).
 *
 * Loads the hand-tuned level pack (packages/core/levels/*.json) and the
 * procedurally generated pack (packages/core/src/generated.ts), runs every
 * level through the state-space solver, and reports:
 *
 *   - schema validity (loadLevel)
 *   - solvability (solveLevel)
 *   - minimal loop count vs. par ("within par")
 *   - replay soundness (replaySolution must reach 'solved')
 *
 * Seed wiring (step 21): every bundled-pack level has a canonical seed
 * (`bundledLevelSeed`: gen-NN -> GENERATED_BASE_SEED + (NN - 1), hand-NN ->
 * PACK_SEED). The validator solves the seed-derived level document — the one
 * `createGame(level, canonicalSeed)` actually plays — and replays the proof
 * with that same seed, so the maze the solver proved on and the maze the
 * simulation core derives are guaranteed identical.
 *
 * Exit code 0 only when every level is solvable and within par.
 *
 * Run with: npm run validate:levels
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadLevel, LevelParseError } from '../dist/src/level.js';
import type { Level } from '../dist/src/level.js';
import { replaySolution, solveLevel } from '../dist/src/solver.js';
import { generatedLevels } from '../dist/src/generated.js';
import { bundledLevelSeed } from '../dist/src/hand-tuned.js';
import { createGame } from '../dist/src/sim.js';

const here = dirname(fileURLToPath(import.meta.url));
const levelsDir = join(here, '..', 'levels');

interface Report {
  id: string;
  source: string;
  ok: boolean;
  detail: string;
}

function loadHandTuned(): Level[] {
  const files = readdirSync(levelsDir)
    .filter((f) => f.endsWith('.json'))
    .sort();
  return files.map((f) => loadLevel(JSON.parse(readFileSync(join(levelsDir, f), 'utf8'))));
}

/**
 * The level document the game actually plays for a bundled-pack level:
 * `createGame(level, seed)` re-derives the maze from the seed, so the
 * solver must prove the SEED-DERIVED document, not the authored one.
 * For hand-tuned levels the derivation is identity (authored ASCII maps
 * cannot be regenerated), so the authored document passes through.
 */
function gameLevelFor(level: Level, seed: number): Level {
  return createGame(level, seed).level;
}

function validate(level: Level, source: string): Report {
  const seed = bundledLevelSeed(level.id);
  if (seed === undefined) {
    return { id: level.id, source, ok: false, detail: `no canonical seed for id '${level.id}'` };
  }
  // Solve the document the game actually plays (step 21): the seed-derived
  // level, so the solver's proof and the replay operate on the same maze.
  const gameLevel = gameLevelFor(level, seed);
  const result = solveLevel(gameLevel);
  if (!result.solvable) {
    return { id: level.id, source, ok: false, detail: `UNSOLVABLE (${result.reason})` };
  }
  const minLoops = result.minLoops!;
  // Replay soundness: the solver's own script must reach 'solved' in the real
  // simulation core with the SAME canonical seed, and the replay must not
  // exceed the loop budget.
  const finalState = replaySolution(gameLevel, result.solution!, seed);
  if (finalState.status !== 'solved') {
    return { id: level.id, source, ok: false, detail: 'replay did not solve' };
  }
  if (finalState.loopsUsed > gameLevel.loopBudget) {
    return { id: level.id, source, ok: false, detail: 'replay exceeded loop budget' };
  }
  if (minLoops > gameLevel.par) {
    return { id: level.id, source, ok: false, detail: `minLoops ${minLoops} > par ${gameLevel.par}` };
  }
  return {
    id: level.id,
    source,
    ok: true,
    detail: `seed=${seed} minLoops=${minLoops} par=${gameLevel.par} budget=${gameLevel.loopBudget}`,
  };
}

function main(): void {
  const reports: Report[] = [];

  let handTuned: Level[] = [];
  try {
    handTuned = loadHandTuned();
  } catch (e) {
    if (e instanceof LevelParseError) {
      console.error('hand-tuned pack failed to load:');
      for (const issue of e.issues) console.error(`  - ${issue}`);
    }
    throw e;
  }
  for (const level of handTuned) {
    reports.push(validate(level, 'hand-tuned'));
  }
  for (const level of generatedLevels()) {
    reports.push(validate(level, 'generated'));
  }

  const width = Math.max(...reports.map((r) => r.id.length));
  let failures = 0;
  for (const r of reports) {
    const mark = r.ok ? 'PASS' : 'FAIL';
    console.log(`[${mark}] ${r.id.padEnd(width)}  (${r.source})  ${r.detail}`);
    if (!r.ok) failures++;
  }

  const total = reports.length;
  const passed = total - failures;
  console.log('');
  console.log(`${passed}/${total} solvable and within par`);
  if (failures > 0) {
    console.error(`validation failed: ${failures} level(s) rejected`);
    process.exit(1);
  }
}

main();