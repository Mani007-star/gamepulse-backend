import {homeData} from './home-data.mjs';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../worker/worker.mjs';
import { collection } from '../worker/collection.mjs';
import { recordedLow, priceInsight, alertState, searchKey } from '../worker/insights.mjs';

const game=collection.find(g=>g.slug==='hollow-knight');
const id='aaa-'+game.steamAppId;
const quote=(g,extra={})=>({
  verified:true,verifiedAt:new Date().toISOString(),currency:'INR',productId:g.steamAppId,
  price:2,regular:4,url:'https://store.steampowered.com/app/'+g.steamAppId+'/',...extra
});

function setup(t,offers={},history={}){
  const saved={'gp9:catalog:IN':{offers,history}};
  const env={GAMEPULSE_PRICES:{
    get:async key=>structuredClone(saved[key]),
    put:async(key,value)=>{saved[key]=JSON.parse(value)}
  }};
  const ctx={waitUntil:p=>p.catch(()=>{})};
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  globalThis.caches={default:{match:async()=>undefined,put:async()=>{}}};
  const get=path=>worker.fetch(new Request('https://example.org'+path),env,ctx);
  return {get,env,saved,sync:()=>worker.scheduled({},env,ctx)};
}

test('the 400 additions have unique Steam IDs and stable game routes, without prices',async t=>{
  const {get}=setup(t);
  const html=await (await get('/')).text();
  const boot=await homeData(html,worker);
  assert.equal(boot.catalog.length,1500);
  assert.equal(collection.length,400);
  assert.equal(new Set(collection.map(g=>g.steamAppId)).size,400);
  const slugs=new Map(boot.catalog.map(g=>[g.slug,g]));
  for(const entry of collection){
    assert.match(entry.steamAppId,/^\d+$/);
    assert.ok(entry.slug&&entry.tags.length>1);
    assert.equal(entry.price,undefined);
    const row=slugs.get(entry.slug);
    assert.equal(row.id,'aaa-'+entry.steamAppId);
    assert.equal(row.title,entry.title);
    assert.deepEqual(row.stores,entry.slug==='just-cause-4-reloaded'?['steam','epic']:['steam']);
  }
  const slides=JSON.parse(html.match(/id="gpSlides">(.*?)<\/script>/s)[1]);
  assert.equal(slides.length,6);
  for(const slide of slides){
    assert.ok(slugs.has(slide.slug));
    assert.equal(slide.backdrop,'/r24/art/'+slide.slug+'.webp');
  }
  assert.equal((html.match(/data-game-card="1"/g)||[]).length,24);
  assert.ok(html.includes('href="/r24/gamepulse.css"'));
  assert.match(readFileSync(new URL('../public/r24/gamepulse.css',import.meta.url),'utf8'),/prefers-reduced-motion:reduce/);
  assert.equal((await get('/games/'+game.slug)).status,200);
});

test('history requires two different paid prices and separates a return to a low from an ordinary sale',()=>{
  assert.equal(recordedLow([[1,0],[2,2],[3,2]]),null);
  assert.equal(recordedLow([[1,4],[2,0],[3,2]]),2);
  assert.equal(priceInsight(quote(game)).low,undefined);
  assert.equal(priceInsight(quote(game,{trackedLow:2})).low,true);
  assert.equal(priceInsight(quote(game,{trackedLow:1})).gap,1);
  assert.equal(priceInsight(quote(game,{trackedLow:1,verified:false})),null);
  assert.equal(priceInsight(quote(game,{alternative:true})),null);
});

test('saved alerts respect country, currency, exact target, free games and edition',()=>{
  const region={currency:'INR',code:'IN'};
  const alert={country:'IN',currency:'INR',target:2};
  assert.equal(alertState(alert,region,quote(game)),'reached');
  assert.equal(alertState(alert,region,quote(game,{price:2.01})),'tracking');
  assert.equal(alertState(alert,region,quote(game,{price:0})),'reached');
  assert.equal(alertState(alert,region,quote(game,{alternative:true})),'waiting');
  assert.equal(alertState(alert,region,quote(game,{currency:'USD'})),'waiting');
  assert.equal(alertState(alert,region,quote(game,{verified:false})),'waiting');
  assert.equal(alertState({...alert,country:'US'},region,quote(game)),'other');
});

test('refresh passes the regional low from history through to the detail page',async t=>{
  const {get,sync,saved}=setup(t,{[id]:{steam:quote(game)}},{[id+':steam']:[[Date.now()-1800000,4]]});
  await sync();
  assert.equal(saved['gp9:catalog:IN'].offers[id].steam.trackedLow,2);
  const html=await (await get('/games/'+game.slug)).text();
  assert.match(html,/Tracked low · Steam/);
});

test('wrong product IDs and foreign currency are rejected for additions',async t=>{
  const {get,saved}=setup(t);
  for(const fields of [{productId:'0'},{currency:'USD'},{verified:false}]){
    saved['gp9:catalog:IN'].offers={[id]:{steam:quote(game,fields)}};
    const {offers}=await (await get('/edge-api/catalog')).json();
    assert.equal(offers[id]?.steam,undefined);
  }
});

// Run the actual rendered search and price code against lightweight form controls.
test('homepage search supports abbreviations, filters, saved games, regional prices and sorting',async t=>{
  const other=collection[0];
  const {get,env}=setup(t,{
    [id]:{steam:quote(game,{trackedLow:2})},
    ['aaa-'+other.steamAppId]:{steam:quote(other,{price:3})}
  });
  const html=await (await get('/')).text();
  const app=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes('var CATALOG_LIST'));
  new Function(app);
  const fields={};
  const document={
    getElementById(key){
      if(key==='moreGames')return null;
      return fields[key]??={value:'',getAttribute(){return this.pressed},
        classList:{toggle(){},add(){}}};
    }
  };
  document.getElementById('gp-ssr-data').textContent=JSON.stringify(await homeData(html,worker,env));
  const script=app.slice(0,app.indexOf('function redraw(reset)'))+
    'buildIndex();return function(query,mode,region,saved){gridQuery=query;gridMode=mode;state.regionCode=region;state.showingLibrary=!!saved;state.library=saved||[];return gameList().map(g=>g.slug)};})()';
  const list=new Function('window','document','URLSearchParams','return '+script.trim())({location:{search:''}},document,URLSearchParams);
  const search=(q='',sort='featured',reg='IN',saved)=>list(q,sort,reg,saved);
  assert.equal(searchKey('Élan™'),'elan');
  assert.equal(search('rdr2')[0],'red-dead-redemption-2');
  assert.equal(search('hollow knight')[0],game.slug);
  assert.deepEqual(search('','featured','IN',[id]),[game.slug]);
  fields.gpCollection.value='added';
  assert.equal(search().length,500);
  fields.gpCollection.value='picks';
  assert.deepEqual(search(),[game.slug]);
  fields.gpCollection.value='';
  fields.gpStore.value='steam';
  assert.deepEqual(search('','price_desc'),[other.slug,game.slug]);
  fields.gpCut.value='50';
  assert.deepEqual(search(),[game.slug]);
  fields.gpCut.value='';
  fields.gpGenre.value='action';
  assert.deepEqual(search(),[game.slug]);
  fields.gpGenre.value='';
  fields.gpMax.value='1';
  assert.deepEqual(search(),[]);
  fields.gpMax.value='';
  fields.gpLow.pressed='true';
  assert.deepEqual(search(),[game.slug]);
  assert.deepEqual(search('','featured','US'),[]);
  fields.gpStore.value='epic';
  assert.deepEqual(search(),[]);
});
