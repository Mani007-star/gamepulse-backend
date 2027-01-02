import {homeData} from './home-data.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/worker.mjs';

const complete = 'horizon-zero-dawn-complete-edition';
const remaster = 'horizon-zero-dawn-remastered';
const url = 'https://store.epicgames.com/en-US/p/' + remaster;
const remasterId = 'ea784aaca7084a2792d961faa0f5d5df';
const backupId = '11111111-2222-3333-4444-555555555555';
const detail = '/edge-api/detail?country=IN&slug=' + complete;
const page = '/games/' + complete + '?country=IN';
const article = html => html.match(/<article[^>]*id="ssr-game-article"[^>]*>(.*?)<\/article>/s)[1];
const time = (hours = 0) => new Date(Date.now() + hours * 3600000).toISOString();
const quote = (extra = {}) => ({
  epicSlug: remaster, productId: remasterId, title: 'Horizon Zero Dawn Remastered',
  country: 'IN', currency: 'INR', verified: true, verifiedAt: time(), price: 12.34, url, ...extra
});

function setup(t, offers = {}, request = () => null) {
  const saved = {'gp9:catalog:IN': {offers}};
  const env = {GAMEPULSE_PRICES: {
    get: async key => structuredClone(saved[key]),
    put: async (key, data) => { saved[key] = JSON.parse(data); }
  }};
  const ctx = {waitUntil: p => p.catch(() => {})};
  globalThis.caches = {default: {match: async () => undefined, put: async () => {}}};
  t.mock.method(globalThis, 'fetch', async target =>
    request(new URL(target)) || new Response(null, {status: 503}));
  const get = path => worker.fetch(new Request('https://example.org' + path), env, ctx);
  return {env,
    json: async path => (await get(path)).json(), html: async path => (await get(path)).text(),
    sync: async () => { await worker.scheduled({}, env, ctx); return saved['gp9:catalog:IN']; }
  };
}

test('the related search result is never mistaken for the missing original', async t => {
  const {json, html} = setup(t, {}, target => {
    if (target.hostname !== 'store.epicgames.com') return;
    if (!target.searchParams.get('query').includes('Horizon Zero Dawn Remastered')) return;
    const item = {
      id: remasterId, title: 'Horizon Zero Dawn™ Remastered', productSlug: remaster,
      status: 'ACTIVE', isCodeRedemptionOnly: false, effectiveDate: time(-1), expiryDate: null,
      offerType: 'BASE_GAME', categories: [{path: 'games'}],
      price: {totalPrice: {originalPrice: 1234, discountPrice: 1234, currencyCode: 'INR', currencyInfo: {decimals: 2}}}
    };
    const original = {...item, id: '5ce7e46378254948a5eb921ca32cf569',
      title: 'Horizon Zero Dawn™ Complete Edition', productSlug: complete, isCodeRedemptionOnly: true};
    return Response.json({data: {Catalog: {g0: {elements: [original]}, g1: {elements: [item]}}}});
  });
  const {offers} = await json(detail);
  assert.equal(offers.epic, undefined);
  assert.equal(offers.epicAlternative.price, 12.34);
  assert.equal(offers.epicAlternative.url, url);
  const markup = await html(page);
  assert.match(markup, /Other edition/);
  assert.match(article(markup), /Complete Edition requires a redemption code/);
  assert.match(markup, /Remastered Edition ₹12\.34/);
  assert.ok(markup.includes('href="' + url + '"'));
  const schema = JSON.parse(markup.match(/<script[^>]*type="application\/ld\+json">(.*?)<\/script>/s)[1]);
  assert.equal(schema['@graph'][1].offers, undefined);
});

test('a regional backup can supply the alternative and the original always takes priority', async t => {
  const offers = {'aaa-2561580': {epic: quote({
    productId: backupId, matchedSteamId: '2561580', title: undefined, url: 'https://itad.link/example'
  })}};
  const {json, html, env} = setup(t, offers);
  const catalog = (await json('/edge-api/catalog?country=IN')).offers;
  assert.equal(catalog['aaa-1151640'].epicAlternative.url, url);
  assert.equal(catalog['aaa-2561580'].epic.price, 12.34);
  assert.equal((await json(detail)).offers.epicAlternative.price, 12.34);
  const boot = await homeData(await html('/'),worker,env);
  assert.ok(boot.catalog.find(g => g.slug === remaster).stores.includes('epic'));
  assert.equal(boot.ssrLiveMap['aaa-1151640'].epicAlternative.price, 12.34);
  offers['aaa-1151640'] = {epic: quote({epicSlug: complete, productId: 'original',
    title: 'Horizon Zero Dawn Complete Edition', url: url.replace(remaster, complete), price: 1000})};
  // A pre-upgrade snapshot can contain a list price without a purchase check.
  const legacy = (await json(detail)).offers;
  assert.equal(legacy.epic, undefined);
  assert.equal(legacy.epicAlternative.price, 12.34);
  // If Epic reopens retail sales, the verified original takes priority again.
  offers['aaa-1151640'].epic.epicPurchaseVerified = true;
  const exact = (await json(detail)).offers;
  assert.equal(exact.epic.price, 1000);
  assert.equal(exact.epicAlternative, undefined);
  assert.doesNotMatch(article(await html(page)), /Remastered Edition ₹12\.34|Complete Edition requires a redemption code/);
});

