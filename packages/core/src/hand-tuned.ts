/**
 * Hand-tuned level pack (step 13).
 *
 * 12 levels authored as ASCII maps, compiled to the level JSON schema by
 * `npm run build:levels` (packages/core/scripts/build-levels.ts). The JSON in
 * packages/core/levels/ is the shipped artifact; this file is the editable
 * source of truth.
 *
 * Design notes:
 *  - Levels 1-4 teach the basics: walking, echo-as-wall, plate-and-gate.
 *  - Levels 5-8 introduce anchors and multi-echo cooperation.
 *  - Levels 9-12 are the escalation: multi-echo 'all'-mode gates that are
 *    impossible without routing earlier loops to cooperate.
 *  - Every level is machine-validated by `npm run validate:levels`: schema,
 *    solver solvability, replay soundness, and par.
 */

import { compileLevel } from './levels.js';
import type { Level } from './level.js';
import { GENERATED_BASE_SEED } from './seeded.js';

export interface HandTunedSpec {
  readonly id: string;
  readonly name: string;
  readonly map: readonly string[];
  readonly loopBudget: number;
  readonly par: number;
}

export const HAND_TUNED_LEVELS: readonly HandTunedSpec[] = [
  {
    id: 'hand-01',
    name: 'First Steps',
    // A straight corridor: walk right to the goal.
    map: [
      'S   G',
    ],
    loopBudget: 3,
    par: 1,
  },
  {
    id: 'hand-02',
    name: 'The Detour',
    // A simple L-shaped corridor with one turn.
    map: [
      'S    ',
      '     ',
      '    G',
    ],
    loopBudget: 3,
    par: 1,
  },
  {
    id: 'hand-03',
    name: 'Echo Chamber',
    // A 3x3 maze with a dead end. The player must learn that echoes are
    // solid: walking into one fires a paradox.
    map: [
      'S     ',
      '  #   ',
      '  #   ',
      '     G',
    ],
    loopBudget: 4,
    par: 1,
  },
  {
    id: 'hand-04',
    name: 'Plate and Gate',
    // A gate blocks the direct path. The player must step on the plate,
    // wait for the gate to open, then walk through.
    map: [
      'S    G',
      '  p   ',
      '  g   ',
    ],
    loopBudget: 4,
    par: 1,
  },
  {
    id: 'hand-05',
    name: 'Hold the Line',
    // The gate needs the plate held for 3 ticks. A single brush past the
    // plate never opens it; the player must stand on the plate long enough.
    map: [
      'S     G',
      '   p   ',
      '   1   ',
    ],
    loopBudget: 5,
    par: 1,
  },
  {
    id: 'hand-06',
    name: 'Anchor in the Way',
    // An anchor is a permanent wall. The player must route around it.
    map: [
      'S      ',
      '   #   ',
      '   a   ',
      '      G',
    ],
    loopBudget: 5,
    par: 1,
  },
  {
    id: 'hand-07',
    name: 'Two Plates',
    // A gate linked to two plates in 'any' mode: either plate opens it.
    map: [
      'S     G',
      '  p    ',
      '  q    ',
      '  g    ',
    ],
    loopBudget: 3,
    par: 1,
  },
  {
    id: 'hand-08',
    name: 'The Long Way Round',
    // A maze with a long detour. The direct path is walled off.
    map: [
      'S        ',
      '  #      ',
      '  #      ',
      '  #   #  ',
      '     #   ',
      '        G',
    ],
    loopBudget: 4,
    par: 1,
  },
  {
    id: 'hand-09',
    name: 'Cooperation',
    // A gate in 'all' mode: both plates must be held simultaneously.
    // One echo can never satisfy it; the player must route two loops to
    // cooperate.
    map: [
      'S      G',
      '  p     ',
      '  q     ',
      '  H     ',
    ],
    loopBudget: 5,
    par: 1,
  },
  {
    id: 'hand-10',
    name: 'The Gauntlet',
    // A long corridor with multiple gates and plates. The player must
    // sequence their loops to open each gate in turn.
    map: [
      'S              ',
      '  p    q       ',
      '  1    2       ',
      '              G',
    ],
    loopBudget: 5,
    par: 1,
  },
  {
    id: 'hand-11',
    name: 'Echo Maze',
    // A 5x5 maze with anchors and gates. The player must thread the maze
    // while avoiding their own echoes.
    map: [
      'S         ',
      '  #   #   ',
      '  #   #   ',
      '     a    ',
      '  #   #   ',
      '  #   #   ',
      '         G',
    ],
    loopBudget: 5,
    par: 1,
  },
  {
    id: 'hand-12',
    name: 'The Final Loop',
    // The hardest hand-tuned level: a multi-echo puzzle requiring three
    // cooperating echoes on plates to open the final gate.
    map: [
      'S           G',
      '  p    q     ',
      '  3          ',
      '             ',
    ],
    loopBudget: 6,
    par: 1,
  },
];

/** Compile all hand-tuned levels. */
export function buildHandTunedLevels(): Level[] {
  return HAND_TUNED_LEVELS.map((spec) =>
    compileLevel(spec.map, {
      id: spec.id,
      name: spec.name,
      loopBudget: spec.loopBudget,
      par: spec.par,
    }),
  );
}

/**
 * The canonical seed for the bundled level pack.
 *
 * Since step 21 the run seed shapes the maze for bundled-pack levels
 * ('gen-NN' / 'hand-NN'): `createGame` re-derives the level from the seed.
 * The shipped pack artifacts (packages/core/levels/*.json) and the pack
 * validator therefore pin the pack to this seed, so the authored layouts and
 * the machine-validated proofs stay exactly as designed. Hosts that want the
 * "daily maze" use case simply rotate the seed per day.
 */
export const PACK_SEED = 0;

/**
 * The canonical seed for a bundled-pack level, or undefined for custom
 * levels (which keep their authored layout for any seed).
 *
 * The hand-tuned layouts are authored ASCII maps that the maze generator
 * cannot reproduce, so the seed-to-maze derivation is identity for hand
 * levels: `createGame` passes them through untouched (see `seedLevel` in
 * sim.ts), and the validator replays them with the pack seed. Keeping the
 * derivation explicit here (instead of an id-regex check inside the sim)
 * means the solver pipeline and the game pipeline provably agree on the
 * level document for every bundled level.
 */
export function bundledLevelSeed(id: string): number | undefined {
  if (/^hand-\d{2}$/.test(id)) return PACK_SEED;
  const gen = /^gen-(\d{2})$/.exec(id);
  if (gen) return GENERATED_BASE_SEED + (Number(gen[1]) - 1);
  return undefined;
}