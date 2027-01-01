import {icon} from './navigation.mjs';

export const libraryShell=`<section class="gp-shell vault" id="gpVault" aria-label="My library" hidden>
  <header class="collection-hero">
    <div class="collection-stack" aria-hidden="true"></div>
    <div class="collection-copy">
      <span class="collection-tag">${icon('library',18)} Saved on this device</span>
      <h1>My library</h1>
      <p id="vaultSummary" aria-live="polite"></p>
    </div>
  </header>
  <div class="vault-switch" role="group" aria-label="Library views">
    ${[['saved','bookmark','Saved games'],['sale','deals','On sale'],['alerts','bell','Price alerts']].map(([key,id,label])=>
      '<button data-vault="'+key+'" type="button" aria-pressed="'+(key==='saved')+'">'+icon(id,18)+label+' <b>0</b></button>').join('')}
  </div>
  <div id="vaultAlerts" hidden></div>
</section>`;

// The library and price targets continue to use the original browser storage.
// Never include personal data in the cacheable HTML or send it to a store.
export const libraryClient=String.raw`
var libraryMode='saved';
function bindLibrary(){
  var root=document.getElementById('gpVault');
  if(!root)return;
  root.addEventListener('click',function(event){
    var tab=event.target.closest('[data-vault]');
    if(tab){
      libraryMode=tab.dataset.vault;
      resetFilters();
      dom.searchInput.value=gridQuery='';
      redraw(true);
      return;
    }
    var edit=event.target.closest('[data-target-game]');
    if(edit)openGamePopup(byId.get(edit.dataset.targetGame),true,'alert');
  });
}
function paintLibrary(){
  var root=document.getElementById('gpVault');
  if(!root)return;
  root.hidden=!state.showingLibrary;
  var catalogue=root.parentElement.querySelector('.gp-catalogue');
  if(root.hidden){catalogue.hidden=false;return}
  var saved=state.library.map(function(id){return byId.get(id)}).filter(Boolean);
  var sale=saved.filter(function(game){
    return !!dealOffer(computeOffers(game).digital,'','',true);
  });
  var reg=getRegion(),hits=0;
  var alerts=state.alerts.map(function(a){
    var game=byId.get(a.gameId);
    var best=game?watchOffer(a,computeOffers(game).digital):null;
    var status=alertState(a,reg,best);
    if(status==='reached')hits++;
    return {a:a,game:game,best:best,status:status};
  });
  var counts={saved:saved.length,sale:sale.length,alerts:alerts.length};
  root.querySelectorAll('[data-vault]').forEach(function(button){
    button.setAttribute('aria-pressed',String(libraryMode===button.dataset.vault));
    button.querySelector('b').textContent=counts[button.dataset.vault];
  });
  var summary=document.getElementById('vaultSummary');
  var text=hits?hits+' price target'+(hits===1?'':'s')+' reached in '+reg.currency:
    sale.length?sale.length+' saved game'+(sale.length===1?' is':'s are')+' on sale in '+reg.currency:
    saved.length?'Track the games you want and set a price to watch.':'Bookmark games to track them here.';
  if(summary.textContent!==text)summary.textContent=text;
  var art=root.querySelector('.collection-stack');
  var picks=Array.from(new Set(saved.concat(alerts.map(function(r){return r.game}).filter(Boolean)))).slice(0,3);
  var signature=picks.map(function(g){return g.id}).join(',');
  if(art.dataset.picks!==signature){
    art.dataset.picks=signature;
    art.innerHTML=picks.map(function(g){
      return '<img alt="" src="'+esc(g.artworkUrl)+'" data-appid="'+esc(g.steamAppId||'')+'" data-title="'+esc(g.title)+'" onerror="window.__gpImgFallback(this)">';
    }).join('');
  }
  var area=document.getElementById('vaultAlerts');
  area.hidden=libraryMode!=='alerts';
  catalogue.hidden=!area.hidden;
  if(area.hidden)return;
  // This view already shows which targets were reached. Don't cover its actions.
  document.getElementById('gpNotice').textContent='';
  var query=searchKey(gridQuery);
  var cards=alerts.filter(function(r){return !query||searchKey(r.a.title).includes(query)});
  cards.sort(function(a,b){return Number(b.status==='reached')-Number(a.status==='reached')});
  var html=cards.map(function(row){
    var a=row.a, game=row.game, best=row.best;
    var other=row.status==='other', waiting=row.status==='waiting';
    var hit=row.status==='reached';
    var target=other?a.currency+' '+a.target:formatMoney(a.target,reg);
    var href='/games/'+encodeURIComponent(game?.slug||a.slug)+'?country='+encodeURIComponent(a.country||reg.code);
    var current=other?'Watching in '+(a.country||a.currency):waiting?'Awaiting a verified price':formatMoney(best.price,reg)+' on '+best.store;
    var gap=other||waiting?'':hit?'Target reached':formatMoney(best.price-a.target,reg)+' above target';
    return '<section class="watch-card'+(hit?' reached':'')+'">'+
      (game?'<img loading="lazy" alt="" src="'+esc(game.artworkUrl)+'" data-appid="'+esc(game.steamAppId||'')+'" data-title="'+esc(game.title)+'" onerror="window.__gpImgFallback(this)">':'')+
      '<div><a href="'+href+'">'+esc(a.title)+'</a><small>'+esc(watchLabel(a.stores)+' · '+current)+'</small></div>'+
      '<div><strong>Target '+esc(target)+'</strong><small>'+esc(gap)+'</small></div>'+
      '<div class="watch-actions">'+(game&&!other?'<button type="button" data-target-game="'+esc(game.id)+'">Edit alert</button>':'')+
      '<button type="button" aria-label="Remove alert for '+esc(a.title)+'" data-del-alert="'+esc(a.id)+'">'+gpIcon('close',17)+'</button></div></section>';
  }).join('');
  if(!html)html='<p class="vault-empty">'+(query?'No price alerts match your search.':'No alerts yet. Open any game and choose Set alert to track a price.')+'</p>';
  if(area.lastHTML!==html){area.innerHTML=html;area.lastHTML=html}
}
`;
