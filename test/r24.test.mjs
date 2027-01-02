import {homeData} from './home-data.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker/worker.mjs';
import { pricePanel, homeOrder, cardArt } from '../worker/spotlight.mjs';
import { navigation, icon } from '../worker/navigation.mjs';

const region = {code:'IN',currency:'INR'};
const escape = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const money = n => n===0?'FREE':'₹'+n;
const render = offers => pricePanel(offers, region, 'test-game', money, escape, icon);
const item = (id, price, extra={}) => ({
  id,price,regular:price,verified:true,
  store:({ps:'PlayStation Store',steam:'Steam',epic:'Epic Games Store',xbox:'Xbox Store'})[id],
  url:'https://'+({ps:'store.playstation.com',xbox:'www.xbox.com',steam:'store.steampowered.com',epic:'store.epicgames.com'})[id]+'/test',
  ...extra
});

test('compare panel ranks actual amounts before formatting, and links to the same cheapest offer',()=>{
  const offers=[item('steam',12),item('xbox',10.35),item('ps',10,{regular:20,cut:50})];
  const {rows,summary,button}=render(offers);
  assert.ok(rows.indexOf('PlayStation')<rows.indexOf('Xbox') && rows.indexOf('Xbox')<rows.indexOf('Steam'));
  assert.match(rows,/₹10\.35/);
  assert.match(summary,/<strong>₹10<\/strong><s>₹20<\/s><b>−50%<\/b>/);
  assert.match(button,/href="https:\/\/store\.playstation\.com\/test"/);
  assert.match(button,/rel="noopener noreferrer"/);
  assert.equal(offers[0].id,'steam');
  assert.equal((render([item('epic',0),item('steam',0)]).rows.match(/Best price/g)||[]).length,1);
  assert.match(render([item('epic',0)]).summary,/FREE/);
});

test('unavailable offers and alternative editions never win the featured deal',()=>{
  const rejected=[item('ps',1,{verified:false}),item('xbox',2,{restricted:true}),item('steam',3,{alternative:{}}),item('epic',NaN)];
  const {rows,summary,button}=render(rejected);
  assert.doesNotMatch(rows+summary+button,/Best price|₹|FREE|target="_blank"|NaN/);
  assert.match(button,/href="\/games\/test-game\?country=IN"/);
  const mixed=render([...rejected.slice(0,3),item('epic',4)]);
  assert.match(mixed.summary,/Epic Games/);
  assert.match(mixed.rows,/Check PlayStation, Xbox, Steam/);
  assert.doesNotMatch(mixed.rows,/₹[123]/);
});

test('deal links accept only secure store destinations and escape their query strings',()=>{
  for(const url of ['data:text/html,x','http://store.steampowered.com/','https://store.steampowered.com.fake.example/','https://www.xbox.com/test','not a url']){
    const {button,rows}=render([item('steam',1,{url})]);
    assert.doesNotMatch(button+rows,/target="_blank"/);
    assert.match(button,/View stores/);
    assert.ok(button.includes('data-spotlight-link'));
  }
  assert.match(render([item('steam',1,{url:'https://store.steampowered.com/test?a=1&b=2'})]).button,/\?a=1&amp;b=2/);
});

test('the illustrated opening row preserves catalogue identity and the order of the remaining games',()=>{
  const games=['one','two','hollow-knight','god-of-war','three','cyberpunk-2077','red-dead-redemption-2'].map(slug=>({slug}));
  const row=homeOrder(games);
  assert.deepEqual(row.slice(0,4).map(g=>g.slug),['cyberpunk-2077','red-dead-redemption-2','god-of-war','hollow-knight']);
  assert.deepEqual(row.slice(4),[games[0],games[1],games[4]]);
  assert.deepEqual(new Set(row),new Set(games));
  assert.equal(cardArt('one'),'');
});

