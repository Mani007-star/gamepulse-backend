import {homeData} from './home-data.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {steamPrice,steamAlternative} from '../steam-pricing.mjs';
import {recoverMarket,steamRecovery,validAlternative} from '../worker/store-recovery.mjs';
import {createStoreCache} from '../epic-pricing.mjs';
import worker from '../worker/worker.mjs';

const region={code:'IN',currency:'INR'};
const game={steamAppId:'1151640',slug:'horizon-zero-dawn-complete-edition',id:'aaa-1151640',stores:['steam','epic']};
const row=(id,name,options=[])=>({id:+id,appid:+id,item_type:0,type:0,success:1,visible:true,name,purchase_options:options});
const option={included_game_count:1,packageid:71,purchase_option_name:'Example',original_price_in_cents:'2000',
  final_price_in_cents:'1234',formatted_final_price:'₹12.34'};
const bundle={...option,bundleid:45755,packageid:undefined,included_game_count:2,purchase_option_name:'Remastered Bundle'};
const horizon=row(game.steamAppId,'Horizon Zero Dawn Complete Edition',[bundle]);
const steamResponse=()=>Response.json({response:{store_items:[horizon]}});
const epicResponse=()=>Response.json({data:{Catalog:{g0:{elements:[{id:'test',title:horizon.name,
  status:'ACTIVE',isCodeRedemptionOnly:false,effectiveDate:new Date(0).toISOString(),expiryDate:null,
  categories:[{path:'games'}],productSlug:game.slug,offerType:'BASE_GAME',
  price:{totalPrice:{originalPrice:1500,discountPrice:1500,currencyCode:'INR',currencyInfo:{decimals:2}}}}]}}}});

test('exact game wins over cheaper editions, bundles and the headline price',()=>{
  const item=row('208650','Example',[{...option,purchase_option_name:'Example Part One',final_price_in_cents:'100'},bundle,option]);
  const headline={currency:'INR',initial:1000,final:100};
  assert.equal(steamPrice('208650',item,headline,'INR').final,1234);
  item.purchase_options.pop();
  assert.equal(steamPrice('208650',item,headline,'INR'),undefined);
  assert.equal(steamPrice('208650',null,headline,'INR'),undefined);
});

test('wrong region, hidden games and trials never become verified purchases',()=>{
  const item=row('12','Example',[option]);
  assert.equal(steamPrice('12',item,null,'USD'),undefined);
  assert.equal(steamPrice('12',{...item,success:15,visible:false},{initial:300,final:100,currency:'INR'},'INR'),undefined);
  assert.equal(steamPrice('12',{...item,purchase_options:[],is_free:true,is_free_temporarily:true},null,'INR'),undefined);
  assert.ok(steamPrice('12',{...item,purchase_options:[],is_free:true},null,'INR').free);
  assert.equal(steamAlternative('1151640',row('1151640','Other',[{...bundle,bundleid:1}]),'INR'),undefined);
});

test('Horizon bundle stays separate and expires without entering base-game totals',async()=>{
  const data=await steamRecovery([game],region,steamResponse);
  assert.equal(data[game.steamAppId].steam,undefined);
  const alt=data[game.steamAppId].steamAlternative;
  assert.equal(alt.price,12.34);
  assert.ok(validAlternative(game.steamAppId,alt,region));
  assert.ok(!validAlternative(game.steamAppId,{...alt,expiresAt:new Date(0).toISOString()},region));
  assert.ok(!validAlternative(game.steamAppId,{...alt,url:'https://example.org/'},region));
});

test('Worker detail and comparison pages recover both stores when Render fails',async t=>{
  globalThis.caches={default:{match:async()=>undefined,put:async()=>{}}};
  t.mock.method(globalThis,'fetch',async url=>{
    const host=new URL(url).hostname;
    if(host==='store.epicgames.com')return epicResponse();
    if(String(url).includes('IStoreBrowseService'))return steamResponse();
    return new Response(null,{status:503});
  });
  const get=path=>worker.fetch(new Request('https://example.org'+path),{},{waitUntil:p=>p.catch(()=>{})});
  const {offers}=await (await get('/edge-api/detail?country=IN&slug='+game.slug)).json();
  assert.equal(offers.steam,undefined);
  assert.equal(offers.epic.price,15);
  assert.equal(offers.steamAlternative.price,12.34);
  const html=await (await get('/games/'+game.slug+'?country=IN')).text();
  assert.match(html,/Remastered bundle ₹12\.34/);
  assert.ok(html.includes('https://store.steampowered.com/bundle/45755/'));
  assert.ok(html.includes('horizon-zero-dawn-remastered?country=IN'));
});

test('scheduled Epic recovery rotates, respects rate limits and reports failures safely',async()=>{
  const games=Array.from({length:30},(_,i)=>({id:String(i),slug:'game-'+i,title:'Game '+i,stores:['epic']}));
  const failed=async()=>new Response(null,{status:429});
  const first=await recoverMarket(games,{},region,null,null,failed);
  assert.equal(first.epic.requested,6);
  assert.equal(first.epic.error,'HTTP_429');
  const next=await recoverMarket(games,{},region,first,null,failed);
  assert.equal(next.epic.next,12);
  const cache=createStoreCache(()=>'INR',async()=>{throw Error('private url',{cause:{code:'EAI_AGAIN'}})});
  await cache.refresh('IN',games);
  assert.equal(cache.diagnostics('IN').error,'EAI_AGAIN');
  assert.ok(!JSON.stringify(cache.diagnostics('IN')).includes('private'));
});

test('Steam ID corrections preserve existing catalogue IDs, console mappings and library keys',async t=>{
  globalThis.caches={default:{match:async()=>undefined,put:async()=>{}}};
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  const response=await worker.fetch(new Request('https://example.org/'),{},{waitUntil:p=>p.catch(()=>{})});
  const html=await response.text();
  const {catalog}=await homeData(html,worker);
  for(const [slug,steam,id,consoleStore] of [
    ['call-of-duty-black-ops-6','4384550','aaa-2933620','ps'],
    ['death-stranding-2-on-the-beach','3280350','aaa-extra-78','ps'],
    ['fable','2769570','aaa-extra-79','xbox']
  ]){
    const game=catalog.find(g=>g.slug===slug);
    assert.equal(game.steamAppId,steam);
    assert.equal(game.id,id);
    assert.ok(game.stores.includes(consoleStore)&&game.stores.includes('steam'));
  }
});
