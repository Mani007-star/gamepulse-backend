import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/worker.mjs';
import {collection} from '../worker/collection.mjs';
import {steamRestriction,steamPrice} from '../steam-pricing.mjs';
import {publicEpicDeal,regionalMatches} from '../epic-backup.mjs';
import {steamRecovery,recoverMarket} from '../worker/store-recovery.mjs';
import {alertControls,digitalPanel} from '../worker/detail.mjs';
import {historyMarkup} from '../worker/history.mjs';

const region={code:'IN',currency:'INR'};
const iso=(offset=0)=>new Date(Date.now()+offset).toISOString();
const money=n=>'₹'+n;
const slug=key=>collection.find(g=>g.slug===key);
const game=slug('hollow-knight');
const app=game.steamAppId,id='aaa-'+app;
const item={success:1,visible:true,item_type:0,type:0,id:Number(app),appid:Number(app),name:game.title};
const quote=(g,fields={})=>({
  productId:g.steamAppId,country:'IN',currency:'INR',verified:true,verifiedAt:iso(),price:2.55,regular:6,
  url:'https://store.steampowered.com/app/'+g.steamAppId+'/',...fields
});
function setup(t,offers={},history={}){
  const reads=[];
  const env={GAMEPULSE_PRICES:{
    get:async key=>{reads.push(key);return key==='gp9:catalog:IN'?structuredClone({offers,history}):null},
    put:async()=>{}
  }};
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  globalThis.caches={default:{match:async()=>undefined,put:async()=>{}}};
  const ctx={waitUntil:p=>p.catch(()=>{})};
  const get=path=>worker.fetch(new Request('https://example.org'+path),env,ctx);
  return {get,reads};
}

test('Steam only marks the exact unlisted game with no public purchase option',async()=>{
  const unlisted={...item,unlisted:true};
  const stamp=iso();
  assert.deepEqual(steamRestriction(unlisted,app,'IN',stamp),{productId:app,country:'IN',verifiedAt:stamp,reason:'unlisted'});
  for(const fields of [{unlisted:false},{is_free:true},{id:1},{type:11},{best_purchase_option:{}},{purchase_options:[{packageid:3}]}])
    assert.equal(steamRestriction({...unlisted,...fields},app,'IN',stamp),undefined);
  const response=async()=>Response.json({response:{store_items:[unlisted]}});
  const found=await steamRecovery([game],region,response);
  assert.equal(found[app].steamRestriction.reason,'unlisted');
  let attempts=0;
  const result=await recoverMarket([{...game,id,stores:['steam']}],{[id]:found[app]},region,null,()=>{},async()=>{attempts++});
  assert.equal(result.steam.requested,0);
  assert.equal(attempts,0);
});

test('Steam rejects temporary trials, expired discount fallbacks and mismatched games',()=>{
  const overview={currency:'INR',initial:600,final:255,discount_percent:58};
  const option={packageid:3,included_game_count:1,purchase_option_name:game.title,
    original_price_in_cents:'600',final_price_in_cents:'255',formatted_final_price:'₹ 2.55'};
  assert.equal(steamPrice(app,{...item,unlisted:true,purchase_options:[option]},overview,'INR').packageId,3);
  const expired={...option,active_discounts:[{discount_end_date:Math.floor(Date.now()/1000)-5}]};
  assert.equal(steamPrice(app,{...item,purchase_options:[expired]},overview,'INR'),undefined);
  assert.equal(steamPrice(app,{...item,is_free_temporarily:true},{...overview,final:0},'INR'),undefined);
  assert.equal(steamPrice(app,{...item,appid:1},overview,'INR'),undefined);
  assert.equal(steamPrice(app,null,overview,'INR'),overview);
});

test('Epic fallback selects only a single public shop-16 deal in the chosen currency',()=>{
  const deal={shop:{id:16},price:{amount:2.55,currency:'INR'},regular:{amount:6,currency:'INR'}};
  const pick=(...deals)=>publicEpicDeal({deals},'INR');
  const bad=[null,{shop:{id:61}},{voucher:'CODE'},{expiry:'unknown'},{expiry:iso(-5000)},
    {price:{amount:null,currency:'INR'}},{price:{amount:-1,currency:'INR'}},{price:{amount:1,currency:'USD'}},
    {regular:{currency:'USD',amount:6}},{regular:{currency:'INR',amount:1}}].map(o=>o?{...deal,...o}:o);
  assert.equal(pick(...bad),undefined);
  assert.equal(pick(...bad,deal),deal);
  assert.equal(pick(deal,{...deal,price:{amount:3,currency:'INR'}}),undefined);
  const free={...deal,cut:100,price:{amount:0,currency:'INR'}};
  assert.equal(pick(free),undefined);
  assert.equal(pick({...free,expiry:iso(60000)}).price.amount,0);
  assert.equal(pick({...free,cut:0,regular:free.price}).price.amount,0);
});

test('corrupt or expired Epic cache rows cannot outrank a current offer',()=>{
  const row={price:{currency:'INR',amount:3},steamId:app,verifiedAt:iso(),regular:4,matchedBy:'steamId'};
  const bad=[{price:{currency:'INR',amount:NaN}},{regular:'4'},{regular:2},{end:'unknown'},{end:Date.now()-1}]
    .map(o=>({...row,matchedBy:'epicId',...o}));
  assert.equal(regionalMatches([null,...bad,row],'INR').get(app),row);
});

