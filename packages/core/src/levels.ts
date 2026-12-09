/**
 * Level pack authoring helpers (step 13).
 *
 * Hand-tuned levels are authored as ASCII maps and compiled to the level JSON
 * schema. The ASCII format is the human-editable source of truth; the JSON in
 * packages/core/levels/ is generated from it and machine-validated by
 * `npm run validate:levels`.
 *
 * ASCII map legend:
 *
 *   ' '   open floor cell (no walls)
 *   '#'   wall cell (all four walls)
 *   'S'   start cell (open floor)
 *   'G'   goal cell (open floor)
 *   'p'   plate p1 (open floor)
 *   'q'   plate p2 (open floor)
 *   'g'   gate g1 linked to p1, holdTicks 2, mode 'any'
 *   'h'   gate g2 linked to p2, holdTicks 2, mode 'any'
 *   'H'   gate g3 linked to p1+p2, holdTicks 3, mode 'all'
 *   'a'   anchor (frozen echo wall)
 *
 *   '1'   gate g1 linked to p1, holdTicks 3, mode 'any'
 *   '2'   gate g2 linked to p2, holdTicks 3, mode 'any'
 *   '3'   gate g3 linked to p1+p2, holdTicks 3, mode 'all'
 *   '4'   gate g4 linked to p1+p2, holdTicks 4, mode 'all'
 *
 * Corridor walls are derived from the open-cell layout: two adjacent open
 * cells share no wall between them, and every other adjacency is walled.
 * Border cells get their outer walls.
 */

import { loadLevel } from './level.js';
import type { Level } from './level.js';
import { WALL_N, WALL_E, WALL_S, WALL_W } from './maze.js';

/** A gate definition extracted from an ASCII marker. */
interface GateSpec {
  readonly id: string;
  readonly at: { x: number; y: number };
  readonly plates: string[];
  readonly holdTicks: number;
  readonly mode: 'any' | 'all';
}

/** Marker -> gate spec. */
const GATE_MARKERS: Readonly<Record<string, Omit<GateSpec, 'at'>>> = {
  g: { id: 'g1', plates: ['p1'], holdTicks: 2, mode: 'any' },
  h: { id: 'g2', plates: ['p2'], holdTicks: 2, mode: 'any' },
  H: { id: 'g3', plates: ['p1', 'p2'], holdTicks: 3, mode: 'all' },
  '1': { id: 'g1', plates: ['p1'], holdTicks: 3, mode: 'any' },
  '2': { id: 'g2', plates: ['p2'], holdTicks: 3, mode: 'any' },
  '3': { id: 'g3', plates: ['p1', 'p2'], holdTicks: 3, mode: 'all' },
  '4': { id: 'g4', plates: ['p1', 'p2'], holdTicks: 4, mode: 'all' },
};

/** Marker -> plate id. */
const PLATE_MARKERS: Readonly<Record<string, string>> = {
  p: 'p1',
  q: 'p2',
};

export interface CompileOptions {
  readonly id: string;
  readonly name: string;
  readonly loopBudget: number;
  readonly par: number;
}

/**
 * Compile an ASCII map + options into a validated Level.
 *
 * Throws Error on malformed maps (unknown marker, missing start/goal, ragged
 * rows).
 */
export function compileLevel(rows: readonly string[], opts: CompileOptions): Level {
  const height = rows.length;
  if (height === 0) {
    throw new Error('map is empty');
  }
  const width = rows[0]!.length;
  if (width === 0) {
    throw new Error('map rows are empty');
  }
  for (const [y, row] of rows.entries()) {
    if (row.length !== width) {
      throw new Error(`row ${y} has length ${row.length}, expected ${width}`);
    }
  }

  const walls: number[] = new Array(width * height).fill(0);
  const plates: { id: string; at: { x: number; y: number } }[] = [];
  const gates: GateSpec[] = [];
  const anchors: { at: { x: number; y: number } }[] = [];
  let start: { x: number; y: number } | null = null;
  let goal: { x: number; y: number } | null = null;

  const isOpen = (x: number, y: number): boolean => {
    if (x < 0 || y < 0 || x >= width || y >= height) return false;
    return rows[y]![x] !== '#';
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ch = rows[y]![x]!;
      const idx = y * width + x;

      if (ch === '#') {
        walls[idx] = WALL_N | WALL_E | WALL_S | WALL_W;
        continue;
      }

      // Open cell: derive walls from adjacency.
      let w = 0;
      if (!isOpen(x, y - 1)) w |= WALL_N;
      if (!isOpen(x + 1, y)) w |= WALL_E;
      if (!isOpen(x, y + 1)) w |= WALL_S;
      if (!isOpen(x - 1, y)) w |= WALL_W;
      walls[idx] = w;

      if (ch === 'S') {
        if (start) throw new Error('map has more than one start');
        start = { x, y };
      } else if (ch === 'G') {
        if (goal) throw new Error('map has more than one goal');
        goal = { x, y };
      } else if (ch in PLATE_MARKERS) {
        plates.push({ id: PLATE_MARKERS[ch]!, at: { x, y } });
      } else if (ch in GATE_MARKERS) {
        gates.push({ ...GATE_MARKERS[ch]!, at: { x, y } });
      } else if (ch === 'a') {
        anchors.push({ at: { x, y } });
      } else if (ch !== ' ') {
        throw new Error(`unknown map marker '${ch}' at (${x},${y})`);
      }
    }
  }

  if (!start) throw new Error('map has no start cell');
  if (!goal) throw new Error('map has no goal cell');

  return loadLevel({
    id: opts.id,
    name: opts.name,
    width,
    height,
    walls,
    start,
    goal,
    plates,
    gates,
    anchors,
    loopBudget: opts.loopBudget,
    par: opts.par,
  });
}

/** Render a Level back to an ASCII map (for docs / debugging). */
export function renderLevel(level: Level): string {
  const grid: string[][] = [];
  for (let y = 0; y < level.height; y++) {
    const row: string[] = [];
    for (let x = 0; x < level.width; x++) {
      const w = level.walls[y * level.width + x]!;
      row.push(w === 15 ? '#' : ' ');
    }
    grid.push(row);
  }
  const put = (x: number, y: number, ch: string): void => {
    grid[y]![x] = ch;
  };
  for (const a of level.anchors) put(a.at.x, a.at.y, 'a');
  for (const p of level.plates) put(p.at.x, p.at.y, p.id === 'p2' ? 'q' : 'p');
  for (const g of level.gates) {
    const ch =
      g.id === 'g1' && g.holdTicks === 2 ? 'g'
      : g.id === 'g2' && g.holdTicks === 2 ? 'h'
      : g.id === 'g3' && g.mode === 'all' ? 'H'
      : g.id === 'g1' ? '1'
      : g.id === 'g2' ? '2'
      : g.id === 'g3' ? '3'
      : '4';
    put(g.at.x, g.at.y, ch);
  }
  put(level.start.x, level.start.y, 'S');
  put(level.goal.x, level.goal.y, 'G');
  return grid.map((row) => row.join('')).join('\n');
}