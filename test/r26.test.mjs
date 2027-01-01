import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {releases} from '../worker/releases.mjs';
import {epicListings,epicReviewReason} from '../epic-listings.mjs';
import {storeQuote,storeURL,createStoreCache} from '../epic-pricing.mjs';
import {recoverMarket} from '../worker/store-recovery.mjs';
import {watchOffer,watchLabel,paidTarget} from '../worker/watch.mjs';
import {alertState} from '../worker/insights.mjs';
import {historyFacts,dealOffer,dealLabel} from '../worker/deal-views.mjs';

// Set GAMEPULSE_TEST_BUNDLE to the Worker file from wrangler deploy --dry-run
// to exercise the final browser program, including any bundler transformations.
const worker=(await import(process.env.GAMEPULSE_TEST_BUNDLE
  ? pathToFileURL(process.env.GAMEPULSE_TEST_BUNDLE) : '../worker/worker.mjs')).default;

const region={code:'IN',currency:'INR'};
const now=()=>new Date().toISOString();

test('500 new entries have unique routes and price-free metadata, with matching store IDs',async t=>{
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  const html=await (await worker.fetch(new Request('https://example.org/'),{},{waitUntil:p=>p.catch(()=>{})})).text();
  const {catalog,buildVersion}=JSON.parse(html.match(/id="gp-ssr-data"[^>]*>(.*?)<\/script>/s)[1]);
  assert.equal(buildVersion,'r26');
  assert.equal(releases.length,500);
  assert.equal(catalog.filter(g=>g.recent).length,500);
  const bySlug=new Map(catalog.map(g=>[g.slug,g]));
  assert.equal(bySlug.size,1500);
  const ids=catalog.map(g=>g.steamAppId).filter(Boolean);
  assert.equal(new Set(ids).size,ids.length);
  for(const game of releases){
    const g=bySlug.get(game.slug);
    assert.match(game.steamAppId,/^[1-9]\d*$/);
    assert.equal(g.id,'aaa-'+game.steamAppId);
    assert.equal(g.title,game.title);
    assert.ok(game.tags.length>=2&&Number.isInteger(game.year));
    assert.ok(g.artworkUrl.includes('/'+game.steamAppId+'/'));
    assert.deepEqual(Object.keys(game).sort(),['art','slug','steamAppId','stores','tags','title','year']);
  }
  for(const slug of ['slay-the-princess-the-pristine-cut','just-cause-4-reloaded']){
    assert.ok(bySlug.get(slug).stores.includes('epic'));
    assert.equal(bySlug.get(slug).epicPage,epicListings.get(slug).page);
  }
});

test('short Epic searches require the reviewed product, page and edition',async()=>{
  for(const [slug,title,term] of [
    ['slay-the-princess-the-pristine-cut','Slay the Princess — The Pristine Cut','Slay the Princess'],
    ['just-cause-4-reloaded','Just Cause 4 Reloaded','Just Cause 4']
  ]){
    const listing=epicListings.get(slug),entry={slug,title};
    const product={id:listing.offerId,title:listing.title,offerMappings:[{pageSlug:listing.page}],
      status:'ACTIVE',effectiveDate:'2020-01-01',isCodeRedemptionOnly:false,offerType:'BASE_GAME',
      categories:[{path:'games'}],price:{totalPrice:{currencyCode:'INR',discountPrice:123,originalPrice:123,currencyInfo:{decimals:2}}}};
    const quote=x=>storeQuote(entry,[x],'IN','INR');
    assert.ok(storeURL([entry],'IN').searchParams.get('query').includes('keywords:'+JSON.stringify(term)));
    assert.equal(quote(product).price,1.23);
    assert.equal(quote(product).url,listing.url);
    for(const delta of [{id:'other'},{title:'Another edition'},{offerMappings:[]},{isCodeRedemptionOnly:true},{offerType:'DLC'}])
      assert.equal(quote({...product,...delta}),undefined);
    const cache=createStoreCache(()=>'INR',async()=>Response.json({data:{Catalog:{g0:{elements:[{...product,isCodeRedemptionOnly:true}]}}}}));
    await cache.detail('IN',entry);
    assert.ok(cache.rejected('IN',slug));
    assert.equal(cache.rejected('US',slug),false);
  }
  assert.equal(epicReviewReason('conan-exiles-enhanced','IN'),'edition_unconfirmed');
});

