import test from 'node:test';
import assert from 'node:assert/strict';
import {epicListings} from '../epic-listings.mjs';
import {addEpicMatches, exactGame, lookupTitles, regionalMatches} from '../epic-backup.mjs';
import {createStoreCache} from '../epic-pricing.mjs';
import {recoverMarket} from '../worker/store-recovery.mjs';

const witcher = {title:'The Witcher 3: Wild Hunt',slug:'the-witcher-3-wild-hunt',steamAppId:'292030'};
const dawn = {title:'Horizon Zero Dawn Complete Edition',slug:'horizon-zero-dawn-complete-edition',steamAppId:'1151640'};
const current = 'The Witcher 3: Wild Hunt — Remastered';
const id = '11111111-2222-3333-4444-555555555555';
const game = {id, title:current, type:'game'};

test('Epic listing identities are unique and contain no prices',()=>{
  for(const field of ['offerId','page']){
    assert.equal(new Set([...epicListings.values()].map(row=>row[field])).size,epicListings.size);
  }
  for(const entry of epicListings.values()){
    assert.match(entry.offerId,/^[a-f0-9]{32}$/);
    assert.match(entry.url,/^https:\/\/store\.epicgames\.com\/en-US\/p\/[a-zA-Z0-9_-]+$/);
    assert.deepEqual(Object.keys(entry).sort(),['offerId','page','title','url']);
  }
  assert.deepEqual(lookupTitles(witcher),[witcher.title,current]);
  assert.deepEqual(lookupTitles(dawn),[dawn.title]);
});

test('a renamed Epic game can have its own price record separate from the Steam lookup',async()=>{
  const otherId='99999999-2222-3333-4444-555555555555';
  const matches=new Map([[otherId,{steamId:witcher.steamAppId}]]);
  await addEpicMatches(matches,[witcher],async()=>{throw Error('Unavailable')},async title=>{
    assert.equal(title,current);
    return game;
  });
  assert.equal(matches.get(id).matchedBy,'epicTitle');
  assert.equal(matches.get(id).steamId,witcher.steamAppId);
  assert.equal(matches.get(id).slug,'the-witcher-3-wild-hunt');
  assert.equal(matches.get(otherId).steamId,witcher.steamAppId);
});

test('an exact Epic ID can supply a missing match without overwriting a different game',async()=>{
  const fromShop=async ids=>({[ids[0]]:id});
  const matches=new Map();
  await addEpicMatches(matches,[dawn],fromShop,async()=>null);
  assert.equal(matches.get(id).matchedBy,'epicId');
  assert.equal(matches.get(id).steamId,dawn.steamAppId);
  await addEpicMatches(matches,[witcher],fromShop,async()=>game);
  assert.equal(matches.get(id).steamId,dawn.steamAppId);
  const conflicts=new Map();
  await addEpicMatches(conflicts,[dawn,witcher],fromShop,async()=>game);
  assert.equal(conflicts.size,0);
});

test('title searches must match the reviewed edition and product type',()=>{
  for(const candidate of [
    {...game,type:'dlc'}, {...game,title:current+' Complete Edition'},
    {...game,title:witcher.title+' - Songs of the Past'}, {...game,title:'The Witcher 2'},
    {...game,id:'unknown'}
  ]) assert.equal(exactGame(candidate,current),false);
  assert.ok(exactGame(game,current));
});

test('expired, stale and wrong-currency quotes cannot replace a verified regional price',()=>{
  const now=Date.now();
  const row={steamId:witcher.steamAppId,price:{currency:'INR',amount:1},verifiedAt:new Date(now).toISOString()};
  const direct={...row,matchedBy:'epicId'};
  const choose=(...rows)=>regionalMatches(rows,'INR',now).get(witcher.steamAppId);
  assert.equal(choose(direct,row),direct);
  assert.equal(choose(row,direct),direct);
  for(const extra of [{end:now},{verifiedAt:new Date(now-21600000).toISOString()},
    {verifiedAt:new Date(now+600000).toISOString()},{price:{currency:'USD',amount:1}}]){
    assert.equal(choose({...direct,...extra}),undefined);
    assert.equal(choose(row,{...direct,...extra}),row);
  }
  assert.equal(choose({...direct,verifiedAt:new Date(now-901000).toISOString()},row),row);
});

test('a 403 stops both scheduled and backend direct batches and a later retry is possible',async t=>{
  let now=Date.now(),calls=0;
  t.mock.method(Date,'now',()=>now);
  const blocked=async()=>{calls++;return new Response(null,{status:403})};
  const entries=Array.from({length:20},(_,index)=>({slug:String(index),title:'Game '+index,stores:['epic']}));
  const cache=createStoreCache(()=>'INR',blocked);
  await cache.refresh('IN',entries);
  await cache.detail('IN',entries[0]);
  assert.equal(calls,1);
  assert.equal(cache.diagnostics('IN').error,'HTTP_403');
  now+=301000;
  await cache.refresh('IN',entries);
  assert.equal(calls,2);
  const stats=await recoverMarket(entries,{}, {code:'IN',currency:'INR'},null,null,blocked);
  assert.equal(calls,3);
  assert.equal(stats.epic.error,'HTTP_403');
  assert.equal(stats.epic.requested,6);
});

test('when the price cannot be verified, the game page links to the exact Epic listing',async t=>{
  const {default:worker}=await import('../worker/worker.mjs');
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:403}));
  const response=await worker.fetch(new Request('https://example.org/games/'+witcher.slug+'?country=IN'),{},{waitUntil:p=>p.catch(()=>{})});
  const html=await response.text();
  assert.ok(html.includes('href="https://store.epicgames.com/en-US/p/the-witcher-3-wild-hunt"'));
  assert.ok(html.includes('Check price on Epic'));
  const boot=JSON.parse(html.match(/id="gp-ssr-data"[^>]*>(.*?)<\/script>/s)[1]);
  assert.equal(boot.catalog.find(g=>g.slug===witcher.slug).epicPage,'the-witcher-3-wild-hunt');
  assert.equal(boot.ssrLiveMap['aaa-292030'].epic,undefined);
});
