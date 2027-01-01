import {epicListings,indiaProducts} from './epic-listings.mjs';

// Read the store's regional base-game offers. Aliases let each title succeed independently.
const fields = 'id title status effectiveDate expiryDate isCodeRedemptionOnly offerType productSlug offerMappings{pageSlug} categories{path} price(country:$country){totalPrice{discountPrice originalPrice currencyCode currencyInfo{decimals}} lineOffers{appliedRules{endDate}}}';
// Shorter searches work around punctuation and storefront naming differences.
// They only affect search terms. The returned offer still needs an exact match.
const searchTerms = new Map([
  ['Slay the Princess — The Pristine Cut','Slay the Princess'],
  ['Just Cause 4 Reloaded','Just Cause 4'],
  ['The Crew Motorfest','Motorfest'],
  ['FOR HONOR','For Honor Standard'],
  ['Dying Light 2 Stay Human - Reloaded Edition','Dying Light 2'],
  ['Dragon Age™: Origins - Ultimate Edition','Dragon Age Origins'],
  ['Titanfall® 2: Ultimate Edition','Titanfall 2'],
  ['Sid Meier’s Civilization VII','Civilization VII'],
  ['Assassin’s Creed Valhalla','Valhalla'],
  ['Pixel Gun 3D: PC Edition','Pixel Gun 3D']
]);
export const batchSize = 6;
export function storeURL(entries, country) {
  const searches = entries.map(({title},i) =>
    'g'+i+':searchStore(country:$country,keywords:'+JSON.stringify(searchTerms.get(title)||title)+',locale:"en-US",count:12){elements{'+fields+'}}');
  const url = new URL('https://store.epicgames.com/graphql');
  url.searchParams.set('query','query Games($country:String!){Catalog{'+searches.join(' ')+'}}');
  url.searchParams.set('variables',JSON.stringify({country}));
  return url;
}

