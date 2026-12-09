/**
 * ChronoMaze canvas renderer.
 *
 * Pure drawing layer: it takes a `SimState` (plus optional solver proof) and
 * paints it onto a 2D canvas context. No game logic lives here — the renderer
 * only reads state and issues draw calls, which keeps it trivially testable
 * (see packages/web/test/renderer.test.ts, which asserts the exact draw-call
 * sequence for a fixed state snapshot against a recording context).
 *
 * What gets drawn, in order:
 *  1. background
 *  2. floor cells
 *  3. goal cell
 *  4. plates (filled when held by an echo/anchor on this tick)
 *  5. gates (open = passable tint, closed = solid bar)
 *  6. anchor echoes (frozen permanent walls)
 *  7. echo trails (completed loops, oldest first) + current-loop trail
 *  8. walls (edge segments)
 *  9. player
 * 10. loop-budget HUD (loops remaining, tick, paradoxes, status)
 * 11. solver-proof debug overlay (optional): the winning path per loop
 *
 * The palette is colorblind-safe (Okabe–Ito derived): state is encoded by
 * shape and lightness as well as hue, so no information is carried by color
 * alone.
 */

import type { Level, SimState, SolveResult } from '@chronomaze/core';
import { anchorEchoes, gateIsOpen } from '@chronomaze/core';

/** Minimal 2D context surface the renderer needs (CanvasRenderingContext2D satisfies it). */
export interface DrawContext {
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  fill(): void;
  fillText(text: string, x: number, y: number): void;
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  globalAlpha: number;
}

/** Renderer options. */
export interface RenderOptions {
  /** Cell size in pixels. Default 32. */
  readonly cellSize?: number;
  /** Extra pixels of padding around the maze. Default 8. */
  readonly padding?: number;
  /**
   * Solver proof overlay: when provided, the winning path is drawn per loop
   * (loop i's script is drawn as a dashed proof path over loop i's region).
   */
  readonly proof?: SolveResult | null;
  /** Colorblind-safe palette (default). Overridable for theming. */
  readonly palette?: Palette;
  /**
   * Reduced motion: when true, echo trails and the current-loop trail are
   * skipped so the frame never flickers. Static elements (maze, plates,
   * gates, HUD) are unchanged.
   */
  readonly reducedMotion?: boolean;
}

/** Colorblind-safe palette (Okabe–Ito derived). */
export interface Palette {
  readonly background: string;
  readonly floor: string;
  readonly wall: string;
  readonly goal: string;
  readonly plateIdle: string;
  readonly plateHeld: string;
  readonly gateOpen: string;
  readonly gateClosed: string;
  readonly anchor: string;
  readonly player: string;
  readonly hudText: string;
  readonly proofPath: string;
  /** Echo trail colors, indexed by echo age (oldest first), wrapping. */
  readonly echoTrails: readonly string[];
}

/** Default colorblind-safe palette. */
export const DEFAULT_PALETTE: Palette = {
  background: '#11141d',
  floor: '#1c2130',
  wall: '#e8ecf4',
  goal: '#f0e442', // yellow
  plateIdle: '#56b4e9', // sky blue
  plateHeld: '#009e73', // bluish green
  gateOpen: '#0072b2', // blue
  gateClosed: '#d55e00', // vermillion
  anchor: '#cc79a7', // reddish purple
  player: '#ffffff',
  hudText: '#e8ecf4',
  proofPath: '#00d1ff',
  echoTrails: ['#56b4e9', '#e69f00', '#009e73', '#cc79a7', '#d55e00', '#0072b2'],
};

/** Direction deltas per movement action code (ACTION_UP..ACTION_LEFT). */
const DIR_DELTA: ReadonlyArray<{ dx: number; dy: number }> = [
  { dx: 0, dy: -1 }, // ACTION_UP
  { dx: 1, dy: 0 }, // ACTION_RIGHT
  { dx: 0, dy: 1 }, // ACTION_DOWN
  { dx: -1, dy: 0 }, // ACTION_LEFT
];

/** Wall bit per direction (N, E, S, W). */
const WALL_BIT = [1, 2, 4, 8] as const;

/** Error thrown when rendering invalid state. */
export class RenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RenderError';
  }
}

