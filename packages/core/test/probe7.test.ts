import { it } from 'vitest';
import { createGame, generateLevelFromSeed, solveLevel, tick, ACTION_RIGHT, ACTION_DOWN, ACTION_UP, ACTION_LEFT } from '../src/index.js';

it('probe: find paradox seed for hand-03', () => {
  outer:
  for (let seed = 0; seed < 300; seed++) {
    const level = generateLevelFromSeed(seed, { id: 'hand-03', name: 'Echo Chamber', loopBudget: 4, par: 1 });
    const r = solveLevel(level);
    if (!r.solvable || r.solution === null) continue;
    const script: number[] = [];
    for (const loop of r.solution) script.push(...loop.script);
    let state = createGame(level, seed);
    for (const a of script) state = tick(state, a);
    if (state.status !== 'solved') continue;
    // Walk RIGHT repeatedly; count paradoxes until failed.
    let paradoxes = 0;
    for (let i = 0; i < 10 && state.status !== 'failed'; i++) {
      state = tick(state, ACTION_RIGHT);
      if (state.paradoxCount > 0) paradoxes = state.paradoxCount;
    }
    if (state.status === 'failed' && paradoxes === 3) {
      console.log('FOUND seed', seed, 'echo0 tick0:', JSON.stringify(state.echoes[0]!.ticks[0]));
      break outer;
    }
  }
});
