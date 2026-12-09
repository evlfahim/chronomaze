import { it } from 'vitest';
import { createGame, generateLevelFromSeed, solveLevel, tick, ACTION_RIGHT, ACTION_DOWN, ACTION_UP, ACTION_LEFT } from '../src/index.js';

it('probe hand-01 seed 0: replay full script', () => {
  const level = generateLevelFromSeed(0, { id: 'hand-01', name: 'First Steps', loopBudget: 3, par: 1 });
  const r = solveLevel(level);
  const script: number[] = [];
  for (const loop of r.solution!) script.push(...loop.script);
  let state = createGame(level, 0);
  script.forEach((a, i) => {
    state = tick(state, a);
    if (i < 16) console.log(i, a, state.x, state.y, state.status);
  });
  console.log('final', state.status, state.loopsUsed);
});
