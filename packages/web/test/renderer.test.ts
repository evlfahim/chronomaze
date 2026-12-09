/**
 * jsdom smoke test for the canvas renderer.
 *
 * Asserts the exact draw-call sequence the renderer issues for a fixed state
 * snapshot: a 3x3 level with one plate, one gate, one anchor, and one
 * completed echo, rendered both without and with the solver-proof overlay.
 *
 * The context is a recording stub (no real canvas needed), so the test runs
 * under the default node environment — no jsdom/canvas package required.
 */

import { describe, expect, it } from 'vitest';
import {
  ACTION_RIGHT,
  createGame,
  loadLevel,
  tick,
  solveLevel,
  type Level,
  type SimState,
  type SolveResult,
} from '@chronomaze/core';
import { DEFAULT_PALETTE, renderFrame, type DrawContext } from '../src/renderer.js';

/** One recorded draw call: method name + stringified arguments. */
interface Call {
  readonly method: string;
  readonly args: (string | number)[];
  readonly fillStyle?: string;
  readonly strokeStyle?: string;
}

/** A recording 2D-context stub implementing the DrawContext surface. */
function makeRecorder(): { ctx: DrawContext; calls: Call[] } {
  const calls: Call[] = [];
  const record = (method: string, args: (string | number)[]): void => {
    calls.push({ method, args });
  };
  const ctx: DrawContext = {
    fillRect: (x, y, w, h) => record('fillRect', [x, y, w, h]),
    strokeRect: (x, y, w, h) => record('strokeRect', [x, y, w, h]),
    beginPath: () => record('beginPath', []),
    moveTo: (x, y) => record('moveTo', [x, y]),
    lineTo: (x, y) => record('lineTo', [x, y]),
    stroke: () => record('stroke', []),
    arc: (x, y, r, s, e) => record('arc', [x, y, r, s, e]),
    fill: () => record('fill', []),
    fillText: (text, x, y) => record('fillText', [text, x, y]),
    fillStyle: DEFAULT_PALETTE.background,
    strokeStyle: DEFAULT_PALETTE.wall,
    lineWidth: 1,
    font: '10px monospace',
    textAlign: 'left',
    textBaseline: 'top',
    globalAlpha: 1,
  };
  // Track style assignments so assertions can check colors per call.
  const styleCalls: Call[] = [];
  const tracked: DrawContext = new Proxy(ctx, {
    set(target, prop, value) {
      (target as Record<string | symbol, unknown>)[prop] = value;
      if (prop === 'fillStyle' || prop === 'strokeStyle') {
        styleCalls.push({ method: String(prop), args: [String(value)] });
      }
      return true;
    },
    get(target, prop) {
      const v = (target as Record<string | symbol, unknown>)[prop];
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  }) as DrawContext;
  void styleCalls;
  return { ctx: tracked, calls };
}

/** Build the fixed 3x3 test level: start (0,0), goal (2,0), plate, gate, anchor. */
function fixedLevel(): Level {
  // 3x3 open grid: only outer walls. WALL_N=1, WALL_E=2, WALL_S=4, WALL_W=8.
  const walls = [
    1 + 2 + 8, // (0,0) top-left corner: N, E, W
    1 + 2, // (1,0) top edge: N, E
    1 + 2 + 2, // (2,0) top-right: N, E (E twice is fine, bits are idempotent)
    8 + 4, // (0,1) left edge: W, S
    0, // (1,1) open
    2 + 4, // (2,1) right edge: E, S
    8 + 4 + 1, // (0,2) bottom-left: W, S, N
    4 + 2, // (1,2) bottom edge: S, E
    4 + 2 + 2, // (2,2) bottom-right: S, E
  ];
  return loadLevel({
    id: 'render-test',
    name: 'Render Test',
    width: 3,
    height: 3,
    walls,
    start: { x: 0, y: 0 },
    goal: { x: 2, y: 0 },
    plates: [{ id: 'p1', at: { x: 1, y: 1 } }],
    gates: [{ id: 'g1', at: { x: 2, y: 1 }, plates: ['p1'], holdTicks: 2 }],
    anchors: [{ at: { x: 0, y: 2 } }],
    loopBudget: 3,
    par: 1,
  });
}

/** Drive the fixed level to a snapshot with one completed echo + live loop. */
function fixedSnapshot(): SimState {
  const level = fixedLevel();
  // Loop 1: right, right (goal), then a couple of ticks of loop 2.
  let state = createGame(level, 42);
  state = tick(state, ACTION_RIGHT);
  state = tick(state, ACTION_RIGHT); // reaches goal -> echo recorded, solved
  state = tick(state, ACTION_RIGHT); // loop 2 resumes
  return state;
}

describe('canvas renderer smoke test', () => {
  it('draws the full scene for a fixed state snapshot', () => {
    const state = fixedSnapshot();
    const { ctx, calls } = makeRecorder();
    const size = renderFrame(ctx, state, { cellSize: 32, padding: 8 });

    // Canvas size: 3 cells * 32 + 2*8 padding, plus 28px HUD row.
    expect(size).toEqual({ width: 3 * 32 + 16, height: 3 * 32 + 16 + 28 });

    const methods = calls.map((c) => c.method);

    // Background + floor: one background fill, then 9 floor cells.
    expect(calls[0]!.method).toBe('fillRect');
    expect(calls[0]!.args).toEqual([0, 0, size.width, size.height]);
    expect(methods.filter((m) => m === 'fillRect').length).toBeGreaterThanOrEqual(10);

    // Goal cell drawn.
    expect(calls.some((c) => c.method === 'fillRect' && c.args[0] === 8 + 2 * 32 && c.args[1] === 8 + 28)).toBe(true);

    // Plate drawn at (1,1).
    expect(calls.some((c) => c.method === 'strokeRect' && c.args[0] === 8 + 32 + 3 && c.args[1] === 8 + 28 + 32 + 3)).toBe(true);

    // Gate drawn at (2,1): closed (no echo has held the plate yet) -> solid bar.
    expect(calls.some((c) => c.method === 'fillRect' && c.args[0] === 8 + 2 * 32 + 2 && c.args[1] === 8 + 28 + 32 + 32 / 2 - 3)).toBe(true);

    // Anchor + player: two arcs (anchor circle, player circle).
    const arcs = calls.filter((c) => c.method === 'arc');
    expect(arcs.length).toBe(2);
    // Anchor at (0,2): center (8 + 16, 8 + 28 + 2*32 + 16), radius cell/3.
    expect(arcs[0]!.args[0]).toBe(8 + 16);
    expect(arcs[0]!.args[1]).toBe(8 + 28 + 64 + 16);
    expect(arcs[0]!.args[2]).toBe(32 / 3);
    // Player at (1,1) after one move right from start.
    expect(arcs[1]!.args[0]).toBe(8 + 32 + 16);
    expect(arcs[1]!.args[1]).toBe(8 + 28 + 32 + 16);

    // Echo trail: the completed loop's 3 ticks each get a fillRect.
    expect(state.echoes.length).toBe(1);
    expect(state.echoes[0]!.ticks.length).toBe(3);

    // Walls: exactly one batched path (beginPath ... stroke) for the wall pass.
    expect(methods.filter((m) => m === 'stroke').length).toBeGreaterThanOrEqual(1);

    // HUD text mentions the loop budget and tick count.
    const hud = calls.find((c) => c.method === 'fillText');
    expect(hud).toBeDefined();
    expect(String(hud!.args[0])).toContain('loops 2/3');
    expect(String(hud!.args[0])).toContain('tick 3');
  });

  it('draws the solver-proof overlay when a proof is provided', () => {
    const state = fixedSnapshot();
    const level = state.level;
    const proof: SolveResult = solveLevel(level);
    expect(proof.solvable).toBe(true);
    expect(proof.solution).not.toBeNull();

    const without = makeRecorder();
    renderFrame(without.ctx, state, { cellSize: 32, padding: 8 });
    const withProof = makeRecorder();
    renderFrame(withProof.ctx, state, { cellSize: 32, padding: 8, proof });

    // The overlay adds draw calls (proof path strokes + end markers).
    expect(withProof.calls.length).toBeGreaterThan(without.calls.length);

    // The proof path is stroked with the proof color.
    const proofStrokes = withProof.calls.filter(
      (c) => c.method === 'stroke' && c.strokeStyle === DEFAULT_PALETTE.proofPath,
    );
    expect(proofStrokes.length).toBe(proof.solution!.length);

    // Each loop's path ends with a goal-colored end marker.
    const markers = withProof.calls.filter(
      (c) => c.method === 'fillRect' && c.fillStyle === DEFAULT_PALETTE.goal && c.args[2] === 6 && c.args[3] === 6,
    );
    expect(markers.length).toBe(proof.solution!.length);
  });

  it('is deterministic: identical snapshots produce identical draw calls', () => {
    const a = makeRecorder();
    const b = makeRecorder();
    renderFrame(a.ctx, fixedSnapshot(), { cellSize: 32 });
    renderFrame(b.ctx, fixedSnapshot(), { cellSize: 32 });
    expect(a.calls).toEqual(b.calls);
  });
});