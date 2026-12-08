import { describe, expect, it } from 'vitest';
import { loadLevel, loadLevelFromJSON, LevelParseError, levelSchema } from '../src/level.js';
import { generateMaze } from '../src/maze.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Build a minimal valid level document for testing. */
function makeValidLevel(): {
  id: string;
  name: string;
  width: number;
  height: number;
  walls: number[];
  start: { x: number; y: number };
  goal: { x: number; y: number };
  plates: Array<{ id: string; at: { x: number; y: number } }>;
  gates: Array<{ id: string; at: { x: number; y: number }; plates: string[]; holdTicks: number }>;
  anchors: Array<{ at: { x: number; y: number } }>;
  loopBudget: number;
  par: number;
} {
  const maze = generateMaze(5, 4, 42, { braid: 0 });
  const walls: number[] = [];
  for (let i = 0; i < maze.cells.length; i++) {
    walls.push(maze.cells[i]!);
  }
  return {
    id: 'test-level-1',
    name: 'Test Level',
    width: maze.width,
    height: maze.height,
    walls,
    start: { x: 0, y: 0 },
    goal: { x: 4, y: 3 },
    plates: [{ id: 'p1', at: { x: 2, y: 1 } }],
    gates: [{ id: 'g1', at: { x: 3, y: 2 }, plates: ['p1'], holdTicks: 3 }],
    anchors: [],
    loopBudget: 5,
    par: 3,
  };
}