test('a verified backup by title works without a snapshot or direct Epic response', async t => {
  const {json} = setup(t, {}, target => {
    if (target.pathname === '/api/epic/price' && target.searchParams.get('q') === 'Horizon Zero Dawn Remastered')
      return Response.json(quote({live: true, productId: backupId}));
  });
  const {offers} = await json(detail);
  assert.equal(offers.epic, undefined);
  assert.equal(offers.epicAlternative.url, url);
});

test('rejects stale, expired, wrong-region and wrong-edition quotes', async t => {
  const offers = {'aaa-2561580': {}};
  const {json} = setup(t, offers);
  for (const invalid of [{country: 'US'}, {currency: 'USD'}, {verifiedAt: time(-7)}, {verifiedAt: time(1)},
    {expiresAt: time(-1)}, {verified: false}, {productId: 'other'}, {epicSlug: complete},
    {title: 'Horizon Zero Dawn Remastered Upgrade'}, {matchedSteamId: '1151640'}]) {
    offers['aaa-2561580'].epic = quote(invalid);
    const result = (await json(detail)).offers;
    assert.equal(result.epicAlternative, undefined, JSON.stringify(invalid));
    assert.equal(result.epic, undefined);
  }
});

test('scheduled snapshots, coverage and price history count only the actual edition', async t => {
  const {json, sync} = setup(t, {
    'aaa-2561580': {epic: quote()},
    'aaa-1151640': {epic: quote({productId: backupId, matchedSteamId: '1151640', epicSlug: complete,
      title: 'Horizon Zero Dawn Complete Edition', url: url.replace(remaster, complete)})}
  });
  assert.equal((await json(detail)).offers.epicAlternative.price, 12.34);
  const snapshot = await sync();
  assert.equal(snapshot.history['aaa-2561580:epic'][0][1], 12.34);
  assert.equal(snapshot.history['aaa-1151640:epic'], undefined);
  assert.equal(snapshot.offers['aaa-1151640']?.epicAlternative, undefined);
  assert.equal((await json('/edge-api/status?country=IN')).stores.epic, 1);
});

test('a backend list price cannot stand in for confirmation of a retail offer', async t => {
  const original = quote({live: true, epicSlug: complete, productId: '5ce7e46378254948a5eb921ca32cf569',
    title: 'Horizon Zero Dawn Complete Edition', url: url.replace(remaster, complete)});
  const {json} = setup(t, {}, target => {
    if (target.pathname !== '/api/epic/price') return;
    if (target.searchParams.get('q') === original.title) return Response.json(original);
    return Response.json(quote({live: true}));
  });
  const before = (await json(detail)).offers;
  assert.equal(before.epic, undefined);
  assert.equal(before.epicAlternative.url, url);
  original.epicPurchaseVerified = true;
  const after = (await json(detail)).offers;
  assert.equal(after.epic.url, original.url);
  assert.equal(after.epicAlternative, undefined);
});

test('new India edition prices are display-only, bound to the correct game and country',async t=>{
  const {indiaEpicEdition}=await import('../epic-listings.mjs');
  let wrong=false;
  const {json,html}=setup(t,{},target=>{
    if(target.pathname!=='/api/epic/edition')return;
    const alt=indiaEpicEdition(target.searchParams.get('slug'));
    return Response.json(quote({live:true,productId:wrong?'wrong':alt.offerId,
      epicSlug:alt.slug,title:alt.title,url:alt.url}));
  });
  for(const slug of ['titanfall-2','dying-light-2-stay-human','dragon-age-origins']){
    wrong=false;
    const alt=indiaEpicEdition(slug);
    const path='/edge-api/detail?slug='+slug+'&country=';
    const {offers}=await json(path+'IN');
    assert.equal(offers.epic,undefined);
    assert.equal(offers.epicAlternative.price,12.34);
    assert.equal(offers.epicAlternative.url,alt.url);
    assert.ok(article(await html('/games/'+slug+'?country=IN')).includes(alt.label+' ₹12.34'));
    assert.equal((await json(path+'US')).offers.epicAlternative,undefined);
    wrong=true;
    assert.equal((await json(path+'IN')).offers.epicAlternative,undefined);
  }
});
