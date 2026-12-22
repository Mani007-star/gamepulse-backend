// Shared header and actions. The same navigation becomes the bottom bar on phones.
export function icon(name, size = 20) {
  return '<svg class="gp-icon" aria-hidden="true" width="'+size+'" height="'+size+'" fill="none"><use href="/r24/icons.svg#'+name+'"></use></svg>';
}

export const sortControl = `<label id="sortWrap" class="gp-sort">
  ${icon('sort',18)}
  <select id="sortSelect" aria-label="Sort games">
    <option value="featured">Featured</option>
    <option value="price_asc">Price low to high</option>
    <option value="price_desc">Price high to low</option>
    <option value="cut_desc">Biggest discount</option>
    <option value="newest">Newest first</option>
  </select>
</label>`;

const groups = [
  ['Stores', [
    ['/steam','Discover Steam','steam'], ['/epic','Discover Epic','epic'],
    ['/platform/playstation','PlayStation','ps'], ['/platform/xbox','Xbox','xbox'],
    ['/physical-game-deals','Physical deals','deals']
  ]],
  ['Deals', [
    ['/deals','All deals'], ['/steam-deals','Steam deals'], ['/epic-games-deals','Epic deals'],
    ['/ps5-deals','PS5 deals'], ['/xbox-deals','Xbox deals']
  ]],
  ['Explore', [
    ['/historical-lows','Historical lows'], ['/upcoming-games','Upcoming games'], ['/free-games','Free games'],
    ['/best-rpg-deals','Best RPG deals'], ['/best-open-world-deals','Open world deals'], ['/best-multiplayer-deals','Multiplayer deals']
  ]],
  ['By budget', [
    ['/games-under-500-india','Under ₹500'], ['/games-under-1000-india','Under ₹1,000'],
    ['/games-under-10-usd','Under $10'], ['/games-under-20-usd','Under $20']
  ]]
];

export function navigation(path, region, options, isDiscovery) {
  const isHome = path === '/';
  const current = url => path === url ? ' aria-current="page"' : '';
  const menu = groups.map(([label,links]) => `<section>
    <h2>${label}</h2>
    ${links.map(([url,name,mark]) => {
      const regional = url === '/steam' || url === '/epic';
      return `<a${current(url)} href="${url}${regional?'?country='+region.code:''}"${label==='By budget'?'':' data-region-link'}>${mark?icon(mark,17):''}${name}</a>`;
    }).join('')}
  </section>`).join('');

  return `<a href="#ssrMainContainer" class="gp-skip">Skip to games</a>
  <header class="gp-header">
    <div class="gp-shell gp-topbar">
      <a href="/" class="gp-brand" aria-label="GamePulse home" data-region-link>
        <svg aria-hidden="true" viewBox="0 0 48 34" width="44" height="34">
          <path d="M1 18h11L18 2l7 30 6-21 4 7h12" stroke="currentColor" stroke-width="3" fill="none" stroke-linejoin="round" stroke-linecap="round"/>
        </svg><span>Game<b>Pulse</b></span>
      </a>
      <nav id="dealTabs" aria-label="Main navigation">
        <a href="/" data-home data-region-link${current('/')}>${icon('home',23)}Home</a>
        <a href="/deals" data-deals data-region-link${current('/deals')}>${icon('deals',23)}Deals</a>
        <button id="gpBrowse" type="button" aria-expanded="false" aria-controls="gpMenu">${icon('discover',23)}Discover${icon('chevron',15)}</button>
        <button id="libraryTabBtn" type="button" aria-pressed="false">${icon('library',23)}Library<span id="libraryCount" hidden>0</span></button>
      </nav>
      <nav aria-label="Discover games" id="gpMenu" hidden>
        <button type="button" data-account>${icon('user',18)}<span>Sign in</span></button>
        ${menu}
      </nav>
      <form id="searchForm" action="/" method="get"${path==='/epic'?' hidden':''}>
        ${icon('search',19)}
        <input aria-label="Search games or genres" id="searchInput" name="q" type="search" autocomplete="off" placeholder="Search games" />
        <kbd aria-hidden="true">/</kbd>
        <span id="liveSearchStatus" class="hidden">Searching Steam…</span>
        <button type="button" id="gpSearchClose" aria-label="Close search">${icon('close')}</button>
      </form>
      <div class="gp-tools">
        <label class="gp-region"><span id="gpRegionCode" aria-hidden="true">${region.currency}</span>${icon('chevron',15)}
          <select id="regionSelect" aria-label="Select country and currency">${options}</select>
        </label>
        <button type="button" id="gpSearchButton" aria-label="Search games" aria-expanded="false" aria-controls="searchForm"${path==='/epic'?' hidden':''}>${icon('search',22)}</button>
        <button id="alertsBtn" aria-label="Price alerts" title="Price alerts" type="button">${icon('bell',22)}<span id="alertsCount" class="hidden">0</span></button>
        <button id="authBtn" type="button">Sign in</button>
      </div>
    </div>
    <span id="adminBackendBadge" class="hidden">Checking backend…</span>
  </header>
  ${isHome || isDiscovery ? '' : '<div class="gp-subnav">'+sortControl+'</div>'}`;
}
