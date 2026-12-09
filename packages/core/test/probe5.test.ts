import { it } from 'vitest';
import { createGame, generateLevelFromSeed, solveLevel, tick, ACTION_RIGHT, ACTION_DOWN, ACTION_UP, ACTION_LEFT } from '../src/index.js';

it('probe hand-03 seed 2: walk to goal then burn budget', () => {
  const level = generateLevelFromSeed(2, { id: 'hand-03', name: 'Echo Chamber', loopBudget: 4, par: 1 });
  const r = solveLevel(level);
  const script: number[] = [];
  for (const loop of r.solution!) script.push(...loop.script);
  let state = createGame(level, 2);
  for (const a of script) state = tick(state, a);
  console.log('solved?', state.status, 'echo0 last ticks:', JSON.stringify(state.echoes[0]!.ticks.slice(-3)));
  // Walk back along row 0 from start: echo tick0 is at (1,0)?
  for (let i = 0; i < 8; i++) {
    state = tick(state, ACTION_RIGHT);
    console.log('L2', i, state.x, state.y, state.status, 'px', state.paradoxCount, 'rem', state.loopsRemaining);
    if (state.status === 'failed') break;
  }
});
