import { describe, expect, it } from 'vitest';
import {
  ACTION_DOWN,
  ACTION_IDLE,
  ACTION_RIGHT,
  ACTION_UP,
  type EchoTimeline,
} from '../src/echo.js';
import { loadLevel } from '../src/level.js';
import type { Level } from '../src/level.js';
import { createGame, gateIsOpen, isGateOpen, stateHash, tick } from '../src/sim.js';
import type { SimState } from '../src/sim.js';

/**
 * Step 7 tests: plate-and-gate coupling.
 *
 * Rule under test: a gate is OPEN on a tick only while at least one COMPLETED
 * echo has occupied one of its linked plates for `holdTicks` consecutive
 * loop-ticks ending at that tick. The live player's presence never opens a
 * gate, so a single-tick brush of a plate never solves anything.
 *
 * Geometry (5x2, no walls): start (0,0), goal (4,0). The gate g1 sits at
 * (3,0) on the direct corridor; plate p1 is at (1,1) on a side branch. The
 * direct corridor is blocked in loop 1 (no echo exists yet), so loop 1 must
 * take the row-1 detour — which is exactly the ChronoMaze puzzle shape: walk
 * a path that makes your own history open the gate next loop.
 */
function gateLevel(holdTicks: number, overrides: Partial<Level> = {}): Level {
  return loadLevel({
    id: 'gate-test',
    name: 'Gate Test',
    width: 5,
    height: 2,
    walls: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    start: { x: 0, y: 0 },
    goal: { x: 4, y: 0 },
    plates: [{ id: 'p1', at: { x: 1, y: 1 } }],
    gates: [{ id: 'g1', at: { x: 3, y: 0 }, plates: ['p1'], holdTicks }],
    anchors: [],
    loopBudget: 5,
    par: 2,
    ...overrides,
  });
}

/** Build an echo timeline from a list of [x, y] cells (one per loop tick). */
function echoFromCells(cells: ReadonlyArray<[number, number]>): EchoTimeline {
  return {
    width: 5,
    height: 2,
    ticks: cells.map(([x, y], i) => ({ tick: i, x, y, action: ACTION_IDLE })),
  };
}

describe('plate-and-gate: single-tick brush never opens the gate', () => {
  it('the gate stays closed after an echo brushes its plate for one tick', () => {
    // Loop 1 (detour): DOWN (0,1), RIGHT (1,1) onto the plate for exactly one
    // tick, UP (1,0), then the row-1 detour to the goal, avoiding the gate.
    // The echo's plate streak is 1 tick, far below holdTicks = 3, so the gate
    // must stay closed forever.
    const level = gateLevel(3);
    let state = createGame(level, 1);
    state = tick(state, ACTION_DOWN); // t0: (0,1)
    state = tick(state, ACTION_RIGHT); // t1: (1,1) plate (1 tick only)
    state = tick(state, ACTION_UP); // t2: (1,0)
    state = tick(state, ACTION_RIGHT); // t3: (2,0)
    state = tick(state, ACTION_DOWN); // t4: (2,1)
    state = tick(state, ACTION_RIGHT); // t5: (3,1)
    state = tick(state, ACTION_RIGHT); // t6: (4,1)
    state = tick(state, ACTION_UP); // t7: (4,0) solve
    expect(state.status).toBe('solved');
    expect(state.echoes).toHaveLength(1);

    // The echo held the plate for exactly 1 tick: gate must be closed.
    expect(isGateOpen(state, 'g1')).toBe(false);

    // Loop 2: walk the direct corridor. The player is blocked at the gate.
    state = tick(state, ACTION_RIGHT); // t0 -> (1,0); echo at (0,1): free
    expect(state.x).toBe(1);
    state = tick(state, ACTION_RIGHT); // t1 -> (2,0); echo at (1,1): free
    expect(state.x).toBe(2);
    state = tick(state, ACTION_RIGHT); // t2 -> target (3,0): gate closed
    expect(state.x).toBe(2); // blocked, did not enter the gate cell
    expect(isGateOpen(state, 'g1')).toBe(false);

    // Keep trying: the gate never opens (the hold streak is only 1 tick).
    for (let i = 0; i < 10; i++) {
      state = tick(state, ACTION_RIGHT);
      expect(state.x).toBe(2);
      expect(isGateOpen(state, 'g1')).toBe(false);
    }
  });

  it('the live player standing on the plate never opens the gate', () => {
    // During loop 1 the player stands on the plate for several ticks; the
    // gate must remain closed because only echo history counts.
    const level = gateLevel(2);
    let state = createGame(level, 1);
    state = tick(state, ACTION_RIGHT); // (1,0)
    state = tick(state, ACTION_DOWN); // (1,1): onto the plate
    expect(state.currentLoop[1]!.x).toBe(1);
    expect(state.currentLoop[1]!.y).toBe(1);
    state = tick(state, ACTION_IDLE);
    state = tick(state, ACTION_IDLE);
    state = tick(state, ACTION_IDLE);
    // Player has been on the plate for 4 ticks, holdTicks is 2, but no echo
    // exists yet: the gate must be closed.
    expect(isGateOpen(state, 'g1')).toBe(false);
  });
});

