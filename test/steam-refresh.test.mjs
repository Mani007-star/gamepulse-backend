import test from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createSteamCatalogue} from '../steam-catalogue.mjs';
import {steamRetryAt} from '../steam-pricing.mjs';
import {recoverMarket} from '../worker/store-recovery.mjs';

const worker=(await import(process.env.GAMEPULSE_TEST_BUNDLE
  ? pathToFileURL(process.env.GAMEPULSE_TEST_BUNDLE) : '../worker/worker.mjs')).default;

const minute=60_000;
const stamp=(offset=0)=>new Date(Date.now()+offset).toISOString();
const games=n=>Array.from({length:n},(_,i)=>({id:'game-'+i,steamAppId:String(i+1),stores:['steam']}));
const record=(final=100,expiresAt)=>({success:true,data:{price_overview:{currency:'INR',final,initial:200,expiresAt}}});
const records=ids=>Object.fromEntries(ids.map(id=>[id,record()]));
const region={code:'IN',currency:'INR'};
const empty=()=>Response.json({response:{store_items:[]}});
const idsFrom=url=>JSON.parse(new URL(url).searchParams.get('input_json')).ids.map(({appid})=>String(appid));
const merge=(_game,_region,old,row)=>({...old,...row});

test('each completed batch is readable before a slower sibling and a failed batch cannot erase it',async()=>{
  const ids=games(240).map(g=>g.steamAppId);
  let finish;
  const slow=new Promise(resolve=>{finish=resolve});
  const catalogue=createSteamCatalogue(ids,async group=>{
    if(group[0]==='1')return slow;
    if(group[0]==='81')throw Error('timeout');
    return records(group);
  });
  const loading=catalogue.refresh('IN');
  assert.equal(catalogue.refresh('IN'),loading);
  await new Promise(resolve=>setImmediate(resolve));
  const partial=catalogue.snapshot('IN');
  assert.equal(partial.stats.loading,true);
  assert.equal(partial.stats.prices,80);
  assert.equal(partial.stats.failed,1);
  assert.ok(partial.data['161'].checked);
  assert.equal(partial.data['1'],undefined);
  assert.equal(catalogue.snapshot('US').stats.prices,0);
  finish(records(ids.slice(0,80)));
  await loading;
  assert.equal(catalogue.snapshot('IN').stats.prices,160);
  assert.equal(catalogue.snapshot('IN').stats.loading,false);
});

test('a 15-minute refresh serves last good observations during a slow request and honors sale and age limits',async t=>{
  let now=Date.now(),calls=0,finish;
  t.mock.method(Date,'now',()=>now);
  const original=stamp(),saleEnd=stamp(16*minute);
  const catalogue=createSteamCatalogue(['1','2','3'],async()=>{
    calls++;
    if(calls===1)return {'1':record(90,saleEnd),'2':record(),'3':record()};
    return new Promise(resolve=>{finish=resolve});
  });
  await catalogue.refresh('IN');
  now+=10*minute;
  await catalogue.refresh('IN');
  assert.equal(calls,1);
  now+=5*minute;
  const next=catalogue.refresh('IN');
  assert.equal(calls,2);
  const prior=catalogue.snapshot('IN');
  assert.equal(prior.stats.retained,3);
  assert.equal(prior.data['2'].checked,original);
  now+=minute;
  assert.equal(catalogue.snapshot('IN').data['1'],undefined);
  finish({'3':record(50)});
  await next;
  const after=catalogue.snapshot('IN');
  assert.equal(after.data['2'].checked,original);
  assert.equal(after.data['3'].data.price_overview.final,50);
  assert.equal(after.stats.retained,1);
  now+=344*minute;
  assert.deepEqual(Object.keys(catalogue.snapshot('IN').data),['3']);
  now+=15*minute;
  assert.equal(catalogue.snapshot('IN').stats.prices,0);
});

test('a restriction replaces a prior price, an older result cannot undo it and visibility expires in one hour',async t=>{
  let now=Date.now(),calls=0;
  t.mock.method(Date,'now',()=>now);
  const original=stamp();
  const cache=createSteamCatalogue(['1'],async()=>{
    if(++calls===1)return {'1':record()};
    if(calls===2)return {'1':{success:false,restriction:{country:'IN',productId:'1',verifiedAt:stamp()}}};
    return {'1':{...record(),checked:original}};
  });
  await cache.refresh('IN');
  now+=15*minute;
  await cache.refresh('IN');
  now+=15*minute;
  await cache.refresh('IN');
  const {data,stats}=cache.snapshot('IN');
  assert.equal(stats.prices,0);
  assert.equal(data['1'].restriction.country,'IN');
  now+=45*minute;
  assert.equal(cache.snapshot('IN').data['1'],undefined);
});