test('unconfirmed Steam rows get a turn in one bounded batch without starving older prices',async()=>{
  const games=Array.from({length:90},(_,i)=>({id:String(i+1),steamAppId:String(i+1),stores:['steam']}));
  const db=Object.fromEntries(games.slice(0,85).map(g=>[g.id,{steam:{verifiedAt:'2000-01-01'}}]));
  let calls=0;
  const fetcher=async url=>{
    calls++;
    const {ids}=JSON.parse(new URL(url).searchParams.get('input_json'));
    assert.equal(new Set(ids.map(x=>x.appid)).size,40);
    assert.ok(ids.some(x=>x.appid===90));
    return Response.json({response:{store_items:[{item_type:0,id:90,appid:90,success:15,visible:false,unvailable_for_country_restriction:true}]}});
  };
  const info=await recoverMarket(games,db,region,null,(_game,_region,_old,row)=>row,fetcher);
  assert.equal(calls,1);
  assert.equal(info.steam.next,35);
  assert.equal(db['90'].steamRestriction.country,'IN');
  assert.equal(db['90'].steam,undefined);
});

const makeOffer=(id,price,extra={})=>({id,price,country:'IN',currency:'INR',verified:true,regular:10,cut:50,...extra});
const hour=3600000;
const stamp=t=>new Date(t).toISOString();

test('store-specific alerts exclude other editions, countries, currencies and expired sales',()=>{
  const target={country:'IN',currency:'INR',target:3};
  const steam=makeOffer('steam',5),epic=makeOffer('epic',4),ps=makeOffer('ps',2);
  const all=[steam,epic,ps];
  const pc={...target,stores:['steam','epic']};
  assert.equal(watchOffer(target,all),ps);
  assert.equal(watchOffer({...target,stores:null},all),ps);
  assert.equal(watchOffer(pc,all),epic);
  assert.equal(alertState(pc,region,watchOffer(pc,all)),'tracking');
  assert.equal(watchOffer({...pc,stores:[]},all),null);
  assert.equal(watchOffer({...pc,stores:['steam']},all),steam);
  assert.equal(watchOffer({...pc,stores:['xbox']},all),null);
  assert.equal(watchLabel(null),'All stores');
  assert.equal(watchLabel(['epic','ps']),'Epic Games + PlayStation');
  for(const invalid of [{verified:false},{currency:'USD'},{country:'US'},{price:NaN},{price:-1},
    {alternative:{title:'Bundle'}},{expiresAt:'invalid'},{expiresAt:stamp(Date.now()-hour)}]){
    assert.equal(watchOffer(pc,[makeOffer('steam',1,invalid),ps]),null);
  }
  const zero={...pc,target:0};
  assert.equal(alertState(zero,region,watchOffer(zero,[makeOffer('steam',0)])),'reached');
  assert.equal(alertState(zero,region,watchOffer(zero,[ps])),'waiting');
});

test('rendered watch editor preserves store choices and target across delayed updates',async t=>{
  const {ui:{bindWatch,watchLabel,paidTarget}}=await renderClient(t);
  const events=()=>({dataset:{},classList:{toggle(){}},addEventListener(k,fn){this[k]=fn},
    setAttribute(k,v){this[k]=v},setCustomValidity(v){this.error=v},focus(){this.focused=true}});
  const boxes=[],buttons=['all','pc','console'].map(watchSet=>({...events(),dataset:{watchSet}}));
  const options={...events(),append(tile){boxes.push({...events(),value:tile.innerHTML.match(/value="(\w+)"/)[1]})},
    querySelectorAll(selector){return selector==='input'?boxes:boxes.filter(el=>el.checked)}};
  const target={...events(),value:'12.34'},summary=events(),low=events();
  const fields={'input[type=number]':target,'[data-watch-options]':options,'[data-watch-low]':low,'[data-watch-summary]':summary};
  const form={ownerDocument:{createElement:()=>({})},querySelector:q=>fields[q],querySelectorAll:()=>buttons};
  const offers=[makeOffer('steam',5,{paidLow:3}),makeOffer('epic',4,{trackedLow:2}),makeOffer('ps',3,{paidLow:1})];
  const editor=bindWatch(form,{stores:['steam']},()=>offers,region,String,()=>'',watchLabel,paidTarget);
  assert.deepEqual(editor.selection(),['steam']);
  assert.match(low.textContent,/3 · Steam/);
  buttons[1].click();
  assert.deepEqual(editor.selection(),['steam','epic']);
  assert.equal(buttons[1]['aria-pressed'],'true');
  offers.push(makeOffer('xbox',4,{paidLow:0}));
  editor.refresh();
  assert.equal(target.value,'12.34');
  assert.deepEqual(editor.selection(),['steam','epic']);
  low.click();
  assert.equal(target.value,'2');
  assert.equal(target.focused,true);
  buttons[2].click();
  assert.deepEqual(editor.selection(),['ps','xbox']);
  assert.match(low.textContent,/1 · PlayStation/);
  boxes.forEach(box=>box.checked=false);
  options.change();
  assert.deepEqual(editor.selection(),[]);
  assert.ok(boxes[0].error&&low.hidden);
  boxes[3].checked=true;
  options.change();
  assert.deepEqual(editor.selection(),['xbox']);
  assert.equal(boxes[0].error,'');
  assert.ok(low.hidden);
  buttons[0].click();
  assert.equal(editor.selection(),null);
  assert.ok(boxes.every(box=>box.checked));
  assert.equal(target.value,'2');
});