describe('plate-and-gate: the gate opens past the K-tick threshold', () => {
  it('an echo holding the plate for K consecutive ticks opens the gate', () => {
    // Loop 1 (detour): DOWN (0,1), RIGHT (1,1) onto the plate, hold 3 extra
    // ticks (streak of 4 >= holdTicks 3), then back up and the row-1 detour
    // to the goal, avoiding the gate.
    const level = gateLevel(3);
    let state = createGame(level, 1);
    state = tick(state, ACTION_DOWN); // t0: (0,1)
    state = tick(state, ACTION_RIGHT); // t1: (1,1) plate
    state = tick(state, ACTION_IDLE); // t2: plate
    state = tick(state, ACTION_IDLE); // t3: plate
    state = tick(state, ACTION_IDLE); // t4: plate (streak t1..t4 = 4 >= 3)
    state = tick(state, ACTION_UP); // t5: (1,0)
    state = tick(state, ACTION_RIGHT); // t6: (2,0)
    state = tick(state, ACTION_DOWN); // t7: (2,1)
    state = tick(state, ACTION_RIGHT); // t8: (3,1)
    state = tick(state, ACTION_RIGHT); // t9: (4,1)
    state = tick(state, ACTION_UP); // t10: (4,0) solve
    expect(state.status).toBe('solved');

    // The echo held the plate for 4 consecutive ticks >= holdTicks: open.
    // (The gate state is evaluated against the CURRENT tick, which is now
    // loop 2 tick 0 — the echo's tick-0 cell (0,1) is not a plate, so the
    // trailing streak is 0 and the gate is closed at this exact tick. The
    // streak reaches K at loop 2 tick 2, asserted below.)
    expect(isGateOpen(state, 'g1')).toBe(false);

    // Loop 2: wait two ticks so the echo's trailing plate streak reaches 3,
    // then walk the direct corridor through the open gate to the goal.
    // Echo cells per loop tick: t0 (0,1), t1-t4 (1,1), t5 (1,0), t6 (2,0),
    // t7 (2,1), t8 (3,1), t9 (4,1), t10 (4,0). The player's path stays in
    // row 0 from (1,0) onward and never meets an echo cell.
    state = tick(state, ACTION_IDLE); // t0: echo at (0,1), streak 1: closed
    expect(isGateOpen(state, 'g1')).toBe(false);
    state = tick(state, ACTION_IDLE); // t1: echo at (1,1), streak 2: closed
    expect(isGateOpen(state, 'g1')).toBe(false);
    state = tick(state, ACTION_RIGHT); // t2: (1,0); streak t0..t2 -> 2 plate ticks? no:
    // echo t0 (0,1) not plate, t1 (1,1) plate, t2 (1,1) plate -> streak 2 < 3.
    // Wait: the streak ending at t2 is ticks 0,1,2 = (0,1),(1,1),(1,1) -> 2.
    // The gate opens at t3 (streak t1,t2,t3 = 3 plate ticks).
    expect(state.x).toBe(1);
    state = tick(state, ACTION_RIGHT); // t3: (2,0); streak t1..t3 = 3: OPEN
    expect(state.x).toBe(2);
    expect(isGateOpen(state, 'g1')).toBe(true);
    state = tick(state, ACTION_RIGHT); // t4: (3,0) through the open gate
    expect(state.x).toBe(3);
    state = tick(state, ACTION_RIGHT); // t5: (4,0) goal
    expect(state.status).toBe('solved');
    expect(state.loopsUsed).toBe(2);
  });

  it('the gate is closed at K-1 consecutive ticks and open at exactly K', () => {
    // Direct check of the threshold boundary with hand-built echoes.
    const level = gateLevel(3);
    const gate = level.gates[0]!;

    // 2 consecutive plate ticks (< 3): closed.
    const short = echoFromCells([
      [1, 1],
      [1, 1],
      [2, 1],
    ]);
    expect(gateIsOpen(level, [short], 0, 1, gate)).toBe(false);

    // 3 consecutive plate ticks ending at the current tick: open.
    const exact = echoFromCells([
      [1, 1],
      [1, 1],
      [1, 1],
      [2, 1],
    ]);
    expect(gateIsOpen(level, [exact], 0, 2, gate)).toBe(true);
  });

  it('the hold streak must be consecutive: a break resets the count', () => {
    // Echo occupies the plate at ticks 0,1,2, leaves at 3, returns at 4,5.
    // At loop tick 5 the trailing streak is only ticks 4,5 (2 < 3): closed.
    const level = gateLevel(3);
    const gate = level.gates[0]!;
    const echo = echoFromCells([
      [1, 1],
      [1, 1],
      [1, 1],
      [2, 1],
      [1, 1],
      [1, 1],
    ]);
    expect(gateIsOpen(level, [echo], 0, 5, gate)).toBe(false);
    // One more plate tick (streak 4,5,6 = 3): open.
    const echo2 = echoFromCells([
      [1, 1],
      [1, 1],
      [1, 1],
      [2, 1],
      [1, 1],
      [1, 1],
      [1, 1],
    ]);
    expect(gateIsOpen(level, [echo2], 0, 6, gate)).toBe(true);
  });

  it('the gate closes again once the echo leaves the plate', () => {
    // Echo holds the plate at ticks 0..3, then leaves. Once the trailing
    // window no longer contains K plate ticks, the gate must close.
    const level = gateLevel(3);
    const gate = level.gates[0]!;
    const echo = echoFromCells([
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [2, 1],
      [2, 1],
    ]);
    expect(gateIsOpen(level, [echo], 0, 3, gate)).toBe(true); // streak 1,2,3
    expect(gateIsOpen(level, [echo], 0, 4, gate)).toBe(false); // streak 2,3,4 -> only 2 plate ticks
    expect(gateIsOpen(level, [echo], 0, 5, gate)).toBe(false);
  });

  it('any one of several linked plates can hold the gate open', () => {
    // Gate linked to two plates; an echo holding either one opens it.
    const level = loadLevel({
      id: 'gate-two-plates',
      name: 'Gate Two Plates',
      width: 5,
      height: 2,
      walls: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      start: { x: 0, y: 0 },
      goal: { x: 4, y: 0 },
      plates: [
        { id: 'p1', at: { x: 1, y: 1 } },
        { id: 'p2', at: { x: 3, y: 1 } },
      ],
      gates: [{ id: 'g1', at: { x: 3, y: 0 }, plates: ['p1', 'p2'], holdTicks: 2 }],
      anchors: [],
      loopBudget: 5,
      par: 2,
    });
    const gate = level.gates[0]!;
    const onP1 = echoFromCells([
      [1, 1],
      [1, 1],
    ]);
    const onP2 = echoFromCells([
      [3, 1],
      [3, 1],
    ]);
    expect(gateIsOpen(level, [onP1], 0, 1, gate)).toBe(true);
    expect(gateIsOpen(level, [onP2], 0, 1, gate)).toBe(true);
    const elsewhere = echoFromCells([
      [2, 0],
      [2, 0],
    ]);
    expect(gateIsOpen(level, [elsewhere], 0, 1, gate)).toBe(false);
  });
});