test('regional requests share a concurrency cap and invalidations bring a game forward without dropping the saved price',async t=>{
  let now=Date.now(),active=0,peak=0;
  const groups=[];
  t.mock.method(Date,'now',()=>now);
  const catalogue=createSteamCatalogue(games(1495).map(g=>g.steamAppId),async(ids,country)=>{
    groups.push({ids,country});
    peak=Math.max(peak,++active);
    await new Promise(resolve=>setImmediate(resolve));
    active--;
    return records(ids);
  });
  await Promise.all(['IN','US'].map(c=>catalogue.refresh(c)));
  assert.ok(peak<=4);
  assert.equal(groups.length,38);
  for(const country of ['IN','US']){
    assert.equal(catalogue.snapshot(country).stats.prices,1495);
    assert.equal(new Set(groups.filter(g=>g.country===country).flatMap(g=>g.ids)).size,1495);
  }
  catalogue.invalidate('1495');
  await catalogue.refresh('IN');
  assert.equal(groups.length,38);
  now+=minute;
  const next=catalogue.refresh('IN');
  assert.equal(groups[38].ids[0],'1495');
  assert.equal(catalogue.snapshot('IN').stats.prices,1495);
  await next;
});

test('scheduled recovery prioritizes missing and expiring prices in at most three 40-ID calls',async()=>{
  const list=games(1495),db={};
  for(const g of list.slice(0,1395))db[g.id]={steam:{verifiedAt:stamp(-90*minute)}};
  db['game-1290'].steam={verifiedAt:stamp(),expiresAt:stamp(5*minute)};
  db['game-1291'].steam={verifiedAt:stamp(-350*minute)};
  const groups=[];
  const fetcher=async url=>{
    const ids=idsFrom(url);
    groups.push(ids);
    const id=Number(ids[0]);
    return Response.json({response:{store_items:[{success:1,visible:true,type:0,item_type:0,id,appid:id,is_free:true}]}});
  };
  const first=await recoverMarket(list,db,region,null,merge,fetcher);
  assert.equal(first.steam.urgent,2);
  assert.equal(first.steam.missing,100);
  assert.equal(first.steam.requested,120);
  assert.equal(first.steam.matched,3);
  assert.equal(first.steam.directRestored,3);
  assert.equal(groups.length,3);
  assert.ok(groups.every(g=>g.length===40));
  assert.equal(new Set(groups.flat()).size,120);
  assert.ok(groups.flat().includes('1291')&&groups.flat().includes('1292'));
  assert.ok(groups[0].every(id=>Number(id)>1395));
  assert.equal(db['game-1395'].steam.price,0);
  const second=await recoverMarket(list,db,region,first,merge,fetcher);
  assert.notEqual(second.steam.next,first.steam.next);
});

test('a 429 stops further Steam batches and Retry-After survives the following scheduled run',async t=>{
  let now=Date.now(),calls=0;
  t.mock.method(Date,'now',()=>now);
  const input=games(1495);
  const retry=stamp(30*minute);
  const limited=async()=>{
    calls++;
    return new Response(null,{status:429,headers:{'Retry-After':'1800'}});
  };
  const first=await recoverMarket(input,{},region,null,merge,limited);
  assert.equal(first.steam.error,'HTTP_429');
  assert.equal(first.steam.retryAt,retry);
  assert.equal(first.steam.requested,40);
  now+=15*minute;
  const held=await recoverMarket(input,{},region,first,merge,limited);
  assert.equal(calls,1);
  assert.equal(held.steam.requested,0);
  now+=15*minute;
  const resumed=await recoverMarket(input,{},region,held,merge,async url=>{
    if(calls===1)assert.equal(idsFrom(url)[0],'41');
    calls++;
    return empty();
  });
  assert.equal(resumed.steam.requested,120);
  assert.equal(resumed.steam.retryAt,undefined);
  const date=new Date(now+minute).toUTCString();
  assert.equal(steamRetryAt(new Response(null,{status:503,headers:{'Retry-After':date}})),Date.parse(date));
  assert.equal(steamRetryAt(new Response(null,{status:403})),now+5*minute);
  assert.equal(steamRetryAt(new Response(null,{status:500})),0);
});