test('price changes need a real previous observation and returning lows require an earlier match',()=>{
  const t=Date.now(),series=[[t-5*hour,0],[t-4*hour,3],[t-3*hour,6],[t-hour,3]];
  const facts=historyFacts(series,3,t);
  assert.deepEqual(facts,{paidLow:3,movement:{at:t-hour,from:6,to:3,returned:true}});
  assert.equal(historyFacts(series.slice(-2),3,t).movement.returned,false);
  assert.equal(historyFacts([[t-6*hour,1],...series],3,t).movement.returned,false);
  assert.equal(historyFacts(series,4,t).movement,null);
  assert.equal(historyFacts(series,3,t+8*86400000).movement,null);
  assert.equal(historyFacts([[t-hour,5],[t,6]],6,t).movement,null);
  assert.equal(historyFacts([[t-hour,3],[t,0]],0,t).movement.returned,false);
  assert.deepEqual(historyFacts([[t,0],[t+hour,1],null,[t,NaN]],0,t),{paidLow:null,movement:null});
  const o=makeOffer('steam',3,facts);
  assert.equal(dealOffer([o],'returned','',false,t),o);
  assert.equal(dealOffer([{...o,price:2}],'drops','',false,t),null);
  assert.equal(dealOffer([o],'returned','',false,t+8*86400000),null);
  assert.equal(dealLabel(o,'drops',String,region,t),'Down 3');
});

test('sale views choose qualifying offers, respect store filters and require explicit expiry for urgency',()=>{
  const t=Date.now(),sale=makeOffer('steam',5),full=makeOffer('ps',1,{regular:1,cut:0});
  const timed=hours=>makeOffer('epic',8,{expiresAt:stamp(t+hours*hour)});
  const soon=timed(1),later=timed(72);
  assert.equal(dealOffer([full,sale],'','',false,t),sale);
  assert.equal(dealOffer([full,sale],'wishlist','',false,t),null);
  assert.equal(dealOffer([full,sale],'wishlist','',true,t),sale);
  assert.equal(dealOffer([full,sale],'wishlist','ps',true,t),null);
  assert.equal(dealOffer([full,sale,soon,later],'ending','',false,t),soon);
  assert.equal(dealOffer([later],'ending','',false,t),later);
  assert.equal(dealOffer([sale,timed(-1),timed(73)],'ending','',false,t),null);
  assert.equal(dealOffer([sale,{...soon,verified:false},{...soon,alternative:{}}],'ending','',true,t),null);
  assert.equal(dealLabel(soon,'ending',String,region,t),'Ends in 60m');
  assert.equal(dealOffer([sale,soon],'drops','',false,t),null);
});

