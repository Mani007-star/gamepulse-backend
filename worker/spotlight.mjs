import { icon } from './navigation.mjs';

// Only editorial choices live here. Names, years and prices come from the catalogue.
const features = [
  ['elden-ring','Featured game','Action RPG','Open world'],
  ['hollow-knight','Indie spotlight','Metroidvania','Adventure'],
  ['forza-horizon-6','In the spotlight','Racing','Open world'],
  ['cyberpunk-2077','Featured game','Action RPG','Open world'],
  ['god-of-war','Featured game','Action','Adventure'],
  ['hades','Indie spotlight','Roguelike','Action']
];
export const firstFeature = features[0][0];
export const featuredSlugs = features.map(([slug]) => slug);

const firstRow = ['cyberpunk-2077','red-dead-redemption-2','god-of-war','hollow-knight'];
const illustrated = new Set([...firstRow, ...features.map(([slug]) => slug)]);

export function homeOrder(catalog) {
  const leading = firstRow.map(slug => catalog.find(g => g.slug === slug)).filter(Boolean);
  return [...leading, ...catalog.filter(g => !firstRow.includes(g.slug))];
}

export function fullArt(slug) {
  return features.some(f=>f[0]===slug)?'/r24/art/'+slug+'.webp':cardArt(slug);
}

export function cardArt(slug) {
  return illustrated.has(slug) ? '/r24/art/'+slug+'-card.webp' : '';
}

// This function also runs in the browser when a slide, country or offer changes.
// The item must have already passed the same product and currency checks as the game page.
export function pricePanel(offers, region, slug, money, escape, mark) {
  const hosts = {
    steam: ['store.steampowered.com'], epic: ['store.epicgames.com','www.epicgames.com'],
    xbox: ['www.xbox.com','xbox.com','www.microsoft.com'], ps: ['store.playstation.com']
  };
  const href = '/games/'+encodeURIComponent(slug)+'?country='+region.code;
  // Anonymous callbacks keep this serialized function independent of bundle helpers.
  const entries = offers.map(o => {
    let link='href="'+href+'" data-spotlight-link';
    let direct=false;
    try {
      const url=new URL(o.url);
      if (url.protocol==='https:' && !url.username && !url.password && hosts[o.id]?.includes(url.host)) {
        link='href="'+escape(url.href)+'" target="_blank" rel="noopener noreferrer"';
        direct=true;
      }
    } catch {}
    const eligible = o.verified && !o.restricted && !o.alternative && Number.isFinite(o.price) && o.price >= 0;
    return {...o, link, direct, eligible, name:escape(o.store.replace(' Store','')), amount:eligible?escape(money(o.price,region)):''};
  });
  const ranked = entries.filter(o=>o.eligible).sort((a,b) => a.price-b.price);
  const best = ranked[0];
  const sale = best && best.cut > 0 && best.regular > best.price;
  const summary = best
    ? '<strong>'+best.amount+'</strong>'+
      (sale?'<s>'+escape(money(best.regular,region))+'</s><b>−'+escape(String(best.cut))+'%</b>':'')+
      '<span>'+mark(best.id,21)+best.name+'</span>'
    : '<span class="gp-pending">No verified price in '+escape(region.currency)+' yet</span>';
  const rows = ranked.map((o,i) =>
    '<a class="gp-quote" '+o.link+'>'+mark(o.id,23)+'<span>'+o.name+
    (o.priceType==='preorder'?'<small>Pre-order</small>':'')+'</span>'+
    (i===0?'<small class="gp-best">Best price</small>':'')+
    '<strong>'+o.amount+'</strong></a>'
  ).join('');
  const missing = entries.filter(o => !o.eligible);
  const more = missing.length
    ? '<a class="gp-missing" data-spotlight-link href="'+href+'">'+
      (ranked.length?'Check '+missing.map(o=>o.name).join(', '):'Check store availability')+mark('next',13)+'</a>'
    : '';
  const button = best?.direct
    ? '<a class="gp-primary" '+best.link+' aria-label="View deal on '+best.name+'">View deal '+mark('out',19)+'</a>'
    : '<a class="gp-primary" data-spotlight-link href="'+href+'">View stores '+mark('arrow',18)+'</a>';
  return {summary, rows:rows+more, button};
}

