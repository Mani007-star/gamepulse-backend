// Keep the catalogue's internal IDs stable for libraries, alerts and other stores.
export const steamCorrections = new Map([
  ['call-of-duty-black-ops-6','4384550'],
  ['death-stranding-2-on-the-beach','3280350'],
  ['fable','2769570']
]);

// Steam can advertise a collection, DLC or partial game ahead of the full game.
export const requiresPackage = id=>['208650','305620','612880','1659040'].includes(id);
const key=s=>String(s||'').replace(/[™®©]/g,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'').replace(/standardedition$/,'');
export function browseURL(ids,country){
  const input={ids:ids.map(appid=>({appid:Number(appid)})),context:{country_code:country,language:'english'},
    data_request:{include_all_purchase_options:true}};
  return 'https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json='+encodeURIComponent(JSON.stringify(input));
}
export function visibleGame(item,id){
  return item?.success===1&&item.visible===true&&item.item_type===0&&item.type===0&&
    String(item.id)===String(id)&&String(item.appid)===String(id);
}

function optionPrice(o,currency,overview){
  if(!o||!/^\d+$/.test(o.final_price_in_cents)||!/^\d+$/.test(o.original_price_in_cents))return;
  const amount=Number(o.final_price_in_cents), regular=Number(o.original_price_in_cents);
  if(!Number.isSafeInteger(amount)||!Number.isSafeInteger(regular)||amount<=0||amount>regular)return;
  // Browse returns formatted prices without an ISO currency code.
  const symbols={INR:'₹',USD:'$',GBP:'£',EUR:'€',BRL:'R$',CAD:'CDN$',AUD:'A$',SGD:'S$',JPY:'¥',AED:'AED'};
  const formatted=String(o.formatted_final_price||'').replace(/\s/g,'');
  const symbol=formatted.replace(/[\d.,]/g,'');
  if(!symbol||symbol!==symbols[currency]||(overview&&overview.currency!==currency))return;
  const ends=(o.active_discounts||[]).map(d=>Number(d.discount_end_date)*1000);
  if(ends.some(t=>!Number.isFinite(t)||t<=Date.now()))return;
  return {currency,initial:regular,final:amount,discount_percent:o.discount_pct??Math.round(100*(1-amount/regular)),
    expiresAt:ends.length?new Date(Math.min(...ends)).toISOString():undefined,packageId:o.packageid};
}

export function steamPrice(id,item,overview,currency){
  if(item?.success===15&&item.visible===false)return;
  if(item && !visibleGame(item,id))return;
  if(visibleGame(item,id)){
    const options=(item.purchase_options||[]).filter(o=>o.packageid&&!o.bundleid&&o.included_game_count===1&&
      key(item.name)&&key(item.name)===key(o.purchase_option_name));
    if(options.length===1){
      const price=optionPrice(options[0],currency,overview);
      if(price)return price;
    }
    if(!overview&&item.is_free===true&&!item.is_free_temporarily)
      return {currency,initial:0,final:0,discount_percent:0,free:true};
  }
  // A free weekend is not an ownership offer. Don't let an expired
  // package discount return through the overview of the same game.
  if(requiresPackage(id)||item?.is_free_temporarily&&overview?.final===0)return;
  if(overview?.final<overview?.initial && item?.purchase_options?.some(o=>
    o.packageid&&!o.bundleid&&o.included_game_count===1&&key(o.purchase_option_name)===key(item.name)&&
    Number(o.final_price_in_cents)===overview.final&&o.active_discounts?.some(d=>!(Number(d.discount_end_date)*1000>Date.now()))
  ))return;
  if(overview?.currency===currency&&Number.isSafeInteger(overview.final)&&overview.final>=0&&
     Number.isSafeInteger(overview.initial)&&overview.initial>0&&overview.initial>=overview.final)return overview;
}

// Related offers are display-only. Never mix them into base prices, history or alerts.
export function steamAlternative(id,item,currency){
  if(!visibleGame(item,id))return;
  const options=item.purchase_options||[];
  const horizon=id==='1151640';
  const option=horizon?options.find(o=>o.bundleid===45755&&o.included_game_count===2):
    id==='17450'?options.find(o=>o.packageid===6517&&o.included_game_count===1):null;
  const price=optionPrice(option,currency);
  if(!price)return;
  return {price:price.final/100,currency,verifiedAt:new Date().toISOString(),expiresAt:price.expiresAt,
    title:horizon?'Remastered bundle':'Ultimate Edition',
    url:'https://store.steampowered.com/'+(horizon?'bundle/45755/':'app/47810/')};
}

// Steam's visibility API spells the country restriction flag "unvailable".
export function steamRestriction(item, id, country, verifiedAt) {
  // Unlisted apps can still have a direct purchase option. Only flag a
  // confirmed unlisted app when the store returned no purchasable package.
  if (visibleGame(item,id) && item.unlisted===true && !item.is_free &&
      !item.purchase_options?.length && !item.best_purchase_option)
    return {productId:id,country,verifiedAt,reason:'unlisted'};
  if (item?.item_type === 0 && item.success === 15 && item.visible === false &&
      item.unvailable_for_country_restriction === true && String(item.id) === id &&
      String(item.appid) === id) return {productId:id,country,verifiedAt};
}

// Respect either form of Retry-After. Use a short cooldown for a blocked
// endpoint when the response does not specify one.
export function steamRetryAt(response,now=Date.now()){
  if(![403,429,503].includes(response.status))return 0;
  const header=response.headers?.get('Retry-After')?.trim();
  const until=/^\d+$/.test(header)?now+Number(header)*1000:Date.parse(header);
  if(until>now&&Number.isFinite(new Date(until).getTime()))return until;
  return response.status===503?0:now+300000;
}
