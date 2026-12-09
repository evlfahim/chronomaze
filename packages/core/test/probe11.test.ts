import { it } from 'vitest';
import { createGame, generateLevelFromSeed, solveLevel, tick, ACTION_RIGHT, ACTION_DOWN, ACTION_UP, ACTION_LEFT } from '../src/index.js';

it('probe: hand-01 seed 7 solve + rewind semantics', () => {
  const level = generateLevelFromSeed(7, { id: 'hand-01', name: 'First Steps', loopBudget: 3, par: 1 });
  const r = solveLevel(level);
  const script: number[] = [];
  for (const loop of r.solution!) script.push(...loop.script);
  console.log('loops needed:', r.solution!.length, 'script len', script.length);
  let s = createGame(level, 7);
  script.forEach((a, i) => {
    s = tick(s, a);
    if (s.status === 'solved') console.log('solved at tick', i, 'loopsUsed', s.loopsUsed, 'rem', s.loopsRemaining, 'echoes', s.echoes.length);
  });
  // simulate adapter loop-2 tick + rewind
  s = tick(s, ACTION_DOWN);
  console.log('after down:', s.x, s.y, s.status);
  // rewind: drop newest echo, loopsUsed-1, loopsRemaining+1
  const echoes = s.echoes.slice(0, -1);
  console.log('rewound echoes', echoes.length, 'loopsUsed', s.loopsUsed - 1, 'rem', s.loopsRemaining + 1);
});
