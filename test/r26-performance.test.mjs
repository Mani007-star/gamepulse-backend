import test from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {validUntil, publishViews, readGrid} from '../worker/catalogue-cache.mjs';
const worker=(await import(process.env.GAMEPULSE_TEST_BUNDLE
  ? pathToFileURL(process.env.GAMEPULSE_TEST_BUNDLE) : '../worker/worker.mjs')).default;

const minute=60_000;
const stamp=ms=>new Date(Date.now()+ms).toISOString();
const titleId='aaa-1245620';
const quote=(id,extra={})=>({
  verified:true,verifiedAt:stamp(-minute),price:2.25,regular:3,currency:'INR',country:'IN',
  productId:id,url:'https://store.steampowered.com/app/'+id+'/',...extra
});
const boot=html=>JSON.parse(html.match(/id="gp-ssr-data"[^>]*>(.*?)<\/script>/s)[1]);

function setup(t){
  const data=new Map(),pages=new Map(),reads=[],requests=[],tasks=[];
  const kv={
    async put(key,value,options={}){data.set(key,{value,metadata:options.metadata});},
    async get(key){
      reads.push(key);
      const raw=data.get(key);
      return raw?JSON.parse(raw.value):null;
    },
    async getWithMetadata(key,type){
      assert.equal(type,'stream');
      reads.push(key);
      const stored=data.get(key);
      return {metadata:stored?.metadata,value:stored?new Response(stored.value).body:null};
    }
  };
  const env={GAMEPULSE_PRICES:kv};
  const ctx={waitUntil:p=>tasks.push(p)};
  // Keep entries even past their cache TTL to exercise the explicit deadline.
  globalThis.caches={default:{
    match:async k=>pages.get(k.url)?.clone(),
    put:async(k,r)=>pages.set(k.url,r)
  }};
  t.mock.method(globalThis,'fetch',async url=>{
    requests.push(String(url));
    return new Response(null,{status:503});
  });
  const get=async (path,headers)=>{
    const response=await worker.fetch(new Request('https://site.example'+path,{headers}),env,ctx);
    while(tasks.length)await Promise.all(tasks.splice(0));
    assert.equal(response.status,200);
    return response;
  };
  return {get,kv,env,ctx,reads,requests,pages,data};
}

test('a partial India homepage caches independently of completeness and expires before the first sale ends',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {get,kv,requests,reads,pages}=setup(t);
  const offers={
    [titleId]:{steam:quote('1245620',{expiresAt:stamp(15_000)})},
    'aaa-115320':{steamRestriction:{country:'IN',productId:'115320',verifiedAt:stamp(0)}}
  };
  await kv.put('gp9:catalog:IN',JSON.stringify({offers}));
  const first=await get('/?country=IN');
  const html=await first.text(), view=boot(html);
  assert.equal(first.headers.get('X-GP-Home'),'miss');
  assert.ok(Buffer.byteLength(html)<350_000);
  assert.equal(view.gridIds.length,1500);
  assert.equal(view.catalog.length,25);
  assert.equal(view.ssrLiveMap[titleId].steam.price,2.25);
  assert.ok(!html.includes('aaa-115320":{'));
  const before=reads.length;
  const next=await get('/?country=IN');
  assert.equal(next.headers.get('X-GP-Home'),'hit');
  assert.equal(next.headers.get('Cache-Control'),'private, no-store');
  assert.equal(await next.text(),html);
  assert.equal(reads.length,before);
  assert.equal(pages.size,1);
  assert.equal(Number(next.headers.get('X-GP-Until')),now+15_000);
  now+=15_000;
  const expired=await get('/?country=IN');
  assert.equal(expired.headers.get('X-GP-Home'),null);
  assert.equal(boot(await expired.text()).ssrLiveMap[titleId],undefined);
  assert.deepEqual(requests,[]);
});

test('no shared HTML for authorization, cookies, admin or query pages, and no cross-country prices',async t=>{
  const {get,kv,pages}=setup(t);
  await kv.put('gp9:catalog:IN',JSON.stringify({offers:{[titleId]:{steam:quote('1245620')}}}));
  await get('/?country=IN');
  for(const [path,headers] of [['/?country=IN',{Authorization:'Basic test'}],['/?country=IN',{Cookie:'session=example'}],['/?country=IN&admin=1'],['/?country=IN&q=elden']]){
    assert.equal((await get(path,headers)).headers.get('X-GP-Home'),null);
  }
  const us=boot(await (await get('/?country=US')).text());
  assert.equal(us.regionCode,'US');
  assert.deepEqual(us.ssrLiveMap,{});
  assert.equal(pages.size,1);
});

