/**
 * Accessibility checker (step 16).
 *
 * Static + runtime audit of the web package's accessibility surface. It
 * verifies, with zero violations required to exit 0:
 *
 *  1. Colorblind-safe palette: every shipped palette variant exists, has all
 *     required keys, uses valid hex colors, and its echo-trail set is
 *     distinguishable (no duplicate colors within a palette).
 *  2. Keyboard-only play: every documented key binding is handled by the
 *     UIAdapter (movement, rewind, restart, level select, speed, reduced
 *     motion, palette) and unknown keys are ignored.
 *  3. Reduced motion: toggling the setting flips the renderer's trail output
 *     (rendered with a recording context: trails on -> off).
 *  4. Playback speed: the speed ladder cycles, clamps, and converts to tick
 *     intervals monotonically.
 *  5. localStorage progress: completions persist across adapter instances
 *     through a StorageTarget, and corrupt stored data is ignored.
 *
 * Run with: npm run check:a11y
 */

import {
  ACTION_RIGHT,
  compileLevel,
  createGame,
  tick,
  type Level,
  type SimState,
} from '@chronomaze/core';
import {
  clampSpeed,
  DEFAULT_MOTION,
  DEFAULT_PREFERENCES,
  DEFAULT_SPEED,
  MAX_SPEED,
  MIN_SPEED,
  nextSpeed,
  PALETTES,
  PALETTE_IDS,
  prevSpeed,
  speedToIntervalMs,
  SPEEDS,
  UIAdapter,
  MemoryStorage,
  PROGRESS_KEY,
  PREFS_KEY,
  renderFrame,
  type DrawContext,
  type Palette,
} from '../dist/src/index.js';

let violations = 0;
let checks = 0;

function check(name: string, fn: () => string | null): void {
  checks++;
  let problem: string | null;
  try {
    problem = fn();
  } catch (e) {
    problem = `threw: ${e instanceof Error ? e.message : String(e)}`;
  }
  if (problem !== null) {
    violations++;
    console.error(`VIOLATION: ${name}\n  ${problem}`);
  } else {
    console.log(`ok: ${name}`);
  }
}

// ---------------------------------------------------------------------------
// 1. Colorblind-safe palettes.
// ---------------------------------------------------------------------------

const PALETTE_KEYS: readonly (keyof Palette)[] = [
  'background',
  'floor',
  'wall',
  'goal',
  'plateIdle',
  'plateHeld',
  'gateOpen',
  'gateClosed',
  'anchor',
  'player',
  'hudText',
  'proofPath',
];

const HEX_RE = /^#[0-9a-f]{6}$/i;

for (const id of PALETTE_IDS) {
  check(`palette "${id}" exists`, () => (PALETTES[id] === undefined ? 'missing from PALETTES' : null));
  check(`palette "${id}" has all required keys`, () => {
    const palette = PALETTES[id];
    if (palette === undefined) {
      return 'palette missing';
    }
    const missing = PALETTE_KEYS.filter((k) => typeof palette[k] !== 'string');
    return missing.length > 0 ? `missing keys: ${missing.join(', ')}` : null;
  });
  check(`palette "${id}" uses valid hex colors`, () => {
    const palette = PALETTES[id];
    if (palette === undefined) {
      return 'palette missing';
    }
    const bad: string[] = [];
    for (const key of PALETTE_KEYS) {
      const value = palette[key];
      if (typeof value === 'string' && !HEX_RE.test(value)) {
        bad.push(`${key}=${value}`);
      }
    }
    for (const color of palette.echoTrails) {
      if (!HEX_RE.test(color)) {
        bad.push(`echoTrail=${color}`);
      }
    }
    return bad.length > 0 ? `invalid colors: ${bad.join(', ')}` : null;
  });
  check(`palette "${id}" echo trails are distinguishable`, () => {
    const palette = PALETTES[id];
    if (palette === undefined) {
      return 'palette missing';
    }
    const unique = new Set(palette.echoTrails.map((c) => c.toLowerCase()));
    return unique.size === palette.echoTrails.length
      ? null
      : `duplicate trail colors (${unique.size}/${palette.echoTrails.length})`;
  });
}

