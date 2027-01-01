// Prices are changes in one edition's store and country series. A discount
// off list price alone tells us nothing about the last observed price.
export function historyFacts(points,current,now=Date.now()){
  const valid=points.filter(p=>Array.isArray(p)&&Number.isFinite(p[0])&&p[0]>0&&
    p[0]<=now&&Number.isFinite(p[1])&&p[1]>=0);
  const paid=valid.filter(p=>p[1]>0);
  const paidLow=paid.length?Math.min(...paid.map(p=>p[1])):null;
  const last=valid.at(-1),prior=valid.at(-2);
  if(!prior||prior[0]>=last[0]||last[1]!==current||current>=prior[1]||now-last[0]>7*86400000)
    return {paidLow,movement:null};
  const returned=current>0&&current===paidLow&&valid.slice(0,-2).some(p=>p[0]<prior[0]&&p[1]===current);
  return {paidLow,movement:{at:last[0],from:prior[1],to:current,returned}};
}

// Pick the actual qualifying store, including when another store has a cheaper
// non-sale offer. Use the very same offer for filtering, ranking and the card.
export function dealOffer(offers,view,focus,saved,now=Date.now()){
  if(view==='wishlist'&&!saved)return null;
  let best=null,rank=Infinity;
  for(const o of offers){
    if(!o.verified||o.alternative||(focus&&o.id!==focus)||!Number.isFinite(o.price)||o.price<0)continue;
    const end=o.expiresAt?Date.parse(o.expiresAt):Infinity;
    if(!(end>now))continue;
    const m=o.movement;
    let score=o.price;
    if(view==='drops'||view==='returned'){
      if(!m||m.to!==o.price||!Number.isFinite(m.from)||m.from<=o.price||
        !Number.isFinite(m.at)||m.at>now||now-m.at>7*86400000)continue;
      if(view==='returned'&&(!m.returned||o.price<=0||o.price!==o.paidLow))continue;
      score=view==='drops'?o.price-m.from:-m.at;
    }else{
      if(!(o.cut>0&&o.regular>o.price))continue;
      if(view==='ending'){
        if(end>now+72*3600000)continue;
        score=end;
      }
    }
    if(score<rank||score===rank&&o.price<best.price){best=o;rank=score}
  }
  return best;
}

export function dealLabel(o,view,money,region,now=Date.now()){
  if(!o?.verified)return '';
  if(view==='ending'){
    const left=Date.parse(o.expiresAt)-now;
    if(!(left>0))return '';
    return left<=3600000?'Ends in '+Math.ceil(left/60000)+'m':'Ends in '+Math.ceil(left/3600000)+'h';
  }
  if(view==='drops'&&o.movement)return 'Down '+money(o.movement.from-o.price,region);
  if(view==='returned')return 'Back at low';
  if(view==='wishlist')return 'Save '+money(o.regular-o.price,region);
  return '';
}

const choices=[
  ['ending','history','Ending soon','Sales ending in the next 72 hours, soonest first.'],
  ['drops','trending','Biggest price drops','Largest price drops in the past 7 days, compared with the previous recorded price at the same store.'],
  ['returned','deals','Back at historical low','In the past 7 days, these games returned to the lowest paid price we’ve recorded for the same store and region.'],
  ['wishlist','bookmark','Wishlist deals','Discounts on games saved in this browser. Use the bookmark on a game to save it.']
];

export function dealViews(icon){
  return '<div class="gp-deal-views" id="gpDealViews" hidden><div role="group" aria-label="Explore deals">'+
    choices.map(([key,mark,name])=>'<button type="button" data-deal-view="'+key+'" aria-pressed="false">'+
    icon(mark,19)+'<span>'+name+'</span></button>').join('')+
    '</div><p aria-live="polite" hidden></p></div>';
}

export const dealClient='var dealOffer='+dealOffer.toString()+',dealLabel='+dealLabel.toString()+
  ',dealViewsList='+JSON.stringify(choices)+';'+String.raw`
var dealView='',dealBar=document.getElementById('gpDealViews');
function initDealViews(){
  if(!dealBar)return;
  dealBar.addEventListener('click',function(event){
    var button=event.target.closest('[data-deal-view]');
    if(!button)return;
    var next=button.dataset.dealView;
    dealView=dealView===next?'':next;
    collectionFilter.value='';
    if(dealView){
      gridMode='featured';
      if(dom.sortSelect)dom.sortSelect.value=gridMode;
    }
    redraw(true);
  });
}
function paintDealViews(){
  if(!dealBar)return;
  dealBar.hidden=state.showingLibrary;
  var description=dealBar.querySelector('p');
  var active=dealViewsList.find(function(row){return row[0]===dealView});
  description.hidden=!active;
  var copy=active?active[3]:'';
  if(description.textContent!==copy)description.textContent=copy;
  dealBar.querySelectorAll('[data-deal-view]').forEach(function(btn){
    btn.setAttribute('aria-pressed',String(btn.dataset.dealView===dealView));
  });
}
`;
