import { it } from 'vitest';
import { createGame, generateLevelFromSeed, solveLevel, tick, ACTION_RIGHT, ACTION_DOWN, ACTION_UP, ACTION_LEFT } from '../src/index.js';

it('probe: hand-01 seed 0 loop2 RIGHT paradox?', () => {
  const l1 = generateLevelFromSeed(0, { id: 'hand-01', name: 'First Steps', loopBudget: 3, par: 1 });
  const r = solveLevel(l1);
  const script: number[] = [];
  for (const loop of r.solution!) script.push(...loop.script);
  let s = createGame(l1, 0);
  for (const a of script) s = tick(s, a);
  console.log('solved:', s.status, 'tick', s.tick, 'loopStart', s.loopStartTick);
  s = tick(s, ACTION_RIGHT);
  console.log('loop2 RIGHT:', s.x, s.y, s.status, 'px', s.paradoxCount, 'rem', s.loopsRemaining);
});
