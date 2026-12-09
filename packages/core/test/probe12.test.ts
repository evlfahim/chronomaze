import { it } from 'vitest';
import { createGame, generateLevelFromSeed, solveLevel, tick, ACTION_RIGHT, ACTION_DOWN, ACTION_UP, ACTION_LEFT } from '../src/index.js';

it('probe: hand-01 seed 7 loop2 DOWN paradox?', () => {
  const level = generateLevelFromSeed(7, { id: 'hand-01', name: 'First Steps', loopBudget: 3, par: 1 });
  const r = solveLevel(level);
  const script: number[] = [];
  for (const loop of r.solution!) script.push(...loop.script);
  let s = createGame(level, 7);
  for (const a of script) s = tick(s, a);
  console.log('echo0 tick0:', JSON.stringify(s.echoes[0]!.ticks[0]));
  s = tick(s, ACTION_DOWN);
  console.log('after DOWN:', s.x, s.y, s.status, 'px', s.paradoxCount, 'rem', s.loopsRemaining, 'echoes', s.echoes.length);
});
