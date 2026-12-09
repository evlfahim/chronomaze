// Probe 1: README plugin example + API behaviors
import { ChronoMazeAPI } from '../packages/web/dist/src/index.js';
import { ACTION_RIGHT, ACTION_DOWN, ACTION_LEFT, ACTION_UP, ACTION_IDLE } from '../packages/core/dist/src/index.js';
import { solveLevel, HAND_TUNED_LEVELS, compileLevel, generateLevel, GENERATED_LEVEL_COUNT } from '../packages/core/dist/src/index.js';

let fails = 0;
function check(name, cond, extra = '') {
  console.log(cond ? 'PASS' : 'FAIL', name, extra);
  if (!cond) fails++;
}

// 1. README example: ChronoMazeAPI.createGame('hand-01', { seed: 42 })
const game = ChronoMazeAPI.createGame('hand-01', { seed: 42 });
check('createGame hand-01', game.getLevel().id === 'hand-01');
let paradox = 0, loop = 0;
game.on('paradox', () => paradox++);
game.on('loop', () => loop++);
game.setInput(ACTION_RIGHT);
game.tick();
check('tick moves', game.getState().x === 1 || game.getState().x === 0);

// 2. README says onEvent('gate'|'paradox'|'solved') — is there a 'solved' event type?
const events = new Set();
const g2 = ChronoMazeAPI.createGame('hand-01', { seed: 1 });
g2.onEvent((e) => events.add(e.type));
// solve hand-01 by walking to goal
const res = solveLevel(g2.getLevel());
check('hand-01 solvable', res.solvable);
if (res.solvable) {
  for (const l of res.solution) for (const a of l.script) { g2.setInput(a); g2.tick(); }
}
check('solved status', g2.getStatus() === 'solved', g2.getStatus());
check('events include loop', events.has('loop'));
console.log('  event types seen:', [...events].join(','));
check("README's onEvent('solved') exists", events.has('solved') || false, '(plan says onEvent(\'gate\'|\'paradox\'|\'solved\'))');

// 3. Determinism: same seed+script -> same hash
function runScript(levelId, seed, script) {
  const g = ChronoMazeAPI.createGame(levelId, { seed });
  for (const a of script) { g.setInput(a); g.tick(); }
  return g.hash();
}
const script = [ACTION_RIGHT, ACTION_DOWN, ACTION_LEFT, ACTION_UP, ACTION_IDLE];
const h1 = runScript('hand-05', 7, script);
const h2 = runScript('hand-05', 7, script);
const h3 = runScript('hand-05', 8, script);
check('determinism same seed', h1 === h2, `${h1} vs ${h2}`);
check('different seed differs', h1 !== h3);

// 4. serialize/restore round trip
const g3 = ChronoMazeAPI.createGame('hand-04', { seed: 99 });
for (const a of script) { g3.setInput(a); g3.tick(); }
const snap = g3.serialize();
const g4 = ChronoMazeAPI.restore(snap);
check('restore hash matches', g4.hash() === g3.hash(), `${g4.hash()} vs ${g3.hash()}`);

// 5. rewind
const g5 = ChronoMazeAPI.createGame('hand-01', { seed: 3 });
const before = g5.getState().loopsRemaining;
g5.rewind(); // no-op with no echoes
check('rewind no-op with no echoes', g5.getState().loopsRemaining === before);
// complete a loop then rewind
const r5 = solveLevel(g5.getLevel());
for (const l of r5.solution) for (const a of l.script) { g5.setInput(a); g5.tick(); }
check('loop completed', g5.getState().loopsUsed === 1, String(g5.getState().loopsUsed));
g5.rewind();
check('rewind restores budget', g5.getState().loopsUsed === 0 && g5.getState().loopsRemaining === before, `${g5.getState().loopsUsed}/${g5.getState().loopsRemaining}`);

// 6. invalid input rejection
let threw = false;
try { g5.setInput(999); } catch { threw = true; }
check('setInput rejects invalid', threw);

// 7. unknown level id error message
threw = false;
let msg = '';
try { ChronoMazeAPI.createGame('nope-99'); } catch (e) { threw = true; msg = e.message; }
check('unknown level id throws', threw, msg);

// 8. solve() replays and solves
const g6 = ChronoMazeAPI.createGame('hand-12', { seed: 5 });
const r6 = g6.solve();
check('solve() solves hand-12', r6.solvable && g6.getStatus() === 'solved', g6.getStatus());

// 9. Paradox: walk into own echo
const g7 = ChronoMazeAPI.createGame('hand-01', { seed: 11 });
const r7 = solveLevel(g7.getLevel());
for (const l of r7.solution) for (const a of l.script) { g7.setInput(a); g7.tick(); }
// now walk back along the same path -> should collide with echo
let paradoxSeen = 0;
g7.on('paradox', () => paradoxSeen++);
const path = r7.solution[0].script;
for (let i = path.length - 1; i >= 0; i--) { g7.setInput(path[i]); g7.tick(); }
check('paradox fires walking into echo', paradoxSeen > 0, `paradox=${paradoxSeen}`);

// 10. Level pack consistency: hand-tuned specs vs JSON files vs generated
import { readFileSync } from 'node:fs';
let mismatch = 0;
for (let i = 0; i < HAND_TUNED_LEVELS.length; i++) {
  const spec = HAND_TUNED_LEVELS[i];
  const json = JSON.parse(readFileSync(`packages/core/levels/hand-${String(i + 1).padStart(2, '0')}.json`, 'utf8'));
  const compiled = compileLevel(spec.map, { id: spec.id, name: spec.name, loopBudget: spec.loopBudget, par: spec.par });
  const a = JSON.stringify({ w: compiled.width, h: compiled.height, walls: compiled.walls, s: compiled.start, g: compiled.goal, p: compiled.plates, gt: compiled.gates, b: compiled.loopBudget, par: compiled.par });
  const b = JSON.stringify({ w: json.width, h: json.height, walls: json.walls, s: json.start, g: json.goal, p: json.plates, gt: json.gates, b: json.loopBudget, par: json.par });
  if (a !== b) { mismatch++; console.log('  MISMATCH', spec.id); }
}
check('hand-tuned specs match levels/*.json', mismatch === 0, `${mismatch} mismatches`);

// 11. generated determinism
const gen1 = generateLevel(3), gen2 = generateLevel(3);
check('generated deterministic', JSON.stringify(gen1) === JSON.stringify(gen2));

console.log(fails === 0 ? 'ALL PASS' : `${fails} FAILURES`);
process.exit(fails === 0 ? 0 : 1);