test('history renders chronological data newest first and retains zero without accepting malformed or future records',()=>{
  const series=[['Steam',[[3,-1],[1,3],[4,0],['1',2],[9,9],null,[2,NaN],[3,2]]],['Epic Games',[]]];
  const html=historyMarkup(series,region,money,5);
  assert.deepEqual(Array.from(html.matchAll(/data-amount="([^"]+)"/g),m=>Number(m[1])),[0,2,3]);
  assert.match(html,/Lowest recorded ₹0/);
  assert.doesNotMatch(html,/Epic Games|NaN/);
  assert.equal(historyMarkup([['Steam',null]],region,money,5),'');
});

test('price targets support native keyboard submission, including a zero target, without submitting bookmarks',()=>{
  const html=alertControls(true,true,0,{...region,symbol:'₹'},String,()=>'');
  const form=html.match(/<form class="lab-target">(.*?)<\/form>/s)[1];
  assert.match(form,/required aria-label="Alert target in INR"/);
  assert.match(form,/enterkeyhint="done" value="0"/);
  assert.match(form,/type="submit"[^>]*>Update alert/);
  assert.doesNotMatch(form,/modalSaveLibBtn/);
});

test('rank verified offers, keep ties and isolate other editions and unsafe links',()=>{
  const store={verified:true,price:3,regular:4,cut:25,platform:'PC',store:'Steam',id:'steam',url:'https://store.steampowered.com/app/1/'};
  const rows=[
    {...store,store:'Epic Games Store',id:'epic',verified:false,alternative:{price:1,title:'Remastered',url:'https://store.epicgames.com.evil.test/'}},
    {...store,store:'Xbox Store',id:'xbox',price:4,url:'https://www.xbox.com/'},
    store,{...store,id:'ps',store:'PlayStation Store',url:'https://store.playstation.com/'}
  ];
  const html=digitalPanel(rows,region,money,x=>x,iso,()=>'');
  assert.equal((html.match(/Best price/g)||[]).length,2);
  assert.ok(html.indexOf('Steam')<html.indexOf('Xbox'));
  assert.ok(html.indexOf('Xbox')<html.indexOf('Epic Games'));
  assert.match(html,/Remastered ₹1/);
  assert.doesNotMatch(html,/evil\.test/);
});

test('detail page and quick view each share one regional KV snapshot for history and exact prices',async t=>{
  const {get,reads}=setup(t,{[id]:{steam:quote(game)}},{[id+':steam']:[[Date.now()-80000,6],[Date.now()-20000,2.55]]});
  const html=await (await get('/games/'+game.slug+'?country=IN')).text();
  assert.deepEqual(reads,['gp9:catalog:IN']);
  const schema=JSON.parse(html.match(/id="dynamicJsonLd"[^>]*>(.*?)<\/script>/s)[1]);
  const prices=schema['@graph'].find(g=>g.offers).offers;
  assert.equal(prices.lowPrice,2.55);
  assert.equal(prices.offers[0].price,2.55);
  const main=html.match(/<article id="ssr-game-article"[^>]*>(.*?)<\/article>/s)[1];
  assert.match(main,/data-page-alert/);
  assert.match(main,/data-page-save/);
  assert.match(main,/₹2\.55/);
  assert.doesNotMatch(html,/id="sortSelect"/);
  const data=await (await get('/edge-api/detail?country=IN&slug='+game.slug)).json();
  assert.deepEqual(reads,['gp9:catalog:IN','gp9:catalog:IN']);
  assert.equal(data.offers.steam.price,2.55);
  assert.ok(data.chart.startsWith('<gp-history')&&main.includes(data.chart));
});

test('an unlisted app is explained in status and on its game page, with no manufactured price',async t=>{
  const fm=collection.find(g=>g.title==='Football Manager 26');
  const row={steamRestriction:{productId:fm.steamAppId,country:'IN',verifiedAt:iso(),reason:'unlisted'}};
  const {get}=setup(t,{['aaa-'+fm.steamAppId]:row});
  const status=await (await get('/edge-api/status?country=IN')).json();
  assert.equal(status.uncovered.find(s=>s.title===fm.title).steam,'unlisted');
  assert.equal(status.stores.steam,0);
  assert.equal(status.covered,0);
  const html=await (await get('/games/'+fm.slug+'?country=IN')).text();
  const main=html.match(/<article id="ssr-game-article"[^>]*>(.*?)<\/article>/s)[1];
  assert.match(main,/Unlisted on Steam/);
  assert.doesNotMatch(main,/Best price|Region restricted/);
});

test('deals paginate actual discounts with a single set of filters, keeping library data local',async t=>{
  const examples=collection.slice(0,31);
  const data=Object.fromEntries(examples.map((g,i)=>['aaa-'+g.steamAppId,{steam:quote(g,i?{}:{regular:2.55})}]));
  const {get}=setup(t,data);
  const html=await (await get('/deals?country=IN')).text();
  const boot=JSON.parse(html.match(/id="gp-ssr-data"[^>]*>(.*?)<\/script>/s)[1]);
  assert.equal(boot.buildVersion,'r26.1');
  assert.equal(boot.gridIds.length,30);
  assert.ok(!boot.gridIds.includes('aaa-'+examples[0].steamAppId));
  assert.equal((html.match(/data-game-card="1"/g)||[]).length,24);
  for(const key of ['sortSelect','gpFilterButton','gpStore','gpCut','moreGames'])assert.equal(html.split('id="'+key+'"').length,2,key);
  const home=await (await get('/?library=1&country=IN')).text();
  for(const key of ['saved','sale','alerts'])assert.equal(home.split('data-vault="'+key+'"').length,2);
  assert.match(home,/<div id="vaultAlerts" hidden><\/div>/);
});