describe('plate-and-gate: determinism and purity', () => {
  it('gate state is deterministic across seeds for the same script', () => {
    const level = gateLevel(3);
    // Loop 1 detour with a 4-tick plate hold, then loop 2 through the gate.
    const script = [
      ACTION_DOWN,
      ACTION_RIGHT,
      ACTION_IDLE,
      ACTION_IDLE,
      ACTION_IDLE,
      ACTION_UP,
      ACTION_RIGHT,
      ACTION_DOWN,
      ACTION_RIGHT,
      ACTION_RIGHT,
      ACTION_UP, // solve loop 1
      ACTION_IDLE,
      ACTION_IDLE,
      ACTION_RIGHT,
      ACTION_RIGHT,
      ACTION_RIGHT,
      ACTION_RIGHT, // loop 2 through the open gate
    ];
    const run = (seed: number): SimState => {
      let state = createGame(level, seed);
      for (const input of script) {
        state = tick(state, input);
      }
      return state;
    };
    const a = run(1);
    const b = run(999);
    expect(a.status).toBe('solved');
    expect(a.loopsUsed).toBe(2);
    // The gate was open while loop 2 walked through it (asserted by the
    // successful solve); at the final tick the trailing streak is 0 again.
    expect(isGateOpen(a, 'g1')).toBe(false);
    expect(stateHash(a)).toBe(stateHash(b));
    expect(a.x).toBe(b.x);
    expect(a.y).toBe(b.y);
    expect(a.tick).toBe(b.tick);
  });

  it('computing gate state does not mutate the simulation state', () => {
    const level = gateLevel(3);
    let state = createGame(level, 1);
    state = tick(state, ACTION_DOWN);
    state = tick(state, ACTION_IDLE);
    const snapshot = JSON.parse(JSON.stringify(state));
    isGateOpen(state, 'g1');
    gateIsOpen(state.level, state.echoes, state.loopStartTick, state.tick, state.level.gates[0]!);
    expect(JSON.parse(JSON.stringify(state))).toEqual(snapshot);
  });

  it('an unknown gate id reports closed', () => {
    const level = gateLevel(3);
    const state = createGame(level, 1);
    expect(isGateOpen(state, 'nope')).toBe(false);
  });
});