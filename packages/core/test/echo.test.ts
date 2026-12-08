import { describe, expect, it } from 'vitest';
import {
  ACTION_DOWN,
  ACTION_IDLE,
  ACTION_LEFT,
  ACTION_PARADOX,
  ACTION_RIGHT,
  ACTION_UP,
  EchoError,
  EchoRecorder,
  deserializeTimeline,
  firstOccupancyTick,
  occupancyGrid,
  serializeTimeline,
  timelineHash,
} from '../src/echo.js';
import type { EchoTimeline } from '../src/echo.js';
import { mulberry32 } from '../src/maze.js';

const ACTIONS = [
  ACTION_IDLE,
  ACTION_UP,
  ACTION_RIGHT,
  ACTION_DOWN,
  ACTION_LEFT,
  ACTION_PARADOX,
];

/**
 * Record `count` ticks of a deterministic pseudo-random walk on a
 * width x height grid using the given seed. Returns the recorder.
 */
function recordWalk(width: number, height: number, seed: number, count: number): EchoRecorder {
  const rng = mulberry32(seed);
  const recorder = new EchoRecorder(width, height);
  let x = Math.floor(rng() * width);
  let y = Math.floor(rng() * height);
  for (let i = 0; i < count; i++) {
    const action = ACTIONS[Math.floor(rng() * ACTIONS.length)]!;
    switch (action) {
      case ACTION_UP:
        y = Math.max(0, y - 1);
        break;
      case ACTION_RIGHT:
        x = Math.min(width - 1, x + 1);
        break;
      case ACTION_DOWN:
        y = Math.min(height - 1, y + 1);
        break;
      case ACTION_LEFT:
        x = Math.max(0, x - 1);
        break;
      default:
        break;
    }
    recorder.record(x, y, action);
  }
  return recorder;
}

describe('EchoRecorder', () => {
  it('records ticks with sequential indices', () => {
    const recorder = new EchoRecorder(8, 6);
    expect(recorder.length).toBe(0);
    recorder.record(0, 0, ACTION_IDLE);
    recorder.record(1, 0, ACTION_RIGHT);
    recorder.record(2, 0, ACTION_RIGHT);
    expect(recorder.length).toBe(3);
    expect(recorder.ticks.map((t) => t.tick)).toEqual([0, 1, 2]);
    expect(recorder.ticks.map((t) => [t.x, t.y, t.action])).toEqual([
      [0, 0, ACTION_IDLE],
      [1, 0, ACTION_RIGHT],
      [2, 0, ACTION_RIGHT],
    ]);
  });

  it('rejects out-of-bounds positions', () => {
    const recorder = new EchoRecorder(4, 4);
    expect(() => recorder.record(4, 0, ACTION_IDLE)).toThrow(EchoError);
    expect(() => recorder.record(-1, 0, ACTION_IDLE)).toThrow(EchoError);
    expect(() => recorder.record(0, 4, ACTION_IDLE)).toThrow(EchoError);
    expect(() => recorder.record(0, -1, ACTION_IDLE)).toThrow(EchoError);
    expect(() => recorder.record(1.5, 0, ACTION_IDLE)).toThrow(EchoError);
    expect(recorder.length).toBe(0);
  });

  it('rejects unknown action codes', () => {
    const recorder = new EchoRecorder(4, 4);
    expect(() => recorder.record(0, 0, -1)).toThrow(EchoError);
    expect(() => recorder.record(0, 0, 8)).toThrow(EchoError);
    expect(() => recorder.record(0, 0, 1.5)).toThrow(EchoError);
  });

  it('rejects invalid grid dimensions', () => {
    expect(() => new EchoRecorder(0, 4)).toThrow(EchoError);
    expect(() => new EchoRecorder(65, 4)).toThrow(EchoError);
    expect(() => new EchoRecorder(4, -1)).toThrow(EchoError);
    expect(() => new EchoRecorder(4, 65)).toThrow(EchoError);
  });

  it('toTimeline returns an independent snapshot', () => {
    const recorder = new EchoRecorder(4, 4);
    recorder.record(1, 2, ACTION_IDLE);
    const timeline = recorder.toTimeline();
    recorder.record(2, 2, ACTION_RIGHT);
    expect(timeline.ticks.length).toBe(1);
    expect(recorder.length).toBe(2);
  });
});

