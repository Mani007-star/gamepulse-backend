import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/worker.mjs';
import {releases} from '../worker/releases.mjs';
import {epicListings,epicReviewReason} from '../epic-listings.mjs';
import {storeQuote,storeURL,createStoreCache} from '../epic-pricing.mjs';
import {recoverMarket} from '../worker/store-recovery.mjs';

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
