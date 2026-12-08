import { it } from 'vitest';
import { createGame, tick } from '../src/sim.js';
import { loadLevel } from '../src/level.js';
it('probe', () => {
  const level = loadLevel({id:'p',name:'p',width:3,height:2,walls:[0,0,0,0,0,0],start:{x:0,y:0},goal:{x:2,y:1},plates:[],gates:[],anchors:[],loopBudget:5,par:1});
  let s = createGame(level,1);
  s = tick(s,2); s = tick(s,3); s = tick(s,2);
  console.log('after solve:', s.status, s.loopActive, s.loopStartTick, s.tick);
  const s2 = tick(s,2);
  console.log('after paradox:', s2.status, s2.paradoxCount, s2.loopsRemaining, s2.x, s2.y, s2.tick, s2.loopStartTick);
  console.log('same ref?', s2 === s);
});