test('Cron publishes a small homepage and a streamable price grid without exposing history or refreshing on reads',async t=>{
  const {kv,get,env,ctx,reads,requests,data}=setup(t);
  const offers={
    [titleId]:{steam:quote('1245620')},
    'aaa-2561580':{steam:quote('2561580',{price:0,priceType:'giveaway',expiresAt:stamp(60_000)})},
    'aaa-115320':{steamRestriction:{country:'IN',productId:'115320',verifiedAt:stamp(0)}},
    'aaa-1151640':{steam:quote('1151640',{currency:'USD'})}
  };
  await kv.put('gp9:catalog:IN',JSON.stringify({offers}));
  await worker.scheduled({},env,ctx);
  assert.ok(requests.some(u=>u.includes('/api/catalog/live-prices')));
  requests.length=reads.length=0;
  const first=boot(await (await get('/?country=IN')).text());
  assert.deepEqual(reads,['gp9:front:r26.3:IN']);
  assert.equal(first.ssrLiveMap[titleId].steam.price,2.25);
  const result=await get('/edge-api/grid?country=IN');
  assert.equal(result.headers.get('X-GP-Grid'),'prepared');
  assert.equal(result.headers.get('Cache-Control'),'private, no-store');
  const grid=await result.json();
  assert.deepEqual(reads,['gp9:front:r26.3:IN','gp9:grid:r26.3:IN']);
  assert.equal(grid.country,'IN');
  assert.equal(grid.build,first.buildVersion);
  assert.equal(grid.history,undefined);
  assert.equal(grid.gridPrices['aaa-2561580'].steam[0],0);
  assert.equal(grid.ssrLiveMap['aaa-115320'].steamRestriction.country,'IN');
  assert.equal(grid.gridPrices['aaa-1151640'],undefined);
  assert.equal(grid.ssrLiveMap['aaa-1151640'],undefined);
  assert.deepEqual(requests,[]);
  data.get('gp9:grid:r26.3:IN').metadata.until=Date.now()-1;
  const revalidated=await get('/edge-api/grid?country=IN');
  assert.equal(revalidated.headers.get('X-GP-Grid'),'fallback');
  const {at,until,...expected}=grid;
  assert.deepEqual(await revalidated.json(),expected);
  assert.deepEqual(requests,[]);
});

test('the scheduled markup and grid both stop serving a sale at its exact deadline',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {kv,get,env,ctx,requests,data}=setup(t);
  const offers={
    [titleId]:{steam:quote('1245620',{expiresAt:stamp(10_000)})},
    'aaa-1091500':{steam:quote('1091500')}
  };
  await kv.put('gp9:catalog:IN',JSON.stringify({offers}));
  await worker.scheduled({},env,ctx);
  requests.length=0;
  const front=JSON.parse(data.get('gp9:front:r26.3:IN').value);
  assert.ok(front.html.includes('data-games-grid'));
  assert.equal(front.until,now+10_000);
  const page=await (await get('/?country=IN')).text();
  assert.ok(page.includes(front.html));
  assert.equal(boot(page).ssrLiveMap[titleId].steam.price,2.25);
  const gridPath='/edge-api/grid?country=IN';
  assert.equal((await get(gridPath)).headers.get('X-GP-Grid'),'prepared');

  now+=10_000;
  const current=await (await get('/?country=IN')).text();
  assert.ok(!current.includes(front.html));
  const rows=boot(current).ssrLiveMap;
  assert.equal(rows[titleId],undefined);
  assert.equal(rows['aaa-1091500'].steam.price,2.25);
  for(const state of ['fallback','hit']){
    const response=await get(gridPath);
    assert.equal(response.headers.get('X-GP-Grid'),state);
    const grid=await response.json();
    assert.equal(grid.gridPrices[titleId],undefined);
    assert.deepEqual(grid.ssrLiveMap,rows);
  }
  assert.deepEqual(requests,[]);
});

test('a failed optional cache write leaves the saved snapshot and the other view usable',async t=>{
  const {kv,get,env,ctx,requests,data}=setup(t);
  await kv.put('gp9:catalog:IN',JSON.stringify({offers:{[titleId]:{steam:quote('1245620')}}}));
  const put=kv.put;
  kv.put=async(k,...args)=>{
    if(k.includes(':front:'))throw Error('KV unavailable');
    return put(k,...args);
  };
  await worker.scheduled({},env,ctx);
  assert.equal(JSON.parse(data.get('gp9:catalog:IN').value).status.build,'r26.3');
  requests.length=0;
  const page=boot(await (await get('/?country=IN')).text());
  assert.equal(page.ssrLiveMap[titleId].steam.price,2.25);
  assert.equal((await get('/edge-api/grid?country=IN')).headers.get('X-GP-Grid'),'prepared');
  assert.deepEqual(requests,[]);
});

