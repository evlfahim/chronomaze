/**
 * ChronoMaze level schema + loader.
 *
 * Pure module: no DOM imports. Defines the zod schema for a level document
 * (grid, walls, plates, gates, anchors, loop budget, par) and a loader that
 * rejects malformed input with a descriptive error.
 */

import { z } from 'zod';

/** A grid coordinate: { x, y } with x in [0, width), y in [0, height). */
const coordSchema = z.object({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
});

/** A plate: the tile an echo must stand on to hold a gate open. */
const plateSchema = z.object({
  id: z.string().min(1),
  at: coordSchema,
});

/** A gate: passable only while its linked plate(s) are held. */
const gateSchema = z.object({
  id: z.string().min(1),
  at: coordSchema,
  /** Ids of plates that hold this gate open. */
  plates: z.array(z.string().min(1)).min(1),
  /** Consecutive ticks a plate must be held before the gate opens. */
  holdTicks: z.number().int().min(1),
  /**
   * 'any' (default): one plate held for K ticks opens the gate.
   * 'all': every linked plate must be held simultaneously, each by a
   * different echo/anchor — one echo can never satisfy an 'all' gate.
   */
  mode: z.enum(['any', 'all']).default('any'),
});

/** An anchor: an echo that freezes permanently as a wall. */
const anchorSchema = z.object({
  at: coordSchema,
});

/** The full level document schema. */
export const levelSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    width: z.number().int().min(1).max(64),
    height: z.number().int().min(1).max(64),
    /** Row-major wall bitmask per cell (WALL_N=1, WALL_E=2, WALL_S=4, WALL_W=8). */
    walls: z.array(z.number().int().min(0).max(15)),
    start: coordSchema,
    goal: coordSchema,
    plates: z.array(plateSchema),
    gates: z.array(gateSchema),
    anchors: z.array(anchorSchema),
    /** How many loops the player gets before failing. */
    loopBudget: z.number().int().min(1),
    /** Target loop count for a 3-star rating. */
    par: z.number().int().min(1),
  })
  .superRefine((level, ctx) => {
    // walls array must be exactly width*height entries
    if (level.walls.length !== level.width * level.height) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['walls'],
        message: `walls must have exactly width*height (${level.width * level.height}) entries, got ${level.walls.length}`,
      });
    }

    const inBounds = (c: { x: number; y: number }): boolean =>
      c.x >= 0 && c.x < level.width && c.y >= 0 && c.y < level.height;

    for (const [label, c] of [
      ['start', level.start],
      ['goal', level.goal],
    ] as const) {
      if (!inBounds(c)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [label],
          message: `${label} (${c.x},${c.y}) is out of bounds for ${level.width}x${level.height} grid`,
        });
      }
    }

    const seenPlateIds = new Set<string>();
    for (const [i, p] of level.plates.entries()) {
      if (!inBounds(p.at)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['plates', i, 'at'],
          message: `plate ${p.id} at (${p.at.x},${p.at.y}) is out of bounds`,
        });
      }
      if (seenPlateIds.has(p.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['plates', i, 'id'],
          message: `duplicate plate id "${p.id}"`,
        });
      }
      seenPlateIds.add(p.id);
    }

    const seenGateIds = new Set<string>();
    for (const [i, g] of level.gates.entries()) {
      if (!inBounds(g.at)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['gates', i, 'at'],
          message: `gate ${g.id} at (${g.at.x},${g.at.y}) is out of bounds`,
        });
      }
      if (seenGateIds.has(g.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['gates', i, 'id'],
          message: `duplicate gate id "${g.id}"`,
        });
      }
      seenGateIds.add(g.id);
      for (const pid of g.plates) {
        if (!seenPlateIds.has(pid)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['gates', i, 'plates'],
            message: `gate ${g.id} references unknown plate "${pid}"`,
          });
        }
      }
    }

    for (const [i, a] of level.anchors.entries()) {
      if (!inBounds(a.at)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['anchors', i, 'at'],
          message: `anchor at (${a.at.x},${a.at.y}) is out of bounds`,
        });
      }
    }

    // Anchors must not sit on the start or goal cell: an anchor is a permanent
    // wall, so it would make the level unsolvable (or trivially paradox-prone).
    for (const [i, a] of level.anchors.entries()) {
      if (a.at.x === level.start.x && a.at.y === level.start.y) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['anchors', i, 'at'],
          message: `anchor at (${a.at.x},${a.at.y}) overlaps the start cell`,
        });
      }
      if (a.at.x === level.goal.x && a.at.y === level.goal.y) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['anchors', i, 'at'],
          message: `anchor at (${a.at.x},${a.at.y}) overlaps the goal cell`,
        });
      }
    }

    // start and goal must not overlap
    if (level.start.x === level.goal.x && level.start.y === level.goal.y) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['goal'],
        message: 'goal must differ from start',
      });
    }

    if (level.par > level.loopBudget) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['par'],
        message: `par (${level.par}) cannot exceed loopBudget (${level.loopBudget})`,
      });
    }
  });

/** A parsed, validated level. */
export type Level = z.infer<typeof levelSchema>;

/** Error thrown by the loader when input is malformed. */
export class LevelParseError extends Error {
  readonly issues: readonly string[];

  constructor(message: string, issues: readonly string[]) {
    super(message);
    this.name = 'LevelParseError';
    this.issues = issues;
  }
}

/**
 * Parse and validate a level from an unknown value (e.g. JSON.parse output).
 * Throws LevelParseError with a list of human-readable issues on failure.
 */
export function loadLevel(input: unknown): Level {
  const result = levelSchema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const path = issue.path.join('.');
      return path.length > 0 ? `${path}: ${issue.message}` : issue.message;
    });
    throw new LevelParseError(`invalid level: ${issues.length} issue(s)`, issues);
  }
  return result.data;
}

/**
 * Parse a level from a JSON string. Throws LevelParseError on bad JSON or
 * schema violations.
 */
export function loadLevelFromJSON(text: string): Level {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new LevelParseError(`invalid JSON: ${(e as Error).message}`, []);
  }
  return loadLevel(parsed);
}