// ---------------------------------------------------------------------------
// 2. Keyboard-only play: every documented binding is handled.
// ---------------------------------------------------------------------------

const adapter = new UIAdapter();

const BINDINGS: readonly { readonly key: string; readonly label: string }[] = [
  { key: 'ArrowUp', label: 'move up' },
  { key: 'ArrowDown', label: 'move down' },
  { key: 'ArrowLeft', label: 'move left' },
  { key: 'ArrowRight', label: 'move right' },
  { key: 'w', label: 'move up (vim/wasd)' },
  { key: 'a', label: 'move left (vim/wasd)' },
  { key: 's', label: 'move down (vim/wasd)' },
  { key: 'd', label: 'move right (vim/wasd)' },
  { key: 'z', label: 'rewind one loop' },
  { key: 'r', label: 'restart' },
  { key: '[', label: 'previous level' },
  { key: ']', label: 'next level' },
  { key: '-', label: 'slower speed' },
  { key: '=', label: 'faster speed' },
  { key: 'm', label: 'toggle reduced motion' },
  { key: 'p', label: 'cycle palette' },
];

for (const binding of BINDINGS) {
  check(`key binding "${binding.key}" (${binding.label}) is handled`, () =>
    adapter.handleKey(binding.key) ? null : 'key was not consumed by the adapter',
  );
}

check('unknown keys are ignored', () =>
  adapter.handleKey('q') ? 'unknown key "q" was consumed' : null,
);

check('movement keys actually move the player', () => {
  const mover = new UIAdapter();
  const before = mover.getState();
  // Walk right until the state changes or we hit a wall (bounded).
  let moved = false;
  for (let i = 0; i < 40 && !moved; i++) {
    mover.handleKey('ArrowRight');
    const after = mover.getState();
    if (after.x !== before.x || after.y !== before.y) {
      moved = true;
    }
  }
  return moved ? null : 'no movement key produced a state change';
});

// ---------------------------------------------------------------------------
// 3. Reduced motion: the renderer skips trails when enabled.
// ---------------------------------------------------------------------------

/** Minimal recording context: counts fillRect calls (trail pixels). */
function makeRecorder(): { ctx: DrawContext; fillRects: () => number } {
  let count = 0;
  const ctx: DrawContext = {
    fillRect: () => {
      count++;
    },
    strokeRect: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {},
    arc: () => {},
    fill: () => {},
    fillText: () => {},
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    font: '10px monospace',
    textAlign: 'left',
    textBaseline: 'top',
    globalAlpha: 1,
  };
  return { ctx, fillRects: () => count };
}

check('reduced motion removes echo trails from the frame', () => {
  const level: Level = compileLevel(['SG ', ' pg', ' a '], {
    id: 'a11y-probe',
    name: 'a11y probe',
    loopBudget: 3,
    par: 1,
  });
  // Build a state with a completed echo trail: walk right to the goal.
  let state: SimState = createGame(level, 0);
  for (let i = 0; i < 10 && state.status !== 'solved'; i++) {
    state = tick(state, ACTION_RIGHT);
  }
  if (state.echoes.length === 0) {
    return 'probe level produced no echo trail';
  }
  const full = makeRecorder();
  renderFrame(full.ctx, state, { reducedMotion: false });
  const reduced = makeRecorder();
  renderFrame(reduced.ctx, state, { reducedMotion: true });
  return full.fillRects() > reduced.fillRects()
    ? null
    : `expected fewer fillRects with reduced motion (${full.fillRects()} vs ${reduced.fillRects()})`;
});

check('reduced motion defaults to off', () =>
  DEFAULT_MOTION.enabled === false ? null : 'DEFAULT_MOTION.enabled is true',
);

// ---------------------------------------------------------------------------
// 4. Playback speed.
// ---------------------------------------------------------------------------

check('speed ladder covers the full range', () => {
  if (SPEEDS[0] !== MIN_SPEED || SPEEDS[SPEEDS.length - 1] !== MAX_SPEED) {
    return `ladder ${SPEEDS.join(',')} does not span [${MIN_SPEED}, ${MAX_SPEED}]`;
  }
  return null;
});