describe('echo timeline serialization', () => {
  it('round-trips a 500-tick recording losslessly', () => {
    const recorder = recordWalk(12, 9, 1234, 500);
    expect(recorder.length).toBe(500);

    const text = recorder.serialize();
    const restored = deserializeTimeline(text);

    expect(restored.width).toBe(12);
    expect(restored.height).toBe(9);
    expect(restored.ticks.length).toBe(500);
    for (let i = 0; i < 500; i++) {
      expect(restored.ticks[i]).toEqual(recorder.ticks[i]);
    }
    // Re-serializing the restored timeline yields the identical string.
    expect(serializeTimeline(restored)).toBe(text);
    // And the hashes match.
    expect(timelineHash(restored)).toBe(timelineHash(recorder.toTimeline()));
  });

  it('round-trips 500 ticks across many seeds', () => {
    for (let seed = 0; seed < 25; seed++) {
      const recorder = recordWalk(16, 16, seed * 7919 + 1, 500);
      const restored = deserializeTimeline(recorder.serialize());
      expect(restored.ticks).toEqual(recorder.ticks);
      expect(timelineHash(restored)).toBe(timelineHash(recorder.toTimeline()));
    }
  });

  it('round-trips an empty timeline', () => {
    const recorder = new EchoRecorder(5, 5);
    const text = recorder.serialize();
    expect(text).toBe('ce1:5x5:0:');
    const restored = deserializeTimeline(text);
    expect(restored.ticks).toEqual([]);
    expect(restored.width).toBe(5);
    expect(restored.height).toBe(5);
  });

  it('serialization is deterministic for identical recordings', () => {
    const a = recordWalk(8, 8, 99, 200).serialize();
    const b = recordWalk(8, 8, 99, 200).serialize();
    expect(a).toBe(b);
  });

  it('different recordings produce different hashes', () => {
    const hashes = new Set<string>();
    for (let seed = 0; seed < 50; seed++) {
      hashes.add(timelineHash(recordWalk(8, 8, seed, 100).toTimeline()));
    }
    expect(hashes.size).toBe(50);
  });

  it('rejects malformed strings', () => {
    expect(() => deserializeTimeline('')).toThrow(EchoError);
    expect(() => deserializeTimeline('not-a-timeline')).toThrow(EchoError);
    expect(() => deserializeTimeline('ce2:4x4:0:')).toThrow(EchoError);
    // payload length mismatch (5 chars per tick)
    expect(() => deserializeTimeline('ce1:4x4:2:000000000')).toThrow(EchoError);
    // unknown action char
    expect(() => deserializeTimeline('ce1:4x4:1:z0000')).toThrow(EchoError);
    // out-of-bounds coordinate
    expect(() => deserializeTimeline('ce1:4x4:1:0ff00')).toThrow(EchoError);
    // grid dimensions out of range
    expect(() => deserializeTimeline('ce1:0x4:0:')).toThrow(EchoError);
    expect(() => deserializeTimeline('ce1:65x4:0:')).toThrow(EchoError);
  });
});

describe('echo timeline helpers', () => {
  it('occupancyGrid counts per-cell occupancy', () => {
    const timeline: EchoTimeline = {
      width: 3,
      height: 2,
      ticks: [
        { tick: 0, x: 0, y: 0, action: ACTION_IDLE },
        { tick: 1, x: 0, y: 0, action: ACTION_RIGHT },
        { tick: 2, x: 1, y: 0, action: ACTION_DOWN },
        { tick: 3, x: 1, y: 1, action: ACTION_LEFT },
      ],
    };
    const grid = occupancyGrid(timeline);
    expect(grid[0]).toBe(2); // (0,0) visited twice
    expect(grid[1]).toBe(1); // (1,0) once
    expect(grid[4]).toBe(1); // (1,1) once
    expect(grid[2]).toBe(0); // (2,0) never
  });

  it('firstOccupancyTick finds the first visit or -1', () => {
    const timeline: EchoTimeline = {
      width: 4,
      height: 4,
      ticks: [
        { tick: 0, x: 1, y: 1, action: ACTION_IDLE },
        { tick: 1, x: 2, y: 1, action: ACTION_RIGHT },
        { tick: 2, x: 1, y: 1, action: ACTION_LEFT },
      ],
    };
    expect(firstOccupancyTick(timeline, 1, 1)).toBe(0);
    expect(firstOccupancyTick(timeline, 2, 1)).toBe(1);
    expect(firstOccupancyTick(timeline, 3, 3)).toBe(-1);
  });
});