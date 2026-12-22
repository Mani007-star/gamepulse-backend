// Every slide refers to an existing catalogue game. No pricing lives in this module.
const slides=[
  ['elden-ring','ELDEN RING','#fbd483','#164849','Explore the Lands Between on PC, PlayStation and Xbox.'],
  ['cyberpunk-2077','Cyberpunk 2077','#ffee59','#452846','Take on Night City as a mercenary hunting for a second chance.'],
  ['hades','Hades','#ff775b','#612437','Fight your way out of the Underworld, one escape attempt at a time.'],
  ['god-of-war','God of War','#9cdcff','#22436a','Journey through the Norse wilds with Kratos and Atreus.']
];

function asset(id,filename){
  return 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/'+id+'/'+filename+'.jpg';
}

export function showcase(bySlug){
  const games=slides.map(([slug,title,glow,wash,copy])=>{
    const game=bySlug.get(slug);
    return {slug,title,glow,wash,copy:game.heroBlurb||copy,
      backdrop:asset(game.steamAppId,'library_hero'),cover:asset(game.steamAppId,'library_600x900')};
  });
  const stars=Array.from({length:64},(_,i)=>
    '<circle fill="currentColor" cx="'+(i*173%500)+'" cy="'+(i*i*81%343)+'" opacity="'+(0.24+(i%7)/10)+'" r="'+(i%7===0?1.9:.85)+'"/>'
  ).join('');
  const arrow='<svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" fill="none" stroke-width="2"><path d="m9 5 7 7-7 7"/></svg>';
  return `<div class="gp-stage" aria-hidden="true">
    <svg viewBox="0 0 500 350">${stars}<path fill="white" d="M80 128l2 9 9 2-9 2-2 9-2-9-9-2 9-2zm331-67 2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/></svg>
    <i class="gp-deck"></i><i class="gp-orbit"></i><i class="gp-orbit gp-second"></i>
    <div class="gp-box"><div class="gp-edge">${games[0].title}</div><div class="gp-top"></div>
      <div class="gp-face"><span>${games[0].title}</span><img width="600" height="900" fetchpriority="high" src="${games[0].cover}" onerror="if(this.dataset.fallback){this.hidden=true}else{this.dataset.fallback='1';this.src=this.src.replace('shared.fastly.steamstatic.com/store_item_assets','cdn.cloudflare.steamstatic.com/steam')}" alt=""></div>
    </div></div>
    <div class="gp-pager" role="group" aria-label="Featured game selection">
      <button type="button" data-step="-1" aria-label="Previous game" style="transform:rotate(180deg)">${arrow}</button>
      ${games.map((g,i)=>'<button type="button" aria-label="'+slides[i][1]+'" data-slide="'+i+'" aria-pressed="'+(i===0)+'"></button>').join('')}
      <button type="button" data-step="1" aria-label="Next game">${arrow}</button>
    </div><script type="application/json" id="gpSlides">${JSON.stringify(games).replaceAll('<','\\u003c')}</script>`;
}

export const filters=`<div class="gp-filters" role="group" aria-label="Filter games">
  <select aria-label="Collection" id="gpCollection"><option value="">All games</option><option value="added">Just added</option><option value="picks">Deal picks</option></select>
  <select aria-label="Store" id="gpStore"><option value="">All stores</option><option value="steam">Steam</option><option value="epic">Epic Games</option><option value="ps">PlayStation</option><option value="xbox">Xbox</option></select>
  <select aria-label="Genre" id="gpGenre"><option value="">All genres</option>${['Action','Adventure','RPG','Racing','Simulation','Strategy','Horror','Shooter','Puzzle','Open world','Multiplayer','Co-op'].map(g=>'<option value="'+g.toLowerCase()+'">'+g+'</option>').join('')}</select>
  <label class="gp-budget"><span id="gpCurrency"></span><input type="number" inputmode="decimal" aria-label="Maximum price" placeholder="Max price" id="gpMax" min="0" step="any"></label>
  <select aria-label="Discount" id="gpCut"><option value="">Any discount</option><option value="1">On sale</option><option value="25">25%+ off</option><option value="50">50%+ off</option><option value="75">75%+ off</option></select>
  <button type="button" id="gpLow" aria-pressed="false">Tracked lows</button>
  <button type="button" id="gpReset" data-reset hidden>Clear filters</button>
  <span id="gpCriteria" hidden>Deal picks are at a tracked low or at least 50% off with no lower paid price recorded for that store in your region.</span>
</div>`;

