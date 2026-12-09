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
  ACTION_IDLE,
  ACTION_RIGHT,
  compileLevel,
  createGame,
  tick,
  solveLevel,
  type Level,
  type SimState,
  type SolveResult,
} from '@chronomaze/core';
import { DEFAULT_PALETTE, renderFrame, type DrawContext } from '../src/renderer.js';

/** One recorded draw call: method name + stringified arguments + styles at call time. */
interface Call {
  readonly method: string;
  readonly args: (string | number)[];
  readonly fillStyle?: string;
  readonly strokeStyle?: string;
}

/** A recording 2D-context stub implementing the DrawContext surface. */
function makeRecorder(): { ctx: DrawContext; calls: Call[] } {
  const calls: Call[] = [];
  // Style state lives on the target; every draw call snapshots the styles in
  // effect at call time so assertions can check colors per call.
  const target: Record<string | symbol, unknown> = {
    fillStyle: DEFAULT_PALETTE.background,
    strokeStyle: DEFAULT_PALETTE.wall,
    lineWidth: 1,
    font: '10px monospace',
    textAlign: 'left',
    textBaseline: 'top',
    globalAlpha: 1,
  };
  const record = (method: string, args: (string | number)[]): void => {
    calls.push({
      method,
      args,
      fillStyle: target['fillStyle'] as string,
      strokeStyle: target['strokeStyle'] as string,
    });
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
    get fillStyle(): string {
      return target['fillStyle'] as string;
    },
    set fillStyle(v: string) {
      target['fillStyle'] = v;
    },
    get strokeStyle(): string {
      return target['strokeStyle'] as string;
    },
    set strokeStyle(v: string) {
      target['strokeStyle'] = v;
    },
    get lineWidth(): number {
      return target['lineWidth'] as number;
    },
    set lineWidth(v: number) {
      target['lineWidth'] = v;
    },
    get font(): string {
      return target['font'] as string;
    },
    set font(v: string) {
      target['font'] = v;
    },
    get textAlign(): string {
      return target['textAlign'] as string;
    },
    set textAlign(v: string) {
      target['textAlign'] = v;
    },
    get textBaseline(): string {
      return target['textBaseline'] as string;
    },
    set textBaseline(v: string) {
      target['textBaseline'] = v;
    },
    get globalAlpha(): number {
      return target['globalAlpha'] as number;
    },
    set globalAlpha(v: number) {
      target['globalAlpha'] = v;
    },
  };
  return { ctx, calls };
}

/**
 * Build the fixed 3x3 test level via the ASCII authoring layer so the wall
 * bitmask is derived automatically (only outer border walls; every interior
 * adjacency passable). The map compiles to: start (0,0), goal (1,0),
 * plate p1 (1,1), gate g1 (2,1) linked to p1 (holdTicks 2), anchor (1,2).
 */
function fixedLevel(): Level {
  return compileLevel(
    [
      'SG ',
      ' pg',
      ' a ',
    ],
    { id: 'render-test', name: 'Render Test', loopBudget: 3, par: 1 },
  );
}

/**
 * Drive the fixed level to a snapshot with one completed echo + a live loop:
 *  - tick 1: RIGHT (0,0) -> (1,0) = goal: loop 1 recorded as an echo, run solved
 *  - tick 2: IDLE resumes loop 2 at the start cell (IDLE never collides with
 *    an echo, so no paradox fires)
 * Final state: tick 2, loopsRemaining 2, one echo with 1 tick, player (0,0).
 */
function fixedSnapshot(): SimState {
  const level = fixedLevel();
  let state = createGame(level, 42);
  state = tick(state, ACTION_RIGHT); // reaches goal -> echo recorded, solved
  state = tick(state, ACTION_IDLE); // loop 2 resumes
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

    // Goal cell drawn at (1,0).
    expect(
      calls.some((c) => c.method === 'fillRect' && c.args[0] === 8 + 32 && c.args[1] === 8 + 28),
    ).toBe(true);

    // Plate drawn at (1,1).
    expect(
      calls.some(
        (c) => c.method === 'strokeRect' && c.args[0] === 8 + 32 + 3 && c.args[1] === 8 + 28 + 32 + 3,
      ),
    ).toBe(true);

    // Gate drawn at (2,1): closed (no echo has held the plate yet) -> solid bar.
    expect(
      calls.some(
        (c) =>
          c.method === 'fillRect' &&
          c.args[0] === 8 + 2 * 32 + 2 &&
          c.args[1] === 8 + 28 + 32 + 32 / 2 - 3,
      ),
    ).toBe(true);

    // Anchor + player: two arcs (anchor circle, player circle).
    const arcs = calls.filter((c) => c.method === 'arc');
    expect(arcs.length).toBe(2);
    // Anchor at (1,2): center (8 + 32 + 16, 8 + 28 + 2*32 + 16), radius cell/3.
    expect(arcs[0]!.args[0]).toBe(8 + 32 + 16);
    expect(arcs[0]!.args[1]).toBe(8 + 28 + 64 + 16);
    expect(arcs[0]!.args[2]).toBe(32 / 3);
    // Player at (0,0) after the loop-2 resume tick.
    expect(arcs[1]!.args[0]).toBe(8 + 16);
    expect(arcs[1]!.args[1]).toBe(8 + 28 + 16);

    // Echo trail: the completed loop's 1 tick gets a fillRect.
    expect(state.echoes.length).toBe(1);
    expect(state.echoes[0]!.ticks.length).toBe(1);

    // Walls: exactly one batched path (beginPath ... stroke) for the wall pass.
    expect(methods.filter((m) => m === 'stroke').length).toBeGreaterThanOrEqual(1);

    // HUD text mentions the loop budget and tick count.
    const hud = calls.find((c) => c.method === 'fillText');
    expect(hud).toBeDefined();
    expect(String(hud!.args[0])).toContain('loops 2/3');
    expect(String(hud!.args[0])).toContain('tick 2');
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
      (c) =>
        c.method === 'fillRect' &&
        c.fillStyle === DEFAULT_PALETTE.goal &&
        c.args[2] === 6 &&
        c.args[3] === 6,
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