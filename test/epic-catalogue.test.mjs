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
    if(round===2||round===1&&ids.includes('0'))throw Error('offline');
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

test('A seven-batch discovery pass can leave 1,095 current prices untouched without a renewal failure',async()=>{
  const records=Array.from({length:2301},(_,i)=>[String(i),{name:'Game '+i}]);
  let time=Date.now(),first;
  const cache=createEpicCatalogue({currency,now:()=>time,pausedUntil:()=>0,page:()=> 'https://epicgames.com/test',
    lookup:async()=>({records,incomplete:false}),prices:async(_,ids)=>{
      first??=ids[0];
      return ids.map(id=>Number(id)>=1206?deal(id):{id,deals:[]});
    }});
  await cache.refresh('IN');
  const success=cache.status('IN').lastSuccess;
  time+=180000;
  await cache.refresh('IN');
  const pass=cache.status('IN');
  assert.equal(pass.regionalPrices,1095);
  assert.equal(pass.batches,7);
  assert.equal(pass.discoveryDue,1206);
  assert.equal(pass.renewalDue,0);
  assert.equal(pass.outcome,'no_new_listings');
  assert.equal(pass.error,undefined);
  assert.equal(pass.lastSuccess,success);
  first=undefined;
  time+=11*60000;
  await cache.refresh('IN');
  assert.equal(first,'1206');
  assert.equal(cache.status('IN').renewed,1095);
  assert.notEqual(cache.status('IN').lastSuccess,success);
});

test('Reasons distinguish missing, conflicting, wrong-market and ambiguous offers without exposing raw responses',async()=>{
  const {cache}=fixture(async(_,ids)=>ids.includes('0')?[deal('0'),deal('0'),deal('1','US'),
    {id:'2',deals:[]},{id:'3',deals:[...deal('3').deals,...deal('3').deals]},
    {id:'4',deals:[{shop:{id:16},voucher:'private'}]},deal('5'),deal('outside')]:[]);
  await cache.refresh('IN');
  const report=cache.status('IN');
  assert.deepEqual(report.reasons,{duplicate_id:1,currency:1,no_deals:1,ambiguous:1,voucher:1,missing_id:175});
  assert.equal(report.unexpected,1);
  assert.equal(report.added,1);
  assert.equal(report.examples.length,5);
  assert.ok(!JSON.stringify(report).includes('private'));
});

test('Soonest promotion renews first and failed renewals cannot be masked by new listings',async()=>{
  const expiry=new Date(Date.now()+45*60000).toISOString();
  let first,second=false;
  const {cache,advance}=fixture(async(_,ids)=>{
    if(!second)return ids.filter(id=>id==='180'||id==='0').map(id=>deal(id,'IN',id==='180'?expiry:undefined));
    first??=ids[0];
    return ids.includes('2')?[deal('2')]:[];
  });
  await cache.refresh('IN');
  assert.equal(cache.status('IN').expiringWithinHour,1);
  second=true;
  advance(900000);
  await cache.refresh('IN');
  assert.equal(first,'180');
  const status=cache.status('IN');
  assert.equal(status.added,1);
  assert.equal(status.renewed,0);
  assert.equal(status.error,'no_valid_offers');
  advance(286*60000);
  assert.equal(cache.status('IN').expiringWithinHour,1);
});
