import { icon, sortControl } from './navigation.mjs';
import { dealViews,dealClient } from './deal-views.mjs';
import { libraryClient } from './library.mjs';
import { watchClient } from './watch.mjs';
import { pricePanel } from './spotlight.mjs';

const filters=`<div class="gp-filters" role="group" aria-label="Filter games">
  <select aria-label="Collection" id="gpCollection"><option value="">All games</option><option value="added">Just added</option><option value="picks">Deal picks</option></select>
  <select aria-label="Store" id="gpStore"><option value="">All stores</option><option value="steam">Steam</option><option value="epic">Epic Games</option><option value="ps">PlayStation</option><option value="xbox">Xbox</option></select>
  <select aria-label="Genre" id="gpGenre"><option value="">All genres</option>${['Action','Adventure','RPG','Racing','Simulation','Strategy','Horror','Shooter','Puzzle','Open world','Multiplayer','Co-op'].map(g=>'<option value="'+g.toLowerCase()+'">'+g+'</option>').join('')}</select>
  <label class="gp-budget"><span id="gpCurrency"></span><input type="number" inputmode="decimal" aria-label="Maximum price" placeholder="Max price" id="gpMax" min="0" step="any"></label>
  <select aria-label="Discount" id="gpCut"><option value="">Any discount</option><option value="1">On sale</option><option value="25">25%+ off</option><option value="50">50%+ off</option><option value="75">75%+ off</option></select>
  <button type="button" id="gpLow" aria-pressed="false">Tracked lows</button>
  <button type="button" id="gpReset" data-reset hidden>Clear filters</button>
  <span id="gpCriteria" hidden>Deal picks are at a tracked low or at least 50% off with no lower paid price recorded for that store in your region.</span>
</div>`;

export function catalogueTools(size, region, deals=false) {
  return `${dealViews(icon)}<div class="gp-catalogue-bar">
    <h2 class="gp-trending">${icon('trending',27)}<span>${deals?'Browse deals':'Trending now'}</span></h2>
    <span class="gp-total" aria-live="polite">${size.toLocaleString('en-US')} games tracked</span>
    <div class="gp-quick" role="group" aria-label="Quick filters">
      <button type="button" data-quick="" aria-pressed="true">${deals?'All deals':'For you'}</button>
      <button type="button" data-quick="budget" aria-pressed="false"${['IN','US'].includes(region.code)?'':' hidden'}>${region.code==='IN'?'Under ₹500':'Under $10'}</button>
      ${deals?'<button type="button" data-quick="half" aria-pressed="false">50%+ off</button>':'<button type="button" data-quick="added" aria-pressed="false">Just added</button>'}
      <button type="button" data-quick="low" aria-pressed="false">Tracked lows</button>
    </div>
    <button type="button" id="gpFilterButton" aria-label="Filters and sorting" aria-controls="gpFilterOptions" aria-expanded="false">
      ${icon('filter',18)}<span>Filters</span>
    </button>
    <a id="gpViewAll"${deals?' hidden':''} href="/?view=all&country=${region.code}">View all ${icon('arrow',18)}</a>
  </div>
  <div id="gpFilterOptions" hidden>${sortControl}${filters}</div>`;
}

