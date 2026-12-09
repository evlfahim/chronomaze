import { it } from 'vitest';
import { createGame, generateLevelFromSeed, solveLevel, tick, ACTION_RIGHT, ACTION_DOWN, ACTION_UP, ACTION_LEFT } from '../src/index.js';

const KEY: Record<number, number> = { 1: ACTION_UP, 2: ACTION_RIGHT, 3: ACTION_DOWN, 4: ACTION_LEFT };

it('probe hand-01 seed 0 solve script', () => {
  const level = generateLevelFromSeed(0, { id: 'hand-01', name: 'First Steps', loopBudget: 3, par: 1 });
  const r = solveLevel(level);
  console.log('solvable', r.solvable, 'loops', r.minimalLoops);
  const script: number[] = [];
  for (const loop of r.solution!) script.push(...loop.script);
  console.log('script', script.join(','));
});

it('probe hand-03 seed 2: solve then paradox burn', () => {
  const level = generateLevelFromSeed(2, { id: 'hand-03', name: 'Echo Chamber', loopBudget: 4, par: 1 });
  const r = solveLevel(level);
  const script: number[] = [];
  for (const loop of r.solution!) script.push(...loop.script);
  let state = createGame(level, 2);
  for (const a of script) state = tick(state, a);
  console.log('after solve:', state.status, 'echoes', state.echoes.length, 'remaining', state.loopsRemaining);
  for (let i = 0; i < 6; i++) {
    state = tick(state, ACTION_RIGHT);
    console.log('loop2 tick', i, state.x, state.y, state.status, 'px', state.paradoxCount, 'rem', state.loopsRemaining);
    if (state.status === 'failed') break;
  }
});