async function renderClient(t,offers={}){
  const env={GAMEPULSE_PRICES:{get:async key=>key==='gp9:catalog:IN'?structuredClone({offers}):null,put:async()=>{}}};
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  const page=await worker.fetch(new Request('https://example.org/?country=IN'),env,{waitUntil:p=>p.catch(()=>{})});
  const html=await page.text();
  assert.match(html,/href="\/r26\/alerts.css"/);
  assert.equal((html.match(/<button type="button" data-deal-view=/g)||[]).length,4);
  const app=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x=>x[1]).find(s=>s.includes('var CATALOG_LIST'));
  const fields={};
  const doc={getElementById(k){
    if(k==='moreGames')return null;
    return fields[k]??={value:'',getAttribute(){return this.pressed},classList:{toggle(){},add(){}}};
  }};
  doc.getElementById('gp-ssr-data').textContent=html.match(/id="gp-ssr-data"[^>]*>(.*?)<\/script>/s)[1];
  const client=app.slice(0,app.indexOf('function redraw(reset)'))+
    'return {boot,state,index,gridChooser,bindWatch,watchLabel,paidTarget,read:livePrices,byId, list:function(view,region,saved){'+
    'dealView=view;state.regionCode=region;state.library=saved;return gameList().map(g=>g.id)}};})()';
  const ui=new Function('window','document','URLSearchParams','return '+client.trim())({location:{search:''}},doc,URLSearchParams);
  return {ui,fields};
}

test('the rendered catalogue lazily opens regional prices and ranks actual store observations',async t=>{
  const t0=Date.now(),games=releases.slice(0,4),ids=games.map(g=>'aaa-'+g.steamAppId);
  const offers={};
  for(const [i,g] of games.entries()){
    const price=i+2,regular=price*2,from=[10,16,9,6][i];
    const history=historyFacts([[t0-4*hour,2],[t0-3*hour,from],[t0-hour,price]],price,t0);
    offers[ids[i]]={steam:{...makeOffer('steam',price,{regular}),...history,productId:g.steamAppId,
      verifiedAt:now(),expiresAt:i===3?null:stamp(t0+(3-i)*hour),url:'https://store.steampowered.com/app/'+g.steamAppId+'/'}};
  }
  const {ui,fields}=await renderClient(t,offers);
  const list=(view,saved=[],country='IN')=>ui.list(view,country,saved);
  assert.equal(ui.index.size,0);
  assert.equal(ui.state.liveCache[ids[0]+':IN'],undefined);
  assert.ok(ui.boot.gridPrices[ids[0]].steam);
  assert.deepEqual(list('ending'),[ids[2],ids[1],ids[0]]);
  assert.equal(ui.boot.gridPrices[ids[0]],null);
  assert.equal(ui.read(ui.byId.get(ids[0]),region).steam.paidLow,2);
  assert.deepEqual(list('drops'),[ids[1],ids[0],ids[2],ids[3]]);
  assert.deepEqual(list('returned'),[ids[0]]);
  assert.deepEqual(list('wishlist'),[]);
  assert.deepEqual(list('wishlist',[ids[2]]),[ids[2]]);
  assert.deepEqual(list('drops',[],'US'),[]);
  fields.gpStore.value='epic';
  assert.deepEqual(list('ending'),[]);
  fields.gpStore.value='';
  fields.gpMax.value='3';
  assert.deepEqual(list('drops'),[ids[1],ids[0]]);
  fields.gpCut.value='75';
  assert.deepEqual(list('ending'),[]);
  fields.gpMax.value='';
  list('');
  const ps=makeOffer('ps',2,{cut:80}),steam=makeOffer('steam',1,{regular:1,cut:0});
  assert.equal(ui.gridChooser('')({digital:[steam,ps]},games[0]),ps);
  assert.equal(ui.gridChooser('steam')({digital:[steam,ps]},games[0]),null);
});

