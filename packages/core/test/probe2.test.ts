import { it } from 'vitest';
import { createGame, generateLevelFromSeed, tick, ACTION_RIGHT, ACTION_DOWN, ACTION_UP, ACTION_LEFT } from '../src/index.js';

it('probe hand-01 seed 0', () => {
  const level = generateLevelFromSeed(0, { id: 'hand-01', name: 'First Steps', loopBudget: 3, par: 1 });
  console.log(level.width + 'x' + level.height, 'walls', JSON.stringify(level.walls));
  let state = createGame(level, 0);
  for (let i = 0; i < 6; i++) {
    state = tick(state, ACTION_RIGHT);
    console.log(i, state.x, state.y, state.status);
  }
});

it('probe hand-03 seed 2 paradoxes', () => {
  const level = generateLevelFromSeed(2, { id: 'hand-03', name: 'Echo Chamber', loopBudget: 4, par: 1 });
  let state = createGame(level, 2);
  // walk right until blocked or 12 ticks
  for (let i = 0; i < 12; i++) {
    state = tick(state, ACTION_RIGHT);
    if (state.status === 'solved') break;
  }
  console.log('after rights:', state.x, state.y, state.status, 'loops', state.loopsUsed);
  if (state.status === 'solved') {
    for (let i = 0; i < 5; i++) {
      state = tick(state, ACTION_RIGHT);
      console.log('loop2', i, state.x, state.y, state.status, 'paradox', state.paradoxCount, 'remaining', state.loopsRemaining);
      if (state.status === 'failed') break;
    }
  }
});
