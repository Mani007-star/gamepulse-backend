import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/worker.mjs';
import {steamRecovery} from '../worker/store-recovery.mjs';
import {epicReviewReason,epicListings} from '../epic-listings.mjs';
import {addEpicMatches} from '../epic-backup.mjs';

const region={code:'IN',currency:'INR'};
const id='1599340';
const item={item_type:0,id:+id,appid:+id,success:15,visible:false,unvailable_for_country_restriction:true};
const recover=row=>steamRecovery([{steamAppId:id}],region,async()=>Response.json({response:{store_items:[row]}}));

test('only a confirmed Steam country restriction is reported as regional',async()=>{
  assert.equal((await recover(item))[id].steamRestriction.country,'IN');
  assert.deepEqual(await recover({...item,unvailable_for_country_restriction:false}),{});
  assert.deepEqual(await recover({...item,appid:2}),{});
});

function setup(t,offers){
  const env={GAMEPULSE_PRICES:{get:async()=>({offers})}};
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  const get=path=>worker.fetch(new Request('https://example.org'+path+'?country=IN'),env,{waitUntil:p=>p.catch(()=>{})});
  return {
    status:async()=>(await get('/edge-api/status')).json(),
    article:async slug=>(await (await get('/games/'+slug)).text()).match(/<article[^>]*id="ssr-game-article"[^>]*>(.*?)<\/article>/s)[1]
  };
}

test('regional restrictions expire, stay in their own country and never count as prices',async t=>{
  const row=(await recover(item))[id];
  const {status,article}=setup(t,{['aaa-'+id]:row});
  const check=async()=> (await status()).uncovered.find(g=>g.title==='Lost Ark').steam;
  assert.equal((await status()).covered,0);
  assert.equal(await check(),'region_restricted');
  assert.match(await article('lost-ark'),/Unavailable in this region/);
  row.steamRestriction.country='US';
  assert.equal(await check(),'unverified');
  row.steamRestriction.country='IN';
  row.steamRestriction.verifiedAt=new Date(Date.now()-3600001).toISOString();
  assert.equal(await check(),'unverified');
  assert.match(await article('lost-ark'),/Check price on Steam/);
});

test('India edition and future listing checks do not change other regions',async t=>{
  assert.equal(epicReviewReason('palworld','IN'),'purchase_unconfirmed');
  assert.equal(epicReviewReason('titanfall-2','IN'),'other_edition');
  assert.equal(epicReviewReason('titanfall-2','US'),undefined);
  const {article}=setup(t,{});
  const html=await article('titanfall-2');
  assert.match(html,/Check Ultimate Edition on Epic/);
  assert.match(html,/store.epicgames.com\/en-US\/p\/titanfall-2-6231e2/);
});

test('new Epic backup IDs remain available after a different batch fails',async()=>{
  const entries=[...epicListings.keys()].map((slug,i)=>({slug,steamAppId:String(i+1),title:epicListings.get(slug).title}));
  const matches=new Map();
  const gid='aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb';
  let count=0;
  const entry=entries.at(-1);
  await addEpicMatches(matches,entries,async ids=>{
    if(++count===1)throw Error('temporary');
    return {[ids.at(-1)]:gid};
  },async()=>null);
  assert.equal(matches.get(gid).steamId,entry.steamAppId);
  assert.equal(matches.get(gid).matchedBy,'epicId');
});
