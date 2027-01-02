import {readStore, batchSize, storeError} from '../epic-pricing.mjs';
import {browseURL, steamPrice, steamAlternative, steamRestriction, steamRetryAt} from '../steam-pricing.mjs';

export async function steamRecovery(games,region,request=fetch){
  const ids=games.map(g=>g.steamAppId);
  if(!ids.length)return {};
  const response=await request(browseURL(ids,region.code),{signal:AbortSignal.timeout(3500)});
  if(!response.ok)throw Object.assign(Error('Steam lookup failed'),{status:response.status,retryAt:steamRetryAt(response)});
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

// One 40-game call per quarter hour covers at most 960 games in six
// hours. Use a second call for larger catalogues, and a third only when
// there are many gaps or imminent deadlines. Always rotate some slots.
function steamQueue(eligible,map,now,previous,info){
  // Separate cursors stop permanently missing titles from taking the same
  // priority slots while the ordinary refresh moves through other games.
  const missing=[],urgent=[],rolling=[];
  for(const [index,game] of eligible.entries()){
    const row=map[game.id];
    const offer=row?.steam||row?.steamAlternative||row?.steamRestriction;
    const age=now-Date.parse(offer?.verifiedAt);
    const deadline=offer?.expiresAt?Date.parse(offer.expiresAt):Infinity;
    if(!offer)missing.push(index);
    else if(age>=5*3600000||deadline<=now+30*60000)urgent.push(index);
    else if(age>=3600000)rolling.push(index);
  }
  info.missing=missing.length;
  info.urgent=urgent.length;
  info.directRestored=0;
  const limit=eligible.length<=800?40:missing.length+urgent.length>80?120:80;
  // Reserve a quarter for ordinary prices and a quarter for expiring
  // prices. Reassign spare slots to the backlog in the same request.
  const reserve=Math.min(rolling.length,limit/4);
  const gaps=Math.min(missing.length,limit-reserve-Math.min(urgent.length,limit/4));
  const expiring=Math.min(urgent.length,limit-reserve-gaps);
  const selected=[];
  function take(queue,count,cursor){
    const start=previous?.[cursor]??info.next;
    const first=Math.max(0,queue.findIndex(i=>i>=start));
    for(let i=0;i<Math.min(queue.length,count);i++){
      const index=queue[(first+i)%queue.length];
      selected.push({game:eligible[index],index,cursor});
    }
  }
  take(missing,gaps,'missingNext');
  take(urgent,expiring,'urgentNext');
  take(rolling,limit-gaps-expiring,'next');
  return selected;
}

export async function recoverMarket(catalog,map,region,previous,merge,request=fetch){
  const stats={};
  const now=Date.now();
  for(const store of ['steam','epic']){
    const eligible=catalog.filter(g=>store==='steam'?g.steamAppId:g.stores.includes('epic'));
    const start=previous?.[store]?.next||0;
    const info=stats[store]={requested:0,matched:0,next:start};
    let selected;
    if(store==='steam'){
      const prior=previous?.steam;
      info.missingNext=prior?.missingNext??start;
      info.urgentNext=prior?.urgentNext??start;
      selected=steamQueue(eligible,map,now,prior,info);
      if(Date.parse(previous?.steam?.retryAt)>now){
        info.retryAt=previous.steam.retryAt;
        info.error=previous.steam.error;
        continue;
      }
    }else{
      selected=eligible.slice(start).concat(eligible.slice(0,start)).filter(g=>{
        const offer=map[g.id]?.epic;
        return !offer||now-Date.parse(offer.verifiedAt)>=3600000;
      }).slice(0,batchSize*4);
    }
    const size=store==='steam'?40:batchSize;
    for(let i=0;i<selected.length;i+=size){
      const batch=selected.slice(i,i+size);
      let group=batch;
      if(store==='steam'){
        // Advance only attempted batches, including a rate-limited attempt.
        for(const {cursor,index} of batch)info[cursor]=(index+1)%eligible.length;
        group=batch.map(item=>item.game);
        if(!batch.some(item=>item.cursor==='next'))info.next=(batch.at(-1).index+1)%eligible.length;
      }else info.next=(eligible.indexOf(group.at(-1))+1)%eligible.length;
      info.requested+=group.length;
      try{
        const steam=store==='steam'?await steamRecovery(group,region,request):{};
        const epic=store==='epic'?await readStore(group,region.code,region.currency,request,(g,epicRestriction)=>{
          map[g.id]=merge(g,region,map[g.id],{epicRestriction});
        }):[];
        for(const g of group){
          const quote=epic.find(o=>o.epicSlug===g.slug);
          const row=quote?{epic:quote}:steam[g.steamAppId];
          if(!row)continue;
          const prior=map[g.id]?.[store];
          map[g.id]=merge(g,region,map[g.id],row);
          const accepted=map[g.id][store];
          if(accepted&&row[store]&&accepted.verifiedAt===row[store].verifiedAt){
            info.matched++;
            if(store==='steam'&&!prior)info.directRestored++;
          }
        }
      }catch(error){
        info.error=storeError(error);
        if(store==='steam'){
          if(error.retryAt)info.retryAt=new Date(error.retryAt).toISOString();
          break;
        }
        if(error.status===429||error.status===403)break;
      }
    }
  }
  return stats;
}
