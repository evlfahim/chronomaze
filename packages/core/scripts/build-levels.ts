/**
 * Build the hand-tuned level pack (step 13).
 *
 * Compiles the ASCII maps in packages/core/src/hand-tuned.ts to the level
 * JSON schema and writes them to packages/core/levels/*.json.
 *
 * Run with: npm run build:levels
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildHandTunedLevels } from '../dist/src/hand-tuned.js';

const here = dirname(fileURLToPath(import.meta.url));
const levelsDir = join(here, '..', 'levels');

function main(): void {
  mkdirSync(levelsDir, { recursive: true });
  const levels = buildHandTunedLevels();
  for (const level of levels) {
    const path = join(levelsDir, `${level.id}.json`);
    writeFileSync(path, JSON.stringify(level, null, 2) + '\n', 'utf8');
    console.log(`wrote ${path}`);
  }
  console.log(`\n${levels.length} hand-tuned levels written`);
}

main();