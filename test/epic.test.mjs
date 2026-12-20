import test from 'node:test';
import assert from 'node:assert/strict';
import {createStoreCache,storeQuote,batchSize} from '../epic-pricing.mjs';
import worker from '../worker/worker.mjs';

const entry={title:'The Witcher 3: Wild Hunt',slug:'the-witcher-3-wild-hunt',steamAppId:'292030'};
const endDate=new Date(Date.now()+3600000).toISOString();
function fixture() {
  return {id:'9064fdd49de04718abe631788ad5a759',title:entry.title+' — Remastered',
    status:'ACTIVE',isCodeRedemptionOnly:false,effectiveDate:new Date(0).toISOString(),expiryDate:null,
    offerType:'BASE_GAME',categories:[{path:'games'}],productSlug:entry.slug,
    price:{totalPrice:{currencyCode:'INR',currencyInfo:{decimals:2},originalPrice:10000,discountPrice:1234},
      lineOffers:[{appliedRules:[{endDate}]}]}};
}
const quote=(...rows)=>storeQuote(entry,rows,'IN','INR');

test('matches the renamed Witcher base offer and converts minor units exactly',()=>{
  const offer=quote(fixture());
  assert.equal(offer.price,12.34);
  assert.equal(offer.expiresAt,endDate);
  assert.equal(offer.url,'https://store.epicgames.com/en-US/p/'+entry.slug);
  assert.equal(offer.regular,100);
  assert.equal(offer.cut,88);
});
test('a priced, active listing must also be available to buy',()=>{
  const row=fixture();
  const now=Date.now();
  const check=patch=>storeQuote(entry,[{...row,...patch}],'IN','INR',now);
  assert.equal(check({effectiveDate:new Date(now).toISOString()}).epicPurchaseVerified,true);
  for(const patch of [
    {status:'INACTIVE'}, {status:undefined}, {isCodeRedemptionOnly:true},
    {isCodeRedemptionOnly:undefined}, {effectiveDate:'invalid'}, {effectiveDate:null},
    {effectiveDate:new Date(now+1).toISOString()}, {expiryDate:'invalid'}, {expiryDate:new Date(now).toISOString()}
  ])assert.equal(check(patch),undefined);
  // An ineligible prior listing must not make the new retail listing ambiguous.
  assert.equal(quote({...row,id:'keys',isCodeRedemptionOnly:true},row).productId,row.id);
});

test('a published Epic price expires at the earlier of the sale and listing deadlines',()=>{
  const row=fixture();
  row.expiryDate=new Date(Date.parse(endDate)-60000).toISOString();
  assert.equal(quote(row).expiresAt,row.expiryDate);
  row.expiryDate=new Date(Date.parse(endDate)+60000).toISOString();
  assert.equal(quote(row).expiresAt,endDate);
  row.price.totalPrice.discountPrice=row.price.totalPrice.originalPrice;
  row.price.lineOffers=[];
  assert.equal(quote(row).expiresAt,row.expiryDate);
});

test('rejects edition swaps, ambiguous offers, add-ons, wrong currencies and expired sales',()=>{
  const row=fixture();
  assert.equal(quote(row,row),undefined);
  for(const patch of [{id:'unknown',title:entry.title+' Complete Edition'},{offerType:'DLC'},
    {categories:[{path:'games'},{path:'addons'}]},{productSlug:'../wrong'}]){
    assert.equal(quote({...row,...patch}),undefined);
  }
  for(const patch of [{currencyCode:'USD'},{discountPrice:-1},{discountPrice:10001},{currencyInfo:null}]){
    const g=fixture();
    Object.assign(g.price.totalPrice,patch);
    assert.equal(quote(g),undefined);
  }
  assert.equal(storeQuote(entry,[row],'IN','INR',Date.parse(endDate)),undefined);
  row.price.lineOffers=[];
  assert.equal(quote(row),undefined);
});
test('one failed batch leaves successful batches accessible and detail retries the missing game',async()=>{
  const entries=Array.from({length:batchSize*2+1},(_,i)=>({...entry,slug:'test-'+i,title:'Game '+i,steamAppId:String(i)}));
  let calls=0;
  const cache=createStoreCache(()=>'INR',async url=>{
    if(++calls===2)return new Response(null,{status:503});
    const Catalog={};
    for(const [,key,title] of url.searchParams.get('query').matchAll(/(g\d+):searchStore.*?keywords:"([^"]+)"/g)){
      Catalog[key]={elements:[{...fixture(),title,id:key}]};
    }
    return Response.json({data:{Catalog}});
  });
  await cache.refresh('IN',entries);
  assert.ok(cache.get('IN','test-0'));
  assert.ok(cache.get('IN','test-'+(2*batchSize)));
  assert.equal(cache.get('US','test-0'),undefined);
  const missing=entries[batchSize];
  assert.equal(cache.get('IN',missing.slug),undefined);
  const [a,b]=await Promise.all([cache.detail('IN',missing),cache.detail('IN',missing)]);
  assert.ok(a);
  assert.equal(a,b);
  assert.equal(calls,4);
});
test('Worker accepts a verified deep discount only for the correct game and region',async t=>{
  const offer=quote(fixture());
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  globalThis.caches={default:{match:async()=>undefined,put:async()=>{}}};
  const env={GAMEPULSE_PRICES:{get:async()=>({offers:{'aaa-292030':{epic:offer}}})}};
  const read=async()=> (await worker.fetch(new Request('https://example.org/edge-api/status?country=IN'),env,{})).json();
  assert.equal((await read()).stores.epic,1);
  const page=await worker.fetch(new Request('https://example.org/games/'+entry.slug+'?country=IN'),env,{});
  const html=await page.text();
  assert.match(html,/₹12\.34/);
  assert.ok(html.includes(offer.url));
  offer.epicSlug='other';
  assert.equal((await read()).stores.epic,0);
  delete offer.epicSlug;
  assert.equal((await read()).stores.epic,0);
  offer.epicSlug=entry.slug;
  offer.country='US';
  assert.equal((await read()).stores.epic,0);
});

test('missing links use Epic offer mappings and missing metadata never implies free',()=>{
  const blank={...fixture(),productSlug:null,offerMappings:[{pageSlug:entry.slug}],title:entry.title};
  assert.ok(quote(blank).url.endsWith('/p/'+entry.slug));
  blank.price.totalPrice.discountPrice=null;
  assert.equal(quote(blank),undefined);
  blank.price.totalPrice.discountPrice=0;
  assert.equal(quote(blank).priceType,'giveaway');
  blank.price.lineOffers=[];
  assert.equal(quote(blank),undefined);
  blank.price.totalPrice.originalPrice=0;
  assert.equal(quote(blank).priceType,'free_to_play');
});
test('rate limits pause retries without redating prior quotes or extending a sale',async t=>{
  let now=Date.now(),calls=0;
  t.mock.method(Date,'now',()=>now);
  const cache=createStoreCache(()=>'INR',async()=>{
    if(++calls>1)return new Response(null,{status:429});
    const row=fixture();
    row.price.lineOffers[0].appliedRules[0].endDate=new Date(now+800000).toISOString();
    return Response.json({data:{Catalog:{g0:{elements:[row]}}}});
  });
  await cache.refresh('IN',[entry]);
  const first=cache.get('IN',entry.slug);
  now+=730000;
  await cache.refresh('IN',[entry]);
  assert.equal(cache.get('IN',entry.slug),first);
  now+=71000;
  assert.equal(await cache.detail('IN',entry),undefined);
  assert.equal(calls,2);
});
