import { it } from 'vitest';
import { createGame, generateLevelFromSeed, solveLevel, tick, ACTION_RIGHT, ACTION_DOWN, ACTION_UP, ACTION_LEFT } from '../src/index.js';

it('probe: hand-01 seed 0 corridor + hand-03 seed 0 paradox', () => {
  // hand-01 seed 0: 4 RIGHTs solve?
  const l1 = generateLevelFromSeed(0, { id: 'hand-01', name: 'First Steps', loopBudget: 3, par: 1 });
  let s = createGame(l1, 0);
  for (let i = 0; i < 4; i++) s = tick(s, ACTION_RIGHT);
  console.log('hand-01 seed0 after 4 RIGHTs:', s.status, s.x, s.y, 'echo0 tick0:', JSON.stringify(s.echoes[0]?.ticks[0]));

  // hand-03 seed 0: solve script then 3 RIGHTs -> failed?
  const l3 = generateLevelFromSeed(0, { id: 'hand-03', name: 'Echo Chamber', loopBudget: 4, par: 1 });
  const r = solveLevel(l3);
  const script: number[] = [];
  for (const loop of r.solution!) script.push(...loop.script);
  s = createGame(l3, 0);
  for (const a of script) s = tick(s, a);
  console.log('hand-03 seed0 solved:', s.status);
  for (let i = 0; i < 4; i++) {
    s = tick(s, ACTION_RIGHT);
    console.log('  L2', i, s.status, 'px', s.paradoxCount, 'rem', s.loopsRemaining);
    if (s.status === 'failed') break;
  }
});
