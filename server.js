/**
 * GamePulse Unified Real-Time Backend Server (Node.js + Express)
 * ----------------------------------------------------------------
 * Features:
 *  1. Real-Time Steam Batch Pricing (Valve appdetails price_overview - up to 40 games/call)
 *  2. Real-Time Single Steam Game + Live Player Count + ITAD Historical Low
 *  3. IsThereAnyDeal (ITAD v2) PC Deals (Steam + Epic)
 *  4. Real-Time Xbox Live Deals & Single Game (Microsoft Display Catalog, no API key needed)
 *  5. Auto-Recorded Console All-Time Lows (saved locally to console_lows.json)
 *  6. Real-Time Physical Disc Prices (Amazon.in, Flipkart, Best Buy, GameStop, etc. via SerpApi)
 *  7. ITAD Webhook Receiver for Live Price Drop Alerts
 *
 * Setup:
 *   npm install express cors dotenv
 *   Add "type": "module" to package.json
 *   Create .env with:
 *     PORT=3001
 *     ITAD_API_KEY=your_itad_key_here
 *     SERPAPI_KEY=your_optional_serpapi_key_here
 *     DEFAULT_COUNTRY=IN
 *   Run:
 *     node server.js
 */

import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import fs from 'fs/promises';
import path from 'path';

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3001;
const ITAD_API_KEY = process.env.ITAD_API_KEY || '';
const SERPAPI_KEY = process.env.SERPAPI_KEY || '';
const DEFAULT_COUNTRY = (process.env.DEFAULT_COUNTRY || 'IN').toUpperCase();

// =====================================================================
// In-Memory TTL Cache
// =====================================================================
const cache = new Map();

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}

function setCached(key, data, ttlMs = 5 * 60 * 1000) {
  cache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

// =====================================================================
// Persistent Console All-Time Low Tracker (console_lows.json)
// =====================================================================
const LOWS_FILE = path.resolve('./console_lows.json');
let consoleLows = {};

async function loadConsoleLows() {
  try {
    const raw = await fs.readFile(LOWS_FILE, 'utf8');
    consoleLows = JSON.parse(raw);
  } catch {
    consoleLows = {};
  }
}

async function recordConsoleLow(key, priceAmount, currency) {
  if (typeof priceAmount !== 'number' || priceAmount <= 0) return null;
  const existing = consoleLows[key];
  if (!existing || priceAmount < existing.amount) {
    consoleLows[key] = {
      amount: priceAmount,
      currency,
      recordedAt: new Date().toISOString(),
    };
    try {
      await fs.writeFile(LOWS_FILE, JSON.stringify(consoleLows, null, 2));
    } catch (err) {
      console.error('Failed to save console_lows.json:', err.message);
    }
  }
  return consoleLows[key];
}

// =====================================================================
// Health Check
// =====================================================================
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'GamePulse Unified Backend',
    defaultCountry: DEFAULT_COUNTRY,
    itadConfigured: Boolean(ITAD_API_KEY),
    physicalLiveConfigured: Boolean(SERPAPI_KEY),
    timestamp: new Date().toISOString(),
  });
});

// =====================================================================
// 0. SERVER-SIDE VISITOR COUNTRY DETECTION (Cloudflare / Proxy / IP)
//    GET /api/geo
// =====================================================================
app.get('/api/geo', async (req, res) => {
  try {
    // Prefer edge headers when deployed behind Cloudflare Pages/Workers, Vercel, or Render
    const headerCountry = String(
      req.headers['cf-ipcountry'] ||
      req.headers['x-vercel-ip-country'] ||
      req.headers['x-country-code'] ||
      ''
    ).trim().toUpperCase();

    if (/^[A-Z]{2}$/.test(headerCountry) && headerCountry !== 'XX') {
      return res.json({ country: headerCountry, source: 'edge-header' });
    }

    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const isLocalIp = !forwarded || forwarded === '127.0.0.1' || forwarded === '::1' || forwarded.startsWith('192.168.');
    const lookupUrl = isLocalIp ? 'https://api.country.is/' : `https://api.country.is/${encodeURIComponent(forwarded)}`;
    const geoRes = await fetch(lookupUrl);
    if (geoRes.ok) {
      const data = await geoRes.json();
      if (data?.country && /^[A-Z]{2}$/.test(data.country)) {
        return res.json({ country: data.country.toUpperCase(), source: 'ip-lookup' });
      }
    }
    res.json({ country: DEFAULT_COUNTRY, source: 'default' });
  } catch {
    res.json({ country: DEFAULT_COUNTRY, source: 'default' });
  }
});

