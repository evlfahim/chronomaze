/**
 * Level pack validator (step 13).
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
import { PACK_SEED } from '../dist/src/hand-tuned.js';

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

function validate(level: Level, source: string): Report {
  // The solver searches the authored level document directly; the real
  // simulation core re-derives bundled-pack levels from the run seed
  // (step 21), so the replay pins the pack to its canonical seed.
  const result = solveLevel(level);
  if (!result.solvable) {
    return { id: level.id, source, ok: false, detail: `UNSOLVABLE (${result.reason})` };
  }
  const minLoops = result.minLoops!;
  // Replay soundness: the solver's own script must reach 'solved' in the real
  // simulation core, and the replay must not exceed the loop budget.
  const finalState = replaySolution(level, result.solution!, PACK_SEED);
  if (finalState.status !== 'solved') {
    return { id: level.id, source, ok: false, detail: 'replay did not solve' };
  }
  if (finalState.loopsUsed > level.loopBudget) {
    return { id: level.id, source, ok: false, detail: 'replay exceeded loop budget' };
  }
  if (minLoops > level.par) {
    return { id: level.id, source, ok: false, detail: `minLoops ${minLoops} > par ${level.par}` };
  }
  return {
    id: level.id,
    source,
    ok: true,
    detail: `minLoops=${minLoops} par=${level.par} budget=${level.loopBudget}`,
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