export const theme=`/* R23. Isolate perspective to the featured cover so sticky navigation,
   drawers and game dialogs keep their normal stacking contexts. */
:root{--mint:#63f5ce;--ink:#090b13;--panel:#131724;--line:#293143;--ice:#9aafff}
body.min-h-screen{background:radial-gradient(ellipse 80% 630px at 76% 0%,#25214a66,transparent),var(--ink);font-family:Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
body>header.sticky,body>header>div:nth-child(2){background:#0a0d17f2;border-color:#ffffff12}
body>header>div:first-child{padding-block:13px}
.gp-brand svg{filter:drop-shadow(0 0 9px #42f3c950)}
.gp-brand{letter-spacing:-1.3px}
#authBtn,.gp-actions a:first-child,#moreGames{background:linear-gradient(125deg,#89ffda,#46e9cb);border:1px solid #a3ffe3;color:#07231f;box-shadow:0 4px 18px #26eabe17,inset 0 -2px 1px #207d7133}
#searchInput,#regionSelect,#alertsBtn,#sortWrap select,header .gp-arrow{background:#151925;border-color:#303648}
#searchInput{box-shadow:inset 0 2px 5px #03051144;padding-right:56px}
#searchInput:focus{box-shadow:0 0 0 3px #5dffda1c}
#searchForm kbd{position:absolute;right:12px;top:50%;transform:translateY(-50%);font:12px system-ui;color:#bcc9dd;border:1px solid #424c63;border-radius:5px;padding:1px 7px;pointer-events:none}
#searchForm:focus-within kbd,#searchForm:has(input:not(:placeholder-shown)) kbd{display:none}
#dealTabs>.gp-current{background:#54efce13;box-shadow:inset 0 0 0 1px #4cfac833}
#dealTabs>*{color:#c2cadc}
.gp-categories .gp-arrow{flex-basis:32px;height:32px;border-radius:50%}
#ssrMainContainer>.gp-feature{--glow:#fbd483;--wash:#164849;position:relative;min-height:408px;display:flex;align-items:center;border-radius:26px;border:1px solid #ffffff29;background:radial-gradient(ellipse at 74% 40%,var(--wash),#111722 73%);box-shadow:inset 0 1px 1px #ffffff25,0 16px 46px #03040c50}
#ssrMainContainer.gp-filtered>.gp-feature{display:none}
.gp-feature>img{width:100%;height:100%;object-fit:cover;object-position:62% 46%;opacity:.79;mask-image:linear-gradient(90deg,transparent,#000 60%)}
.gp-feature:after{background:linear-gradient(90deg,#0c111efc 2%,#0d1421e8 22%,#0c122094 42%,#09101b1a 72%,#0b122652),linear-gradient(0deg,#080b16be,transparent 50%)}
.gp-feature-copy{position:relative;width:55%;max-width:650px;padding:42px clamp(26px,4vw,58px);z-index:2}
.gp-feature h1{font-size:clamp(40px,4.5vw,70px);line-height:1.02;letter-spacing:-.052em;margin:15px 0 14px;text-wrap:balance;text-shadow:0 4px 24px #0007;font-weight:850}
.gp-feature h1[data-long]{font-size:clamp(35px,3.6vw,52px)}
.gp-feature p{font-size:15px;line-height:1.6;color:#d0d8e6;max-width:420px}
.gp-feature .gp-kicker{font-size:10px;color:var(--mint);font-weight:800;letter-spacing:.19em;text-transform:uppercase;gap:11px}
.gp-kicker i{box-shadow:0 0 0 5px #60fddd1a,0 0 12px var(--mint)}
.gp-offer{margin:19px 0 22px}
.gp-offer strong{font-size:30px;letter-spacing:-1px;font-variant-numeric:tabular-nums}
.gp-offer span{color:#e0e6f5}
.gp-offer s{color:#bdc7d9}
.gp-actions a{min-height:46px;transition:transform .22s,box-shadow .22s}
.gp-actions a:hover{transform:translateY(-2px);box-shadow:0 6px 22px #64ffd521}
.gp-stage{--turn:0deg;--tip:0deg;--shine:30%;position:absolute;right:0;top:0;width:51%;height:100%;pointer-events:none;perspective:1050px;display:grid;place-items:center}
.gp-stage:before{content:"";position:absolute;inset:0;background:radial-gradient(ellipse 55% 61% at 50% 48%,var(--glow),transparent 86%);mix-blend-mode:screen;opacity:.38}
.gp-orbit{width:84%;position:absolute;top:43%;aspect-ratio:4/1;border-radius:50%;border:1px solid var(--glow);transform:rotate(-24deg);opacity:.62;box-shadow:0 0 9px color-mix(in srgb,var(--glow) 30%,transparent),inset 0 0 12px #fff1}
.gp-orbit:after,.gp-orbit:before{content:"";position:absolute;width:6px;height:6px;top:47%;left:-3px;background:white;box-shadow:0 0 10px 3px var(--glow);border-radius:50%}
.gp-orbit:before{left:auto;right:-3px}
.gp-orbit.gp-second{width:69%;transform:rotate(16deg);opacity:.33}
.gp-deck{position:absolute;bottom:8%;width:65%;height:14%;border-radius:50%;transform:rotate(-3deg);background:radial-gradient(ellipse,#010309ec 6%,#090b16bb 35%,#141a28a6 59%,var(--glow) 63%,transparent 65%);opacity:.8;filter:drop-shadow(0 0 9px var(--glow))}
.gp-box{position:relative;aspect-ratio:2/3;height:73%;max-height:327px;transform-style:preserve-3d;transform:translateY(-4%) rotateX(calc(7deg + var(--tip))) rotateY(calc(23deg + var(--turn))) rotateZ(7deg);transition:transform .38s cubic-bezier(.17,.76,.26,1)}
.gp-face,.gp-edge,.gp-top{position:absolute;background:#101923;border:1px solid #fff6}
.gp-face{inset:0;overflow:hidden;box-shadow:inset 0 0 0 2px #040611,0 26px 32px #03061188,0 0 26px #fff2;border-radius:6px}
.gp-face img,.gp-face:after,.gp-face span{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.gp-face span{display:grid;place-items:center;padding:14px;text-align:center;font:900 24px/1.2 system-ui;color:var(--glow);background:radial-gradient(ellipse at top,var(--wash),#080b15 87%)}
.gp-face:after{content:"";background:linear-gradient(122deg,#fff0 8%,#fff3 var(--shine),#fff0 calc(var(--shine) + 18%),transparent 84%,#d0fdff22);box-shadow:inset 2px 2px 4px #fff6,inset -2px -3px 5px #05071988,inset 0 0 0 4px #ffffff17;border-radius:inherit}
.gp-edge{display:flex;align-items:center;justify-content:center;inset:1px auto 1px 1px;width:19px;writing-mode:vertical-rl;transform-origin:left;transform:rotateY(90deg);background:linear-gradient(90deg,#273445,#0d111a 24%,#212938 80%,#45515c);border-radius:3px;color:#fff;font-size:9px;letter-spacing:.12em;text-transform:uppercase;font-weight:800}
.gp-top{inset:1px 2px auto;height:18px;transform:rotateX(-90deg);transform-origin:top;background:linear-gradient(#7e8c94,#182333 29%,#465766 84%,#d6e4eb);border-radius:3px}
.gp-stage svg{position:absolute;width:94%;height:96%;color:var(--glow);filter:drop-shadow(0 0 3px currentColor)}
.gp-pager{display:flex;align-items:center;position:absolute;right:20px;bottom:18px;background:#090d19d9;z-index:3;gap:3px;color:white;border:1px solid #ffffff30;border-radius:32px;padding:2px;box-shadow:0 6px 16px #0003}
.gp-pager button{height:36px;width:36px;border-radius:50%;display:grid;place-items:center;color:#eef4ff}
.gp-pager button:hover{background:#ffffff20}
.gp-pager [data-slide]{width:22px;border-radius:6px}
.gp-pager [data-slide]:before{content:"";height:5px;width:5px;border-radius:10px;background:#99a1b3;transition:width .24s}
.gp-pager [aria-pressed=true]:before{width:18px;background:var(--mint)}
@keyframes gp-rise{from{opacity:0;transform:translate3d(0,8px,0)}to{opacity:1;transform:none}}
@keyframes gp-drift{to{translate:0 -8px}}
@media(prefers-reduced-motion:no-preference){
.gp-feature-copy,.gp-pager,#comparisonModal:not(.hidden)>div,#alertsModal:not(.hidden)>div{animation:gp-rise .38s ease-out}
.gp-stage.is-visible .gp-box{animation:gp-drift 4.6s ease-in-out infinite alternate}
.gp-stage.is-visible svg{animation:gp-drift 3.2s ease-in-out infinite alternate-reverse}
}

.gp-stage{grid-template:100%/100%}
.gp-pager button:focus-visible,.gp-filters :focus-visible,.gp-nav-menu :focus-visible,#gpBrowse:focus-visible{outline:2px solid var(--mint);outline-offset:2px}
#ssrMainContainer .gp-guides{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;white-space:nowrap;padding:3px 1px}
.gp-guides a{background:#131725;border-color:#2b3144;transition:color .2s,border-color .2s;font-weight:600}
.gp-guides a:hover{border-color:var(--mint)}
.gp-guides strong{color:#ecf0ff}
.gp-trending{letter-spacing:-.045em;font-size:26px}
.gp-filters{display:flex;align-items:center;flex-wrap:wrap;gap:9px}
.gp-filters select,.gp-filters button,.gp-filters input,.gp-budget{background:#141928;border:1px solid #30374a;border-radius:10px;padding:9px 13px;font-size:13px;line-height:20px;color:#dce4f4;font-weight:600;max-width:100%}
.gp-filters select{cursor:pointer;padding-right:8px}
.gp-filters button[aria-pressed=true],.gp-filters select.active,.gp-budget:focus-within{background:#163733;border-color:#4fdabb;color:var(--mint)}
.gp-filters button:hover,.gp-filters select:hover{border-color:#7890ac}
.gp-budget{display:flex;align-items:center;gap:6px;padding-right:3px}
.gp-budget input{padding:0 2px;background:transparent;color:inherit;width:84px;border:none;outline:0}
.gp-budget input::placeholder{color:#bdc5db}
.gp-filters [data-reset]{background:transparent;color:var(--mint);border:0}
#gpCriteria{flex-basis:100%;grid-column:1/-1;color:#c4d1eb;font-size:13px;line-height:1.6}
.gp-filters [hidden],#moreGames[hidden],.gp-nav-menu[hidden],.gp-signal:empty,.gp-alert-status:empty{display:none}
.gp-nav-menu{position:absolute;top:100%;right:max(14px,calc((100% - 1230px)/2));min-width:min(480px,94vw);display:grid;grid-template-columns:1fr 1fr;background:#111623;box-shadow:0 18px 45px #0008;border:1px solid #323b50;border-radius:0 0 18px 18px;padding:10px;max-height:65dvh;overflow:auto}
.gp-nav-menu a,.gp-nav-menu button{color:#e5e9f7;text-align:left;font-size:13px;padding:12px 14px;font-weight:600;border-radius:8px}
.gp-nav-menu :is(a,button):hover{background:#232d40;color:var(--mint)}
#gpBrowse{color:#c2cde3;display:flex;align-items:center;gap:6px;padding:8px;flex-shrink:0;font-size:13px;font-weight:650;border-radius:10px}
#gpBrowse[aria-expanded=true]{background:#25344a;color:var(--mint)}
[data-game-card]{background:linear-gradient(150deg,#1a2031,#101421 84%);border-radius:18px;border:1px solid #2b3146;box-shadow:0 4px 12px #03041155,inset 0 1px #ffffff08;transition:border-color .24s,box-shadow .24s,transform .3s}
[data-game-card]>div:first-child>div:first-child{aspect-ratio:2.1}
[data-game-card] img{transition:transform .48s cubic-bezier(.17,.7,.25,1)}
[data-game-card] h3{letter-spacing:-.025em;font-size:16px;line-height:1.38}
[data-game-card] [data-gp-year],[data-game-card] [data-gp-platforms]{font-size:10px;border-radius:6px;background:#070a14cf}
[data-game-card] [data-card-cut]{background:var(--mint);color:#05271e;font-weight:850;box-shadow:0 3px 8px #00160a30}
[data-game-card]>div:last-child>span{background:#252e43;border-color:#37455f;color:#e4ebff}
[data-game-card] [data-card-best-price].text-base{font-size:21px;letter-spacing:-.035em}
[data-card-best-store], [data-checked-at]{color:#a9b5cd}
[data-checked-at]{font-weight:450}
.gp-signal{color:#75f4d3;font-size:11px;display:block;font-weight:700;margin-top:5px}
.gp-advice{display:flex;gap:12px;padding:13px 15px;border-radius:14px;background:linear-gradient(100deg,#0e3735,#122637);border:1px solid #2c5555;color:#daf9f7;font-size:13px;line-height:1.6;align-items:center}
.gp-advice svg{color:var(--mint);min-width:24px}
.gp-advice b{color:var(--mint)}
.gp-alert-status{display:block;margin-top:6px;font-size:12px;font-weight:600;color:#cad7f0}
.gp-alert-status.hit,#alertsBtn[data-hit=true]{color:var(--mint)}
#alertsBtn[data-hit=true]{box-shadow:0 0 0 1px var(--mint)}
#alertsBtn[data-hit=true] #alertsCount{background:var(--mint);color:#08251c}
#gpNotice{position:fixed;bottom:24px;left:50%;translate:-50% 0;width:max-content;max-width:92%;background:#102f30;color:#ccfff0;box-shadow:0 16px 48px #02041180;border:1px solid #387c72;border-radius:14px;font-size:14px;padding:13px 18px;z-index:70;cursor:pointer}
#gpNotice:empty{display:none}
#comparisonModal>div,#alertsModal>div,#authModal>div,#ssr-game-article{background:linear-gradient(145deg,#191f32,#0d1120 80%);border-color:#303951;box-shadow:0 25px 80px #03040b55}
#ssr-game-article .bg-slate-950,#modalBody .bg-slate-950{background:#0c1020;border-color:#313950}
#ssr-game-article a.bg-indigo-600,#modalBody :is(a,button).bg-indigo-600,#authModal button.bg-indigo-600{background:linear-gradient(120deg,#67f9cf,#58dfe6);color:#09242c}
#modalAlertTarget{min-height:30px}
#modalSetAlertBtn{min-height:32px}
@media(hover:hover) and (prefers-reduced-motion:no-preference){
[data-game-card]:hover{border-color:#66eccc96;box-shadow:0 17px 35px #0005,0 0 22px #5cfee710;transform:perspective(850px) translateY(-5px) rotateX(1.8deg)}
[data-game-card]:hover img{transform:scale(1.06)}
}
@media(max-width:1023px){
.gp-feature-copy{padding:30px;width:55%}
#ssrMainContainer>.gp-feature{min-height:368px}
.gp-actions a{padding:11px 13px}
.gp-stage{right:-3%}
.gp-box{height:66%}
.gp-filters{gap:7px}
}
@media(max-width:760px){
#ssrMainContainer>.gp-feature{min-height:0;display:block;border-radius:20px}
#ssrMainContainer.gp-filtered>.gp-feature{display:none}
.gp-feature>img{height:74%;mask-image:none;opacity:.92;object-position:center 36%}
.gp-feature:after{background:linear-gradient(0deg,#0d1421 26%,#0d1421cd 40%,transparent 75%)}
.gp-stage{width:100%;height:238px;top:0;right:0}
.gp-box{height:76%;translate:0 4px}
.gp-edge{font-size:7px;width:13px}
.gp-top{height:12px}
.gp-orbit{max-width:320px}.gp-deck{max-width:240px}
.gp-feature-copy{width:100%;padding:226px 19px 19px}
.gp-feature h1,.gp-feature h1[data-long]{font-size:clamp(28px,7.8vw,38px);margin:9px 0 8px}
.gp-feature .gp-kicker{font-size:9px}
.gp-offer{gap:8px;margin:6px 0 13px}
.gp-offer strong{font-size:23px}
.gp-offer span,.gp-offer s{font-size:12px}
.gp-actions a{flex:auto;justify-content:center;min-height:43px;font-size:13px;padding:10px 11px}
.gp-pager{bottom:auto;top:12px;right:11px;gap:0;padding:0}
.gp-pager [data-slide]{width:15px}
.gp-pager [aria-pressed=true]:before{width:11px}
.gp-trending{font-size:20px}.gp-trending+span{font-size:11px}
#searchForm kbd{display:none}
.gp-filters{display:grid;grid-template-columns:1fr 1fr}
.gp-filters select,.gp-filters button,.gp-budget{min-width:0;min-height:43px;font-size:13px;padding:8px 9px}
.gp-budget input{width:100%;min-width:0;font-size:16px}
.gp-nav-menu{left:10px;right:10px;min-width:0}
#gpBrowse{font-size:0;padding:6px;gap:0}
#modalAlertTarget{font-size:16px}
}
@media(max-width:479px){
.gp-categories{gap:4px}
.gp-categories .gp-arrow{flex-basis:27px}
#sortWrap select{width:100%;font-size:11px}
.gp-brand{font-size:19px}
#authBtn{padding-inline:9px}
}
@media(prefers-reduced-motion:reduce){
.gp-stage *,.gp-pager *,.gp-actions a,[data-game-card],[data-game-card] img{transition:none!important;animation:none!important}
.gp-actions a:hover,[data-game-card]:hover,[data-game-card]:hover img{transform:none!important}
}
`;

