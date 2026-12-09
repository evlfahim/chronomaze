import { describe, expect, it } from 'vitest';
import { bundledLevelSeed, createGame, generateLevel, replaySolution, solveLevel } from '../src/index.js';

describe('dbg', () => {
  it('gen-02 authored solve + replay', () => {
    const level = generateLevel(1);
    const seed = bundledLevelSeed(level.id)!;
    const result = solveLevel(level);
    console.log('authored solve: solvable', result.solvable, 'minLoops', result.minLoops);
    const final = replaySolution(level, result.solution!, seed);
    console.log('replay: status', final.status, 'tick', final.tick, 'loopsUsed', final.loopsUsed, 'paradox', final.paradoxCount);
    expect(true).toBe(true);
  });
});
