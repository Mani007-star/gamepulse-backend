import {readStore, batchSize, storeError} from '../epic-pricing.mjs';
import {browseURL, steamPrice, steamAlternative, steamRestriction} from '../steam-pricing.mjs';

export async function steamRecovery(games,region,request=fetch){
  const ids=games.map(g=>g.steamAppId);
  if(!ids.length)return {};
  const response=await request(browseURL(ids,region.code),{signal:AbortSignal.timeout(3500)});
  if(!response.ok)throw Object.assign(Error('Steam lookup failed'),{status:response.status});
  const items=(await response.json()).response?.store_items;
  if(!Array.isArray(items))throw Error('Missing store results');
  const result={};
  for(const item of items){
    const id=String(item?.id);
    if(!ids.includes(id))continue;
    const restriction=steamRestriction(item,id,region.code,new Date().toISOString());
    if(restriction){result[id]={steamRestriction:restriction};continue;}
    const price=steamPrice(id,item,null,region.currency);
    const alternative=steamAlternative(id,item,region.currency);
    if(alternative)result[id]={steamAlternative:alternative};
    if(!price)continue;
    result[id]={steam:{productId:id,verified:true,verifiedAt:new Date().toISOString(),
      packageId:price.packageId,price:price.final/100,regular:price.initial/100,currency:region.currency,country:region.code,
      url:'https://store.steampowered.com/app/'+id+'/',expiresAt:price.expiresAt,
      priceType:price.free?'free_to_play':price.discount_percent?'discounted':'standard'}};
  }
  return result;
}

export function validAlternative(id,o,region){
  const expected=id==='1151640'?'bundle/45755':id==='17450'?'app/47810':null;
  const age=Date.now()-Date.parse(o?.verifiedAt);
  return expected && o?.url==='https://store.steampowered.com/'+expected+'/' &&
    o.currency===region.currency && Number.isFinite(o.price) && o.price>0 &&
    age>=-300000 && age<21600000 && (!o.expiresAt||Date.parse(o.expiresAt)>Date.now());
}

// Bound scheduled subrequests across markets. A rotating offset prevents a
// permanently missing listing from monopolizing the first batch.
export async function recoverMarket(catalog,map,region,previous,merge,request=fetch){
  const stats={};
  for(const store of ['steam','epic']){
    const eligible=catalog.filter(g=>store==='steam'?g.steamAppId:g.stores.includes('epic'));
    const start=previous?.[store]?.next||0;
    const limit=store==='steam'?40:batchSize*4;
    const pending=eligible.slice(start).concat(eligible.slice(0,start)).filter(g=>{
      const row=map[g.id];
      const offer=row?.[store]||(store==='steam'&&(row?.steamAlternative||row?.steamRestriction));
      return !offer||Date.now()-Date.parse(offer.verifiedAt)>=3600000;
    });
    // Leave room in the same single Steam call for missing visibility records.
    // Keep at least 30 rolling slots, even when hundreds of titles are new.
    const priority=store==='steam' && pending.length>limit ? pending.filter(g=>{
      const row=map[g.id];
      return !row?.steam&&!row?.steamAlternative&&!row?.steamRestriction;
    }).slice(0,10) : [];
    const selected=priority.concat(pending.filter(g=>!priority.includes(g))).slice(0,limit);
    const info=stats[store]={requested:0,matched:0,next:start};
    const size=store==='steam'?40:batchSize;
    for(let i=0;i<selected.length;i+=size){
      const group=selected.slice(i,i+size);
      info.requested+=group.length;
      info.next=(eligible.indexOf(group.at(-1))+1)%eligible.length;
      try{
        const steam=store==='steam'?await steamRecovery(group,region,request):{};
        const epic=store==='epic'?await readStore(group,region.code,region.currency,request,(g,epicRestriction)=>{
          map[g.id]=merge(g,region,map[g.id],{epicRestriction});
        }):[];
        for(const g of group){
          const quote=epic.find(o=>o.epicSlug===g.slug);
          const row=quote?{epic:quote}:steam[g.steamAppId];
          if(!row)continue;
          map[g.id]=merge(g,region,map[g.id],row);
          if(map[g.id][store])info.matched++;
        }
      }catch(error){
        info.error=storeError(error);
        if(error.status===429 || (store==='epic' && error.status===403))break;
      }
    }
  }
  return stats;
}