export const client=String.raw`
// Feature controls are manual. Keep the page still when it is out of sight.
function initShowcase(){
  var section=document.querySelector('.gp-feature');
  if(!section)return;
  var games=JSON.parse(document.getElementById('gpSlides').textContent);
  var stage=section.querySelector('.gp-stage'),active=0,frame=0;
  var quiet=window.matchMedia('(prefers-reduced-motion: reduce)');
  var fine=window.matchMedia('(hover:hover) and (pointer:fine)');
  var heading=section.querySelector('h1');
  heading.setAttribute('aria-live','polite');
  function show(i){
    active=(i+games.length)%games.length;
    var item=games[active],copy=section.querySelector('.gp-feature-copy');
    heading.textContent=item.title;
    heading.toggleAttribute('data-long',item.title.length>12);
    copy.querySelector('p').textContent=item.copy;
    copy.querySelector('a').setAttribute('href','/games/'+item.slug);
    copy.querySelector('[data-pick]').dataset.pick=item.slug;
    section.style.setProperty('--wash',item.wash);
    section.style.setProperty('--glow',item.glow);
    stage.querySelector('.gp-edge').textContent=stage.querySelector('.gp-face span').textContent=item.title;
    var image=stage.querySelector('img'),scene=section.querySelector(':scope > img');
    delete image.dataset.fallback;image.hidden=false;image.src=item.cover;
    scene.style.display='';scene.src=item.backdrop;
    section.querySelectorAll('[data-slide]').forEach(function(el,n){el.setAttribute('aria-pressed',String(n===active))});
    updateFeaturePrice();
    if(!quiet.matches&&copy.animate){
      copy.animate([{opacity:.45,translate:'0 6px'},{opacity:1,translate:'0 0'}],{duration:260,easing:'ease-out'});
      stage.animate([{opacity:.35,translate:'13px 0'},{opacity:1,translate:'0 0'}],{duration:330,easing:'ease-out'});
    }
  }
  section.querySelector('.gp-pager').addEventListener('click',function(e){
    var button=e.target.closest('button');if(button)show(button.dataset.step?active+Number(button.dataset.step):Number(button.dataset.slide));
  });
  if('IntersectionObserver' in window)new IntersectionObserver(function(entries){
    stage.classList.toggle('is-visible',entries[0].isIntersecting);
  }).observe(stage);
  section.addEventListener('pointermove',function(e){
    if(frame||quiet.matches||!fine.matches)return;
    frame=requestAnimationFrame(function(){
      frame=0;
      var rect=section.getBoundingClientRect(),x=(e.clientX-rect.left)/rect.width,y=(e.clientY-rect.top)/rect.height;
      stage.style.setProperty('--turn',((x-.5)*18)+'deg');
      stage.style.setProperty('--tip',((.5-y)*12)+'deg');
      stage.style.setProperty('--shine',(15+x*50)+'%');
    });
  },{passive:true});
  section.addEventListener('pointerleave',function(){
    cancelAnimationFrame(frame);frame=0;
    ['--turn','--tip','--shine'].forEach(function(k){stage.style.removeProperty(k)});
  });
}
function initBrowse(){
  var btn=document.getElementById('gpBrowse'),panel=document.getElementById('gpMenu');
  function toggle(open){
    panel.hidden=!open;
    btn.setAttribute('aria-expanded',String(open));
  }
  document.querySelectorAll('#dealTabs > *').forEach(function(el){
    if(el.tagName==='A'){
      var link=el.cloneNode(true);link.className='';panel.appendChild(link);
    }else if(el.id==='libraryTabBtn'){
      var action=document.createElement('button');action.type='button';action.textContent='My library';
      action.onclick=function(){el.click()};panel.appendChild(action);
    }
  });
  btn.onclick=function(){toggle(panel.hidden)};
  document.addEventListener('click',function(e){if(!btn.contains(e.target))toggle(false)});
  document.addEventListener('focusin',function(e){if(!panel.hidden&&!btn.contains(e.target)&&!panel.contains(e.target))toggle(false)});
  document.addEventListener('keydown',function(e){
    if(e.key==='Escape'&&!panel.hidden){toggle(false);btn.focus()}
    if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.target.matches('input,textarea,select,[contenteditable]')&&dom.searchInput?.offsetWidth&&!document.querySelector('.fixed.inset-0.flex')){
      e.preventDefault();dom.searchInput.focus();dom.searchInput.select();
    }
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
  return !!(storeFilter&&(collectionFilter.value||storeFilter.value||genreFilter.value||cutFilter.value||maxFilter.value||lowFilter.getAttribute('aria-pressed')==='true'));
}
function scheduleDraw(){
  cancelAnimationFrame(lastFilterFrame);
  lastFilterFrame=requestAnimationFrame(function(){redraw(true)});
}
function initFilters(){
  if(!storeFilter)return;
  if(dom.liveSearchSection)document.getElementById('ssrMainContainer').after(dom.liveSearchSection);
  document.getElementById('gpCurrency').textContent=getRegion().symbol;
  [collectionFilter,storeFilter,genreFilter,cutFilter].forEach(function(el){el.onchange=scheduleDraw});
  maxFilter.oninput=scheduleDraw;
  lowFilter.onclick=function(){lowFilter.setAttribute('aria-pressed',String(lowFilter.getAttribute('aria-pressed')!=='true'));redraw(true)};
  clearFilters.onclick=function(){
    collectionFilter.value=storeFilter.value=genreFilter.value=cutFilter.value=maxFilter.value='';
    lowFilter.setAttribute('aria-pressed','false');
    redraw(true);collectionFilter.focus();
  };
}
function gameList(){
  var query=searchKey(gridQuery),words=query.split(' ').filter(Boolean);
  var focus=storeFocusKey(),genre=searchKey(genreFilter?.value),cut=Number(cutFilter?.value||0);
  var max=maxFilter&&maxFilter.value!==''?Math.max(0,Number(maxFilter.value)):Infinity;
  var low=lowFilter?.getAttribute('aria-pressed')==='true';
  var picks=collectionFilter?.value==='picks',added=collectionFilter?.value==='added';
  var priced=picks||cut||low||max!==Infinity||!!storeFilter?.value;
  if(storeFilter){
    clearFilters.hidden=!filterActive();
    if(!clearFilters.hidden||state.showingLibrary)dom.liveSearchSection?.classList.add('hidden');
    document.getElementById('gpCriteria').hidden=!picks;
    [collectionFilter,storeFilter,cutFilter,genreFilter].forEach(function(el){el.classList.toggle('active',!!el.value)});
  }
  var scores=new Map(),values=new Map();
  var list=boot.gridIds.map(function(id){return byId.get(id)}).filter(function(g){
    if(!g||added&&!g.recent||state.showingLibrary&&!state.library.includes(g.id))return false;
    var doc=index.get(g.id);
    if(genre&&!doc.tags.includes(genre))return false;
    if(query){
      var abbreviated=query.length>=2&&doc.alias===query.replaceAll(' ','');
      if(!abbreviated&&!words.every(function(w){return doc.hay.includes(w)}))return false;
      scores.set(g,doc.title===query?5:doc.title.startsWith(query)?4:abbreviated?3:doc.title.includes(query)?2:1);
    }
    if(priced||gridMode!=='featured'&&gridMode!=='newest'){
      var m=computeOffers(g),o=focus?m.digital.find(function(d){return d.id===focus}):m.best;
      if(priced&&(!o?.verified||o.price>max||(o.cut||0)<cut||low&&!priceInsight(o)?.low))return false;
      if(picks){
        var insight=priceInsight(o);
        if(!insight||insight.gap||(!insight.low&&o.price*2>o.regular))return false;
      }
      values.set(g,o?.verified?o:{price:null,cut:0});
    }
    return true;
  });
  if(gridMode==='featured'){
    if(query)list.sort(function(a,b){return scores.get(b)-scores.get(a)});
    else if(picks)list.sort(function(a,b){return values.get(b).cut-values.get(a).cut});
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
    var best=computeOffers(game).best;
    var result=alertState(al,region,best);
    if(result==='other'||result==='waiting')return;
    var key='gp_reached_'+al.id+'_'+region.code;
    if(result==='tracking'){if(safeStoreGet(key,''))safeStoreSet(key,'');return}
    hits.push(al);
    if(safeStoreGet(key,'')!==String(al.target)){
      notice.dataset.alert=al.id;
      notice.dataset.target=String(al.target);
      notice.textContent=al.title+' reached your target at '+formatMoney(best.price,region)+' · View alerts';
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
  var game=byId.get(al.gameId),region=getRegion(),offer=game&&computeOffers(game).best;
  var status=alertState(al,region,offer);
  var label=status==='other'?'Switch to '+(al.country||al.currency)+' to check':status==='waiting'?'Awaiting a verified offer':
    (status==='reached'?'Target reached · ':'Current best · ')+formatMoney(offer.price,region)+' on '+offer.store;
  return '<span class="gp-alert-status '+(status==='reached'?'hit':'')+'">'+esc(label)+'</span>';
}
`;
