import {publicEpicDeal} from './epic-backup.mjs';

const lifetime=6*3600000;
const refreshAfter=15*60000;

// Keep regional offers out of the shared per-product FIFO. Each successful
// batch is visible immediately, even if a later request fails or times out.
export function createEpicCatalogue({currency, lookup, prices, page, pausedUntil, now=Date.now}) {
  const markets=new Map();
  let index, pending;
  async function identifiers(){
    if(index?.until>now())return index;
    if(!pending)pending=lookup().then(({records,incomplete})=>{
      index={records,incomplete,until:now()+(incomplete||!records.length?180000:lifetime)};
      return index;
    }).finally(()=>{pending=null;});
    return pending;
  }
  function offers(country){
    const rows=markets.get(country)?.rows;
    if(!rows)return [];
    const time=now();
    for(const [id,row] of rows){
      if(time-Date.parse(row.verifiedAt)>=lifetime||row.end&&row.end<=time)rows.delete(id);
    }
    return [...rows.values()];
  }
  function status(country){
    const state=markets.get(country);
    const pause=pausedUntil();
    return {...state?.report,loading:!!state?.task,regionalPrices:offers(country).length,
      retryAt:pause>now()?new Date(pause).toISOString():undefined};
  }
  async function run(country,state){
    const report=state.report={startedAt:new Date(now()).toISOString(),batches:0,failed:0,updated:0};
    try{
      const {records,incomplete}=await identifiers();
      report.partialLookup=incomplete;
      if(!records.length){report.error=pausedUntil()>now()?'rate_limited':'no_ids';return;}
      offers(country);
      const due=records.filter(([id])=>{
        const row=state.rows.get(id);
        return !row||now()-Date.parse(row.verifiedAt)>=refreshAfter;
      });
      report.due=due.length;
      for(let i=0;i<due.length;i+=180){
        if(pausedUntil()>now()){report.error='rate_limited';break;}
        const batch=new Map(due.slice(i,i+180));
        report.batches++;
        const results=await prices(country,[...batch.keys()]).catch(()=>null);
        if(!Array.isArray(results)){
          report.failed++;
          report.error=pausedUntil()>now()?'rate_limited':'batch_failed';
          continue;
        }
        for(const row of results){
          const game=batch.get(row?.id);
          const deal=publicEpicDeal(row,currency(country),now());
          if(!game||!deal)continue;
          const url=page(game.slug)||deal.url;
          if(!/^https:\/\/(?:[\w-]+\.)*(?:isthereanydeal\.com|epicgames\.com|itad\.link)\//i.test(url))continue;
          state.rows.set(row.id,{...game,url,price:deal.price,cut:Number(deal.cut)||0,
            end:Date.parse(deal.expiry)||0,gid:row.id,regular:deal.regular?.amount??deal.price.amount,
            verifiedAt:new Date(now()).toISOString()});
          report.updated++;
        }
      }
      if(due.length&&!report.updated&&!report.error)report.error='no_valid_offers';
    }catch{report.error='refresh_failed';}
    finally{report.finishedAt=new Date(now()).toISOString();}
  }
  function refresh(country){
    if(!currency(country))return;
    if(!markets.has(country))markets.set(country,{rows:new Map(),next:0});
    const state=markets.get(country);
    if(state.task)return state.task;
    if(now()<state.next||now()<pausedUntil())return;
    state.next=now()+180000;
    state.task=run(country,state).finally(()=>{state.task=null;});
    return state.task;
  }
  return {offers,status,refresh};
}