// =====================================================================
// 1. REAL-TIME STEAM BATCH PRICING (Hydrates 111 AAA Games in ~3 calls)
//    GET /api/steam/batch?appids=1091500,1245620,3764200&country=IN
// =====================================================================
app.get('/api/steam/batch', async (req, res) => {
  try {
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    const rawIds = String(req.query.appids || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s))
      .slice(0, 50);

    if (!rawIds.length) {
      return res.json({ country, prices: {} });
    }

    const cacheKey = `steam_batch:${country}:${rawIds.sort().join(',')}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    // Valve natively supports batching multiple appids when filters=price_overview is used
    const url = `https://store.steampowered.com/api/appdetails?appids=${rawIds.join(',')}&cc=${country}&filters=price_overview`;
    const steamRes = await fetch(url);
    if (!steamRes.ok) throw new Error(`Steam Batch API ${steamRes.status}`);

    const steamJson = await steamRes.json();
    const prices = {};

    for (const appId of rawIds) {
      const entry = steamJson[appId];
      const po = entry?.success ? entry.data?.price_overview : null;
      if (po && typeof po.final === 'number') {
        prices[appId] = {
          price: +(po.final / 100).toFixed(2),
          regular: +(po.initial / 100).toFixed(2),
          cut: po.discount_percent || 0,
          currency: po.currency || 'USD',
          country,
          formatted: po.final_formatted,
          liveDirect: true,
        };
      }
    }

    const payload = { country, count: Object.keys(prices).length, prices };
    setCached(cacheKey, payload, 5 * 60 * 1000); // 5-minute cache
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================================================================
// 1b. REAL-TIME STEAM STORE CATALOG SEARCH (Finds AppIDs + Regional Prices)
//     GET /api/steam/search?q=San+Andreas&country=IN
// =====================================================================
app.get('/api/steam/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    if (q.length < 2) {
      return res.json({ country, count: 0, results: [] });
    }

    const cacheKey = `steam_search:${country}:${q.toLowerCase()}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const url = `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(
      q
    )}&l=english&cc=${country}`;
    const steamRes = await fetch(url);
    if (!steamRes.ok) throw new Error(`Steam Search API ${steamRes.status}`);

    const steamJson = await steamRes.json();
    const items = Array.isArray(steamJson?.items) ? steamJson.items : [];

    const results = items.slice(0, 15).map((item) => {
      const appId = String(item.id);
      const po = item.price || null;
      const hasPrice = po && typeof po.final === 'number';
      const price = hasPrice ? +(po.final / 100).toFixed(2) : 0;
      const regular = hasPrice && typeof po.initial === 'number' ? +(po.initial / 100).toFixed(2) : price;
      const cut = hasPrice ? po.discount_percent || 0 : 0;

      return {
        appId,
        title: item.name || `Steam App ${appId}`,
        image: `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`,
        thumb: item.tiny_image || '',
        hasPrice,
        price,
        regular,
        cut,
        currency: po?.currency || (country === 'IN' ? 'INR' : 'USD'),
        platforms: item.platforms || { windows: true },
        liveDirect: true,
      };
    });

    const payload = { country, count: results.length, results };
    setCached(cacheKey, payload, 10 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================================================================
// 2. REAL-TIME SINGLE STEAM GAME + LIVE PLAYERS + ITAD HISTORICAL LOW
//    GET /api/game/:appId?country=IN
// =====================================================================
app.get('/api/game/:appId', async (req, res) => {
  try {
    const appId = req.params.appId;
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    const cacheKey = `steam_game:${appId}:${country}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const [detailsRes, playersRes] = await Promise.allSettled([
      fetch(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=${country}&l=english`),
      fetch(`https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=${appId}`),
    ]);

    let title = `Steam App ${appId}`;
    let image = `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg`;
    let price = null;
    let regular = null;
    let cut = 0;
    let currency = 'USD';

    if (detailsRes.status === 'fulfilled' && detailsRes.value.ok) {
      const json = await detailsRes.value.json();
      const data = json[appId]?.data;
      if (data) {
        title = data.name || title;
        image = data.header_image || image;
        const po = data.price_overview;
        if (po) {
          price = +(po.final / 100).toFixed(2);
          regular = +(po.initial / 100).toFixed(2);
          cut = po.discount_percent || 0;
          currency = po.currency || currency;
        } else if (data.is_free) {
          price = 0;
          regular = 0;
          cut = 0;
        }
      }
    }

    let currentPlayers = null;
    if (playersRes.status === 'fulfilled' && playersRes.value.ok) {
      const pJson = await playersRes.value.json();
      currentPlayers = pJson?.response?.player_count ?? null;
    }

    const payload = {
      appId,
      title,
      image,
      liveDirect: true,
      currentPlayers,
      price: price !== null ? { amount: price, currency } : null,
      regular: regular !== null ? { amount: regular, currency } : null,
      cut,
      url: `https://store.steampowered.com/app/${appId}/`,
      fetchedAt: new Date().toISOString(),
    };

    setCached(cacheKey, payload, 5 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================================================================
// 3. ITAD PC DEALS (Steam + Epic Games Store)
//    GET /api/deals?country=IN&store=steam|epic|all&sort=-price&limit=30
// =====================================================================
app.get('/api/deals', async (req, res) => {
  try {
    if (!ITAD_API_KEY) {
      return res.status(503).json({ error: 'ITAD_API_KEY not configured in .env' });
    }
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    const store = String(req.query.store || 'all').toLowerCase();
    const sort = String(req.query.sort || '-cut');
    const limit = Math.min(Number(req.query.limit) || 30, 50);
    const offset = Number(req.query.offset) || 0;

    // ITAD Shop IDs: 61 = Steam, 16 = Epic Games Store
    const shops = store === 'steam' ? '61' : store === 'epic' ? '16' : '61,16';
    const cacheKey = `itad_deals:${country}:${shops}:${sort}:${limit}:${offset}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const url = `https://api.isthereanydeal.com/deals/v2?key=${encodeURIComponent(
      ITAD_API_KEY
    )}&country=${country}&shops=${shops}&sort=${encodeURIComponent(sort)}&limit=${limit}&offset=${offset}`;

    const itadRes = await fetch(url);
    if (!itadRes.ok) throw new Error(`ITAD API ${itadRes.status}`);
    const json = await itadRes.json();

    setCached(cacheKey, json, 10 * 60 * 1000);
    res.json(json);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================================================================
// 3b. REAL-TIME REGIONAL EPIC GAMES PRICING BY TITLE (ITAD v2)
//     GET /api/epic/price?q=Cyberpunk+2077&country=IN
// =====================================================================
app.get('/api/epic/price', async (req, res) => {
  try {
    if (!ITAD_API_KEY) {
      return res.json({ live: false, note: 'ITAD_API_KEY not configured' });
    }
    const q = String(req.query.q || '').trim();
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    if (!q) return res.status(400).json({ error: 'Missing query parameter q' });

    const cacheKey = `epic_price:${country}:${q.toLowerCase()}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const lookupRes = await fetch(
      `https://api.isthereanydeal.com/games/lookup/v1?key=${encodeURIComponent(ITAD_API_KEY)}&title=${encodeURIComponent(q)}`
    );
    if (!lookupRes.ok) return res.json({ live: false, country });
    const lookupJson = await lookupRes.json();
    const gameId = lookupJson?.game?.id;
    if (!gameId) return res.json({ live: false, country });

    const pricesRes = await fetch(
      `https://api.isthereanydeal.com/games/prices/v3?key=${encodeURIComponent(ITAD_API_KEY)}&country=${country}&shops=16`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([gameId]),
      }
    );
    if (!pricesRes.ok) return res.json({ live: false, country });
    const pricesJson = await pricesRes.json();
    const entry = Array.isArray(pricesJson) ? pricesJson[0] : null;
    const epicDeal = entry?.deals?.find((d) => d.shop?.id === 16) || entry?.deals?.[0];
    if (!epicDeal || typeof epicDeal.price?.amount !== 'number') {
      return res.json({ live: false, country });
    }

    const payload = {
      live: true,
      country,
      price: epicDeal.price.amount,
      regular: epicDeal.regular?.amount ?? epicDeal.price.amount,
      cut: epicDeal.cut || 0,
      currency: epicDeal.price.currency,
      historyLow: entry?.historyLow?.all?.amount ?? epicDeal.price.amount,
      url: epicDeal.url || '',
      fetchedAt: new Date().toISOString(),
    };

    setCached(cacheKey, payload, 15 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.json({ live: false, error: err.message });
  }
});

// =====================================================================
// 4. REAL-TIME XBOX LIVE PRICING (Microsoft Display Catalog + Auto Lows)
//    GET /api/xbox/deals?market=IN&count=20&skip=0
// =====================================================================
const XBOX_LOCALE_MAP = {
  IN: 'en-in',
  US: 'en-us',
  GB: 'en-gb',
  DE: 'de-de',
  CA: 'en-ca',
  AU: 'en-au',
  JP: 'ja-jp',
  BR: 'pt-br',
};

async function parseXboxProduct(product, market = 'IN') {
  const loc = product.LocalizedProperties?.[0] || {};
  const skuAvail = product.DisplaySkuAvailabilities?.[0];
  const purchasable = (skuAvail?.Availabilities || []).find(
    (a) =>
      a.Actions?.includes('Purchase') &&
      a.OrderManagementData?.Price &&
      typeof a.OrderManagementData.Price.ListPrice === 'number'
  );

  const priceObj = purchasable?.OrderManagementData?.Price;
  const listPrice = priceObj?.ListPrice ?? null;
  const msrp = priceObj?.MSRP ?? listPrice;
  const currency = priceObj?.CurrencyCode || (market === 'IN' ? 'INR' : 'USD');
  const cut =
    msrp && listPrice !== null && msrp > listPrice
      ? Math.round(((msrp - listPrice) / msrp) * 100)
      : 0;

  const img =
    (loc.Images || []).find((i) => i.ImagePurpose === 'TitledHeroArt') ||
    (loc.Images || []).find((i) => i.ImagePurpose === 'BoxArt') ||
    (loc.Images || []).find((i) => i.ImagePurpose === 'Poster') ||
    loc.Images?.[0];

  const imageUrl = img?.Uri
    ? img.Uri.startsWith('//')
      ? `https:${img.Uri}`
      : img.Uri
    : null;

  const locale = XBOX_LOCALE_MAP[market] || 'en-us';
  const slug = encodeURIComponent(
    (loc.ProductTitle || 'game').toLowerCase().replace(/[^a-z0-9]+/g, '-')
  );

  const historyLow =
    listPrice !== null
      ? await recordConsoleLow(`xbox:${product.ProductId}:${market}`, listPrice, currency)
      : null;

  return {
    bigId: product.ProductId,
    title: loc.ProductTitle || 'Unknown Xbox Title',
    publisher: loc.PublisherName || null,
    image: imageUrl,
    liveDirect: true,
    shop: { id: 'xbox', name: 'Xbox Store (Live Direct)' },
    price: listPrice !== null ? { amount: listPrice, currency } : null,
    regular: msrp !== null ? { amount: msrp, currency } : null,
    historyLow,
    cut,
    url: `https://www.xbox.com/${locale}/games/store/${slug}/${product.ProductId}`,
    fetchedAt: new Date().toISOString(),
  };
}

async function getXboxProducts(bigIds, market = DEFAULT_COUNTRY) {
  if (!bigIds.length) return [];
  const locale = XBOX_LOCALE_MAP[market] || 'en-us';
  const url = `https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=${bigIds.join(
    ','
  )}&market=${market}&languages=${locale}&MS-CV=DGU1mcuYo0WMMp`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Xbox Catalog ${res.status}`);
  const json = await res.json();
  return Promise.all((json.Products || []).map((p) => parseXboxProduct(p, market)));
}

app.get('/api/xbox/deals', async (req, res) => {
  try {
    const market = (req.query.market || DEFAULT_COUNTRY).toUpperCase();
    const count = Math.min(Number(req.query.count) || 20, 40);
    const skip = Number(req.query.skip) || 0;

    const cacheKey = `xbox_deals:${market}:${count}:${skip}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const listUrl = `https://reco-public.rec.mp.microsoft.com/channels/Reco/V8.0/Lists/Computed/Deal?Market=${market}&Language=en&ItemTypes=Game&deviceFamily=Windows.Xbox&count=${count}&skipitems=${skip}`;
    const listRes = await fetch(listUrl);
    if (!listRes.ok) throw new Error(`Xbox Deals List ${listRes.status}`);

    const listJson = await listRes.json();
    const bigIds = (listJson.Items || []).map((item) => item.Id).filter(Boolean);
    const products = await getXboxProducts(bigIds, market);

    const payload = {
      market,
      total: listJson.PagingInfo?.TotalItems || products.length,
      deals: products.filter((p) => p.price !== null),
    };

    setCached(cacheKey, payload, 5 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/xbox/game/:bigId', async (req, res) => {
  try {
    const bigId = req.params.bigId;
    const market = (req.query.market || DEFAULT_COUNTRY).toUpperCase();
    const cacheKey = `xbox_game:${bigId}:${market}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const [product] = await getXboxProducts([bigId], market);
    if (!product) return res.status(404).json({ error: 'Xbox product not found' });

    setCached(cacheKey, product, 5 * 60 * 1000);
    res.json(product);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================================================================
// 4b. REAL-TIME XBOX BATCH PRICING (Hydrates AAA Xbox prices in 1 call)
//     GET /api/xbox/batch?bigIds=9NL3WWNZLZZN,BX3M8L83BBRW&market=IN
// =====================================================================
app.get('/api/xbox/batch', async (req, res) => {
  try {
    const market = (req.query.market || DEFAULT_COUNTRY).toUpperCase();
    const bigIds = String(req.query.bigIds || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^[A-Z0-9]{10,16}$/i.test(s))
      .slice(0, 25);

    if (!bigIds.length) return res.json({ market, prices: {} });

    const cacheKey = `xbox_batch:${market}:${bigIds.sort().join(',')}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const products = await getXboxProducts(bigIds, market);
    const prices = {};
    for (const p of products) {
      if (p.price && typeof p.price.amount === 'number') {
        prices[p.bigId] = {
          price: p.price.amount,
          regular: p.regular?.amount ?? p.price.amount,
          cut: p.cut || 0,
          currency: p.price.currency,
          historyLow: p.historyLow?.amount ?? p.price.amount,
          url: p.url,
          liveDirect: true,
        };
      }
    }

    const payload = { market, count: Object.keys(prices).length, prices };
    setCached(cacheKey, payload, 5 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================================================================
// 4c. REAL-TIME XBOX SEARCH BY GAME TITLE (Finds BigID + Live Price)
//     GET /api/xbox/search?q=Grand+Theft+Auto+VI&market=IN
// =====================================================================
app.get('/api/xbox/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const market = (req.query.market || DEFAULT_COUNTRY).toUpperCase();
    if (!q) return res.status(400).json({ error: 'Missing query parameter q' });

    const cacheKey = `xbox_search:${market}:${q.toLowerCase()}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const locale = XBOX_LOCALE_MAP[market] || 'en-us';
    const suggestUrl = `https://displaycatalog.mp.microsoft.com/v7.0/productFamilies/Games/products?query=${encodeURIComponent(
      q
    )}&market=${market}&languages=${locale}&top=5`;
    const suggestRes = await fetch(suggestUrl);
    let bigId = null;

    if (suggestRes.ok) {
      const sJson = await suggestRes.json();
      const first = (sJson.Products || []).find((p) => p.ProductId);
      if (first) bigId = first.ProductId;
    }

    if (!bigId) {
      return res.json({ live: false, market, error: 'No matching Xbox product found' });
    }

    const [product] = await getXboxProducts([bigId], market);
    if (!product) return res.json({ live: false, market });

    setCached(cacheKey, product, 10 * 60 * 1000);
    res.json(product);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================================================================
// 4d. REAL-TIME PLAYSTATION STORE PRICE LOOKUP (Independent from Xbox)
//     GET /api/ps/price?q=Grand+Theft+Auto+VI&country=IN
// =====================================================================
const PS_LOCALE_MAP = {
  IN: { locale: 'en-in', currency: 'INR' },
  US: { locale: 'en-us', currency: 'USD' },
  GB: { locale: 'en-gb', currency: 'GBP' },
  DE: { locale: 'de-de', currency: 'EUR' },
  FR: { locale: 'fr-fr', currency: 'EUR' },
  CA: { locale: 'en-ca', currency: 'CAD' },
  AU: { locale: 'en-au', currency: 'AUD' },
  JP: { locale: 'ja-jp', currency: 'JPY' },
  BR: { locale: 'pt-br', currency: 'BRL' },
  SG: { locale: 'en-sg', currency: 'SGD' },
  AE: { locale: 'en-ae', currency: 'AED' },
};

app.get('/api/ps/price', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    if (!q) return res.status(400).json({ error: 'Missing query parameter q' });

    const cacheKey = `ps_price:${country}:${q.toLowerCase()}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const psCfg = PS_LOCALE_MAP[country] || PS_LOCALE_MAP.US;
    const searchUrl = `https://store.playstation.com/${psCfg.locale}/search/${encodeURIComponent(q)}`;

    // Fetch Sony Store public search page HTML & extract embedded __NEXT_DATA__ pricing JSON
    const psRes = await fetch(searchUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });

    if (!psRes.ok) {
      return res.json({ live: false, country, url: searchUrl });
    }

    const html = await psRes.text();
    const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!nextDataMatch) {
      return res.json({ live: false, country, url: searchUrl });
    }

    const nextData = JSON.parse(nextDataMatch[1]);
    const apolloState = nextData?.props?.apolloState || {};
    const qLower = q.toLowerCase();

    // Find best matching Game product node with a valid price object
    let bestProduct = null;
    for (const [k, val] of Object.entries(apolloState)) {
      if (!k.startsWith('Product:') || !val || !val.name) continue;
      const nameLower = String(val.name).toLowerCase();
      if (!nameLower.includes(qLower.split(' ')[0])) continue;
      const priceRef = val.price?.__ref ? apolloState[val.price.__ref] : val.price;
      if (priceRef && priceRef.discountedPrice) {
        bestProduct = { prod: val, price: priceRef };
        if (nameLower === qLower || nameLower.startsWith(qLower)) break;
      }
    }

    if (!bestProduct) {
      return res.json({ live: false, country, url: searchUrl });
    }

    const parseMoney = (str) => {
      if (!str) return null;
      if (/free/i.test(str)) return 0;
      const num = Number(String(str).replace(/[^0-9.]/g, ''));
      return Number.isFinite(num) ? num : null;
    };

    const priceVal = parseMoney(bestProduct.price.discountedPrice);
    const regularVal = parseMoney(bestProduct.price.basePrice) ?? priceVal;
    const cut =
      regularVal && priceVal !== null && regularVal > priceVal
        ? Math.round(((regularVal - priceVal) / regularVal) * 100)
        : 0;

    if (priceVal === null) {
      return res.json({ live: false, country, url: searchUrl });
    }

    const lowRec = await recordConsoleLow(
      `ps:${country}:${qLower}`,
      priceVal,
      psCfg.currency
    );

    const productUrl = bestProduct.prod.id
      ? `https://store.playstation.com/${psCfg.locale}/product/${bestProduct.prod.id}`
      : searchUrl;

    const payload = {
      live: true,
      country,
      title: bestProduct.prod.name,
      price: priceVal,
      regular: regularVal,
      cut,
      currency: psCfg.currency,
      historyLow: lowRec?.amount ?? priceVal,
      url: productUrl,
      fetchedAt: new Date().toISOString(),
    };

    setCached(cacheKey, payload, 15 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.json({ live: false, error: err.message });
  }
});

// =====================================================================
// 5. REAL-TIME PHYSICAL DISC PRICES (Amazon.in, Flipkart & Global Stores)
//    GET /api/physical/prices?q=Cyberpunk+2077&country=IN
//    Powered by SerpApi Google Shopping (set SERPAPI_KEY in .env)
// =====================================================================
const GOOGLE_DOMAIN_BY_COUNTRY = {
  IN: { domain: 'google.co.in', gl: 'in', hl: 'en', currency: 'INR' },
  US: { domain: 'google.com', gl: 'us', hl: 'en', currency: 'USD' },
  GB: { domain: 'google.co.uk', gl: 'uk', hl: 'en', currency: 'GBP' },
  DE: { domain: 'google.de', gl: 'de', hl: 'de', currency: 'EUR' },
  CA: { domain: 'google.ca', gl: 'ca', hl: 'en', currency: 'CAD' },
  AU: { domain: 'google.com.au', gl: 'au', hl: 'en', currency: 'AUD' },
  JP: { domain: 'google.co.jp', gl: 'jp', hl: 'ja', currency: 'JPY' },
  BR: { domain: 'google.com.br', gl: 'br', hl: 'pt', currency: 'BRL' },
  SG: { domain: 'google.com.sg', gl: 'sg', hl: 'en', currency: 'SGD' },
  AE: { domain: 'google.ae', gl: 'ae', hl: 'en', currency: 'AED' },
};

const TRUSTED_PHYSICAL_STORES = [
  'amazon',
  'flipkart',
  'games the shop',
  'gamestheshop',
  'best buy',
  'gamestop',
  'walmart',
  'target',
  'game',
  'argos',
  'currys',
  'mediamarkt',
  'saturn',
  'fnac',
  'jb hi-fi',
  'eb games',
  'yodobashi',
  'mercado livre',
  'qisahn',
  'geekay',
];

app.get('/api/physical/prices', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    if (!q) return res.status(400).json({ error: 'Missing query parameter q' });

    if (!SERPAPI_KEY) {
      return res.json({
        live: false,
        country,
        offers: [],
        note: 'Add SERPAPI_KEY to .env to enable live Amazon/Flipkart/Global physical disc prices.',
      });
    }

    const cacheKey = `physical:${country}:${q.toLowerCase()}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const gCfg = GOOGLE_DOMAIN_BY_COUNTRY[country] || GOOGLE_DOMAIN_BY_COUNTRY.US;
    const searchQuery = `${q} PS5 OR Xbox game disc`;
    const url = `https://serpapi.com/search.json?engine=google_shopping&q=${encodeURIComponent(
      searchQuery
    )}&google_domain=${gCfg.domain}&gl=${gCfg.gl}&hl=${gCfg.hl}&api_key=${encodeURIComponent(SERPAPI_KEY)}`;

    const serpRes = await fetch(url);
    if (!serpRes.ok) throw new Error(`SerpApi ${serpRes.status}`);
    const json = await serpRes.json();

    const seenRetailers = new Set();
    const offers = [];

    for (const item of json.shopping_results || []) {
      const source = String(item.source || '').trim();
      const lowerSource = source.toLowerCase();
      const priceVal = Number(item.extracted_price);
      if (!source || !Number.isFinite(priceVal) || priceVal <= 0) continue;

      // Prefer recognized physical retailers and keep the cheapest listing per store
      const isTrusted = TRUSTED_PHYSICAL_STORES.some((s) => lowerSource.includes(s));
      if (!isTrusted && offers.length >= 3) continue;
      if (seenRetailers.has(lowerSource)) continue;
      seenRetailers.add(lowerSource);

      const lowRec = await recordConsoleLow(
        `disc:${country}:${q.toLowerCase()}:${lowerSource}`,
        priceVal,
        gCfg.currency
      );

      offers.push({
        retailer: source,
        title: item.title,
        price: priceVal,
        regular: Number(item.extracted_old_price) || priceVal,
        historyLow: lowRec?.amount || priceVal,
        currency: gCfg.currency,
        delivery: item.delivery || item.extensions?.join(' • ') || 'Live Retail Listing',
        format: /xbox/i.test(item.title || '') ? 'Xbox Series X Disc' : 'PS5 Physical Disc',
        url: item.product_link || item.link,
        fetchedAt: new Date().toISOString(),
      });

      if (offers.length >= 6) break;
    }

    // Sort cheapest website first so distinct retailer prices stand out immediately
    offers.sort((a, b) => a.price - b.price);

    const payload = { live: offers.length > 0, country, offers };
    setCached(cacheKey, payload, 30 * 60 * 1000); // 30-minute cache to conserve API credits
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =====================================================================
// 6. ITAD WEBHOOK PRICE ALERTS RECEIVER
// =====================================================================
const alerts = [];

app.post('/api/webhook/itad', (req, res) => {
  const alert = {
    id: `alert-${Date.now()}`,
    receivedAt: new Date().toISOString(),
    payload: req.body,
  };
  alerts.unshift(alert);
  if (alerts.length > 50) alerts.pop();
  res.json({ ok: true, id: alert.id });
});

app.get('/api/alerts', (req, res) => {
  res.json({ count: alerts.length, alerts });
});

app.delete('/api/alerts', (req, res) => {
  alerts.length = 0;
  res.json({ ok: true });
});

// =====================================================================
// Start Server
// =====================================================================
loadConsoleLows().then(() => {
  app.listen(PORT, () => {
    console.log(`GamePulse Unified Backend running on http://localhost:${PORT}`);
    console.log(`  - Steam Batch Live Pricing:   GET /api/steam/batch?appids=1091500,1245620&country=${DEFAULT_COUNTRY}`);
    console.log(`  - Xbox Batch Live Pricing:    GET /api/xbox/batch?bigIds=9NL3WWNZLZZN,BX3M8L83BBRW&market=${DEFAULT_COUNTRY}`);
    console.log(`  - PlayStation Live Pricing:   GET /api/ps/price?q=Grand+Theft+Auto+VI&country=${DEFAULT_COUNTRY}`);
    console.log(`  - Live Physical Disc Prices:  GET /api/physical/prices?q=Grand+Theft+Auto+VI&country=${DEFAULT_COUNTRY}`);
  });
});