/**
 * Paint one frame of `state` onto `ctx`.
 *
 * Deterministic: the same state + options always produce the same draw-call
 * sequence. Returns the canvas size in pixels (width, height) so hosts can
 * size their canvas element.
 */
export function renderFrame(
  ctx: DrawContext,
  state: SimState,
  options: RenderOptions = {},
): { width: number; height: number } {
  const cell = options.cellSize ?? 32;
  const pad = options.padding ?? 8;
  const palette = options.palette ?? DEFAULT_PALETTE;
  const level = state.level;

  const hudHeight = 28;
  const width = pad * 2 + level.width * cell;
  const height = pad * 2 + hudHeight + level.height * cell;

  // 1. Background.
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  const ox = pad;
  const oy = pad + hudHeight;

  // 2. Floor cells.
  ctx.fillStyle = palette.floor;
  for (let y = 0; y < level.height; y++) {
    for (let x = 0; x < level.width; x++) {
      ctx.fillRect(ox + x * cell, oy + y * cell, cell, cell);
    }
  }

  // 3. Goal cell (filled square with an outline — shape-coded, not color-only).
  ctx.fillStyle = palette.goal;
  ctx.fillRect(ox + level.goal.x * cell, oy + level.goal.y * cell, cell, cell);
  ctx.strokeStyle = palette.background;
  ctx.lineWidth = 2;
  ctx.strokeRect(ox + level.goal.x * cell + 4, oy + level.goal.y * cell + 4, cell - 8, cell - 8);

  // 4. Plates: filled when held by an echo/anchor on this tick.
  const anchors = anchorEchoes(level);
  const heldPlates = heldPlateIds(level, state, anchors);
  ctx.lineWidth = 1;
  for (const plate of level.plates) {
    ctx.fillStyle = heldPlates.has(plate.id) ? palette.plateHeld : palette.plateIdle;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(ox + plate.at.x * cell + 3, oy + plate.at.y * cell + 3, cell - 6, cell - 6);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = heldPlates.has(plate.id) ? palette.plateHeld : palette.plateIdle;
    ctx.strokeRect(ox + plate.at.x * cell + 3, oy + plate.at.y * cell + 3, cell - 6, cell - 6);
  }

  // 5. Gates: open = translucent passable tint; closed = solid bar.
  for (const gate of level.gates) {
    const open = gateIsOpen(level, state.echoes, state.loopStartTick, state.tick, gate, anchors);
    const gx = ox + gate.at.x * cell;
    const gy = oy + gate.at.y * cell;
    if (open) {
      ctx.fillStyle = palette.gateOpen;
      ctx.globalAlpha = 0.35;
      ctx.fillRect(gx, gy, cell, cell);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = palette.gateOpen;
      ctx.strokeRect(gx + 1, gy + 1, cell - 2, cell - 2);
    } else {
      ctx.fillStyle = palette.gateClosed;
      ctx.fillRect(gx + 2, gy + cell / 2 - 3, cell - 4, 6);
    }
  }

  // 6. Anchor echoes: frozen permanent walls (circle — shape-coded).
  ctx.fillStyle = palette.anchor;
  for (const a of level.anchors) {
    ctx.beginPath();
    ctx.arc(ox + a.at.x * cell + cell / 2, oy + a.at.y * cell + cell / 2, cell / 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // 7. Echo trails: completed loops (oldest first) + the current loop.
  // Skipped entirely in reduced-motion mode (no per-frame flicker).
  if (!options.reducedMotion) {
    state.echoes.forEach((echo, i) => {
      ctx.fillStyle = palette.echoTrails[i % palette.echoTrails.length]!;
      ctx.globalAlpha = 0.45;
      for (const t of echo.ticks) {
        ctx.fillRect(ox + t.x * cell + 6, oy + t.y * cell + 6, cell - 12, cell - 12);
      }
      ctx.globalAlpha = 1;
    });
    ctx.fillStyle = palette.player;
    ctx.globalAlpha = 0.25;
    for (const t of state.currentLoop) {
      ctx.fillRect(ox + t.x * cell + 8, oy + t.y * cell + 8, cell - 16, cell - 16);
    }
    ctx.globalAlpha = 1;
  }

  // 8. Walls: edge segments.
  ctx.strokeStyle = palette.wall;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let y = 0; y < level.height; y++) {
    for (let x = 0; x < level.width; x++) {
      const bits = level.walls[y * level.width + x]!;
      const cx = ox + x * cell;
      const cy = oy + y * cell;
      if (bits & WALL_BIT[0]!) {
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + cell, cy);
      }
      if (bits & WALL_BIT[1]!) {
        ctx.moveTo(cx + cell, cy);
        ctx.lineTo(cx + cell, cy + cell);
      }
      if (bits & WALL_BIT[2]!) {
        ctx.moveTo(cx, cy + cell);
        ctx.lineTo(cx + cell, cy + cell);
      }
      if (bits & WALL_BIT[3]!) {
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx, cy + cell);
      }
    }
  }
  ctx.stroke();

  // 9. Player (filled circle on top of everything in the maze area).
  ctx.fillStyle = palette.player;
  ctx.beginPath();
  ctx.arc(ox + state.x * cell + cell / 2, oy + state.y * cell + cell / 2, cell / 3, 0, Math.PI * 2);
  ctx.fill();

  // 10. Loop-budget HUD.
  ctx.fillStyle = palette.hudText;
  ctx.font = '12px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const status = state.status === 'playing' ? '' : ` [${state.status.toUpperCase()}]`;
  ctx.fillText(
    `loops ${state.loopsRemaining}/${level.loopBudget}  tick ${state.tick}  ` +
      `paradoxes ${state.paradoxCount}${status}`,
    pad,
    pad,
  );

  // 11. Solver-proof debug overlay.
  if (options.proof && options.proof.solvable && options.proof.solution) {
    drawProofOverlay(ctx, level, options.proof, ox, oy, cell, palette);
  }

  return { width, height };
}