export const client=String.raw`
var gpIcon=${icon.toString()}, makePanel=${pricePanel.toString()};
var updateFeaturePrice=function(){};
${watchClient}
${dealClient}
${libraryClient}

function initShowcase(){
  var section=document.querySelector('.gp-feature');
  if(!section)return;
  var slides=JSON.parse(document.getElementById('gpSlides').textContent);
  var quiet=window.matchMedia('(prefers-reduced-motion: reduce)');
  var copy=section.querySelector('.gp-feature-copy'), image=section.querySelector('.gp-feature-art img');
  var pager=section.querySelector('.gp-pager'),active=0,previous={};
  // Avoid replacing a focused link while the catalogue refreshes in the background.
  function paint(node,key,html){
    if(previous[key]===html)return;
    previous[key]=html;
    var focus=node.contains(document.activeElement)?document.activeElement.getAttribute('href'):'';
    node.innerHTML=html;
    if(focus)Array.from(node.querySelectorAll('a')).find(function(a){return a.getAttribute('href')===focus})?.focus({preventScroll:true});
  }
  updateFeaturePrice=function(){
    var game=bySlug.get(section.dataset.pick),reg=getRegion();
    if(!game)return;
    var panel=makePanel(computeOffers(game).digital,reg,game.slug,formatMoney,esc,gpIcon);
    paint(section.querySelector('.gp-offer'),'summary',panel.summary);
    paint(section.querySelector('.gp-quotes'),'rows',panel.rows);
    paint(section.querySelector('.gp-direct'),'button',panel.button);
    section.querySelectorAll('[data-spotlight-link]').forEach(function(link){
      link.setAttribute('href','/games/'+game.slug+'?country='+reg.code);
    });
    var hasAlert=state.alerts.some(function(al){return al.gameId===game.id&&al.currency===reg.currency&&(!al.country||al.country===reg.code)});
    section.querySelectorAll('[data-feature-alert]').forEach(function(btn){
      btn.lastChild.textContent=hasAlert?'Edit alert':'Set alert';
    });
  };
  function show(i){
    var next=(i+slides.length)%slides.length;
    if(active===next)return;
    active=next;
    var item=slides[active];
    section.dataset.pick=item.slug;
    copy.querySelector('.gp-kicker').textContent=item.kicker;
    copy.querySelector('h1 a').textContent=item.title;
    copy.querySelectorAll('.gp-genres span').forEach(function(el,n){el.textContent=[item.genre,item.tag,item.year][n]});
    image.hidden=false;
    image.src=item.backdrop;
    pager.querySelectorAll('[data-slide]').forEach(function(el,n){el.setAttribute('aria-pressed',String(n===active))});
    updateFeaturePrice();
    if(!quiet.matches&&copy.animate){
      copy.animate([{opacity:.55,transform:'translateY(5px)'},{opacity:1,transform:'none'}],{duration:210,easing:'ease-out'});
    }
  }
  image.onerror=function(){image.hidden=true};
  pager.addEventListener('click',function(e){
    var btn=e.target.closest('button');
    if(btn)show(btn.dataset.step?active+Number(btn.dataset.step):Number(btn.dataset.slide));
  });
  pager.addEventListener('keydown',function(e){
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();
    show(active+(e.key==='ArrowLeft'?-1:1));
    pager.querySelector('[aria-pressed=true]').focus({preventScroll:true});
  });
  var start;
  section.addEventListener('touchstart',function(e){
    start=e.touches.length===1&&!e.target.closest('a,button,.gp-compare')?e.touches[0]:null;
  },{passive:true});
  section.addEventListener('touchend',function(e){
    if(!start)return;
    var dx=e.changedTouches[0].clientX-start.clientX,dy=e.changedTouches[0].clientY-start.clientY;
    start=null;
    if(Math.abs(dx)>48&&Math.abs(dx)>Math.abs(dy)*1.7)show(active+(dx<0?1:-1));
  },{passive:true});
  section.addEventListener('click',function(e){
    if(!e.target.closest('[data-feature-alert]'))return;
    openGamePopup(bySlug.get(section.dataset.pick),true,'alert');
  });
}

function initBrowse(){
  var btn=document.getElementById('gpBrowse'),panel=document.getElementById('gpMenu');
  var searchBtn=document.getElementById('gpSearchButton'),searchClose=document.getElementById('gpSearchClose');
  function toggle(open){
    panel.hidden=!open;
    btn.setAttribute('aria-expanded',String(open));
  }
  function openSearch(){
    if(dom.searchForm.hidden)return;
    toggle(false);
    dom.searchForm.classList.add('is-open');
    searchBtn.setAttribute('aria-expanded','true');
    dom.searchInput.focus();
    dom.searchInput.select();
  }
  function closeSearch(){
    dom.searchForm.classList.remove('is-open');
    searchBtn.setAttribute('aria-expanded','false');
    if(searchBtn.offsetWidth)searchBtn.focus();
    else dom.searchInput.blur();
  }
  searchBtn.onclick=openSearch;
  searchClose.onclick=function(){dom.clearSearchBtn.click();closeSearch()};
  btn.onclick=function(){
    toggle(panel.hidden);
    if(!panel.hidden){
      panel.scrollTop=0;
      var first=Array.from(panel.querySelectorAll('a,button')).find(function(el){return el.offsetWidth});
      first?.focus({preventScroll:true});
    }
  };
  panel.addEventListener('keydown',function(e){
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
    var items=Array.from(panel.querySelectorAll('a,button')).filter(function(item){return item.offsetWidth});
    if(!items.length)return;
    e.preventDefault();
    var pos=e.key==='Home'?0:e.key==='End'?items.length-1:
      (items.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;
    items[pos].focus();
  });
  panel.querySelector('[data-account]').onclick=function(){toggle(false);dom.authBtn.click()};
  document.addEventListener('click',function(e){if(!btn.contains(e.target)&&!panel.contains(e.target))toggle(false)});
  document.addEventListener('focusin',function(e){if(!panel.hidden&&!btn.contains(e.target)&&!panel.contains(e.target))toggle(false)});
  document.addEventListener('keydown',function(e){
    if(document.querySelector('.fixed.inset-0.flex'))return;
    if(e.key==='Escape'&&!panel.hidden){toggle(false);btn.focus();return}
    if(e.key==='Escape'&&dom.searchForm.contains(e.target)&&!dom.searchInput.value){e.preventDefault();closeSearch();return}
    if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.target.matches('input,textarea,select,[contenteditable]')){
      e.preventDefault();openSearch();
    }
  });
  if(params.get('q'))dom.searchForm.classList.add('is-open');
}

function updateRegionLinks(){
  var reg=getRegion();
  document.getElementById('gpRegionCode').textContent=reg.currency;
  document.querySelectorAll('[data-region-link],#gpViewAll').forEach(function(link){
    var url=new URL(link.href);url.searchParams.set('country',reg.code);link.href=url.pathname+url.search;
  });
  var budget=document.querySelector('[data-quick=budget]');
  if(budget){
    budget.hidden=!['IN','US'].includes(reg.code);
    budget.textContent=reg.code==='IN'?'Under ₹500':'Under $10';
  }
}

function syncBookmark(button,game){
  if(!button)return;
  var saved=state.library.includes(game.id);
  button.setAttribute('aria-pressed',String(saved));
  var label=saved?'Remove '+game.title+' from library':'Save '+game.title+' to library';
  button.setAttribute('aria-label',label);button.title=label;
}
function toggleSaved(game){
  var index=state.library.indexOf(game.id);
  if(index===-1)state.library.push(game.id);else state.library.splice(index,1);
  safeStoreSet('gp_library_v8',JSON.stringify(state.library));
  if(gridHost&&(state.showingLibrary||dealView==='wishlist'))redraw(false);
  else if(gridHost)syncBookmark(gridNodes.get(game.id)?.querySelector('[data-bookmark]'),game);
  updateCounters();
}

function resetFilters(){
  dealView='';
  collectionFilter.value=storeFilter.value=genreFilter.value=cutFilter.value=maxFilter.value='';
  lowFilter.setAttribute('aria-pressed','false');
}
function syncTools(list, filtered){
  if(!storeFilter)return;
  var deals=boot.initialRoutePath==='/deals',all=params.get('view')==='all',heading=document.querySelector('.gp-trending');
  var library=state.showingLibrary;
  paintDealViews();
  document.getElementById('ssrMainContainer').classList.toggle('gp-filtered',!!gridQuery||library||all);
  heading.lastChild.textContent=gridQuery?'Search results':library?(libraryMode==='sale'?'On sale':'Saved games'):
    collectionFilter.value==='added'?'Just added':collectionFilter.value==='picks'?'Deal picks':filtered?'Matching games':deals?'Browse deals':all?'All games':'Trending now';
  if(dealView&&!gridQuery&&!library)heading.lastChild.textContent=dealViewsList.find(function(r){return r[0]===dealView})[2];
  var total=heading.nextElementSibling;
  total.textContent=filtered?list.length.toLocaleString('en-US')+(list.length===1?' game':' games'):boot.gridIds.length.toLocaleString('en-US')+' games tracked';
  total.classList.toggle('is-result',filtered||all||deals);
  dom.libraryTabBtn.setAttribute('aria-pressed',String(library));
  var home=document.querySelector('[data-home]');
  if(!deals){if(library)home.removeAttribute('aria-current');else home.setAttribute('aria-current','page')}
  document.getElementById('gpViewAll').hidden=deals||all||library||!!gridQuery;
  document.getElementById('gpFilterButton').classList.toggle('active',filterActive()||gridMode!=='featured');
  var isBudget=maxFilter.value===(state.regionCode==='IN'?'500':'10')&&['IN','US'].includes(state.regionCode);
  var low=lowFilter.getAttribute('aria-pressed')==='true';
  document.querySelectorAll('[data-quick]').forEach(function(btn){
    var key=btn.dataset.quick;
    btn.setAttribute('aria-pressed',String(key==='budget'?isBudget:key==='half'?cutFilter.value==='50':key==='low'?low:key==='added'?collectionFilter.value==='added':!filterActive()));
  });
}

function setupCatalogue(){
  var filterBtn=document.getElementById('gpFilterButton'),options=document.getElementById('gpFilterOptions');
  filterBtn.onclick=function(){
    options.hidden=!options.hidden;
    filterBtn.setAttribute('aria-expanded',String(!options.hidden));
  };
  document.querySelectorAll('[data-quick]').forEach(function(btn){
    btn.onclick=function(){
      var key=btn.dataset.quick,active=btn.getAttribute('aria-pressed')==='true';
      resetFilters();
      if(!active){
        if(key==='added')collectionFilter.value='added';
        if(key==='half')cutFilter.value='50';
        if(key==='low')lowFilter.setAttribute('aria-pressed','true');
        if(key==='budget')maxFilter.value=state.regionCode==='IN'?'500':'10';
      }
      redraw(true);
    };
  });
  gridHost.addEventListener('click',function(e){
    var btn=e.target.closest('[data-bookmark]');
    if(btn)toggleSaved(bySlug.get(btn.closest('[data-game-slug]').dataset.gameSlug));
  });
  // Give each card a shallow, pointer-driven tilt without animation loops.
  var motion=matchMedia('(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)');
  var frame=0;
  function resetTilt(tile){
    cancelAnimationFrame(frame);frame=0;
    tile.style.removeProperty('--rx');tile.style.removeProperty('--ry');tile.style.removeProperty('--shine');
  }
  gridHost.addEventListener('pointermove',function(e){
    if(!motion.matches||frame)return;
    var tile=e.target.closest('.gp-tile');
    if(!tile)return;
    frame=requestAnimationFrame(function(){
      frame=0;
      var box=tile.getBoundingClientRect();
      var x=(e.clientX-box.left)/box.width, y=(e.clientY-box.top)/box.height;
      tile.style.setProperty('--rx',((.5-y)*6)+'deg');
      tile.style.setProperty('--ry',((x-.5)*7)+'deg');
      tile.style.setProperty('--shine',x*100+'%');
    });
  },{passive:true});
  gridHost.addEventListener('pointerout',function(e){
    var tile=e.target.closest('.gp-tile');
    if(tile&&!tile.contains(e.relatedTarget))resetTilt(tile);
  });
}

var collectionFilter=document.getElementById('gpCollection'),storeFilter=document.getElementById('gpStore'),genreFilter=document.getElementById('gpGenre'),
  cutFilter=document.getElementById('gpCut'),maxFilter=document.getElementById('gpMax'),
  lowFilter=document.getElementById('gpLow'),clearFilters=document.getElementById('gpReset');
var index=new Map(),lastFilterFrame;
function buildIndex(){
  CATALOG_LIST.forEach(function(g){
    var title=searchKey(g.title),alias=title.split(' ').map(function(w){return /^\d+$/.test(w)?w:w[0]}).join('');
    var tags=(g.tags||[]).map(searchKey);
    index.set(g.id,{title:title,alias:alias,tags:tags,
      hay:searchKey([g.title,g.xboxTitle,(g.altTitles||[]).join(' '),g.year,(g.stores||[]).join(' '),g.stores?.includes('ps')?'PlayStation PS5':'',tags.join(' ')].join(' '))});
  });
}
function filterActive(){
  return !!(storeFilter&&(dealView||collectionFilter.value||storeFilter.value||genreFilter.value||cutFilter.value||maxFilter.value||lowFilter.getAttribute('aria-pressed')==='true'));
}
function scheduleDraw(){
  cancelAnimationFrame(lastFilterFrame);
  lastFilterFrame=requestAnimationFrame(function(){redraw(true)});
}
function initFilters(){
  if(!storeFilter)return;
  setupCatalogue();bindLibrary();initDealViews();paintDealViews();
  if(dom.liveSearchSection)document.getElementById('ssrMainContainer').after(dom.liveSearchSection);
  document.getElementById('gpCurrency').textContent=getRegion().symbol;
  [collectionFilter,storeFilter,genreFilter,cutFilter].forEach(function(el){el.onchange=scheduleDraw});
  maxFilter.oninput=scheduleDraw;
  lowFilter.onclick=function(){lowFilter.setAttribute('aria-pressed',String(lowFilter.getAttribute('aria-pressed')!=='true'));redraw(true)};
  clearFilters.onclick=function(){
    resetFilters();
    redraw(true);collectionFilter.focus();
  };
}
// Pick a single store that satisfies every active condition. In particular,
// don't show a cheaper full-price store on a card matched by a different sale.
function gridChooser(focus){
  var cut=Number(cutFilter?.value||0),low=lowFilter?.getAttribute('aria-pressed')==='true';
  var max=maxFilter&&maxFilter.value!==''?Math.max(0,Number(maxFilter.value)):Infinity;
  var picks=collectionFilter?.value==='picks';
  var sale=!!dealView||boot.initialRoutePath==='/deals'||state.showingLibrary&&libraryMode==='sale';
  var constrained=!!(cut||low||picks||max!==Infinity);
  if(!sale&&!constrained&&!storeFilter?.value)return null;
  var saved=dealView==='wishlist'?new Set(state.library):null,now=Date.now();
  function allowed(o){
    if(!o.verified||o.price>max||(o.cut||0)<cut)return false;
    if(!low&&!picks)return true;
    var insight=priceInsight(o);
    if(low&&!insight?.low)return false;
    return !picks||!!(insight&&!insight.gap&&(insight.low||o.price*2<=o.regular));
  }
  return function(m,g){
    var eligible=constrained?m.digital.filter(allowed):m.digital;
    if(sale)return dealOffer(eligible,dealView,focus,saved?.has(g.id),now);
    return eligible.reduce(function(best,o){
      return o.verified&&(!focus||o.id===focus)&&(!best||o.price<best.price)?o:best;
    },null);
  };
}
function gameList(){
  var query=searchKey(gridQuery),words=query.split(' ').filter(Boolean);
  var focus=storeFocusKey(),genre=searchKey(genreFilter?.value),choose=gridChooser(focus);
  var picks=collectionFilter?.value==='picks',added=collectionFilter?.value==='added';
  if((query||genre)&&!index.size)buildIndex();
  var saved=state.showingLibrary?new Set(state.library):null;
  var initials=query.replaceAll(' ','');
  if(storeFilter){
    clearFilters.hidden=!filterActive();
    if(!clearFilters.hidden||state.showingLibrary)dom.liveSearchSection?.classList.add('hidden');
    document.getElementById('gpCriteria').hidden=!picks;
    [collectionFilter,storeFilter,cutFilter,genreFilter].forEach(function(el){el.classList.toggle('active',!!el.value)});
  }
  var scores=new Map(),values=new Map(),now=Date.now();
  var list=boot.gridIds.map(function(id){return byId.get(id)}).filter(function(g){
    if(!g||added&&!g.recent||saved&&!saved.has(g.id))return false;
    var doc=index.get(g.id);
    if(genre&&!doc.tags.includes(genre))return false;
    if(query){
      var abbreviated=query.length>=2&&doc.alias===initials;
      if(!abbreviated&&!words.every(function(w){return doc.hay.includes(w)}))return false;
      scores.set(g,doc.title===query?5:doc.title.startsWith(query)?4:abbreviated?3:doc.title.includes(query)?2:1);
    }
    if(choose||gridMode!=='featured'&&gridMode!=='newest'){
      var m=computeOffers(g),o=choose?choose(m,g):focus?m.digital.find(function(d){return d.id===focus}):m.best;
      if(choose&&!o)return false;
      values.set(g,o?.verified?o:{price:null,cut:0});
    }
    return true;
  });
  if(gridMode==='featured'){
    if(query)list.sort(function(a,b){return scores.get(b)-scores.get(a)});
    else if(dealView==='ending')list.sort(function(a,b){return Date.parse(values.get(a).expiresAt)-Date.parse(values.get(b).expiresAt)});
    else if(dealView==='drops')list.sort(function(a,b){
      var x=values.get(a),y=values.get(b);
      return (y.movement.from-y.price)-(x.movement.from-x.price);
    });
    else if(dealView==='returned')list.sort(function(a,b){return values.get(b).movement.at-values.get(a).movement.at});
    else if(picks||dealView==='wishlist')list.sort(function(a,b){return values.get(b).cut-values.get(a).cut});
  }else if(gridMode==='newest')list.sort(function(a,b){return b.year-a.year});
  else list.sort(function(a,b){
    var x=values.get(a),y=values.get(b);
    if(x.price==null||y.price==null)return Number(x.price==null)-Number(y.price==null);
    if(gridMode==='cut_desc')return y.cut-x.cut;
    return gridMode==='price_desc'?y.price-x.price:x.price-y.price;
  });
  return list;
}

var noticeTimer;
function syncAlerts(){
  var region=getRegion(),hits=[],notice=document.getElementById('gpNotice');
  state.alerts.forEach(function(al){
    var game=byId.get(al.gameId);
    if(!game)return;
    var best=watchOffer(al,computeOffers(game).digital);
    var result=alertState(al,region,best);
    if(result==='other'||result==='waiting')return;
    var key='gp_reached_'+al.id+'_'+region.code;
    if(result==='tracking'){if(safeStoreGet(key,''))safeStoreSet(key,'');return}
    hits.push(al);
    if(safeStoreGet(key,'')!==String(al.target)){
      notice.dataset.alert=al.id;
      notice.dataset.target=String(al.target);
      notice.textContent=al.title+' reached your target at '+formatMoney(best.price,region)+' on '+best.store+' · View alerts';
      notice.onclick=function(){notice.textContent='';dom.alertsBtn.click()};
      clearTimeout(noticeTimer);
      noticeTimer=setTimeout(function(){notice.textContent=''},8500);
      safeStoreSet(key,String(al.target));
    }
  });
  if(notice.textContent&&!hits.some(function(al){return String(al.id)===notice.dataset.alert&&String(al.target)===notice.dataset.target})){
    clearTimeout(noticeTimer);notice.textContent='';
  }
  dom.alertsBtn.dataset.hit=String(hits.length>0);
  dom.alertsBtn.setAttribute('aria-label','Price alerts, '+hits.length+' targets reached');
  if(!dom.alertsModal.classList.contains('hidden'))renderAlertsList();
}
function alertStatusMarkup(al){
  var game=byId.get(al.gameId),region=getRegion(),offer=game&&watchOffer(al,computeOffers(game).digital);
  var status=alertState(al,region,offer);
  var label=status==='other'?'Switch to '+(al.country||al.currency)+' to check':status==='waiting'?'Awaiting a verified offer':
    (status==='reached'?'Target reached · ':'Current best · ')+formatMoney(offer.price,region)+' on '+offer.store;
  return '<span class="gp-alert-status '+(status==='reached'?'hit':'')+'">'+esc(watchLabel(al.stores)+' · '+label)+'</span>';
}
`;
