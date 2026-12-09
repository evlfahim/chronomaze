import { it } from 'vitest';
import { createGame, generateLevelFromSeed, solveLevel, tick, ACTION_RIGHT, ACTION_DOWN, ACTION_UP, ACTION_LEFT } from '../src/index.js';

it('probe: hand-01 seed 0 full replay', () => {
  const l1 = generateLevelFromSeed(0, { id: 'hand-01', name: 'First Steps', loopBudget: 3, par: 1 });
  const r = solveLevel(l1);
  const script: number[] = [];
  for (const loop of r.solution!) script.push(...loop.script);
  let s = createGame(l1, 0);
  script.forEach((a, i) => {
    s = tick(s, a);
    console.log(i, a, s.x, s.y, s.status);
  });
  console.log('echo0 tick0:', JSON.stringify(s.echoes[0]?.ticks[0]));
});
