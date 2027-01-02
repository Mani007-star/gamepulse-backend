import {inspectEpicDeal} from './epic-backup.mjs';

const lifetime=6*3600000;
// Leave room for jitter between 15-minute scheduled runs.
const refreshAfter=12*60000;
const deadline=row=>Math.min(Date.parse(row.verifiedAt)+lifetime,row.end||Infinity);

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
    const rows=offers(country);
    const expiringWithinHour=rows.filter(row=>deadline(row)<=now()+3600000).length;
    return {...state?.report,loading:!!state?.task,regionalPrices:rows.length,expiringWithinHour,
      lastSuccess:state?.lastSuccess,
      retryAt:pause>now()?new Date(pause).toISOString():undefined};
  }
  async function run(country,state){
    const report=state.report={startedAt:new Date(now()).toISOString(),batches:0,failed:0,updated:0,
      renewed:0,added:0,reasons:{},examples:[]};
    function reject(reason,id,game){
      report.reasons[reason]=(report.reasons[reason]||0)+1;
      if(report.examples.length<5&&!report.examples.some(item=>item.reason===reason)){
        report.examples.push({reason,id,title:game.name?.slice(0,90),renewal:state.rows.has(id)});
      }
    }
    try{
      const {records,incomplete}=await identifiers();
      report.partialLookup=incomplete;
      if(!records.length){report.error=pausedUntil()>now()?'rate_limited':'no_ids';return;}
      offers(country);
      // Renew before discovery, with the nearest price or sale deadline first.
      const renew=[],discover=[],time=now();
      for(const record of records){
        const row=state.rows.get(record[0]);
        if(!row)discover.push(record);
        else if(time-Date.parse(row.verifiedAt)>=refreshAfter)renew.push(record);
      }
      renew.sort(([a],[b])=>deadline(state.rows.get(a))-deadline(state.rows.get(b)));
      report.renewalDue=renew.length;
      report.discoveryDue=discover.length;
      const due=renew.concat(discover);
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
        const returned=new Map();
        for(const row of results){
          if(!batch.has(row?.id)){
            report.unexpected=(report.unexpected||0)+1;
            continue;
          }
          returned.set(row.id,returned.has(row.id)?null:row);
        }
        for(const [id,game] of batch){
          const row=returned.get(id);
          if(!row){reject(row===null?'duplicate_id':'missing_id',id,game);continue;}
          const {deal,reason}=inspectEpicDeal(row,currency(country),now());
          if(!deal){reject(reason,id,game);continue;}
          const url=page(game.slug)||deal.url;
          if(!/^https:\/\/(?:[\w-]+\.)*(?:isthereanydeal\.com|epicgames\.com|itad\.link)\//i.test(url)){
            reject('invalid_url',id,game);
            continue;
          }
          if(state.rows.has(id))report.renewed++;
          else report.added++;
          state.rows.set(row.id,{...game,url,price:deal.price,cut:Number(deal.cut)||0,
            end:Date.parse(deal.expiry)||0,gid:row.id,regular:deal.regular?.amount??deal.price.amount,
            verifiedAt:new Date(now()).toISOString()});
          state.lastSuccess=state.rows.get(id).verifiedAt;
          report.updated++;
        }
      }
      if(!report.error){
        if(renew.length&&!report.renewed)report.error='no_valid_offers';
        else if(!state.rows.size&&due.length)report.error='no_valid_offers';
        else if(report.renewed<renew.length)report.outcome='partial_renewal';
        else if(report.updated)report.outcome='updated';
        else if(!due.length)report.outcome='current';
        else if(report.reasons.missing_id===due.length)report.outcome='discovery_empty_response';
        else if(Object.keys(report.reasons).every(key=>['missing_id','no_deals'].includes(key))&&!report.unexpected)
          report.outcome='no_new_listings';
        else report.outcome='discovery_rejected';
      }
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
