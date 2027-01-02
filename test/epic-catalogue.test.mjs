import test from 'node:test';
import assert from 'node:assert/strict';
import {createEpicCatalogue} from '../epic-catalogue.mjs';

const currency=country=>({IN:'INR',US:'USD'})[country];
function fixture(prices){
  let clock=Date.now(),pause=0,lookups=0;
  const records=Array.from({length:181},(_,i)=>[String(i),{steamId:i+1,slug:'game-'+i}]);
  const cache=createEpicCatalogue({currency,prices,now:()=>clock,pausedUntil:()=>pause,
    lookup:async()=>{lookups++;return {records,incomplete:false};},
    page:slug=>'https://store.epicgames.com/en-US/p/'+slug});
  return {cache,advance:ms=>clock+=ms,pause:ms=>pause=clock+ms,lookups:()=>lookups};
}
const deal=(id,country='IN',expiry)=>({id,deals:[{shop:{id:16},price:{currency:currency(country),amount:42},expiry}]});

test('Concurrent refreshes share identifiers and isolate regional offers',async()=>{
  let requests=0;
  const {cache,lookups}=fixture(async(country,ids)=>{
    requests++;
    return [deal(ids[0],country),deal(ids[1]),deal('unknown',country)];
  });
  const first=cache.refresh('IN');
  assert.equal(first,cache.refresh('IN'));
  await Promise.all([first,cache.refresh('US')]);
  assert.equal(lookups(),1);
  assert.equal(requests,4);
  assert.deepEqual(cache.offers('US').map(o=>o.price.currency),['USD','USD']);
  assert.deepEqual(cache.offers('IN').map(o=>o.price.currency),['INR','INR','INR']);
  assert.equal(cache.offers('GB').length,0);
});

test('Partial and failed refreshes keep original timestamps and respect expiry during outages',async()=>{
  let round=0;
  const expiry=new Date(Date.now()+30*60000).toISOString();
  const {cache,advance}=fixture(async(_,ids)=>{
    if(round===2||round===1&&ids[0]==='0')throw Error('offline');
    return ids.map(id=>deal(id,'IN',id==='1'?expiry:undefined));
  });
  await cache.refresh('IN');
  const initial=cache.offers('IN')[0].verifiedAt;
  advance(16*60000);
  round++;
  await cache.refresh('IN');
  assert.equal(cache.status('IN').failed,1);
  assert.equal(cache.status('IN').updated,1);
  assert.equal(cache.offers('IN')[0].verifiedAt,initial);
  advance(15*60000);
  round++;
  await cache.refresh('IN');
  assert.equal(cache.status('IN').regionalPrices,180);
  assert.equal(cache.status('IN').error,'batch_failed');
  advance(329*60000);
  assert.deepEqual(cache.offers('IN').map(o=>o.gid),['180']);
  advance(16*60000);
  assert.equal(cache.status('IN').regionalPrices,0);
});

test('Rate limit stops later batches and suppresses repeat attempts across markets',async()=>{
  let calls=0;
  const {cache,pause,advance}=fixture(async()=>{
    calls++;
    pause(300000);
    throw Error('private upstream response');
  });
  await cache.refresh('IN');
  await cache.refresh('US');
  assert.equal(cache.status('IN').error,'rate_limited');
  assert.ok(cache.status('IN').retryAt);
  assert.equal(calls,1);
  advance(300001);
  await cache.refresh('US');
  assert.equal(calls,2);
});

test('Empty or invalid batches do not mark older prices as freshly verified',async()=>{
  let offline=false;
  const {cache,advance}=fixture(async(_,ids)=>offline?[deal(ids[0],'US')]:[deal(ids[0])]);
  await cache.refresh('IN');
  const initial=cache.offers('IN');
  offline=true;
  advance(900000);
  await cache.refresh('IN');
  assert.equal(cache.status('IN').error,'no_valid_offers');
  assert.deepEqual(cache.offers('IN'),initial);
});