describe('level schema', () => {
  it('accepts a valid level', () => {
    const level = makeValidLevel();
    const parsed = loadLevel(level);
    expect(parsed.id).toBe('test-level-1');
    expect(parsed.width).toBe(5);
    expect(parsed.height).toBe(4);
    expect(parsed.walls.length).toBe(20);
    expect(parsed.plates).toHaveLength(1);
    expect(parsed.gates).toHaveLength(1);
    expect(parsed.anchors).toHaveLength(0);
    expect(parsed.loopBudget).toBe(5);
    expect(parsed.par).toBe(3);
  });

  it('rejects level with wrong walls length', () => {
    const level = makeValidLevel();
    level.walls = level.walls.slice(0, 10); // truncate
    expect(() => loadLevel(level)).toThrow(LevelParseError);
    try {
      loadLevel(level);
    } catch (e) {
      expect(e).toBeInstanceOf(LevelParseError);
      expect((e as LevelParseError).issues.some((msg) => msg.includes('walls must have exactly'))).toBe(true);
    }
  });

  it('rejects level with out-of-bounds start', () => {
    const level = makeValidLevel();
    level.start = { x: 10, y: 0 };
    expect(() => loadLevel(level)).toThrow(LevelParseError);
    try {
      loadLevel(level);
    } catch (e) {
      expect((e as LevelParseError).issues.some((msg) => msg.includes('start') && msg.includes('out of bounds'))).toBe(true);
    }
  });

  it('rejects level with duplicate plate id', () => {
    const level = makeValidLevel();
    level.plates.push({ id: 'p1', at: { x: 1, y: 1 } });
    expect(() => loadLevel(level)).toThrow(LevelParseError);
    try {
      loadLevel(level);
    } catch (e) {
      expect((e as LevelParseError).issues.some((msg) => msg.includes('duplicate plate id'))).toBe(true);
    }
  });

  it('rejects level with gate referencing unknown plate', () => {
    const level = makeValidLevel();
    level.gates[0]!.plates = ['nonexistent'];
    expect(() => loadLevel(level)).toThrow(LevelParseError);
    try {
      loadLevel(level);
    } catch (e) {
      expect((e as LevelParseError).issues.some((msg) => msg.includes('unknown plate'))).toBe(true);
    }
  });

  it('rejects level with par > loopBudget', () => {
    const level = makeValidLevel();
    level.par = 10;
    level.loopBudget = 5;
    expect(() => loadLevel(level)).toThrow(LevelParseError);
    try {
      loadLevel(level);
    } catch (e) {
      expect((e as LevelParseError).issues.some((msg) => msg.includes('par') && msg.includes('cannot exceed'))).toBe(true);
    }
  });

  it('rejects level with goal == start', () => {
    const level = makeValidLevel();
    level.goal = { x: 0, y: 0 };
    expect(() => loadLevel(level)).toThrow(LevelParseError);
    try {
      loadLevel(level);
    } catch (e) {
      expect((e as LevelParseError).issues.some((msg) => msg.includes('goal must differ'))).toBe(true);
    }
  });

  it('rejects level with negative wall bitmask', () => {
    const level = makeValidLevel();
    level.walls[0] = -1;
    expect(() => loadLevel(level)).toThrow(LevelParseError);
  });

  it('rejects level with wall bitmask > 15', () => {
    const level = makeValidLevel();
    level.walls[0] = 16;
    expect(() => loadLevel(level)).toThrow(LevelParseError);
  });

  it('rejects level with empty id', () => {
    const level = makeValidLevel();
    level.id = '';
    expect(() => loadLevel(level)).toThrow(LevelParseError);
  });

  it('rejects level with zero loopBudget', () => {
    const level = makeValidLevel();
    level.loopBudget = 0;
    expect(() => loadLevel(level)).toThrow(LevelParseError);
  });

  it('rejects level with zero par', () => {
    const level = makeValidLevel();
    level.par = 0;
    expect(() => loadLevel(level)).toThrow(LevelParseError);
  });

  it('rejects level with zero holdTicks', () => {
    const level = makeValidLevel();
    level.gates[0]!.holdTicks = 0;
    expect(() => loadLevel(level)).toThrow(LevelParseError);
  });

  it('rejects level with empty plates array in gate', () => {
    const level = makeValidLevel();
    level.gates[0]!.plates = [];
    expect(() => loadLevel(level)).toThrow(LevelParseError);
  });

  it('accepts level with multiple plates and gates', () => {
    const level = makeValidLevel();
    level.plates.push({ id: 'p2', at: { x: 1, y: 2 } });
    level.gates.push({ id: 'g2', at: { x: 2, y: 3 }, plates: ['p2'], holdTicks: 5 });
    const parsed = loadLevel(level);
    expect(parsed.plates).toHaveLength(2);
    expect(parsed.gates).toHaveLength(2);
  });

  it('accepts level with anchors', () => {
    const level = makeValidLevel();
    level.anchors = [{ at: { x: 1, y: 1 } }, { at: { x: 3, y: 3 } }];
    const parsed = loadLevel(level);
    expect(parsed.anchors).toHaveLength(2);
  });

  it('rejects anchor out of bounds', () => {
    const level = makeValidLevel();
    level.anchors = [{ at: { x: 100, y: 0 } }];
    expect(() => loadLevel(level)).toThrow(LevelParseError);
    try {
      loadLevel(level);
    } catch (e) {
      expect((e as LevelParseError).issues.some((msg) => msg.includes('anchor') && msg.includes('out of bounds'))).toBe(true);
    }
  });

  it('rejects duplicate gate id', () => {
    const level = makeValidLevel();
    level.gates.push({ id: 'g1', at: { x: 1, y: 1 }, plates: ['p1'], holdTicks: 2 });
    expect(() => loadLevel(level)).toThrow(LevelParseError);
    try {
      loadLevel(level);
    } catch (e) {
      expect((e as LevelParseError).issues.some((msg) => msg.includes('duplicate gate id'))).toBe(true);
    }
  });

  it('loadLevelFromJSON parses valid JSON string', () => {
    const level = makeValidLevel();
    const json = JSON.stringify(level);
    const parsed = loadLevelFromJSON(json);
    expect(parsed.id).toBe(level.id);
  });

  it('loadLevelFromJSON rejects invalid JSON', () => {
    expect(() => loadLevelFromJSON('{ invalid json }')).toThrow(LevelParseError);
    try {
      loadLevelFromJSON('{ invalid json }');
    } catch (e) {
      expect((e as LevelParseError).message).toContain('invalid JSON');
    }
  });

  it('loadLevelFromJSON rejects JSON that fails schema', () => {
    const level = makeValidLevel();
    level.walls = []; // wrong length
    const json = JSON.stringify(level);
    expect(() => loadLevelFromJSON(json)).toThrow(LevelParseError);
  });

  it('levelSchema is exported and usable directly', () => {
    const level = makeValidLevel();
    const result = levelSchema.safeParse(level);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.id).toBe(level.id);
    }
  });

  it('handles exactOptionalPropertyTypes correctly', () => {
    const level = makeValidLevel();
    // anchors is optional in the sense that it can be empty, but must be present
    const withoutAnchors = { ...level };
    delete (withoutAnchors as Record<string, unknown>).anchors;
    expect(() => loadLevel(withoutAnchors)).toThrow(LevelParseError);
  });

  it('accepts the bundled sample level', () => {
    const samplePath = join(import.meta.dirname!, '..', 'sample-level.json');
    const json = readFileSync(samplePath, 'utf-8');
    const level = loadLevelFromJSON(json);
    expect(level.id).toBe('sample-01');
    expect(level.width).toBe(5);
    expect(level.height).toBe(4);
    expect(level.walls).toHaveLength(20);
    expect(level.plates).toHaveLength(1);
    expect(level.gates).toHaveLength(1);
    expect(level.anchors).toHaveLength(0);
    expect(level.loopBudget).toBe(5);
    expect(level.par).toBe(3);
  });
});