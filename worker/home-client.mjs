// Embedded in the existing page client. Keep the initial cards interactive
// during both requests. An early search must be repeated on the full index.
export const homeClient=String.raw`
var registryTask,homePending=false,homeFailed=false;
async function readPublicJson(path){
  var controller=new AbortController();
  var timer=setTimeout(function(){controller.abort()},10000);
  try{
    var response=await fetch(path,{signal:controller.signal});
    if(!response.ok)throw Error('Catalogue temporarily unavailable');
    var data=await response.json();
    if(data.build!==BUILD_VER)throw Error('Catalogue version changed');
    return data;
  }finally{clearTimeout(timer)}
}

async function loadRegistry(){
  if(byId.size===boot.gridIds.length)return;
  if(!registryTask){
    registryTask=readPublicJson(boot.registry).catch(function(){
      return readPublicJson('/edge-api/registry');
    }).then(function(data){
      var items=data.catalog;
      var ids=new Set(items.map(function(g){return g.id}));
      if(items.length!==boot.gridIds.length||!boot.gridIds.every(function(id){return ids.has(id)}))
        throw Error('Incomplete catalogue');
      items.forEach(function(g){
        if(byId.has(g.id))return;
        CATALOG_LIST.push(g);
        byId.set(g.id,g);
        bySlug.set(g.slug,g);
      });
      index.clear();
      redraw(false);
    }).finally(function(){registryTask=null});
  }
  await registryTask;
}

function homeProgress(){
  if(!boot.registry||!more)return;
  var status=document.getElementById('gridStatus');
  var retry=document.getElementById('retryCatalogue');
  if(retry)retry.hidden=!homeFailed;
  if(homeFailed){
    status.textContent=byId.size<boot.gridIds.length?'Some games could not load.':'Some prices could not load.';
  }else if(homePending){
    status.textContent=byId.size<boot.gridIds.length?'Loading more games…':'Updating store prices…';
  }
}

function applyGrid(data,reg){
  var compact=data.gridPrices;
  for(var id of Object.keys(compact)){
    // Do not replace a newer price from a game popup that finished first.
    if(state.liveCache[id+':'+reg.code]&&byId.has(id)){
      applyOffers(byId.get(id),reg,unpackPrices(byId.get(id),reg,compact[id]));
      delete compact[id];
    }
  }
  grids.set(reg.code,compact);
  if(reg.code===boot.regionCode)boot.gridPrices=compact;
  for(var id of Object.keys(data.ssrLiveMap)){
    if(byId.has(id))applyOffers(byId.get(id),reg,data.ssrLiveMap[id]);
  }
}

async function hydrateHome(reg,generation,attempt){
  homePending=true;
  homeFailed=false;
  homeProgress();
  var results=await Promise.allSettled([loadRegistry(),readPublicJson('/edge-api/grid?country='+reg.code)]);
  if(generation!==priceGeneration||state.regionCode!==reg.code)return;
  var data=results[1].value;
  // Missing individual listings are normal. An entirely empty response
  // means neither a regional snapshot nor a fresh feed could be read.
  var failed=results[0].status==='rejected'||data?.country!==reg.code||
    !data.gridPrices||!data.ssrLiveMap||(!Object.keys(data.gridPrices).length&&!Object.keys(data.ssrLiveMap).length);
  if(failed&&attempt<1){
    priceRetryTimer=setTimeout(function(){
      if(generation===priceGeneration)return hydrateHome(reg,generation,attempt+1);
    },3000);
    return;
  }
  homePending=false;
  homeFailed=failed;
  if(!failed)applyGrid(data,reg);
  redraw(false);
  if(!failed&&state.activeGame&&!dom.modal.classList.contains('hidden'))renderModalBody(state.activeGame,true);
}
`;