export function titleKey(title) {
  return String(title||'').replace(/[™®©]/g,'').normalize('NFKC').toLowerCase()
    .replace(/['’]/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/ standard edition$/,'');
}

export function storeQuote(entry, elements, country, currency, now=Date.now()) {
  if (!Array.isArray(elements)) return;
  const matches = elements.filter(g => {
    // Even ACTIVE, priced listings can be restricted to redeeming a code.
    // effectiveDate is the start of the offer, not the game's release date.
    if (g?.status !== 'ACTIVE' || g.isCodeRedemptionOnly !== false ||
        !(Date.parse(g.effectiveDate) <= now) ||
        (g.expiryDate != null && !(Date.parse(g.expiryDate) > now))) return false;
    const pinned=entry.offerId || (country==='IN' && indiaProducts.get(entry.slug));
    if (pinned && g.id!==pinned) return false;
    const redsec=g?.id==='c7507db7d1fb436ca02c4d9e0e6ab4ea' && entry.title==='Battlefield REDSEC';
    const exactEdition=g?.offerType==='EDITION' && (redsec || / edition$/i.test(entry.title)) &&
      titleKey(g.title)===titleKey(entry.title);
    if (!g?.id || !(g.offerType==='BASE_GAME'||exactEdition) || !g.categories?.some(c=>c.path==='games') ||
        g.categories.some(c=>/addons|dlc|demo|bundle|trial/i.test(c.path))) return false;
    if(entry.slug==='slay-the-princess-the-pristine-cut'||entry.slug==='just-cause-4-reloaded'){
      // Product pages confirm the exact edition even when Epic shortens its search title.
      const listing=epicListings.get(entry.slug);
      const page=(g.offerMappings?.[0]?.pageSlug||g.productSlug||'').replace(/\/home$/,'');
      return g.id===listing.offerId && page===listing.page &&
        [listing.title,entry.title].some(t=>titleKey(g.title)===titleKey(t));
    }
    if(entry.slug==='for-honor'||entry.slug==='the-crew-motorfest'){
      const listing=epicListings.get(entry.slug);
      return g.id===listing.offerId && titleKey(g.title)===titleKey(listing.title);
    }
    // Epic renamed this base offer. Never strip edition suffixes across unrelated games.
    if (entry.steamAppId==='292030' && g.id==='9064fdd49de04718abe631788ad5a759' &&
        g.productSlug==='the-witcher-3-wild-hunt') return true;
    if (entry.title==='Pixel Gun 3D: PC Edition' && g.id==='a0bb625475844bc9b9ca318f68c09173') return true;
    if (entry.title==='Space Marine 2' && g.id==='6c6687926a9d47d7a56e53500ca406df') return true;
    const key=title=>titleKey(title).replace(/ /g,'');
    return key(g.title) && key(g.title)===key(entry.title);
  });
  if (matches.length!==1) return;
  const g=matches[0], total=g.price?.totalPrice;
  const slug=(g.offerMappings?.[0]?.pageSlug||g.productSlug)?.replace(/\/home$/,'').replace('/','--');
  if (entry.offerId && slug!==entry.page) return;
  if ((slug && !/^[\w-]+$/.test(slug)) || total?.currencyCode!==currency) return;
  const {discountPrice:amount,originalPrice:list}=total;
  const digits=total.currencyInfo?.decimals;
  if (![amount,list,digits].every(Number.isSafeInteger) || digits<0 || digits>3 ||
      amount<0 || list<amount) return;
  const ends=(g.price.lineOffers||[]).flatMap(line=>line.appliedRules||[])
    .map(rule=>rule.endDate).filter(Boolean).map(Date.parse);
  if (amount<list && (!ends.length || ends.some(t=>!(t>now)))) return;
  const offerEnd = g.expiryDate == null ? Infinity : Date.parse(g.expiryDate);
  const expires = amount < list ? Math.min(offerEnd, ...ends) : offerEnd;
  const verifiedAt=new Date(now).toISOString();
  return {
    live:true, verified:true, liveDirect:true, epicPurchaseVerified:true, isStandaloneBaseGame:true, priceStatus:'live',
    epicSlug:entry.slug, productId:g.id, title:entry.title, storeTitle:g.title, country, currency,
    url:slug?'https://store.epicgames.com/en-US/p/'+slug:
      'https://store.epicgames.com/en-US/browse?q='+encodeURIComponent(g.title), price:amount/10**digits, regular:list/10**digits,
    cut:list?Math.round(100*(list-amount)/list):0, verifiedAt, fetchedAt:verifiedAt,
    expiresAt:Number.isFinite(expires)?new Date(expires).toISOString():null,
    priceType:amount===0?(list?'giveaway':'free_to_play'):amount<list?'discounted':'standard',
    format:'Digital',condition:'New'
  };
}

export function reviewedProductId(slug,country){
  return (country==='IN'&&indiaProducts.get(slug))||epicListings.get(slug)?.offerId;
}

export async function readStore(entries,country,currency,request=fetch,onRejected=()=>{}) {
  const response=await request(storeURL(entries,country),{signal:AbortSignal.timeout(4500)});
  if(!response.ok) throw Object.assign(new Error('Epic store request failed'),{status:response.status});
  const catalog=(await response.json()).data?.Catalog;
  if(!catalog)throw Error('Missing store results');
  return entries.map((entry,i)=>{
    const elements=catalog['g'+i]?.elements;
    const quote=storeQuote(entry,elements,country,currency);
    // A rejected exact product must not be resurrected by a backup list price.
    const productId=entry.offerId||reviewedProductId(entry.slug,country);
    const item=productId&&Array.isArray(elements)&&elements.find(o=>o?.id===productId);
    // A timeout, empty search or missing regional price is not a rejection.
    if(!quote && item && (entry.offerId || item.isCodeRedemptionOnly===true ||
      (item.status && item.status!=='ACTIVE') || Date.parse(item.effectiveDate)>Date.now() ||
      Date.parse(item.expiryDate)<=Date.now() || ['DLC','ADD_ON','DEMO'].includes(item.offerType)))
      onRejected(entry,{country,epicSlug:entry.slug,productId,verifiedAt:new Date().toISOString()});
    return quote;
  }).filter(Boolean);
}

// Each successful response is published immediately. Never advance a timestamp on failure.
export function createStoreCache(getCurrency, request=fetch) {
  const markets=new Map(), flights=new Map(), nextRun=new Map();
  const results=new Map(), rejected=new Map();
  let pausedUntil=0;
  function get(country,slug) {
    const row=markets.get(country)?.get(slug);
    if(row && Date.now()-Date.parse(row.verifiedAt)<900000 &&
       (!row.expiresAt||Date.parse(row.expiresAt)>Date.now()))return row;
  }
  async function load(country,entries) {
    if(Date.now()<pausedUntil)return;
    const currency=getCurrency(country);
    if(!currency)return;
    try {
      const rows=await readStore(entries,country,currency,request,(entry,report)=>{
        markets.get(country)?.delete(entry.slug);
        rejected.set(country+':'+entry.slug,report);
      });
      if(!markets.has(country))markets.set(country,new Map());
      for(const row of rows){
        rejected.delete(country+':'+row.epicSlug);
        markets.get(country).set(row.epicSlug,row);
      }
      results.set(country,{time:new Date().toISOString(),requested:entries.length,matched:rows.length});
      return rows.length;
    } catch(error) {
      results.set(country,{time:new Date().toISOString(),requested:entries.length,error:storeError(error)});
      if(error.status===403||error.status===429)pausedUntil=Date.now()+300000;
    }
  }
  function once(key,work) {
    if(!flights.has(key))flights.set(key,work().finally(()=>flights.delete(key)));
    return flights.get(key);
  }
  async function detail(country,entry) {
    const key=country+':'+entry.slug;
    if(!get(country,entry.slug) && (flights.has(key)||Date.now()>=(nextRun.get(key)||0))){
      nextRun.set(key,Date.now()+60000);
      await once(key,()=>load(country,[entry]));
    }
    return get(country,entry.slug);
  }
  function refresh(country,entries) {
    return once(country,async()=>{
      if(Date.now()<(nextRun.get(country)||0))return;
      const missing=entries.filter(e=>{
        const row=get(country,e.slug);
        return !row||Date.now()-Date.parse(row.verifiedAt)>=720000;
      });
      for(let i=0;i<missing.length && Date.now()>=pausedUntil;i+=batchSize){
        await load(country,missing.slice(i,i+batchSize));
      }
      nextRun.set(country,Date.now()+180000);
    });
  }
  function restriction(country,slug){
    const report=rejected.get(country+':'+slug);
    if(report&&Date.now()-Date.parse(report.verifiedAt)<900000)return report;
  }
  return {get,detail,refresh,restriction,rejected:(country,slug)=>!!restriction(country,slug),diagnostics:country=>results.get(country)||null};
}

export function storeError(error){
  if(Number.isInteger(error?.status))return 'HTTP_'+error.status;
  if(['TimeoutError','AbortError'].includes(error?.name))return 'timeout';
  if(error instanceof SyntaxError)return 'invalid_json';
  if(error?.message==='Missing store results')return 'missing_catalog';
  const code=error?.cause?.code;
  return ['ENOTFOUND','EAI_AGAIN','ECONNRESET','ECONNREFUSED','ETIMEDOUT'].includes(code)?code:'request_failed';
}
