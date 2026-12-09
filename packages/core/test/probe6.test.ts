import { it } from 'vitest';
import { createGame, generateLevelFromSeed, solveLevel, tick, ACTION_RIGHT, ACTION_DOWN, ACTION_UP, ACTION_LEFT } from '../src/index.js';

it('probe hand-03 seed 2: echo tick0 cell', () => {
  const level = generateLevelFromSeed(2, { id: 'hand-03', name: 'Echo Chamber', loopBudget: 4, par: 1 });
  const r = solveLevel(level);
  const script: number[] = [];
  for (const loop of r.solution!) script.push(...loop.script);
  let state = createGame(level, 2);
  for (const a of script) state = tick(state, a);
  console.log('echo tick0:', JSON.stringify(state.echoes[0]!.ticks[0]), 'tick1:', JSON.stringify(state.echoes[0]!.ticks[1]));
  // loop 2: first tick RIGHT should paradox if echo tick0 is (1,0)
  state = tick(state, ACTION_RIGHT);
  console.log('after 1st RIGHT:', state.x, state.y, state.status, 'px', state.paradoxCount, 'rem', state.loopsRemaining);
  for (let i = 0; i < 4; i++) {
    state = tick(state, ACTION_RIGHT);
    console.log('L2', i, state.x, state.y, state.status, 'px', state.paradoxCount, 'rem', state.loopsRemaining);
    if (state.status === 'failed') break;
  }
});