test('prepared views never cross the build, country or verification deadline',async t=>{
  const {kv,data}=setup(t);
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const offers={[titleId]:{steam:quote('1245620',{verifiedAt:stamp(-359*minute)})}};
  await publishViews(kv,'test','IN',offers,new Set([titleId]));
  const item=data.get('gp9:grid:test:IN');
  assert.equal(item.metadata.until,now+minute);
  for(const changes of [{build:'old'},{country:'US'},{at:now-21*minute},{at:now+1},{until:now}]){
    const foreign={getWithMetadata:async()=>({value:new Response('ignored').body,metadata:{...item.metadata,...changes}})};
    assert.equal(await readGrid(foreign,'test','IN'),null);
  }
  now+=minute;
  assert.equal(await readGrid(kv,'test','IN'),null);
  for(const [key,age] of [['steamRestriction',60],['epicRestriction',15],['steamAlternative',360],['epicAlternative',360],['physical',1440]]){
    const o={verifiedAt:stamp(-(age-1)*minute)};
    assert.equal(validUntil({game:{[key]:key==='physical'?[o]:o}},now+10*minute),now+minute);
  }
});

test('single game visits never issue unrelated store batches',async t=>{
  const {get,kv,requests}=setup(t);
  await kv.put('gp9:catalog:IN',JSON.stringify({offers:{[titleId]:{steam:quote('1245620')}}}));
  const detail=await (await get('/edge-api/detail?country=IN&slug=elden-ring')).json();
  assert.equal(detail.offers.steam.price,2.25);
  const html=await (await get('/games/elden-ring?country=IN')).text();
  assert.equal(boot(html).registry,undefined);
  assert.equal(boot(html).catalog.length,7);
  assert.ok(!requests.some(url=>/catalog\/live-prices|xbox\/batch|appids=[0-9]+,/.test(url)));
});

// Exercise the actual script embedded in the page with manually controlled
// responses. Avoid sleeping three seconds for a retry in every build.
function clientFor(html,fetch){
  const start=html.indexOf('var registryTask,homePending=');
  const end=html.indexOf('// Recheck saved targets',start);
  assert.ok(start>0&&end>start);
  const elements={gridStatus:{},retryCatalogue:{hidden:true},moreGames:{hidden:false}};
  const document={getElementById:id=>elements[id]};
  const pending=[];
  const schedule=(callback,ms)=>{if(ms===3000)pending.push(callback);};
  const make=new Function('boot','document','fetch','setTimeout','clearTimeout',
    'var BUILD_VER=boot.buildVersion, CATALOG_LIST=boot.catalog, more=document.getElementById("moreGames");'+
    'var byId=new Map(CATALOG_LIST.map(g=>[g.id,g])),bySlug=new Map(),index=new Map(),grids=new Map();'+
    'var state={liveCache:{},regionCode:boot.regionCode},priceGeneration=0,priceRetryTimer;'+
    'function applyOffers(g,r,o){state.liveCache[g.id+":"+r.code]=o}'+
    'function redraw(){more.hidden=byId.size<=24;homeProgress()}'+
    html.slice(start,end)+
    'return {byId,grids,load(code,n=0){state.regionCode=code;return hydrateHome({code},++priceGeneration,n)}}');
  return {...make(boot(html),document,fetch,schedule,()=>{}),elements,pending};
}

test('an empty feed retries once and preserves pagination, while a partial grid needs no retry',async t=>{
  const {get,kv,requests,pages}=setup(t);
  const html=await (await get('/?country=IN')).text();
  assert.match(html,/id="retryCatalogue"[^>]* hidden/);
  assert.match(html,/id="moreGames"/);
  assert.deepEqual(requests,[]);
  const client=clientFor(html,path=>path===boot(html).registry?new Response(null,{status:404}):get(path));
  await client.load('IN');
  assert.equal(client.byId.size,1500);
  assert.equal(client.pending.length,1);
  assert.equal(requests.length,1);
  assert.match(requests[0],/catalog\/live-prices/);
  await client.pending.shift()();
  assert.equal(requests.length,2);
  assert.equal(client.pending.length,0);
  assert.equal(client.elements.retryCatalogue.hidden,false);
  assert.equal(client.elements.moreGames.hidden,false);
  assert.equal(pages.size,0);
  await kv.put('gp9:catalog:IN',JSON.stringify({offers:{'aaa-2561580':{steam:quote('2561580')}}}));
  await client.load('IN');
  assert.equal(client.elements.retryCatalogue.hidden,true);
  assert.equal(client.grids.get('IN')['aaa-2561580'].steam[0],2.25);
  assert.equal(client.pending.length,0);
  assert.equal(requests.length,2);
});

test('a delayed India response cannot overwrite the selected market or start an extra retry',async t=>{
  const {get}=setup(t);
  const html=await (await get('/?country=IN')).text();
  const {buildVersion:build,registry}=boot(html);
  let release;
  const delayed=new Promise(resolve=>{release=resolve});
  const response=country=>Response.json({build,country,gridPrices:{example:{steam:[1]}},ssrLiveMap:{}});
  const client=clientFor(html,path=>path===registry?get('/edge-api/registry'):
    path.endsWith('=IN')?delayed:response('US'));
  const india=client.load('IN');
  await client.load('US');
  release(response('IN'));
  await india;
  assert.equal(client.byId.size,1500);
  assert.deepEqual([...client.grids.keys()],['US']);
  assert.equal(client.pending.length,0);
  assert.equal(client.elements.retryCatalogue.hidden,true);
});