test('an exact Epic rejection clears a prior backup, while an outage or incomplete result preserves it',async t=>{
  const slug='slay-the-princess-the-pristine-cut',id='aaa-1989270',listing=epicListings.get(slug);
  const productId=listing.offerId;
  const saved={productId:'11111111-2222-3333-4444-555555555555',epicSlug:slug,matchedSteamId:'1989270',
    verified:true,country:'IN',currency:'INR',price:5,verifiedAt:stamp(Date.now()-hour),url:listing.url};
  let result=null,report,observed;
  const env={GAMEPULSE_PRICES:{get:async k=>k==='gp9:catalog:IN'?{offers:{[id]:{epic:saved,epicRestriction:observed}}}:null}};
  const ctx={waitUntil:p=>p.catch(()=>{})};
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  t.mock.method(globalThis,'fetch',async target=>{
    const url=new URL(target);
    if(url.pathname==='/api/epic/price'&&report)return Response.json({verified:false,epicRestriction:report});
    if(url.hostname==='store.epicgames.com'&&result)return Response.json({data:{Catalog:{g0:{elements:[result]}}}});
    return new Response(null,{status:403});
  });
  const read=async()=> (await (await worker.fetch(
    new Request('https://example.org/edge-api/detail?country=IN&slug='+slug),env,ctx)).json()).offers;
  assert.equal((await read()).epic.price,5);
  result={id:productId,status:'ACTIVE'};
  assert.equal((await read()).epic.price,5);
  result={id:'different-product',isCodeRedemptionOnly:true};
  assert.equal((await read()).epic.price,5);
  result={id:productId,isCodeRedemptionOnly:true};
  const denied=await read();
  assert.equal(denied.epic,undefined);
  assert.equal(denied.epicRestriction.productId,productId);
  result=null;
  report=denied.epicRestriction;
  assert.equal((await read()).epic,undefined);
  report=null;
  for(const delta of [{country:'US'},{epicSlug:'another'},{productId:'another'},{verifiedAt:stamp(Date.now()-hour)}]){
    observed={...denied.epicRestriction,...delta};
    assert.equal((await read()).epic.price,5);
  }
  observed={...denied.epicRestriction,verifiedAt:stamp(Date.now()-60000)};
  assert.equal((await read()).epic,undefined);
  result={id:productId,status:'ACTIVE',isCodeRedemptionOnly:false,offerType:'BASE_GAME',title:listing.title,
    effectiveDate:'2020-01-01',categories:[{path:'games'}],productSlug:listing.page,
    price:{totalPrice:{currencyCode:'INR',discountPrice:400,originalPrice:400,currencyInfo:{decimals:2}}}};
  const restored=await read();
  assert.equal(restored.epic.price,4);
  assert.equal(restored.epicRestriction,undefined);
});

test('a refresh records store-specific changes once, keeps free history, and never treats a giveaway as a paid target',async t=>{
  const g=releases[0],id='aaa-'+g.steamAppId,key=id+':steam',t0=Date.now();
  const saved={'gp9:catalog:IN':{
    offers:{[id]:{steam:{verified:true,verifiedAt:stamp(t0-hour),currency:'INR',country:'IN',
      url:'https://store.steampowered.com/app/'+g.steamAppId+'/',productId:g.steamAppId,price:3,regular:9}}},
    history:{[key]:[[t0-4*hour,0],[t0-3*hour,3],[t0-2*hour,6]]}}};
  const env={GAMEPULSE_PRICES:{get:async k=>structuredClone(saved[k]),put:async(k,v)=>{saved[k]=JSON.parse(v)}}};
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  for(let i=0;i<2;i++){
    await worker.scheduled({},env,{waitUntil:p=>p.catch(()=>{})});
    const snapshot=saved['gp9:catalog:IN'];
    assert.equal(snapshot.status.build,'r26');
    assert.equal(snapshot.history[key].length,4);
    const o=snapshot.offers[id].steam;
    assert.equal(o.paidLow,3);
    assert.deepEqual(o.movement,{at:t0-hour,from:6,to:3,returned:true});
    assert.equal(paidTarget([{...o,id:'steam'}],['steam']).value,3);
  }
});

test('short regional status separates new game coverage, Steam restrictions and pending prices',async t=>{
  const offers={},savedAt=now();
  for(const [i,g] of releases.slice(0,4).entries()){
    const row={country:'IN',verifiedAt:savedAt,productId:g.steamAppId};
    offers['aaa-'+g.steamAppId]=i<2?{steam:{...row,verified:true,price:1,currency:i===0?'INR':'USD',
      url:'https://store.steampowered.com/app/'+g.steamAppId+'/'}}:
      {steamRestriction:{...row,reason:i===2?'unlisted':'region_restricted'}};
  }
  const env={GAMEPULSE_PRICES:{get:async k=>k==='gp9:catalog:IN'?{offers,status:{build:'r26',time:savedAt}}:null}};
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  const status=async query=>(await worker.fetch(new Request('https://example.org/edge-api/status?country=IN'+query),env,{})).json();
  const short=await status('&summary=1'),full=await status('');
  assert.deepEqual(short.newGames,{total:500,covered:1,steam:1,regionRestricted:1,unlisted:1,awaitingSteam:497});
  assert.equal(short.total,1500);
  assert.equal(short.covered,full.covered);
  assert.equal(short.savedAt,savedAt);
  assert.deepEqual(short.stores,full.stores);
  assert.equal(short.uncovered,undefined);
  assert.equal(full.uncovered.length,1499);
});
