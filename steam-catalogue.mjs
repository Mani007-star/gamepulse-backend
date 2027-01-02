// Keep observations across 15-minute Worker polls. Starting the next refresh
// and deciding whether an individual price is still safe are separate decisions.
const minute=60_000;
const refreshAfter=12*minute;
const groupSize=80;
const concurrency=4;

function validThrough(record){
  const restriction=record.restriction;
  if(restriction)return Date.parse(restriction.verifiedAt)+60*minute;
  const value=record.success?record.data?.price_overview:record.alternative;
  const observed=record.success?record.checked:record.alternative?.verifiedAt;
  return Math.min(Date.parse(observed)+360*minute,value?.expiresAt?Date.parse(value.expiresAt):Infinity);
}

// Limit concurrent batches across countries, including simultaneous cold starts.
function pool(){
  const waiting=[];
  let active=0;
  return async run=>{
    if(active>=concurrency)await new Promise(resolve=>waiting.push(resolve));
    else active++;
    try{return await run();}
    finally{
      const next=waiting.shift();
      if(next)next();
      else active--;
    }
  };
}

export function createSteamCatalogue(appIds,loadBatch){
  const ids=[...new Set(appIds)];
  const markets=new Map(),run=pool();
  function market(country){
    if(!markets.has(country))markets.set(country,{
      rows:new Map(),dirty:new Set(),next:0,loading:null,stats:null
    });
    return markets.get(country);
  }
  function invalidate(id){
    for(const state of markets.values())state.dirty.add(id);
  }

  function refresh(country){
    const state=market(country),now=Date.now();
    if(state.loading)return state.loading;
    if(now<state.next&&(!state.dirty.size||now-state.started<minute))return Promise.resolve();
    const pending=[],soon=[],rest=[];
    for(const id of ids){
      const row=state.rows.get(id);
      if(!row||row.until<=now||state.dirty.has(id))pending.push(id);
      else if(row.until<=now+30*minute)soon.push(id);
      else rest.push(id);
    }
    const order=pending.concat(soon,rest);
    state.dirty.clear();
    state.started=now;
    state.next=now+refreshAfter;
    const stats=state.stats={startedAt:new Date(now).toISOString(),finishedAt:null,
      batches:Math.ceil(ids.length/groupSize),completed:0,empty:0,received:0};
    let cursor=0;
    async function consume(){
      while(cursor<order.length){
        const group=order.slice(cursor,cursor+groupSize);
        cursor+=groupSize;
        await run(async()=>{
          const checked=new Date(Date.now()).toISOString();
          let received=0;
          try{
            const result=await loadBatch(group,country);
            // Publish each finished group even if the HTTP response went out
            // earlier. A timeout in another group cannot erase a good quote.
            for(const id of group){
              const record=result?.[id];
              if(!record?.success&&!record?.restriction&&!record?.alternative)continue;
              const value={...record,checked:record.checked||checked};
              const until=validThrough(value);
              if(!(until>Date.now()))continue;
              const observed=Date.parse(value.restriction?.verifiedAt||
                (value.success?value.checked:value.alternative.verifiedAt));
              if(!(observed<=Date.now()+60_000)||state.rows.get(id)?.observed>observed)continue;
              state.rows.set(id,{value,observed,until});
              received++;
            }
          }catch{stats.failed=(stats.failed||0)+1;}
          stats.completed++;
          stats.received+=received;
          if(!received)stats.empty++;
        });
      }
    }
    state.loading=Promise.all(Array.from({length:concurrency},consume)).finally(()=>{
      state.loading=null;
      stats.finishedAt=new Date(Date.now()).toISOString();
      if(stats.received<ids.length*0.85)state.next=Date.now()+minute;
    });
    return state.loading;
  }

  function snapshot(country){
    const state=market(country),data={},now=Date.now();
    let prices=0,retained=0;
    for(const [id,row] of state.rows){
      if(!(row.until>now)){state.rows.delete(id);continue;}
      data[id]=row.value;
      if(row.value.success){
        prices++;
        if(row.observed<state.started)retained++;
      }
    }
    return {data,stats:{...state.stats,loading:!!state.loading,prices,retained}};
  }
  return {refresh,snapshot,invalidate};
}
