import {homeData} from './home-data.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/worker.mjs';
import { additions } from '../worker/catalogue.mjs';
import { readFile } from 'node:fs/promises';

const game=additions.find(g=>g.title==='Factorio');
const id='aaa-'+game.steamAppId;
const time=(hours=0)=>new Date(Date.now()+hours*3600000).toISOString();
const quote=(extra={})=>({
  productId:game.steamAppId, price:1, currency:'INR', verified:true,
  verifiedAt:time(), url:'https://store.steampowered.com/app/'+game.steamAppId+'/', ...extra
});

function setup(t, offers={}, fetcher=async()=>new Response(null,{status:503})){
  const saved={'gp9:catalog:IN':{offers}};
  const env={GAMEPULSE_PRICES:{
    get:async key=>structuredClone(saved[key]),
    put:async (key,data)=>{saved[key]=JSON.parse(data);}
  }};
  const ctx={waitUntil:p=>p.catch(()=>{})};
  t.mock.method(globalThis,'fetch',fetcher);
  globalThis.caches={default:{match:async()=>undefined,put:async()=>{}}};
  const get=path=>worker.fetch(new Request('https://example.org'+path),env,ctx);
  return {get,saved,sync:()=>worker.scheduled({},env,ctx)};
}

test('1,500 unique pages include the new Steam listings from discovery',async t=>{
  const {get}=setup(t);
  const html=await (await get('/')).text();
  const boot=await homeData(html,worker);
  assert.equal(boot.gridIds.length,1500);
  assert.equal(new Set(boot.gridIds).size,1500);
  assert.equal(new Set(boot.catalog.map(g=>g.slug)).size,1500);
  const source=await readFile(new URL('../server.js',import.meta.url),'utf8');
  const seeds=JSON.parse(source.split('const STEAM_START = ')[1].split(';')[0]);
  assert.equal(additions.length,59);
  for(const g of additions){
    const row=boot.catalog.find(r=>r.slug===g.slug);
    assert.equal(row.steamAppId,g.steamAppId);
    assert.deepEqual(row.stores,['steam']);
    const [,name]=seeds.find(([sid])=>sid===g.steamAppId);
    assert.equal(name.replace(/[™®]/g,''),g.title);
  }
});

test('invalid, expired and wrong-market prices stay out of the catalogue',async t=>{
  const {get,saved}=setup(t);
  for(const extra of [{currency:'USD'},{country:'US'},{verifiedAt:time(-7)},
    {verifiedAt:time(1)},{verified:false},{productId:'other'},{productId:null},{url:'https://store.steampowered.com/app/440/'},{priceType:'subscription'},
    {expiresAt:time(2),saleEndsAt:time(-1)},{endDate:'bad'}]){
    saved['gp9:catalog:IN'].offers={[id]:{steam:quote(extra)}};
    assert.equal((await (await get('/edge-api/status')).json()).covered,0,JSON.stringify(extra));
  }
});

test('scheduled refresh keeps valid history during outages and advances only four slots',async t=>{
  const steam=quote({verifiedAt:time(-2),cut:50,regular:2});
  const {saved,sync}=setup(t,{[id]:{steam}});
  await sync();
  const first=saved['gp9:catalog:IN'];
  assert.equal(first.cursor,4);
  assert.equal(first.status.checked.at(-1),game.slug);
  assert.equal(first.offers[id].steam.verifiedAt,steam.verifiedAt);
  await sync();
  const second=saved['gp9:catalog:IN'];
  assert.equal(second.cursor,8);
  assert.ok(!second.status.checked.includes(game.slug));
  assert.equal(second.history[id+':steam'].length,1);
});

test('cached detail renders while unrelated catalogue refresh is pending',async t=>{
  let finish;
  const pending=new Promise(resolve=>{finish=resolve;});
  const {get}=setup(t,{[id]:{steam:quote()}},async url=>
    String(url).includes('/catalog/live-prices')?pending:new Response(null,{status:503}));
  try{
    const response=await get('/games/'+game.slug);
    assert.equal(response.status,200);
    const html=await response.text();
    assert.match(html,/Factorio/);
    assert.match(html,/Verified .*UTC/);
  }finally{finish(new Response(null,{status:503}));}
});

test('physical copies retain their condition and reject future or stale checks',async t=>{
  const disc=quote({price:2000,productId:null,url:'https://example.org/disc',format:'Physical Disc',condition:'Pre-Owned',retailer:'GameLoot'});
  const {get}=setup(t,{'aaa-1245620':{physical:[
    disc,{...disc,verifiedAt:time(1)},{...disc,verifiedAt:time(-25)},{...disc,verified:false}
  ]}});
  const {offers}=await (await get('/edge-api/catalog')).json();
  assert.deepEqual(offers['aaa-1245620'].physical,[disc]);
});
