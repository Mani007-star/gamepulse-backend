// These pure functions are shared by server rendering and the inline client.
export function recordedLow(points) {
  let low=Infinity,high=0;
  for(const [,amount] of points){
    if(Number.isFinite(amount)&&amount>0){low=Math.min(low,amount);high=Math.max(high,amount);}
  }
  return high>low?low:null;
}

export function priceInsight(offer) {
  if(!offer?.verified||offer.alternative||!Number.isFinite(offer.price)||offer.price<=0)return null;
  const hasHistory=Number.isFinite(offer.trackedLow)&&offer.trackedLow>0;
  const saving=offer.regular>offer.price?offer.regular-offer.price:0;
  if(hasHistory && offer.price<=offer.trackedLow && saving>0)
    return {label:'Tracked low',low:true,saving};
  if(hasHistory && offer.price>offer.trackedLow)
    return {label:'Previously lower',gap:offer.price-offer.trackedLow,previous:offer.trackedLow,saving};
  if(saving>0)return {label:offer.cut>=50?'Half price or less':'On sale',saving};
  return null;
}

export function alertState(alert,region,offer) {
  if(!alert||alert.currency!==region.currency||alert.country&&alert.country!==region.code)return 'other';
  if(!offer?.verified||!Number.isFinite(offer.price)||offer.price<0||offer.alternative||
    offer.currency&&offer.currency!==region.currency||offer.country&&offer.country!==region.code)return 'waiting';
  return offer.price<=alert.target?'reached':'tracking';
}

export function searchKey(value){
  return String(value||'').replace(/[™®]/g,'').normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f'’]/g,'')
    .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

export function adviceMarkup(info,offer,region,format,escape){
  if(!info)return '';
  let message=info.low?'Lowest paid price recorded for this store in this region.':
    info.gap?'Previously '+format(info.previous,region)+'. Set a target to catch a return to that price.':
    'This discount is based on the store’s regular price.';
  if(info.saving>0)message+=' Save '+format(info.saving,region)+' today.';
  return '<div class="gp-advice"><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m2 6 7 7 4-4 9 9m-7 0h7v-7"/></svg><div><b>'+
    escape(info.label+' · '+offer.store)+'</b><br>'+escape(message)+'</div></div>';
}