/**
 * Which plate ids are held on the current tick by a completed echo or an
 * anchor. Mirrors the simulation's plate-hold rule closely enough for
 * rendering: a plate counts as held when an echo/anchor occupies it now.
 * (The gate's own open/closed state — which applies the K-tick streak — is
 * computed by `gateIsOpen` above.)
 */
function heldPlateIds(
  level: Level,
  state: SimState,
  anchors: readonly { readonly ticks: readonly { readonly x: number; readonly y: number }[] }[],
): Set<string> {
  const held = new Set<string>();
  const loopTick = state.tick - state.loopStartTick;
  const occupants: { readonly x: number; readonly y: number }[] = [];
  for (const echo of state.echoes) {
    const t = echo.ticks[loopTick];
    if (t !== undefined) {
      occupants.push(t);
    }
  }
  for (const a of anchors) {
    const t = a.ticks[loopTick];
    if (t !== undefined) {
      occupants.push(t);
    }
  }
  for (const plate of level.plates) {
    for (const o of occupants) {
      if (o.x === plate.at.x && o.y === plate.at.y) {
        held.add(plate.id);
        break;
      }
    }
  }
  return held;
}

/**
 * Draw the solver's proof: for each loop of the winning solution, walk the
 * loop's script from the loop's start cell and stroke the path. Loops after
 * the first start at the goal (the previous loop ended there) — the proof
 * overlay is a schematic of the solution, not a replay of live state.
 */
function drawProofOverlay(
  ctx: DrawContext,
  level: Level,
  proof: SolveResult,
  ox: number,
  oy: number,
  cell: number,
  palette: Palette,
): void {
  const solution = proof.solution;
  if (!solution) {
    return;
  }
  ctx.strokeStyle = palette.proofPath;
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.9;
  let cx = level.start.x;
  let cy = level.start.y;
  for (const loop of solution) {
    ctx.beginPath();
    ctx.moveTo(ox + cx * cell + cell / 2, oy + cy * cell + cell / 2);
    for (const action of loop.script) {
      const dir = DIR_DELTA[action - 1];
      if (dir === undefined) {
        continue;
      }
      cx += dir.dx;
      cy += dir.dy;
      ctx.lineTo(ox + cx * cell + cell / 2, oy + cy * cell + cell / 2);
    }
    ctx.stroke();
    // Mark the loop's end (goal reached) with a small square.
    ctx.fillStyle = palette.goal;
    ctx.fillRect(ox + cx * cell + cell / 2 - 3, oy + cy * cell + cell / 2 - 3, 6, 6);
  }
  ctx.globalAlpha = 1;
}