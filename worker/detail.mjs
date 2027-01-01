// Render the same offer order, verification and edition labels in the streamed
// game page and the quick view. Standalone functions also run in the browser.
export function detailHero(game, best, region, platforms, actions, money, esc, mark, modal=false, players=0) {
  const heading=modal?'h2':'h1';
  const price=best.verified?'<div class="lab-best"><strong>'+esc(money(best.price,region))+'</strong>'+
    (best.regular>best.price?'<s>'+esc(money(best.regular,region))+'</s><b>−'+best.cut+'%</b>':'')+
    '<span>'+mark(best.id,19)+esc(best.store)+'</span></div>':'';
  const tags=[game.year, ...platforms, region.currency,players>0?players.toLocaleString()+' online':''].filter(Boolean);
  return '<div class="lab-hero'+(game.backdrop?'':' lab-cover')+'" data-title-style="'+esc(game.slug)+'">'+
    '<img class="lab-art" width="1440" height="630" alt="" fetchpriority="high" data-title="'+esc(game.title)+'" data-appid="'+esc(game.steamAppId||'')+
    '" src="'+esc(game.backdrop||game.artworkUrl)+'" onerror="window.__gpImgFallback(this)">'+
    '<div class="lab-copy"><div class="lab-meta">'+tags.map(t=>'<span>'+esc(String(t))+'</span>').join('')+'</div>'+
    '<'+heading+'>'+esc(game.title)+'</'+heading+'>'+price+
    '<div class="lab-actions">'+actions+'</div></div></div>';
}

export function digitalPanel(offers,region,money,esc,time,mark) {
  const ordered=offers.slice().sort((a,b)=>Number(b.verified)-Number(a.verified)||
    (a.verified?a.price-b.price:0));
  const best=ordered[0];
  const rows=ordered.map(o=>{
    const win=o.verified && o.price===best.price;
    const other=o.alternative;
    const status=o.verified?o.priceType==='preorder'?'Pre-order':'Verified':other||o.editionName?'Other edition':
      o.unlisted?'Unlisted':o.restricted?'Region restricted':'Unverified';
    const message=other?other.title+' '+money(other.price,region):o.editionName?'Check '+o.editionName+' on Epic':
      o.unlisted?'Unlisted on Steam':o.restricted?'Unavailable in this region'+(region.code?' ('+region.code+')':''):o.id==='steam'?'Check price on Steam':
      o.id==='epic'?'Check price on Epic':'Price unavailable';
    const stamp=o.verified?o.verifiedAt:other?.verifiedAt;
    const link=other?.url||o.url;
    let safe=false;
    try{
      const url=new URL(link);
      const hosts={steam:['store.steampowered.com'],epic:['store.epicgames.com','www.epicgames.com','itad.link','isthereanydeal.com','www.isthereanydeal.com'],
        ps:['store.playstation.com'],xbox:['www.xbox.com','xbox.com','www.microsoft.com']};
      safe=url.protocol==='https:'&&!url.username&&!url.password&&hosts[o.id]?.includes(url.host);
    }catch{}
    const info='<span class="lab-store-icon">'+mark(o.id,24)+'</span><div class="lab-store-title"><strong>'+
      esc(o.store.replace(' Store',''))+'</strong>'+(win?'<em>Best price</em>':'')+
      '<small>'+esc(o.platform)+' · '+status+'</small></div>';
    const saving=o.verified&&o.regular>o.price?'<s>'+esc(money(o.regular,region))+'</s><b>−'+o.cut+'%</b>':'';
    const amount='<div class="lab-amount">'+saving+'<strong>'+esc(o.verified?money(o.price,region):message)+'</strong>'+
      (stamp?'<small>'+(other?'Checked ':'Verified ')+esc(time(stamp))+'</small>':'')+'</div>';
    const line=' class="lab-quote'+(win?' is-best':'')+(!o.verified?' is-pending':'')+'"';
    return safe?'<a'+line+' href="'+esc(link)+'" target="_blank" rel="noopener noreferrer">'+info+amount+mark('out',18)+'</a>':
      '<div'+line+'>'+info+amount+'</div>';
  });
  return '<section class="lab-panel lab-prices"><h3>'+mark('deals',20)+'Compare prices <small>'+esc(region.currency)+'</small></h3>'+
    rows.join('')+'</section>';
}

export function alertControls(hasGame,hasAlert,target,region,esc,mark) {
  return '<button id="modalSaveLibBtn" type="button" aria-pressed="'+hasGame+'">'+mark('bookmark',18)+(hasGame?'Saved':'Save game')+'</button>'+
    '<button type="button" class="lab-alert watch-toggle" aria-controls="watchOptions">'+mark('bell',18)+
      '<span>'+(hasAlert?'Edit alert':'Set alert')+'</span></button>'+
    '<form class="lab-target">'+
      '<h3>'+mark('bell',23)+'<span data-watch-title>'+(hasAlert?'Edit price alert':'Set price alert')+'</span></h3>'+
      '<fieldset><legend>Choose where you want to buy.</legend>'+
      '<div class="watch-presets">'+[['all','All stores'],['pc','PC only'],['console','Consoles']].map(([key,name])=>
        '<button type="button" data-watch-set="'+key+'">'+name+'</button>').join('')+'</div>'+
      '<div data-watch-options></div></fieldset>'+
      '<label for="modalAlertTarget">Target price</label>'+
      '<div class="watch-input"><b>'+esc(region.symbol)+'</b>'+
      '<input id="modalAlertTarget" type="number" required aria-label="Alert target in '+esc(region.currency)+'" placeholder="Enter amount" min="0" step="any" inputmode="decimal" enterkeyhint="done" value="'+esc(String(target))+'">'+
      '<span>'+esc(region.currency)+'</span></div>'+
      '<button data-watch-low type="button" hidden></button>'+
      '<p aria-live="polite" data-watch-summary></p>'+
      '<button id="modalSetAlertBtn" type="submit" aria-live="polite">'+(hasAlert?'Update alert':'Set alert')+'</button>'+
      '<small>Saved in this browser · Checked while GamePulse is open</small></form>';
}