check('speed cycling wraps in both directions', () => {
  if (nextSpeed(MAX_SPEED) !== MIN_SPEED) {
    return `nextSpeed(${MAX_SPEED}) !== ${MIN_SPEED}`;
  }
  if (prevSpeed(MIN_SPEED) !== MAX_SPEED) {
    return `prevSpeed(${MIN_SPEED}) !== ${MAX_SPEED}`;
  }
  return null;
});

check('clampSpeed keeps values in range', () => {
  if (clampSpeed(100) !== MAX_SPEED || clampSpeed(-5) !== MIN_SPEED || clampSpeed(NaN) !== DEFAULT_SPEED) {
    return 'clampSpeed misbehaves';
  }
  return null;
});

check('tick intervals decrease monotonically with speed', () => {
  let prev = Infinity;
  for (const speed of SPEEDS) {
    const interval = speedToIntervalMs(speed);
    if (interval >= prev) {
      return `interval at ${speed}x (${interval}) not below ${prev}`;
    }
    prev = interval;
  }
  return null;
});

check('adapter speed keys move along the ladder', () => {
  const a = new UIAdapter();
  a.setSpeed(1);
  a.handleKey('=');
  if (a.getSpeed() !== nextSpeed(1)) {
    return '"=" did not advance the speed ladder';
  }
  a.handleKey('-');
  a.handleKey('-');
  if (a.getSpeed() !== prevSpeed(prevSpeed(nextSpeed(1)))) {
    return '"-" did not walk the speed ladder back';
  }
  return null;
});

// ---------------------------------------------------------------------------
// 5. localStorage progress.
// ---------------------------------------------------------------------------

check('solved runs persist progress across adapter instances', () => {
  const storage = new MemoryStorage();
  const first = new UIAdapter({ storage });
  const levelId = first.getLevelId();
  // Drive the first level to completion: hand-01 is a direct-path level.
  // Walk right along the top corridor until solved (bounded).
  let solved = false;
  for (let i = 0; i < 60 && !solved; i++) {
    first.handleKey('ArrowRight');
    if (first.getState().status === 'solved') {
      solved = true;
    }
  }
  if (!solved) {
    return 'could not solve the first level with ArrowRight';
  }
  if (!storage.getItem(PROGRESS_KEY)) {
    return 'no progress written to storage after solving';
  }
  const second = new UIAdapter({ storage });
  const record = second.getProgress()[levelId];
  if (record === undefined || !record.completed || record.bestLoops === null) {
    return 'progress did not survive a new adapter instance';
  }
  return null;
});

check('preferences persist across adapter instances', () => {
  const storage = new MemoryStorage();
  const first = new UIAdapter({ storage });
  first.setSpeed(2);
  first.toggleReducedMotion();
  first.setPalette('high-contrast');
  if (!storage.getItem(PREFS_KEY)) {
    return 'no preferences written to storage';
  }
  const second = new UIAdapter({ storage });
  const prefs = second.getPreferences();
  if (prefs.speed !== 2 || !prefs.reducedMotion || prefs.palette !== 'high-contrast') {
    return `preferences did not round-trip: ${JSON.stringify(prefs)}`;
  }
  return null;
});

check('corrupt stored data is ignored, not thrown', () => {
  const storage = new MemoryStorage();
  storage.setItem(PROGRESS_KEY, '{not json');
  storage.setItem(PREFS_KEY, '{"palette":"neon","speed":"fast"}');
  const a = new UIAdapter({ storage });
  if (Object.keys(a.getProgress()).length !== 0) {
    return 'corrupt progress was not ignored';
  }
  const prefs = a.getPreferences();
  if (prefs.palette !== DEFAULT_PREFERENCES.palette || prefs.speed !== DEFAULT_PREFERENCES.speed) {
    return 'corrupt preferences were not reset to defaults';
  }
  return null;
});

// ---------------------------------------------------------------------------

console.log(`\n${checks - violations}/${checks} checks passed, ${violations} violation(s).`);
if (violations > 0) {
  process.exitCode = 1;
}