export function showcase(bySlug, offers, region, money, escape) {
  const slides = features.map(([slug,kicker,genre,tag]) => {
    const {title,year} = bySlug.get(slug);
    return {slug,kicker,genre,tag,title,year,backdrop:'/r24/art/'+slug+'.webp'};
  });
  const first = slides[0];
  const href = '/games/'+first.slug+'?country='+region.code;
  const panel = pricePanel(offers.digitalOffers, region, first.slug, money, escape, icon);
  const alert = `<button type="button" class="gp-secondary" data-feature-alert>${icon('bell',19)}Set alert</button>`;
  return `<section class="gp-feature" aria-label="Featured games" aria-roledescription="carousel" data-pick="${first.slug}">
    <div class="gp-feature-art" aria-hidden="true">
      <img src="${first.backdrop}" width="1881" height="836" fetchpriority="high" alt="" />
    </div>
    <div class="gp-shell gp-stage">
      <div class="gp-feature-copy">
        <div class="gp-kicker">${first.kicker}</div>
        <h1 aria-live="polite" aria-atomic="true"><a data-spotlight-link href="${href}">${escape(first.title)}</a></h1>
        <div class="gp-genres"><span>${first.genre}</span><span>${first.tag}</span><span>${first.year}</span></div>
        <div class="gp-offer">${panel.summary}</div>
        <div class="gp-actions">
          <a class="gp-primary" data-spotlight-link href="${href}">Game details ${icon('arrow',19)}</a>
          ${alert}
        </div>
      </div>
      <div class="gp-pager" role="group" aria-label="Featured game selection">
        <button type="button" data-step="-1" aria-label="Previous game">${icon('next',17)}</button>
        ${slides.map(({title},i) => `<button type="button" aria-label="${escape(title)}" title="${escape(title)}" data-slide="${i}" aria-pressed="${i===0}"></button>`).join('')}
        <button type="button" data-step="1" aria-label="Next game">${icon('next',17)}</button>
      </div>
      <div class="gp-compare" role="group" aria-labelledby="gpCompareTitle">
        <div class="gp-compare-top">
          <h2 id="gpCompareTitle">Compare prices</h2>
          <a data-feature-history data-spotlight-link href="${href}">${icon('history',18)} History</a>
        </div>
        <div class="gp-quotes">${panel.rows}</div>
        <div class="gp-actions"><div class="gp-direct">${panel.button}</div>${alert}</div>
      </div>
    </div>
    <script type="application/json" id="gpSlides">${JSON.stringify(slides).replaceAll('<','\\u003c')}</script>
  </section>`;
}

// The compact card is used only in the homepage catalogue. Hover or focus reveals
// per-store details. The bookmark is a separate button outside the game link.
export function homeCard(game, offers, region, image, platforms, idx, money, escape, time) {
  const {bestOffer:best, digitalOffers} = offers;
  const name = escape(game.title);
  const active = best.verified;
  const deal = active && best.cut > 0;
  const slug = escape(game.slug);
  return `<article class="gp-tile" data-game-card="1" data-game-slug="${slug}">
    <a data-card-link href="/games/${slug}?country=${region.code}">
      <div class="gp-cover">
        <img src="${escape(cardArt(slug)||image)}" alt="" data-appid="${escape(game.steamAppId || '')}" data-title="${name}"
          onerror="window.__gpImgFallback(this)" width="680" height="340" loading="${idx<4?'eager':'lazy'}" decoding="async" />
        <div class="gp-tile-info">
          <span data-gp-year>${escape(String(game.year))}</span> · <span data-gp-platforms>${escape(platforms)}</span>
          <span data-card-store-pills>${digitalOffers.map(o => '<span>'+escape(o.store.replace(' Store',''))+': '+(o.verified?money(o.price,region):o.alternative?'Other edition':'Check store')+'</span>').join('')}</span>
          <span data-checked-at>${active && best.verifiedAt?'Checked '+time(best.verifiedAt):''}</span>
          <span data-signal>${offers.isAtHistoricalLow?'Tracked low':''}</span>
        </div>
        <span data-card-cut class="${deal?'':'hidden'}">${deal?'-'+best.cut+'%':''}</span>
      </div>
      <div class="gp-caption">
        <span data-card-mark>${active?icon(best.id,21):''}</span>
        <span class="sr-only" data-card-best-store>${active?escape(best.store):''}</span>
        <h3>${name}</h3>
        <span data-card-best-price>${active?money(best.price,region):'Check stores'}</span>
      </div>
    </a>
    <button type="button" data-bookmark aria-label="Save ${name} to library" aria-pressed="false">${icon('bookmark',21)}</button>
  </article>`;
}
