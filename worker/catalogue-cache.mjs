// The authoritative snapshot includes price history. Only the scheduled writer
// creates these two smaller views, and either can be missing during a rollout.
const viewKey=(kind,build,code)=>'gp9:'+kind+':'+build+':'+code;
const digital=['steam','epic','xbox','ps'];
const hour=3600000;
const maxAge=20*60000; // One 15-minute refresh plus a short propagation window.

// Bound the lifetime of a rendered page or pre-encoded response by every
// observation it contains, even a display-only alternative or a free offer.
export function validUntil(rows,limit){
  function include(offer,age){
    if(!offer)return;
    limit=Math.min(limit,Date.parse(offer.verifiedAt)+age);
    for(const end of [offer.expiresAt,offer.endDate,offer.saleEndsAt]){
      if(end)limit=Math.min(limit,Date.parse(end));
    }
  }
  for(const row of Object.values(rows)){
    for(const key of digital)include(row[key],6*hour);
    include(row.steamAlternative,6*hour);
    include(row.epicAlternative,6*hour);
    include(row.steamRestriction,hour);
    include(row.epicRestriction,15*60000);
    for(const offer of row.physical||[])include(offer,24*hour);
  }
  return Number.isFinite(limit)?limit:0;
}

// Pack only offers already checked by the Worker. Preserve the complete data
// for visible cards, exceptional editions and listings with physical copies.
export function packGrid(offers,shown){
  const gridPrices={},ssrLiveMap={};
  for(const [id,row] of Object.entries(offers)){
    if(shown.has(id)||row.steamRestriction||row.epicRestriction||row.steamAlternative||row.epicAlternative||row.physical?.length){
      ssrLiveMap[id]=row;
      continue;
    }
    const prices={};
    for(const k of digital){
      const o=row[k];
      if(!o?.verified)continue;
      const fields=[o.price,o.regular,o.cut,o.verifiedAt,o.expiresAt,o.priceType,k==='epic'?o.url:null,o.matchedSteamId,o.psPlatformVersion,o.productId,o.historyLow,o.epicSlug,o.trackedLow,o.paidLow,o.movement,o.epicPurchaseVerified];
      while(fields.length&&fields.at(-1)==null)fields.pop();
      prices[k]=fields;
    }
    if(Object.keys(prices).length)gridPrices[id]=prices;
  }
  return {gridPrices,ssrLiveMap};
}

export async function publishViews(kv,build,country,offers,shown,renderFront){
  const at=Date.now();
  const front={};
  for(const id of shown)if(offers[id])front[id]=offers[id];
  const views=[
    ['front',front,()=>({offers:front,html:renderFront?.(front)})],
    ['grid',offers,()=>packGrid(offers,shown)]
  ];
  // A failed optional write must never roll back price history or block the
  // other view. KV TTL is cleanup only. Readers enforce freshness.
  await Promise.all(views.map(async ([kind,rows,prepare])=>{
    try{
      const metadata={build,country,at,until:validUntil(rows,at+maxAge)};
      const payload=JSON.stringify({...metadata,...prepare()});
      await kv.put(viewKey(kind,build,country),payload,{expirationTtl:3600,metadata});
    }catch{console.warn('Could not publish regional view',country,kind);}
  }));
}

function recent(info,build,country){
  const age=Date.now()-info?.at;
  return info?.build===build&&info.country===country&&age>=0&&age<maxAge;
}

export async function readFront(kv,build,country){
  try{
    const view=await kv?.get(viewKey('front',build,country),'json');
    // An expired fragment can still supply individual rows for revalidation.
    if(recent(view,build,country)&&view.offers)return view;
  }catch{console.warn('Could not read homepage prices',country);}
  return null;
}

export async function readGrid(kv,build,country){
  if(!kv?.getWithMetadata)return null;
  try{
    // Forward the bytes without parsing history or serializing 1,500 rows.
    const {value,metadata}=await kv.getWithMetadata(viewKey('grid',build,country),'stream');
    if(value&&recent(metadata,build,country)&&metadata.until>Date.now())return value;
    if(value)await value.cancel();
  }catch{console.warn('Could not read catalogue prices',country);}
  return null;
}

// The Cache API has a different lifetime than the response sent to a visitor.
// Never share an authenticated page or let a cache hit reset an offer's age.
export function publicKey(request,url,ctx,build,kind,country){
  if(!ctx?.waitUntil||request.method!=='GET'||request.headers.has('Authorization')||
    request.headers.has('Cookie')||[...url.searchParams.keys()].some(key=>key!=='country'))return null;
  return new Request(url.origin+'/.gp-cache/'+build+'/'+kind+'/'+country);
}

export async function cachedView(key,marker){
  if(!key)return null;
  try{
    const hit=await caches.default.match(key);
    if(hit&&Number(hit.headers.get('X-GP-Until'))>Date.now()){
      const headers=new Headers(hit.headers);
      headers.set('Cache-Control','private, no-store');
      headers.set(marker,'hit');
      return new Response(hit.body,{headers});
    }
  }catch{ /* Render normally when the Cache API is unavailable. */ }
  return null;
}

export function saveView(ctx,key,body,headers,rows){
  if(!key)return false;
  const until=validUntil(rows,Date.now()+60_000);
  const ttl=Math.floor((until-Date.now())/1000);
  if(ttl<1)return false;
  const copy=new Response(body,{headers:{...headers,'Cache-Control':'public, max-age='+ttl,'X-GP-Until':String(until)}});
  ctx.waitUntil(Promise.resolve().then(()=>caches.default.put(key,copy)).catch(()=>{}));
  return true;
}
