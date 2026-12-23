import {icon} from './navigation.mjs';

// The history belongs to the same regional, edition-specific series as the
// price recorder. Keep the actual observations available without JavaScript.
export function historyMarkup(series,region,money,now=Date.now()){
  const cards=[];
  for(const [name,raw,verified] of series){
    if(!Array.isArray(raw))continue;
    const points=raw.filter(p=>Array.isArray(p)&&Number.isFinite(p[0])&&p[0]>0&&p[0]<=now&&
      Number.isFinite(p[1])&&p[1]>=0).sort((a,b)=>a[0]-b[0]);
    if(!points.length)continue;
    const through=Number.isFinite(verified)&&verified<=now&&verified>points.at(-1)[0]?verified:0;
    const rows=points.map(([t,v])=>'<li data-time="'+t+'" data-amount="'+v+'"><time>'+
      new Date(t).toISOString().slice(0,16).replace('T',' ')+' UTC</time><b>'+money(v,region)+'</b></li>');
    cards.push('<details data-series="'+name+'" data-through="'+through+'"><summary>'+name+' · Lowest recorded '+
      money(Math.min(...points.map(p=>p[1])),region)+'</summary><ol>'+rows.reverse().join('')+'</ol></details>');
  }
  if(!cards.length)return '';
  return '<gp-history class="lab-panel"><h3>'+icon('history',20)+'Price history <small>'+region.currency+
    '</small></h3><div class="history-surface"></div><div class="history-logs"><span class="sr-only">Recorded price changes</span>'+
    cards.join('')+'</div></gp-history>';
}
