import test from 'node:test';
import assert from 'node:assert/strict';
import {indiaEpicEdition,indiaProducts,epicListings} from '../epic-listings.mjs';
import {createStoreCache,storeQuote,storeURL} from '../epic-pricing.mjs';

const item=(id,title,productSlug)=>({
  id,title,productSlug,status:'ACTIVE',isCodeRedemptionOnly:false,
  effectiveDate:'2020-01-01',offerType:'BASE_GAME',categories:[{path:'games'}],
  price:{totalPrice:{originalPrice:1500,discountPrice:1500,currencyCode:'INR',currencyInfo:{decimals:2}}}
});
const quote=(e,items)=>storeQuote(e,items,'IN','INR');

test('reviewed product IDs disambiguate regional duplicates only in India',()=>{
  for(const [slug,id] of indiaProducts){
    const entry={slug,title:'Example'};
    const game=item(id,entry.title,slug);
    const duplicate={...game,id:'other'};
    assert.equal(quote(entry,[duplicate,game]).productId,id);
    assert.equal(quote(entry,[duplicate]),undefined);
    assert.equal(storeQuote(entry,[duplicate,game],'US','INR'),undefined);
    assert.equal(quote(entry,[{...game,isCodeRedemptionOnly:true}]),undefined);
  }
});

test('short searches must still return the reviewed offer and the correct title',()=>{
  for(const slug of ['for-honor','the-crew-motorfest']){
    const reviewed=epicListings.get(slug);
    const entry={slug,title:slug==='for-honor'?'FOR HONOR':'The Crew Motorfest'};
    const result=item(reviewed.offerId,reviewed.title,reviewed.page);
    assert.equal(quote(entry,[result]).url,reviewed.url);
    assert.equal(quote(entry,[{...result,id:'wrong'}]),undefined);
    assert.equal(quote(entry,[{...result,title:'Other game'}]),undefined);
    if(slug==='the-crew-motorfest')assert.match(storeURL([entry],'IN').searchParams.get('query'),/keywords:"Motorfest"/);
  }
});

test('only the exact active alternative and page qualify for each game',()=>{
  for(const slug of ['titanfall-2','dying-light-2-stay-human','dragon-age-origins']){
    const e=indiaEpicEdition(slug);
    const result=item(e.offerId,e.title,e.page);
    assert.equal(quote(e,[result]).url,e.url);
    for(const changed of [{productSlug:'wrong'},{id:'wrong'},{title:'Other'},{isCodeRedemptionOnly:true},
      {effectiveDate:'2099-01-01'},{expiryDate:'2020-01-02'}]){
      assert.equal(quote(e,[{...result,...changed}]),undefined);
    }
  }
});

test('explicit store rejection is distinguishable from a failed request for an edition',async()=>{
  const e=indiaEpicEdition('titanfall-2');
  const result={...item(e.offerId,e.title,e.page),isCodeRedemptionOnly:true};
  for(const ok of [true,false]){
    const cache=createStoreCache(()=>'INR',async()=>ok?
      Response.json({data:{Catalog:{g0:{elements:[result]}}}}):new Response(null,{status:403}));
    assert.equal(await cache.detail('IN',e),undefined);
    assert.equal(cache.rejected('IN',e.slug),ok);
    assert.equal(cache.rejected('US',e.slug),false);
  }
});
