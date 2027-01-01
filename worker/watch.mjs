// Pure selection shared by the notice, the alert list and My library.
// Legacy alerts have no stores field. An explicit empty selection never means "all".
export function watchOffer(alert, digital) {
  const stores=alert?.stores;
  return digital.reduce((best,offer)=>{
    if(!offer?.verified || offer.alternative || !Number.isFinite(offer.price) || offer.price<0 ||
      (stores!=null && (!Array.isArray(stores)||!stores.includes(offer.id))) ||
      (offer.currency&&offer.currency!==alert.currency) ||
      (offer.country&&alert.country&&offer.country!==alert.country) ||
      (offer.expiresAt&&!(Date.parse(offer.expiresAt)>Date.now())))return best;
    return !best||offer.price<best.price?offer:best;
  },null);
}

export function watchLabel(stores) {
  if(stores==null)return 'All stores';
  const names=new Map([['steam','Steam'],['epic','Epic Games'],['ps','PlayStation'],['xbox','Xbox']]);
  return Array.isArray(stores)&&stores.map(k=>names.get(k)).filter(Boolean).join(' + ')||'Choose stores';
}

export function paidTarget(digital,stores) {
  let result=null;
  for(const o of digital){
    if(!o.verified||o.alternative||!stores.includes(o.id))continue;
    const value=o.paidLow??o.trackedLow;
    if(Number.isFinite(value)&&value>0&&(!result||value<result.value))result={value,id:o.id};
  }
  return result;
}

// Store switches and the target input survive delayed price updates.
// Choosing a preset never silently changes a user's typed price.
export function bindWatch(form, saved, current, region, money, icon, label, lowest) {
  const target=form.querySelector('input[type=number]');
  const options=form.querySelector('[data-watch-options]');
  const low=form.querySelector('[data-watch-low]');
  const summary=form.querySelector('[data-watch-summary]');
  const presets=Array.from(form.querySelectorAll('[data-watch-set]'));
  const ids=['steam','epic','ps','xbox'];
  const groups={all:ids,pc:['steam','epic'],console:['ps','xbox']};
  let chosen=saved?.stores==null?null:ids.filter(k=>Array.isArray(saved.stores)&&saved.stores.includes(k));
  let candidates=[],known=[],suggestion;
  const selected=()=>chosen===null?known:chosen;
  function paint(){
    const checked=selected();
    const boxes=Array.from(options.querySelectorAll('input'));
    for(const box of boxes)box.checked=checked.includes(box.value);
    for(const button of presets){
      const group=button.dataset.watchSet;
      const keys=known.filter(k=>groups[group].includes(k));
      button.disabled=!keys.length;
      button.setAttribute('aria-pressed',String(group==='all'?chosen===null:
        chosen!==null&&keys.length>0&&keys.length===checked.length&&keys.every(k=>checked.includes(k))));
    }
    const error=checked.length?'':'Select at least one store.';
    if(boxes[0])boxes[0].setCustomValidity(error);
    summary.textContent=error||'Only this edition on '+(chosen===null?'all stores':label(chosen))+'.';
    summary.classList.toggle('watch-error',!!error);
    suggestion=lowest(candidates,checked);
    low.hidden=!suggestion;
    if(suggestion)low.textContent='Use lowest paid price · '+money(suggestion.value,region)+' · '+label([suggestion.id]);
  }
  function refresh(){
    candidates=current();
    for(const id of ids){
      if(known.includes(id)||!(candidates.some(o=>o.id===id)||chosen?.includes(id)))continue;
      known.push(id);
      const tile=form.ownerDocument.createElement('label');
      tile.innerHTML=icon(id,21)+'<span>'+label([id])+'</span><input type="checkbox" name="store" value="'+id+'">';
      options.append(tile);
    }
    paint();
  }
  for(const button of presets)button.addEventListener('click',()=>{
    const group=button.dataset.watchSet;
    chosen=group==='all'?null:known.filter(id=>groups[group].includes(id));
    paint();
  });
  options.addEventListener('change',()=>{
    chosen=Array.from(options.querySelectorAll('input:checked'),el=>el.value);
    paint();
  });
  low.addEventListener('click',()=>{
    refresh();
    if(!suggestion)return;
    target.value=String(suggestion.value);
    target.setCustomValidity('');
    target.focus();
  });
  refresh();
  return {refresh,selection:()=>selected().length?chosen?.slice()??null:[]};
}

export const watchClient=`var watchOffer=${watchOffer.toString()}, watchLabel=${watchLabel.toString()}, paidTarget=${paidTarget.toString()}, bindWatch=${bindWatch.toString()};`;