test('scheduled runs record feed health and net Steam coverage without triggering a second full sweep',async t=>{
  const saved=new Map(),calls=[];
  const kv={
    get:async k=>structuredClone(saved.get(k)),
    put:async(k,v)=>saved.set(k,JSON.parse(v))
  };
  const env={GAMEPULSE_PRICES:kv};
  const ctx={waitUntil:p=>p.catch(()=>{})};
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  const quote={verified:true,verifiedAt:stamp(),price:2.25,regular:3,currency:'INR',country:'IN',
    productId:'1245620',url:'https://store.steampowered.com/app/1245620/'};
  const epic={verified:true,verifiedAt:stamp(),expiresAt:new Date(Date.now()+1800000).toISOString(),
    productId:'11111111-2222-3333-4444-555555555555',epicSlug:'slay-the-princess-the-pristine-cut',
    matchedSteamId:'1989270',price:5,currency:'INR',country:'IN',url:'https://store.epicgames.com/en-US/p/slay-the-princess'};
  let available=true;
  t.mock.method(globalThis,'fetch',async url=>{
    const target=new URL(url);
    calls.push(target);
    if(available&&target.pathname==='/api/catalog/live-prices'&&target.searchParams.get('country')==='IN'){
      return Response.json({country:'IN',bySlug:{'elden-ring':{stores:{steam:quote}},[epic.epicSlug]:{stores:{epic}}},
        coverage:{steam:1,epic:1},epicRefresh:{directError:'HTTP_403',backup:{regionalPrices:42,loading:true,renewalDue:39,renewed:32,added:3}},pendingStores:['steam'],steamRefresh:{loading:true,empty:2}});
    }
    if(target.pathname.includes('IStoreBrowseService'))return empty();
    return new Response(null,{status:503});
  });
  const status=async()=>{
    await worker.scheduled({},env,ctx);
    const r=await worker.fetch(new Request('https://example.org/edge-api/status?country=IN&summary=1'),env,ctx);
    assert.equal(r.status,200);
    return r.json();
  };
  const first=await status();
  assert.equal(first.snapshotBuild,'r26.4');
  assert.equal(first.steamRefresh.backend,'loading');
  assert.equal(first.epicRefresh.backend,'loading');
  assert.equal(first.epicRefresh.directError,'HTTP_403');
  assert.equal(first.epicRefresh.backupPrices,42);
  assert.equal(first.epicRefresh.saved,1);
  assert.equal(first.epicRefresh.renewed,32);
  assert.equal(first.epicRefresh.renewalDue,39);
  assert.equal(first.epicRefresh.added,3);
  assert.equal(first.epicRefresh.expiringWithinHour,1);
  assert.equal(first.steamRefresh.backendPrices,1);
  assert.equal(first.steamRefresh.emptyBatches,2);
  assert.equal(first.steamRefresh.saved,1);
  assert.equal(first.steamRefresh.change,1);
  assert.equal(first.steamRefresh.missingNext,undefined);
  assert.equal(first.steamRefresh.urgentNext,undefined);
  assert.equal(first.steamRefresh.requested,120);
  const feeds=calls.filter(u=>u.pathname==='/api/catalog/live-prices');
  assert.equal(feeds.length,2);
  assert.ok(feeds.every(u=>u.searchParams.get('waitForSteam')==='1'));
  assert.equal(calls.filter(u=>u.pathname.includes('IStoreBrowseService')).length,6);
  assert.ok(!calls.some(u=>u.pathname==='/api/appdetails'));
  available=false;
  const after=await status();
  assert.equal(after.steamRefresh.backend,'HTTP_503');
  assert.equal(after.steamRefresh.previous,1);
  assert.equal(after.steamRefresh.change,0);
  assert.equal(after.stores.steam,1);
  assert.equal(saved.get('gp9:catalog:IN').offers['aaa-1245620'].steam.verifiedAt,quote.verifiedAt);
});

test('persistent misses at the end of the catalogue cannot monopolize the recovery queue',async()=>{
  const list=games(1495);
  const rows=Object.fromEntries(list.slice(0,990).map(g=>[g.id,{steam:{verifiedAt:stamp(-90*minute)}}]));
  const seen=new Set(),rolling=new Set();
  let previous;
  for(let round=0;round<6;round++){
    previous=await recoverMarket(list,rows,region,previous,merge,async url=>{
      for(const id of idsFrom(url))(Number(id)>990?seen:rolling).add(id);
      return empty();
    });
    assert.equal(previous.steam.requested,120);
  }
  assert.equal(seen.size,505);
  assert.equal(rolling.size,180);
});