test('the header keeps all store, guide and account actions with one set of controls',()=>{
  const html=navigation('/',region,'',false);
  for(const id of ['authBtn','alertsBtn','regionSelect','libraryTabBtn','searchInput','gpBrowse','gpMenu']){
    assert.equal(html.split('id="'+id+'"').length,2);
  }
  for(const url of ['/steam?country=IN','/epic?country=IN','/platform/playstation','/platform/xbox','/free-games','/physical-game-deals','/historical-lows','/best-open-world-deals','/games-under-500-india']){
    assert.ok(html.includes('href="'+url+'"'),url);
  }
  assert.ok(navigation('/deals',region,'',false).includes('id="sortSelect"'));
  assert.ok(!navigation('/epic',region,'',true).includes('id="sortSelect"'));
});

test('production shell loads one feature image, provides valid local assets and leaves all games searchable',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  const html=await (await worker.fetch(new Request('https://example.com/'),{}, {waitUntil:p=>p.catch(()=>{})})).text();
  const boot=await homeData(html,worker);
  const slides=JSON.parse(html.match(/id="gpSlides">(.*?)<\/script>/s)[1]);
  assert.equal(boot.buildVersion,'r26.4');
  assert.equal(new Set(boot.gridIds).size,1500);
  assert.equal(boot.gridIds.length,1500);
  assert.deepEqual(new Set(boot.gridIds),new Set(boot.catalog.map(g=>g.id)));
  const get=slug=>boot.catalog.find(g=>g.slug===slug);
  assert.equal(get('forza-horizon-6').psConceptId,'10016335');
  assert.equal(get('god-of-war').psConceptId,'227770');
  assert.equal((html.match(/<img src="\/r24\/art\/[^"]+(?<!-card)\.webp"/g)||[]).length,1);
  const assets=new Set(slides.map(s=>s.backdrop));
  for(const game of boot.catalog)if(cardArt(game.slug))assets.add(cardArt(game.slug));
  for(const asset of assets){
    const image=readFileSync(new URL('../public'+asset,import.meta.url));
    assert.equal(image.toString('ascii',8,12),'WEBP');
    assert.ok(image.length<500000);
  }
  const markup=html.split('<script id="gp-ssr-data"')[0];
  assert.equal((markup.match(/<button type="button" data-bookmark/g)||[]).length,24);
  assert.match(markup,/No verified price in INR yet/);
  const sprite=readFileSync(new URL('../public/r24/icons.svg',import.meta.url),'utf8');
  for(const [,id] of markup.matchAll(/icons\.svg#([\w-]+)/g))assert.ok(sprite.includes('id="'+id+'"'),id);
  const config=JSON.parse(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'));
  assert.equal(config.assets.directory,'./public');
  assert.equal(config.assets.not_found_handling,'none');
  assert.ok(config.triggers.crons.includes('*/15 * * * *'));
});

test('large digital deal pages keep every matching game in order and render only the first 24 cards',async t=>{
  const {collection}=await import('../worker/collection.mjs');
  const sample=collection.slice(0,30);
  const offers=Object.fromEntries(sample.map(({steamAppId},i)=>[
    'aaa-'+steamAppId,{steam:{
      verified:true,verifiedAt:new Date().toISOString(),currency:'INR',productId:steamAppId,
      price:30-i,regular:60,cut:Math.round((30+i)*100/60),url:'https://store.steampowered.com/app/'+steamAppId+'/'
    }}
  ]));
  const env={GAMEPULSE_PRICES:{get:async key=>key==='gp9:catalog:IN'?{offers,history:{}}:null}};
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
  for(const path of ['/deals','/steam-deals']){
    const response=await worker.fetch(new Request('https://example.org'+path+'?country=IN'),env,{waitUntil:p=>p.catch(()=>{})});
    assert.equal(response.status,200);
    const html=await response.text();
    const boot=JSON.parse(html.match(/id="gp-ssr-data"[^>]*>(.*?)<\/script>/s)[1]);
    assert.deepEqual(boot.gridIds,sample.map(g=>'aaa-'+g.steamAppId).reverse());
    assert.equal((html.match(/data-game-card="1"/g)||[]).length,24);
    assert.ok(html.includes('24 of 30 games'));
    assert.ok(html.includes('id="moreGames"'));
    assert.ok(html.includes('<noscript><ul>'));
    assert.ok(boot.regionalListing);
  }
});
