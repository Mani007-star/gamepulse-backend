import test from 'node:test';
import assert from 'node:assert/strict';
import {recordChanges,describeChanges} from '../worker/coverage-changes.mjs';
import worker from '../worker/worker.mjs';

const games=[{id:'1',slug:'one',title:'One'},{id:'2',slug:'two',title:'Two'}];
const bySlug=new Map(games.map(g=>[g.slug,g]));
const stores=['steam','epic','ps','xbox'];
const record=(prev,next,time)=>recordChanges(prev,next,games,stores,{build:'test',time});

test('compare saved offers before expiry filtering, even when totals stay the same',()=>{
  const previous={status:{time:'earlier'},offers:{
    1:{epic:{price:0,expiresAt:'2000-01-01'},steam:{price:12}},
    2:{ps:{price:0}}
  }};
  const [event]=record(previous,{
    1:{steam:{price:11},epicAlternative:{price:12}},
    2:{epic:{price:0},ps:{price:1},steamRestriction:{}}
  },'later');
  const result=describeChanges(event,bySlug);
  assert.equal(result.previousTime,'earlier');
  assert.equal(result.baseline,false);
  assert.deepEqual(result.gained,[{store:'epic',slug:'two',title:'Two'}]);
  assert.deepEqual(result.lost,[{store:'epic',slug:'one',title:'One'}]);
});

test('first save establishes a baseline and unchanged runs roll off after 96 saves',()=>{
  const offers={1:{steam:{price:0}}};
  let changes=record({},offers,0);
  assert.equal(changes[0].baseline,true);
  assert.deepEqual(changes[0].events,[]);
  for(let n=1;n<=100;n++)changes=record({offers,changes},offers,n);
  assert.equal(changes.length,96);
  assert.equal(changes[0].time,5);
  assert.deepEqual(changes.at(-1).events,[]);
});

test('status and log show the same latest regional changes in newest-first order',async()=>{
  const changes=[{time:'first',events:[]},{time:'second',events:[['titanfall-2','epic',false]]}];
  const env={GAMEPULSE_PRICES:{get:async key=>key==='gp9:catalog:IN'?{offers:{},changes}:null}};
  const read=async path=>(await worker.fetch(new Request('https://local.test/edge-api/'+path),env,{})).json();
  const latest=(await read('status?country=IN')).changes;
  assert.equal(latest.lost[0].title,'Titanfall 2');
  const log=await read('changes?country=IN');
  assert.deepEqual(log.refreshes[0],latest);
  assert.equal(log.refreshes[1].time,'first');
  assert.deepEqual((await read('changes?country=US')).refreshes,[]);
});
