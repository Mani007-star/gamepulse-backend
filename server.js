import { addEpicMatches, exactGame, lookupTitles, regionalMatches, publicEpicDeal } from './epic-backup.mjs';
import { epicListings as reviewedEpicListings, requiresEpicPurchaseCheck, epicReviewReason, indiaEpicEdition, indiaProducts } from './epic-listings.mjs';
import { steamCorrections, browseURL, steamPrice, steamAlternative, steamRestriction, steamRetryAt } from './steam-pricing.mjs';
import { createSteamCatalogue } from './steam-catalogue.mjs';
import { createStoreCache, titleKey } from './epic-pricing.mjs';
import { collection } from './worker/collection.mjs';
import { releases } from './worker/releases.mjs';
import { additions } from './worker/catalogue.mjs';
/**
 * GamePulse Unified Real-Time Backend Server (Node.js + Express)
 * Build: r18-stores-r26.2
 * ----------------------------------------------------------------
 * Features:
 *  1. Permanent Verified Product ID Registry (Steam AppID, Xbox BigID, PS Concept ID & Regional Product IDs)
 *  2. Alternative Title & Renamed Game Matching + PS5 vs PS4 Version Differentiation
 *  3. Strict Standalone Base-Game Verification (Blocks DLCs, Deluxe Kits, Upgrades, Demos)
 *  4. Subscription Price Detection (Separates PS Plus / Game Pass / Trials from Purchase Prices)
 *  5. 4-Layer PlayStation Store Extractor with Automatic URL-Change Recovery
 *  6. Authorized Physical Disc Retailer Allowlist + MSRP Sanity Bounds
 *  7. Automatic Historical Low Audit & Quarantine (console_lows_quarantine.json)
 */

import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import fs from 'fs/promises';
import path from 'path';

dotenv.config();

const app = express();
app.use(cors());
app.disable('x-powered-by');
// These optional administrative and notification routes are unused by Worker R9.
app.use(['/api/audit','/api/alerts','/api/webhook'], (req,res,next) => {
  const token = process.env.GAMEPULSE_BACKEND_TOKEN;
  if (!token || token.length < 32 || req.get('Authorization') !== 'Bearer ' + token)
    return res.sendStatus(404);
  next();
});
app.use(express.json({limit:'32kb'}));
app.use('/api', (req,res,next) => {
  for (const key of ['country','market']) {
    const value = req.query[key];
    if (value !== undefined && (typeof value !== 'string' || !Object.hasOwn(PS_LOCALE_MAP, value.toUpperCase())))
      return res.status(400).json({error:'Unsupported region'});
  }
  for (const key of ['q','title']) {
    const value = req.query[key];
    if (value !== undefined && (typeof value !== 'string' || value.length > 160))
      return res.status(400).json({error:'Invalid title'});
  }
  next();
});
const fetch = (url, opts = {}) => globalThis.fetch(url, {...opts,signal: AbortSignal.timeout(5500)});
const inFlight = new Map();
function shared(key, run) {
  if (!inFlight.has(key)) inFlight.set(key, Promise.resolve().then(run).finally(()=>inFlight.delete(key)));
  return inFlight.get(key);
}
let pendingWrite = Promise.resolve();
function saveJson(file, data) {
  const job = pendingWrite.then(async () => {
    await fs.writeFile(file+'.tmp', JSON.stringify(data));
    await fs.rename(file+'.tmp',file);
  });
  pendingWrite = job.catch(()=>{});
  return job;
}


const PORT = process.env.PORT || 3001;
const ITAD_API_KEY = process.env.ITAD_API_KEY || '';
const SERPAPI_KEY = process.env.SERPAPI_KEY || '';
const DEFAULT_COUNTRY = (process.env.DEFAULT_COUNTRY || 'IN').toUpperCase();
const BUILD_VERSION = 'r18-stores-r26.2';

// =====================================================================
// In-Memory TTL Cache (v8 — purged on restart & validated on read/write)
// =====================================================================
const apiCache = new Map();

function getCached(key) {
  const entry = apiCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    apiCache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key, value, ttlMs = 5 * 60 * 1000) {
  if (!value || typeof value !== 'object') return;
  if (apiCache.size >= 2500 && !apiCache.has(key)) apiCache.delete(apiCache.keys().next().value);
  apiCache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

// =====================================================================
// Persistent Console All-Time Low Tracker & Verified Product Mappings
// =====================================================================
const LOWS_FILE = path.resolve('./console_lows.json');
const LOWS_QUARANTINE_FILE = path.resolve('./console_lows_quarantine.json');
const VERIFIED_MAPPINGS_FILE = path.resolve('./verified_ps_mappings.json');
let consoleLows = {};
let learnedPsMappings = {};

async function loadLearnedPsMappings() {
  try {
    const raw = await fs.readFile(VERIFIED_MAPPINGS_FILE, 'utf8');
    learnedPsMappings = JSON.parse(raw) || {};
  } catch {
    learnedPsMappings = {};
  }
}

async function persistLearnedPsMapping(slug, country, mappingData) {
  if (!slug || !mappingData || !mappingData.url) return;
  const key = `${slug}:${country}`;
  learnedPsMappings[key] = {
    ...mappingData,
    updatedAt: new Date().toISOString(),
  };
  try {
    await saveJson(VERIFIED_MAPPINGS_FILE, learnedPsMappings);
  } catch {}
}

// =====================================================================
// 1. PERMANENT VERIFIED STANDALONE BASE GAME PRODUCT ID REGISTRY
//    Covers ALL PlayStation (PS5/PS4), Xbox & Steam titles + Alt Titles
// =====================================================================
const VERIFIED_PRODUCT_REGISTRY = [
  { key: '3764200', slug: 'resident-evil-requiem', stores: ["steam", "ps", "xbox"], title: 'Resident Evil Requiem', altTitles: ['Resident Evil Requiem PS5', 'Resident Evil 9'], steamAppId: '3764200', xboxBigId: '9NMFWR0NRLZS', xboxTitle: "Resident Evil Requiem", psConceptId: '10015533', psRegionProductIds: { IN: 'EP0102-PPSA25337_00-REREQUIEM0000000', US: 'UP0102-PPSA25336_00-REREQUIEM0000000' }, edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  { key: '3321460', slug: 'crimson-desert', stores: ["steam", "ps", "xbox"], title: 'Crimson Desert', altTitles: ['Crimson Desert Enhanced', 'Crimson Desert PS5', 'Crimson Desert Standard Edition'], steamAppId: '3321460', xboxBigId: '9P6HVHDP2PGK', xboxTitle: "Crimson Desert Enhanced", psConceptId: '10006794', psRegionProductIds: { IN: 'UP4162-PPSA25286_00-0653729629077452', US: 'UP4062-PPSA14943_00-CRIMSONDESERT000' }, edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  { key: '2483190', slug: 'forza-horizon-6', stores: ["steam", "xbox", "ps"], title: 'Forza Horizon 6', altTitles: ['Forza Horizon 6 PS5', 'Forza Horizon 6 Standard Edition'], steamAppId: '2483190', xboxBigId: '9N431PX143P8', xboxTitle: "Forza Horizon 6 Standard Edition", psConceptId: '10016335', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  { key: '1245620', slug: 'elden-ring', stores: ["steam", "ps", "xbox"], title: 'ELDEN RING', altTitles: ['ELDEN RING PS4 & PS5', 'Elden Ring PS5'], steamAppId: '1245620', xboxBigId: '9P3J32CTXLRZ', xboxTitle: "ELDEN RING", psConceptId: '10000333', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 6500, minPriceUsd: 18, maxPriceUsd: 85 },
  { key: '1091500', slug: 'cyberpunk-2077', title: 'Cyberpunk 2077', altTitles: ['Cyberpunk 2077 PS4 & PS5', 'Cyberpunk 2077 PS5'], steamAppId: '1091500', xboxBigId: 'BX3M8L83BBRW', xboxTitle: "Cyberpunk 2077", psConceptId: '234567', edition: 'Standard Edition', minPriceInr: 800, maxPriceInr: 6000, minPriceUsd: 12, maxPriceUsd: 85 },
  { key: '1174180', slug: 'red-dead-redemption-2', title: 'Red Dead Redemption 2', altTitles: ['Red Dead Redemption 2 PS4'], steamAppId: '1174180', xboxBigId: '9N2ZDN7NWQKV', xboxTitle: "Red Dead Redemption 2", psConceptId: '227490', edition: 'Standard Edition', minPriceInr: 700, maxPriceInr: 6000, minPriceUsd: 10, maxPriceUsd: 85 },
  { key: '3240220', slug: 'grand-theft-auto-v-enhanced', title: 'Grand Theft Auto V Enhanced', altTitles: ['Grand Theft Auto V','GTA 5','GTA V Enhanced', 'Grand Theft Auto V (PlayStation®5)', 'Grand Theft Auto V PS5', 'GTA V'], steamAppId: '3240220', xboxBigId: '9P8RQH67TTT1', xboxTitle: "Grand Theft Auto V (Xbox One & Xbox Series X|S)", psConceptId: '10001130', edition: 'Standard Edition', minPriceInr: 600, maxPriceInr: 5500, minPriceUsd: 9, maxPriceUsd: 75 },
  { key: '292030', slug: 'the-witcher-3-wild-hunt', title: 'The Witcher 3: Wild Hunt', altTitles: ['The Witcher 3: Wild Hunt – Complete Edition', 'The Witcher 3 PS5'], steamAppId: '292030', xboxBigId: 'C261457LCNMJ', xboxTitle: "The Witcher 3: Wild Hunt — Remastered", psConceptId: '204711', edition: 'Standard Edition', minPriceInr: 200, maxPriceInr: 4500, minPriceUsd: 4, maxPriceUsd: 65 },
  { key: '1086940', slug: 'baldurs-gate-3', stores: ["steam", "ps", "xbox"], title: "Baldur's Gate 3", altTitles: ["Baldur’s Gate 3", "Baldur's Gate 3 PS5"], steamAppId: '1086940', xboxBigId: '9ND58LQTG09T', xboxTitle: "Baldur's Gate 3", psConceptId: '10007460', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 7000, minPriceUsd: 25, maxPriceUsd: 90 },
  { key: '2246340', slug: 'monster-hunter-wilds', stores: ["steam", "ps", "xbox"], title: 'Monster Hunter Wilds', altTitles: ['Monster Hunter Wilds PS5'], steamAppId: '2246340', xboxBigId: '9NMT6XFN0LVD', xboxTitle: "Monster Hunter Wilds", psConceptId: '10009096', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  { key: '3159330', slug: 'assassins-creed-shadows', title: "Assassin's Creed Shadows", altTitles: ["Assassin’s Creed Shadows", "Assassin's Creed Shadows PS5"], steamAppId: '3159330', xboxBigId: '9P42LWGMC7K4', xboxTitle: "Assassin's Creed Shadows", psConceptId: '10007891', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  { key: '3017860', slug: 'doom-the-dark-ages', stores: ["steam", "ps", "xbox"], title: 'DOOM: The Dark Ages', altTitles: ['DOOM: The Dark Ages PS5'], steamAppId: '3017860', xboxBigId: '9PH9X0760B0T', xboxTitle: "DOOM: The Dark Ages", psConceptId: '10010539', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  { key: '2417610', slug: 'metal-gear-solid-delta-snake-eater', stores: ["steam", "ps", "xbox"], title: 'METAL GEAR SOLID Δ: SNAKE EATER', altTitles: ['METAL GEAR SOLID DELTA: SNAKE EATER', 'Metal Gear Solid Delta Snake Eater'], steamAppId: '2417610', xboxBigId: '9PJLN214RTKQ', xboxTitle: "METAL GEAR SOLID Δ: SNAKE EATER", psConceptId: '10008168', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  { key: '2050650', slug: 'resident-evil-4', stores: ["steam", "ps", "xbox"], title: 'Resident Evil 4', altTitles: ['Resident Evil 4 Remake', 'Resident Evil 4 PS4 & PS5'], steamAppId: '2050650', xboxBigId: '9N7JCPPCPN37', xboxTitle: "Resident Evil 4", psConceptId: '10004473', edition: 'Standard Edition', minPriceInr: 700, maxPriceInr: 5500, minPriceUsd: 10, maxPriceUsd: 75 },
  { key: '883710', slug: 'resident-evil-2', stores: ["steam", "ps", "xbox"], title: 'Resident Evil 2', altTitles: ['Resident Evil 2 Remake', 'Resident Evil 2 PS4 & PS5'], steamAppId: '883710', xboxBigId: 'BWMH951M3G3P', xboxTitle: "RESIDENT EVIL 2", psConceptId: '229500', edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 4500, minPriceUsd: 6, maxPriceUsd: 65 },
  { key: '1196590', slug: 'resident-evil-village', stores: ["steam", "ps", "xbox"], title: 'Resident Evil Village', altTitles: ['Resident Evil Village PS4 & PS5'], steamAppId: '1196590', xboxBigId: '9N2S04LGXXH4', xboxTitle: "Resident Evil Village", psConceptId: '10001850', edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5000, minPriceUsd: 8, maxPriceUsd: 65 },
  { key: '1551360', slug: 'forza-horizon-5', stores: ["steam", "xbox", "ps"], title: 'Forza Horizon 5', altTitles: ['Forza Horizon 5 PS5', 'Forza Horizon 5 Standard Edition'], steamAppId: '1551360', xboxBigId: '9NKX70BBCDRN', xboxTitle: "Forza Horizon 5 Standard Edition", psConceptId: '10014174', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 6500, minPriceUsd: 18, maxPriceUsd: 85 },
  { key: '990080', slug: 'hogwarts-legacy', title: 'Hogwarts Legacy', altTitles: ['Hogwarts Legacy PS5 Version', 'Hogwarts Legacy PS4 Version'], steamAppId: '990080', xboxBigId: '9MT5NJ5W7B8Z', xboxTitle: "Hogwarts Legacy", psConceptId: '10002016', edition: 'Standard Edition', minPriceInr: 800, maxPriceInr: 6500, minPriceUsd: 10, maxPriceUsd: 85 },
  { key: '1172380', slug: 'star-wars-jedi-fallen-order', title: 'STAR WARS Jedi: Fallen Order', altTitles: ['Star Wars Jedi Fallen Order PS5'], steamAppId: '1172380', xboxBigId: 'C2CSDTSCBZ0C', xboxTitle: "STAR WARS Jedi: Fallen Order™", psConceptId: '233106', edition: 'Standard Edition', minPriceInr: 150, maxPriceInr: 4500, minPriceUsd: 3, maxPriceUsd: 65 },
  { key: '1774580', slug: 'star-wars-jedi-survivor', title: 'STAR WARS Jedi: Survivor', altTitles: ['Star Wars Jedi Survivor PS5'], steamAppId: '1774580', xboxBigId: '9PGC82V0DXFS', xboxTitle: "STAR WARS Jedi: Survivor™", psConceptId: '10005168', edition: 'Standard Edition', minPriceInr: 700, maxPriceInr: 6500, minPriceUsd: 10, maxPriceUsd: 85 },
  { key: '1426210', slug: 'it-takes-two', title: 'It Takes Two', altTitles: ['It Takes Two PS4 & PS5'], steamAppId: '1426210', xboxBigId: '9NXVC0482QS5', xboxTitle: "It Takes Two - Digital Version", psConceptId: '10001616', edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 4500, minPriceUsd: 6, maxPriceUsd: 65 },
  { key: '2001120', slug: 'split-fiction', title: 'Split Fiction', altTitles: ['Split Fiction PS5'], steamAppId: '2001120', xboxBigId: '9N1WXXD1RL8D', xboxTitle: "Split Fiction", psConceptId: '10011756', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 80 },
  { key: '814380', slug: 'sekiro-shadows-die-twice', stores: ["steam", "ps", "xbox"], title: 'Sekiro: Shadows Die Twice', altTitles: ['Sekiro: Shadows Die Twice - Game of the Year Edition'], steamAppId: '814380', xboxBigId: 'BQD5WRRP2D6Q', xboxTitle: "Sekiro™: Shadows Die Twice - GOTY Edition", psConceptId: '232449', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5500, minPriceUsd: 20, maxPriceUsd: 75 },
  { key: '1627720', slug: 'lies-of-p', stores: ["steam", "ps", "xbox"], title: 'Lies of P', altTitles: ['Lies of P PS4 & PS5'], steamAppId: '1627720', xboxBigId: '9PCM4CMTPPGC', xboxTitle: "Lies of P", psConceptId: '10005232', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5500, minPriceUsd: 20, maxPriceUsd: 75 },
  { key: '1888160', slug: 'armored-core-vi-fires-of-rubicon', stores: ["steam", "ps", "xbox"], title: 'Armored Core VI Fires of Rubicon', altTitles: ['ARMORED CORE VI FIRES OF RUBICON PS4 & PS5'], steamAppId: '1888160', xboxBigId: '9P4SV7R7N3HW', xboxTitle: "ARMORED CORE™ VI FIRES OF RUBICON™", psConceptId: '10004365', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5500, minPriceUsd: 20, maxPriceUsd: 75 },
  { key: '2183900', slug: 'space-marine-2', title: 'Space Marine 2', altTitles: ['Warhammer 40,000: Space Marine 2', 'Warhammer 40,000: Space Marine 2 PS5'], steamAppId: '2183900', xboxBigId: '9N9PCZWHVP2L', xboxTitle: "Warhammer 40,000: Space Marine 2", psConceptId: '10004628', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  { key: '1693980', slug: 'dead-space', title: 'Dead Space', altTitles: ['Dead Space Remake', 'Dead Space PS5'], steamAppId: '1693980', xboxBigId: '9NLB6V0GNC9P', xboxTitle: "Dead Space", psConceptId: '10003835', edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5500, minPriceUsd: 10, maxPriceUsd: 75 },
  { key: '2344520', slug: 'diablo-iv', stores: ["steam", "ps", "xbox"], title: 'Diablo IV', altTitles: ['Diablo IV - Standard Edition', 'Diablo 4'], steamAppId: '2344520', xboxBigId: '9N8117TM8JL3', xboxTitle: "Diablo® IV - Standard Edition", psConceptId: '10003904', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '2694490', slug: 'path-of-exile-2', stores: ["steam", "ps", "xbox"], title: 'Path of Exile 2', altTitles: ['Path of Exile 2 Early Access'], steamAppId: '2694490', xboxBigId: '9ND8N4RW5GHX', xboxTitle: "Path of Exile 2", psConceptId: '10010523', edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 5000, minPriceUsd: 15, maxPriceUsd: 70 },
  { key: '1364780', slug: 'street-fighter-6', stores: ["steam", "ps", "xbox"], title: 'Street Fighter 6', altTitles: ['Street Fighter 6 PS4 & PS5'], steamAppId: '1364780', xboxBigId: '9NM79B7N9JM6', xboxTitle: "Street Fighter™ 6", psConceptId: '10004426', edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 5500, minPriceUsd: 15, maxPriceUsd: 75 },
  { key: '1778820', slug: 'tekken-8', stores: ["steam", "ps", "xbox"], title: 'TEKKEN 8', altTitles: ['Tekken 8 PS5'], steamAppId: '1778820', xboxBigId: '9PPSM14VKCLW', xboxTitle: "TEKKEN 8", psConceptId: '10005921', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 6000, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '2054970', slug: 'dragons-dogma-2', stores: ["steam", "ps", "xbox"], title: "Dragon's Dogma 2", altTitles: ["Dragon’s Dogma 2", "Dragon's Dogma 2 PS5"], steamAppId: '2054970', xboxBigId: '9PJQMBMJ3154', xboxTitle: "Dragon's Dogma 2", psConceptId: '10006055', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  { key: '1687950', slug: 'persona-5-royal', stores: ["steam", "ps", "xbox"], title: 'Persona 5 Royal', altTitles: ['Persona 5 Royal PS5'], steamAppId: '1687950', xboxBigId: '9NZDHXL9SJJ8', xboxTitle: "Persona 5 Royal", psConceptId: '234824', edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 5500, minPriceUsd: 15, maxPriceUsd: 75 },
  { key: '2679460', slug: 'metaphor-refantazio', stores: ["steam", "ps", "xbox"], title: 'Metaphor: ReFantazio', altTitles: ['Metaphor: ReFantazio PS4 & PS5'], steamAppId: '2679460', xboxBigId: '9N5DV8310XP7', xboxTitle: "Metaphor: ReFantazio", psConceptId: '10008384', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 6500, minPriceUsd: 28, maxPriceUsd: 85 },
  { key: '377160', slug: 'fallout-4', title: 'Fallout 4', altTitles: ['Fallout 4 PS4 & PS5'], steamAppId: '377160', xboxBigId: 'C3KLDKZBHNCZ', xboxTitle: "Fallout 4", psConceptId: '201930', edition: 'Standard Edition', minPriceInr: 180, maxPriceInr: 3500, minPriceUsd: 4, maxPriceUsd: 50 },
  { key: '1716740', slug: 'starfield', stores: ["steam", "xbox"], title: 'Starfield', steamAppId: '1716740', xboxBigId: '9NCJSXWZTP88', xboxTitle: "Starfield", psConceptId: null, edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  { key: '582010', slug: 'monster-hunter-world', stores: ["steam", "ps", "xbox"], title: 'Monster Hunter: World', altTitles: ['Monster Hunter World'], steamAppId: '582010', xboxBigId: 'BNG91PT95LQN', xboxTitle: "MONSTER HUNTER: WORLD™", psConceptId: '227495', edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 4000, minPriceUsd: 7, maxPriceUsd: 55 },
  { key: '1172620', slug: 'sea-of-thieves', stores: ["steam", "ps", "xbox"], title: 'Sea of Thieves', altTitles: ['Sea of Thieves PS5'], steamAppId: '1172620', xboxBigId: '9P2N57MC619K', xboxTitle: "Sea of Thieves: 2026 Edition", psConceptId: '10009911', edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 4500, minPriceUsd: 10, maxPriceUsd: 60 },
  { key: '892970', slug: 'valheim', stores: ["steam", "xbox"], title: 'Valheim', steamAppId: '892970', xboxBigId: '9NCBL78CG9N7', xboxTitle: "Valheim", psConceptId: null, edition: 'Standard Edition', minPriceInr: 250, maxPriceInr: 2500, minPriceUsd: 6, maxPriceUsd: 35 },
  { key: '275850', slug: 'no-mans-sky', stores: ["steam", "ps", "xbox"], title: "No Man's Sky", altTitles: ["No Man’s Sky", "No Man's Sky PS4 & PS5"], steamAppId: '275850', xboxBigId: 'BQVQTL3PCH05', xboxTitle: "No Man's Sky", psConceptId: '201657', edition: 'Standard Edition', minPriceInr: 700, maxPriceInr: 5000, minPriceUsd: 15, maxPriceUsd: 70 },
  { key: '264710', slug: 'subnautica', title: 'Subnautica', altTitles: ['Subnautica PS4 & PS5'], steamAppId: '264710', xboxBigId: 'BX3S1Q5DVHRD', xboxTitle: "Subnautica", psConceptId: '231079', edition: 'Standard Edition', minPriceInr: 250, maxPriceInr: 3000, minPriceUsd: 6, maxPriceUsd: 45 },
  { key: '1145360', slug: 'hades', title: 'Hades', altTitles: ['Hades PS4 & PS5'], steamAppId: '1145360', xboxBigId: '9P8DL6W0JBB8', xboxTitle: "Hades", psConceptId: '10002648', edition: 'Standard Edition', minPriceInr: 250, maxPriceInr: 2500, minPriceUsd: 6, maxPriceUsd: 35 },
  { key: '2358720', slug: 'black-myth-wukong', stores: ["steam", "ps", "xbox"], title: 'Black Myth: Wukong', altTitles: ['Black Myth: Wukong PS5'], steamAppId: '2358720', xboxBigId: '9NWQ1Q1FR0C9', xboxTitle: "Black Myth: Wukong", psConceptId: '10007144', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7000, minPriceUsd: 25, maxPriceUsd: 85 },
  { key: '1593500', slug: 'god-of-war', title: 'God of War', altTitles: ['God of War PS4'], steamAppId: '1593500', xboxBigId: null, psConceptId: '227770', edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5500, minPriceUsd: 8, maxPriceUsd: 70 },
  { key: '2215430', slug: 'ghost-of-tsushima-directors-cut', title: 'Ghost of Tsushima DIRECTOR’S CUT', altTitles: ["Ghost of Tsushima Director's Cut", 'Ghost of Tsushima'], steamAppId: '2215430', xboxBigId: null, psConceptId: '233202', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '1817070', slug: 'marvels-spider-man-remastered', title: "Marvel's Spider-Man Remastered", altTitles: ["Marvel’s Spider-Man Remastered"], steamAppId: '1817070', xboxBigId: null, psConceptId: '10000908', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5500, minPriceUsd: 20, maxPriceUsd: 75 },
  { key: '2651280', slug: 'marvels-spider-man-2', title: "Marvel's Spider-Man 2", altTitles: ["Marvel’s Spider-Man 2", "Marvel's Spider-Man 2 PS5"], steamAppId: '2651280', xboxBigId: null, psConceptId: '10002456', edition: 'Standard Edition', minPriceInr: 2000, maxPriceInr: 6500, minPriceUsd: 30, maxPriceUsd: 85 },
  { key: '2322010', slug: 'god-of-war-ragnarok', title: 'God of War Ragnarök', altTitles: ['God of War Ragnarok', 'God of War Ragnarök PS5'], steamAppId: '2322010', xboxBigId: null, psConceptId: '10001850', edition: 'Standard Edition', minPriceInr: 2000, maxPriceInr: 6500, minPriceUsd: 30, maxPriceUsd: 85 },
  // Expanded PS5 / PS4 verified catalog coverage (all 40+ previously unmapped titles)
  { key: '1771300', slug: 'kingdom-come-deliverance-ii', title: 'Kingdom Come: Deliverance II', altTitles: ['Kingdom Come: Deliverance 2'], steamAppId: '1771300', xboxBigId: '9N4W31HSMVVD', xboxTitle: "Kingdom Come: Deliverance II", psConceptId: '10009261', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  { key: '3008130', slug: 'dying-light-the-beast', title: 'Dying Light: The Beast', altTitles: ['Dying Light The Beast PS5'], steamAppId: '3008130', xboxBigId: '9P7ZG9MQKKLN', xboxTitle: "Dying Light: The Beast", psConceptId: '10011898', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '1941540', slug: 'mafia-the-old-country', stores: ["steam", "ps", "xbox"], title: 'Mafia: The Old Country', altTitles: ['Mafia The Old Country PS5'], steamAppId: '1941540', xboxBigId: '9P834N9S4LL0', xboxTitle: "Mafia: The Old Country", psConceptId: '10011895', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  { key: '2420110', slug: 'horizon-forbidden-west-complete-edition', title: 'Horizon Forbidden West Complete Edition', altTitles: ['Horizon Forbidden West™ Complete Edition'], steamAppId: '2420110', xboxBigId: null, psConceptId: '10000886', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '1151640', slug: 'horizon-zero-dawn-complete-edition', title: 'Horizon Zero Dawn Complete Edition', altTitles: ['Horizon Zero Dawn: Complete Edition'], steamAppId: '1151640', xboxBigId: null, psConceptId: '217500', edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5500, minPriceUsd: 10, maxPriceUsd: 75 },
  { key: '1888930', slug: 'the-last-of-us-part-i', title: 'The Last of Us Part I', altTitles: ['The Last of Us Part 1'], steamAppId: '1888930', xboxBigId: null, psConceptId: '10002690', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '2531310', slug: 'the-last-of-us-part-ii-remastered', title: 'The Last of Us Part II Remastered', altTitles: ['The Last of Us Part 2 Remastered'], steamAppId: '2531310', xboxBigId: null, psConceptId: '10008362', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '2124490', slug: 'silent-hill-2', stores: ["steam", "ps", "xbox"], title: 'SILENT HILL 2', altTitles: ['Silent Hill 2 Remake', 'SILENT HILL 2 PS5'], steamAppId: '2124490', xboxBigId: '9PNVDQKPJRQV', xboxTitle: "SILENT HILL 2", psConceptId: '10005529', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  { key: 'alan-wake-2', slug: 'alan-wake-2', title: 'Alan Wake 2', altTitles: ['Alan Wake II'], steamAppId: '', xboxBigId: '9PNZH065X7PV', xboxTitle: "Alan Wake 2", psConceptId: '10003737', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '553850', slug: 'helldivers-2', stores: ["steam", "ps", "xbox"], title: 'HELLDIVERS 2', altTitles: ['Helldivers 2 PS5'], steamAppId: '553850', xboxBigId: '9P3PT7PQJD0M', xboxTitle: "HELLDIVERS™ 2", psConceptId: '10003686', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5500, minPriceUsd: 20, maxPriceUsd: 70 },
  { key: '2933620', slug: 'call-of-duty-black-ops-6', stores: ["steam", "ps", "xbox"], title: 'Call of Duty: Black Ops 6', altTitles: ['Call of Duty®: Black Ops 6 - Cross-Gen Bundle'], steamAppId: '2933620', xboxBigId: '9N1N0NQNGK9W', xboxTitle: "Call of Duty®: Black Ops 6 - Cross-Gen Bundle", psConceptId: '10009665', edition: 'Standard Edition', minPriceInr: 2000, maxPriceInr: 7500, minPriceUsd: 30, maxPriceUsd: 95 },
  { key: '1517290', slug: 'battlefield-2042', title: 'Battlefield 2042', altTitles: ['Battlefield™ 2042 PS5', 'Battlefield 2042 PS4 & PS5'], steamAppId: '1517290', xboxBigId: '9NMGP6S6NJPR', xboxTitle: "Battlefield™ 2042 Xbox One & Xbox Series X|S", psConceptId: '10000757', edition: 'Standard Edition', minPriceInr: 250, maxPriceInr: 5500, minPriceUsd: 5, maxPriceUsd: 75 },
  { key: '1237970', slug: 'titanfall-2', title: 'Titanfall 2', altTitles: ['Titanfall™ 2: Ultimate Edition', 'Titanfall 2 Standard Edition'], steamAppId: '1237970', xboxBigId: 'C0X2HNVH08FB', xboxTitle: "Titanfall™ 2", psConceptId: '220030', edition: 'Standard Edition', minPriceInr: 150, maxPriceInr: 3500, minPriceUsd: 3, maxPriceUsd: 50 },
  { key: '782330', slug: 'doom-eternal', stores: ["steam", "ps", "xbox"], title: 'DOOM Eternal', altTitles: ['DOOM Eternal Standard Edition'], steamAppId: '782330', xboxBigId: '9P5S26314HWQ', xboxTitle: "DOOM Eternal Standard Edition", psConceptId: '232445', edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 5000, minPriceUsd: 8, maxPriceUsd: 70 },
  { key: '412020', slug: 'metro-exodus', title: 'Metro Exodus', altTitles: ['Metro Exodus PS4 & PS5'], steamAppId: '412020', xboxBigId: 'C1TBTQBVJMFL', xboxTitle: "METRO Exodus", psConceptId: '228605', edition: 'Standard Edition', minPriceInr: 250, maxPriceInr: 4000, minPriceUsd: 5, maxPriceUsd: 55 },
  { key: '1623730', slug: 'palworld', stores: ["steam", "ps", "xbox"], title: 'Palworld', altTitles: ['Palworld PS5'], steamAppId: '1623730', xboxBigId: '9NKV34XDW014', xboxTitle: "Palworld", psConceptId: '10011648', edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 4000, minPriceUsd: 15, maxPriceUsd: 50 },
  { key: '548430', slug: 'deep-rock-galactic', stores: ["steam", "ps", "xbox"], title: 'Deep Rock Galactic', altTitles: ['Deep Rock Galactic PS4 & PS5'], steamAppId: '548430', xboxBigId: '9NHFVWX1V7QJ', xboxTitle: "Deep Rock Galactic", psConceptId: '10002828', edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 3500, minPriceUsd: 8, maxPriceUsd: 45 },
  { key: '252490', slug: 'rust', stores: ["steam", "ps", "xbox"], title: 'Rust', altTitles: ['Rust Console Edition'], steamAppId: '252490', xboxBigId: '9PJVJ4WF031H', xboxTitle: "Rust Console Edition X|S", psConceptId: '234264', edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 5500, minPriceUsd: 15, maxPriceUsd: 70 },
  { key: '1846380', slug: 'need-for-speed-unbound', title: 'Need for Speed Unbound', altTitles: ['Need for Speed™ Unbound'], steamAppId: '1846380', xboxBigId: '9PP837L3Q75D', xboxTitle: "Need for Speed™ Unbound", psConceptId: '10004103', edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 5500, minPriceUsd: 6, maxPriceUsd: 75 },
  { key: '3059520', slug: 'f1-25', title: 'F1 25', altTitles: ['EA SPORTS™ F1® 25'], steamAppId: '3059520', xboxBigId: '9NWPW7F19FS5', xboxTitle: "F1® 25", psConceptId: '10013421', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '3405690', slug: 'ea-sports-fc-26', title: 'EA SPORTS FC 26', altTitles: ['EA SPORTS FC™ 26 PS4 & PS5', 'EA Sports FC 26'], steamAppId: '3405690', xboxBigId: '9MXZBTLG26VX', xboxTitle: "EA SPORTS FC™ 26 Standard Edition Xbox One & Xbox Series X|S", psConceptId: '10014320', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '1971870', slug: 'mortal-kombat-1', title: 'Mortal Kombat 1', altTitles: ['Mortal Kombat™ 1'], steamAppId: '1971870', xboxBigId: '9N7271QN4SGB', xboxTitle: "Mortal Kombat™ 1", psConceptId: '10007290', edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 6000, minPriceUsd: 15, maxPriceUsd: 80 },
  { key: '289070', slug: 'sid-meiers-civilization-vi', title: 'Sid Meier’s Civilization VI', altTitles: ["Sid Meier's Civilization VI"], steamAppId: '289070', xboxBigId: '9N4RSG99KV1X', xboxTitle: "Sid Meier's Civilization VI", psConceptId: '233834', edition: 'Standard Edition', minPriceInr: 250, maxPriceInr: 4500, minPriceUsd: 5, maxPriceUsd: 60 },
  { key: '1295660', slug: 'sid-meiers-civilization-vii', title: 'Sid Meier’s Civilization VII', altTitles: ["Sid Meier's Civilization VII", "Sid Meier's Civilization 7"], steamAppId: '1295660', xboxBigId: '9NG6VZHN5GQL', xboxTitle: "Sid Meier's Civilization® VII", psConceptId: '10010530', edition: 'Standard Edition', minPriceInr: 2000, maxPriceInr: 6500, minPriceUsd: 30, maxPriceUsd: 85 },
  { key: '1601580', slug: 'frostpunk-2', title: 'Frostpunk 2', altTitles: ['Frostpunk 2 PS5'], steamAppId: '1601580', xboxBigId: '9N0KN24FWP6B', xboxTitle: "Frostpunk 2", psConceptId: '10009567', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5000, minPriceUsd: 20, maxPriceUsd: 65 },
  { key: '812140', slug: 'assassins-creed-odyssey', title: 'Assassin’s Creed Odyssey', altTitles: ["Assassin's Creed Odyssey", "Assassin's Creed® Odyssey"], steamAppId: '812140', xboxBigId: 'BW9TWC8L4JCS', xboxTitle: "Assassin's Creed Odyssey", psConceptId: '231072', edition: 'Standard Edition', minPriceInr: 400, maxPriceInr: 5000, minPriceUsd: 8, maxPriceUsd: 70 },
  { key: '2208920', slug: 'assassins-creed-valhalla', title: 'Assassin’s Creed Valhalla', altTitles: ["Assassin's Creed Valhalla", "Assassin's Creed® Valhalla PS4 & PS5"], steamAppId: '2208920', xboxBigId: '9P4NJFH17MRT', xboxTitle: "Assassin's Creed Valhalla", psConceptId: '10000405', edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5500, minPriceUsd: 10, maxPriceUsd: 75 },
  { key: '552520', slug: 'far-cry-5', title: 'Far Cry 5', altTitles: ['Far Cry®5'], steamAppId: '552520', xboxBigId: 'BR7X7MVBBQKM', xboxTitle: "Far Cry® 5", psConceptId: '227494', edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 4500, minPriceUsd: 7, maxPriceUsd: 65 },
  { key: '2369390', slug: 'far-cry-6', title: 'Far Cry 6', altTitles: ['Far Cry®6 Standard Edition PS4 & PS5'], steamAppId: '2369390', xboxBigId: '9PBNGCVBGML0', xboxTitle: "FARCRY 6", psConceptId: '10000836', edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5500, minPriceUsd: 10, maxPriceUsd: 75 },
  { key: '2909400', slug: 'final-fantasy-vii-rebirth', title: 'FINAL FANTASY VII REBIRTH', altTitles: ['Final Fantasy VII Rebirth', 'Final Fantasy 7 Rebirth'], steamAppId: '2909400', xboxBigId: '9NP9F7WWKRP1', xboxTitle: "FINAL FANTASY VII REBIRTH", psConceptId: '10004437', edition: 'Standard Edition', minPriceInr: 2000, maxPriceInr: 6500, minPriceUsd: 30, maxPriceUsd: 85 },
  { key: '2515020', slug: 'final-fantasy-xvi', title: 'FINAL FANTASY XVI', altTitles: ['Final Fantasy XVI', 'Final Fantasy 16'], steamAppId: '2515020', xboxBigId: '9PNN223H8MLZ', xboxTitle: "FINAL FANTASY XVI", psConceptId: '10002100', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  { key: '870780', slug: 'control-ultimate-edition', title: 'Control Ultimate Edition', altTitles: ['Control'], steamAppId: '870780', xboxBigId: '9P4D0K92BM7V', xboxTitle: "Control Ultimate Edition - Xbox Series X|S", psConceptId: '10001053', edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 4000, minPriceUsd: 7, maxPriceUsd: 55 },
  { key: '1850570', slug: 'death-stranding-directors-cut', title: 'DEATH STRANDING DIRECTOR’S CUT', altTitles: ["Death Stranding Director's Cut"], steamAppId: '1850570', xboxBigId: '9NQGN8TGNT8P', xboxTitle: "DEATH STRANDING DIRECTOR'S CUT", psConceptId: '10001951', edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 5000, minPriceUsd: 15, maxPriceUsd: 65 },
  { key: '397540', slug: 'borderlands-3', title: 'Borderlands 3', altTitles: ['Borderlands 3 PS4™ & PS5™'], steamAppId: '397540', xboxBigId: 'C34NB0F1B5WQ', xboxTitle: "Borderlands 3", psConceptId: '233108', edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 5000, minPriceUsd: 7, maxPriceUsd: 70 },
  { key: '534380', slug: 'dying-light-2-stay-human', title: 'Dying Light 2 Stay Human', altTitles: ['Dying Light 2 Stay Human PS4&PS5'], steamAppId: '534380', xboxBigId: 'BPCL0TXCGJ1W', xboxTitle: "Dying Light 2: Stay Human - Reloaded Edition", psConceptId: '10001614', edition: 'Standard Edition', minPriceInr: 700, maxPriceInr: 5500, minPriceUsd: 12, maxPriceUsd: 75 },
  { key: '2668510', slug: 'red-dead-redemption', title: 'Red Dead Redemption', altTitles: ['Red Dead Redemption PS4 & PS5'], steamAppId: '2668510', xboxBigId: '9P5B3ZVDK19D', xboxTitle: "Red Dead Redemption", psConceptId: '10007524', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5000, minPriceUsd: 20, maxPriceUsd: 65 },
  { key: 'death-stranding-2', slug: 'death-stranding-2-on-the-beach', stores: ["ps"], title: 'Death Stranding 2: On The Beach', altTitles: ['DEATH STRANDING 2: ON THE BEACH'], steamAppId: '', xboxBigId: null, psConceptId: '10001538', edition: 'Standard Edition', minPriceInr: 2500, maxPriceInr: 7000, minPriceUsd: 40, maxPriceUsd: 90 },
  { key: 'ghost-of-yotei', slug: 'ghost-of-yotei', stores: ["ps"], title: 'Ghost of Yōtei', altTitles: ['Ghost of Yotei', 'GHOST OF YŌTEI'], steamAppId: '', xboxBigId: null, psConceptId: '10003923', edition: 'Standard Edition', minPriceInr: 2500, maxPriceInr: 7000, minPriceUsd: 40, maxPriceUsd: 90 },
  { key: 'gta-vi', slug: 'grand-theft-auto-vi', stores: ["ps", "xbox"], title: 'Grand Theft Auto VI', altTitles: ['Grand Theft Auto 6', 'GTA VI'], steamAppId: '', xboxBigId: '9NP019G7NZXT', xboxTitle: "Grand Theft Auto VI", psConceptId: '10009568', edition: 'Standard Edition', minPriceInr: 3500, maxPriceInr: 9500, minPriceUsd: 50, maxPriceUsd: 110 },
  {"key": "12210", "slug": "grand-theft-auto-iv-the-complete-edition", "title": "Grand Theft Auto IV: The Complete Edition", "steamAppId": "12210", "xboxBigId": null, "altTitles": [], "edition": "Standard Edition", "stores": ["steam", "xbox"]},
  {"key": "1466860", "slug": "age-of-empires-iv-anniversary-edition", "title": "Age of Empires IV: Anniversary Edition", "steamAppId": "1466860", xboxBigId: '9PHH1ZWRSZ41', xboxTitle: "Age of Empires IV: Anniversary Edition", "altTitles": [], "edition": "Standard Edition", "stores": ["steam", "xbox"]},
  {"key": "949230", "slug": "cities-skylines-ii", "title": "Cities: Skylines II", "steamAppId": "949230", xboxBigId: '9NH213LRNGPC', xboxTitle: "Cities: Skylines II", "altTitles": [], "edition": "Standard Edition", "stores": ["steam", "xbox"]},
  {"key": "1363080", "slug": "manor-lords", "title": "Manor Lords", "steamAppId": "1363080", "xboxBigId": null, "altTitles": [], "edition": "Standard Edition", "stores": ["steam", "epic", "xbox"]},
  {"key": "1145350", "slug": "hades-ii", "title": "Hades II", "steamAppId": "1145350", xboxBigId: '9PCR3Z2MSM4T', xboxTitle: "Hades II", "altTitles": [], "edition": "Standard Edition", "stores": ["steam", "epic", "ps", "xbox"]},
  {"key": "fable", "slug": "fable", "title": "Fable", "steamAppId": "", xboxBigId: '9NMVCQLV8BD4', xboxTitle: "Fable Standard Edition", "altTitles": [], "edition": "Standard Edition", "stores": ["steam", "xbox"]},
];

// Regional PlayStation Full Games, Xbox console products and Steam app IDs.
const expansion=[{"title":"A Game About Digging A Hole Together","steamAppId":"4018610","slug":"a-game-about-digging-a-hole-together","stores":["steam","ps","xbox"],"xboxBigId":"9NB9DVK9HXVF","xboxTitle":"A Game About Digging A Hole™ Together","psRegionProductIds":{"IN":"EP5049-PPSA34252_00-0820894554270005","US":"EP5049-PPSA34252_00-0820894554270005"},"psLabel":"PS5","altTitles":["A Game About Digging A Hole™ Together"]},{"title":"Moonlighter 2: The Endless Vault","steamAppId":"2350790","slug":"moonlighter-2-the-endless-vault","stores":["steam","ps","xbox"],"xboxBigId":"9NDJX252Q5BW","xboxTitle":"Moonlighter 2: The Endless Vault","psRegionProductIds":{"IN":"EP4361-PPSA15789_00-0000MOONLIGHTER2","US":"EP4361-PPSA15789_00-0000MOONLIGHTER2"},"psLabel":"PS5","altTitles":[]},{"title":"Solarpunk","steamAppId":"1805110","slug":"solarpunk","stores":["steam","ps","xbox"],"xboxBigId":"9N8BRH7PGJMJ","xboxTitle":"Solarpunk","psRegionProductIds":{"IN":"EP5049-PPSA27103_00-0717490137052430","US":"EP5049-PPSA27103_00-0717490137052430"},"psLabel":"PS5","altTitles":[]},{"title":"TCG Card Shop Simulator","steamAppId":"3070070","slug":"tcg-card-shop-simulator","stores":["steam","ps","xbox"],"xboxBigId":"9P9GX5D8H9DW","xboxTitle":"TCG Card Shop Simulator","psRegionProductIds":{"IN":"UB1454-PPSA36301_00-0390548391883702","US":"UB1454-PPSA36301_00-0390548391883702"},"psLabel":"PS5","altTitles":[]},{"title":"Valor Mortis","steamAppId":"2828710","slug":"valor-mortis","stores":["steam","ps","xbox"],"xboxBigId":"9P861V1542BL","xboxTitle":"Valor Mortis","psRegionProductIds":{"IN":"EB2076-PPSA32793_00-VALORMORTIS00000","US":"EB2076-PPSA32793_00-VALORMORTIS00000"},"psLabel":"PS5","altTitles":[]},{"title":"Vampire Crawlers: The Turbo Wildcard from Vampire Survivors","steamAppId":"3265700","slug":"vampire-crawlers-the-turbo-wildcard-from-vampire-survivors","stores":["steam","ps","xbox"],"xboxBigId":"9NMPVJ7TCFD0","xboxTitle":"Vampire Crawlers: The Turbo Wildcard from Vampire Survivors","psRegionProductIds":{"IN":"UB0134-PPSA30703_00-0033478242037726","US":"UB0134-PPSA30703_00-0033478242037726"},"psLabel":"PS5","altTitles":[]},{"title":"Warhammer Survivors","steamAppId":"3669620","slug":"warhammer-survivors","stores":["steam","ps","xbox"],"xboxBigId":"9MZZWGTF7V65","xboxTitle":"Warhammer Survivors","psRegionProductIds":{"IN":"EP5778-PPSA33563_00-WARHAMSURV000001","US":"EP5778-PPSA33563_00-WARHAMSURV000001"},"psLabel":"PS5","altTitles":[]},{"title":"ARC Raiders","steamAppId":"1808500","slug":"arc-raiders","stores":["steam","ps","xbox"],"xboxBigId":"9NDF1F263RZ4","xboxTitle":"ARC Raiders","psRegionProductIds":{"IN":"EP6848-PPSA04998_00-4085881659726287","US":"EP6848-PPSA04998_00-4085881659726287"},"psLabel":"PS5","altTitles":[]},{"title":"Abiotic Factor","steamAppId":"427410","slug":"abiotic-factor","stores":["steam","ps","xbox"],"xboxBigId":"9P4NV23Q6QC2","xboxTitle":"Abiotic Factor","psRegionProductIds":{"IN":"EP3495-PPSA26012_00-0867930864684348","US":"EP3495-PPSA26012_00-0867930864684348"},"psLabel":"PS5","altTitles":[]},{"title":"Abyssus","steamAppId":"1721110","slug":"abyssus","stores":["steam","ps","xbox"],"xboxBigId":"9P8NKVVB0XQJ","xboxTitle":"Abyssus","psRegionProductIds":{"IN":"EP1470-PPSA32559_00-0311398312658520","US":"EP1470-PPSA32559_00-0311398312658520"},"psLabel":"PS5","altTitles":[]},{"title":"Blue Prince","steamAppId":"1569580","slug":"blue-prince","stores":["steam","ps","xbox"],"xboxBigId":"9PFRTPRQ569Q","xboxTitle":"Blue Prince","psRegionProductIds":{"IN":"EP2187-PPSA25009_00-BLUEPRINCE000000","US":"EP2187-PPSA25009_00-BLUEPRINCE000000"},"psLabel":"PS5","altTitles":[]},{"title":"Date Everything!","steamAppId":"2201320","slug":"date-everything","stores":["steam","ps","xbox"],"xboxBigId":"9N0CCPMBLJQ8","xboxTitle":"Date Everything!","psRegionProductIds":{"IN":"EP4064-PPSA22788_00-0687926157599588","US":"EP4064-PPSA22788_00-0687926157599588"},"psLabel":"PS5","altTitles":[]},{"title":"Escape the Backrooms","steamAppId":"1943950","slug":"escape-the-backrooms","stores":["steam","ps","xbox"],"xboxBigId":"9MW15L8FRT9P","xboxTitle":"Escape the Backrooms","psRegionProductIds":{"IN":"UP8634-PPSA23300_00-0097358964792948","US":"UP8634-PPSA23300_00-0097358964792948"},"psLabel":"PS5","altTitles":[]},{"title":"Hollow Knight: Silksong","steamAppId":"1030300","slug":"hollow-knight-silksong","stores":["steam","ps","xbox"],"xboxBigId":"9N116V0599HB","xboxTitle":"Hollow Knight: Silksong","psRegionProductIds":{"IN":"EP1805-PPSA12544_00-HKSILKSONGPS5000","US":"EP1805-PPSA12544_00-HKSILKSONGPS5000"},"psLabel":"PS5","altTitles":[]},{"title":"Jurassic World Evolution 3","steamAppId":"2958130","slug":"jurassic-world-evolution-3","stores":["steam","ps","xbox"],"xboxBigId":"9NX7HCWL13Z9","xboxTitle":"Jurassic World Evolution 3","psRegionProductIds":{"IN":"EP2377-PPSA25153_00-JWEVOLUTION30000","US":"EP2377-PPSA25153_00-JWEVOLUTION30000"},"psLabel":"PS5","altTitles":[]},{"title":"Like a Dragon: Pirate Yakuza in Hawaii","steamAppId":"3061810","slug":"like-a-dragon-pirate-yakuza-in-hawaii","stores":["steam","ps","xbox"],"xboxBigId":"9P1303FCXW6X","xboxTitle":"Like a Dragon: Pirate Yakuza in Hawaii","psRegionProductIds":{"IN":"JP0177-PPSA24478_00-MAINGAME00000000","US":"JP0177-PPSA24478_00-MAINGAME00000000"},"psLabel":"PS5","altTitles":["Like a Dragon: Pirate Yakuza in Hawaii PS4 & PS5"]},{"title":"PowerWash Simulator 2","steamAppId":"2968420","slug":"powerwash-simulator-2","stores":["steam","ps","xbox"],"xboxBigId":"9P45GGDTFNSM","xboxTitle":"PowerWash Simulator 2","psRegionProductIds":{"IN":"EP4143-PPSA23671_00-0913383672682674","US":"EP4143-PPSA23671_00-0913383672682674"},"psLabel":"PS5","altTitles":[]},{"title":"REMATCH","steamAppId":"2138720","slug":"rematch","stores":["steam","ps","xbox"],"xboxBigId":"9N5K7HWXL4Q6","xboxTitle":"REMATCH","psRegionProductIds":{"IN":"EP2566-PPSA23770_00-REMATCH000000PS5","US":"EP2566-PPSA23770_00-REMATCH000000PS5"},"psLabel":"PS5","altTitles":[]},{"title":"South of Midnight","steamAppId":"1934570","slug":"south-of-midnight","stores":["steam","ps","xbox"],"xboxBigId":"9NJCVGS6T30K","xboxTitle":"South of Midnight","psRegionProductIds":{"IN":"UP6312-PPSA29642_00-0514019496666397","US":"UP6312-PPSA29642_00-0514019496666397"},"psLabel":"PS5","altTitles":[]},{"title":"The Alters","steamAppId":"1601570","slug":"the-alters","stores":["steam","ps","xbox"],"xboxBigId":"9N0P25WJHM8C","xboxTitle":"The Alters","psRegionProductIds":{"IN":"EP4361-PPSA16033_00-0158231446437401","US":"EP4361-PPSA16033_00-0158231446437401"},"psLabel":"PS5","altTitles":[]},{"title":"The Elder Scrolls IV: Oblivion Remastered","steamAppId":"2623190","slug":"the-elder-scrolls-iv-oblivion-remastered","stores":["steam","ps","xbox"],"xboxBigId":"9NQR437K7PQH","xboxTitle":"The Elder Scrolls IV: Oblivion Remastered","psRegionProductIds":{"IN":"UP1003-PPSA21203_00-ALTAR00000000000","US":"UP1003-PPSA21203_00-ALTAR00000000000"},"psLabel":"PS5","altTitles":[]},{"title":"Tiny Bookshop","steamAppId":"2133760","slug":"tiny-bookshop","stores":["steam","ps","xbox"],"xboxBigId":"9ND19JDMBS3R","xboxTitle":"Tiny Bookshop","psRegionProductIds":{"IN":"EP6337-PPSA34086_00-0057338072280755","US":"EP6337-PPSA34086_00-0057338072280755"},"psLabel":"PS5","altTitles":[]},{"title":"Balatro","steamAppId":"2379780","slug":"balatro","stores":["steam","ps","xbox"],"xboxBigId":"9PK087LNGJC5","xboxTitle":"Balatro","psRegionProductIds":{"IN":"EP3495-PPSA21402_00-0421077938281357","US":"UP3639-PPSA21401_00-0767712965312971"},"psLabel":"PS5","altTitles":[]},{"title":"Dead Island 2","steamAppId":"934700","slug":"dead-island-2","stores":["steam","ps","xbox"],"xboxBigId":"C3L4J3H7H12R","xboxTitle":"Dead Island 2","psRegionProductIds":{"IN":"EP4062-PPSA03099_00-DI2MAINSIEEPS500","US":"UP2047-PPSA03098_00-DI2MAINSIEAPS500"},"psLabel":"PS5","altTitles":[]},{"title":"Farming Simulator 25","steamAppId":"2300320","slug":"farming-simulator-25","stores":["steam","ps","xbox"],"xboxBigId":"9NMCDQ6RCJKH","xboxTitle":"Farming Simulator 25","psRegionProductIds":{"IN":"EP4399-PPSA19644_00-FARMSIMULAT25PS5"},"psLabel":"PS5","altTitles":[]},{"title":"Goat Simulator 3","steamAppId":"850190","slug":"goat-simulator-3","stores":["steam","ps","xbox"],"xboxBigId":"9NMB4T25W817","xboxTitle":"Goat Simulator 3","psRegionProductIds":{"IN":"EP4837-PPSA04158_00-GS3MAINGAMEPACK0","US":"UP4664-PPSA04159_00-GS3MAINGAMEPACK0"},"psLabel":"PS5","altTitles":[]},{"title":"INDIKA","steamAppId":"1373960","slug":"indika","stores":["steam","ps","xbox"],"xboxBigId":"9N020KFQG301","xboxTitle":"INDIKA","psRegionProductIds":{"IN":"EP4361-PPSA16214_00-0000000000INDIKA","US":"UP4361-PPSA16215_00-0000000000INDIKA"},"psLabel":"PS5","altTitles":[]},{"title":"Indiana Jones and the Great Circle","steamAppId":"2677660","slug":"indiana-jones-and-the-great-circle","stores":["steam","ps","xbox"],"xboxBigId":"9N8FQ28Z6QX3","xboxTitle":"Indiana Jones and the Great Circle","psRegionProductIds":{"IN":"UP1003-PPSA26786_00-INDIANAJONESATGC","US":"UP1003-PPSA26786_00-INDIANAJONESATGC"},"psLabel":"PS5","altTitles":[]},{"title":"Like a Dragon: Infinite Wealth","steamAppId":"2072450","slug":"like-a-dragon-infinite-wealth","stores":["steam","ps","xbox"],"xboxBigId":"9P00SVGWDJCP","xboxTitle":"Like a Dragon: Infinite Wealth","psRegionProductIds":{"IN":"EP0177-PPSA06436_00-LIKEADRAGON80000","US":"UP0177-PPSA06435_00-LIKEADRAGON80000"},"psLabel":"PS5","altTitles":["Like a Dragon: Infinite Wealth PS4 & PS5"]},{"title":"Mouthwashing","steamAppId":"2475490","slug":"mouthwashing","stores":["steam","ps","xbox"],"xboxBigId":"9MVNCSJ14754","xboxTitle":"Mouthwashing","psRegionProductIds":{"IN":"UP7176-PPSA34836_00-0893827677310778","US":"UP7176-PPSA34836_00-0893827677310778"},"psLabel":"PS5","altTitles":[]},{"title":"Nine Sols","steamAppId":"1809540","slug":"nine-sols","stores":["steam","ps","xbox"],"xboxBigId":"9N3LGKGF3CC2","xboxTitle":"Nine Sols","psRegionProductIds":{"IN":"JP4443-PPSA25414_00-0905368681809535","US":"JP4443-PPSA25414_00-0905368681809535"},"psLabel":"PS5","altTitles":["Nine Sols PS4 & PS5"]},{"title":"Planet Coaster 2","steamAppId":"2688950","slug":"planet-coaster-2","stores":["steam","ps","xbox"],"xboxBigId":"9PK5WS0HXQKQ","xboxTitle":"Planet Coaster 2","psRegionProductIds":{"IN":"EP2377-PPSA19633_00-PLANETCOASTER200","US":"EP2377-PPSA19633_00-PLANETCOASTER200"},"psLabel":"PS5","altTitles":[]},{"title":"The Outlast Trials","steamAppId":"1304930","slug":"the-outlast-trials","stores":["steam","ps","xbox"],"xboxBigId":"9NR13RF1V2WV","xboxTitle":"The Outlast Trials","psRegionProductIds":{"IN":"EP4467-PPSA05004_00-3353269409144813","US":"UP2113-PPSA05003_00-2441492154131447"},"psLabel":"PS5","altTitles":[]},{"title":"The Planet Crafter","steamAppId":"1284190","slug":"the-planet-crafter","stores":["steam","ps","xbox"],"xboxBigId":"9N072VV7MFK7","xboxTitle":"The Planet Crafter","psRegionProductIds":{"IN":"HB2212-PPSA35396_00-0596873862006390","US":"HB2212-PPSA35396_00-0596873862006390"},"psLabel":"PS5","altTitles":[]},{"title":"Brotato","steamAppId":"1942280","slug":"brotato","stores":["steam","ps","xbox"],"xboxBigId":"9P9VNSQK1W3K","xboxTitle":"Brotato","psRegionProductIds":{"IN":"EP4425-PPSA17624_00-0875566639075585","US":"UP4425-PPSA18472_00-0566161477848897"},"psLabel":"PS5","altTitles":["Brotato PS4 & PS5"]},{"title":"DREDGE","steamAppId":"1562430","slug":"dredge","stores":["steam","ps","xbox"],"xboxBigId":"9MSVVM5NS9L6","xboxTitle":"DREDGE","psRegionProductIds":{"IN":"EP4064-PPSA09076_00-0619528414081649","US":"UP4064-PPSA09077_00-0441220012296936"},"psLabel":"PS5","altTitles":[]},{"title":"Disney Dreamlight Valley","steamAppId":"1401590","slug":"disney-dreamlight-valley","stores":["steam","ps","xbox"],"xboxBigId":"9NSF0BGH8D86","xboxTitle":"Disney Dreamlight Valley","psRegionProductIds":{"IN":"EP2006-PPSA08591_00-7676708866687130","US":"UP2006-PPSA05825_00-5943095808502838"},"psLabel":"PS5","altTitles":[]},{"title":"Immortals of Aveum","steamAppId":"2009100","slug":"immortals-of-aveum","stores":["steam","ps","xbox"],"xboxBigId":"9NSD4HTWM8HT","xboxTitle":"Immortals of Aveum™","psRegionProductIds":{"IN":"EP0006-PPSA08237_00-ARTEMISGAME00000","US":"UP0006-PPSA08236_00-ARTEMISGAME00000"},"psLabel":"PS5","altTitles":["Immortals of Aveum™"]},{"title":"Minecraft Legends","steamAppId":"1928870","slug":"minecraft-legends","stores":["steam","ps","xbox"],"xboxBigId":"9NF0D13RPX5L","xboxTitle":"Minecraft Legends","psRegionProductIds":{"IN":"EP4433-PPSA05510_00-1296939562310362","US":"UP4433-PPSA05509_00-8852642893808980"},"psLabel":"PS5","altTitles":[]},{"title":"As Dusk Falls","steamAppId":"1341820","slug":"as-dusk-falls","stores":["steam","ps","xbox"],"xboxBigId":"9NR7XDNVP5SW","xboxTitle":"As Dusk Falls","psRegionProductIds":{"IN":"EP4805-PPSA17815_00-0116471426676322","US":"UP4633-PPSA17818_00-0075138244833922"},"psLabel":"PS5","altTitles":["As Dusk Falls PS4® & PS5®"]},{"title":"Chivalry 2","steamAppId":"1824220","slug":"chivalry-2","stores":["steam","ps","xbox"],"xboxBigId":"9N7CJX93ZGWN","xboxTitle":"Chivalry 2","psRegionProductIds":{"IN":"EP0114-PPSA02184_00-6997552349846199","US":"UP0115-PPSA02183_00-3211965506283656"},"psLabel":"PS5","altTitles":["Chivalry 2 PS4 & PS5"]},{"title":"Construction Simulator","steamAppId":"1273400","slug":"construction-simulator","stores":["steam","ps","xbox"],"xboxBigId":"9NLFZVMSQ7CC","xboxTitle":"Construction Simulator","psRegionProductIds":{"IN":"EP2430-PPSA04383_00-5354442459740074","US":"UP2565-PPSA04379_00-8001017598364664"},"psLabel":"PS5","altTitles":[]},{"title":"Crash Bandicoot 4: It’s About Time","steamAppId":"1378990","slug":"crash-bandicoot-4-its-about-time","stores":["steam","ps","xbox"],"xboxBigId":"9PMXPQ307Z5P","xboxTitle":"Crash Bandicoot™ 4: It’s About Time","psRegionProductIds":{"IN":"EP0002-PPSA02433_00-CB4THEGAME000001","US":"UP0002-PPSA02432_00-CB4THEGAME000001"},"psLabel":"PS5","altTitles":["Crash Bandicoot™ 4: It’s About Time"]},{"title":"Grounded","steamAppId":"962130","slug":"grounded","stores":["steam","ps","xbox"],"xboxBigId":"9PJTHRNVH62H","xboxTitle":"Grounded","psRegionProductIds":{"IN":"EP6311-PPSA17008_00-OGUNQUIT00000000","US":"UP6312-PPSA15547_00-OGUNQUIT00000000"},"psLabel":"PS5","altTitles":["Grounded PS4® & PS5®"]},{"title":"High On Life","steamAppId":"1583230","slug":"high-on-life","stores":["steam","ps","xbox"],"xboxBigId":"9NL4714VTLRS","xboxTitle":"High On Life","psRegionProductIds":{"IN":"EP2886-PPSA15389_00-0937721911272224","US":"UP3024-PPSA15388_00-0636789504534087"},"psLabel":"PS5","altTitles":[]},{"title":"Immortals Fenyx Rising","steamAppId":"2221920","slug":"immortals-fenyx-rising","stores":["steam","ps","xbox"],"xboxBigId":"C07KJZRH0L7S","xboxTitle":"Immortals Fenyx Rising™","psRegionProductIds":{"IN":"EP0001-PPSA01506_00-GAME000000000000","US":"UP0001-PPSA01507_00-GAME000000000000"},"psLabel":"PS5","altTitles":["Immortals Fenyx Rising™ PS4 & PS5"]},{"title":"Pentiment","steamAppId":"1205520","slug":"pentiment","stores":["steam","ps","xbox"],"xboxBigId":"9NX6K9HN4F4K","xboxTitle":"Pentiment","psRegionProductIds":{"IN":"EP6311-PPSA16616_00-PLATITUDE0000000","US":"UP6312-PPSA15546_00-PLATITUDE0000000"},"psLabel":"PS5","altTitles":[]},{"title":"Vampire Survivors","steamAppId":"1794680","slug":"vampire-survivors","stores":["steam","ps","xbox"],"xboxBigId":"9PD5BM2Z8C4L","xboxTitle":"Vampire Survivors","psRegionProductIds":{"IN":"EB0324-PPSA21703_00-0027916840515656","US":"EB0324-PPSA21703_00-0027916840515656"},"psLabel":"PS5","altTitles":[]},{"title":"Car Mechanic Simulator 2021","steamAppId":"1190000","slug":"car-mechanic-simulator-2021","stores":["steam","ps","xbox"],"xboxBigId":"9NH019ZFFHTV","xboxTitle":"Car Mechanic Simulator 2021","psRegionProductIds":{"IN":"EP1549-PPSA02401_00-00CARMECHSIM2021","US":"UP1564-PPSA02400_00-00CARMECHSIM2021"},"psLabel":"PS5","altTitles":[]},{"title":"DEATHLOOP","steamAppId":"1252330","slug":"deathloop","stores":["steam","ps","xbox"],"xboxBigId":"9P5Z4530318L","xboxTitle":"DEATHLOOP","psRegionProductIds":{"IN":"EP1003-PPSA01670_00-DEATHLOOP0000000","US":"UP1003-PPSA01302_00-DEATHLOOP0000000"},"psLabel":"PS5","altTitles":[]},{"title":"Doki Doki Literature Club Plus!","steamAppId":"1388880","slug":"doki-doki-literature-club-plus","stores":["steam","ps","xbox"],"xboxBigId":"9MWQ4NQ5WX37","xboxTitle":"Doki Doki Literature Club Plus!","psRegionProductIds":{"IN":"EP0600-PPSA03733_00-DOKIDOKILITCLUBP","US":"UP0604-PPSA03732_00-DOKIDOKILITCLUBP"},"psLabel":"PS5","altTitles":[]},{"title":"Inscryption","steamAppId":"1092790","slug":"inscryption","stores":["steam","ps","xbox"],"xboxBigId":"9P8NSTDMZ11P","xboxTitle":"Inscryption","psRegionProductIds":{"IN":"EP3643-PPSA07023_00-4852126409539921","US":"UP3643-PPSA07022_00-3600510866394395"},"psLabel":"PS5","altTitles":[]},{"title":"Legend of Mana","steamAppId":"1175830","slug":"legend-of-mana","stores":["steam","ps","xbox"],"xboxBigId":"9P2S2QVRB97N","xboxTitle":"Legend of Mana","psRegionProductIds":{"IN":"EP0082-CUSA24496_00-LOMPS4EU00000001","US":"UP0082-CUSA24495_00-LOMPS4NA00000001"},"psLabel":"PS4","altTitles":[]},{"title":"Mass Effect Legendary Edition","steamAppId":"1328670","slug":"mass-effect-legendary-edition","stores":["steam","ps","xbox"],"xboxBigId":"9PKWHT7G60WQ","xboxTitle":"Mass Effect™ Legendary Edition","psRegionProductIds":{"IN":"EP0006-CUSA19515_00-METR000000000000","US":"UP0006-CUSA19500_00-METR000000000000"},"psLabel":"PS4","altTitles":["Mass Effect™ Legendary Edition"]},{"title":"MechWarrior 5: Mercenaries","steamAppId":"784080","slug":"mechwarrior-5-mercenaries","stores":["steam","ps","xbox"],"xboxBigId":"9PB86W3JK8Z5","xboxTitle":"MechWarrior 5: Mercenaries","psRegionProductIds":{"IN":"EP2520-PPSA03859_00-MWARRIOR5SIEEPS5","US":"UP2660-PPSA03858_00-MWARRIOR5SIEAPS5"},"psLabel":"PS5","altTitles":[]},{"title":"Medieval Dynasty","steamAppId":"1129580","slug":"medieval-dynasty","stores":["steam","ps","xbox"],"xboxBigId":"9PDDP6ML6XHF","xboxTitle":"Medieval Dynasty","psRegionProductIds":{"IN":"EP3550-PPSA07933_00-MEDIEVALDYNPS5EU","US":"UP3696-PPSA07934_00-MEDIEVALDYNPS5NA"},"psLabel":"PS5","altTitles":[]},{"title":"Minecraft Dungeons","steamAppId":"1672970","slug":"minecraft-dungeons","stores":["steam","ps","xbox"],"xboxBigId":"9N8NJ74FZTG9","xboxTitle":"Minecraft Dungeons","psRegionProductIds":{"IN":"EP4433-CUSA18797_00-DUNGEONSPS400000","US":"UP4433-CUSA18779_00-DUNGEONSPS400000"},"psLabel":"PS4","altTitles":[]},{"title":"Psychonauts 2","steamAppId":"607080","slug":"psychonauts-2","stores":["steam","ps","xbox"],"xboxBigId":"9NBR2VXT87SJ","xboxTitle":"Psychonauts 2","psRegionProductIds":{"IN":"EP6311-CUSA27146_00-PSYCHONAUTS2SIEE","US":"UP6312-CUSA27145_00-PSYCHONAUTS2SIEA"},"psLabel":"PS4","altTitles":[]},{"title":"Battlefield 4","steamAppId":"1238860","slug":"battlefield-4","stores":["steam","ps","xbox"],"xboxBigId":"BP15SF17LH13","xboxTitle":"Battlefield 4","psRegionProductIds":{"IN":"EP0006-CUSA00049_00-BATTLEFIELD40000","US":"UP0006-CUSA00110_00-BATTLEFIELD40000"},"psLabel":"PS4","altTitles":["Battlefield 4™"]},{"title":"DOOM 64","steamAppId":"1148590","slug":"doom-64","stores":["steam","ps","xbox"],"xboxBigId":"9MXND4PQLK3W","xboxTitle":"DOOM 64","psRegionProductIds":{"IN":"EP1003-CUSA16296_00-DOOM64X199700000","US":"UP1003-CUSA16287_00-DOOM64X199700000"},"psLabel":"PS4","altTitles":[]},{"title":"Fallout 76","steamAppId":"1151340","slug":"fallout-76","stores":["steam","ps","xbox"],"xboxBigId":"BS6WJ2L56B10","xboxTitle":"Fallout 76","psRegionProductIds":{"IN":"EP1003-PPSA30933_00-PROJECTSYMES0000","US":"UP1003-PPSA30932_00-PROJECTSYMES0000"},"psLabel":"PS5","altTitles":["Fallout 76 PS4 & PS5"]},{"title":"Need for Speed Heat","steamAppId":"1222680","slug":"need-for-speed-heat","stores":["steam","ps","xbox"],"xboxBigId":"BRZZLBF5T245","xboxTitle":"Need for Speed™ Heat","psRegionProductIds":{"IN":"EP0006-CUSA15090_00-NEEDFORSPEED2020","US":"UP0006-CUSA15081_00-NEEDFORSPEED2020"},"psLabel":"PS4","altTitles":["Need for Speed™ Heat"]},{"title":"ASTRONEER","steamAppId":"361420","slug":"astroneer","stores":["steam","ps","xbox"],"xboxBigId":"9NBLGGH43KZB","xboxTitle":"ASTRONEER","psRegionProductIds":{"IN":"EP2330-PPSA27623_00-ASTRONEER0000000","US":"UP2467-PPSA27622_00-ASTRONEER0000000"},"psLabel":"PS5","altTitles":[]},{"title":"Anno 1800","steamAppId":"916440","slug":"anno-1800","stores":["steam","ps","xbox"],"xboxBigId":"9PHKWCSZ0SQJ","xboxTitle":"Anno 1800","psRegionProductIds":{"IN":"EP0001-PPSA04719_00-ANNO1800PS000000","US":"UP0001-PPSA04716_00-ANNO1800PS000000"},"psLabel":"PS5","altTitles":[]},{"title":"Cooking Simulator","steamAppId":"641320","slug":"cooking-simulator","stores":["steam","ps","xbox"],"xboxBigId":"9N3DKKRHSJBT","xboxTitle":"Cooking Simulator","psRegionProductIds":{"IN":"EP5703-CUSA20218_00-001AP2020COOKING","US":"UP5522-CUSA28608_00-4983824635911138"},"psLabel":"PS4","altTitles":[]},{"title":"Descenders","steamAppId":"681280","slug":"descenders","stores":["steam","ps","xbox"],"xboxBigId":"C37XBX7DCBZ0","xboxTitle":"Descenders","psRegionProductIds":{"IN":"EP3999-CUSA10465_00-DESCENDERSGAMEEE","US":"UP4256-CUSA10441_00-DESCENDERSUSPS4V"},"psLabel":"PS4","altTitles":[]},{"title":"Disco Elysium - The Final Cut","steamAppId":"632470","slug":"disco-elysium-the-final-cut","stores":["steam","ps","xbox"],"xboxBigId":"9NTRS771L8HL","xboxTitle":"Disco Elysium - The Final Cut","psRegionProductIds":{"IN":"EP6757-PPSA03329_00-0902745586622586","US":"UP6758-PPSA03268_00-6401393671841114"},"psLabel":"PS5","altTitles":[]},{"title":"Far Cry New Dawn","steamAppId":"939960","slug":"far-cry-new-dawn","stores":["steam","ps","xbox"],"xboxBigId":"C1DDW4PRF6K5","xboxTitle":"Far Cry® New Dawn","psRegionProductIds":{"IN":"EP0001-CUSA13885_00-FARCRYBOWMORE000","US":"UP0001-CUSA13917_00-FARCRYBOWMORE000"},"psLabel":"PS4","altTitles":["Far Cry® New Dawn"]},{"title":"Ni no Kuni Wrath of the White Witch Remastered","steamAppId":"798460","slug":"ni-no-kuni-wrath-of-the-white-witch-remastered","stores":["steam","ps","xbox"],"xboxBigId":"9P7SL78VHVMF","xboxTitle":"Ni no Kuni Wrath of the White Witch™ Remastered","psRegionProductIds":{"IN":"EP0700-CUSA13079_00-NINOKUNIWOTWW000","US":"UP0700-CUSA14156_00-NINOKUNIWOTWW000"},"psLabel":"PS4","altTitles":["Ni no Kuni: Wrath of the White Witch Remastered","Ni no Kuni: Wrath of the White Witch™ Remastered"]},{"title":"RAGE 2","steamAppId":"548570","slug":"rage-2","stores":["steam","ps","xbox"],"xboxBigId":"C2DCJ95ZXBMS","xboxTitle":"RAGE 2","psRegionProductIds":{"IN":"EP1003-CUSA10300_00-RAGE02FULLGAME00","US":"UP1003-CUSA10339_00-RAGE02FULLGAME00"},"psLabel":"PS4","altTitles":[]},{"title":"Spyro Reignited Trilogy","steamAppId":"996580","slug":"spyro-reignited-trilogy","stores":["steam","ps","xbox"],"xboxBigId":"BWHFZNSL0PB5","xboxTitle":"Spyro™ Reignited Trilogy","psRegionProductIds":{"IN":"EP0002-CUSA12085_00-SPYROTRILOGY0001","US":"UP0002-CUSA12125_00-SPYROTRILOGY0001"},"psLabel":"PS4","altTitles":["Spyro™ Reignited Trilogy"]},{"title":"Trailmakers","steamAppId":"585420","slug":"trailmakers","stores":["steam","ps","xbox"],"xboxBigId":"9NSFGM8J6MBJ","xboxTitle":"Trailmakers","psRegionProductIds":{"IN":"EP3585-PPSA08379_00-PS5TRAILMAKESIEE","US":"UP3731-PPSA08380_00-PS5TRAILMAKESIEA"},"psLabel":"PS5","altTitles":[]},{"title":"Among Us","steamAppId":"945360","slug":"among-us","stores":["steam","ps","xbox"],"xboxBigId":"9NG07QJNK38J","xboxTitle":"Among Us","psRegionProductIds":{"IN":"EP7028-PPSA03596_00-AMONGUS5SIEE0001","US":"UP7032-PPSA03595_00-AMONGUS5SIEA0001"},"psLabel":"PS5","altTitles":[]},{"title":"DayZ","steamAppId":"221100","slug":"dayz","stores":["steam","ps","xbox"],"xboxBigId":"BSR9NLHVF1KL","xboxTitle":"DayZ","psRegionProductIds":{"IN":"EP2601-CUSA05645_00-DAYZ000000000001","US":"UP2739-CUSA15510_00-DAYZ000000000001"},"psLabel":"PS4","altTitles":[]},{"title":"House Flipper","steamAppId":"613100","slug":"house-flipper","stores":["steam","ps","xbox"],"xboxBigId":"9NBFGKQLMV33","xboxTitle":"House Flipper","psRegionProductIds":{"IN":"EP5347-CUSA23089_00-HOUSEFLIPPER00EU","US":"UP5167-CUSA23090_00-HOUSEFLIPPER00US"},"psLabel":"PS4","altTitles":[]},{"title":"Kingdom Two Crowns","steamAppId":"701160","slug":"kingdom-two-crowns","stores":["steam","ps","xbox"],"xboxBigId":"BWT2GPVWCH2F","xboxTitle":"Kingdom Two Crowns","psRegionProductIds":{"IN":"EP2187-CUSA13501_00-KINGDOMTWOCROWNS","US":"UP2320-CUSA13597_00-KINGDOMTWOCROWNS"},"psLabel":"PS4","altTitles":[]},{"title":"The Crew 2","steamAppId":"646910","slug":"the-crew-2","stores":["steam","ps","xbox"],"xboxBigId":"BV05F8VT7JJ4","xboxTitle":"The Crew® 2","psRegionProductIds":{"IN":"EP0001-CUSA08609_00-THECREW2SCEE0000","US":"UP0001-CUSA08600_00-THECREW2SCEA0000"},"psLabel":"PS4","altTitles":["The Crew® 2","The Crew® 2 Standard Edition"]},{"title":"Gang Beasts","steamAppId":"285900","slug":"gang-beasts","stores":["steam","ps","xbox"],"xboxBigId":"BPQZT43FWD49","xboxTitle":"Gang Beasts","psRegionProductIds":{"IN":"EP2154-CUSA04865_00-GANGBEASTSPS04EU","US":"UP2154-CUSA04794_00-GANGBEASTSPS04NA"},"psLabel":"PS4","altTitles":[]},{"title":"Prey","steamAppId":"480490","slug":"prey","stores":["steam","ps","xbox"],"xboxBigId":"BQMVWCMB8P59","xboxTitle":"Prey","psRegionProductIds":{"IN":"EP1003-CUSA06559_00-PREYPS4FULLGAME1","US":"UP1003-CUSA04493_00-PREYPS4FULLGAME1"},"psLabel":"PS4","altTitles":[]},{"title":"The Elder Scrolls Online","steamAppId":"306130","slug":"the-elder-scrolls-online","stores":["steam","ps","xbox"],"xboxBigId":"BRKX5CRMRTC2","xboxTitle":"The Elder Scrolls Online: Standard Edition","psRegionProductIds":{"IN":"EP1003-PPSA02018_00-OSPREYGAMECLIENT","US":"UP1003-PPSA02017_00-OSPREYGAMECLIENT"},"psLabel":"PS5","altTitles":["The Elder Scrolls Online (PS5)"]},{"title":"The Evil Within 2","steamAppId":"601430","slug":"the-evil-within-2","stores":["steam","ps","xbox"],"xboxBigId":"C40860J5R2MP","xboxTitle":"The Evil Within® 2","psRegionProductIds":{"IN":"EP1003-CUSA08975_00-PRJGDN0000000000","US":"UP1003-CUSA06166_00-PRJGDN0000000000"},"psLabel":"PS4","altTitles":[]},{"title":"The Long Dark","steamAppId":"305620","slug":"the-long-dark","stores":["steam","ps","xbox"],"xboxBigId":"C41ZDFQ82M1G","xboxTitle":"The Long Dark","psRegionProductIds":{"IN":"EP2845-PPSA30659_00-TLDRKFULLGAMEPS5","US":"UP2982-PPSA30658_00-TLDRKFULLGAMEPS5"},"psLabel":"PS5","altTitles":["The Long Dark PS4 & PS5"]},{"title":"DOOM","steamAppId":"379720","slug":"doom","stores":["steam","ps","xbox"],"xboxBigId":"C3QH42WRGM3R","xboxTitle":"DOOM","psRegionProductIds":{"IN":"EP1003-CUSA02092_00-DOOMEUROPEROWSKU","US":"UP1003-CUSA02085_00-DOOMNORTHAMERICA"},"psLabel":"PS4","altTitles":[]},{"title":"Dead by Daylight","steamAppId":"381210","slug":"dead-by-daylight","stores":["steam","ps","xbox"],"xboxBigId":"C0N22P73QZ60","xboxTitle":"Dead by Daylight","psRegionProductIds":{"IN":"EP3367-PPSA02049_00-DEADBYDAYLIGHT00","US":"UP3509-PPSA02048_00-DEADBYDAYLIGHT00"},"psLabel":"PS5","altTitles":["Dead by Daylight PS4® & PS5®"]},{"title":"Dishonored 2","steamAppId":"403640","slug":"dishonored-2","stores":["steam","ps","xbox"],"xboxBigId":"BSZM480TSWGP","xboxTitle":"Dishonored 2","psRegionProductIds":{"IN":"EP1003-CUSA03604_00-DISHONOREDTWOPS4","US":"UP1003-CUSA03642_00-DISHONORED2NAMER"},"psLabel":"PS4","altTitles":[]},{"title":"Far Cry Primal","steamAppId":"371660","slug":"far-cry-primal","stores":["steam","ps","xbox"],"xboxBigId":"BV6BRSLFJW3W","xboxTitle":"FAR CRY PRIMAL","psRegionProductIds":{"IN":"EP0001-CUSA03309_00-PRIMALGAME000001","US":"UP0001-CUSA03352_00-PRIMALGAME000001"},"psLabel":"PS4","altTitles":["Far Cry® Primal"]},{"title":"Human Fall Flat","steamAppId":"477160","slug":"human-fall-flat","stores":["steam","ps","xbox"],"xboxBigId":"BSMZH25V6V46","xboxTitle":"Human Fall Flat","psRegionProductIds":{"IN":"EP4395-PPSA02429_00-HFFGAME000000PS5","US":"UP4395-PPSA02431_00-HFFGAME000000PS5"},"psLabel":"PS5","altTitles":["Human: Fall Flat PS4 & PS5"]},{"title":"INSIDE","steamAppId":"304430","slug":"inside","stores":["steam","ps","xbox"],"xboxBigId":"C17GQF31D617","xboxTitle":"INSIDE","psRegionProductIds":{"IN":"EP2054-CUSA02754_00-INSIDE0000000000","US":"UP2054-CUSA05297_00-INSIDE0000000000"},"psLabel":"PS4","altTitles":[]},{"title":"Stardew Valley","steamAppId":"413150","slug":"stardew-valley","stores":["steam","ps","xbox"],"xboxBigId":"C3D891Z6TNQM","xboxTitle":"Stardew Valley","psRegionProductIds":{"IN":"EP2319-CUSA26625_00-2010147637670638","US":"UP2456-CUSA06840_00-STARDEW00000SIEA"},"psLabel":"PS4","altTitles":[]},{"title":"The Elder Scrolls V: Skyrim Special Edition","steamAppId":"489830","slug":"the-elder-scrolls-v-skyrim-special-edition","stores":["steam","ps","xbox"],"xboxBigId":"BQ1W1T1FC14W","xboxTitle":"The Elder Scrolls V: Skyrim Special Edition","psRegionProductIds":{"IN":"EP1003-PPSA03747_00-TESVSKYRIM000000","US":"UP1003-PPSA03746_00-TESVSKYRIM000000"},"psLabel":"PS5","altTitles":["The Elder Scrolls V: Skyrim Special Edition - PS5 & PS4"]},{"title":"Elite Dangerous","steamAppId":"359320","slug":"elite-dangerous","stores":["steam","ps","xbox"],"xboxBigId":"C3LW50BQJ878","xboxTitle":"Elite Dangerous Standard Edition","psRegionProductIds":{"IN":"EP2377-CUSA05308_00-EDBASEGAME000000","US":"UP2514-CUSA06362_00-EDBASEGAME000000"},"psLabel":"PS4","altTitles":[]},{"title":"Child of Light","steamAppId":"256290","slug":"child-of-light","stores":["steam","ps","xbox"],"xboxBigId":"BQ9Q620NC614","xboxTitle":"Child of Light","psRegionProductIds":{"IN":"EP0001-CUSA00074_00-CHILDOFLIGHT0001","US":"UP0001-CUSA00339_00-CHILDOFLIGHT0001"},"psLabel":"PS4","altTitles":["Child of Light™"]},{"title":"Far Cry 4","steamAppId":"298110","slug":"far-cry-4","stores":["steam","ps","xbox"],"xboxBigId":"C0KJ40T9QD86","xboxTitle":"Far Cry® 4","psRegionProductIds":{"IN":"EP0001-CUSA00462_00-FC4GAMEPS4000001","US":"UP0001-CUSA00496_00-FC4GAMEPS4000001"},"psLabel":"PS4","altTitles":["Far Cry® 4  "]},{"title":"The Evil Within","steamAppId":"268050","slug":"the-evil-within","stores":["steam","ps","xbox"],"xboxBigId":"C2M8HBNVPT1T","xboxTitle":"The Evil Within","psRegionProductIds":{"IN":"EP1003-CUSA00375_00-THEEVILWITHINROW","US":"UP1003-CUSA00203_00-THEEVILWITHINENG"},"psLabel":"PS4","altTitles":[]},{"title":"Rayman Legends","steamAppId":"242550","slug":"rayman-legends","stores":["steam","ps","xbox"],"xboxBigId":"C26K4DVGR45B","xboxTitle":"Rayman Legends","psRegionProductIds":{"IN":"EP0001-CUSA00031_00-RAYMANLEGENDS001","US":"UP0001-CUSA00069_00-RAYMANLEGENDS001"},"psLabel":"PS4","altTitles":["Rayman® Legends "]},{"title":"Shadowrun Returns","steamAppId":"234650","slug":"shadowrun-returns","stores":["steam","ps","xbox"],"xboxBigId":"9N6PHQ93Z451","xboxTitle":"Shadowrun Returns","psRegionProductIds":{"IN":"EP4139-PPSA04120_00-SHADOWRUNRETEU01","US":"UP4139-PPSA04121_00-SHADOWRUNRETNA01"},"psLabel":"PS5","altTitles":[]},{"title":"DOOM 3","steamAppId":"208200","slug":"doom-3","stores":["steam","ps","xbox"],"xboxBigId":"9NSL68D814GC","xboxTitle":"DOOM 3","psRegionProductIds":{"IN":"EP1003-CUSA16295_00-DOOM030000000000","US":"UP1003-CUSA16286_00-DOOM030000000000"},"psLabel":"PS4","altTitles":[]},{"title":"LIMBO","steamAppId":"48000","slug":"limbo","stores":["steam","ps","xbox"],"xboxBigId":"BTQMHK78ZPF9","xboxTitle":"LIMBO","psRegionProductIds":{"IN":"EP2054-CUSA01369_00-PLAYDEADD11LIMBO","US":"UP2054-CUSA01664_00-PLAYDEADD11LIMBO"},"psLabel":"PS4","altTitles":[]},{"title":"Denshattack!","steamAppId":"2524850","slug":"denshattack","stores":["steam","xbox"],"xboxBigId":"9N18L56XHK8Z","xboxTitle":"Denshattack!","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Gears of War: E-Day","steamAppId":"3010850","slug":"gears-of-war-e-day","stores":["steam","xbox"],"xboxBigId":"9N4PT8HGCDHQ","xboxTitle":"Gears of War: E-Day","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Halo: Campaign Evolved","steamAppId":"2806050","slug":"halo-campaign-evolved","stores":["steam","xbox"],"xboxBigId":"9N6J4RNFPKKL","xboxTitle":"Halo: Campaign Evolved - Standard Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Hela: of Mice & Magic","steamAppId":"3161310","slug":"hela-of-mice-magic","stores":["steam","xbox"],"xboxBigId":"9NMBDPRKK1XF","xboxTitle":"Hela: of Mice & Magic","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"REPLACED","steamAppId":"1663850","slug":"replaced","stores":["steam","xbox"],"xboxBigId":"9NV3L234VGXD","xboxTitle":"REPLACED","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"RuneScape: Dragonwilds","steamAppId":"1374490","slug":"runescape-dragonwilds","stores":["steam","xbox"],"xboxBigId":"9P402RWR63H4","xboxTitle":"RuneScape: Dragonwilds","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Shift At Midnight","steamAppId":"3722330","slug":"shift-at-midnight","stores":["steam","xbox"],"xboxBigId":"9N0WDPMXNHWN","xboxTitle":"Shift At Midnight","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"TerraTech Legion","steamAppId":"3596700","slug":"terratech-legion","stores":["steam","xbox"],"xboxBigId":"9NG66K0Z31LH","xboxTitle":"TerraTech Legion","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Battlefield 6","steamAppId":"2807960","slug":"battlefield-6","stores":["steam","xbox"],"xboxBigId":"9P2FF14JZLL3","xboxTitle":"Battlefield™ 6","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Dune: Awakening","steamAppId":"1172710","slug":"dune-awakening","stores":["steam","xbox"],"xboxBigId":"9PJ6FV3130QZ","xboxTitle":"Dune: Awakening","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"ROUTINE","steamAppId":"606160","slug":"routine","stores":["steam","xbox"],"xboxBigId":"9PCJT6TLCGGV","xboxTitle":"ROUTINE","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"RV There Yet?","steamAppId":"3949040","slug":"rv-there-yet","stores":["steam","xbox"],"xboxBigId":"9MW79BJVF3QX","xboxTitle":"RV There Yet?","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Soulstone Survivors","steamAppId":"2066020","slug":"soulstone-survivors","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"HB1034-PPSA27121_00-0602044320444798","US":"HB1034-PPSA27121_00-0602044320444798"},"psLabel":"PS5","altTitles":[]},{"title":"Supermarket Simulator","steamAppId":"2670630","slug":"supermarket-simulator","stores":["steam","xbox"],"xboxBigId":"9NR0GCBSLDW4","xboxTitle":"Supermarket Simulator","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Assassin's Creed Mirage","steamAppId":"3035570","slug":"assassins-creed-mirage","stores":["steam","xbox"],"xboxBigId":"9NZCJF5VF1NV","xboxTitle":"Assassin’s Creed® Mirage","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Avatar: Frontiers of Pandora","steamAppId":"2840770","slug":"avatar-frontiers-of-pandora","stores":["steam","xbox"],"xboxBigId":"9N9QJG4S82B5","xboxTitle":"Avatar: Frontiers of Pandora™","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Buckshot Roulette","steamAppId":"2835570","slug":"buckshot-roulette","stores":["steam","xbox"],"xboxBigId":"9P5B8CPQ9S7F","xboxTitle":"Buckshot Roulette","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Dragon Age: The Veilguard","steamAppId":"1845910","slug":"dragon-age-the-veilguard","stores":["steam","xbox"],"xboxBigId":"BSDX4FNNC0DK","xboxTitle":"Dragon Age™: The Veilguard","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Horizon Zero Dawn Remastered","steamAppId":"2561580","slug":"horizon-zero-dawn-remastered","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP9000-PPSA13427_00-HORIZONREMASTER1","US":"UP9000-PPSA13428_00-HORIZONREMASTER1"},"psLabel":"PS5","altTitles":["Horizon Zero Dawn™ Remastered"]},{"title":"Little Kitty, Big City","steamAppId":"1177980","slug":"little-kitty-big-city","stores":["steam","xbox"],"xboxBigId":"9NF5S7MLM8XT","xboxTitle":"Little Kitty, Big City","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Microsoft Flight Simulator 2024","steamAppId":"2537590","slug":"microsoft-flight-simulator-2024","stores":["steam","xbox"],"xboxBigId":"9P2VGCTBMM52","xboxTitle":"Microsoft Flight Simulator 2024 - Standard Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"V Rising","steamAppId":"1604030","slug":"v-rising","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0775-PPSA16262_00-0000000000000001","US":"UP0779-PPSA16263_00-0000000000000001"},"psLabel":"PS5","altTitles":[]},{"title":"ARK: Survival Ascended","steamAppId":"2399830","slug":"ark-survival-ascended","stores":["steam","xbox"],"xboxBigId":"9P33VJGVPHVP","xboxTitle":"ARK: Survival Ascended","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Blasphemous 2","steamAppId":"2114740","slug":"blasphemous-2","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4064-PPSA13579_00-BLASPHEMOUS20000","US":"UP4064-PPSA13580_00-BLASPHEMOUS20000"},"psLabel":"PS5","altTitles":[]},{"title":"Hi-Fi RUSH","steamAppId":"1817230","slug":"hi-fi-rush","stores":["steam","xbox"],"xboxBigId":"9NFTC552K3GJ","xboxTitle":"Hi-Fi RUSH","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"OCTOPATH TRAVELER II","steamAppId":"1971650","slug":"octopath-traveler-ii","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0082-PPSA09809_00-OCTOPATH2PS5E000","US":"UP0082-PPSA09797_00-OCTOPATH2PS5N000"},"psLabel":"PS5","altTitles":["OCTOPATH TRAVELER II PS4＆PS5"]},{"title":"REMNANT II","steamAppId":"1282100","slug":"remnant-ii","stores":["steam","xbox"],"xboxBigId":"9P9278ZMGQLJ","xboxTitle":"Remnant II® - Standard Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Redfall","steamAppId":"1294810","slug":"redfall","stores":["steam","xbox"],"xboxBigId":"9P8JRMWRQP4H","xboxTitle":"Redfall","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Returnal","steamAppId":"1649240","slug":"returnal","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP9000-PPSA01285_00-RETURNALGAME0001","US":"UP9000-PPSA01284_00-RETURNALGAME0001"},"psLabel":"PS5","altTitles":[]},{"title":"Sifu","steamAppId":"2138710","slug":"sifu","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2566-PPSA03001_00-4693207696815642","US":"UP2703-PPSA05132_00-4856299050197748"},"psLabel":"PS5","altTitles":[]},{"title":"Tom Clancy’s The Division 2","steamAppId":"2221490","slug":"tom-clancys-the-division-2","stores":["steam","xbox"],"xboxBigId":"BVQ3V30ZXVT5","xboxTitle":"Tom Clancy’s The Division 2","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Warhammer 40,000: Rogue Trader","steamAppId":"2186680","slug":"warhammer-40-000-rogue-trader","stores":["steam","xbox"],"xboxBigId":"9P30BFHZ1BKN","xboxTitle":"Warhammer 40,000: Rogue Trader","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"A Plague Tale: Requiem","steamAppId":"1182900","slug":"a-plague-tale-requiem","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4133-PPSA02785_00-APLAGUEOUTBURST0","US":"UP4133-PPSA05366_00-APLAGUEOUTBURST0"},"psLabel":"PS5","altTitles":[]},{"title":"FINAL FANTASY VI","steamAppId":"1173820","slug":"final-fantasy-vi","stores":["steam","xbox"],"xboxBigId":"9N255K81XBD3","xboxTitle":"FINAL FANTASY VI","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"FINAL FANTASY VII REMAKE INTERGRADE","steamAppId":"1462040","slug":"final-fantasy-vii-remake-intergrade","stores":["steam","xbox"],"xboxBigId":"9NRQVQ7ZRM7Z","xboxTitle":"FINAL FANTASY VII REMAKE INTERGRADE","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Ghostwire: Tokyo","steamAppId":"1475810","slug":"ghostwire-tokyo","stores":["steam","xbox"],"xboxBigId":"9PKP39CL0C8D","xboxTitle":"Ghostwire: Tokyo","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"PowerWash Simulator","steamAppId":"1290000","slug":"powerwash-simulator","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0082-PPSA04988_00-0663121687499994","US":"UP0082-PPSA04987_00-3528315769842001"},"psLabel":"PS5","altTitles":[]},{"title":"Raft","steamAppId":"648800","slug":"raft","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP7540-PPSA23241_00-0438218401573452","US":"UP7540-PPSA23241_00-0438218401573452"},"psLabel":"PS5","altTitles":[]},{"title":"Warhammer 40,000: Darktide","steamAppId":"1361210","slug":"warhammer-40-000-darktide","stores":["steam","xbox"],"xboxBigId":"9NT3WC6RKBVQ","xboxTitle":"Warhammer 40,000: Darktide","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Days Gone","steamAppId":"1259420","slug":"days-gone","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP9000-CUSA09175_00-DAYSGONECOMPLETE","US":"UP9000-CUSA08966_00-DAYSGONECOMPLETE"},"psLabel":"PS4","altTitles":["Days Gone™"]},{"title":"Escape Simulator","steamAppId":"1435790","slug":"escape-simulator","stores":["steam","xbox"],"xboxBigId":"9NKBDN695GTT","xboxTitle":"Escape Simulator","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"FINAL FANTASY","steamAppId":"1173770","slug":"final-fantasy","stores":["steam","xbox"],"xboxBigId":"9P20JCF7BV93","xboxTitle":"FINAL FANTASY","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"FINAL FANTASY II","steamAppId":"1173780","slug":"final-fantasy-ii","stores":["steam","xbox"],"xboxBigId":"9P8S1MN4066K","xboxTitle":"FINAL FANTASY II","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"FINAL FANTASY III","steamAppId":"1173790","slug":"final-fantasy-iii","stores":["steam","xbox"],"xboxBigId":"9NWDPFPPK30V","xboxTitle":"FINAL FANTASY III","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"FINAL FANTASY IV","steamAppId":"1173800","slug":"final-fantasy-iv","stores":["steam","xbox"],"xboxBigId":"9N8C07SS8C9D","xboxTitle":"FINAL FANTASY IV","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"FINAL FANTASY V","steamAppId":"1173810","slug":"final-fantasy-v","stores":["steam","xbox"],"xboxBigId":"9N9C8SV0S16W","xboxTitle":"FINAL FANTASY V","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Little Nightmares II","steamAppId":"860510","slug":"little-nightmares-ii","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA02154_00-LITTLENIGHTS2000","US":"UP0700-PPSA02200_00-LITTLENIGHTS2000"},"psLabel":"PS5","altTitles":["Little Nightmares II PS4 & PS5"]},{"title":"SnowRunner","steamAppId":"1465360","slug":"snowrunner","stores":["steam","xbox"],"xboxBigId":"9PNRSC0J6DT8","xboxTitle":"SnowRunner","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Battlefield 1","steamAppId":"1238840","slug":"battlefield-1","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0006-CUSA02387_00-BATTLEFIELD01000","US":"UP0006-CUSA02429_00-BATTLEFIELD01000"},"psLabel":"PS4","altTitles":["Battlefield™ 1"]},{"title":"Battlefield V","steamAppId":"1238810","slug":"battlefield-v","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0006-CUSA08670_00-BATTLEFIELDV0000","US":"UP0006-CUSA08724_00-BATTLEFIELDV0000"},"psLabel":"PS4","altTitles":["Battlefield™ V"]},{"title":"Battletoads","steamAppId":"1244950","slug":"battletoads","stores":["steam","xbox"],"xboxBigId":"9N7GCF5SGCXC","xboxTitle":"Battletoads","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Burnout Paradise Remastered","steamAppId":"1238080","slug":"burnout-paradise-remastered","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0006-CUSA10851_00-STELLARPARADISE0","US":"UP0006-CUSA10866_00-STELLARPARADISE0"},"psLabel":"PS4","altTitles":["Burnout™ Paradise Remastered"]},{"title":"Crusader Kings III","steamAppId":"1158310","slug":"crusader-kings-iii","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4139-PPSA02308_00-TTL0000000000002","US":"UP4139-PPSA02307_00-TTL0000000000001"},"psLabel":"PS5","altTitles":[]},{"title":"Dead Space 3","steamAppId":"1238060","slug":"dead-space-3","stores":["steam","xbox"],"xboxBigId":"BP73LMGB1DFD","xboxTitle":"Dead Space™ 3","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Gears Tactics","steamAppId":"1184050","slug":"gears-tactics","stores":["steam","xbox"],"xboxBigId":"9NN3HCKW5TPC","xboxTitle":"Gears Tactics","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Mirror's Edge Catalyst","steamAppId":"1233570","slug":"mirrors-edge-catalyst","stores":["steam","xbox"],"xboxBigId":"C48LBRJJCP2L","xboxTitle":"Mirror's Edge™ Catalyst","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Need for Speed Hot Pursuit Remastered","steamAppId":"1328660","slug":"need-for-speed-hot-pursuit-remastered","stores":["steam","xbox"],"xboxBigId":"9NMBJQ0265ZK","xboxTitle":"Need for Speed™ Hot Pursuit Remastered","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Ori and the Will of the Wisps","steamAppId":"1057090","slug":"ori-and-the-will-of-the-wisps","stores":["steam","xbox"],"xboxBigId":"9N8CD0XZKLP4","xboxTitle":"Ori and the Will of the Wisps","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Risk of Rain 2","steamAppId":"632360","slug":"risk-of-rain-2","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0290-PPSA06517_00-RISKOFRAIN2SIEE0","US":"UP0292-PPSA06516_00-RISKOFRAIN2SIEA0"},"psLabel":"PS5","altTitles":[]},{"title":"STAR WARS: Squadrons","steamAppId":"1222730","slug":"star-wars-squadrons","stores":["steam","xbox"],"xboxBigId":"BV9CWVQWNS4P","xboxTitle":"STAR WARS™: Squadrons","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"A Plague Tale: Innocence","steamAppId":"752590","slug":"a-plague-tale-innocence","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4133-PPSA02387_00-APLAGUETALEGAME0","US":"UP4133-PPSA02388_00-APLAGUETALEGAME0"},"psLabel":"PS5","altTitles":[]},{"title":"Age of Empires II: Definitive Edition","steamAppId":"813780","slug":"age-of-empires-ii-definitive-edition","stores":["steam","xbox"],"xboxBigId":"9N42SSSX2MTG","xboxTitle":"Age of Empires II: Definitive Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Assassin's Creed III Remastered","steamAppId":"911400","slug":"assassins-creed-iii-remastered","stores":["steam","xbox"],"xboxBigId":"BPMJ413V6BB2","xboxTitle":"Assassin's Creed® III Remastered","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Halo: The Master Chief Collection","steamAppId":"976730","slug":"halo-the-master-chief-collection","stores":["steam","xbox"],"xboxBigId":"9MT8PTGVHX2P","xboxTitle":"Halo: The Master Chief Collection","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Mortal Kombat 11","steamAppId":"976310","slug":"mortal-kombat-11","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP1018-PPSA01619_00-00MORTALKOMBAT11","US":"UP1018-PPSA01617_00-00MORTALKOMBAT11"},"psLabel":"PS5","altTitles":[]},{"title":"Slay the Spire","steamAppId":"646570","slug":"slay-the-spire","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP3717-CUSA15338_00-SLAYTHESPIREGAME","US":"UP3864-CUSA15289_00-SLAYTHESPIREGAME"},"psLabel":"PS4","altTitles":[]},{"title":"Celeste","steamAppId":"504230","slug":"celeste","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2120-CUSA11235_00-CELESTEXXCELESTE","US":"UP2120-CUSA11302_00-CELESTEXXCELESTE"},"psLabel":"PS4","altTitles":[]},{"title":"DRAGON BALL FighterZ","steamAppId":"678950","slug":"dragon-ball-fighterz","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA09789_00-DBPROJECTZGOKU18","US":"UP0700-PPSA09790_00-DBPROJECTZGOKU18"},"psLabel":"PS5","altTitles":["DRAGON BALL FighterZ PS4 & PS5"]},{"title":"Dead Cells","steamAppId":"588650","slug":"dead-cells","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP3862-PPSA15554_00-DEADCELLSPS5SIEE","US":"UP4016-PPSA15552_00-DEADCELLSPS5SIEA"},"psLabel":"PS5","altTitles":["Dead Cells (PS4® & PS5®)"]},{"title":"Kingdom Come: Deliverance","steamAppId":"379430","slug":"kingdom-come-deliverance","stores":["steam","xbox"],"xboxBigId":"BNBWFH89FCF1","xboxTitle":"Kingdom Come: Deliverance","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Overcooked! 2","steamAppId":"728880","slug":"overcooked-2","stores":["steam","xbox"],"xboxBigId":"BVJLKDG2TX8H","xboxTitle":"Overcooked! 2","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Strange Brigade","steamAppId":"312670","slug":"strange-brigade","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4529-CUSA07905_00-STRANGE000000001","US":"UP4363-CUSA08335_00-STRANGE000000002"},"psLabel":"PS4","altTitles":[]},{"title":"The Forest","steamAppId":"242760","slug":"the-forest","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0238-CUSA12398_00-THEFOREST0000000","US":"UP0240-CUSA10518_00-THEFOREST0000000"},"psLabel":"PS4","altTitles":["THE FOREST"]},{"title":"Assassin's Creed Origins","steamAppId":"582160","slug":"assassins-creed-origins","stores":["steam","xbox"],"xboxBigId":"BZGJRJC1FGF3","xboxTitle":"Assassin's Creed Origins","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Cuphead","steamAppId":"268910","slug":"cuphead","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP8254-CUSA20469_00-CUPHEAD000000000","US":"UP8062-CUSA20499_00-CUPHEAD000000000"},"psLabel":"PS4","altTitles":[]},{"title":"Dishonored: Death of the Outsider","steamAppId":"614570","slug":"dishonored-death-of-the-outsider","stores":["steam","xbox"],"xboxBigId":"C5F2XDQPPJKZ","xboxTitle":"Dishonored®: Death of the Outsider™","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"FOR HONOR","steamAppId":"304390","slug":"for-honor","stores":["steam","xbox"],"xboxBigId":"9N3DWR830CVN","xboxTitle":"FOR HONOR - Standard Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Hellblade: Senua's Sacrifice","steamAppId":"414340","slug":"hellblade-senuas-sacrifice","stores":["steam","xbox"],"xboxBigId":"C4Z7QM8FSXM2","xboxTitle":"Hellblade: Senua's Sacrifice","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Little Nightmares","steamAppId":"424840","slug":"little-nightmares","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-CUSA05952_00-LITTLENIGHTMARES"},"psLabel":"PS4","altTitles":[]},{"title":"Resident Evil 7 Biohazard","steamAppId":"418370","slug":"resident-evil-7-biohazard","stores":["steam","xbox"],"xboxBigId":"BVFDTJ1XF6CS","xboxTitle":"RESIDENT EVIL 7 biohazard","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"South Park: The Fractured But Whole","steamAppId":"488790","slug":"south-park-the-fractured-but-whole","stores":["steam","xbox"],"xboxBigId":"C4VLMWJWM7BG","xboxTitle":"South Park™: The Fractured but Whole™","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"What Remains of Edith Finch","steamAppId":"501300","slug":"what-remains-of-edith-finch","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2333-PPSA06208_00-EFINCHPS5SIEE000","US":"UP2470-PPSA06207_00-EFINCHPS5SIEA000"},"psLabel":"PS5","altTitles":[]},{"title":"Wolfenstein II: The New Colossus","steamAppId":"612880","slug":"wolfenstein-ii-the-new-colossus","stores":["steam","xbox"],"xboxBigId":"C4LLMHFQ1BXQ","xboxTitle":"Wolfenstein® II: The New Colossus™","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"theHunter: Call of the Wild","steamAppId":"518790","slug":"thehunter-call-of-the-wild","stores":["steam","xbox"],"xboxBigId":"BXBJQ1932138","xboxTitle":"theHunter: Call of the Wild™","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Assassin’s Creed Chronicles: India","steamAppId":"359610","slug":"assassins-creed-chronicles-india","stores":["steam","xbox"],"xboxBigId":"BTMS1PXLQ6P6","xboxTitle":"Assassin's Creed® Chronicles: India","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Assassin’s Creed Chronicles: Russia","steamAppId":"359600","slug":"assassins-creed-chronicles-russia","stores":["steam","xbox"],"xboxBigId":"BXQQQQ8HRBSF","xboxTitle":"Assassin's Creed® Chronicles: Russia","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Assassin's Creed Syndicate","steamAppId":"368500","slug":"assassins-creed-syndicate","stores":["steam","xbox"],"xboxBigId":"BXVQ8M4J9HNM","xboxTitle":"Assassin's Creed Syndicate","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Assassin’s Creed Chronicles: China","steamAppId":"354380","slug":"assassins-creed-chronicles-china","stores":["steam","xbox"],"xboxBigId":"BZQQ7HX8PZ05","xboxTitle":"Assassin's Creed® Chronicles: China","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Batman: Arkham Knight","steamAppId":"208650","slug":"batman-arkham-knight","stores":["steam","xbox"],"xboxBigId":"BSLX1RNXR6H7","xboxTitle":"Batman™: Arkham Knight","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"METAL GEAR SOLID V: THE PHANTOM PAIN","steamAppId":"287700","slug":"metal-gear-solid-v-the-phantom-pain","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0101-CUSA01154_00-MAINGAME00000000","US":"UP0101-CUSA01140_00-MAINGAME00000000"},"psLabel":"PS4","altTitles":["Metal Gear Solid V: The Phantom Pain"]},{"title":"Resident Evil","steamAppId":"304240","slug":"resident-evil","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA01067_00-BHRHDPS400000001","US":"UP0102-CUSA01068_00-BHRHDPS400000001"},"psLabel":"PS4","altTitles":[]},{"title":"Undertale","steamAppId":"391540","slug":"undertale","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP3746-CUSA09415_00-CB00000000000084","US":"UP3893-CUSA08801_00-TFSHVCUTPS400084"},"psLabel":"PS4","altTitles":[]},{"title":"Assassin's Creed Unity","steamAppId":"289650","slug":"assassins-creed-unity","stores":["steam","xbox"],"xboxBigId":"BRQH27C9RGXS","xboxTitle":"Assassin's Creed Unity","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Fable Anniversary","steamAppId":"288470","slug":"fable-anniversary","stores":["steam","xbox"],"xboxBigId":"C2Q32JM0BPZL","xboxTitle":"Fable Anniversary","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"South Park: The Stick of Truth","steamAppId":"213670","slug":"south-park-the-stick-of-truth","stores":["steam","xbox"],"xboxBigId":"C0QDQ0KX4HDV","xboxTitle":"South Park™: The Stick of Truth ™","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"The Binding of Isaac: Rebirth","steamAppId":"250900","slug":"the-binding-of-isaac-rebirth","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2103-CUSA01344_00-BINDINGOFISAACP4","US":"UP2103-CUSA00792_00-BINDINGOFISAACP4"},"psLabel":"PS4","altTitles":[]},{"title":"Wolfenstein: The New Order","steamAppId":"201810","slug":"wolfenstein-the-new-order","stores":["steam","xbox"],"xboxBigId":"BT9FFLG51VVG","xboxTitle":"Wolfenstein: The New Order","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Brutal Legend","steamAppId":"225260","slug":"brutal-legend","stores":["steam","xbox"],"xboxBigId":"C5DZFZ6NC5SQ","xboxTitle":"Brütal Legend","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Dead Space 2","steamAppId":"47780","slug":"dead-space-2","stores":["steam","xbox"],"xboxBigId":"C2PB7STLJGS0","xboxTitle":"Dead Space™ 2","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"RAGE","steamAppId":"9200","slug":"rage","stores":["steam","xbox"],"xboxBigId":"BR27BSZ2M3SR","xboxTitle":"RAGE","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Terraria","steamAppId":"105600","slug":"terraria","stores":["steam","xbox"],"xboxBigId":"BTNPS60N3114","xboxTitle":"Terraria","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Fallout: New Vegas","steamAppId":"22380","slug":"fallout-new-vegas","stores":["steam","xbox"],"xboxBigId":"BX3JNK07Z6QK","xboxTitle":"Fallout: New Vegas","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Dragon Age: Origins","steamAppId":"17450","slug":"dragon-age-origins","stores":["steam","xbox"],"xboxBigId":"BS9SX4Q6XJRF","xboxTitle":"Dragon Age: Origins","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Fallout 3","steamAppId":"22300","slug":"fallout-3","stores":["steam","xbox"],"xboxBigId":"C29HQ887KH4B","xboxTitle":"Fallout 3","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Psychonauts","steamAppId":"3830","slug":"psychonauts","stores":["steam","xbox"],"xboxBigId":"C5HHPG1TXDNG","xboxTitle":"Psychonauts","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Assassin’s Creed IV Black Flag","steamAppId":"242050","slug":"assassins-creed-iv-black-flag","stores":["steam","xbox"],"xboxBigId":"BRKMHZX1RCF2","xboxTitle":"Assassin's Creed IV Black Flag","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"High On Life 2","steamAppId":"2069250","slug":"high-on-life-2","stores":["steam","ps","xbox"],"xboxBigId":"9NF6XPSBTTGB","xboxTitle":"High On Life 2","psRegionProductIds":{"IN":"UP3024-PPSA30094_00-0334583576730525","US":"UP3024-PPSA30094_00-0334583576730525"},"psLabel":"PS5","altTitles":[]},{"title":"Super Meat Boy 3D","steamAppId":"3288210","slug":"super-meat-boy-3d","stores":["steam","ps","xbox"],"xboxBigId":"9NJ67TQQ51Z0","xboxTitle":"Super Meat Boy 3D","psRegionProductIds":{"IN":"EP0822-PPSA31162_00-SUPERMEATBOY3D05","US":"EP0822-PPSA31162_00-SUPERMEATBOY3D05"},"psLabel":"PS5","altTitles":[]},{"title":"Avowed","steamAppId":"2457220","slug":"avowed","stores":["steam","ps","xbox"],"xboxBigId":"9MSVPJCHHRPR","xboxTitle":"Avowed Standard Edition","psRegionProductIds":{"IN":"UP6312-PPSA26136_00-0827146390058176","US":"UP6312-PPSA26136_00-0827146390058176"},"psLabel":"PS5","altTitles":[]},{"title":"MARVEL Cosmic Invasion","steamAppId":"2753970","slug":"marvel-cosmic-invasion","stores":["steam","ps","xbox"],"xboxBigId":"9N79TQTZTQQ4","xboxTitle":"MARVEL Cosmic Invasion","psRegionProductIds":{"IN":"EP1470-PPSA29629_00-MARVELADOTEMUPS5","US":"EP1470-PPSA29629_00-MARVELADOTEMUPS5"},"psLabel":"PS5","altTitles":[]},{"title":"The Outer Worlds 2","steamAppId":"1449110","slug":"the-outer-worlds-2","stores":["steam","ps","xbox"],"xboxBigId":"9P8RMKXRML7D","xboxTitle":"The Outer Worlds 2","psRegionProductIds":{"IN":"UP6312-PPSA24588_00-0872768154966924","US":"UP6312-PPSA24588_00-0872768154966924"},"psLabel":"PS5","altTitles":[]},{"title":"Undisputed","steamAppId":"1451190","slug":"undisputed","stores":["steam","ps","xbox"],"xboxBigId":"9NQ6Z171XZX8","xboxTitle":"Undisputed","psRegionProductIds":{"IN":"EP4062-PPSA21914_00-UNDISPUTEDPS5EU1","US":"UP2047-PPSA21915_00-UNDISPUTEDPS5NA1"},"psLabel":"PS5","altTitles":[]},{"title":"Roboquest","steamAppId":"692890","slug":"roboquest","stores":["steam","ps","xbox"],"xboxBigId":"9P47S7NJGWZL","xboxTitle":"Roboquest","psRegionProductIds":{"IN":"EP6719-PPSA21396_00-ROBOQUEST0000000","US":"EP6719-PPSA21396_00-ROBOQUEST0000000"},"psLabel":"PS5","altTitles":[]},{"title":"Call of the Wild: The Angler","steamAppId":"1408610","slug":"call-of-the-wild-the-angler","stores":["steam","ps","xbox"],"xboxBigId":"9NDC5LJS839S","xboxTitle":"Call of the Wild: The Angler™","psRegionProductIds":{"IN":"EP3359-PPSA05537_00-TORTOISE00000000","US":"UP3501-PPSA05725_00-TORTOISE00000000"},"psLabel":"PS5","altTitles":["Call of the Wild: The Angler™"]},{"title":"TUNIC","steamAppId":"553420","slug":"tunic","stores":["steam","ps","xbox"],"xboxBigId":"9NLRT31Z4RWM","xboxTitle":"TUNIC","psRegionProductIds":{"IN":"EP0403-PPSA03055_00-8262565741901804","US":"UP0406-PPSA03054_00-3390974934506823"},"psLabel":"PS5","altTitles":[]},{"title":"007 First Light","steamAppId":"3768760","slug":"007-first-light","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Aniimo","steamAppId":"4126040","slug":"aniimo","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Arknights: Endfield","steamAppId":"4732690","slug":"arknights-endfield","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Assassin's Creed Black Flag Resynced","steamAppId":"3751950","slug":"assassins-creed-black-flag-resynced","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Black Jacket","steamAppId":"3100370","slug":"black-jacket","stores":["steam","xbox"],"xboxBigId":"9NTXGKBW2HSM","xboxTitle":"Black Jacket","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"CONTROL Resonant","steamAppId":"3669870","slug":"control-resonant","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Cairn","steamAppId":"1588550","slug":"cairn","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Chained Beasts","steamAppId":"3569420","slug":"chained-beasts","stores":["steam","xbox"],"xboxBigId":"9PKZRN4RJRC9","xboxTitle":"Chained Beasts","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Dead as Disco","steamAppId":"3404260","slug":"dead-as-disco","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Deep Dish Dungeon","steamAppId":"2871520","slug":"deep-dish-dungeon","stores":["steam","xbox"],"xboxBigId":"9PPF72ZH6RP8","xboxTitle":"Deep Dish Dungeon","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"EA SPORTS College Football 27","steamAppId":"4032350","slug":"ea-sports-college-football-27","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"EA SPORTS FC 27","steamAppId":"4080220","slug":"ea-sports-fc-27","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"EA SPORTS Madden NFL 27","steamAppId":"3940610","slug":"ea-sports-madden-nfl-27","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Football Manager 27","steamAppId":"4530370","slug":"football-manager-27","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"FreeStyle Football 2","steamAppId":"4004820","slug":"freestyle-football-2","stores":["steam","xbox"],"xboxBigId":"9N40V65R2R3R","xboxTitle":"FreeStyle Football 2 - Standard Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Half Sword","steamAppId":"2397300","slug":"half-sword","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Hell Let Loose: Vietnam","steamAppId":"3079210","slug":"hell-let-loose-vietnam","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"IRON NEST: Heavy Turret Simulator","steamAppId":"2950790","slug":"iron-nest-heavy-turret-simulator","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"MARVEL Tōkon: Fighting Souls","steamAppId":"3787240","slug":"marvel-tokon-fighting-souls","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Marathon","steamAppId":"3065800","slug":"marathon","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"JP9200-PPSA24487_00-MARBUNDLE0000001","US":"JP9200-PPSA24487_00-MARBUNDLE0000001"},"psLabel":"PS5","altTitles":[]},{"title":"Myth of Empires: Throne","steamAppId":"4510830","slug":"myth-of-empires-throne","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"NTE: Neverness to Everness","steamAppId":"4508340","slug":"nte-neverness-to-everness","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Neon Abyss 2","steamAppId":"2235200","slug":"neon-abyss-2","stores":["steam","xbox"],"xboxBigId":"9P5QV5XX8S9H","xboxTitle":"Neon Abyss 2","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"No More Room in Hell 2","steamAppId":"292000","slug":"no-more-room-in-hell-2","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"OVERSPRAY","steamAppId":"5601240","slug":"overspray","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Onimusha: Way of the Sword","steamAppId":"2638890","slug":"onimusha-way-of-the-sword","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Outbound","steamAppId":"2681030","slug":"outbound","stores":["steam","xbox"],"xboxBigId":"9PFWZMT737GG","xboxTitle":"Outbound","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Permafrost","steamAppId":"2254990","slug":"permafrost","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Phantom Blade Zero","steamAppId":"4115450","slug":"phantom-blade-zero","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Planet Zoo 2","steamAppId":"3219030","slug":"planet-zoo-2","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Planet of Lana II","steamAppId":"2997230","slug":"planet-of-lana-ii","stores":["steam","xbox"],"xboxBigId":"9PL89B9HCZ9W","xboxTitle":"Planet of Lana II","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Quarantine Zone: The Last Check","steamAppId":"3419520","slug":"quarantine-zone-the-last-check","stores":["steam","xbox"],"xboxBigId":"9P9446P7D9TZ","xboxTitle":"Quarantine Zone: The Last Check","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"REANIMAL","steamAppId":"2129530","slug":"reanimal","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"RIDE 6","steamAppId":"2815070","slug":"ride-6","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4356-PPSA21725_00-RIDE6FULLGAME000","US":"EP4356-PPSA21725_00-RIDE6FULLGAME000"},"psLabel":"PS5","altTitles":[]},{"title":"Rayman Legends Retold","steamAppId":"4084710","slug":"rayman-legends-retold","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"SONIC PICO PARK","steamAppId":"4304060","slug":"sonic-pico-park","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EB2628-PPSA39090_00-0908169214820039","US":"EB2628-PPSA39090_00-0908169214820039"},"psLabel":"PS5","altTitles":[]},{"title":"STAGE TOUR","steamAppId":"4452700","slug":"stage-tour","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"STAR WARS Zero Company","steamAppId":"2075800","slug":"star-wars-zero-company","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"STAR WARS: Galactic Racer","steamAppId":"4078430","slug":"star-wars-galactic-racer","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Sanitarium Enhanced","steamAppId":"4980620","slug":"sanitarium-enhanced","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Silver Pines","steamAppId":"2333000","slug":"silver-pines","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Sledding Game","steamAppId":"3438850","slug":"sledding-game","stores":["steam","xbox"],"xboxBigId":"9N9C1TB18R3B","xboxTitle":"Sledding Game","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Soulmask","steamAppId":"2646460","slug":"soulmask","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Star Trek: Voyager - Across the Unknown","steamAppId":"2643390","slug":"star-trek-voyager-across-the-unknown","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Starsand Island","steamAppId":"2966320","slug":"starsand-island","stores":["steam","xbox"],"xboxBigId":"9P86LLDCL5CC","xboxTitle":"Starsand Island","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Subnautica 2","steamAppId":"1962700","slug":"subnautica-2","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Terrible Lizards","steamAppId":"2920220","slug":"terrible-lizards","stores":["steam","xbox"],"xboxBigId":"9PKFL1XJT73S","xboxTitle":"Terrible Lizards","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"The Wolf Among Us Remastered","steamAppId":"3884860","slug":"the-wolf-among-us-remastered","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP5844-PPSA37266_00-RUBIKS000000SIEA","US":"UP5844-PPSA37266_00-RUBIKS000000SIEA"},"psLabel":"PS5","altTitles":[]},{"title":"Thief: The Dark Project Remastered","steamAppId":"4200960","slug":"thief-the-dark-project-remastered","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Trails in the Sky 2nd Chapter","steamAppId":"4225980","slug":"trails-in-the-sky-2nd-chapter","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP8299-PPSA35169_00-TRAILSINTHESKY02","US":"UP8299-PPSA35169_00-TRAILSINTHESKY02"},"psLabel":"PS5","altTitles":[]},{"title":"Train Sim World 7","steamAppId":"4678800","slug":"train-sim-world-7","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Transport Fever 3","steamAppId":"3493540","slug":"transport-fever-3","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"VOID/BREAKER","steamAppId":"2615540","slug":"void-breaker","stores":["steam","xbox"],"xboxBigId":"9N9K5QP9G3GL","xboxTitle":"VOID/BREAKER","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Well Dweller","steamAppId":"3699590","slug":"well-dweller","stores":["steam","xbox"],"xboxBigId":"9PLH7R84GJWP","xboxTitle":"Well Dweller","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Windrose","steamAppId":"3041230","slug":"windrose","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Wish Upon A Llama","steamAppId":"2262630","slug":"wish-upon-a-llama","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Zenless Zone Zero","steamAppId":"4162040","slug":"zenless-zone-zero","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Absolum","steamAppId":"1904480","slug":"absolum","stores":["steam","xbox"],"xboxBigId":"9NR6NJ401NBS","xboxTitle":"Absolum","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Animal Shelter 2","steamAppId":"2658510","slug":"animal-shelter-2","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UB2099-PPSA34416_00-GISHELTER2000001","US":"UB2099-PPSA34416_00-GISHELTER2000001"},"psLabel":"PS5","altTitles":[]},{"title":"Arena Breakout: Infinite","steamAppId":"2073620","slug":"arena-breakout-infinite","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"BALL x PIT","steamAppId":"2062430","slug":"ball-x-pit","stores":["steam","xbox"],"xboxBigId":"9MWXF3SRD7QN","xboxTitle":"BALL x PIT","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Battlefield REDSEC","steamAppId":"3028330","slug":"battlefield-redsec","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Borderlands 4","steamAppId":"1285190","slug":"borderlands-4","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Clair Obscur: Expedition 33","steamAppId":"1903340","slug":"clair-obscur-expedition-33","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"CloverPit","steamAppId":"3314790","slug":"cloverpit","stores":["steam","xbox"],"xboxBigId":"9P8V7HR160B4","xboxTitle":"CloverPit","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Crime Simulator","steamAppId":"2737070","slug":"crime-simulator","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP5987-PPSA31325_00-ULGCRIMESIM00001","US":"EP5987-PPSA31325_00-ULGCRIMESIM00001"},"psLabel":"PS5","altTitles":[]},{"title":"Cronos: The New Dawn","steamAppId":"2101960","slug":"cronos-the-new-dawn","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Demon Slayer -Kimetsu no Yaiba- The Hinokami Chronicles 2","steamAppId":"2928600","slug":"demon-slayer-kimetsu-no-yaiba-the-hinokami-chronicles-2","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"HP0177-PPSA25427_00-HINOKAMI20000000","US":"HP0177-PPSA25427_00-HINOKAMI20000000"},"psLabel":"PS5","altTitles":["Demon Slayer -Kimetsu no Yaiba- The Hinokami Chronicles 2 Standard Edition PS4 & PS5"]},{"title":"Digimon Story Time Stranger","steamAppId":"1984270","slug":"digimon-story-time-stranger","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA24701_00-DIGIMONSTORYTS00","US":"UP0700-PPSA24702_00-DIGIMONSTORYTS00"},"psLabel":"PS5","altTitles":[]},{"title":"Dispatch","steamAppId":"2592160","slug":"dispatch","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"EA SPORTS Madden NFL 26","steamAppId":"3230400","slug":"ea-sports-madden-nfl-26","stores":["steam","xbox"],"xboxBigId":"9NVD16NP4J8T","xboxTitle":"EA SPORTS™ Madden NFL 26","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Easy Delivery Co.","steamAppId":"3293010","slug":"easy-delivery-co","stores":["steam","xbox"],"xboxBigId":"9PDC8J1BSV8B","xboxTitle":"Easy Delivery Co.","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Hell is Us","steamAppId":"1620730","slug":"hell-is-us","stores":["steam","xbox"],"xboxBigId":"9N9097G0XZMB","xboxTitle":"Hell is Us","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Infinity Nikki","steamAppId":"3164330","slug":"infinity-nikki","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Killing Floor 3","steamAppId":"1430190","slug":"killing-floor-3","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Monster Train 2","steamAppId":"2742830","slug":"monster-train-2","stores":["steam","xbox"],"xboxBigId":"9NJC29JG70LM","xboxTitle":"Monster Train 2","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Monsters are Coming!","steamAppId":"2934220","slug":"monsters-are-coming","stores":["steam","xbox"],"xboxBigId":"9PJBKF27C16M","xboxTitle":"Monsters are Coming!","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"RoadCraft","steamAppId":"2104890","slug":"roadcraft","stores":["steam","xbox"],"xboxBigId":"9N4J937WLFPZ","xboxTitle":"RoadCraft","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"SILENT HILL f","steamAppId":"2947440","slug":"silent-hill-f","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"JP0101-PPSA21159_00-MAINGAME00000000","US":"JP0101-PPSA21159_00-MAINGAME00000000"},"psLabel":"PS5","altTitles":[]},{"title":"SWORN","steamAppId":"1763250","slug":"sworn","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4064-PPSA21617_00-SWORN00000000000","US":"EP4064-PPSA21617_00-SWORN00000000000"},"psLabel":"PS5","altTitles":[]},{"title":"SYNDUALITY Echo of Ada","steamAppId":"1245480","slug":"synduality-echo-of-ada","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA07140_00-SYNDUALITYADA000","US":"UP0700-PPSA07141_00-SYNDUALITYADA000"},"psLabel":"PS5","altTitles":[]},{"title":"Shape of Dreams","steamAppId":"2444750","slug":"shape-of-dreams","stores":["steam","xbox"],"xboxBigId":"9PK0DZ68LGC0","xboxTitle":"Shape of Dreams","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Slime Rancher 2","steamAppId":"1657630","slug":"slime-rancher-2","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Sonic Racing: CrossWorlds","steamAppId":"2486820","slug":"sonic-racing-crossworlds","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"SpongeBob SquarePants: Titans of the Tide","steamAppId":"2479650","slug":"spongebob-squarepants-titans-of-the-tide","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4389-PPSA26893_00-SPONGEBOBGOO00WW","US":"EP4389-PPSA26893_00-SPONGEBOBGOO00WW"},"psLabel":"PS5","altTitles":[]},{"title":"Surviving Mars: Relaunched","steamAppId":"3215050","slug":"surviving-mars-relaunched","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Tainted Grail: The Fall of Avalon","steamAppId":"1466060","slug":"tainted-grail-the-fall-of-avalon","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP8388-PPSA19411_00-0156050014836696","US":"EP8388-PPSA19411_00-0156050014836696"},"psLabel":"PS5","altTitles":[]},{"title":"The Jackbox Party Pack 11","steamAppId":"3364070","slug":"the-jackbox-party-pack-11","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP2139-PPSA29371_00-0098826392284174"},"psLabel":"PS5","altTitles":[]},{"title":"The Last Caretaker","steamAppId":"1783560","slug":"the-last-caretaker","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"The Séance of Blake Manor","steamAppId":"1395520","slug":"the-seance-of-blake-manor","stores":["steam","xbox"],"xboxBigId":"9PNRLJNDPP4G","xboxTitle":"The Séance of Blake Manor","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Titan Quest II","steamAppId":"1154030","slug":"titan-quest-ii","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Tomb Raider IV-VI Remastered","steamAppId":"2525380","slug":"tomb-raider-iv-vi-remastered","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Trails in the Sky 1st Chapter","steamAppId":"3375780","slug":"trails-in-the-sky-1st-chapter","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP8299-PPSA28465_00-TRAILSINTHESKY01","US":"UP8299-PPSA28465_00-TRAILSINTHESKY01"},"psLabel":"PS5","altTitles":[]},{"title":"UNBEATABLE","steamAppId":"2240620","slug":"unbeatable","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP3639-PPSA21262_00-0702192039072195","US":"UP3639-PPSA21262_00-0702192039072195"},"psLabel":"PS5","altTitles":[]},{"title":"WUCHANG: Fallen Feathers","steamAppId":"2277560","slug":"wuchang-fallen-feathers","stores":["steam","xbox"],"xboxBigId":"9NPRHD8GQKQS","xboxTitle":"WUCHANG: Fallen Feathers","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Where Winds Meet","steamAppId":"3564740","slug":"where-winds-meet","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Wobbly Life","steamAppId":"1211020","slug":"wobbly-life","stores":["steam","xbox"],"xboxBigId":"9NS86BQ33SPX","xboxTitle":"Wobbly Life","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Wuthering Waves","steamAppId":"3513350","slug":"wuthering-waves","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Yakuza 0 Director's Cut","steamAppId":"2988580","slug":"yakuza-0-directors-cut","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"JP0177-PPSA31327_00-MAINGAME00000000","US":"JP0177-PPSA31327_00-MAINGAME00000000"},"psLabel":"PS5","altTitles":["Yakuza 0 Director's Cut PS5"]},{"title":"Age of Mythology: Retold","steamAppId":"1934680","slug":"age-of-mythology-retold","stores":["steam","xbox"],"xboxBigId":"9NPKGVXPFRSX","xboxTitle":"Age of Mythology: Retold","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Alone in the Dark","steamAppId":"1310410","slug":"alone-in-the-dark","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4389-PPSA08135_00-ALONEINTHEDARKEU","US":"UP4389-PPSA08240_00-ALONEINTHEDARKUS"},"psLabel":"PS5","altTitles":[]},{"title":"CarX Street","steamAppId":"1114150","slug":"carx-street","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4910-PPSA25972_00-0195277423964282","US":"EP4910-PPSA25972_00-0195277423964282"},"psLabel":"PS5","altTitles":[]},{"title":"Delta Force","steamAppId":"2507950","slug":"delta-force","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Gray Zone Warfare","steamAppId":"2479810","slug":"gray-zone-warfare","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Halls of Torment","steamAppId":"2218750","slug":"halls-of-torment","stores":["steam","xbox"],"xboxBigId":"9NMNMS626R59","xboxTitle":"Halls of Torment","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Home Safety Hotline","steamAppId":"2357910","slug":"home-safety-hotline","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP6776-PPSA23105_00-0601228882710534","US":"UP6778-PPSA23104_00-0782396638080530"},"psLabel":"PS5","altTitles":[]},{"title":"Jujutsu Kaisen Cursed Clash","steamAppId":"1877020","slug":"jujutsu-kaisen-cursed-clash","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA09535_00-JJKCVSX400000000","US":"UP0700-PPSA09536_00-JJKCVSX400000000"},"psLabel":"PS5","altTitles":["Jujutsu Kaisen Cursed Clash PS4 & PS5"]},{"title":"KINGDOM HEARTS -HD 1.5+2.5 ReMIX-","steamAppId":"2552430","slug":"kingdom-hearts-hd-1-5-2-5-remix","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Marvel Rivals","steamAppId":"2767030","slug":"marvel-rivals","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"MechWarrior 5: Clans","steamAppId":"2000890","slug":"mechwarrior-5-clans","stores":["steam","xbox"],"xboxBigId":"9P9FJCK32PMT","xboxTitle":"MechWarrior 5: Clans","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Morimens","steamAppId":"3052450","slug":"morimens","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Once Human","steamAppId":"2139460","slug":"once-human","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Pacific Drive","steamAppId":"1458140","slug":"pacific-drive","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Palia","steamAppId":"2707930","slug":"palia","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Pixel Gun 3D: PC Edition","steamAppId":"2524890","slug":"pixel-gun-3d-pc-edition","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Predecessor","steamAppId":"961200","slug":"predecessor","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Prince of Persia The Lost Crown","steamAppId":"2751000","slug":"prince-of-persia-the-lost-crown","stores":["steam","xbox"],"xboxBigId":"9P4LSLG7B8CT","xboxTitle":"Prince of Persia The Lost Crown","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"S.T.A.L.K.E.R. 2: Heart of Chornobyl","steamAppId":"1643320","slug":"s-t-a-l-k-e-r-2-heart-of-chornobyl","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"SMITE 2","steamAppId":"2437170","slug":"smite-2","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"SWORD ART ONLINE Fractured Daydream","steamAppId":"1858630","slug":"sword-art-online-fractured-daydream","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA06568_00-SWORDARTONLINE07","US":"UP0700-PPSA06569_00-SWORDARTONLINE07"},"psLabel":"PS5","altTitles":[]},{"title":"Satisfactory","steamAppId":"526870","slug":"satisfactory","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Sengoku Dynasty","steamAppId":"1702010","slug":"sengoku-dynasty","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP3550-PPSA26057_00-SENGOKUDYNPS5GP0","US":"EP3550-PPSA26057_00-SENGOKUDYNPS5GP0"},"psLabel":"PS5","altTitles":[]},{"title":"Strinova","steamAppId":"1282270","slug":"strinova","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Taiko no Tatsujin: Rhythm Festival","steamAppId":"2288630","slug":"taiko-no-tatsujin-rhythm-festival","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA16412_00-TAIKORHYTHMFES00","US":"UP0700-PPSA16411_00-TAIKORHYTHMFES00"},"psLabel":"PS5","altTitles":[]},{"title":"The Crew Motorfest","steamAppId":"2698940","slug":"the-crew-motorfest","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0001-CUSA26572_00-THECREWORL000000","US":"UP0001-CUSA26571_00-THECREWORL000000"},"psLabel":"PS4","altTitles":[]},{"title":"The Lord of the Rings: Return to Moria","steamAppId":"2933130","slug":"the-lord-of-the-rings-return-to-moria","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP7581-PPSA16618_00-0277621140622233","US":"UP7583-PPSA16617_00-0214089695784057"},"psLabel":"PS5","altTitles":["The Lord of the Rings: Return to Moria™"]},{"title":"Void Crew","steamAppId":"1063420","slug":"void-crew","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4133-PPSA28509_00-VOIDCREWGAME0000","US":"EP4133-PPSA28509_00-VOIDCREWGAME0000"},"psLabel":"PS5","altTitles":[]},{"title":"Witchfire","steamAppId":"3156770","slug":"witchfire","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"ZERO Sievert","steamAppId":"1782120","slug":"zero-sievert","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Age of Wonders 4","steamAppId":"1669000","slug":"age-of-wonders-4","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Aimlabs","steamAppId":"714010","slug":"aimlabs","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Bomb Rush Cyberfunk","steamAppId":"1353230","slug":"bomb-rush-cyberfunk","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2422-PPSA06690_00-5067157425365296","US":"UP2557-PPSA11326_00-3935354892661937"},"psLabel":"PS5","altTitles":["Bomb Rush Cyberfunk PS4 & PS5"]},{"title":"Cassette Beasts","steamAppId":"1321440","slug":"cassette-beasts","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"DAVE THE DIVER","steamAppId":"1868140","slug":"dave-the-diver","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Fae Farm","steamAppId":"2230110","slug":"fae-farm","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP2233-PPSA21994_00-FAEFARMBASEPS500","US":"UP2233-PPSA21994_00-FAEFARMBASEPS500"},"psLabel":"PS5","altTitles":[]},{"title":"Forza Motorsport","steamAppId":"2440510","slug":"forza-motorsport","stores":["steam","xbox"],"xboxBigId":"9PLKVSWR299F","xboxTitle":"Forza Motorsport Standard Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"In Stars And Time","steamAppId":"1677310","slug":"in-stars-and-time","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Jagged Alliance 3","steamAppId":"1084160","slug":"jagged-alliance-3","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4389-PPSA09572_00-JAGGEDALLIANCE03","US":"UP4389-PPSA09569_00-JAGGEDALLIANCE03"},"psLabel":"PS5","altTitles":[]},{"title":"Killer Frequency","steamAppId":"1903620","slug":"killer-frequency","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4064-PPSA09522_00-KILLERFREQUENCY0","US":"UP4064-PPSA09523_00-KILLERFREQUENCY0"},"psLabel":"PS5","altTitles":[]},{"title":"Lords of the Fallen","steamAppId":"1501750","slug":"lords-of-the-fallen","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Magic: The Gathering Arena","steamAppId":"2141910","slug":"magic-the-gathering-arena","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Mega Man Battle Network Legacy Collection Vol. 2","steamAppId":"1798020","slug":"mega-man-battle-network-legacy-collection-vol-2","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA31430_00-MMBNC20000000000","US":"UP0102-CUSA31429_00-MMBNC20000000000"},"psLabel":"PS4","altTitles":[]},{"title":"My Time at Sandrock","steamAppId":"1084600","slug":"my-time-at-sandrock","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2011-PPSA14718_00-0195772321035412","US":"UP2011-PPSA14717_00-0297864284132060"},"psLabel":"PS5","altTitles":[]},{"title":"PAYDAY 3","steamAppId":"1272080","slug":"payday-3","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Ready or Not","steamAppId":"1144200","slug":"ready-or-not","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Riders Republic","steamAppId":"2290180","slug":"riders-republic","stores":["steam","xbox"],"xboxBigId":"9P1RPXHWZ1C7","xboxTitle":"Riders Republic™","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"RoboCop: Rogue City","steamAppId":"1681430","slug":"robocop-rogue-city","stores":["steam","xbox"],"xboxBigId":"9PKF2LDFPXTN","xboxTitle":"RoboCop: Rogue City","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Roots of Pacha","steamAppId":"1245560","slug":"roots-of-pacha","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EB0275-PPSA18928_00-0700800232590792","US":"UB0085-PPSA18837_00-0948967029670211"},"psLabel":"PS5","altTitles":["Roots of Pacha PS4 & PS5"]},{"title":"Slay the Princess — The Pristine Cut","steamAppId":"1989270","slug":"slay-the-princess-the-pristine-cut","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Thief Simulator 2","steamAppId":"1332720","slug":"thief-simulator-2","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP5987-PPSA21997_00-0261948773137492","US":"UP5805-PPSA21998_00-0601561958036511"},"psLabel":"PS5","altTitles":[]},{"title":"This Bed We Made","steamAppId":"1243850","slug":"this-bed-we-made","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP7664-PPSA17885_00-0347604013795669","US":"UP7666-PPSA17884_00-0193558750092408"},"psLabel":"PS5","altTitles":[]},{"title":"Tom Clancy's Ghost Recon Breakpoint","steamAppId":"2231380","slug":"tom-clancys-ghost-recon-breakpoint","stores":["steam","xbox"],"xboxBigId":"C3VVNLQQ54F8","xboxTitle":"Tom Clancy's Ghost Recon Breakpoint","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"We Love Katamari REROLL+ Royal Reverie","steamAppId":"1730700","slug":"we-love-katamari-reroll-royal-reverie","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA08951_00-WELOVEKINGJR0000","US":"UP0700-PPSA08954_00-WELOVEKINGJR0000"},"psLabel":"PS5","altTitles":["We Love Katamari REROLL+ Royal Reverie PS4 & PS5"]},{"title":"Builder Simulator","steamAppId":"1120320","slug":"builder-simulator","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP6941-CUSA44625_00-0316758119206169","US":"UP6946-CUSA44624_00-0059795613280096"},"psLabel":"PS4","altTitles":[]},{"title":"Destroy All Humans! 2 - Reprobed","steamAppId":"1266700","slug":"destroy-all-humans-2-reprobed","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Dome Keeper","steamAppId":"1637320","slug":"dome-keeper","stores":["steam","xbox"],"xboxBigId":"9P8XKV2D5DZ5","xboxTitle":"Dome Keeper","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Guild Wars 2","steamAppId":"1284210","slug":"guild-wars-2","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"HITMAN World of Assassination","steamAppId":"1659040","slug":"hitman-world-of-assassination","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Mount & Blade II: Bannerlord","steamAppId":"261550","slug":"mount-blade-ii-bannerlord","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"PlateUp!","steamAppId":"1599600","slug":"plateup","stores":["steam","xbox"],"xboxBigId":"9P2HHT3VS7MP","xboxTitle":"PlateUp!","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"SIGNALIS","steamAppId":"1262350","slug":"signalis","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP3717-CUSA34423_00-SIGNALIS0000004E","US":"UP3864-CUSA34422_00-SIGNALIS0000004A"},"psLabel":"PS4","altTitles":[]},{"title":"STALZONE","steamAppId":"1818450","slug":"stalzone","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Ship of Fools","steamAppId":"1286580","slug":"ship-of-fools","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4064-PPSA07582_00-9476789458723104","US":"UP4064-PPSA07583_00-9168714881607318"},"psLabel":"PS5","altTitles":[]},{"title":"Sniper Elite 5","steamAppId":"1029690","slug":"sniper-elite-5","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4529-PPSA04444_00-SNIPERELITE50000","US":"UP4363-PPSA01685_00-SNIPERELITE50000"},"psLabel":"PS5","altTitles":["Sniper Elite 5 PS4™ & PS5™"]},{"title":"The Dark Pictures Anthology: The Devil in Me","steamAppId":"1567020","slug":"the-dark-pictures-anthology-the-devil-in-me","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA05921_00-SMGDARKPICTURESD","US":"UP0700-PPSA05922_00-SMGDARKPICTURESD"},"psLabel":"PS5","altTitles":["The Dark Pictures Anthology: The Devil in Me PS4™ & PS5™"]},{"title":"Total War: WARHAMMER III","steamAppId":"1142710","slug":"total-war-warhammer-iii","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Five Nights at Freddy's: Security Breach","steamAppId":"747660","slug":"five-nights-at-freddys-security-breach","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0634-PPSA04677_00-9725862811759774","US":"UP0638-PPSA01797_00-FNAFSECUREBREACH"},"psLabel":"PS5","altTitles":[]},{"title":"Gas Station Simulator","steamAppId":"1149620","slug":"gas-station-simulator","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP6300-PPSA29133_00-0183098064082274","US":"UP6301-PPSA29132_00-0363326950872546"},"psLabel":"PS5","altTitles":[]},{"title":"Hell Let Loose","steamAppId":"686810","slug":"hell-let-loose","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Jurassic World Evolution 2","steamAppId":"1244460","slug":"jurassic-world-evolution-2","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2377-PPSA03286_00-JWEVOLUTION2AAAA","US":"UP2514-PPSA03287_00-JWEVOLUTION2AAAA"},"psLabel":"PS5","altTitles":[]},{"title":"Library Of Ruina","steamAppId":"1256670","slug":"library-of-ruina","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0036-CUSA46313_00-PS4LOR0000000000","US":"UP0036-CUSA46312_00-PS4LOR0000000000"},"psLabel":"PS4","altTitles":[]},{"title":"Monster Hunter Stories 2: Wings of Ruin","steamAppId":"1277400","slug":"monster-hunter-stories-2-wings-of-ruin","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA43547_00-FULLGAME00000001","US":"UP0102-CUSA43546_00-FULLGAME00000001"},"psLabel":"PS4","altTitles":[]},{"title":"Poppy Playtime","steamAppId":"1721470","slug":"poppy-playtime","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Sherlock Holmes Chapter One","steamAppId":"1137300","slug":"sherlock-holmes-chapter-one","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP5205-PPSA01978_00-SHCOFROGWARESUAK","US":"UP5025-PPSA01979_00-SHCOFROGWARESUAK"},"psLabel":"PS5","altTitles":[]},{"title":"The Dark Pictures Anthology: House of Ashes","steamAppId":"1281590","slug":"the-dark-pictures-anthology-house-of-ashes","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA02594_00-SMGDARKPICTURESC","US":"UP0700-PPSA02595_00-SMGDARKPICTURESC"},"psLabel":"PS5","altTitles":["The Dark Pictures Anthology: House of Ashes PS4 & PS5"]},{"title":"The Medium","steamAppId":"1293160","slug":"the-medium","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4176-PPSA03718_00-5144890209675501","US":"UP4176-PPSA03717_00-5917275044455248"},"psLabel":"PS5","altTitles":[]},{"title":"The Sinking City Remastered","steamAppId":"750130","slug":"the-sinking-city-remastered","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP5205-PPSA01772_00-TSCUA00000000004","US":"UP5025-PPSA01771_00-TSCUA00000000003"},"psLabel":"PS5","altTitles":[]},{"title":"Totally Accurate Battle Simulator","steamAppId":"508440","slug":"totally-accurate-battle-simulator","stores":["steam","xbox"],"xboxBigId":"9PC4RWP34M2D","xboxTitle":"Totally Accurate Battle Simulator","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"A Way Out","steamAppId":"1222700","slug":"a-way-out","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0006-CUSA08004_00-AWAYOUTEU0000000","US":"UP0006-CUSA07995_00-HAZELIGHTAWAYOUT"},"psLabel":"PS4","altTitles":[]},{"title":"Ancestors: The Humankind Odyssey","steamAppId":"536270","slug":"ancestors-the-humankind-odyssey","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Apex Legends","steamAppId":"1172470","slug":"apex-legends","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Mega Man Zero/ZX Legacy Collection","steamAppId":"999020","slug":"mega-man-zero-zx-legacy-collection","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA15020_00-MMZZLC0000000001","US":"UP0102-CUSA15023_00-MMZZLC0000000001"},"psLabel":"PS4","altTitles":[]},{"title":"Outer Wilds","steamAppId":"753640","slug":"outer-wilds","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Phantasy Star Online 2 New Genesis","steamAppId":"1056640","slug":"phantasy-star-online-2-new-genesis","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Red Dead Online","steamAppId":"1404210","slug":"red-dead-online","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP1004-CUSA08519_00-REDEMPTION000002","US":"UP1004-CUSA03041_00-REDEMPTION000002"},"psLabel":"PS4","altTitles":[]},{"title":"STAR WARS Battlefront II","steamAppId":"1237950","slug":"star-wars-battlefront-ii","stores":["steam","xbox"],"xboxBigId":"C0GWTPD0S8S1","xboxTitle":"STAR WARS™ Battlefront™ II","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"State of Decay 2: Juggernaut Edition","steamAppId":"495420","slug":"state-of-decay-2-juggernaut-edition","stores":["steam","xbox"],"xboxBigId":"9NT4X7P8B9NB","xboxTitle":"State of Decay 2: Juggernaut Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"The Sims 4","steamAppId":"1222670","slug":"the-sims-4","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Wingspan","steamAppId":"1054490","slug":"wingspan","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2723-PPSA20773_00-WINGSPAN0EU0PS5D","US":"EP2723-PPSA20773_00-WINGSPAN0EU0PS5D"},"psLabel":"PS5","altTitles":["Wingspan PS4 & PS5"]},{"title":"Children of Morta","steamAppId":"330020","slug":"children-of-morta","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4361-CUSA10646_00-CHILDRENOFMORTA0","US":"UP4361-CUSA10862_00-CHILDRENOFMORTA0"},"psLabel":"PS4","altTitles":[]},{"title":"Darksiders Genesis","steamAppId":"710920","slug":"darksiders-genesis","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4389-CUSA12979_00-DARKSIDERSSSEU00","US":"UP4389-CUSA12988_00-DARKSIDERSSSUS00"},"psLabel":"PS4","altTitles":[]},{"title":"Destiny 2","steamAppId":"1085660","slug":"destiny-2","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Hypnospace Outlaw","steamAppId":"844590","slug":"hypnospace-outlaw","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP3999-CUSA19126_00-HYPNOSPACEOUTLEU","US":"UP4256-CUSA19129_00-HYPNOSPACEOUTLUS"},"psLabel":"PS4","altTitles":[]},{"title":"Remnant: From the Ashes","steamAppId":"617290","slug":"remnant-from-the-ashes","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"The Jackbox Party Pack 6","steamAppId":"1005300","slug":"the-jackbox-party-pack-6","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP8915-CUSA15870_00-JBGPARTYPACK6PS4","US":"UP2139-CUSA15888_00-JBGPARTYPACK6PS4"},"psLabel":"PS4","altTitles":[]},{"title":"Touhou Luna Nights","steamAppId":"851100","slug":"touhou-luna-nights","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0122-PPSA17752_00-TOUHOULUNANIGHTS","US":"UP0969-PPSA17751_00-TOUHOULUNANIGHTS"},"psLabel":"PS5","altTitles":[]},{"title":"Bloons TD 6","steamAppId":"960090","slug":"bloons-td-6","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Conan Exiles Enhanced","steamAppId":"440900","slug":"conan-exiles-enhanced","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Crash Bandicoot N. Sane Trilogy","steamAppId":"731490","slug":"crash-bandicoot-n-sane-trilogy","stores":["steam","xbox"],"xboxBigId":"C27XPR5XDMFT","xboxTitle":"Crash Bandicoot™ N. Sane Trilogy","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Darksiders III","steamAppId":"606280","slug":"darksiders-iii","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4389-CUSA08798_00-DARKSIDERS3EU001","US":"UP4389-CUSA08880_00-DARKSIDERS3US001"},"psLabel":"PS4","altTitles":[]},{"title":"Katamari Damacy REROLL","steamAppId":"848350","slug":"katamari-damacy-reroll","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-CUSA24205_00-KMDMCMGMMAINGAME","US":"UP0700-CUSA24361_00-KMDMCMGMMAINGAME"},"psLabel":"PS4","altTitles":[]},{"title":"Mega Man X Legacy Collection","steamAppId":"743890","slug":"mega-man-x-legacy-collection","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA10713_00-RXAC100000000001","US":"UP0102-CUSA10785_00-RXAC100000000001"},"psLabel":"PS4","altTitles":[]},{"title":"Return of the Obra Dinn","steamAppId":"653530","slug":"return-of-the-obra-dinn","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2741-CUSA16799_00-ROTODBASEGAME001","US":"UP2879-CUSA16867_00-ROTODBASEGAME001"},"psLabel":"PS4","altTitles":[]},{"title":"RimWorld","steamAppId":"294100","slug":"rimworld","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Warhammer 40,000: Gladius - Relics of War","steamAppId":"489630","slug":"warhammer-40-000-gladius-relics-of-war","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Warhammer: Vermintide 2","steamAppId":"552500","slug":"warhammer-vermintide-2","stores":["steam","xbox"],"xboxBigId":"BXZWT67JBZJH","xboxTitle":"Warhammer: Vermintide 2","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"We Happy Few","steamAppId":"320240","slug":"we-happy-few","stores":["steam","xbox"],"xboxBigId":"BPR2TBS2KMQJ","xboxTitle":"We Happy Few","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"ARK: Survival Evolved","steamAppId":"346110","slug":"ark-survival-evolved","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Brawlhalla","steamAppId":"291550","slug":"brawlhalla","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Fishing Planet","steamAppId":"380600","slug":"fishing-planet","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Hello Neighbor","steamAppId":"521890","slug":"hello-neighbor","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0096-PPSA35154_00-HNREMASTERED0000","US":"UP0097-PPSA35090_00-HNREMASTERED0000"},"psLabel":"PS5","altTitles":[]},{"title":"PUBG: BATTLEGROUNDS","steamAppId":"578080","slug":"pubg-battlegrounds","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Rain World","steamAppId":"312520","slug":"rain-world","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Slime Rancher","steamAppId":"433340","slug":"slime-rancher","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2149-CUSA11650_00-SLIMERANCHER0001","US":"UP2293-CUSA11587_00-SLIMERANCHER0001"},"psLabel":"PS4","altTitles":[]},{"title":"Tom Clancy's Ghost Recon Wildlands","steamAppId":"460930","slug":"tom-clancys-ghost-recon-wildlands","stores":["steam","xbox"],"xboxBigId":"C2N9CS4FS1QR","xboxTitle":"Tom Clancy's Ghost Recon Wildlands","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"UNO","steamAppId":"470220","slug":"uno","stores":["steam","xbox"],"xboxBigId":"BNSDHDK45KBR","xboxTitle":"UNO™","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"World of Warships","steamAppId":"552990","slug":"world-of-warships","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"DEAD RISING","steamAppId":"427190","slug":"dead-rising","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA04671_00-DEADRISING001PS4","US":"UP0102-CUSA04513_00-DEADRISING001PS4"},"psLabel":"PS4","altTitles":["Dead Rising"]},{"title":"Darkest Dungeon","steamAppId":"262060","slug":"darkest-dungeon","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2483-CUSA05967_00-RHSDDPS4BND00001","US":"UP2619-CUSA05254_00-RHSDDPS400000001"},"psLabel":"PS4","altTitles":["Darkest Dungeon®"]},{"title":"Tom Clancy’s The Division","steamAppId":"365590","slug":"tom-clancys-the-division","stores":["steam","xbox"],"xboxBigId":"BRGPD72KHM3Q","xboxTitle":"Tom Clancy’s The Division","psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"XCOM 2","steamAppId":"268500","slug":"xcom-2","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP1001-CUSA04530_00-XCOM200000000000","US":"UP1001-CUSA04552_00-XCOM200000000000"},"psLabel":"PS4","altTitles":["XCOM® 2"]},{"title":"Barony","steamAppId":"371970","slug":"barony","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"BeamNG.drive","steamAppId":"284160","slug":"beamng-drive","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Cities: Skylines","steamAppId":"255710","slug":"cities-skylines","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Darksiders II Deathinitive Edition","steamAppId":"388410","slug":"darksiders-ii-deathinitive-edition","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4389-PPSA23806_00-DARKSIDERS2PS5GP","US":"UP4389-PPSA23807_00-DARKSIDERS2PS5GP"},"psLabel":"PS5","altTitles":[]},{"title":"SOMA","steamAppId":"282140","slug":"soma","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Universe Sandbox","steamAppId":"230290","slug":"universe-sandbox","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"PAYDAY 2","steamAppId":"218620","slug":"payday-2","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Path of Exile","steamAppId":"238960","slug":"path-of-exile","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Warframe","steamAppId":"230410","slug":"warframe","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Star Trek Online","steamAppId":"9900","slug":"star-trek-online","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]},{"title":"Dead Rising 2: Off the Record","steamAppId":"45770","slug":"dead-rising-2-off-the-record","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA04673_00-DEADRISIN2OTRPS4","US":"UP0102-CUSA04273_00-DEADRISIN2OTRPS4"},"psLabel":"PS4","altTitles":["DEAD RISING 2 Off The Record","Dead Rising 2 Off The Record"]},{"title":"EVE Online","steamAppId":"8500","slug":"eve-online","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[]}];
for(const e of [...expansion, ...additions])VERIFIED_PRODUCT_REGISTRY.push({...e,key:e.steamAppId,expanded:true});
const editionListings=[{"id":"gp-grand-theft-auto-the-trilogy-the-definitive-edition","slug":"grand-theft-auto-the-trilogy-the-definitive-edition","title":"Grand Theft Auto: The Trilogy – The Definitive Edition","stores":["steam","xbox","ps"],"xboxBigId":"9MXMJFNZMVWD","xboxTitle":"Grand Theft Auto: The Trilogy – The Definitive Edition","steamAppId":"","steamPackageId":"817628","year":2021,"artworkOverride":"https://store-images.s-microsoft.com/image/apps.24629.13891741615152497.1b51db0f-d07a-4f3e-99a9-33969e284e22.246aecc3-1c89-4dad-97a5-10815d8c0c26","tags":["open world","action","GTA","crime","San Andreas","Vice City","GTA III","GTA 3","trilogy"],"altTitles":[],"edition":"Trilogy bundle"},{"id":"gp-grand-theft-auto-iv","slug":"grand-theft-auto-iv","title":"Grand Theft Auto IV","stores":["xbox"],"xboxBigId":"BRQ2SCZCTXF2","xboxTitle":"Grand Theft Auto IV","steamAppId":"","steamPackageId":null,"year":2008,"artworkOverride":"https://store-images.s-microsoft.com/image/apps.32542.69304479265522151.5b8601c1-35b0-4bad-bcff-f51fb0ce43d8.c79f10c0-c283-400b-ba1e-3d9697084c66","tags":["open world","action","GTA","crime","GTA 4"],"altTitles":[],"edition":"Base game"}];
for(const g of editionListings)VERIFIED_PRODUCT_REGISTRY.push({...g,key:g.id});
for(const g of [...collection,...releases])VERIFIED_PRODUCT_REGISTRY.push({...g,key:g.steamAppId,expanded:true});
for(const game of VERIFIED_PRODUCT_REGISTRY){
 if((reviewedEpicListings.has(game.slug)||indiaProducts.has(game.slug))&&game.stores&&!game.stores.includes('epic'))game.stores.push('epic');
 if(steamCorrections.has(game.slug)){
   game.steamAppId=steamCorrections.get(game.slug);
   if(!game.stores.includes('steam'))game.stores.push('steam');
 }
 if(['12210','949230','1363080'].includes(game.steamAppId)){
   game.stores=game.stores.filter(s=>s!=='xbox');
   game.xboxBigId=null;game.xboxTitle=null;
 }
}
const sonyPins={"forza-horizon-6":{"IN":"UP6312-PPSA32152_00-0081086881064115","US":"UP6312-PPSA32152_00-0081086881064115"},"metal-gear-solid-delta-snake-eater":{"IN":"JP0101-PPSA15304_00-MGSDELTAMAINGAME","US":"JP0101-PPSA15304_00-MGSDELTAMAINGAME"},"horizon-forbidden-west-complete-edition":{"US":"UP9000-PPSA04072_00-FORBIDDENWESTPS5"},"the-last-of-us-part-i":{"US":"UP9000-PPSA03396_00-THELASTOFUSPART1"},"alan-wake-2":{"IN":"EP1464-PPSA02572_00-ALANWAKE20000000","US":"UP1477-PPSA02571_00-ALANWAKE20000000"},"armored-core-vi-fires-of-rubicon":{"US":"UP0700-PPSA06774_00-ARMOREDCORE60000"},"helldivers-2":{"IN":"EP9000-PPSA06016_00-HELLDIVERS200000","US":"UP9000-PPSA01413_00-HELLDIVERS200000"},"space-marine-2":{"IN":"EP4133-PPSA04451_00-SPACEMARINESII00","US":"UP4133-PPSA04452_00-SPACEMARINESII00"},"star-wars-jedi-survivor":{"US":"UP0006-CUSA33778_00-APPLEJACKGAME000"},"palworld":{"IN":"UP6360-PPSA23126_00-0112788005082769","US":"UP6360-PPSA23126_00-0112788005082769"},"sea-of-thieves":{"IN":"EP6311-PPSA17668_00-MINERVA000000000","US":"UP6312-PPSA17669_00-MINERVA000000000"},"forza-horizon-5":{"IN":"UP6312-PPSA22327_00-0629872585919347","US":"UP6312-PPSA22327_00-0629872585919347"},"f1-25":{"IN":"UP0006-PPSA24662_00-F12025PS5GAME000","US":"UP0006-PPSA24662_00-F12025PS5GAME000"},"tekken-8":{"US":"UP0700-PPSA10595_00-TEKKEN8000000000"},"mortal-kombat-1":{"IN":"EP1018-PPSA07571_00-MKONE00000000000","US":"UP1018-PPSA07570_00-MKONE00000000000"},"frostpunk-2":{"IN":"EP4361-PPSA16608_00-0409272951672325","US":"EP4361-PPSA16608_00-0409272951672325"},"persona-5-royal":{"IN":"EP0177-PPSA05110_00-P5RGAME000000000"},"death-stranding-2-on-the-beach":{"IN":"JP9000-PPSA02015_00-DS2OTB0000000001","US":"JP9000-PPSA02015_00-DS2OTB0000000001"},"farming-simulator-25":{"US":"EP4399-PPSA19644_00-FARMSIMULAT25PS5"},"ghost-of-yotei":{"IN":"UP9000-PPSA26344_00-GHOST2CE00000000","US":"UP9000-PPSA26344_00-GHOST2CE00000000"}};
const reviewedSony={"monster-hunter-wilds":{"IN":["UP0102-PPSA07862_00-MHWILDSSTANDARD0","Monster Hunter Wilds","Full Game",""],"US":["UP0102-PPSA07862_00-MHWILDSSTANDARD0","Monster Hunter Wilds","Full Game",""]},"kingdom-come-deliverance-ii":{"IN":["EP4062-PPSA21704_00-KCD2MAINGAMEDSEU","Kingdom Come: Deliverance II","Full Game",""],"US":["UP2047-PPSA21705_00-KCD2MAINGAMEDSUS","Kingdom Come: Deliverance II","Full Game",""]},"assassins-creed-shadows":{"IN":["EP0001-PPSA20397_00-GAME000000000000","Assassin’s Creed Shadows","Full Game",""],"US":["UP0001-PPSA20396_00-GAME000000000000","Assassin’s Creed Shadows","Full Game",""]},"dying-light-the-beast":{"IN":["EP2911-PPSA24003_00-DLTHEBEASTP5EU00","Dying Light: The Beast","Full Game",""],"US":["UP3050-PPSA24002_00-DLTHEBEASTP5US00","Dying Light: The Beast","Full Game",""]},"mafia-the-old-country":{"IN":["EP1001-PPSA14299_00-00000NEROPS5SIEE","Mafia: The Old Country","Full Game",""],"US":["UP1001-PPSA14251_00-00000NEROPS5SIEA","Mafia: The Old Country","Full Game",""]},"doom-the-dark-ages":{"IN":["UP1003-PPSA20560_00-DTITAN0000000000","DOOM: The Dark Ages","Full Game",""],"US":["UP1003-PPSA20560_00-DTITAN0000000000","DOOM: The Dark Ages","Full Game",""]},"marvels-spider-man-remastered":{"IN":["EP9000-PPSA01468_00-MARVELSSPIDERMAN","Marvel's Spider-Man Remastered","Full Game",""],"US":["UP9000-PPSA01467_00-MARVELSSPIDERMAN","Marvel's Spider-Man Remastered","Full Game",""]},"sekiro-shadows-die-twice":{"IN":["EP0002-CUSA13801_00-SEKIROGAME000001","Sekiro™: Shadows Die Twice - Game of the Year Edition","Full Game","Game of the Year Edition"],"US":["UP0002-CUSA12047_00-SEKIROGAME000001","Sekiro™: Shadows Die Twice - Game of the Year Edition","Full Game","Game of the Year Edition"]},"call-of-duty-black-ops-6":{"IN":["EP0002-PPSA07950_00-CODBO6CROSSGEN01","Call of Duty®: Black Ops 6 - Cross-Gen Bundle","Game Bundle","Cross-Gen Bundle"],"US":["UP0002-PPSA01649_00-CODBO6CROSSGEN01","Call of Duty®: Black Ops 6 - Cross-Gen Bundle","Game Bundle","Cross-Gen Bundle"]},"split-fiction":{"IN":["UP0006-PPSA08560_00-SPLITSTANDARDED0","Split Fiction","Game Bundle",""],"US":["UP0006-PPSA08560_00-SPLITSTANDARDED0","Split Fiction","Game Bundle",""]},"need-for-speed-unbound":{"IN":["EP0006-PPSA01717_00-NEEDFORSPEED2022","Need for Speed™ Unbound","Full Game",""],"US":["UP0006-PPSA01716_00-NEEDFORSPEED2022","Need for Speed™ Unbound","Full Game",""]},"sid-meiers-civilization-vi":{"IN":["EP1001-CUSA15381_00-CIV6BASE00000000","Sid Meier’s Civilization VI","Full Game",""],"US":["UP1001-CUSA15322_00-CIV6BASE00000000","Sid Meier's Civilization VI","Full Game",""]},"sid-meiers-civilization-vii":{"IN":["UP1001-PPSA04203_00-CIV7CROSSGENPS50","Sid Meier's Civilization® VII","Game Bundle","Cross-Gen"],"US":["UP1001-PPSA04203_00-CIV7CROSSGENPS50","Sid Meier's Civilization® VII","Game Bundle","Cross-Gen"]},"assassins-creed-odyssey":{"IN":["EP0001-CUSA09303_00-GAME000000000000","Assassin's Creed Odyssey","Full Game",""],"US":["UP0001-CUSA09311_00-GAME000000000000","Assassin's Creed® Odyssey","Full Game",""]},"assassins-creed-valhalla":{"IN":["EP0001-PPSA01490_00-GAME000000000000","Assassin's Creed Valhalla","Full Game",""],"US":["UP0001-PPSA01491_00-GAME000000000000","Assassin's Creed Valhalla","Full Game",""]},"far-cry-6":{"IN":["EP0001-PPSA01870_00-FC6EDSTANDARD000","FARCRY 6","Game Bundle",""],"US":["UP0001-PPSA01876_00-FC6EDSTANDARD000","FARCRY 6","Game Bundle",""]},"metaphor-refantazio":{"IN":["EP0177-PPSA20799_00-METAPHOREU000001","Metaphor: ReFantazio PS4 & PS5","Full Game",""],"US":["UP0177-PPSA20800_00-METAPHORNA000001","Metaphor: ReFantazio PS4 & PS5","Full Game",""]},"final-fantasy-vii-rebirth":{"IN":["EP0082-PPSA08668_00-0783148264580163","FINAL FANTASY VII REBIRTH","Game Bundle",""],"US":["UP0082-PPSA08666_00-0783148264580163","FINAL FANTASY VII REBIRTH","Game Bundle",""]},"dragons-dogma-2":{"IN":["EP0102-PPSA09664_00-DD2GAME000000000","Dragon's Dogma 2","Full Game",""],"US":["UP0102-PPSA09663_00-DD2GAME000000000","Dragon's Dogma 2","Full Game",""]},"no-mans-sky":{"IN":["EP2034-PPSA01412_00-NOMANSSKYHG00001","No Man's Sky PS4 & PS5","Full Game",""],"US":["UP2034-PPSA02110_00-NOMANSSKYHG00001","No Man's Sky PS4 & PS5","Full Game",""]},"path-of-exile-2":{"IN":["EP4956-PPSA22041_00-0205908300373942","Path of Exile 2","Full Game",""],"US":["UP4781-PPSA22040_00-0829857219534790","Path of Exile 2","Full Game",""]},"little-nightmares":{"IN":["EP0700-PPSA10737_00-LITTLENIGHTMARES","Little Nightmares Enhanced Edition","Full Game","Enhanced Edition"]},"grand-theft-auto-vi":{"IN":["EP1004-PPSA01547_00-GTAVISTANDARD001","Grand Theft Auto VI","Game Bundle",""],"US":["EP1004-PPSA01547_00-GTAVISTANDARD001","Grand Theft Auto VI","Game Bundle",""]},"crimson-desert":{"IN":["UP4162-PPSA25286_00-0653729629077452","Crimson Desert Enhanced","Game Bundle","Enhanced"],"US":["UP4162-PPSA25286_00-0653729629077452","Crimson Desert Enhanced","Game Bundle","Enhanced"]},"resident-evil-village":{"US":["UP0102-PPSA01556_00-VILLAGEFULLGAMEX","Resident Evil Village PS4 & PS5","Full Game",""]},"street-fighter-6":{"US":["UP0102-PPSA02632_00-SF600000STANDARD","Street Fighter™ 6","Game Bundle",""],"IN":["EP0102-PPSA02633_00-SF600000STANDARD","Street Fighter™ 6","Game Bundle",""]},"the-jackbox-party-pack-11":{"US":["UP2139-PPSA29371_00-0098826392284174","The Jackbox Party Pack 11","Full Game",""]},"horizon-zero-dawn-complete-edition":{"IN":["EP9000-CUSA10211_00-HRZCE00000000000","Horizon Zero Dawn™ Complete Edition","Full Game",""],"US":["UP9000-CUSA10237_00-HRZCE00000000000","Horizon Zero Dawn: Complete Edition","Full Game",""]},"grand-theft-auto-the-trilogy-the-definitive-edition":{"IN":["EP1004-PPSA05805_00-GTATRILOGYBUNDLE","Grand Theft Auto: The Trilogy – The Definitive Edition (PS5 & PS4)","Game Bundle","Trilogy bundle"],"US":["UP1004-PPSA05804_00-GTATRILOGYBUNDLE","Grand Theft Auto: The Trilogy – The Definitive Edition (PS5 & PS4)","Game Bundle","Trilogy bundle"]},"horizon-forbidden-west-complete-edition":{"IN":["EP9000-PPSA17903_00-HFWCE00000000000","Horizon Forbidden West™ Complete Edition","Premium Edition","Complete Edition"],"US":["UP9000-PPSA17905_00-HFWCE00000000000","Horizon Forbidden West™ Complete Edition","Premium Edition","Complete Edition"]},"the-last-of-us-part-i":{"IN":["EP9000-PPSA07642_00-THELASTOFUSPART1","The Last of Us™ Part I","Full Game",""],"US":["UP9000-PPSA03396_00-THELASTOFUSPART1","The Last of Us™ Part I","Full Game",""]},"armored-core-vi-fires-of-rubicon":{"IN":["EP0700-PPSA06773_00-ARMOREDCORE60000","ARMORED CORE™ VI FIRES OF RUBICON™ PS4 & PS5","Full Game",""],"US":["UP0700-PPSA06774_00-ARMOREDCORE60000","ARMORED CORE™ VI FIRES OF RUBICON™ PS4 & PS5","Full Game",""]},"titanfall-2":{"IN":["EP0006-CUSA04013_00-TITANFALL2RSPWN1","Titanfall™ 2 Standard Edition","Full Game",""],"US":["UP0006-CUSA04027_00-TITANFALL2RSPWN1","Titanfall® 2 Standard Edition","Full Game",""]},"star-wars-jedi-survivor":{"IN":["EP0006-PPSA07784_00-APPLEJACKGAME000","STAR WARS Jedi: Survivor™","Full Game",""],"US":["UP0006-CUSA33778_00-APPLEJACKGAME000","STAR WARS Jedi: Survivor™ PS4","Full Game",""]},"the-last-of-us-part-ii-remastered":{"IN":["EP9000-PPSA15508_00-THELASTOFUSPART2","The Last of Us™ Part II Remastered","Full Game","Remastered"],"US":["UP9000-PPSA10662_00-THELASTOFUSPART2","The Last of Us™ Part II Remastered","Full Game","Remastered"]},"palworld":{"IN":["UP6360-PPSA23126_00-0112788005082769","Palworld","Full Game",""],"US":["UP6360-PPSA23126_00-0112788005082769","Palworld","Full Game",""]}};
const editionPins={"monster-hunter-wilds":{"IN":"UP0102-PPSA07862_00-MHWILDSSTANDARD0","US":"UP0102-PPSA07862_00-MHWILDSSTANDARD0"},"kingdom-come-deliverance-ii":{"IN":"EP4062-PPSA21704_00-KCD2MAINGAMEDSEU","US":"UP2047-PPSA21705_00-KCD2MAINGAMEDSUS"},"assassins-creed-shadows":{"IN":"EP0001-PPSA20397_00-GAME000000000000","US":"UP0001-PPSA20396_00-GAME000000000000"},"dying-light-the-beast":{"IN":"EP2911-PPSA24003_00-DLTHEBEASTP5EU00","US":"UP3050-PPSA24002_00-DLTHEBEASTP5US00"},"mafia-the-old-country":{"IN":"EP1001-PPSA14299_00-00000NEROPS5SIEE","US":"UP1001-PPSA14251_00-00000NEROPS5SIEA"},"doom-the-dark-ages":{"IN":"UP1003-PPSA20560_00-DTITAN0000000000","US":"UP1003-PPSA20560_00-DTITAN0000000000"},"marvels-spider-man-remastered":{"IN":"EP9000-PPSA01468_00-MARVELSSPIDERMAN","US":"UP9000-PPSA01467_00-MARVELSSPIDERMAN"},"sekiro-shadows-die-twice":{"IN":"EP0002-CUSA13801_00-SEKIROGAME000001","US":"UP0002-CUSA12047_00-SEKIROGAME000001"},"call-of-duty-black-ops-6":{"IN":"EP0002-PPSA07950_00-CODBO6CROSSGEN01","US":"UP0002-PPSA01649_00-CODBO6CROSSGEN01"},"split-fiction":{"IN":"UP0006-PPSA08560_00-SPLITSTANDARDED0","US":"UP0006-PPSA08560_00-SPLITSTANDARDED0"},"need-for-speed-unbound":{"IN":"EP0006-PPSA01717_00-NEEDFORSPEED2022","US":"UP0006-PPSA01716_00-NEEDFORSPEED2022"},"sid-meiers-civilization-vi":{"IN":"EP1001-CUSA15381_00-CIV6BASE00000000","US":"UP1001-CUSA15322_00-CIV6BASE00000000"},"sid-meiers-civilization-vii":{"IN":"UP1001-PPSA04203_00-CIV7CROSSGENPS50","US":"UP1001-PPSA04203_00-CIV7CROSSGENPS50"},"assassins-creed-odyssey":{"IN":"EP0001-CUSA09303_00-GAME000000000000","US":"UP0001-CUSA09311_00-GAME000000000000"},"assassins-creed-valhalla":{"IN":"EP0001-PPSA01490_00-GAME000000000000","US":"UP0001-PPSA01491_00-GAME000000000000"},"far-cry-6":{"IN":"EP0001-PPSA01870_00-FC6EDSTANDARD000","US":"UP0001-PPSA01876_00-FC6EDSTANDARD000"},"metaphor-refantazio":{"IN":"EP0177-PPSA20799_00-METAPHOREU000001","US":"UP0177-PPSA20800_00-METAPHORNA000001"},"final-fantasy-vii-rebirth":{"IN":"EP0082-PPSA08668_00-0783148264580163","US":"UP0082-PPSA08666_00-0783148264580163"},"dragons-dogma-2":{"IN":"EP0102-PPSA09664_00-DD2GAME000000000","US":"UP0102-PPSA09663_00-DD2GAME000000000"},"no-mans-sky":{"IN":"EP2034-PPSA01412_00-NOMANSSKYHG00001","US":"UP2034-PPSA02110_00-NOMANSSKYHG00001"},"path-of-exile-2":{"IN":"EP4956-PPSA22041_00-0205908300373942","US":"UP4781-PPSA22040_00-0829857219534790"},"little-nightmares":{"IN":"EP0700-PPSA10737_00-LITTLENIGHTMARES"},"grand-theft-auto-vi":{"IN":"EP1004-PPSA01547_00-GTAVISTANDARD001","US":"EP1004-PPSA01547_00-GTAVISTANDARD001"},"crimson-desert":{"IN":"UP4162-PPSA25286_00-0653729629077452","US":"UP4162-PPSA25286_00-0653729629077452"},"resident-evil-village":{"US":"UP0102-PPSA01556_00-VILLAGEFULLGAMEX"},"street-fighter-6":{"US":"UP0102-PPSA02632_00-SF600000STANDARD","IN":"EP0102-PPSA02633_00-SF600000STANDARD"},"the-jackbox-party-pack-11":{"US":"UP2139-PPSA29371_00-0098826392284174"},"horizon-zero-dawn-complete-edition":{"IN":"EP9000-CUSA10211_00-HRZCE00000000000","US":"UP9000-CUSA10237_00-HRZCE00000000000"},"grand-theft-auto-the-trilogy-the-definitive-edition":{"IN":"EP1004-PPSA05805_00-GTATRILOGYBUNDLE","US":"UP1004-PPSA05804_00-GTATRILOGYBUNDLE"},"horizon-forbidden-west-complete-edition":{"IN":"EP9000-PPSA17903_00-HFWCE00000000000","US":"UP9000-PPSA17905_00-HFWCE00000000000"},"the-last-of-us-part-i":{"IN":"EP9000-PPSA07642_00-THELASTOFUSPART1","US":"UP9000-PPSA03396_00-THELASTOFUSPART1"},"armored-core-vi-fires-of-rubicon":{"IN":"EP0700-PPSA06773_00-ARMOREDCORE60000","US":"UP0700-PPSA06774_00-ARMOREDCORE60000"},"titanfall-2":{"IN":"EP0006-CUSA04013_00-TITANFALL2RSPWN1","US":"UP0006-CUSA04027_00-TITANFALL2RSPWN1"},"star-wars-jedi-survivor":{"IN":"EP0006-PPSA07784_00-APPLEJACKGAME000","US":"UP0006-CUSA33778_00-APPLEJACKGAME000"},"the-last-of-us-part-ii-remastered":{"IN":"EP9000-PPSA15508_00-THELASTOFUSPART2","US":"UP9000-PPSA10662_00-THELASTOFUSPART2"},"palworld":{"IN":"UP6360-PPSA23126_00-0112788005082769","US":"UP6360-PPSA23126_00-0112788005082769"}};
for(const [slug,ids]of Object.entries(editionPins))sonyPins[slug]={...sonyPins[slug],...ids};
for(const game of VERIFIED_PRODUCT_REGISTRY){
 if(sonyPins[game.slug])game.psRegionProductIds={...game.psRegionProductIds,...sonyPins[game.slug]};
}
const VERIFIED_XBOX_BASE_IDS = Object.fromEntries(
  VERIFIED_PRODUCT_REGISTRY.filter((e) => e.xboxBigId).map((e) => [
    e.key,
    { bigId: e.xboxBigId, title: e.title, edition: e.edition, minPriceInr: e.minPriceInr, maxPriceInr: e.maxPriceInr, minPriceUsd: e.minPriceUsd, maxPriceUsd: e.maxPriceUsd },
  ])
);

const VERIFIED_BY_XBOX_BIGID = new Map(
  VERIFIED_PRODUCT_REGISTRY.filter((e) => e.xboxBigId).map((e) => [e.xboxBigId.toUpperCase(), e])
);

const VERIFIED_BY_STEAM_ID = new Map(
  VERIFIED_PRODUCT_REGISTRY.filter((e) => e.steamAppId).map((e) => [String(e.steamAppId), e])
);

const VERIFIED_BY_SLUG = new Map(
  VERIFIED_PRODUCT_REGISTRY.filter((e) => e.slug).map((e) => [e.slug, e])
);

const BLOCKED_XBOX_ADDON_IDS = new Set([
  '9N5MDNHB2L6S', // Resident Evil Requiem - Deluxe Kit (DLC ₹750)
  '9NG412CG7BGK', // Resident Evil Requiem - Demo
  '9NNV9TXLP3S9', // Resident Evil Requiem - Grace's Costume: Apocalypse
  '9P5VV5ZP5CSD', // Black Myth: Wukong Deluxe Edition Upgrade
  '9N1FHD9S3FP3', // Black Myth: Wukong Deluxe Edition Upgrade Bundle
  '9MVDQB026HVV', // Crimson Desert Deluxe Pack
  '9NPJG185RS2Z', // Kingdom Come: Deliverance II Expansion Pass
  '9MVH0ZCSTTQP', // Hogwarts Legacy: Dark Arts Pack
  '9N7859SH5MBH', // Monster Hunter Wilds Prologue Demo
  '9P0KHDZSGQH8', // Monster Hunter Wilds Beta Test
]);

const DLC_ADDON_TITLE_PATTERNS = [
  /\bdlc\b/i,
  /\badd[\s-]?on\b/i,
  /\bexpansion(\s+pass|\s+pack)?\b/i,
  /\bseason\s+pass\b/i,
  /\bcharacter\s+pass\b/i,
  /\byear\s+\d+\s+pass\b/i,
  /\bupgrade(\s+pack|\s+kit|\s+bundle)?\b/i,
  /\bdeluxe\s+(kit|pack|upgrade)\b/i,
  /\bpremium\s+(kit|pack|upgrade)\b/i,
  /\bcontent\s+pack\b/i,
  /\bstarter\s+pack\b/i,
  /\bbooster(\s+pack)?\b/i,
  /\bskin(\s+pack)?\b/i,
  /\bcostume(\s+pack)?\b/i,
  /\boutfit(\s+pack)?\b/i,
  /\bweapon(\s+pack|\s+skin)?\b/i,
  /\bcharm(\s+pack)?\b/i,
  /\bcosmetic(\s+pack)?\b/i,
  /\bavatar(\s+pack)?\b/i,
  /\bsoundtrack\b/i,
  /\bost\b/i,
  /\bart\s*book\b/i,
  /\bvirtual\s+currency\b/i,
  /\bshark\s+card\b/i,
  /\bv-?bucks\b/i,
  /\bfc\s+points\b/i,
  /\bcod\s+points\b/i,
  /\bfifa\s+points\b/i,
  /\b(gold|silver|platinum|helix|atoms|credits|coins|tokens|gems|points)\s*(pack|bundle|\d+)?\b/i,
  /\bpre[\s-]?order\s+bonus\b/i,
  /\bbonus\s+(content|pack|item)\b/i,
  /\bdemo\b/i,
  /\btrial\b/i,
  /\bbeta(\s+test)?\b/i,
  /\bteaser\b/i,
  /\bprologue\s+demo\b/i,
  /\bcompanion\s+app\b/i,
  /\bkit\b/i,
];

const MULTI_GAME_BUNDLE_PATTERNS = [
  /\banthology\b/i,
  /\bfranchise\s+(pack|bundle|collection)\b/i,
  /\bdual\s+pack\b/i,
  /\bdouble\s+pack\b/i,
  /\btriple\s+pack\b/i,
  /\b\+\b/,
];

const PREMIUM_EDITION_PATTERNS = [
  /\bdeluxe\s+edition\b/i,
  /\bultimate\s+edition\b/i,
  /\bgold\s+edition\b/i,
  /\bpremium\s+edition\b/i,
  /\bcollector'?s\s+edition\b/i,
  /\bcomplete\s+edition\b/i,
  /\bdefinitive\s+edition\b/i,
  /\bgame\s+of\s+the\s+year\b/i,
  /\bgoty\b/i,
];

const XBOX_REQUIRES_GAME_DESC_PATTERNS = [
  /this\s+content\s+requires\s+a\s+game/i,
  /requires\s+(a\s+|the\s+)?(base\s+|full\s+)?game(\s*\(sold\s+separately\))?/i,
  /must\s+own\s+the\s+full\s+game/i,
  /base\s+game\s+sold\s+separately/i,
  /do\s+not\s+need\s+to\s+purchase\s+this\s+upgrade/i,
];

const PHYSICAL_REJECT_PATTERNS = [
  /\bcontroller\b/i,
  /\bdualsense\b/i,
  /\bjoystick\b/i,
  /\bheadset\b/i,
  /\bearphone/i,
  /\bthumb\s*grip/i,
  /\bconsole\s+skin\b/i,
  /\bvinyl\s+skin\b/i,
  /\bsticker/i,
  /\bdecal\b/i,
  /\bposter\b/i,
  /\bwall\s+art\b/i,
  /\bcanvas\b/i,
  /\bframed\s+print\b/i,
  /\bt-?shirt\b/i,
  /\bhoodie\b/i,
  /\bjacket\b/i,
  /\bcap\b/i,
  /\bmug\b/i,
  /\bkeychain\b/i,
  /\bkeyring\b/i,
  /\blanyard\b/i,
  /\bplush\b/i,
  /\bfigurine\b/i,
  /\baction\s+figure\b/i,
  /\bstatue\b/i,
  /\bfunko\b/i,
  /\blego\b/i,
  /\bstrategy\s+guide\b/i,
  /\bguide\s+book\b/i,
  /\bart\s*book\b/i,
  /\bcomic\b/i,
  /\bmanga\b/i,
  /\bnovel\b/i,
  /\bsoundtrack\b/i,
  /\bcase\s+only\b/i,
  /\bempty\s+(case|box)\b/i,
  /\bbox\s+only\b/i,
  /\breplacement\s+(case|box|cover)\b/i,
  /\bsteelbook\s+only\b/i,
  /\bno\s+(disc|game)\b/i,
  /\bmanual\s+only\b/i,
  /\bcover\s+art\s+only\b/i,
  /\bcharging\s+(dock|station|cable)\b/i,
  /\bmouse\s*pad\b/i,
  /\bgaming\s+chair\b/i,
  /\bbackpack\b/i,
  /\bgift\s+card\b/i,
  /\bwallet\s+top[\s-]?up\b/i,
  /\bshared\s+account\b/i,
  /\boffline\s+activation\b/i,
  /\baccount\s+(access|login|rent)\b/i,
  /\bdigital\s+(code|key|download)\b/i,
  /\bcode\s+in\s+a\s+box\b/i,
  /\bvoucher\b/i,
  /\bdeluxe\s+(kit|pack|upgrade)\b/i,
  /\bseason\s+pass\b/i,
  /\bexpansion\s+pass\b/i,
  /\badd[\s-]?on\b/i,
  /\bdlc\b/i,
];

const PREOWNED_PATTERNS = [
  /\bpre[\s-]?owned\b/i,
  /\bused\b/i,
  /\brefurbished\b/i,
  /\brenewed\b/i,
  /\bsecond[\s-]?hand\b/i,
  /\b2nd[\s-]?hand\b/i,
  /\bopen[\s-]?box\b/i,
  /\blike[\s-]?new\b/i,
];

function normalizeGameTitle(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[™®©]/g, '')
    .replace(/Δ/g, ' delta ')
    .replace(/[’'`]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function detectPlayStationPlatformVersion(title = '', productId = '') {
  const t = String(title || '');
  const pid = String(productId || '').toUpperCase();
  const hasPs5 = /\bps5\b|\bplaystation\s*5\b/i.test(t) || pid.includes('PPSA');
  const hasPs4 = /\bps4\b|\bplaystation\s*4\b/i.test(t) || pid.includes('CUSA');
  if (hasPs5 && hasPs4) return 'PS4 & PS5';
  if (hasPs5) return 'PS5';
  if (hasPs4) return 'PS4';
  return 'PS5';
}

function findVerifiedRegistryEntry({ appId, bigId, slug, title } = {}) {
  if (slug && VERIFIED_BY_SLUG.has(String(slug).toLowerCase())) {
    return VERIFIED_BY_SLUG.get(String(slug).toLowerCase());
  }
  if (bigId && VERIFIED_BY_XBOX_BIGID.has(String(bigId).toUpperCase())) {
    return VERIFIED_BY_XBOX_BIGID.get(String(bigId).toUpperCase());
  }
  if (appId && VERIFIED_BY_STEAM_ID.has(String(appId))) {
    return VERIFIED_BY_STEAM_ID.get(String(appId));
  }
  if (title) {
    const norm = normalizeGameTitle(title);
    return (
      VERIFIED_PRODUCT_REGISTRY.find(
        (e) =>
          normalizeGameTitle(e.title) === norm ||
          (Array.isArray(e.altTitles) && e.altTitles.some((alt) => normalizeGameTitle(alt) === norm))
      ) || null
    );
  }
  return null;
}

function validatePriceBounds(amount, currency, registryEntry) {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
    return { ok: false, reason: 'invalid_numeric_price' };
  }
  if (!registryEntry) {
    return { ok: true };
  }
  const cur = String(currency || '').toUpperCase();
  if (cur === 'INR' && amount > 0) {
    if (registryEntry.minPriceInr && amount < registryEntry.minPriceInr) {
      return { ok: false, reason: `below_verified_min_inr:${amount}<${registryEntry.minPriceInr}` };
    }
    if (registryEntry.maxPriceInr && amount > registryEntry.maxPriceInr) {
      return { ok: false, reason: `above_verified_max_inr:${amount}>${registryEntry.maxPriceInr}` };
    }
  } else if (cur === 'USD' && amount > 0) {
    if (registryEntry.minPriceUsd && amount < registryEntry.minPriceUsd) {
      return { ok: false, reason: `below_verified_min_usd:${amount}<${registryEntry.minPriceUsd}` };
    }
    if (registryEntry.maxPriceUsd && amount > registryEntry.maxPriceUsd) {
      return { ok: false, reason: `above_verified_max_usd:${amount}>${registryEntry.maxPriceUsd}` };
    }
  }
  return { ok: true };
}

function extractTitleTokens(str) {
  const stopWords = new Set(['the', 'of', 'and', 'for', 'a', 'an', 'edition', 'standard', 'version', 'ps5', 'ps4', 'playstation', 'xbox', 'series', 'x', 's', 'pc', 'game', 'disc', 'physical', 'remake', 'remastered', 'enhanced']);
  return normalizeGameTitle(str)
    .split(/\s+/)
    .filter((t) => t && !stopWords.has(t));
}

function extractSequelMarkers(str) {
  const norm = normalizeGameTitle(str);
  const tokens = norm.split(/\s+/);
  const romanToArabic = { ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xvi: '16' };
  const markers = new Set();
  for (const t of tokens) {
    if (/^\d{1,2}$/.test(t)) markers.add(t);
    else if (romanToArabic[t]) markers.add(romanToArabic[t]);
  }
  return markers;
}

function classifyBaseGameTitleMatch(candidateTitle, expectedTitle = '', altTitles = []) {
  const cand = String(candidateTitle || '').trim();
  const exp = String(expectedTitle || '').trim();
  if (!cand) return { ok: false, reason: 'empty_title', score: -100, edition: 'Unknown' };

  const expNorm = normalizeGameTitle(exp);
  const candNorm = normalizeGameTitle(cand);

  for (const rx of DLC_ADDON_TITLE_PATTERNS) {
    if (rx.test(cand) && (!exp || !rx.test(exp))) {
      return { ok: false, reason: `dlc_or_addon_title:${rx.source}`, score: -100, edition: 'Add-On / DLC' };
    }
  }

  for (const rx of MULTI_GAME_BUNDLE_PATTERNS) {
    if (rx.test(cand) && (!exp || !rx.test(exp))) {
      return { ok: false, reason: `multi_game_bundle:${rx.source}`, score: -80, edition: 'Bundle' };
    }
  }

  let score = 50;
  let edition = 'Standard Edition';

  const isPremium = PREMIUM_EDITION_PATTERNS.some((rx) => rx.test(cand) && (!exp || !rx.test(exp)));
  if (isPremium) {
    edition = 'Special / Deluxe Edition';
    score -= 22;
  }

  const candidateTargets = [exp, ...(Array.isArray(altTitles) ? altTitles : [])].filter(Boolean);
  if (candidateTargets.length > 0) {
    let bestTargetScore = -100;
    let matchedAny = false;

    for (const target of candidateTargets) {
      const tNorm = normalizeGameTitle(target);
      const expTokens = extractTitleTokens(target);
      const candTokens = new Set(extractTitleTokens(cand));
      if (expTokens.length > 0) {
        const matchedCount = expTokens.filter((t) => candTokens.has(t)).length;
        const ratio = matchedCount / expTokens.length;
        if (ratio < 0.8) continue;

        const expNums = extractSequelMarkers(target);
        const candNums = extractSequelMarkers(cand);
        let seqMismatch = false;
        for (const num of expNums) {
          if (!candNums.has(num)) seqMismatch = true;
        }
        if (expNums.size === 0 && candNums.size > 0 && !candNorm.includes(tNorm)) {
          seqMismatch = true;
        }
        if (seqMismatch) continue;

        matchedAny = true;
        let tScore = 50 + Math.round(ratio * 40) - (isPremium ? 22 : 0);
        if (candNorm === tNorm) tScore += 45;
        else if (candNorm.startsWith(tNorm)) tScore += 25;
        const extraWords = Math.max(0, candTokens.size - expTokens.length);
        tScore -= extraWords * 4;
        if (tScore > bestTargetScore) bestTargetScore = tScore;
      }
    }

    if (!matchedAny) {
      return { ok: false, reason: 'title_or_sequel_mismatch', score: -90, edition };
    }
    score = bestTargetScore;
  }

  return { ok: true, reason: 'verified_base_game', score, edition, isPremium };
}

function inspectXboxStandaloneGame(product, expectedTitle = '') {
  if (!product || !product.ProductId) {
    return { ok: false, reason: 'invalid_product' };
  }
  const bigId = String(product.ProductId).toUpperCase();
  if (BLOCKED_XBOX_ADDON_IDS.has(bigId)) {
    return { ok: false, reason: 'blocked_known_addon_bigid', bigId };
  }

  const loc = product.LocalizedProperties?.[0] || {};
  const title = String(loc.ProductTitle || '').trim();
  const desc = `${loc.ProductDescription || ''} ${loc.ShortDescription || ''}`;
  const productKind = String(product.ProductKind || '').trim();
  const props = product.Properties || {};

  if (productKind && productKind.toLowerCase() !== 'game') {
    return { ok: false, reason: `non_game_product_kind:${productKind}`, bigId, title };
  }

  if (props.IsDemo === true || product.DisplaySkuAvailabilities?.[0]?.Sku?.Properties?.IsTrial === true) {
    return { ok: false, reason: 'demo_or_trial', bigId, title };
  }

  // Microsoft uses Parent for some paid packages containing the base game.
  // Only accept a reviewed catalog ID paired with its actual store title.
  const pinned = VERIFIED_BY_XBOX_BIGID.get(bigId);
  if (pinned?.xboxTitle) {
    const norm = t => normalizeGameTitle(String(t).replace(/[™®©]/g,''));
    const match = productKind === 'Game' && (norm(title) === norm(pinned.xboxTitle) ||
      (bigId==='9PHKWCSZ0SQJ'&&norm(title)==='anno 1800 console edition')) &&
      (!expectedTitle || [pinned.title,pinned.xboxTitle,...(pinned.altTitles||[])].some(t=>norm(t)===norm(expectedTitle)));
    return {ok:match, reason:match?null:'xbox_title_mismatch', bigId,title,productKind,
      edition:pinned.xboxTitle, score:match?150:0, pinned:true};
  }
  const related = product.MarketProperties?.[0]?.RelatedProducts || [];
  const requiresParent = related.some((rel) => {
    const rType = String(rel.RelationshipType || '').toLowerCase();
    return (
      rType === 'parent' ||
      rType === 'addonparent' ||
      rType === 'parentproduct' ||
      rType === 'requiredparent' ||
      rType === 'works_with' ||
      rType === 'workswith'
    );
  });
  if (requiresParent) {
    return { ok: false, reason: 'requires_parent_game', bigId, title };
  }

  for (const rx of XBOX_REQUIRES_GAME_DESC_PATTERNS) {
    if (rx.test(desc)) {
      return { ok: false, reason: 'description_requires_base_game', bigId, title };
    }
  }

  const regEntry = findVerifiedRegistryEntry({ bigId, title: expectedTitle });
  const titleCheck = classifyBaseGameTitleMatch(title, expectedTitle || regEntry?.title || '', expectedTitle ? findVerifiedRegistryEntry({title:expectedTitle})?.altTitles || [] : regEntry?.altTitles || []);
  if (!titleCheck.ok || titleCheck.isPremium) {
    return { ok: false, reason: titleCheck.isPremium ? 'premium_edition' : titleCheck.reason, bigId, title };
  }

  return {
    ok: true,
    bigId,
    title,
    productKind: productKind || 'Game',
    edition: titleCheck.edition,
    isPremium: Boolean(titleCheck.isPremium),
    score: titleCheck.score,
  };
}

// =====================================================================
// Historical Record Audit & Quarantine
// =====================================================================
async function auditAndSanitizeConsoleLows(applyFix = false) {
  const flagged = [];
  const clean = {};

  for (const [key, rec] of Object.entries(consoleLows || {})) {
    let reason = null;
    const lowerKey = String(key).toLowerCase();
    const recTitle = String(rec?.title || '');

    if (!rec || typeof rec.amount !== 'number' || rec.amount <= 0) {
      reason = rec?.amount === 0 ? 'subscription_or_unverified_zero_price' : 'invalid_price_amount';
    } else if (rec.priceType && ['ps_plus', 'game_pass', 'free_trial', 'giveaway'].includes(rec.priceType)) {
      reason = `non_purchase_price_type:${rec.priceType}`;
    } else if (rec.condition && rec.condition !== 'New') {
      reason = `non_new_condition:${rec.condition}`;
    } else if (rec.isStandaloneBaseGame === false) {
      reason = 'flagged_non_standalone';
    } else if (lowerKey.startsWith('xbox:')) {
      const parts = key.split(':');
      const bigId = String(parts[1] || '').toUpperCase();
      if (BLOCKED_XBOX_ADDON_IDS.has(bigId)) {
        reason = `blocked_xbox_addon_id:${bigId}`;
      }
    } else if (lowerKey.startsWith('disc:')) {
      if (/cashify|ubuy|desertcart|gameloot|gamenation|cex|ebay/i.test(lowerKey)) {
        reason = 'untrusted_or_preowned_disc_retailer';
      }
    }

    if (!reason && recTitle) {
      const check = classifyBaseGameTitleMatch(recTitle, '');
      if (!check.ok) reason = `corrupt_title:${check.reason}`;
    }

    if (!reason) {
      const regEntry = findVerifiedRegistryEntry({
        bigId: rec?.productId,
        title: recTitle || lowerKey.split(':')[2] || '',
      });
      if (regEntry) {
        const bounds = validatePriceBounds(rec.amount, rec.currency, regEntry);
        if (!bounds.ok) reason = bounds.reason;
      }
    }

    if (!reason && lowerKey.includes('resident evil requiem') && rec.currency === 'INR' && (rec.amount < 1800 || rec.amount > 7500)) {
      reason = `anomalous_re_requiem_price:${rec.amount}`;
    }

    if (!reason && typeof rec.regularAmount === 'number' && rec.regularAmount > 0 && rec.amount < rec.regularAmount * 0.08) {
      reason = 'anomalous_price_ratio_below_8pct';
    }

    if (reason) {
      flagged.push({ key, record: rec, reason });
    } else {
      clean[key] = rec;
    }
  }

  if (applyFix && flagged.length > 0) {
    try {
      let existingQuarantine = [];
      try {
        existingQuarantine = JSON.parse(await fs.readFile(LOWS_QUARANTINE_FILE, 'utf8'));
      } catch {
        existingQuarantine = [];
      }
      const auditedAt = new Date().toISOString();
      flagged.forEach((f) => existingQuarantine.unshift({ ...f, quarantinedAt: auditedAt }));
      await fs.writeFile(LOWS_QUARANTINE_FILE, JSON.stringify(existingQuarantine.slice(0, 500), null, 2));
      consoleLows = clean;
      await flushLows();
    } catch (err) {
      console.error('Failed to persist sanitized console_lows.json:', err.message);
    }
  }

  return {
    totalChecked: Object.keys(consoleLows || {}).length,
    flaggedCount: flagged.length,
    cleanCount: Object.keys(clean).length,
    applied: Boolean(applyFix && flagged.length > 0),
    flagged,
  };
}

async function loadConsoleLows() {
  await loadLearnedPsMappings();
  try {
    const raw = await fs.readFile(LOWS_FILE, 'utf8');
    consoleLows = JSON.parse(raw);
    const audit = await auditAndSanitizeConsoleLows(true);
    if (audit.flaggedCount > 0) {
      console.log(`[PriceAudit] Quarantined ${audit.flaggedCount} invalid/DLC historical low record(s) from console_lows.json.`);
    }
  } catch {
    consoleLows = {};
  }
}

let lowWrite;
function flushLows(){
 if(!lowWrite)lowWrite=new Promise(resolve=>setTimeout(resolve,30)).then(()=>{
   lowWrite=null;return saveJson(LOWS_FILE,consoleLows);
 });
 return lowWrite;
}
async function recordConsoleLow(key, priceAmount, currency, meta = {}) {
  if (typeof priceAmount !== 'number' || priceAmount <= 0) return null;
  if (meta.priceType && ['ps_plus', 'game_pass', 'free_trial', 'giveaway'].includes(meta.priceType)) return null;
  if (meta.verified === false || meta.isStandaloneBaseGame === false) return null;
  if (meta.condition && meta.condition !== 'New') return null;
  if (meta.productId && BLOCKED_XBOX_ADDON_IDS.has(String(meta.productId).toUpperCase())) return null;
  if (meta.title) {
    const titleCheck = classifyBaseGameTitleMatch(meta.title, meta.expectedTitle || '');
    if (!titleCheck.ok) return null;
  }

  const regEntry = findVerifiedRegistryEntry({
    appId: meta.appId,
    bigId: meta.productId,
    title: meta.expectedTitle || meta.title,
  });
  const boundsCheck = validatePriceBounds(priceAmount, currency, regEntry);
  if (!boundsCheck.ok) return null;

  if (typeof meta.regularAmount === 'number' && meta.regularAmount > 0 && priceAmount < meta.regularAmount * 0.08) {
    return null;
  }

  const existing = consoleLows[key];
  if (!existing || priceAmount < existing.amount) {
    consoleLows[key] = {
      amount: priceAmount,
      regularAmount: typeof meta.regularAmount === 'number' ? meta.regularAmount : existing?.regularAmount || priceAmount,
      currency,
      productId: meta.productId || existing?.productId || null,
      title: meta.title || existing?.title || null,
      edition: meta.edition || 'Standard Edition',
      priceType: meta.priceType || 'standard',
      format: meta.format || 'Digital',
      condition: 'New',
      isStandaloneBaseGame: true,
      recordedAt: new Date().toISOString(),
    };
    try {
      await flushLows();
    } catch (err) {
      console.error('Failed to save console_lows.json:', err.message);
    }
  }
  return consoleLows[key];
}

// =====================================================================
// Health Check
// =====================================================================
// Steam discovery stays separate from the curated cross-store registry.
const STEAM_API_KEY = String(process.env.STEAM_API_KEY||'').trim();
const STEAM_START = [
  ["5246700", "Defilade", "f458f42ddd411d9afcea778648d79fbbeff4a6b2/capsule_231x87.jpg"],
  ["2694490", "Path of Exile 2", "1045360d7ccbcaf236ca2e662786ec537f4b965f/capsule_231x87.jpg"],
  ["553850", "HELLDIVERS™ 2", "b41b03181a0096d843e733f3eaac875bf5bba643/capsule_231x87.jpg"],
  ["3393110", "AION 2", "50275f9ab2067b40475999a7274274a1c98532fb/capsule_231x87.jpg"],
  ["216150", "MapleStory", "9c08427313c517368c4da57530fe59f552bd97b8/capsule_231x87.jpg"],
  ["730", "Counter-Strike 2", "942c04efaa5bc87afb6f2a97dbf17ac614c8a84d/capsule_231x87.jpg"],
  ["230410", "Warframe", "40ee36cd6314c7e810bf211722a8486f959a6705/capsule_231x87.jpg"],
  ["2767030", "Marvel Rivals", "642aef5f7b0db415751d85368dc907949f4a48f7/capsule_231x87_alt_assets_11.jpg"],
  ["359550", "Tom Clancy's Rainbow Six Siege", "7b611a3e72d5c1b57b9cc08c19ce79e1a79aba15/capsule_231x87_alt_assets_30.jpg"],
  ["2357570", "Overwatch®", "2e30fae166db03e4ca0ead19e03c02515d5b8001/capsule_231x87_alt_assets_24.jpg"],
  ["4262460", "ROB RUN", "0cef00dbfabf5f15adbf8b18e84cc8ef53dce963/capsule_231x87.jpg"],
  ["1172470", "Apex Legends™", "9fbf2ae1cf580d02297a15b2bc9bf3f5b4ad7701/capsule_231x87.jpg"],
  ["5275590", "Dirt Town", "4b6066e0bd584f3e24711e3f3910f18bf3964b27/capsule_231x87.jpg"],
  ["2272360", "Warhammer 40,000: Dawn of War IV", "58655009cee15d3af27c68a064a7a351853fea0b/capsule_231x87.jpg"],
  ["3065800", "Marathon", "689a11a57ed64d153582682a6bcab1fbfb9e7e19/capsule_231x87.jpg"],
  ["236390", "War Thunder", "cbe7a72e9f1e416e9f433a8fba7ca6625831047f/capsule_231x87.jpg"],
  ["3156770", "Witchfire", "8534175074606b4c36191d3446d10d5e377dc6c3/capsule_231x87.jpg"],
  ["2288340", "ACE COMBAT 8: WINGS OF THEVE", "f72b0d0ef7d7beed96998f1ac0bdfb788a01845f/capsule_231x87.jpg"],
  ["381210", "Dead by Daylight", "capsule_231x87.jpg"],
  ["1888160", "ARMORED CORE™ VI FIRES OF RUBICON™", "capsule_231x87.jpg"],
  ["4150720", "Drunken Goddess Reflux", "91de414170ea29202f38dbd457daa8616b779518/capsule_231x87.jpg"],
  ["3585490", "Standard Procedures", "c8b9465be6bfafb04508483a57dee42696e4efd1/capsule_231x87.jpg"],
  ["39210", "FINAL FANTASY XIV Online", "2e45b2f419d0beed57ba1ff1d80a13d31f947d54/capsule_231x87.jpg"],
  ["270880", "American Truck Simulator", "8809b200b3ebdd7fbcdbfdbe6c8f91b2c0ce93df/capsule_231x87.jpg"],
  ["4435490", "Call of Duty®: Modern Warfare® 4", "50d218e79ead2650bc6b7360995cc8dd3fbe2c29/capsule_231x87.jpg"],
  ["3797790", "Abyssal Lapidary", "69bee58f08475dbc59172fde51850c1eb5662a23/capsule_231x87.jpg"],
  ["3764200", "Resident Evil Requiem", "64f506b9b6210df6055136e7017f2082957e5b22/capsule_231x87.jpg"],
  ["2399830", "ARK: Survival Ascended", "dce348bb9faef2c1973d04aa8a87bff18e29699b/capsule_231x87.jpg"],
  ["1149460", "ICARUS", "a28c2bdd92b1f282815ad66a7beb41b175ae244c/capsule_231x87.jpg"],
  ["1286830", "STAR WARS™: The Old Republic™", "capsule_231x87.jpg"],
  ["252490", "Rust", "21aac0b6e20e1ba12f635e7deb730e32a51afbd5/capsule_231x87.jpg"],
  ["3768760", "007 First Light", "3011880540e82c06fcca2226453210e713041d18/capsule_231x87_alt_assets_6.jpg"],
  ["1799840", "Queen's Domain", "a6f01f7863ee0be19fa710061f41799b84c1f371/capsule_231x87.jpg"],
  ["1151340", "Fallout 76", "d827784a61faee53c2dc56a659f9180d355ec456/capsule_231x87.jpg"],
  ["3216520", "Sandcastle", "f79efaa7df72512532f4cb89c976a7cefd5ed172/capsule_231x87.jpg"],
  ["3940610", "EA SPORTS™ Madden NFL 27", "2db4e6d46f6a657c67d41482e1bdef48cc007473/capsule_231x87_alt_assets_1.jpg"],
  ["1361210", "Warhammer 40,000: Darktide", "1e259fa569483fd9b39fc72ca09d6a141a390aeb/capsule_231x87_alt_assets_22.jpg"],
  ["552990", "World of Warships", "a92f4c1487f8d01d26dda290f101ef5eac57d162/capsule_231x87.jpg"],
  ["2246340", "Monster Hunter Wilds", "970508d58e4f11f6f9ff3e2921b7eec558a50af8/capsule_231x87.jpg"],
  ["4356430", "NBA 2K27", "92d7aa92bafdd80d200ef25467a3680cf525836a/capsule_231x87.jpg"],
  ["2406770", "Bodycam", "2bc46dcf375a61a0a5626bc96aaf09e32436e8cd/capsule_231x87.jpg"],
  ["3224770", "Umamusume: Pretty Derby", "8ec1b9ecbdf9af10a1c21aaf1b2a2f3be58bf097/capsule_231x87.jpg"],
  ["3357650", "PRAGMATA", "3e7cf55cf72a980ac94cf45d4212e8f0cb566f7f/capsule_231x87.jpg"],
  ["3240220", "Grand Theft Auto V Enhanced", "a318bd9affe8eee32984b18794b273c256e9b2d6/capsule_231x87.jpg"],
  ["1623730", "Palworld", "8842830ed7d7cde15ef094d59bd7f06e48c48955/capsule_231x87_alt_assets_4.jpg"],
  ["1752080", "HUNGER", "capsule_231x87.jpg"],
  ["4126040", "Aniimo", "980f28e5edf08dda3c80dfe65aaa6ec074e2c138/capsule_231x87.jpg"],
  ["4078430", "STAR WARS: Galactic Racer™", "18d6e0c2538931ba38490c9276c9f5027f97ea83/capsule_231x87_alt_assets_0.jpg"],
  ["2141910", "Magic: The Gathering Arena", "b15710d69590d3e90ca54cf7f9790cb979e1828f/capsule_231x87.jpg"],
  ["8870", "BioShock Infinite: Legacy Edition", "0131086c992c23a9750c4161ebf0cd4e8d785136/capsule_231x87_alt_assets_0.jpg"],
  ["3751260", "The Blood of Dawnwalker", "512cea7b8d6470681fc081ab933290bf14a8f956/capsule_231x87.jpg"],
  ["2186680", "Warhammer 40,000: Rogue Trader", "ab031cfd5cf227ae2ec17b0ba93c468ec7c06978/capsule_231x87.jpg"],
  ["1962663", "Call of Duty®: Warzone™", "f7453f06da0b6c13d866f70b72f258bac9628855/capsule_231x87.jpg"],
  ["2668510", "Red Dead Redemption", "c9c0dd50da5b3543c74beb11b6c806fb9fd88a8c/capsule_231x87.jpg"],
  ["4115450", "Phantom Blade Zero", "aef06490c9a4ad912142fe3b766ee08a2b38ef80/capsule_231x87.jpg"],
  ["1478500", "Big Walk", "44da9fb07ebe477387355d7fce29560b55125cce/capsule_231x87.jpg"],
  ["440", "Team Fortress 2", "capsule_231x87.jpg"],
  ["1401590", "Disney Dreamlight Valley", "01e324902da58cc2959b7a7a72049cc034d09f27/capsule_231x87.jpg"],
  ["2870790", "Dumpster Gang", "445964dd45c198cc6c524bb29b1dc7b519aeda09/capsule_231x87.jpg"],
  ["1304930", "The Outlast Trials", "3771c6025f432f2650d8144d10c84fb71ae56b15/capsule_231x87_alt_assets_5.jpg"],
  ["570", "Dota 2", "capsule_231x87.jpg"],
  ["4162040", "Zenless Zone Zero", "020bcdbc840b3c97371868c5e85121c29e97e0e2/capsule_231x87_alt_assets_4.jpg"],
  ["1245620", "ELDEN RING", "capsule_231x87.jpg"],
  ["1174180", "Red Dead Redemption 2", "capsule_231x87.jpg"],
  ["438100", "VRChat", "capsule_231x87.jpg"],
  ["2868840", "Slay the Spire 2", "fb0ad136e9eaa4297a1ab3440d88ecb7209f44a2/capsule_231x87.jpg"],
  ["1867240", "WARDOGS", "11d3bb7607c5568c61108fe70e7c670b4940269e/capsule_231x87.jpg"],
  ["1272080", "PAYDAY 3", "42fb3a4c0a02e16c597a1b8a8490441a324e9863/capsule_231x87.jpg"],
  ["1808500", "ARC Raiders", "542a243d39bd7ed791359be9e96c82f419b81475/capsule_231x87.jpg"],
  ["1085660", "Destiny 2", "953a00adc58cc0758102a5026dda6f2a76a5a6a1/capsule_231x87.jpg"],
  ["3564740", "Where Winds Meet", "976daf5b3b9d08577449111e7f8cb9bd6e6a624d/capsule_231x87_alt_assets_11.jpg"],
  ["996580", "Spyro™ Reignited Trilogy", "capsule_231x87.jpg"],
  ["1190970", "House Flipper 2", "acbf0f91bf304751429b34a1e8232157a961a449/capsule_231x87.jpg"],
  ["5279840", "SCRAPSCRAP", "ac107231ed0c66947858b3b17e620f28914d848e/capsule_231x87.jpg"],
  ["4080220", "EA SPORTS FC™ 27", "b2e806003c348d3348774cddb10e5b31cd787ecf/capsule_231x87.jpg"],
  ["2958130", "Jurassic World Evolution 3", "8c7a92aa0413f0d103f60cb5af19efca58a26895/capsule_231x87_alt_assets_1.jpg"],
  ["1384160", "GUILTY GEAR -STRIVE-", "078c6f623ab033c4671a61c1f5391a1a915c7576/capsule_231x87.jpg"],
  ["5533400", "Dropnauts", "d6d2b6b9b2282d78400babbfd6bb3ff6c37903f9/capsule_231x87.jpg"],
  ["582660", "Black Desert", "ee187dc9383b5c278a40e5888aa2f6ab7212d527/capsule_231x87_alt_assets_27.jpg"],
  ["3008130", "Dying Light: The Beast", "05b270c6a7ea4f3afc5adf92bfb35501e46e7b6a/capsule_231x87.jpg"],
  ["1374490", "RuneScape: Dragonwilds", "d370132572b4d4d88efc33f9def058912383bca4/capsule_231x87_alt_assets_5.jpg"],
  ["3751950", "Assassin's Creed Black Flag Resynced", "e38674a3067b5ac028974bbfb42c835d0cf27122/capsule_231x87.jpg"],
  ["2054970", "Dragon's Dogma 2", "capsule_231x87.jpg"],
  ["1086940", "Baldur's Gate 3", "3dd81008e9c385caf68152450c22353f6a8abec9/capsule_231x87.jpg"],
  ["1144200", "Ready or Not", "2f6ca7ad511531beb421122efb376141f068ebbb/capsule_231x87.jpg"],
  ["361420", "ASTRONEER", "e6322c0930655c479429223f28869058456345cc/capsule_231x87.jpg"],
  ["2073850", "THE FINALS", "f68c29ce93dd6eedf9d3c71c26a122e87a1c14c3/capsule_231x87.jpg"],
  ["3513350", "Wuthering Waves", "dfc00b5174879d03f6c8ec508d9360a66d5729a5/capsule_231x87.jpg"],
  ["2050650", "Resident Evil 4", "capsule_231x87.jpg"],
  ["1222670", "The Sims™ 4", "capsule_231x87.jpg"],
  ["261550", "Mount & Blade II: Bannerlord", "capsule_231x87.jpg"],
  ["2139460", "Once Human", "532a9ad282f0a0605f16c27b8dcbb86318c10b00/capsule_231x87.jpg"],
  ["534380", "Dying Light 2 Stay Human: Reloaded Edition", "e67370be55f518fbfb3dd41a6718e06ddcded4d2/capsule_231x87.jpg"],
  ["4019220", "Dressmaker", "7f07d1dd7a97e00694481ee7747940989dc5820c/capsule_231x87.jpg"],
  ["7670", "BioShock™ (2007)", "capsule_231x87.jpg"],
  ["4032350", "EA SPORTS™ College Football 27", "9fe3f7bc3971418d02ba291647f7509b19f47980/capsule_231x87.jpg"],
  ["2916700", "Attack on Titan 3 / A.O.T. 3", "b54319595447ecdf726ab86d88c24acab9c5790e/capsule_231x87.jpg"],
  ["2129530", "REANIMAL", "0e28f1b3446dd979013ca3df83a3ced5d7ca611b/capsule_231x87.jpg"],
  ["518790", "theHunter: Call of the Wild™", "14e6519b249755697f33e37102f49a0d4f255ac6/capsule_231x87_alt_assets_12.jpg"],
  ["602960", "Barotrauma", "ab260d19b22c06a036d3c8ae7a82c1850e0b610e/capsule_231x87_alt_assets_23.jpg"],
  ["2437170", "SMITE 2", "e3d1d11e99bfce217280a7c79305ad9e59451839/capsule_231x87.jpg"],
  ["1282100", "REMNANT II®", "capsule_231x87.jpg"],
  ["3932890", "Escape from Tarkov", "236dcc64545c082a9f4382757390ce91c474ddbe/capsule_231x87.jpg"],
  ["3808690", "Pathogenic", "a38db7230dc6f52e71d78f42925d27b21d1bacc1/capsule_231x87_alt_assets_2.jpg"],
  ["2552430", "KINGDOM HEARTS -HD 1.5+2.5 ReMIX-", "capsule_231x87.jpg"],
  ["1643320", "S.T.A.L.K.E.R. 2: Heart of Chornobyl", "290a107e6d65baf58523dfce8bc1d8310a2ee938/capsule_231x87.jpg"],
  ["4348910", "Probably Stolen - Cyberpunk Shopkeeper Sim", "be61ce037f66c9a5dc4a8c3ed940cff8af40cfbd/capsule_231x87_alt_assets_3.jpg"],
  ["3669870", "CONTROL Resonant", "3b76a9997d1d6bf3dea86bee9160a4ddac8b5b2d/capsule_231x87_alt_assets_0.jpg"],
  ["3164330", "Infinity Nikki", "9f309824bd8a43ea9665038571fbc9cb03ba5ea5/capsule_231x87.jpg"],
  ["275850", "No Man's Sky", "b580ec1af3eba9d81a6e0ad6af9622d6698cef34/capsule_231x87.jpg"],
  ["4984400", "Towers of Babble", "057c23ad77c8780996fec783b0dd6ec241732729/capsule_231x87.jpg"],
  ["440900", "Conan Exiles Enhanced", "374a2283e9154beb85ba88850578e1cbf1d1c169/capsule_231x87.jpg"],
  ["5335510", "Moon Sweepers", "86fae70046ddca14dc1d44312c5eeb310081eb81/capsule_231x87.jpg"],
  ["427410", "Abiotic Factor", "e9b8a70867b8a59bc7b7444176cdaa7e436df14b/capsule_231x87_alt_assets_7.jpg"],
  ["3164500", "Schedule I", "986ee9a7a25cb0e61d1530cc3cd7e3e06aa68733/capsule_231x87.jpg"],
  ["1973530", "Limbus Company", "capsule_231x87.jpg"],
  ["1794680", "Vampire Survivors", "6f2de6d6936990a96ab082be0b89136d137df13e/capsule_231x87.jpg"],
  ["3321460", "Crimson Desert Enhanced", "9fef3b5648defc30432d4b3221296350354b8742/capsule_231x87.jpg"],
  ["1449850", "Yu-Gi-Oh! Master Duel", "cc22c3ceaa31b5fc073dd32d237acc65a9efde6d/capsule_231x87.jpg"],
  ["3219030", "Planet Zoo 2", "d4ea06b2e49dbf8c9b3b2f96540613de960b48e1/capsule_231x87.jpg"],
  ["1984270", "Digimon Story Time Stranger", "150fc2146dfdaf16243b81bd82bcc4ebc059113b/capsule_231x87.jpg"],
  ["380600", "Fishing Planet", "df2e0d9d40ec931e45b12163b86402a6c393690e/capsule_231x87_alt_assets_21.jpg"],
  ["1203620", "Enshrouded", "8af4416eb10538ba60047c325789ded4c7f02681/capsule_231x87.jpg"],
  ["2828020", "Citystate Metropolis", "89db936966e2454dffea7b819a2f68c34e86d0ac/capsule_231x87.jpg"],
  ["291550", "Brawlhalla", "4e49c78b97c238a47e00fdbd3505b6e09d6a8e2b/capsule_231x87_alt_assets_14.jpg"],
  ["5099290", "Dub Night Live", "56b5680b71a30d8255389ee13316daee9844b44e/capsule_231x87.jpg"],
  ["1962700", "Subnautica 2", "a5668b4e7176e657e2f1c70667df989ba27f64b5/capsule_231x87.jpg"],
  ["526870", "Satisfactory", "fe7cbb345c177f83f829a61f0e0ab951b42c7ab1/capsule_231x87.jpg"],
  ["1364780", "Street Fighter™ 6", "ae2c6d4eec1081a702aedcffa3581669772873e7/capsule_231x87_alt_assets_21.jpg"],
  ["1407200", "World of Tanks", "d7ebe4d7dfb1fe42c7eb4ded656356199dd4ac82/capsule_231x87.jpg"],
  ["1466060", "Tainted Grail: The Fall of Avalon", "b206ec038e28366626149529b8e873d1ed9d7a7a/capsule_231x87.jpg"],
  ["4738100", "10 Million Pixels", "2a81c3991686d00abdb21127ad85a2fdd6e83020/capsule_231x87.jpg"],
  ["1284190", "The Planet Crafter", "2a6972217abe162208b47b2520a8fb52f96f1c12/capsule_231x87_alt_assets_14.jpg"],
  ["2208920", "Assassin's Creed Valhalla", "capsule_231x87.jpg"],
  ["1091500", "Cyberpunk 2077", "590e0988a2fb79f44d3e31e41fd4949eb76abc41/capsule_231x87.jpg"],
  ["1903340", "Clair Obscur: Expedition 33", "001d4a5d81e4bb9055b789240e78e04ef6e6da38/capsule_231x87.jpg"],
  ["3159330", "Assassin’s Creed Shadows", "fe6c8f40f405c8bb3a05788d1316ebd8e3c31b6a/capsule_231x87.jpg"],
  ["2537590", "Microsoft Flight Simulator 2024", "c992a0851b2714fdeaa65469ba5e7b8e60c06a96/capsule_231x87.jpg"],
  ["4139890", "TROLLHEIM: GNOMES", "ffb74e79bf0a00b4e28679e98ac834e83cbd34d4/capsule_231x87_alt_assets_2.jpg"],
  ["3124540", "Far Far West", "d78a7a8e70e74ddff945bda7196d19239a0582a5/capsule_231x87_alt_assets_6.jpg"],
  ["376210", "The Isle", "9ef54ada34bb8c171a77ca443ca914e2268ddf19/capsule_231x87.jpg"],
  ["1476970", "IdleOn - The Incremental MMO", "6c5ebda02c5a3ee53ed0ce584e9b4db2a8f3909a/capsule_231x87.jpg"],
  ["739630", "Phasmophobia", "dfe7779943983fee5396b02bae457295668f44ff/capsule_231x87_alt_assets_15.jpg"],
  ["2221490", "Tom Clancy’s The Division® 2", "8ab82706b3f45e858c4cdf86d8e41bb26991df49/capsule_231x87_alt_assets_14.jpg"],
  ["2638890", "Onimusha: Way of the Sword", "4aa8bcfcb20173a0250f03ee15473abece15f6b0/capsule_231x87.jpg"],
  ["2183900", "Warhammer 40,000: Space Marine 2", "capsule_231x87.jpg"],
  ["1818450", "STALZONE", "fd1772050e65effa6ec4d0dc698c41617b46042d/capsule_231x87.jpg"],
  ["2483190", "Forza Horizon 6", "9ebc00142ffce66f708dfdac28cf03959e54ca49/capsule_231x87_alt_assets_7.jpg"],
  ["4001890", "How to Fish", "8f65bb2b78d37a9147aa79c970a51610e6955bf1/capsule_231x87.jpg"],
  ["489830", "The Elder Scrolls V: Skyrim Special Edition", "capsule_231x87.jpg"],
  ["1172710", "Dune: Awakening", "0f0ad0bb035a431fd943411138f8c476106d507c/capsule_231x87.jpg"],
  ["3751230", "Danganronpa 2x2", "407cd85c95ddfdfd34f71354943c44d57f7c78c3/capsule_231x87.jpg"],
  ["632360", "Risk of Rain 2", "capsule_231x87.jpg"],
  ["306130", "The Elder Scrolls® Online", "6fab2d1598b64e2b39ce9b5693e2fb96182af88f/capsule_231x87.jpg"],
  ["578080", "PUBG: BATTLEGROUNDS", "14f42ab797699a9c9f137fda66582d8776da4330/capsule_231x87.jpg"],
  ["3259780", "FINAL FANTASY RESONANCE", "6861c59eb09396b7370536d494c1c1f33f684f14/capsule_231x87.jpg"],
  ["251570", "7 Days to Die", "capsule_231x87.jpg"],
  ["3935020", "Backyard Baseball", "01f8a5179dab6b13e65032ed0b21116b2a299116/capsule_231x87.jpg"],
  ["714010", "Aimlabs", "907fa062895ed963ea6182be0a1059059df63057/capsule_231x87.jpg"],
  ["294100", "RimWorld", "a805ac5e3ceb54a2d7d3e1c1049907f1ef8bbb89/capsule_231x87.jpg"],
  ["4245560", "Spyro™: A Realm Beyond", "fe4bebb58fbbdcf60e655128e37a68e2884c4d1f/capsule_231x87.jpg"],
  ["5037510", "Playrooms", "f56bb6a1c19acba78860a1cab6b670a7b3e94d00/capsule_231x87_alt_assets_0.jpg"],
  ["1601580", "Frostpunk 2", "2c5b053c630a9cb57fa71e6eb018c2a0b008c05b/capsule_231x87.jpg"],
  ["5185890", "Zombies Aren't Real", "4dfc1ad826933c4d3a1d344533b377b1b4a0397c/capsule_231x87.jpg"],
  ["1938090", "Call of Duty®", "0ac3cc02398b9db61c8db4fef2e3e1b4b8b66e4b/capsule_231x87.jpg"],
  ["767560", "War Robots", "84c2908ff77748d5be8ab7ded9a02427845c2fdf/capsule_231x87.jpg"],
  ["686060", "Mewgenics", "b00ca313f3ac970c3e412280ecc8a5ed65813a0e/capsule_231x87.jpg"],
  ["594650", "Hunt: Showdown 1896", "665448d307583ad87f115f9028d48f01fa8481d8/capsule_231x87_alt_assets_30.jpg"],
  ["961200", "Predecessor", "6c1eac154c5995979737951803c1f915cf765264/capsule_231x87.jpg"],
  ["2769570", "Fable", "24f6ec304555c95bf5c1ee328ffa9caaea50a4f6/capsule_231x87.jpg"],
  ["4824220", "Meltdown Crew", "30b68f24092aeeac91c65d7a7a2c1458b6acea64/capsule_231x87.jpg"],
  ["108600", "Project Zomboid", "capsule_231x87.jpg"],
  ["1790600", "DRAGON BALL: Sparking! ZERO", "capsule_231x87.jpg"],
  ["4929280", "Act Normal", "e49e4adb4ca8e3d7e7e11a1ce5a74f54b9fc0b39/capsule_231x87.jpg"],
  ["4767480", "Lords of the Fallen II", "610f45128efa1c368671cab06813f892cc1d79fc/capsule_231x87.jpg"],
  ["548430", "Deep Rock Galactic", "e0643f7f530f2ab76bcdf9b115107fa48671bccc/capsule_231x87_alt_assets_31.jpg"],
  ["949230", "Cities: Skylines II", "de7fd389f67e5ad253a8d1e6df45ec6bb16f9624/capsule_231x87_alt_assets_10.jpg"],
  ["3241660", "R.E.P.O.", "be0c8d662bb4c8749736fd8fe336bc5d27bb3618/capsule_231x87_alt_assets_3.jpg"],
  ["413150", "Stardew Valley", "capsule_231x87.jpg"],
  ["3527290", "PEAK", "1844964d7a353e50eb3cc979ea922729d8c1b0ad/capsule_231x87.jpg"],
  ["8850", "BioShock® 2", "capsule_231x87.jpg"],
  ["281990", "Stellaris", "32c71374d9617534661fbfac0ac9fa6849f62215/capsule_231x87.jpg"],
  ["4354570", "FINAL FANTASY VII REVELATION", "b881adcc158358729951620a75c804d213f41141/capsule_231x87.jpg"],
  ["960090", "Bloons TD 6", "capsule_231x87.jpg"],
  ["799960", "Wizard101", "capsule_231x87.jpg"],
  ["284160", "BeamNG.drive", "727b938bf07eaf615baf2d9bb6ffebca1fa8b5d5/capsule_231x87.jpg"],
  ["2362060", "CODE VEIN II", "6d3b367ffaa2fb432f891978e18248466972c0b6/capsule_231x87.jpg"],
  ["5266240", "Potato Please", "915a1fde616095ddc891f9069a4896446fdfb85d/capsule_231x87_alt_assets_0.jpg"],
  ["1196590", "Resident Evil Village", "capsule_231x87.jpg"],
  ["2852190", "Monster Hunter Stories 3: Twisted Reflection", "0e9136c2f42fa130b6742b9929267b7188dce255/capsule_231x87.jpg"],
  ["418370", "Resident Evil 7 Biohazard", "capsule_231x87.jpg"],
  ["311210", "Call of Duty®: Black Ops III", "capsule_231x87.jpg"],
  ["2073620", "Arena Breakout: Infinite", "4d7e3b2a565f2606a0a95494e064664b6d6e6949/capsule_231x87.jpg"],
  ["3045200", "Beatblock", "3c0312cf8db4cc3f243e09bbecc5e1be92c81d41/capsule_231x87.jpg"],
  ["1217060", "Gunfire Reborn", "0b6ae1e41c1723c125d3566f0e53eede888b420c/capsule_231x87.jpg"],
  ["787480", "Phoenix Wright: Ace Attorney Trilogy", "capsule_231x87.jpg"],
  ["427520", "Factorio", "2dca545120676172d4b6db984d210a7fdc387a1e/capsule_231x87.jpg"],
  ["1142710", "Total War: WARHAMMER III", "capsule_231x87.jpg"],
  ["394360", "Hearts of Iron IV", "0625d1071bda69ff79a6b23f6e345031addfbc80/capsule_231x87.jpg"],
  ["1158310", "Crusader Kings III", "969346b7534d84360e80d8997c3f58636140893f/capsule_231x87.jpg"],
  ["2402680", "Dimraeth", "c89849716df0c45bfe23a28ab36fd8c988c39e14/capsule_231x87.jpg"],
  ["5472080", "SHRED A BILLION", "4241e6a58cf5461b96f9ed399e661fa16391d0fa/capsule_231x87.jpg"],
  ["1284210", "Guild Wars 2®", "d926406bac23005d2d4a2bbe2d6faee3494f0544/capsule_231x87.jpg"],
  ["812140", "Assassin's Creed® Odyssey", "capsule_231x87.jpg"],
  ["582010", "Monster Hunter: World", "capsule_231x87.jpg"],
  ["2074920", "The First Descendant", "1cbef62820645bee4ad429a71048d689ecb4558d/capsule_231x87.jpg"],
  ["3892270", "Gamble With Your Friends", "162b293e92bf8be850967a85c9916daa6f68591c/capsule_231x87.jpg"],
  ["5037200", "just volleyball", "9b8e9e36b07f2aa8de2b1199fcbcf0bcb941e612/capsule_231x87.jpg"],
  ["420530", "OneShot", "capsule_231x87.jpg"],
  ["2950790", "IRON NEST: Heavy Turret Simulator", "922472560f653fd897313ab7a10dd86b018d373f/capsule_231x87.jpg"],
  ["1562430", "DREDGE", "d6c28e6402e85395421ac06ac86cdb0e28b48e27/capsule_231x87.jpg"],
  ["2523770", "The Lord of the Rings: War in the North™ - Legacy Edition", "b62eeb1186b92349f4fe8820a67837bcf2d8ba88/capsule_231x87.jpg"],
  ["3230960", "EXODUS", "2d15a62e4446a275ea6242c5c745f853cec48d37/capsule_231x87.jpg"],
  ["1297900", "Gothic 1 Remake", "65bac0ffa9e365a6591c984c1dd6273ccf502665/capsule_231x87.jpg"],
  ["1030300", "Hollow Knight: Silksong", "9f502d9a3ac6a5dbf39675285bd6c661c55fb456/capsule_231x87.jpg"],
  ["4576490", "Casualties: Unknown", "4bd0ac964ae0f701937990ca144a08cd36e74f9e/capsule_231x87.jpg"],
  ["2344520", "Diablo® IV", "7086c858ce766d047bf357515805eda229d966b0/capsule_231x87.jpg"],
  ["1446780", "MONSTER HUNTER RISE", "capsule_231x87.jpg"],
  ["2707930", "Palia", "d50abfdf466df01fc59c5a0fc13e2f7159e64c8a/capsule_231x87.jpg"],
  ["3224600", "Am I Nima", "f915f0c7efe298a1939f38ff832dbadf7750a496/capsule_231x87.jpg"],
  ["4282500", "hololive Dreams", "7a916ae469dbdcf1d851ca9918ee46b79f274327/capsule_231x87.jpg"],
  ["1371980", "No Rest for the Wicked", "9d2efe7754b0843dddbf7c495fe55ccc69e99b6c/capsule_231x87.jpg"],
  ["3734220", "Guns of Eschaton", "26d28f1c81b073f9ffc2e49779127b6438e07cd2/capsule_231x87.jpg"],
  ["5152560", "Quadrillion Carrots", "da088077f9673af0d03530dd13741d65fd6f4166/capsule_231x87.jpg"],
  ["1527950", "Wartales", "651ba0b6deb3c87de010e48c5459661095462cbd/capsule_231x87_alt_assets_11.jpg"],
  ["4314170", "Jibbers", "ab1419c5073a050845589703f3b800471134a9b7/capsule_231x87.jpg"],
  ["2828710", "Valor Mortis", "2acab5741a1e5a1d6118f2889addba685eb7135c/capsule_231x87_alt_assets_3.jpg"],
  ["377160", "Fallout 4", "capsule_231x87.jpg"],
  ["3883570", "Invokyr", "ba5e6d7a827178d8ca64ec23d6bce9064217a049/capsule_231x87_alt_assets_0.jpg"],
  ["2333000", "Silver Pines", "1d876833b58e192d06e6067a84da77c2768c30e4/capsule_231x87.jpg"],
  ["3722330", "Shift At Midnight", "78bb81e656e2dc8b6eab7b306e0ef326d13c9b18/capsule_231x87_alt_assets_2.jpg"],
  ["1778820", "TEKKEN 8", "capsule_231x87.jpg"],
  ["304390", "FOR HONOR™", "7cdac9be76a41df2f320d6e4a46c59a25335d9b8/capsule_231x87_alt_assets_15.jpg"],
  ["3812600", "ReStory: Chill Electronics Repairs", "fcf913006c05b4afafbfd25388bf4e3fe8bb1f04/capsule_231x87.jpg"],
  ["4551060", "Salt and Soil: A Frontier Family Sim", "3b0027c48d2e43309ea14530feb1bbf99484465f/capsule_231x87.jpg"],
  ["4530370", "Football Manager 27", "3d06aef381c925bb6c091f13be44dd294b205a72/capsule_231x87.jpg"],
  ["5610820", "Street League Football", "625e4d2e6670a4fefd24f7136e222488dbd6035f/capsule_231x87.jpg"],
  ["5378110", "One More Lawn", "b86c5c6e19ed9a45005187c3b0bb460c692da59a/capsule_231x87_alt_assets_0.jpg"],
  ["2688950", "Planet Coaster 2", "88bb8c23a32afb89d35bcf58d796c99c294449ce/capsule_231x87_alt_assets_5.jpg"],
  ["3058630", "Assetto Corsa EVO", "d0101397e0b5139be9b2a43be5ce28981ee674c1/capsule_231x87_alt_assets_8.jpg"],
  ["613100", "House Flipper", "446e6c6faa35dd9303ae58753b532bdb4ff42960/capsule_231x87.jpg"],
  ["239140", "Dying Light", "2f76ff4a0212ecf8d7a2096f91cd2a0e9235e3ee/capsule_231x87.jpg"],
  ["5643690", "Quickdrive", "e635422e2f06488b4f94015272c63e31891201f0/capsule_231x87.jpg"],
  ["813780", "Age of Empires II: Definitive Edition", "capsule_231x87.jpg"],
  ["5527800", "No Asteroids", "a0f0d551df4c65651e5213bb5d84416bf829abb8/capsule_231x87.jpg"],
  ["2592160", "Dispatch", "925ffa7e3699d5c9c1369be5d4c3369f0e907e00/capsule_231x87.jpg"],
  ["3498670", "Drink the Ocean", "19bb063b2a62280b9ec88b3410e2d14a90858ace/capsule_231x87.jpg"],
  ["892970", "Valheim", "cc4520a33c5a7c4d9d8df5f48598c0817d781514/capsule_231x87.jpg"],
  ["1501750", "Lords of the Fallen", "3d1695ae21ea5ca00e1e4015dda768b9b6ce1e8b/capsule_231x87.jpg"],
  ["4656000", "BOMBANANA!", "4b28cb7e3572e7ab0ffcd6a53030b1a719ff3fff/capsule_231x87.jpg"],
  ["3949040", "RV There Yet?", "05b77bc86d227612ded8e54753063e43c44698c4/capsule_231x87.jpg"],
  ["4452700", "STAGE TOUR", "0f5bb217d21ad7394d15e9a35e2ba6d0e9ab5142/capsule_231x87.jpg"],
  ["4732690", "Arknights: Endfield", "a22ae310298ad664be3b617256e5d051f9044876/capsule_231x87.jpg"],
  ["2300320", "Farming Simulator 25", "f56e9279a16ad2f6a0532a7ef72042d7428c00c7/capsule_231x87.jpg"],
  ["4084710", "Rayman Legends Retold", "d032925d422fcbd903a1ee7b6d2738d747c85c2f/capsule_231x87.jpg"],
  ["3271280", "Shroom and Gloom", "7174a6167fdf347b08639e71ff2c21f930cbc185/capsule_231x87_alt_assets_0.jpg"],
  ["1607250", "MY HERO ULTRA RUMBLE", "3003cc54f0fae115d56d8ec72e0908a3448b70e9/capsule_231x87.jpg"],
  ["4183130", "WE'RE ALL IN!", "469a3e6c9d6168991b25b9430efd7d95ae6479cd/capsule_231x87.jpg"],
  ["1812450", "Bellwright", "c479dda6fcd1e9edf38fe18a02ca21aab153664e/capsule_231x87_alt_assets_3.jpg"],
  ["3347400", "GIRLS' FRONTLINE 2: EXILIUM", "046424b8c5d37971d3effe124b23bebab87f89f1/capsule_231x87.jpg"],
  ["1326470", "Sons Of The Forest", "capsule_231x87.jpg"],
  ["1372280", "MELTY BLOOD: TYPE LUMINA", "90b97096069131a7891b9855efd1d0bf144c72b2/capsule_231x87.jpg"],
  ["1435790", "Escape Simulator", "e72708b485dbd2f60a9ecdb74c8f79648dc11dc0/capsule_231x87_alt_assets_22.jpg"],
  ["5575420", "Put Out The Sun", "0ba65e3c462707e2e7abf83004f70fdafd279919/capsule_231x87.jpg"],
  ["883710", "Resident Evil 2", "capsule_231x87.jpg"],
  ["2075800", "STAR WARS Zero Company™", "56484e8832119b4b37b3fa3a6a5ec23209cd835c/capsule_231x87.jpg"],
  ["2929250", "over the hill", "36a5e318291b96b49df81d3d5de731b19c094a2b/capsule_231x87.jpg"],
  ["2807960", "Battlefield™ 6", "d7ae078e0a543a97ff5a5d72165999535b0b1cdc/capsule_231x87.jpg"],
  ["2622380", "ELDEN RING NIGHTREIGN", "8ebc4260af27bc55ba8b88982fd7eb7f970d43c9/capsule_231x87.jpg"],
  ["221100", "DayZ", "capsule_231x87.jpg"],
  ["1488490", "Nivalis Nights", "7e483ece1117906b11bd6959a16e1f77f5a6e4d5/capsule_231x87.jpg"],
  ["1588550", "Cairn", "b46958afa6fe4a8da8329782be422284e184661b/capsule_231x87.jpg"],
  ["286160", "Tabletop Simulator", "9440aa739a2a10af88545750d10923f50ae34b22/capsule_231x87.jpg"],
  ["454650", "DRAGON BALL XENOVERSE 2", "capsule_231x87.jpg"],
  ["1285190", "Borderlands 4", "7f4b1a9cbe01d19fdcbf10ef5dce492098ef0ba8/capsule_231x87.jpg"],
  ["1167630", "Teardown", "592fd402f333d5022f47691dbe49d26c9bae0c6c/capsule_231x87.jpg"],
  ["1372110", "JoJo's Bizarre Adventure: All-Star Battle R", "capsule_231x87.jpg"],
  ["3717070", "WWE 2K26", "4cecfcf443b45ab80000959ef724d82ced333157/capsule_231x87.jpg"],
  ["2963950", "Persona 4 Revival ", "71faf50253545fb4aa12acb9a8006f900786b275/capsule_231x87.jpg"],
  ["12210", "Grand Theft Auto IV: The Complete Edition", "capsule_231x87.jpg"],
  ["1172620", "Sea of Thieves: 2026 Edition", "5d210ce2851af775943157ce7e97dc5fc27e1d9d/capsule_231x87.jpg"],
  ["4954910", "Scam With Your Friends", "fdc89c6c4b782fa4cf0e73269a6d235d491fffae/capsule_231x87.jpg"],
  ["1657630", "Slime Rancher 2", "cc3c891a26caa1adaa7d5279e65eb69f4d40dcfe/capsule_231x87.jpg"],
  ["1943950", "Escape the Backrooms", "28626087167f428b92a79d4c319e19707fe22dae/capsule_231x87.jpg"],
  ["105600", "Terraria", "capsule_231x87.jpg"],
  ["3010850", "Gears of War: E-Day", "d0917fcdbf27faffb3380f6f67e71e90f84b7ed5/capsule_231x87.jpg"],
  ["2051620", "Enlisted", "547e9525635e8fdfef6d43f5010a42805b8ceaf8/capsule_231x87.jpg"],
  ["4893850", "The Serena Villa Files", "ac448f7b8542b28815d724203ecf498873e07024/capsule_231x87_alt_assets_0.jpg"],
  ["1913370", "OPERATOR", "61fc48fbfa2054f77b7684e0d5dc790c2f3bd66b/capsule_231x87_alt_assets_2.jpg"],
  ["678950", "DRAGON BALL FighterZ", "capsule_231x87.jpg"],
  ["3218350", "Melvor Idle 2: A RuneScape Adventure", "595066dd6cf137516fe55013fca6fa2d034f57a4/capsule_231x87.jpg"],
  ["1426210", "It Takes Two", "capsule_231x87.jpg"],
  ["2201320", "Date Everything!", "c5236ed8b07d1f4e654dc0312234cbe2e0d9e3e5/capsule_231x87.jpg"],
  ["2968420", "PowerWash Simulator 2", "33ef3ac597ce9813b4eb8da4eace0f5cb51869e5/capsule_231x87.jpg"],
  ["3079210", "Hell Let Loose: Vietnam", "22df0066f2d5c0d6757c53f7e35d505dee2f41c2/capsule_231x87_alt_assets_0.jpg"],
  ["1671210", "DELTARUNE", "capsule_231x87.jpg"],
  ["305620", "The Long Dark", "7fa23efb726ffea9f37217d4432fa87f5b9486b0/capsule_231x87.jpg"],
  ["4312190", "CRACK", "b15bda06f34e27dfacfb1ac5f240d126375de8d4/capsule_231x87.jpg"],
  ["1989270", "Slay the Princess — The Pristine Cut", "90faf29da4637bbf2e935d6b587b34fd01e16799/capsule_231x87.jpg"],
  ["24200", "DC Universe™ Online", "ff053443afd3434d5599bbc96d2c955e7adfb7fb/capsule_231x87.jpg"],
  ["2918150", "ONE PIECE Bounty Rush", "capsule_231x87.jpg"],
  ["2661300", "Grounded 2", "75319f2fdb61134e51d37337a1beb610f05225a3/capsule_231x87.jpg"],
  ["2456740", "inZOI", "db7e09bed342057b3ae057d5a2fcfb94a37f0762/capsule_231x87.jpg"],
  ["493520", "GTFO", "a90c1895f07c2ea0075f3295540701a17981a83a/capsule_231x87.jpg"],
  ["2101960", "Cronos: The New Dawn", "a1c111cb6fdc5dd1d3236b0f48abc327338c491d/capsule_231x87.jpg"],
  ["3265700", "Vampire Crawlers: The Turbo Wildcard from Vampire Survivors", "7e1d03c69fe971343ba08977b7478882b90e0432/capsule_231x87.jpg"],
  ["333640", "Caves of Qud", "aba27ae845d4aa6f9e7bee87fcac2e46f3fe1413/capsule_231x87.jpg"],
  ["5138990", "Unharvest", "27189c47032e0930b0963cde1ddac2c945d56065/capsule_231x87.jpg"],
  ["1599340", "Lost Ark", "capsule_231x87.jpg"],
  ["2806050", "Halo: Campaign Evolved", "c4569404286b4e8bc5810fbc11282d7b842d4e4a/capsule_231x87.jpg"],
  ["1689620", "BLEACH Rebirth of Souls", "85d75afeb2c483a64d9503e9bd9ab13f1e68270b/capsule_231x87.jpg"],
  ["2001120", "Split Fiction", "1988bcdc421d71cbe4c8c07940967e7a0cd752be/capsule_231x87.jpg"],
  ["5076320", "Carpet Daddy", "0a3cf2c9fd4f33ba139709e6af2c93cf83dea57a/capsule_231x87.jpg"],
  ["5165390", "HOOD", "1b653ce55d659a41c614ecb23578f4ec138c600f/capsule_231x87.jpg"],
  ["4493130", "Ski-E-O! Ski Resort Tycoon", "95b86f4b95e46642220c10fcf3dc12dc32b63775/capsule_231x87.jpg"],
  ["3035570", "Assassin's Creed Mirage", "02aa5646231e38bfbd1d83964063a2d0521979b8/capsule_231x87.jpg"],
  ["2590240", "METRO 2039", "051a72671d4ced926b06ea6eda0257970cd2def0/capsule_231x87.jpg"],
  ["292030", "The Witcher 3: Wild Hunt — Remastered", "18d06e8c33631b92a9727ac73cce3f4d81168ce8/capsule_231x87.jpg"],
  ["5427110", "Lost Bitcoin", "555822e00b185bc454f5404a39b51817ed295516/capsule_231x87.jpg"],
  ["582160", "Assassin's Creed® Origins", "capsule_231x87.jpg"],
  ["250900", "The Binding of Isaac: Rebirth", "capsule_231x87.jpg"],
  ["3028330", "Battlefield™ REDSEC", "f7ec6648f9de149b098b8b9674aa99a0b1c284c8/capsule_231x87.jpg"],
  ["5133900", "Can 'Em All", "55ae6cf095c2b9ac862baf83bdcad69d1f263a62/capsule_231x87.jpg"],
  ["5458740", "DataCenter Tycoon", "71231076065dc64d3e42ccc4befbdf403a792c75/capsule_231x87.jpg"],
  ["3710840", "House Flipper Remastered Collection", "515ba950291d8356aa7439b8c5740ce1df7edbe8/capsule_231x87.jpg"],
  ["3041230", "Windrose", "6e112d27d66e13071f329e5ff68758dc18bd9a84/capsule_231x87.jpg"],
  ["3983810", "The Spike Cross", "403a856f6630ee0a06f79030fc14bf0213339b9e/capsule_231x87.jpg"],
  ["1092790", "Inscryption", "capsule_231x87.jpg"],
  ["1874880", "Arma Reforger", "capsule_231x87.jpg"],
  ["3788110", "DungeonBox", "dd874a42b1e7f67f40077689fe1c0f5073eae16e/capsule_231x87.jpg"],
  ["4980620", "Sanitarium Enhanced", "6058ed08cd7a586c06909bd8dc42c729a379ccf7/capsule_231x87.jpg"],
  ["2887580", "Active Matter", "ae1a30ff23244fdf561d375d8cebd19e85f1ceb7/capsule_231x87.jpg"],
  ["2651280", "Marvel's Spider-Man 2", "379bd114fe5c23850555d1eb67fa8ac996bf702b/capsule_231x87.jpg"],
  ["4251460", "Godzilla: Destroy All Monsters Melee Remastered", "1c11c8b56f0aa851c372e6f8e818dc21e15eb586/capsule_231x87.jpg"],
  ["588650", "Dead Cells", "capsule_231x87.jpg"],
  ["1934570", "South of Midnight", "01f2b028cd34f164748efd277d43f55b1c7e9b31/capsule_231x87.jpg"],
  ["5571410", "SEND MORE MEN", "6db1d7cda51cb12afb379299ab075b78ad247e10/capsule_231x87.jpg"],
  ["2244210", "Echoes of Aincrad", "fb9781058dc6cec8a25e7ce971d2f5bb118843fb/capsule_231x87.jpg"],
  ["678960", "CODE VEIN", "capsule_231x87.jpg"],
  ["1056640", "Phantasy Star Online 2 New Genesis", "0b6f25cfb305292ca009906539a240cc58174407/capsule_231x87_alt_assets_22.jpg"],
  ["3052450", "Morimens", "capsule_231x87.jpg"],
  ["266410", "iRacing", "capsule_231x87.jpg"],
  ["703080", "Planet Zoo", "capsule_231x87.jpg"],
  ["1966720", "Lethal Company", "capsule_231x87.jpg"],
  ["952060", "Resident Evil 3", "capsule_231x87.jpg"],
  ["1601570", "The Alters", "5934a27732c4867d605121201078eae8bd46ef4e/capsule_231x87.jpg"],
  ["1721110", "Abyssus", "c25302d2909dbd87e35679b487f075335236cc85/capsule_231x87.jpg"],
  ["5307120", "A Place for Hue", "a4fd3666c272990dd541973cdac38c81f2b62feb/capsule_231x87.jpg"],
  ["1716740", "Starfield", "capsule_231x87.jpg"],
  ["3629430", "DREADMOOR", "463d99fc377b03a3a20fc3b45915a8755ccabef4/capsule_231x87.jpg"],
  ["444200", "World of Tanks Blitz", "04fc4abfe58c7934bbfc12830d9975210846c815/capsule_231x87.jpg"],
  ["4064510", "MOLE", "49a44315e2f4f5bf302fd564287039e4663dd3e1/capsule_231x87_alt_assets_0.jpg"],
  ["1229490", "ULTRAKILL", "capsule_231x87.jpg"],
  ["9900", "Star Trek Online", "875c53fc6e201a4ac59ffe2547494763e1edc96f/capsule_231x87.jpg"],
  ["1466860", "Age of Empires IV: Anniversary Edition", "capsule_231x87.jpg"],
  ["2914150", "Yunyun Syndrome!? Rhythm Psychosis", "28b42dfbb26fe6437e647e6acaf0b5f522eaff25/capsule_231x87.jpg"],
  ["585420", "Trailmakers", "14bb7ef405602704b243b528114ce6090dcc6a87/capsule_231x87.jpg"],
  ["2426960", "Summoners War", "be2f693ff5b3bcde9305279f21f1a2e9fd020dbd/capsule_231x87.jpg"],
  ["2527390", "Dead Rising Deluxe Remaster", "capsule_231x87.jpg"],
  ["1659040", "HITMAN World of Assassination", "cf7f4c04996da0d9576ea493ba78ed9c032c3d59/capsule_231x87_alt_assets_17.jpg"],
  ["3787240", "MARVEL Tōkon: Fighting Souls", "59af95e2175fe017802e3fe79588197a52bef6c0/capsule_231x87.jpg"],
  ["1335200", "Action Taimanin", "b7f257c61b0b57446b4c22ddb3d2b8995f56ebe3/capsule_231x87.jpg"],
  ["4704690", "MECCHA CHAMELEON", "18d14b8bd834e30a6a25df5ccd7f0a6e644f1577/capsule_231x87.jpg"],
  ["244210", "Assetto Corsa", "d63fc060c13548861637663b085339a4d9a37781/capsule_231x87.jpg"],
  ["550", "Left 4 Dead 2", "capsule_231x87.jpg"],
  ["3687090", "Dice Hoarder", "964d9d9079d2ff53e6dd42560878f71b076db69b/capsule_231x87.jpg"],
  ["1875580", "Mina the Hollower", "5f701d40d2fdba63cec85579f481b5abad2c92a9/capsule_231x87.jpg"],
  ["4000", "Garry's Mod", "2e52d9b905feebfdaaf2db6ad7afece10991d504/capsule_231x87.jpg"],
  ["367520", "Hollow Knight", "fba7289f4c7e90ae9c0caa87e4225f3f9111d7dd/capsule_231x87.jpg"],
  ["1313140", "Cult of the Lamb", "1ac7c83bd1ce239a12d8e67b8ebc45765bb60319/capsule_231x87.jpg"],
  ["2379780", "Balatro", "554b5f66f60e80b43f910cba21d23af16ed897be/capsule_231x87.jpg"],
  ["2739990", "Mahjong Soul", "544cd12e91ab470ba6ecae4858b0bb48d81695bd/capsule_231x87.jpg"],
  ["2073250", "Rift of the NecroDancer", "7e96df4f73c5ec94350f8a4896342c076acb61ba/capsule_231x87.jpg"],
  ["1295660", "Sid Meier's Civilization VII", "56f256d5776521616d8842cd435f97b22de655cd/capsule_231x87.jpg"],
  ["5049110", "Snowed In", "26f6a6ca315f894bbe37c9cf34362601cf1e747e/capsule_231x87.jpg"],
  ["617290", "Remnant: From the Ashes", "capsule_231x87.jpg"],
  ["1458140", "Pacific Drive", "7c7238c946abefe1c7bc08e69f84af015e7c39ed/capsule_231x87.jpg"],
  ["648800", "Raft", "capsule_231x87.jpg"],
  ["544750", "SOULCALIBUR VI", "capsule_231x87.jpg"],
  ["3161310", "Hela: of Mice & Magic", "4b541943e56936aa40d5792991abcfd854005a87/capsule_231x87.jpg"],
  ["4108000", "Machine Party", "5986ba4057fa210d0f96bd470e41a0dd439ed6fb/capsule_231x87.jpg"],
  ["1089090", "ONE PIECE: PIRATE WARRIORS 4", "capsule_231x87.jpg"],
  ["2964090", "World of Warships: Legends", "876745cf44db414e2e8b5c5b13b91049e3f52bbc/capsule_231x87.jpg"],
  ["2142790", "Fields of Mistria", "9b112d1eec7cda592c2c96b50f66421f80cde937/capsule_231x87.jpg"],
  ["1363080", "Manor Lords", "capsule_231x87.jpg"],
  ["3404260", "Dead as Disco", "c047bcb51618b08b5764cc3a5c15f1b50511e4ee/capsule_231x87.jpg"],
  ["4618570", "Booster Pack Heroes", "8b62c08999084ce62388de82e646e4f681d47333/capsule_231x87.jpg"],
  ["4266320", "Injustice™ 3", "4590d09b4158d09c47bfaf08cfdf9dc9e908d0f7/capsule_231x87.jpg"],
  ["2479810", "Gray Zone Warfare", "3a47f3bdc811ec7f46aac03b975c8331b496d9d6/capsule_231x87.jpg"],
  ["590830", "s&box", "a7026575473792b54bcd47f3a1f5bdfdd214aca7/capsule_231x87.jpg"],
  ["4025700", "Heartopia", "2cfc752138a31ce4847ba014a8603ffaf4bf64d8/capsule_231x87.jpg"],
  ["312520", "Rain World", "d68d137786bd8fd4e056e056273f2bf0bc2a338d/capsule_231x87.jpg"],
  ["2879840", "Escape Simulator 2", "19decf31526acff7f6c71a791f2f2b94cb195250/capsule_231x87.jpg"],
  ["227300", "Euro Truck Simulator 2", "da84d11d3ddd817e0cca299608b469a854d75ba5/capsule_231x87.jpg"],
  ["1430190", "Killing Floor 3", "9d422dae56382b2d252fe021f455b3bce37fbc3d/capsule_231x87_alt_assets_3.jpg"],
  ["289070", "Sid Meier’s Civilization® VI", "capsule_231x87.jpg"],
  ["2124120", "SULFUR", "a2a718d4b0bf2f4b7eb00c9936b098df243de4f2/capsule_231x87_alt_assets_10.jpg"],
  ["2507950", "Delta Force", "978829ad97a5139127a4fccf35d8a95ef6b0f9e3/capsule_231x87_alt_assets_15.jpg"],
  ["1145350", "Hades II", "10c9138570a8d7ac9144f601ab0f2ccbc820337e/capsule_231x87.jpg"],
  ["1190000", "Car Mechanic Simulator 2021", "capsule_231x87.jpg"],
  ["4510830", "Myth of Empires: Throne", "d50dd7ff973a7b8088bf9a2d625e02f9047f96d1/capsule_231x87.jpg"],
  ["431240", "Golf With Your Friends", "capsule_231x87.jpg"],
  ["5478190", "DeCube", "2b00013731d21672a185a5ab05d7e62d8617f0fe/capsule_231x87.jpg"],
  ["2429640", "Throne and Liberty", "dd04319d8cdd4b7321f8ebdf9c040bad6799d461/capsule_231x87.jpg"],
  ["2401970", "Ace Attorney Investigations Collection", "capsule_231x87.jpg"],
  ["21690", "Resident Evil 5", "capsule_231x87.jpg"],
  ["4157840", "Chuzzle 2", "62a0b5394c79e80bb73c37007bd42a5926a24d8e/capsule_231x87.jpg"],
  ["2543830", "Way of the Hunter 2", "29532095121896a21eee1f1dfa7f638a84de6a63/capsule_231x87.jpg"],
  ["359320", "Elite Dangerous", "capsule_231x87.jpg"],
  ["1205970", "MX vs ATV Legends", "28733b05683e8e032662bc117a9042388e772759/capsule_231x87.jpg"],
  ["3669620", "Warhammer Survivors", "10d13658e3bbef16b8bbcef51aa6965377be1359/capsule_231x87.jpg"],
  ["784080", "MechWarrior 5: Mercenaries", "8bfd5c5cd676f5d7ee063801e7f6a4d72b1b312e/capsule_231x87.jpg"],
  ["870780", "CONTROL Ultimate Edition", "40054b94c2e8734ad9e76787534af5ba1b034a53/capsule_231x87.jpg"],
  ["1771300", "Kingdom Come: Deliverance II", "ce21314cc82a0f5c19ad1ba80294ad4b04364f66/capsule_231x87.jpg"],
  ["3470960", "Tales of Eternia Remastered", "21ef3b5cc2964971d83b1c9957d557a0a8a5a680/capsule_231x87.jpg"],
  ["740130", "Tales of ARISE", "3c17579d4d76ad1cb7a40c5402a99da0fb478e91/capsule_231x87.jpg"],
  ["2397300", "Half Sword", "d268df5c35e568c8d65fec5f2f129a3813db4100/capsule_231x87.jpg"],
  ["5228920", "Brick by Brick: Tidy Up the Small Town!", "999d76679b85624ff8d765b9f3e748073e3ee394/capsule_231x87.jpg"],
  ["1118520", "Paralives", "13d15d732cf142a4546bf749ef587e5e6e6acd64/capsule_231x87.jpg"],
  ["1129580", "Medieval Dynasty", "68d72c9933d96010176cec800b4b2ae4697f6b2d/capsule_231x87.jpg"],
  ["1737870", "REKA", "00e37b7076c1a9c65f9ba2d2900f26d35e607d78/capsule_231x87.jpg"],
  ["686810", "Hell Let Loose", "60007987d8c092697ad592d95b0debdf66257761/capsule_231x87_alt_assets_7.jpg"],
  ["293760", "Automation - The Car Company Tycoon Game", "capsule_231x87.jpg"],
  ["4260840", "STRANGER THAN HEAVEN", "9019bf1a7bd4bdc130d607dc7d9859b79d7cac28/capsule_231x87.jpg"],
  ["1897860", "Sunken Realms", "1db00cff19bca3fb2a47d731a66e88fb862a2333/capsule_231x87_alt_assets_2.jpg"],
  ["292000", "No More Room in Hell 2", "da8375b0cb25ccc012b0df1c9bf43be81c55faa8/capsule_231x87.jpg"],
  ["435150", "Divinity: Original Sin 2 - Definitive Edition", "84ba1ad390af489cc07db121e2ed231cbabc9f57/capsule_231x87.jpg"],
  ["2584270", "Mortal Shell II", "be45d87c9974a36f690480bceb01f03987a0c23a/capsule_231x87.jpg"],
  ["2753900", "The King is Watching", "9407d767a6aae5b4642026c20d7542ecc80befb8/capsule_231x87_alt_assets_5.jpg"],
  ["3384600", "Professor Layton and the New World of Steam", "cb62ee66e861782daf50d26f5472cb21e1ad914b/capsule_231x87.jpg"],
  ["976730", "Halo: The Master Chief Collection", "capsule_231x87.jpg"],
  ["646570", "Slay the Spire", "capsule_231x87.jpg"],
  ["1669000", "Age of Wonders 4", "6a0ead8a0addec6bd4b7f5984b3e767e8a1ffde7/capsule_231x87.jpg"],
  ["346110", "ARK: Survival Evolved", "capsule_231x87.jpg"],
  ["5401810", "A Wasteland Full of Cats", "dd23656f5b205be4cbe57b7ac4d1c77a6fc8faa1/capsule_231x87.jpg"],
  ["4069520", "Super Battle Golf", "3df2838070dce134f2811b460f6597ba396e2663/capsule_231x87_alt_assets_3.jpg"],
  ["1289670", "EA Play", "a942121d6596c400553f7e875f2d1d61f0e264ae/capsule_231x87.jpg"],
  ["3556750", "Warhammer 40,000: Dawn of War - Definitive Edition", "c05bc617fc1714f914761bb9e4260e97e5954ef6/capsule_231x87.jpg"],
  ["2399420", "Le Mans Ultimate", "2da0772b63dcb1b58d3dea234fb578de1880f9c3/capsule_231x87.jpg"],
  ["391540", "Undertale", "capsule_231x87.jpg"],
  ["1343370", "Old School RuneScape", "capsule_231x87.jpg"],
  ["221040", "Resident Evil 6", "capsule_231x87.jpg"],
  ["4584110", "Soul Land: Awakening World", "e0dda55a16d5d7daa99e149ef5748321363c955c/capsule_231x87.jpg"],
  ["212160", "Vindictus", "980fe3133122945135aecd9584dedda0dd690a7b/capsule_231x87.jpg"],
  ["1343400", "RuneScape ®", "582ac7ed39d516c72cfdf87d79b7db1b059683ac/capsule_231x87.jpg"],
  ["2215430", "Ghost of Tsushima DIRECTOR'S CUT", "capsule_231x87.jpg"],
  ["4659620", "Touhou Koumakyou: New Classic - the Embodiment of Scarlet Devil", "7b2f7f9e439f377ebbe8126d0aa156dbb2c315d1/capsule_231x87.jpg"],
  ["374320", "DARK SOULS™ III", "capsule_231x87.jpg"],
  ["5172630", "PROJECT SENA", "be9d101f88a9ef8861250195b662a62b637c4e6a/capsule_231x87.jpg"],
  ["4253570", "Reshine", "ae28480f4d55fc2a297dc77936a2bdc02d2e0e73/capsule_231x87_alt_assets_2.jpg"],
  ["5160800", "Find The Needle", "3dec380fa3c66a40ffc1d36be2ac518cf9dcda05/capsule_231x87.jpg"],
  ["3070070", "TCG Card Shop Simulator", "b3dae7c79dfb4381561d0ee466dde3d2f41246c8/capsule_231x87.jpg"],
  ["1850160", "Poly Bridge 3", "capsule_231x87.jpg"],
  ["2524850", "Denshattack!", "03fd4f8c99606d9c446804bb9475b4d2de12f2d3/capsule_231x87.jpg"],
  ["2138720", "REMATCH", "99d71852c4c1133b8483eb26d0632aa574c5ca82/capsule_231x87.jpg"],
  ["2254990", "Permafrost", "024db5584cd87b23dd37229e049378f2d4828bdb/capsule_231x87.jpg"],
  ["5211690", "Ghillie Wars", "bc9888d9f52132c16a79d6dad9f5c5e1366c65ac/capsule_231x87.jpg"],
  ["620980", "Beat Saber", "1835eec84d486fd58cdc54ae900ade0b69b70a75/capsule_231x87.jpg"],
  ["655500", "MX Bikes", "capsule_231x87.jpg"],
  ["349040", "NARUTO SHIPPUDEN: Ultimate Ninja STORM 4", "capsule_231x87.jpg"],
  ["218620", "PAYDAY 2", "93da274741e6e69dc57ede857ab8979167d015ce/capsule_231x87.jpg"],
  ["2187220", "Apollo Justice: Ace Attorney Trilogy", "capsule_231x87.jpg"],
  ["212500", "The Lord of the Rings Online™", "8225f9d069779d8dcd5eea29d9a1727d0a7999bc/capsule_231x87_alt_assets_8.jpg"],
  ["4421010", "Bills Must Be Paid", "f05b830114ae149d5c1cbdb4b80ed60a6c74dc74/capsule_231x87.jpg"],
  ["2155070", "Fate/EXTRA Record", "12d04dec7555a4f18b56b4337f673ecdc9c2faee/capsule_231x87.jpg"],
  ["945360", "Among Us", "30be09a0c90199828534da8df9701dc17c2a15e9/capsule_231x87.jpg"],
  ["4380490", "Cat Mail Co.", "903837a7a489ee0f8be47affdcfde21639ef29ca/capsule_231x87.jpg"],
  ["851850", "DRAGON BALL Z: KAKAROT", "capsule_231x87.jpg"],
  ["2659460", "Blood of Rome", "deb8c14e7fdd563654a171982afccd8ef3b51d28/capsule_231x87.jpg"],
  ["1911610", "Windblown", "473abfbcf3098a4a05d0ca14e96ff7b3167578fe/capsule_231x87.jpg"],
  ["2239670", "Glory To The Heroes™", "6f40e6fb6dbd30b1ae54bd784b61e511bcbc6e47/capsule_231x87.jpg"],
  ["4739500", "JOHN GLEEP", "e10e6458b4ff88002dcda514bff8e8f44adfaad3/capsule_231x87.jpg"],
  ["459820", "Crush Crush", "05c1d01cb1094ed5a8727d439f0619820ee6c492/capsule_231x87.jpg"],
  ["2239710", "Into the Dead: Our Darkest Days", "4e1fa15136b5706b589bc02b6f0df98211ee08f9/capsule_231x87.jpg"],
  ["3180070", "No, I'm not a Human", "a0296bed6a8cc9d5effb1d1eebf55525b695bad7/capsule_231x87.jpg"],
  ["2904000", "The Spell Brigade", "07f24b85c907e4ecabe2dcd1a8476a4814f2f790/capsule_231x87.jpg"],
  ["3581230", "Cozy Game Restoration", "a8adcd17a914a45a9d6e05c7f274f59dd3712b05/capsule_231x87.jpg"],
  ["4461460", "Fantasy Blacksmith Simulator", "42bdfb2532ce4dd2fd5faefbbf41e5d8bb422a91/capsule_231x87.jpg"],
  ["881020", "Granblue Fantasy: Relink", "6c0fd615d362313d08d76e530ceb72265bbade2f/capsule_231x87.jpg"],
  ["1888930", "The Last of Us™ Part I", "capsule_231x87.jpg"],
  ["4231820", "Castlevania: Belmont's Curse", "2ce9921d044de1c749da39763f8c03edd5c91d78/capsule_231x87.jpg"],
  ["2223980", "Nomad Drive", "04914cfd8e7f5a07e474acdf42ca9b5762fac7af/capsule_231x87.jpg"],
  ["489630", "Warhammer 40,000: Gladius - Relics of War", "7db6a6cc6410a5d9e0c3c3b40a9ddb2b74bf575c/capsule_231x87.jpg"],
  ["1677110", "Lightyear Frontier", "e438913d4e64c2d3db2d68da9f291257c028718c/capsule_231x87_alt_assets_7.jpg"],
  ["3558670", "Tomb Raider: Legacy of Atlantis", "560eb591bb96d39b4d9c2349854ce728e3208ea4/capsule_231x87.jpg"],
  ["1629520", "A Little to the Left", "856abd61a7a7c8a36d5c0a377f85b73b25d808e2/capsule_231x87.jpg"],
  ["4990940", "PC Store Together", "231e8e02afc6d376338d5ae21426112ab8b05f9e/capsule_231x87.jpg"],
  ["4778330", "Sardoinky", "bd6886e93bf1f7f5b44a3259308a2666a20270ae/capsule_231x87.jpg"],
  ["3405340", "Megabonk", "d6e1b8b1fff6b5b6da2aadedac6626a658ed0ec4/capsule_231x87.jpg"],
  ["1392860", "Little Nightmares III", "6fbaf98a2692a036262ddae76963a3f41dba3edd/capsule_231x87.jpg"],
  ["1805110", "Solarpunk™", "f02a4ef7e9fcee35e1ae091052930f0eb7a803da/capsule_231x87.jpg"],
  ["1703340", "The Stanley Parable: Ultra Deluxe", "capsule_231x87.jpg"],
  ["22380", "Fallout: New Vegas", "capsule_231x87.jpg"],
  ["5155360", "Hood Warfare 2", "3fb79cd5dc290348c1febfccb140a0545be56797/capsule_231x87.jpg"],
  ["3215050", "Surviving Mars: Relaunched", "1833327187347cf6bca8b95b89232c17e18842ca/capsule_231x87_alt_assets_1.jpg"],
  ["1266700", "Destroy All Humans! 2 - Reprobed", "capsule_231x87.jpg"],
  ["2198150", "Tiny Glade", "04e34a74d1939044b8ab95afb5144bc4fd841300/capsule_231x87.jpg"],
  ["2322010", "God of War Ragnarök", "capsule_231x87.jpg"],
  ["3557620", "Blue Archive", "1bf892b91fc9832afaf2478fad7ed7e35e2d1dec/capsule_231x87.jpg"],
  ["606160", "ROUTINE", "c1714399d6e9337971f571ffdbacfa37d967c9f8/capsule_231x87.jpg"],
  ["8500", "EVE Online", "4e046ff130b7049f1ef89b43a827b07af1f388d9/capsule_231x87.jpg"],
  ["1154030", "Titan Quest II", "capsule_231x87.jpg"],
  ["3596700", "TerraTech Legion", "b3fcdb6a829b43beaf4cb2eca0c961e4391152f8/capsule_231x87.jpg"],
  ["2840770", "Avatar: Frontiers of Pandora™", "cc7f801396b237394d4e014e03cb0d5cac04cc22/capsule_231x87.jpg"],
  ["1290000", "PowerWash Simulator", "9d9f1f777477c1b7286f153be8f9e317eeabbfd3/capsule_231x87.jpg"],
  ["570940", "DARK SOULS™: REMASTERED", "capsule_231x87.jpg"],
  ["4018610", "A Game About Digging A Hole™ Together", "68ed90157986648495c02616be630f18642b89f5/capsule_231x87.jpg"],
  ["1020790", "NARUTO X BORUTO Ultimate Ninja STORM CONNECTIONS", "capsule_231x87.jpg"],
  ["1162750", "Songs of Syx", "a7ab9f8a899cce82a7aaaa6de4ba771d8c257ed4/capsule_231x87.jpg"],
  ["1451940", "NEEDY STREAMER OVERLOAD", "capsule_231x87.jpg"],
  ["3450310", "Europa Universalis V", "49ab73e548ea587b2ec00d6c4e89ece05d534cec/capsule_231x87_alt_assets_5.jpg"],
  ["2531310", "The Last of Us™ Part II Remastered", "29904ca69ae022479d64207cc40ce549d0a68acb/capsule_231x87.jpg"],
  ["244850", "Space Engineers", "63201128a69ccc6dd45e0e7ae4010abd79e947ae/capsule_231x87.jpg"],
  ["2262630", "Wish Upon A Llama", "d5a947d8fbbbc4fc14f45e36031b97c07cccd121/capsule_231x87.jpg"],
  ["513710", "SCUM", "93c390ab3669680cc6068d900d9ec61a0a913391/capsule_231x87.jpg"],
  ["814380", "Sekiro™: Shadows Die Twice - GOTY Edition", "capsule_231x87.jpg"],
  ["3844970", "Burglin' Gnomes", "e41b58cdb34075d167e6905d090cd0a7f69c2254/capsule_231x87.jpg"],
  ["753640", "Outer Wilds", "c3b501a7177b6c902c69565366d4c5f4b82f23fe/capsule_231x87.jpg"],
  ["4508340", "NTE: Neverness to Everness", "6399502c3b7084b2b368b5b5602f996975d25e02/capsule_231x87.jpg"],
  ["255710", "Cities: Skylines", "4cf458b43b41e4f86d3e4e604e7a7577c7926b01/capsule_231x87.jpg"],
  ["502500", "ACE COMBAT™ 7: SKIES UNKNOWN", "capsule_231x87.jpg"],
  ["5355460", "That Damn Grass", "3d6711fcb114a12f03e6ae376f3a82a777419998/capsule_231x87.jpg"],
  ["2486820", "Sonic Racing: CrossWorlds", "f31c4fd3564ba4998dbfd5fb02fde3aef8aaf217/capsule_231x87_alt_assets_20.jpg"],
  ["586140", "BlazBlue Centralfiction", "capsule_231x87.jpg"],
  ["529340", "Victoria 3", "59cd13f0a9b24fe3e1de7d3fb915c60d2193aa58/capsule_231x87.jpg"],
  ["899440", "GOD EATER 3", "capsule_231x87.jpg"],
  ["990080", "Hogwarts Legacy", "4617336bf98ab04289173328838f18303673457f/capsule_231x87.jpg"],
  ["3493540", "Transport Fever 3", "e67abf270c1db285387ef9787e783dcb3dd89823/capsule_231x87.jpg"],
  ["3920610", "FATAL FRAME II: Crimson Butterfly REMAKE", "95aebd7bc790bbc0150b7a366c002a73611a8901/capsule_231x87.jpg"],
  ["1663850", "REPLACED", "dc8b06f173ef6404a646accdb0f5efe3824668ff/capsule_231x87.jpg"],
  ["1912410", "Minecraft Dungeons II", "a189cb1a47d619baeb962ede3362330f81f24e5f/capsule_231x87.jpg"],
  ["1857950", "VEIN", "a069097f0de9f4d47847a76523f22def0d0745f9/capsule_231x87_alt_assets_1.jpg"],
  ["1432860", "Sun Haven", "capsule_231x87.jpg"],
  ["223750", "DCS World Steam Edition", "capsule_231x87.jpg"],
  ["1465360", "SnowRunner", "capsule_231x87.jpg"],
  ["2071280", "Ravenswatch", "7c03b1bafb313fb04331fa735ec4101b2f812286/capsule_231x87.jpg"],
  ["202970", "Call of Duty®: Black Ops II", "capsule_231x87.jpg"],
  ["1551980", "Clive Barker's Hellraiser: Revival", "c8642c8c08272cb8646e851aa464a2e627438d19/capsule_231x87.jpg"],
  ["4189120", "Debauchery & Magic", "c6cb0a1d455e09568e1aac5c0536c3e1c3813d61/capsule_231x87.jpg"],
  ["1721470", "Poppy Playtime", "2d2d1f622b49c8589d67d294e790507715169220/capsule_231x87.jpg"],
  ["2162800", "shapez 2 - Factory", "5cdaa9e8359c7c39de9b96aeba814616c59641cb/capsule_231x87.jpg"],
  ["2524890", "Pixel Gun 3D: PC Edition", "d499397602e9614e6ec081a0cf6e03eb72fa29d4/capsule_231x87.jpg"],
  ["1677310", "In Stars And Time", "capsule_231x87.jpg"],
  ["346010", "Besiege", "c0baf8adef0b0c7221d0dc1a0ea7672554d6fa21/capsule_231x87.jpg"],
  ["2358720", "Black Myth: Wukong", "b7f722ddd5e23503f598586aa3700dd4d827bb2d/capsule_231x87.jpg"],
  ["3552140", "Retro Rewind - Video Store Simulator", "942cdcf14d5185e5f2f8e3999e79ab062b4aad22/capsule_231x87.jpg"],
  ["1868140", "DAVE THE DIVER", "cfdc3d184fb5f3cbf9fff9b25bb1bce6f1baf673/capsule_231x87.jpg"],
  ["1388880", "Doki Doki Literature Club Plus!", "68f86b3672d4c01a0b8bba990f5e9b7ef3c5e937/capsule_231x87.jpg"],
  ["5366290", "ARES: THE IRON VANGUARD", "41b7815640e5833a34ec02aef2ebaa34e676a7e6/capsule_231x87.jpg"],
  ["3280350", "DEATH STRANDING 2: ON THE BEACH", "6e07f61e2585bae97d2406d45666a7ee70543792/capsule_231x87.jpg"],
  ["3905010", "ONE PIECE: Grand Gourmet", "4be1c8be5e3cbbcaa3f7183d5211dfa1c5b29088/capsule_231x87.jpg"],
  ["3285880", "MONOMOON", "f952731af010fbb871ffcccf6a7c5ba56483bd51/capsule_231x87.jpg"],
  ["304240", "Resident Evil", "capsule_231x87.jpg"],
  ["1522160", "Disney Epic Mickey: Rebrushed", "capsule_231x87.jpg"],
  ["1611600", "WARNO", "capsule_231x87.jpg"],
  ["2634950", "Tokyo Xtreme Racer", "26e314a7da5d9af3afbba68efc0ae3e04cce3e36/capsule_231x87.jpg"],
  ["2217000", "Rivals of Aether II", "1f72f39666e53ac54b8bef6bdada94d6198fcd04/capsule_231x87.jpg"],
  ["2114740", "Blasphemous 2", "8dd2839fa91ada15f854a44863776f3436c652c2/capsule_231x87.jpg"],
  ["2057760", "Esoteric Ebb", "0c8f3c4b30a022b6ce816096db0dfd385199226b/capsule_231x87.jpg"],
  ["2835570", "Buckshot Roulette", "capsule_231x87.jpg"],
  ["2475490", "Mouthwashing", "capsule_231x87.jpg"],
  ["1343070", "Call to Arms: Panzer Elite", "09d12e4cf1c4593287ff239af49236bd20fdf820/capsule_231x87.jpg"],
  ["2684630", "Endacopia", "5621eac53b3a30ea19bf9294d34ea1c7a4e95feb/capsule_231x87.jpg"],
  ["368500", "Assassin's Creed® Syndicate", "capsule_231x87.jpg"],
  ["212200", "Mabinogi", "035e3f24cf7e963600b9ea08c2ed7d6d0c52158d/capsule_231x87.jpg"],
  ["3679080", "The Seven Deadly Sins: Origin", "f7ce109f339c8ad6c1f8839313c64806a9edc203/capsule_231x87.jpg"],
  ["5326060", "Deforest a Planet", "a3030b07695de6afa9022cc653f586989efbf024/capsule_231x87.jpg"],
  ["1133870", "Space Engineers 2", "e57219c2ebe77993a11870b3e10c23cacb64dbff/capsule_231x87_alt_assets_4.jpg"],
  ["4294490", "KOTAMON: My Sis Found A Super-Rare Card In Her Cereal Box, So I Became A Garbage Man To Find The Entire Collection And Earn $1,000,000", "40d4e5b73d269b2e5b93202f43d65cf417862697/capsule_231x87.jpg"],
  ["3218230", "ArcheAge Chronicles", "ae498bdbfdf5498ce0f2201779531b8c1043db5b/capsule_231x87.jpg"],
  ["2133760", "Tiny Bookshop", "c4b48e332931007d7e6d295062cac226c40ab7a6/capsule_231x87.jpg"],
  ["3832490", "Antivirus Survivors 2003 Professional", "3f005fe97af74d60d741d22cd930745790b56722/capsule_231x87_alt_assets_0.jpg"],
  ["4200960", "Thief: The Dark Project Remastered", "0ddd4c2678f015941a27165e56d46329add30d2c/capsule_231x87.jpg"],
  ["1782120", "ZERO Sievert", "6dc8b112ee80c42a8c998d7fb77a7e217023582b/capsule_231x87.jpg"],
  ["2623190", "The Elder Scrolls IV: Oblivion Remastered", "4efc3257aabd776d4624da40146fb021d1ef5b38/capsule_231x87.jpg"],
  ["3834090", "YAPYAP", "572e23522fedc8be0b352d3556f0119e1ca077ea/capsule_231x87.jpg"],
  ["2670630", "Supermarket Simulator", "af5b359eff1a63720c22eb691a190501b5568571/capsule_231x87.jpg"],
  ["2168680", "Nuclear Option", "712c0765e3f306ffdfb8d96ae3a624e27c4c57fa/capsule_231x87.jpg"],
  ["1909950", "SUPER ROBOT WARS Y", "6e357840f716e46290edcb90bee69e83735025d6/capsule_231x87.jpg"],
  ["3948120", "Scritchy Scratchy", "3d9dad2f02502bbe5c3d4b1566e5ee250d4a327f/capsule_231x87_alt_assets_0.jpg"],
  ["339340", "Resident Evil 0", "capsule_231x87.jpg"],
  ["2530980", "Tales of Graces f Remastered", "ea4cb2ef65329a3090aebb2095e5fef0539d56d6/capsule_231x87.jpg"],
  ["2646460", "Soulmask", "d3fb1970e1ba3a14625220b18649177fdeb92c66/capsule_231x87.jpg"],
  ["3061570", "Persona5: The Phantom X", "07b0e821002a9f6a2e2fe057de2f8eb860b85087/capsule_231x87.jpg"],
  ["5020310", "Dub Together", "3751706f9d141dc87f2bfe5098d9f9f0170795ee/capsule_231x87.jpg"],
  ["668580", "Atomic Heart", "capsule_231x87.jpg"],
  ["4171850", "Trees Hate You", "920c6484630d673887ccd320fb7d5fd2ab860d8a/capsule_231x87.jpg"],
  ["3293260", "Waterpark Simulator", "4c4ac1ddc5fc695f4a566f2e4d8cd1682233a708/capsule_231x87.jpg"],
  ["2536520", "Diablo II: Resurrected – Infernal Edition", "2a400c5821131f4525919029b03adf1168fdffd3/capsule_231x87.jpg"],
  ["544550", "Stationeers", "capsule_231x87.jpg"],
  ["289650", "Assassin's Creed® Unity", "capsule_231x87.jpg"],
  ["1574820", "Until Then", "capsule_231x87.jpg"],
  ["1158850", "The Great Ace Attorney Chronicles", "capsule_231x87.jpg"],
  ["637090", "BATTLETECH", "capsule_231x87.jpg"],
  ["4678800", "Train Sim World® 7 ", "ca730229ba0764a0963592feab972e2c3b2e5999/capsule_231x87.jpg"],
  ["1158160", "Coral Island", "ea478300bde19d14aefd8a1cf71cb39de6f04150/capsule_231x87_alt_assets_7.jpg"],
  ["2525380", "Tomb Raider IV-VI Remastered", "40a0b53a061a9876030cea88b79e56eebf14aa56/capsule_231x87.jpg"],
  ["2186990", "Fatekeeper", "5362e55b5299afd9a5b9edc084e7f68693e54a3f/capsule_231x87.jpg"],
  ["3199170", "Blood Strike", "f7f59e110f6bcefd4b5856ac41cf5db43690a642/capsule_231x87.jpg"],
  ["728880", "Overcooked! 2", "729e5b5ce6a2c529d104a37baec5bfe555c609e1/capsule_231x87.jpg"],
  ["1569580", "Blue Prince", "4f81a42ebaca088b16d5501914c6885e49f6c411/capsule_231x87.jpg"],
  ["5460910", "Mayday Airways", "5cc25914bf847bca9280caf44619415a50e6bcf0/capsule_231x87.jpg"],
  ["254700", "Resident Evil 4 (2005)", "capsule_231x87.jpg"],
  ["536270", "Ancestors: The Humankind Odyssey", "capsule_231x87.jpg"],
  ["3419080", "The Regreening", "c090e9978e338974e9bc582d5baec022cc66a689/capsule_231x87.jpg"],
  ["2315050", "We Were Here Tomorrow", "29b3686e4899db1ade7338c3cd2665a489647715/capsule_231x87_alt_assets_4.jpg"],
  ["2331020", "Tales of Berseria Remastered", "adb323be9e0e0dddc664cbc6691fd8c5b10b59ec/capsule_231x87.jpg"],
  ["5598710", "Million Layer Gift Simulator", "8c9652fab6860959be5eca15ed4a41a035430936/capsule_231x87.jpg"],
  ["1783560", "The Last Caretaker", "510c957c49f2db52a9965a84a2189e65ca31aa37/capsule_231x87.jpg"],
  ["238960", "Path of Exile", "36db623d3337b00788bc28606d926e2a4fbefab0/capsule_231x87.jpg"],
  ["12200", "Bully: Scholarship Edition", "capsule_231x87.jpg"],
  ["5458210", "How They Built the Pyramids", "f31c9674bd5815072cf534dffb64cad5a1a03456/capsule_231x87.jpg"],
  ["268910", "Cuphead", "capsule_231x87.jpg"],
  ["3314580", "Trash Day", "dcc96a6f2eee6a1f001ef6d00ca5d533d24338e8/capsule_231x87.jpg"],
  ["1481170", "ZEPHON", "2ed920aa54cb8e0329ae2f06d03d1c0d368f6bf1/capsule_231x87.jpg"],
  ["5499680", "Beer Thirty", "fb55540f5fe157fea9c776475be15b7e82185a02/capsule_231x87.jpg"],
  ["1969370", "LEGO® Party!", "3111f3ef942ec1c342f019d26a2f9bae7a00940b/capsule_231x87.jpg"],
  ["588430", "Fallout Shelter", "215588003e8684f96229d5d86dd1e837b3661a8d/capsule_231x87.jpg"],
  ["2350790", "Moonlighter 2: The Endless Vault", "cec652d6a85f26a1db23bd26c5f5e8b2c69c4f6a/capsule_231x87.jpg"],
  ["1206560", "WorldBox - God Simulator", "capsule_231x87.jpg"],
  ["1985810", "Call of Duty®: Black Ops Cold War", "capsule_231x87.jpg"],
  ["2643390", "Star Trek: Voyager - Across the Unknown", "b7ef2f88f477e959dfea8adc8138073320c30250/capsule_231x87_alt_assets_6.jpg"],
  ["860510", "Little Nightmares II", "capsule_231x87.jpg"],
  ["389730", "TEKKEN 7", "capsule_231x87.jpg"],
  ["282140", "SOMA", "c0bc2d011b98cdcd7c4c57f140a604da13014932/capsule_231x87.jpg"],
  ["4411580", "Geareo", "e70a715cf0672034748f9d8a8c9849e7581a3f7a/capsule_231x87.jpg"],
  ["2288630", "Taiko no Tatsujin: Rhythm Festival", "8174dc86b25acc82efb7fb7f1acfcb03536dd33e/capsule_231x87.jpg"],
  ["5019180", "Epic Seven", "bb198e38698a469c0af46e637ce3aebe01f8aca3/capsule_231x87.jpg"],
  ["265550", "Dead Rising 3 Apocalypse Edition", "capsule_231x87.jpg"],
  ["738540", "Tales of Vesperia: Definitive Edition", "capsule_231x87.jpg"],
  ["2385530", "PGA TOUR 2K25", "0da4393a00dc8bbf857cd725fb45814be20546a7/capsule_231x87.jpg"],
  ["3315060", "Ledgerbound", "303ca2d7d99235282b64144fbc533699b99fc478/capsule_231x87.jpg"],
  ["230290", "Universe Sandbox", "f0147deec513179fe638cb6d9e6f52571cecb915/capsule_231x87.jpg"],
  ["4715160", "Finals Week ✍🏻", "afa322d51def66734299bdc72e4394cdc935b5c7/capsule_231x87_alt_assets_1.jpg"],
  ["962130", "Grounded", "capsule_231x87.jpg"],
  ["3681010", "Nioh 3", "19b0758706fefb5c06a6183365fd62dafe2bf914/capsule_231x87.jpg"],
  ["1533390", "Gorilla Tag", "ed1ad82670e4e507ad949632f35915080d42ee90/capsule_231x87.jpg"],
  ["775500", "SCARLET NEXUS", "capsule_231x87.jpg"],
  ["4406280", "the cabin game", "b3f435f29345cfc7a6353c4ca2b35cee7331bd87/capsule_231x87.jpg"],
  ["1282270", "Strinova", "8fc103547e349b6e82bd7688a7b531479a230ebf/capsule_231x87.jpg"],
  ["5167550", "MAR: Millions Are Rising", "48e65b0349e967dba2f0d84cb2f25d9dd905b545/capsule_231x87.jpg"],
  ["704850", "Thief Simulator", "capsule_231x87.jpg"],
  ["1250410", "Microsoft Flight Simulator (2020) 40th Anniversary Edition", "capsule_231x87.jpg"],
  ["5343400", "Car Flipper", "d52033a0b0e27ea19ef32d9dc568bdc04aaf923f/capsule_231x87.jpg"],
  ["2400510", "Dungeons & Degenerate Gamblers", "capsule_231x87.jpg"],
  ["620", "Portal 2", "bd23943dcd0280aa2cdc066e2f86d2185cfd4cce/capsule_231x87.jpg"],
  ["2747330", "Species: Unknown", "bda34030a39cabb49f8a238b3733a1adb02a8d7c/capsule_231x87.jpg"],
  ["371970", "Barony", "dbf26f8eaf1174caa3c266a5194734cdddc4e491/capsule_231x87.jpg"],
  ["1321440", "Cassette Beasts", "capsule_231x87.jpg"]
];
const discoveryIds=new Set(STEAM_START.map(([id])=>id));
for(const g of [...collection,...releases])if(!discoveryIds.has(g.steamAppId))STEAM_START.push([g.steamAppId,g.title,g.art]);
const steamSeeds=STEAM_START.map(([id,name,path])=>({id,name,image:'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/'+id+'/'+path}));
const validId = id => /^[1-9]\d{0,9}$/.test(String(id)) && Number(id)<=4294967295;
const steamState = {
  auth: STEAM_API_KEY?'pending':'not_configured', checked:null, lastSuccess:null,
  since:Math.floor(Date.now()/1000)-86400, after:0, until:0, next:0, codes:new Map(), chartNames:new Map(),
  changed:0, ranks:[], releases:[], popular:[], nextStore:0, nextChart:0,
  prices:new Map(), paused:0
};
function steamText(raw,max=600){
  return String(raw||'').slice(0,16000).replace(/<(?:br\s*\/?|\/li|\/p)>/gi,'\n')
    .replace(/<[^>]*>/g,'').replace(/&(amp|quot|#39|apos|nbsp|lt|gt);/g,(_,s)=>({amp:'&',quot:'"',apos:"'",'#39':"'",nbsp:' ',lt:'<',gt:'>'}[s]))
    .replace(/[ \t]+/g,' ').replace(/\n+/g,'\n').trim().slice(0,max);
}
function steamImage(raw){
  try {const u=new URL(raw);return u.protocol==='https:' && /(^|\.)steamstatic\.com$/i.test(u.hostname)?u.href:'';}catch{return '';}
}
function steamInfo(d){
  return {description:steamText(d.short_description),release:steamText(d.release_date?.date,60),
    developer:steamText(d.developers?.join(', '),160),
    minimum:steamText(d.pc_requirements?.minimum,1600),recommended:steamText(d.pc_requirements?.recommended,1600),
    screenshots:(d.screenshots||[]).slice(0,4).map(s=>({thumb:steamImage(s.path_thumbnail),full:steamImage(s.path_full)})).filter(s=>s.thumb&&s.full)};
}
function steamStatus(){
  const s=steamState;
  return {configured:Boolean(STEAM_API_KEY),webApi:s.auth,lastAttempt:s.checked,lastSuccess:s.lastSuccess,
    signals:s.changed,seedGames:steamSeeds.length,chartEntries:s.ranks.length,newReleases:s.releases.length,library:steamList('all').length};
}
function invalidateSteam(id){
  if(VERIFIED_BY_STEAM_ID.has(id))steamCatalogue.invalidate(id);
  for(const country of Object.keys(PS_LOCALE_MAP)){
    steamState.prices.delete(country+':'+id);
    apiCache.delete('steam-visibility:'+country+':'+id);
    apiCache.delete('steam_single_v8:'+country+':'+id);
  }
}
async function pollSteam(){
  const s=steamState;
  if(!STEAM_API_KEY || Date.now()<s.next)return;
  s.next=Date.now()+900000;
  s.checked=new Date().toISOString();
  if(!s.after)s.until=Math.floor(Date.now()/1000);
  const input={include_games:true,include_dlc:false,include_software:false,include_videos:false,include_hardware:false,
    if_modified_since:s.since,last_appid:s.after,max_results:10000};
  try{
    // Never put a credential in URLs, console messages, browser payloads or redirects.
    const r=await fetch('https://api.steampowered.com/IStoreService/GetAppList/v1/?input_json='+encodeURIComponent(JSON.stringify(input)),
      {headers:{'x-webapi-key':STEAM_API_KEY},redirect:'error'});
    if(!r.ok){s.auth='http_'+r.status;return;}
    const result=(await r.json()).response;
    if(!result || (!Array.isArray(result.apps) && Object.keys(result).length>0 && result.have_more_results!==false)){s.auth='bad_response';return;}
    const apps=result.apps||[];
    const known=new Set([...steamList('all').map(g=>g.id),...VERIFIED_BY_STEAM_ID.keys()]);
    for(const a of apps){
      const id=String(a.appid);
      if(!validId(id))continue;
      if(a.name && !known.has(id) && s.ranks.some(r=>String(r.appid)===id)){
        if(s.chartNames.size>=200)s.chartNames.delete(s.chartNames.keys().next().value);
        s.chartNames.set(id,{id,name:steamText(a.name,180),image:'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/'+id+'/capsule_231x87.jpg'});
        known.add(id);
      }
      if(!known.has(id)||a.price_change_number==null)continue;
      const code=String(a.price_change_number);
      if((s.codes.has(id)&&s.codes.get(id)!==code)||(!s.codes.has(id)&&s.lastSuccess&&Number(a.last_modified)>=s.since)){invalidateSteam(id);s.changed++;}
      s.codes.set(id,code);
    }
    const cursor=Number(result.last_appid||apps.at(-1)?.appid);
    if(result.have_more_results && cursor>s.after){s.after=cursor;s.next=Date.now()+30000;}
    else{s.since=Math.max(s.since,s.until-120);s.after=0;}
    s.auth='ok';s.lastSuccess=new Date().toISOString();
  }catch{s.auth='temporarily_unavailable';}
}
async function steamRows(filter,count){
  const sort=filter==='newreleases'?'&sort_by=Released_DESC':'';
  const r=await fetch('https://store.steampowered.com/search/results/?filter='+filter+'&category1=998'+sort+'&start=0&count='+count+'&cc=US&l=english&infinite=1');
  if(!r.ok)return [];
  const html=(await r.json()).results_html||'';
  const rows=[];
  for(const [card] of html.matchAll(/<a\s[\s\S]*?<\/a>/g)){
    const id=card.match(/data-ds-itemkey="App_(\d+)"/)?.[1];
    if(!validId(id)||/data-ds-descids="[^"]*\b3\b/.test(card))continue;
    const name=steamText(card.match(/<span class="title">([^<]+)<\/span>/)?.[1],180);
    const date=steamText(card.match(/class="search_released[^"]*">([^<]+)</)?.[1],40);
    if(!name||/\b(?:demo|soundtrack|playtest|DLC|season pass)\b/i.test(name))continue;
    if(filter==='newreleases' && (!Number.isFinite(Date.parse(date)) || Date.parse(date)>Date.now()))continue;
    const image=steamImage(card.match(/class="search_capsule"><img src="([^"]+)"/)?.[1]);
    rows.push({id,name,date,image});
  }
  return rows;
}
function refreshSteam(){
  const s=steamState;
  return shared('steam-refresh',async()=>{
    const tasks=[];
    if(Date.now()>=s.nextChart){
      s.nextChart=Date.now()+3600000;
      tasks.push((async()=>{
        const r=await fetch('https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/');
        if(!r.ok)return;
        const ranks=(await r.json())?.response?.ranks;
        if(Array.isArray(ranks)&&ranks.length)s.ranks=ranks.slice(0,100);
      })());
    }
    if(Date.now()>=s.nextStore){
      s.nextStore=Date.now()+3600000;
      tasks.push(steamRows('newreleases',60).then(rows=>{if(rows.length)s.releases=rows;}));
      tasks.push(steamRows('topsellers',100).then(rows=>{if(rows.length)s.popular=rows;}));
    }
    await Promise.allSettled(tasks);
    await pollSteam();
  });
}
function steamList(view){
  return steamDiscoveryRows(view).filter(g=>!['271590','1547000','1546990','1546970'].includes(String(g.id)));
}
function steamDiscoveryRows(view){
  const s=steamState;
  const pool=new Map(steamSeeds.map(g=>[g.id,g]));
  for(const g of [...s.chartNames.values(),...s.popular,...s.releases])pool.set(g.id,g);
  const chart=s.ranks.map(a=>({...pool.get(String(a.appid)),rank:Number(a.rank),peak:Number(a.peak_in_game),
    rise:a.last_week_rank>0?Number(a.last_week_rank)-Number(a.rank):null})).filter(g=>g.id);
  if(view==='played')return chart;
  if(view==='trending')return chart.filter(g=>g.rise>0).sort((a,b)=>b.rise-a.rise);
  if(view==='new')return s.releases;
  const rows=view==='popular'?(s.popular.length?s.popular:steamSeeds.slice(0,100)):Array.from(pool.values());
  return rows;
}
// The price_overview response is empty for both free and region-locked games.
// Check Store visibility separately, in batches. Never infer a zero from missing data.
async function steamVisibility(ids,country) {
  const hits=new Map(),pending=[];
  for(const id of new Set(ids.map(String).filter(validId))){
    const hit=getCached('steam-visibility:'+country+':'+id);
    if(hit)hits.set(id,hit);
    else pending.push(id);
  }
  if(steamState.browsePause>Date.now())return hits;
  const groups=[];
  for(let i=0;i<pending.length;i+=40)groups.push(pending.slice(i,i+40));
  await Promise.all(groups.map(async group=>{
    const key='steam-visibility:'+country+':';
    const result=await shared(key+'group:'+group.join(','),async()=>{
      const r=await globalThis.fetch(browseURL(group,country),{signal:AbortSignal.timeout(4500)});
      if(!r.ok){
        steamState.browsePause=Math.max(steamState.browsePause||0,steamRetryAt(r));
        return [];
      }
      const items=(await r.json())?.response?.store_items;
      if(!Array.isArray(items))return [];
      const out=[];
      for(const item of items){
        const id=String(item?.id);
        if(!group.includes(id)||item.item_type!==0)continue;
        let state;
        if(item.success===15&&item.visible===false)state='unavailable';
        else if(item.success===1&&item.visible===true&&String(item.appid)===id&&item.type===0){
          state=item.is_free===true&&!item.is_free_temporarily?'free':'listed';
        }else continue;
        const entry={state,item,time:new Date().toISOString()};
        setCached(key+id,entry,state==='free'?1800000:600000);
        out.push([id,entry]);
      }
      return out;
    }).catch(()=>[]);
    for(const [id,entry] of result)hits.set(id,entry);
  }));
  return hits;
}
// Catalogue requests share a regional, per-app snapshot. Discovery and
// single batches continue to use the same Steam validation rules.
const steamCatalogue=createSteamCatalogue(VERIFIED_BY_STEAM_ID.keys(),regionalSteamBatch);
function catalogueStatus(stats){
  const now=Date.now();
  return {...stats,
    overviewPausedUntil:steamState.paused>now?new Date(steamState.paused).toISOString():null,
    browsePausedUntil:steamState.browsePause>now?new Date(steamState.browsePause).toISOString():null};
}
async function regionalSteamBatch(ids,country){
  const currency=PS_LOCALE_MAP[country].currency;
  const [prices,visibility]=await Promise.all([
    steamState.paused>Date.now()?{}:
      fetch('https://store.steampowered.com/api/appdetails?appids='+ids.join(',')+'&cc='+country+'&filters=price_overview')
        .then(r=>{
          if(!r.ok)steamState.paused=Math.max(steamState.paused,steamRetryAt(r));
          return r.ok?r.json():{};
        }).catch(()=>({})),
    steamVisibility(ids,country)
  ]);
  const records={};
  for(const id of ids){
    const row=prices?.[id],p=row?.success&&row?.data?.price_overview;
    const meta=visibility.get(id);
    if(meta?.state==='unavailable'){records[id]={success:false,unavailable:true,restriction:steamRestriction(meta.item,id,country,meta.time)};continue;}
    const price=steamPrice(id,meta?.item,p||null,currency);
    const alternative=steamAlternative(id,meta?.item,currency);
    if(!price&&!alternative&&meta?.item?.unlisted===true){
      const restriction=steamRestriction(meta.item,id,country,meta.time);
      if(restriction)records[id]={success:false,unavailable:true,restriction};
    }
    if(price||alternative)records[id]={success:!!price,alternative,free:!!price?.free,
      checked:price?.packageId||price?.free?meta?.time:undefined,data:{price_overview:price}};
    if(alternative)alternative.verifiedAt=meta.time;
  }
  return records;
}

async function steamPrices(rows,country){
  const state=steamState, cache=state.prices, now=Date.now(), currency=PS_LOCALE_MAP[country].currency;
  const pending=rows.map(g=>g.id).filter(id=>!(cache.get(country+':'+id)?.until>now));
  if(pending.length && now>=state.paused){
    await shared('steam-grid:'+country+':'+pending.join(','),async()=>{
      const data=await regionalSteamBatch(pending,country);
      for(const id of pending){
        const rec=data[id],p=rec?.data?.price_overview;
        const ok=!!p;
        const value=ok?{amount:p.final/100,regular:p.initial/100,currency,cut:p.initial?Math.round((1-p.final/p.initial)*100):0,time:rec.checked||new Date(now).toISOString(),type:rec.free?'free_to_play':p.final===0?'giveaway':'paid'}:null;
        if(cache.size>=12000)cache.delete(cache.keys().next().value);
        cache.set(country+':'+id,{until:Math.min(now+(ok?600000:120000),Date.parse(p?.expiresAt)||Infinity),value,alternative:rec?.alternative,unavailable:!!rec?.unavailable});
      }
    }).catch(()=>{});
  }
  return rows.map(g=>{
    const rec=cache.get(country+':'+g.id);
    const fresh=rec?.until>Date.now();
    return {...g,price:fresh?rec.value:null,alternative:fresh?rec.alternative:null,unavailable:!!(fresh&&rec.unavailable)};
  });
}
app.get('/api/steam/discover',async(req,res)=>{
  try{
    const country=String(req.query.country||DEFAULT_COUNTRY).toUpperCase();
    const view=String(req.query.view||'all');
    if(!['all','played','trending','popular','new','rotation'].includes(view))return res.sendStatus(400);
    const warm=refreshSteam();
    if(view!=='all'&&view!=='rotation'&&!steamList(view).length)await Promise.race([warm,new Promise(r=>setTimeout(r,1500))]);
    const q=String(req.query.q||'').trim().toLowerCase();
    const list=(view==='rotation'?steamSeeds:steamList(view)).filter(g=>!q || g.name.toLowerCase().includes(q) || (String(g.id)==='3240220' && ['gta 5','gta v','gta5','gtav','gta 5 enhanced','gta v enhanced','grand theft auto 5'].includes(q)));
    const size=view==='rotation'?40:24;
    const pages=Math.max(1,Math.ceil(list.length/size));
    const page=Math.min(pages,Math.max(1,parseInt(req.query.page,10)||1));
    const rows=list.slice((page-1)*size,page*size);
    const items=await steamPrices(rows,country);
    res.json({country,view,total:list.length,page,pages,items});
  }catch{res.status(503).json({error:'Steam discovery unavailable'});}
});

app.get('/api/health', (req, res) => {
  refreshSteam().catch(()=>{});
  res.json({
    ok: true,
    service: 'GamePulse Unified Backend',
    buildVersion: BUILD_VERSION,
    defaultCountry: DEFAULT_COUNTRY,
    steamConfigured:Boolean(STEAM_API_KEY),
    steam: {...steamStatus(),catalogue:catalogueStatus(steamCatalogue.snapshot(DEFAULT_COUNTRY).stats)},
    epic:{seedGames:epicSeeds.length,regionalPrices:getCached('epic-offers13:'+DEFAULT_COUNTRY)?.length||0,
      backupMatches:epicMatchCounts(DEFAULT_COUNTRY),
      lastRequest:epicStore.diagnostics(DEFAULT_COUNTRY),directTargets:epicEntries.length,directPrices:epicEntries.filter(e=>epicStore.get(DEFAULT_COUNTRY,e.slug)).length},
    itadConfigured: Boolean(ITAD_API_KEY),
    physicalLiveConfigured: Boolean(SERPAPI_KEY),
    verifiedRegistryCount: VERIFIED_PRODUCT_REGISTRY.length,
    regionalRefresh:Object.fromEntries([...xboxMarkets].map(([c,state])=>[c,{xbox:xboxSnapshot(c).length,xboxLoading:!!state.loading,xboxBatchErrors:state.errors,playStation:psRound.get(c)?.prices.size||0,playStationLoading:!!psRound.get(c)?.busy}])),
    additionalMappings:{xbox:expansion.filter(e=>e.xboxBigId).length,playstation:expansion.filter(g=>g.stores.includes('ps')).length},
    learnedPsMappingsCount: Object.keys(learnedPsMappings).length,
    timestamp: new Date().toISOString(),
  });
});

// =====================================================================
// 2. REAL-TIME STEAM BATCH & SINGLE GAME PRICING (Valve Official API)
// =====================================================================
app.get('/api/steam/batch', async (req, res) => {
  try {
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    const appids = String(req.query.appids || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^\d+$/.test(s))
      .slice(0, 45);

    if (!appids.length) return res.json({ country, prices: {} });

    const cacheKey = `steam_batch_v8:${country}:${appids.sort().join(',')}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const json=await regionalSteamBatch(appids,country);
    const nowIso = new Date().toISOString();
    const prices = {};
    for (const id of appids) {
      const node = json?.[id];
      const po = node?.success ? node?.data?.price_overview : null;
      if (po && typeof po.final === 'number' && po.final >= 0) {
        const finalPrice = +(po.final / 100).toFixed(2);
        const initialPrice = +(po.initial / 100).toFixed(2);
        const bounds = validatePriceBounds(finalPrice, po.currency, null);
        if (!bounds.ok || po.currency!==PS_LOCALE_MAP[country].currency) continue;

        prices[id] = {
          productId: String(id),
          priceType: node.free?'free_to_play':po.final===0?'giveaway':po.discount_percent?'discounted':'standard',
          price: finalPrice,
          regular: initialPrice || finalPrice,
          cut: po.discount_percent || 0,
          currency: po.currency,
          url: `https://store.steampowered.com/app/${id}/`,
          verified: true,
          liveDirect: true,
          verifiedAt: node.checked||nowIso,expiresAt:po.expiresAt,packageId:po.packageId,
        };
      }
    }

    const payload = { country, count: Object.keys(prices).length, prices, verifiedAt: nowIso };
    setCached(cacheKey, payload, 5 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: 'Price service unavailable' });
  }
});

app.get('/api/game/:appId', async (req, res) => {
  try {
    const requestedId = String(req.params.appId || '').trim();
    const appId=requestedId==='271590'?'3240220':requestedId;
    if (!validId(appId)) return res.status(400).json({ error: 'Invalid Steam appId' });
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();

    const cacheKey = `steam_single_v8:${country}:${appId}`;
    const cached = getCached(cacheKey);
    if (cached && (!cached.expiresAt||Date.parse(cached.expiresAt)>Date.now()))return res.json(cached);

    const result=await shared('details:'+cacheKey,async()=>{
    const [detailsRes, playersRes, visibility] = await Promise.all([
      fetch(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=${encodeURIComponent(country)}&l=english`),
      fetch(`https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=${appId}`).catch(() => null),
      steamVisibility([appId],country),
    ]);

    if (!detailsRes.ok) throw new Error(`Steam details ${detailsRes.status}`);
    const detailsJson = await detailsRes.json();
    const gameData = detailsJson?.[appId]?.success ? detailsJson[appId].data : null;
    if(appId==='3240220'&&gameData?.name!=='Grand Theft Auto V Enhanced')return null;
    if (!gameData || gameData.type!=='game' || String(gameData.steam_appid)!==appId) return null;

    const currency=PS_LOCALE_MAP[country].currency;
    const meta=visibility.get(appId);
    const po=steamPrice(appId,meta?.item,gameData.price_overview,currency);
    const alternative=steamAlternative(appId,meta?.item,currency);
    if(alternative)alternative.verifiedAt=meta.time;
    const isFree=!!po?.free;
    const restriction=!po&&!alternative?steamRestriction(meta?.item,appId,country,meta?.time):undefined;
    const priceAmt=isFree?0:po?po.final/100:null;
    const regularAmt=isFree?0:po?po.initial/100:null;
    const pos=steamSeeds.findIndex(g=>g.id===appId);
    let currentPlayers = 0;
    if (playersRes && playersRes.ok) {
      const pJson = await playersRes.json().catch(()=>null);
      currentPlayers = pJson?.response?.player_count || 0;
    }

    const nowIso = new Date().toISOString();
    const payload = {
      appId,
      productId: appId,
      title: gameData.name,
      image: steamImage(gameData.header_image),
      info:steamInfo(gameData),
      historyPage:pos<0?null:1+Math.floor(pos/40),
      isFree,alternative,expiresAt:po?.expiresAt,packageId:po?.packageId,
      verified: priceAmt !== null,
      liveDirect: priceAmt !== null,
      country,steamRestriction:restriction,
      priceStatus: priceAmt !== null ? 'live' : restriction?.reason || 'unavailable',
      price: priceAmt !== null ? { amount: priceAmt, currency } : null,
      regular: regularAmt !== null ? { amount: regularAmt, currency } : null,
      cut: po?.discount_percent || 0,
      currentPlayers,
      url: `https://store.steampowered.com/app/${appId}/`,
      verifiedAt: po?.packageId||po?.free?meta.time:nowIso,
      fetchedAt: nowIso,
    };

    setCached(cacheKey, payload, 5 * 60 * 1000);
    return payload;
    });
    if(!result){
      const info=(await steamVisibility([appId],country)).get(appId);
      const restriction=steamRestriction(info?.item,appId,country,info?.time);
      if(info?.state==='unavailable'||restriction)return res.json({appId,country,
        title:info.item?.name||steamList('all').find(g=>g.id===appId)?.name||'Steam game',
        verified:false,unavailable:true,priceStatus:restriction?.reason||'unavailable',steamRestriction:restriction});
      return res.status(404).json({error:'Steam game not found'});
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: 'Price service unavailable' });
  }
});

app.get('/api/steam/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    if (!q) return res.status(400).json({ error: 'Missing query parameter q' });

    const cacheKey = `steam_search_v8:${country}:${q.toLowerCase()}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const searchRes = await fetch(
      `https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(q)}&l=english&cc=${encodeURIComponent(country)}`
    );
    if (!searchRes.ok) throw new Error(`Steam search ${searchRes.status}`);
    const sJson = await searchRes.json();

    const nowIso = new Date().toISOString();
    const results = (sJson.items || [])
      .filter((it) => validId(it.id) && String(it.id)!=='271590' && it.type === 'app' && classifyBaseGameTitleMatch(it.name, '').ok)
      .slice(0, 12)
      .map((it) => {
        const hasPrice = it.price?.currency===PS_LOCALE_MAP[country].currency && Number.isFinite(it.price.final) && it.price.final>=0;
        return {
          appId: String(it.id),
          title: it.name,
          image: it.tiny_image || `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${it.id}/header.jpg`,
          hasPrice,
          price: hasPrice ? +(it.price.final / 100).toFixed(2) : null,
          regular: hasPrice ? +(it.price.initial / 100).toFixed(2) : null,
          currency: it.price?.currency || (country === 'IN' ? 'INR' : 'USD'),
          url: `https://store.steampowered.com/app/${it.id}/`,
          verified: hasPrice,
          verifiedAt: nowIso,
        };
      });

    const payload = { query: q, country, results };
    setCached(cacheKey, payload, 10 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: 'Price service unavailable' });
  }
});

// =====================================================================
// 3. REAL-TIME REGIONAL EPIC GAMES PRICING BY TITLE (ITAD v2 - Base Game Verified)
// =====================================================================
// Storefront snapshot contains identities and artwork only. Never ship frozen prices.
const epicSeeds=[
["Sanitarium Enhanced","sanitarium-enhanced-b7d8b7","spt-assets/fa1b35494f0342eb81e5c035a8c9c26c/sanitarium-enhanced-1mabk.jpg","2026-12-16",false],["OVERSPRAY","overspray-9c0976","spt-assets/52099cc622da4900a2945a54d2736363/overspray-199r0.jpg","2026-12-16",true],["OGRADAPO","ogradapo-c75901","spt-assets/3638b3d8657a44d1b8450a54d6c48175/ogradapo-1gzmq.jpg","2026-12-16",false],["Atomic Test Range","atomic-test-range-aaeb65","spt-assets/b600a47283a44b318e67f692e628b95c/atomic-test-range-1y80j.png","2026-12-16",false],["ROTOR HEIST","rotor-heist-417289","spt-assets/bd91de3bfe004227bef3eebfd3141167/rotor-heist-kqbk8.jpeg","2026-12-16",false],["Christmas Home Defense","christmas-home-defense-ae3ef0","spt-assets/ff09f88d842a41c98c60970d283abfa5/christmas-home-defense-nwk2s.jpg","2026-12-02",false],["The Legend of Dark Witch","the-legend-of-dark-witch-8fae2d","spt-assets/14da9a452fd34849bc3c1666fc298711/the-legend-of-dark-witch-1r8sx.jpg","2026-12-01",false],["Volleyball Coach Simulator 2027","volleyball-coach-simulator-2027-09203f","spt-assets/6072d34178e448dfb57da635ccd43c89/volleyball-coach-simulator-2027-qlvcc.png","2026-11-20",false],["Northfall","northfall-5583b1","spt-assets/48c8cf211f8f4f4a8f9e2f22b48e4c68/northfall-djn6a.jpg","2026-11-20",false],["Robot Mil","robot-mil-6da682","spt-assets/2f27108b250c4518b227e63c96f2305d/robot-mil-1wuc4.png","2026-11-02",false],["Alp Muhafız : Orkan","alp-muhafiz-orkan-3e4c0e","spt-assets/8524865c05a341fb836aeef0b7985d94/alp-muhafiz--orkan-y2217.jpg","2026-10-19",false],["Nightfare","nightfare-aedef6","spt-assets/4ffa380c8465466ea2c08f72478bb958/nightfare-1uocw.jpg","2026-10-19",false],["Gladiator Battles","gladiator-battles-3b74f4","spt-assets/675b25959a5c4e5e9be8e015aaedbf5b/gladiator-battles-sjlw4.jpg","2026-10-19",true],["Oh Deer","oh-deer-cde499","spt-assets/a636ae3fef144fbcb8cea333a3761970/oh-deer-86i9e.png","2026-10-19",false],["Warding Witches","warding-witches-7299ea","spt-assets/a0a497b142b248659f51e53a8ae62a57/warding-witches-1f6y4.jpg","2026-10-19",false],["Bendy and the Dark Revival","bendy-and-the-dark-revival-19243d","spt-assets/85703a17263842fe952c5c056ef717fe/bendy-and-the-dark-revival-18a7g.jpg","2026-10-19",false],["Build Survivors","build-survivors-e9b0ed","spt-assets/ee449d314d914602a80aca36dc15d9e7/build-survivors-tq1k4.jpg","2026-10-18",false],["Truco Time","truco-time-4822ba","spt-assets/813460b491a144498b95519bf4c057df/truco-time-1l98g.jpg","2026-10-18",false],["War Of The Twelve","war-of-the-twelve-682637","spt-assets/d1941f5c07f940dfafd84d180a05f8c4/war-of-the-twelve-1vkjb.jpg","2026-10-18",false],["Wenjian","wenjian-d24bc8","spt-assets/d6a431c44d5b44bdacb624e8512bf381/wenjian-jv0af.jpg","2026-10-18",false],["Get the Achievement","get-the-achievement-33473d","spt-assets/f63b5816d46d4a408a9da5a703cc78d2/get-the-achievement-1qtas.jpg","2026-10-17",false],["Hidden Cats in Spooky Town","hidden-cats-in-spooky-town-b2ceec","spt-assets/d4781c3e030d4111b315c342670324f6/hidden-cats-in-spooky-town-1ijto.png","2026-10-17",false],["Chess Online: Grandmaster's Table","chess-online-grandmasters-table-11ed36","spt-assets/1d79310034d345a3b1c75e01a25662d4/chess-online-grandmasters-table-1s2xj.jpg","2026-10-17",false],["Beyond These Stars","beyond-these-stars-a5b977","spt-assets/0cc0f700eccd4274b9c7c7fccc2676d4/beyond-these-stars-1tsih.png","2026-10-16",false],["Wildacre: Farm Life Simulator","wildacre-farm-life-simulator-513476","spt-assets/ba4b2048bec34194a52a06778cc515ba/wildacre-farm-life-simulator-1lkjc.jpg","2026-10-16",false],["Parking Tycoon: Business Simulator","parking-tycoon-business-simulator-c72510","spt-assets/b06d685278f146ca84ecd7e999ce70c0/parking-tycoon-business-simulator-130x8.jpg","2026-10-16",false],["SUPERVERSE","superverse-68a7b1","spt-assets/4c4baa1b1cda45939cea048641ea91b9/superverse-8etzx.jpg","2026-10-16",false],["Tank Brigade","tank-brigade-345242","spt-assets/1a9a923d534c47e8834dc71819d904b9/tank-brigade-1ldvi.png","2026-10-02",false],["Hotel Renovator Simulator","hotel-renovator-simulator-92cda7","spt-assets/867f6cb106ee4669b15f9560dd17e1c3/hotel-renovator-simulator-kacut.jpg","2026-10-02",false],["Megastore Chaos","megastore-chaos-e33376","spt-assets/d13b217e73ac4cb79493474d0f73c0e5/megastore-chaos-1opwr.jpg","2026-10-02",false],["Mini Heroes: Squad Online","mini-heroes-squad-online-a615e3","spt-assets/b09e5d86fbf9452d897ec3670c1b7045/mini-heroes-squad-online-11id4.png","2026-10-02",false],["Hidden Objects - Items Find","hidden-objects-items-find-f72425","spt-assets/00f93fc2dc374c1b9de02933b9218454/hidden-objects--items-find-3yj66.png","2026-10-02",true],["BACKROOMS: DEAD RUSH","backrooms-dead-rush-c3c31a","spt-assets/f19a234a31004c038a9060c4402f2bb2/backrooms-dead-rush-7m3oz.jpg","2026-10-01",false],["AeroBloom","aerobloom-11f323","spt-assets/8c81c80e1d5b44b9917baec5002e43b3/aerobloom-1ywug.png","2026-10-01",false],["Legion Hunters","legion-hunters-81dd19","spt-assets/b6298bf8752748ebba2ec553f133ae3b/legion-hunters-p4eeq.jpg","2026-10-01",true],["Comet's Wayfaring Odyssey","comets-wayfaring-odyssey-ada3f6","spt-assets/3da4fa0c98cb4b8abd7d199e6440341d/mtl--23_24--comet-74t3x.jpg","2026-10-01",true],["L Wars: Chi Town","l-wars-chi-town-04d8e9","spt-assets/d40e28d9906f4a599c98a451bea9e3de/l-wars-chi-town-8fwrp.jpg","2026-10-01",false],["Falling in love with stockings 6","falling-in-love-with-stockings-6-ce4c29","spt-assets/3decf22fbe7f4853afd7410d821b6069/falling-in-love-with-stockings-6-1g9dn.png","2026-10-01",false],["Mad Valley","mad-valley-85bfbc","spt-assets/8c479682e5514fb896adb25ba46f6dce/mad-valley-1223q.png","2026-10-01",false],["RGB","rgb-0196fa","spt-assets/80be7f8925364458a2f3639b695b2278/rgb-bns1h.jpg","2026-10-01",true],["ModnyVR : Slit Lamp Simulator","modnyvr-slit-lamp-simulator-493a66","spt-assets/742a130f102e45ccb2630fcf3b07378a/slit-lamp-simulation-km9vq.jpg","2026-09-30",true],["City in Motion: Beach City","city-in-motion-beach-city-2414c2","spt-assets/e1c6ef7ad48d4da095e75168c8e68d0b/city-in-motion-beach-city-m2gnq.jpg","2026-09-30",false],["Alchemess: Tidy Up Your Potion Shop!","alchemess-tidy-up-your-potion-shop-ad4ae5","spt-assets/d80200eeb3b240caadc1b950281850ec/alchemess-ukks.jpg","2026-09-30",false],["Memory Wastes","memory-wastes-664d06","spt-assets/340c05c3f4f04c1e94a3f56e19da206b/memory-wastes-d2emz.png","2026-09-29",true],["Backrooms: The Forest","backrooms-the-forest-33b4ca","spt-assets/dcbfda1cab604edba47c576532ce53b3/backrooms-the-forest-i2ln9.jpg","2026-09-29",false],["Divergence: Fracture","divergence-fracture-4e90ad","spt-assets/d38333375f1d4ba1a7a3272f57e31aa6/divergence-fracture-ict4p.png","2026-09-29",false],["Transport Fever 3","transport-fever-3-55b752","spt-assets/d215d60fcd6b4d448d0357c62d5b18f6/transport-fever-3-5eef6.jpg","2026-09-29",false],["Blades & Battles","blades-and-battles-674960","spt-assets/1df57cb9eeef4e478eec2285b68f1825/blades-and-battles-1qzds.jpg","2026-09-29",false],["The Devil is in the Details","the-devil-is-in-the-details-0079a4","spt-assets/4cc4d920f4f64fd49d3b4517a2351cb2/the-devil-is-in-the-details-12n26.png","2026-09-27",false],["Lamp Clicker","lamp-clicker-343c83","spt-assets/c187aa27751440449769b073b1d4a1fe/lamp-clicker-155go.png","2026-09-25",false],["Cozy Home Unpacking","cozy-home-unpacking-c25abb","spt-assets/7be1c73308634b669a84f0ce9869b9bf/cozy-home-unpacking-zbail.jpg","2026-09-25",false],["Border Police: Contraband Simulator 2026","border-police-contraband-simulator-2026-df5a54","spt-assets/743b780e83334578994021e633655e03/border-police-contraband-simulator-2026-1qzw7.jpg","2026-09-25",false],["Motel Renovator Simulator","motel-renovator-simulator-460059","spt-assets/aa7ca7d67f9d46759e0f48b4e003e56c/motel-renovator-simulator-1b01t.jpg","2026-09-25",false],["Bunny Battle","bunny-battle-f5b097","spt-assets/7d7422392388460f857857f3ffd64d5c/bunny-battle-1kmjr.jpg","2026-09-24",false],["Island Survival: Craft, Build, Grow","island-survival-craft-build-grow-78ec56","spt-assets/c77c741a5ba646a9bf3312b3f3cc2bde/island-survival-craft--build--grow-7y910.jpg","2026-09-24",false],["Alien Breed 35th Anniversary Collection","alien-breed-35th-anniversary-collection-72bf03","spt-assets/6062a14904144097ae49638795ce363b/alien-breed-35th-anniversary-collection-4lwco.png","2026-09-24",false],["Monastery: Ora et Labora","monastery-ora-et-labora-12fabc","spt-assets/f685eea394614419b0d55b5c306b9e54/monastery-ora-et-labora-ob29m.jpg","2026-09-24",false],["Garfield - Escape from Monday","garfield-escape-from-monday-6c1ae6","spt-assets/c93353785a8c475aa3692977c3e55079/garfield--escape-from-monday-vjg2w.png","2026-09-24",false],["The Trolley Solution","the-trolley-solution-7de8dc","spt-assets/17a6c558e198431b9efdd4eaadf40154/the-trolley-solution-1qj06.png","2026-09-24",false],["SILENT HILL: Townfall","silent-hill-townfall-0cb037","spt-assets/b07497342cce4445b2edf95f5866f2da/silent-hill-townfall-1253f.jpg","2026-09-24",false],["Qliphah in Providence's Shadow","qliphah-in-providences-shadow-071c69","spt-assets/565fb675fdd84855913b84064bf6a826/qliphah-in-providences-shadow-1lgu2.jpg","2026-09-24",false],["Love all my girls","love-all-my-girls-947b4a","spt-assets/7cff41ff9b6f42a982f7fdde67192ec1/love-all-my-girls-w2fm4.jpg","2026-09-24",false],["Graveyard Keeper 2","graveyard-keeper-2-b84f81","spt-assets/c8d30f386a45452f9da7dff2998b13b9/graveyard-keeper-2-5pne0.png","2026-09-23",false],["Goddess Must Survive!","goddess-must-survive-3ef4ab","spt-assets/4e320ae6e0b541c0b765cf6297422079/goddess-must-survive-1is4e.jpg","2026-09-23",false],["Bus Simulator 27","bus-simulator-27-b34229","spt-assets/3dd7f78a11164e2ea99bf7138dbfc5b7/bus-simulator-27-1n7de.jpg","2026-09-08",false],["SPRAWL zero","sprawl-zero-5c59fd","spt-assets/fc50a683d0d0489abf7581c97a42477c/sprawl-zero-1nxfb.jpg","2026-09-08",false],["Service Please","service-please-085171","spt-assets/d107c73bcdca45da8e1f5db8c3d391d5/service-please-xiw6f.png","2026-09-07",false],["Port of Jumanah","port-of-jumanah-71598d","spt-assets/e27625858985406d90c5b4dcc28364b1/port-of-jumanah-2qrns.png","2026-09-07",false],["Curse of Pirates","curse-of-pirates-a2fa1f","spt-assets/e4d4358a6ec34d7586107814d9af6250/curse-of-pirates-1dpzo.jpg","2026-09-07",false],["Outworld Station","outworld-station-9dfad0","spt-assets/5c5eeaba1a444b48a90123c1792ec576/outworld-station-11y0a.png","2026-09-07",false],["Plaguetrix","plaguetrix-3a484f","spt-assets/333b9ca94d06492180c0ee0b1a1466a5/plaguetrix-1m46w.png","2026-09-07",false],["Onimusha: Way of the Sword","onimusha-way-of-the-sword-3c2acc","spt-assets/9df6866227c144dfb0605b07e1d1ef31/project-sl-1bo3i.png","2026-09-04",false],["BrokenLore: DON'T WATCH","brokenlore-dont-watch-25212a","spt-assets/b2e0d3bb68d447e3bce3967df47c6f27/brokenlore-dont-watch-1nf2f.png","2026-09-03",false],["TETWORD","tetword-3b58f4","spt-assets/3b9928001d2446538ac524ce6d24a8fb/tetword-113o4.jpg","2026-09-03",false],["Bulldozer: Clear The Way","bulldozer-clear-the-way-6c539c","spt-assets/fb76ab853496456bb0525be2c9a326ce/bulldozer-clear-the-way-lni5j.png","2026-09-03",false],["Alone With You","alone-with-you-028a15","spt-assets/04b7a1d78c904065b5c24f9e7816c99a/alone-with-you-cllc3.png","2026-09-03",false],["Liminal Shroud","liminal-shroud-061cae","spt-assets/095ad7a1332e4dd1b89e6a2cf8684b30/liminal-shroud-431bp.jpg","2026-09-03",false],["Marsupilami 2 - Salsa Palombia","marsupilami-2-salsa-palombia-93afbe","spt-assets/eea130eb51a44564ba7718904aaed703/marsupilami-2-salsa-palombia-18yoo.jpg","2026-09-03",false],["Etheria: Restart","etheria-restart-f7966c","spt-assets/2fbe07b671494950b3dfb629fa280c58/etheria-restart-cjdgp.jpg","2026-09-03",true],["I Transmigrated to Another World to Become the Overlord","i-transmigrated-to-another-world-to-become-the-overlord-5bf1e0","spt-assets/17d2697b8a494e209a62d0a658dc674d/i-transmigrated-to-another-world-to-become-the-overlord-1tylp.png","2026-09-03",false],["The Beauty and the CEO","the-beauty-and-the-ceo-c8a26b","spt-assets/f0a9745ed8cc409f87437f758dc54114/the-beauty-and-the-ceo-1w3xy.png","2026-09-02",false],["Crimson Moon","crimson-moon-b329bd","spt-assets/2981c4d9b8d446868537c6c92a1884fb/crimson-moon-1ubpc.jpg","2026-09-01",false],["Just a Stupid Room","just-a-stupid-room-41b5ec","spt-assets/a87cf1e1ad4047349216511b471a2e3f/just-a-stupid-room-hhcgw.png","2026-09-01",false],["SPORTAL","sportal-37d722","spt-assets/9c36402fe2a04cf4b0d674d6a3b33f1a/sportal-kga3f.png","2026-09-01",false],["Habitus","habitus-c4dbc6","spt-assets/93f4dd47e8fb43a8b22d0caf84655a38/habitus-ibien.png","2026-08-31",false],["Breathedge 2","breathedge-2-4ac6e3","spt-assets/e6f95ff1e07f4b619f86c1dbeb1b1eb9/breathedge-2-19psr.jpg","2026-08-31",false],["Remnants of Eden","remnants-of-eden-fb040e","spt-assets/537693004b4b4253ad72290801749ac1/remnants-of-eden-mugvy.jpg","2026-08-31",false],["PropHuntFPS","prophuntfps-5bd1a0","spt-assets/29e8ca8c34de49e3ac64bdb043982082/prophuntfps-1b1o7.png","2026-08-31",true],["Our Free World","our-free-world-b9c07b","spt-assets/9db4b49a7a0f41f7a071c8d2ccd3c214/our-free-world-1yfci.png","2026-08-31",false],["Zoomy VS Boomies","zoomyvsboomies-e94e3d","spt-assets/5a9f2f49d4a044c7b3808b63c2ddc65b/zoomyvsboomies-1c2pr.jpg","2026-08-30",true],["BLACK STACK","black-stack-2d609a","spt-assets/962f7e6b46924d6483cb8c67f58eaaad/black-stack-b6lop.jpg","2026-08-30",false],["Ever Magic","evermagic-85867b","spt-assets/291f897ff3cd478ca1c494f3bf056a37/evermagic-1pciu.jpg","2026-08-28",true],["Tales From The Arcade: Fartmania","tales-from-the-arcade-fartmania-206a38","spt-assets/f509a61ff8b44d1e8424ff31b33d5cd8/tales-from-the-arcade-fartmania-tfljc.png","2026-08-28",false],["Knockout Carnival","knockout-carnival-2629ed","spt-assets/cda1201742554b32a51fd5db1fd2966f/knockout-carnival-1nrvk.jpg","2026-08-28",true],["Resonance: A Plague Tale Legacy","resonance-a-plague-tale-legacy-d3f169","spt-assets/4e573b1b397348d385d12ddc640fc894/resonance-a-plague-tale-legacy-2trkv.jpg","2026-08-27",false],["The Immortal John Triptych","the-immortal-john-triptych-6b2816","spt-assets/3cdce61245c84fa2bda18994e1c72f56/the-immortal-john-triptych-zofva.png","2026-08-27",false],["Rival Stars Horse Racing: Desktop Edition","rival-stars-horse-racing-dd09de","spt-assets/3355791f5b4740618adac242cf0dd46c/rival-stars-horse-racing-scu1x.jpg","2026-08-27",false],["STAR WARS Zero Company™","star-wars-zero-company-21b5c6","spt-assets/fa7bfca1064e461faddcabc2805511a8/star-wars-zero-company-130lj.jpg","2026-08-27",false],["BURIED STARS","buried-stars-d7c88c","spt-assets/e2dc55c2709641a18fc37ef7ce32cfdd/buried-stars-1j9of.jpg","2026-08-26",false],["1666: Amsterdam","1666-amsterdam-c057d4","spt-assets/71c9292d3d6d42479ae09e5ac033e169/1666-amsterdam-1dk38.jpg","2026-08-25",false],["Lavabomb","lavabomb-cd9a84","spt-assets/a1682da6b45a491ca2798fe197640007/lavabomb-1wbxo.png","2026-08-25",true],["Dispatch","dispatch-76e550","spt-assets/50e956c439ca454ca17efefdf49fdbae/dispatch-1t63v.png","2026-08-25",false],["Aliens: Fireteam Elite 2","aliens-fireteam-elite-2-0363fe","spt-assets/bd359bff0f074a22a8a7e365393a9902/aliens-fireteam-elite-2-1jiqq.jpg","2026-08-25",false],["Black Flower","black-flower-626624","spt-assets/485db0ec1ca644858d439350115db8af/black-flower-to3qy.jpg","2026-08-25",false],["Ariokan™","ariokan-536e54","spt-assets/643caff541bf470fad6f0bfb86118e80/ariokan-a8177.png","2026-08-05",false],["HellSlave II","hellslave-ii-judgment-of-the-archon-850bd8","spt-assets/ec4d3550931a4b848b6b658f3c1899db/hellslave-ii-judgment-of-the-archon-thi4q.jpg","2026-08-04",false],["Summa Grande","summagrande-2d9d34","spt-assets/9d482e6597e94176aede40073d3bd922/summagrande-e8g6l.jpg","2026-08-04",false],["Korovany: A Dzhva-Year Dream","korovany-a-dzhva-year-dream-54f863","spt-assets/b0cdf5cd339846a1b8783078161e268d/korovany-a-dzhva-year-dream-pf33w.jpg","2026-08-03",false],["Corsair Cove","corsair-cove-35fa64","spt-assets/cbcc1a927b304d3583c824f2bf018a11/corsair-cove-1sqhk.jpg","2026-07-31",false],["Become Emperor! My Trillion Beauties Planet Empire","become-emperor-my-trillion-beauties-planet-empire-956508","spt-assets/ef596b324ce842a8ad1d11eff87742d0/become-emperor-my-trillion-beauties-planet-empire-e3fc9.jpg","2026-07-31",false],["PAW Patrol™: Dino World","paw-patrol-dinoworld-e6fc72","spt-assets/ac318b1f22af4b7c86a44dc54f70f120/paw-patrol-dinoworld-1u25r.jpg","2026-07-31",false],["Boring Car Stories - Maghrebine","boring-car-stories-maghrebine-2ed30e","spt-assets/a09ce4c99f8d48a3ae983fcc72adefb6/boring-car-stories--maghrebine-1n840.jpg","2026-07-30",false],["WARSHIFT 2","warshift-2-f47eb8","spt-assets/1d54151e270142b19ae42c9a46d411f0/warshift-2-17lzi.jpg","2026-07-30",false],["3D Escape Room: Detective Story","3d-escape-room-detective-story-bc71e9","spt-assets/72137d51922f4b1e8a4dbc55f1e3cce7/3d-escape-room-detective-story-10qfa.jpg","2026-07-30",false],["Fresh Tracks","fresh-tracks-c6e3e2","spt-assets/608862b6276c4e47b7b0edbe0baf4d9b/fresh-tracks-o9ka7.png","2026-07-30",false],["Mechaconda","mechaconda-1aca93","spt-assets/babc8641632646b898955ec5b1d85103/mechaconda-10ioz.jpg","2026-07-30",false],["Sol Cesto","sol-cesto-e9b803","spt-assets/30d70e74bab1498686aba69969a6c19e/sol-cesto-1ara2.png","2026-07-30",false],["ShapeHero Factory","shapehero-factory-4fd36e","spt-assets/e0f653ad92324783adcf8c8497dbaaef/shapehero-factory-6xkh7.jpg","2026-07-30",false],["Crouching Tiger Hidden Hanafuda","crouching-tiger-hidden-hanafuda-4e1f4b","spt-assets/9215462fec9b4781b25931a862a7176d/crouching-tiger-hidden-hanafuda-cdbma.png","2026-07-30",false],["Doctor Ximen Qing HD","doctor-ximen-qing-hd-28e2e2","spt-assets/268d86f2b5f34b4bb28134b8b535a547/doctor-ximen-qing-hd-pljk0.jpeg","2026-07-30",false],["Bunnyhop","bunnyhop-a179fb","spt-assets/e28462dbf32e4750b6e0682e49435c2c/bunnyhop-1gna7.jpg","2026-07-29",false],["Victor Space Program","victor-space-program-18fb6b","spt-assets/9d21dbda27a447449a0209c23705a265/victor-space-program-1agdw.png","2026-07-28",false],["Afterdepth","afterdepth-c5dc7a","spt-assets/3d2c0251eb374ef0996ce6005a4923ac/afterdepth-6gjuz.png","2026-07-27",false],["Aisle Survive","aisle-survive-ca7997","spt-assets/5a4883d249b64aa2b78649bf8af65148/aisle-survive-29k4n.jpg","2026-07-27",false],["Sintopia","sintopia-d3ac8c","spt-assets/c1b019f374634b0dbaf2343eb468525b/sintopia-1ksqw.jpg","2026-07-27",false],["Contain","contain-53f007","spt-assets/668d134d6c60416897758ef16af8a65f/contain-qyapr.jpg","2026-07-27",false],["Pulse Hunter Matrix","pulse-hunter-matrix-83873e","spt-assets/304d8859fff44ee59cbddd41db8d6c6d/pulse-hunter-matrix-fhn1p.png","2026-07-27",false],["You had a bad dream","you-had-a-bad-dream-dc66ad","spt-assets/4a2c1d883228460e9144c433937b05de/you-had-a-bad-dream-8bsgz.png","2026-07-26",false],["Outbreak Horizon","outbreak-horizon-954ff5","spt-assets/1d394c81389f43a5bff7ca4c5e232269/outbreak-horizon-1m1xg.jpg","2026-07-25",false],["Last Bullet West","last-bullet-west-2ed548","spt-assets/4d96c4044eba4447b5602984268c92ba/last-bullet-west-ch1rm.jpg","2026-07-25",false],["Fell in love with coser 15","fell-in-love-with-coser-15-6ad74b","spt-assets/8e09315af1c94af4bb4336809366ebc9/fell-in-love-with-coser-15-1t1tz.png","2026-07-25",false],["Last Horizon","last-horizon-93ec60","spt-assets/fa37676ddaa742a4ae71d3574e756847/last-horizon-fc0z5.png","2026-07-24",false],["Dodo Duckie","dodo-duckie-01f071","spt-assets/3f4844d50d6e4534b16d3ede4079ba68/dodo-duckie-21d37.png","2026-07-24",false],["Fantasy World","fantasy-world-69f0c6","spt-assets/517539a378534563a6dc43c25ef9583b/fantasy-world-1cuvm.png","2026-07-24",false],["UnTANKable","untankable-a34ce1","spt-assets/a2251fae438044bdbaefde30211fee13/untankable-1fno9.png","2026-07-24",true],["High Times","high-times-3758a3","spt-assets/2cd6a56551234c1da31a1587ebf147b6/high-times-3hh5v.png","2026-07-23",false],["Cornhole Hero","cornhole-hero-cf7c38","spt-assets/e6484c2bbab548a5918d959894ac4e42/cornhole-hero-1fq5z.png","2026-07-23",false],["Dino Run DX","dino-run-dx-f94b58","spt-assets/dadb0f4a67184173be92c7b308d9503f/dino-run-dx-eehx5.png","2026-07-23",false],["Grid Ranger","grid-ranger-26cfd4","spt-assets/f88461168b004007a70d3a29c3bbf802/grid-ranger-1nhr1.png","2026-07-23",false],["Bitku","bitku-253d82","spt-assets/2c70585a391446fcadb6f06e2985ff4d/bitku-dmgeb.png","2026-07-23",true],["Snowball!","snowball-8fac55","spt-assets/af3bdf89b04b4bf788ab37d35457a352/snowball-1vjtb.png","2026-07-23",false],["Glorkian Warrior: The Trials Of Glork","glorkian-warrior-trials-of-glork-f9974a","spt-assets/358927eb48764e909bb02df5c509ce96/glorkian-warrior-trials-of-glork-1ewah.png","2026-07-23",false],["3D Escape Room: Cursed Legacy","3d-escape-room-cursed-legacy-088ff7","spt-assets/a2d9c5423bdf453b9daff2d9e64abe58/3d-escape-room-cursed-legacy-yd1i0.jpg","2026-07-23",false],
["REANIMAL", "reanimal", "offer/099a5ae11e914547af1c0cca4c9ffde2/EGS_REANIMAL_TarsierStudios_S1_2560x1440-45748c58deaeb2d45f3712f2baaf542b", "2026-02-13", false],
["Hello Neighbor", "hello-neighbor", "epic/offer/EGS_DynamicPixels_HelloNeighbor_S7-1360x766-52e8b99d3c35840b10322e9ad0465a08.jpg", "2018-12-08", false],
["Doki Doki Literature Club Plus!", "doki-doki-literature-club-plus", "salesEvent/salesEvent/EGS_DokiDokiLiteratureClubPlus_TeamSalvato_S1_2560x1440-11bf3498c7d817623a070b9b4ac84288", "2021-06-30", false],
["Kernel Hearts", "kernel-hearts-809ae2", "spt-assets/62a2cf69f8de41e79b9f2465f9555b67/kernel-hearts-1hnu9.jpg", "2026-09-17", false],
["Phantom Blade Zero", "phantom-blade-zero-e78a35", "spt-assets/c424b46a7aea429eba3f457097994ae2/phantom-blade-zero-scynm.jpg", "2026-10-29", false],
["End of Abyss", "end-of-abyss", "spt-assets/c9406209eb9e47bfb5e83420dbecd92d/end-of-abyss-1jdqb.jpg", "2026-10-01", false],
["Sonic Racing: CrossWorlds", "sonic-racing-crossworlds", "offer/da1c2c6e190147019e4188f24687a17c/EGS_SonicRacingCrossWorlds_SonicTeam_S1_2560x1440-6fa12a0e93ef5d4cb81a806a6fd2fbc0", "2025-09-25", false],
["CONTROL Resonant", "control-resonant-3568d3", "spt-assets/c24dd5ab6e484bf08eb44c7a98f81fd1/control-resonant-12xm5.jpg", "2026-09-24", false],
["DAVE THE DIVER", "dave-the-diver-ed092a", "spt-assets/2fcbaa01fc4345c0906ab55f31cbeddb/dave-the-diver-1gi0i.jpg", "2025-06-27", false],
["Cyberpunk 2077", "cyberpunk-2077", "offer/77f2b98e2cef40c8a7437518bf420e47/EGS_Cyberpunk2077_CDPROJEKTRED_S1_03_2560x1440-359e77d3cd0a40aebf3bbc130d14c5c7", "2020-12-10", false],
["Crimson Desert Enhanced", "crimson-desert-6d6135", "spt-assets/f9616d900e1048a29ee9ffe9523c1594/crimson-desert-1uh6a.jpg", "2026-03-19", false],
["EA SPORTS FC™ 27", "fc-27-e149fb", "spt-assets/b8f94281d22b4f40a91d0f19a37d8a8e/fc-27-7yqbu.jpg", "2026-09-24", false],
["Grand Theft Auto V Enhanced", "grand-theft-auto-v", "offer/b0cd075465c44f87be3b505ac04a2e46/EGS_GrandTheftAutoVEnhanced_RockstarNorth_S1_2560x1440-906d8ae76a91aafc60b1a54c23fab496", "2025-03-04", false],
["Red Dead Redemption 2", "red-dead-redemption-2", "b30b6d1b4dfd4dcc93b5490be5e094e5/offer/RDR2476298253_Epic_Games_Wishlist_RDR2_2560x1440_V01-2560x1440-2a9ebe1f7ee202102555be202d5632ec.jpg", "2019-11-05", false],
["Alan Wake 2", "alan-wake-2", "offer/c4763f236d08423eb47b4c3008779c84/EGS_AlanWake2_RemedyEntertainment_S1_2560x1440-ec44404c0b41bc457cb94cd72cf85872", "2023-10-27", false],
["Marvel’s Spider-Man 2", "marvels-spider-man-2", "offer/b2818b59c0bb420e9647983dfd254931/EGS_Octopus_InsomniacGamesNixxesSoftware_S1_2560x1440-f27da78f484626718d1e22e7d6950ca5", "2025-01-30", false],
["Marvel's Spider-Man Remastered", "marvels-spider-man-remastered", "offer/4bc43145bb8245a5b5cc9ea262ffbe0e/EGS_MarvelsSpiderManRemastered_InsomniacGamesNixxesSoftware_S1_2560x1440-73702d11161b29a0b7c40a8b489b1808", "2022-08-12", false],
["Battlefield™ 6", "battlefield-6", "offer/a14a02aa3c8143729605eaf7c93d7501/EGS_Battlefield6_BattlefieldStudios_S1_2560x1440-6a45f8547ef32debb4e18b178809d63a", "2025-10-10", false],
["Palworld", "palworld-e691bb", "", "", false],
["Silver Palace", "silver-palace-9c18fb", "", "", false],
["Genshin Impact", "genshin-impact", "", "", false],
["You & Me: Level Up - Blood Moon Oath", "you-and-me-level-up-blood-moon-oath-9c55a7", "spt-assets/3b7d3569b3754485936bac00ac99ded7/you-and-me-level-up--blood-moon-oath-1g5zh.jpg", "2026-12-16", true],
["Crownforge: Legacy of the First Flame", "crownforge-legacy-of-the-first-flame-fb203f", "spt-assets/31252a0127f14a6fb507ebff40cae7ea/crownforge-legacy-of-the-first-flame-c4zir.jpg", "2026-12-14", true],
["Onyx Mining", "onyx-mining-ff2fa0", "spt-assets/b47897ae768d46a4b004ca8ed833f701/onyx-mining-dfoay.jpg", "2026-12-13", true],
["Path of Exile 2", "path-of-exile-2", "offer/58a18be6bbba41a0bf52b014bb81d33b/EGS_PathofExile2_GrindingGearGames_S1_2560x1440-c827f718775049aba92d408acd34e276", "2026-12-11", true],
["Six Kingdoms: Eternal War", "six-kingdoms-eternal-war-ec8482", "spt-assets/e7a778f3a7c34b94ac50893301804462/six-kingdoms-eternal-war-l9tlb.jpg", "2026-12-11", true],
["Voxmons", "voxmons-a314a8", "spt-assets/fa652b9690fc405892c89367aed8aa49/voxmons-1ckgg.png", "2026-12-11", true],
["Chroma Clash", "chroma-clash-7ea5e1", "spt-assets/fbac282415d54bb29321bca476597e61/chroma-clash-aut4z.jpg", "2026-12-07", true],
["Ötüken: Rise of the Steppe", "otuken-rise-of-the-steppe-46f225", "spt-assets/83046ca9c8c64f42853702afc3569f5c/otuken-rise-of-the-steppe-pllch.jpg", "2026-12-06", true],
["PlanetX", "planetx-4576f5", "spt-assets/479fb2002b3d47beae497c9ac6c273dc/planetx-1e125.jpg", "2026-12-04", true],
["Petit Planet", "petit-planet-5f821d", "spt-assets/ae150f8b84cc44e392fa96dcbf498a3d/petit-planet-1o4m5.png", "2026-12-04", true],
["Harvest Land", "harvest-land-3eb467", "spt-assets/d18e917443d4414190725e52eda854c6/harvest-land-5cap6.jpg", "2026-12-03", true],
["Road Brawl", "road-brawl-e03529", "spt-assets/2ff9cfe3c1ee41fcb8befff659cf2fa9/road-brawl-xlsa7.jpg", "2026-12-03", true],
["Error Solis", "error-solis-c771fc", "spt-assets/b4a44c2028e84ef7bca8c9d33149e02b/error-solis-2b73n.png", "2026-12-03", true],
["S'morge", "smorge-35030f", "spt-assets/951e3d7f53334c7eab05cbda2a076d76/smorge-150it.png", "2026-12-02", true],
["Voices AI Live", "voices-ai-live-49506f", "spt-assets/735bde1158f342e0ae3506673a096b13/voices-ai-live-c8fk.jpg", "2026-12-01", true],
["Carpet Combat", "carpet-combat-a4b054", "spt-assets/013f6a59db9a413fa9e2cd63d405d4a2/carpet-combat-dgc6e.jpg", "2026-11-30", true],
["Globulation 2", "globulation-2-fd481f", "spt-assets/351fcbf35fe841a4b28ee7200e24ec30/globulation-2-1fpfh.jpg", "2026-11-30", true],
["Out For Life: Prologue", "out-for-life-prologue-5d23c5", "spt-assets/5fc9dda70ac94dfd8ba636ada8e041b4/out-for-life-prologue-1m207.png", "2026-11-29", true],
["Unsolved Case", "unsolved-case-6fee40", "spt-assets/91d5a5f6ea224d09b7caeb5dc03d6365/unsolved-case-1hqdu.png", "2026-11-26", true],
["DualBeats", "dualbeats-dface7", "spt-assets/c681f036f1c24adcbc0e263096a729ac/dualbeats-1mzyv.png", "2026-11-25", true],
["Battle of Gods", "battle-of-gods-cbffd3", "spt-assets/80f2b94f39a04be5afa5ece3bd67d63a/battle-of-gods-10umi.jpg", "2026-11-24", true],
["Mars47: Spaceport", "mars47-spaceport-42af36", "spt-assets/f22aaafaba864b71bcef21acb66639ad/mars47-spaceport-17dud.jpg", "2026-11-24", true],
["Mebula Legends", "mebula-legends-9511d3", "spt-assets/53348a44bd9a4149be21d44af7606922/mebula-legends-gz8e1.jpg", "2026-11-22", true],
["Space Expanse", "space-expanse-3a7b4e", "spt-assets/ee41bac6670b413b9d6da3eeab2f6060/space-expanse-9n91c.jpeg", "2026-11-21", true],
["Musunoa: The Faceless", "musunoa-the-faceless-1e7f10", "spt-assets/9d2f02f103b94d14a747bc00081eeb22/musunoa--the-faceless-obfyu.jpg", "2026-11-20", true],
["Aces High III", "aces-high-iii-0209f0", "spt-assets/e82227912ddf47d3902607670bbafb0c/aces-high-1qrva.jpg", "2026-11-20", true],
["Brawl Street", "brawl-street-23ca52", "spt-assets/f5b80b52c8ee4ec295ada3489aaabdd1/brawl-street-1td0n.jpg", "2026-11-19", true],
["RugDollz World", "rugdollz-c719f4", "spt-assets/b523d15c1da14fcab16601f2bad59074/rugdollz-world-i4r18.jpg", "2026-11-13", true],
["Curiosity Kills", "curiosity-kills-6434c0", "spt-assets/5a4d7ac89aaf453eaea034d8976d6a84/curiosity-kills-12eqt.jpg", "2026-11-10", true],
["FatClicker", "fatclicker-d57073", "spt-assets/45d0b8b8056f48d68f0a616ad1b0afa0/fatclicker-1dylp.png", "2026-11-10", true],
["PInlody Midnight Gold", "pinlody-midnight-gold-0befd9", "spt-assets/9659ffacb4dd49aa8b8a3c53be68a6fc/pinlody-6441j.jpg", "2026-11-10", false],
["Hoard Road", "hoard-road-6c067c", "spt-assets/76dda3e67e77405dadeda055d484cef3/hoard-road-1ogr6.png", "2026-11-08", true],
["Poker Master", "pokermaster-f04c20", "spt-assets/f278a40bb3274dc0844744d26ff5ef39/poker-master-1aqao.jpg", "2026-11-06", true],
["Pushlings", "pushlings-cbba9c", "spt-assets/400afe4e09c84aa5bfb75f61b74ed250/pushlings-3x7sf.png", "2026-11-05", true],
["Quarantine Zone: Creator Kit", "quarantine-zone-creator-kit-0cb785", "spt-assets/81070d039f5440f395b3a8f445ecc016/quarantine-zone-the-last-check-modkit-1x62f.jpg", "2026-11-05", true],
["NAVYFIELD: CROSSFIRE", "navyfield-crossfire-09ee15", "spt-assets/0617a0b67ffb4a6f947171d2aed9c5a2/navyfield-crossfire-tj41a.jpg", "2026-11-05", true],
["Epic Flight Simulator - Slop Edition", "epic-flight-simulator-slop-edition-8095a9", "spt-assets/8bbe52d09f434dc3b17c55f6a42ea941/epic-flight-simulator--slop-edition-1yy5r.jpg", "2026-11-05", true],
["ECHO//ME", "echo-me-00e3be", "spt-assets/70c0fc9df9394ac6b6436b493959de2d/echo-me-uo3oi.png", "2026-10-31", true],
["Chess Kingdom", "chess-kingdom-670788", "spt-assets/b15495a7aeb248c0a7d268d7e5058117/chess-kingdom-7f091.jpg", "2026-12-16", false],
["Toilet 8", "toilet-8-bf7582", "spt-assets/593a479b9dc8436ab7cf41fde27d90dd/toilet-8-10e0e.png", "2026-12-16", false],
["Pirate Twist", "pirate-twist-e26777", "spt-assets/f1a9dca336e848ed9b847954091d1ffe/pirate-twist-18e9u.jpg", "2026-12-16", false],
["Shadow Grid", "shadow-grid-9575c3", "spt-assets/77837eb5193f468386d34183450ad9be/shadow-grid-w867q.jpg", "2026-12-16", false],
["Moto Sim", "moto-sim-8a6644", "spt-assets/268f5ad8875a4807b40dc8929cc50993/moto-sim-1s058.png", "2026-12-16", false],
["MakeMoney", "makemoney-37e8e4", "spt-assets/35f289004a6149708377ac5056784145/makemoney-1tqst.jpg", "2026-12-15", false],
["DIRTY COACH", "dirty-coach-d7037a", "spt-assets/20c7e2e1ee3e41c8821ab7d935302ea9/dirty-coach-9y1gh.jpg", "2026-12-15", false],
["KILLCACHE", "killcache-6fe3b5", "spt-assets/893766780d664ac1bab369a9e3790469/killcache-5eluj.png", "2026-12-15", false],
["Heartbeat Blind Box 2", "heartbeat-blind-box-2-371610", "spt-assets/c54908ae05104741887948ea97cb48c6/heartbeat-blind-box-2-5sc88.png", "2026-12-15", false],
["BALLS OF FORTUNE", "balls-of-fortune-db3a52", "spt-assets/5ef44d20fd5849c093fa8df88c84af21/balls-of-fortune-rjd4c.png", "2026-12-14", false],
["You're Here Again", "youre-here-again-4631ab", "spt-assets/f1c83fda80284c4f96ffd693a2fc5835/youre-here-again-1sfic.png", "2026-12-14", false],
["Glyph Grave", "glyph-grave-961517", "spt-assets/b3758b684b7544f580f09bf47f57bc63/glyph-grave-159em.png", "2026-12-14", false],
["Shinogi Chess Club 2: Resistance", "shinogi-chess-club-2-resistance-05a43d", "spt-assets/2db323969fab4cea84155eeb6d65bcca/shinogi-chess-club-2-resistance-o2j6m.jpg", "2026-12-14", false],
["Gah!", "gah-ba36a0", "spt-assets/195d5b9cc95f4fcc9df792a9429525b6/gah-1ejji.jpg", "2026-12-14", false],
["Sand of Saros 0", "sand-of-saros-50ce7b", "spt-assets/3916354bd3a5437dacf396b79ce83057/sand-of-saros-0-yy83q.jpg", "2026-12-14", false],
["BUBBLE FUN", "bubble-fun-48f33e", "spt-assets/18ae533b3079413384c2a7d0ea3d56e1/bubble-fun-mxkhg.jpg", "2026-12-14", false],
["IslandBar", "islandbar-d9fb44", "spt-assets/fff58dc07a6348319a029780b438a152/islandbar-1dfd4.jpg", "2026-12-14", false],
["Chronicle of Innsmouth: Mountains of Madness", "chronicle-of-innsmouth-mountains-of-madness-0e2ede", "spt-assets/b6b522d479284e3aab00abb3872865f6/chronicle-of-innsmouth-mountains-of-madness-7gimg.jpg", "2026-12-14", false],
["Be a CEO", "be-a-ceo-d1415f", "spt-assets/c5837d39db5e4322871cb49b1ed35d1e/be-a-ceo-9t1mu.jpg", "2026-12-13", false],
["3D Chess Worlds", "3d-chess-worlds-e133bc", "spt-assets/dc00e2c5e38e4cb59aafab42af6c8d1f/3d-chess-worlds-14oxu.jpg", "2026-12-13", false],
["Backgammon — 2 in 1", "backgammon-2-in-1-fd8904", "spt-assets/15ac25db5f7042e29d97b30c99bdba0c/backgammon--2-in-1-1ayd2.jpg", "2026-12-13", false],
["VAHARA: Treasure Run", "vahara-treasure-run-1c428e", "spt-assets/5fb6591e64fc4c01af83d2665926dbe5/vahara-treasure-run-15fw0.jpg", "2026-12-12", false],
["Mallet Knights: The Puck of Destiny", "mallet-knights-the-puck-of-destiny-e9816b", "spt-assets/cd14d2714828487186b36c651c96e221/mallet-knights-the-puck-of-destiny-d5sm0.jpg", "2026-12-12", false],
["Three Banners of Han", "three-banners-of-han-b6426c", "spt-assets/5529accf4b69473ab0b46e02ba276dd1/three-banners-of-han-147zl.jpg", "2026-12-12", false],
["Sails & Timber", "sails-and-timber-db9b7b", "spt-assets/b3465a82c1944859ada517538b7f0f9f/rum-and-timber-16ne5.jpg", "2026-12-12", false],
["Bunny Adventure: Golden Carrot", "bunny-adventure-golden-carrot-4f5c13", "spt-assets/82af67150d8e4bcd9cb4d4eba7544afc/bunny-adventure-golden-carrot-eevzq.jpg", "2026-12-11", false],
["Mutaconda: Snake Online", "mutaconda-snake-online-3126a2", "spt-assets/70df86f3419541d0aacbd5e6aa7df1d8/mutaconda-snake-online-y1t8x.jpg", "2026-12-11", false],
["Tidy Bakery", "tidy-bakery-a364d8", "spt-assets/125c98666dd64db98bd162407ac1a186/tidy-bakery-1tqsl.jpg", "2026-12-11", false],
["Cruise Magnate", "cruise-magnate-5563fd", "spt-assets/6fe2eb85a9f5455ba930cb1b1f6dabbd/cruise-magnate-sdj6k.png", "2026-12-11", false],
["Freeze! Don't Move!", "freeze-dont-move-159bc4", "spt-assets/46fe6923400d4b9889c628fe297d25df/freeze-dont-move-1p2tr.png", "2026-12-11", false],
["Beautiful boxing", "beautiful-boxing-96315f", "spt-assets/dfde458926b84947b93afc73bcbcefc6/beautiful-boxing-54z8v.jpg", "2026-12-11", false],
["Heaven Miner", "heaven-miner-805df3", "spt-assets/57a3008832db4f60b1c714f3213d2963/heaven-miner-ax0nr.png", "2026-12-11", false],
["Flightopedia: Legacy Wings", "flightopedia-legacy-wings-ed0e93", "spt-assets/f9ae0c89599242a8b4e49b38e266224e/flightopedia-legacy-wings-q4l7m.jpg", "2026-12-10", false],
["ASTRAVEIL", "astraveil-9b8cca", "spt-assets/c6966635b5ac48debb7076b3dc23d6fc/astraveil-1rwd0.jpg", "2026-12-10", false],
["The Third Option", "the-third-option-232e30", "spt-assets/2ca0cd8b000741b08501fe3ec597e569/royal-fluxthe-astral-shadow-plague-1jsy1.png", "2026-12-10", false],
["Pumpdemonium", "pumpdemonium-16b4fc", "spt-assets/66405f19cf6e44f59e46aa6fb4d70b94/pumpdemonium-ucoh7.jpg", "2026-12-10", false],
["Bannervale", "bannervale-077664", "spt-assets/a13f651145624b3993c6f04078dce8c2/bannervale-1jilp.jpg", "2026-12-10", false],
["Bendy: Lone Wolf", "bendy-lone-wolf-24dec9", "spt-assets/62706af6e3b44ca987c80d22c7ccb488/bendy-lone-wolf-16yld.jpg", "2026-12-10", false],
["Winter Resort Simulator 3", "winter-resort-simulator-3-24223c", "spt-assets/a9db59e9965a46b1afc252524ca11fd8/winter-resort-simulator-3-1yyyj.png", "2026-12-10", false],
["Labyrinth of Everlight", "labyrinth-of-everlight-439ae1", "spt-assets/51c1f0c06ec1453d85de81dd929b2021/labyrinth-of-everlight-1tr0k.jpg", "2026-12-10", false],
["LANDSHIPS - WW1 Tanks", "landships-ww1-tanks-aa7a4f", "spt-assets/8dcd0141bf564c668b53df2c6ff33c04/landships--ww1-tanks-1mubq.jpg", "2026-12-10", false],
["Waking Tides", "waking-tides-925d87", "spt-assets/9e41bace55a14adf809c8514738dfb34/waking-tides-6m8sq.jpg", "2026-12-10", false],
["STAGE TOUR", "stagetour-ac5b2f", "spt-assets/b069674df6ed42758956f2e1d7f6b7e0/stage-tour-xy0ee.jpg", "2026-12-10", false],
["Deflection Dancer", "deflection-dancer-db1203", "spt-assets/8d07fdfa67c4410a86246f424735c255/deflection-dancer-1h6sm.png", "2026-12-10", false],
["Crown and Claim", "crown-and-claim-bb51b0", "spt-assets/3df3630f4aca449f91fc8c58be959a5a/crown-and-claim-17boy.jpg", "2026-12-10", false],
["TOWERBREAK: Ten Floors of Fury", "towerbreak-ten-floors-of-fury-f5217b", "spt-assets/b163b12acc2b4782b50b474e6b2d6d2a/towerbreak-ten-floors-of-fury-yvtxi.jpg", "2026-12-09", false],
["Wish Upon A Llama", "wish-upon-a-llama-26fa0f", "spt-assets/14d47707eb3d4efcbfa9b9f881f7ed5d/wish-upon-a-llama-1rekb.png", "2026-12-09", false],
["SAMA Games", "sama-games-c94eea", "spt-assets/046e99d8b4b64b24a75b0d85edcd32cf/sama-games-6br3h.png", "2026-12-09", false],
["Little Hamlet Hop", "little-hamlet-hop-d76c6a", "spt-assets/df2eb8ae1fec48bd82ef5d0ea349447c/little-hamlet-hop-1swsu.png", "2026-12-09", false],
["The Blackiron Tithe", "the-blackiron-tithe-f16db5", "spt-assets/89d4f46a5ff34eea95e35aefc8ee8b13/the-blackiron-tithe-1o3rt.jpg", "2026-12-08", false],
["Drift Quest", "drift-quest-dbf442", "spt-assets/115742ae6b9f439e82c458dfda5aad26/drift-quest-fet7w.jpg", "2026-12-08", false],
["Don't Fret", "dont-fret-3f0e3d", "spt-assets/3071a8bc8d584015990d686d10c9475f/dont-fret-8ldut.jpg", "2026-12-08", false],
["Club XV: Rugby Manager", "club-xv-rugby-manager-0e59f4", "spt-assets/3f7276a0ecff415da1279fc845143c81/club-xv-rugby-manager-16pop.jpg", "2026-12-08", false],
["KNELLBOUND", "knellbound-40ac7a", "spt-assets/96d98e70eb714b0f93dd09bf6ae7e403/knellbound-xcegr.jpg", "2026-12-08", false],
["Become Blackhole", "become-blackhole-6d7a32", "spt-assets/bf5406fe6cb24726ab5729db1db8ffa8/become-blackhole-mrde5.jpg", "2026-12-08", false],
["Syncline", "syncline-aae562", "spt-assets/b29cd900fe664d1c9d407bd0bf783f89/syncline-11y9b.png", "2026-12-08", false],
["Always With You", "always-with-you-c1fcf0", "spt-assets/d1a86eec1bfe4adfb6e6968692af4f2a/always-with-you-10zu0.jpg", "2026-12-08", false],
["Autobahn Police Simulator 4", "autobahn-police-simulator-4-3c49fe", "spt-assets/90578ecc96b64f37839a44f1e1945229/autobahn-police-simulator-4-txw38.jpg", "2026-12-08", false],
["Basketball Manager 2027", "basketball-manager-2027-338b68", "spt-assets/d10396f6bdb845039a5930bc6b03fb9d/basketball-manager-2027-vx0pw.jpg", "2026-12-08", false],
["Super Tank Rumble: Unlimited", "super-tank-rumble-unlimited-8f2e37", "spt-assets/3e6cac36d3374ac2bde05ddb69e78c09/super-tank-rumble-unlimited-cudi1.png", "2026-12-08", false],
["Secret DAIFUGO", "secretdaifugo-f87ceb", "spt-assets/03f626ac0f2846868796038f7a048287/secretdaifugo-1658w.jpg", "2026-12-08", false],
["Zombie Brain", "zombie-brain-efa40c", "spt-assets/c82fe59f59d040d59ccead0b7baf1e7a/zombie-brain-cxv7e.jpg", "2026-12-07", false],
["Escape The Charon", "escape-the-charon-922725", "spt-assets/cadaa53d9870491aaf60283abf458dcd/escape-the-charon-1z0r9.jpg", "2026-12-07", false],
["LOOP", "loop-262971", "spt-assets/eb145a6f9d5640958398ebb901f3e66f/loop-yj7vd.png", "2026-12-07", false],
["Dadi Kingdom", "dadi-kingdom-68230a", "spt-assets/74a09dad56114c368d9d3ec32dd09e48/dadi-kingdom-182uy.jpg", "2026-12-07", false],
["Rhyme Invasion", "rhyme-invasion-8bd521", "spt-assets/c71f5eda7333498499ba82b8aec7f18f/rhyme-invasion-1ccbd.jpg", "2026-12-07", false],
["No Refunds, Heroes!", "no-refunds-heroes-3417cb", "spt-assets/de326b807e374642adaaca93682a0e35/no-refunds-heroes-d0jkm.png", "2026-12-07", false],
["Starport Tavern: Texas Hold’em", "starport-tavern-texas-holdem-da5084", "spt-assets/32a7dd76822c472db9aaa7083f6a0253/starport-tavern-texas-holdem-18y7o.jpg", "2026-12-07", false],
["PROJECT HUNT", "project-hunt-194a7e", "spt-assets/ac28e8300f8941768bb44fe8b1e45224/project-hunt-gkcof.jpg", "2026-12-07", false],
["Last Keep: Banner of War", "last-keep-banner-of-war-f08f78", "spt-assets/2cf9721a5e6f44d4bb6f4cc62241c900/last-keep-1s1d2.png", "2026-12-06", false],
["Trader de Cero", "trader-de-cero-b149a0", "spt-assets/9ca54434143b44189202657151b9d90f/trader-de-cero-16b31.jpg", "2026-12-05", false],
["Backrooms Found Footage", "backrooms-found-footage-0138d2", "spt-assets/ce51b9e032844b30a6bc35ffb26b659c/backrooms-found-footage-wd0nm.jpg", "2026-12-05", false],
["FemaleKnightSaveWorld", "femaleknightsaveworld-6d37fd", "spt-assets/65a32e5393384a17aba442b5397d744d/femaleknightsaveworld-16mib.png", "2026-12-05", false],
["Aegis vs. Ankh", "aegis-vs-ankh-4d45d2", "spt-assets/84abd617ed944bf9aa55ada3c267ed57/aegis-vs-ankh-cfyo4.jpg", "2026-12-05", false],
["Arcade - Dig Dig Defend", "arcade-dig-dig-defend-251108", "spt-assets/f5c4b4d4a2444074927098e10dbafdc7/arcade--dig-dig-defend-m79q1.jpg", "2026-12-04", false],
["Potus Saves the World", "potus-saves-the-world-5ed916", "spt-assets/3aa6c48c491d497d95ab397ee4df48b1/potus-saves-the-world-1czy1.png", "2026-12-04", false],
["Tip Club Empire", "tip-club-empire-291beb", "spt-assets/a748e30b60cc4fbaa8dff0f1291463dc/tip-club-empire-mc58t.png", "2026-12-04", false],
["Wheels Optional", "wheels-optional-0e36c7", "spt-assets/f03a801b4ba043deb4648b1a8372e8a9/wheels-optional-uqbs7.jpg", "2026-12-04", false],
["DEFY FATE", "defyfate-06558a", "spt-assets/06dfd8b17b3a4150972e7812eb965312/defyfate-1xxpm.jpg", "2026-12-04", false],
["A Game About Digging A Hole™ Together", "a-game-about-digging-a-hole-2gether-e49f29", "spt-assets/bda72eaea45b46499809363c04b4a84b/a-game-about-digging-a-hole-together-ob2w4.jpg", "2026-12-04", false],
["Cosplay Memoir2", "cosplay-memoir2-f3706c", "spt-assets/9367914b036846f6b29ce1423fb7e134/cosplay-memoir2-1f8t5.png", "2026-12-04", false],
["Thudling", "thudling-c49a6d", "spt-assets/78256f0696f341cea0cb436a245d4a95/thudling-lwfpk.jpg", "2026-12-04", false],
["A Cat for Christmas Eve", "a-cat-for-christmas-eve-f59e0a", "spt-assets/6dd855e8afd2446e99a7281ba5c42a20/a-cat-for-christmas-eve-xjzca.png", "2026-12-04", false],
["Immortal Hunters", "immortal-hunters-d0b6e4", "spt-assets/d9fe2549b1b5406ca84fdc2999edfad7/immortal-hunters-5zggw.png", "2026-12-04", false],
["Amazing Slot Survivor", "amazing-slot-survivor-f17682", "spt-assets/b45e45e152d44c4a855ee8338940660b/amazing-slot-survivor-1x9w0.jpg", "2026-12-04", false],
["Thief: The Dark Project Remastered", "thief-the-dark-project-remastered-a4b0a3", "spt-assets/032f8e2d455741d78c7becf26e072428/thief-the-dark-project-remastered-mbq5s.png", "2026-12-03", false],
["Vanakan 405 Lite", "vanakan-405-lite-4f8a47", "spt-assets/bb1569a67378497a83e6d310a0a819bc/vanakan-405-lite-1j7lk.png", "2026-12-03", false],
["American Mafia", "american-mafia-f168bd", "spt-assets/d21063a7f3824eaca4263c5c9f36a85d/american-mafia-jvsg4.jpg", "2026-12-03", false],
["Crimson Clash", "crimson-clash-7af855", "spt-assets/80fbb448d442404cb8140a021b0f1bda/crimson-clash-n7kck.jpg", "2026-12-03", false],
["Aeterna Lucis", "aeterna-lucis-778081", "spt-assets/28c6b709595e4c0aa7824864127fc57e/aeterna-lucis-275x8.jpg", "2026-12-03", false],
["SOMBRAS: negative frames", "sombras-negative-frames-28a02d", "spt-assets/22aa67130b0542fcbffbe3df851a34d6/sombras-negative-frames-1e1zt.png", "2026-12-03", false],
["Rayman Legends Retold", "rayman-legends-retold", "offer/ce26a4cfb7a446ec9802b0cbba18b47c/s1_2560x1440-978dc48a342c41018efbffac5e7dfffb", "2026-12-03", false],
["The Last Dwarf", "the-last-dwarf-d55fef", "spt-assets/a11f54c9cfcb49309c71ebef4b9ac51d/the-last-dwarf-byga0.jpg", "2026-12-03", false],
["Gray Zone Warfare", "gray-zone-warfare-09582f", "spt-assets/320d5d3f30f5495ebae73a8c74bc349d/gray-zone-warfare-1bfwd.jpg", "2026-12-03", false],
["Christmas Wonderland 17: Collector's Edition", "christmas-wonderland-17-collectors-edition-45c6e1", "spt-assets/e7331cf6cc544db589230070ee03b0c9/christmas-wonderland-17-collectors-edition-1e259.jpg", "2026-12-03", false],
["Santa Sack Attack", "santa-sack-attack-b0266e", "spt-assets/54ac022dc7b346c9a072025bd3553ae3/santa-sack-attack-563ou.png", "2026-12-03", false],
["Falling in love with stockings 7", "falling-in-love-with-stockings-7-60a19c", "spt-assets/4a70a2f0271143a58e38f3d90a6f2efb/falling-in-love-with-stockings-7-hqquq.png", "2026-12-03", false],
["WilderDecks", "wilderdecks-6c4172", "spt-assets/215c76a1944f4de7b755defa6b5c2f57/wilderdecks-ashau.jpg", "2026-12-03", false],
["JUNGLE OF TITANS", "jungle-of-titans-9241fa", "spt-assets/3d8c4ba80916427f8ec94990c7418b06/jungle-of-titans-1bt4r.jpg", "2026-12-03", false],
["MERC DROP", "merc-drop-488b3f", "spt-assets/cd0cd4efba8f4d37994303efc072fb87/merc-drop-rpr0o.jpg", "2026-12-02", false],
["Blind Descent", "blind-descent-b33fa1", "spt-assets/74262459dff34c4293f7cbb006ebeb0d/blind-descent-17afa.jpg", "2026-12-02", false],
["The Falconeer: Revolution Remaster", "the-falconeer-revolution-remaster-f7c3d7", "spt-assets/4f10a8362cbc4dae8ce5e22990ac0a94/the-falconeer-revolution-remaster-1e0s9.jpg", "2026-12-02", false],
["Wegis's Infinite War Simulator", "wegiss-infinite-war-simulator-d324f1", "spt-assets/206b5e018a8740a5a7958282790db894/wegiss-infinite-war-simulator-tx78d.jpg", "2026-12-02", false],
["FIRMWARE", "firmware-29be28", "spt-assets/31d30a598a2647ec86e2fea4de4cf679/firmware-156or.jpg", "2026-12-02", false],
["Return to Dark Castle", "return-to-dark-castle-f1a67d", "spt-assets/a14983111a9440e5ab7daf9ee547a2b7/return-to-dark-castle-m7x6d.png", "2026-12-01", false],
["Beyond Dark Castle", "beyond-dark-castle-a18366", "spt-assets/d3f7f2c76ee5462489fbb16833fac009/beyond-dark-castle-1xd3b.png", "2026-12-01", false],
["Dark Castle", "dark-castle-8fabd5", "spt-assets/4d194d7ad2ab4d19b6eb9e33485585a0/dark-castle-1d3e7.png", "2026-12-01", false],
["Omertà: Mafia Novel", "omerta-mafia-novel-7729b1", "spt-assets/bdd8c4432251465dbc29050fc4dad1b5/omerta-mafia-novel-usiqz.png", "2026-12-01", false],
["Neon & Bones", "neon-and-bones-cefcf4", "spt-assets/1c2c1159f7e54ca58ea6ea826a04edc0/neon-and-bones-w3jbn.jpg", "2026-12-01", false],
["Proyecto Synapse", "proyecto-synapse-72a1fa", "spt-assets/e6cbf3eb251940bb90b57567990bf21d/proyecto-synapse-1ebr3.jpg", "2026-12-01", false],
["The Ancients", "the-ancients-5be164", "spt-assets/e8cd0c4101bd44cdaf83f3feafe3cf0f/the-ancients-7d2om.jpg", "2026-12-01", false],
["Star Purr", "star-purr-425ed9", "spt-assets/67d4873bd20b488d8fed0773ce4a1703/star-purr-1lsfe.jpg", "2026-12-01", false],
["Mestre Do Conhecimento", "mestre-do-conhecimento-67cccc", "spt-assets/d012591889124958a3977170b2ff4423/mestre-do-conhecimento-1qz5y.png", "2026-12-01", false],
["Hela: of Mice & Magic", "hela-6d220a", "spt-assets/2163d6beaed54368bc352596f5c96072/hela-of-mice-and-magic-yazxm.jpg", "2026-12-01", false],
["Hard Burn", "hard-burn-c4732d", "spt-assets/975cb7591a6744da8e9390ef46c46091/hard-burn-1nutk.jpg", "2026-12-01", false],
["DriftTracks - The RC Drift Simulator", "drifttracks-the-smallscale-rc-drift-simulator-539caa", "spt-assets/aab96b3cd6cf4bd48a52d2054345e66c/drifttracks--the-smallscale-rc-drift-simulator-1qbmd.jpg", "2026-12-01", false],
["Realm Nine", "realm-nine-50db51", "spt-assets/780cea2589c942ddb2af4b7c605b83dd/realm-nine-mrydr.jpg", "2026-12-01", false],
["Night at the Museum", "night-at-the-museum-f73548", "spt-assets/12cec1a43daa49139775c03d43d68d21/night-at-the-museum-aptox.jpg", "2026-12-01", false],
["Stay on the white lines", "stay-on-the-white-lines-1c7e2f", "spt-assets/22ec43dac36e41409730ae49570a4478/stay-on-the-white-lines-1477q.png", "2026-12-01", false],
["CUT THE BANDS", "cut-the-bands-67c84a", "spt-assets/639d6776d3ae4320ac30106c1bc72656/cut-the-bands-18gzb.jpg", "2026-11-30", false],
["Hail to the Rainbow", "hail-to-the-rainbow-731ea6", "spt-assets/1bce25516a5948eba9bc1d2f381a74fe/hail-to-the-rainbow-pihct.jpg", "2026-11-30", false],
["Destination: Beyond", "destination-beyond-3edded", "spt-assets/a898f1380bd1493198ed6a2394443aae/destination-beyond-vcrnx.png", "2026-11-30", false],
["Hamburger Hill", "hamburger-hill-3e6bdf", "spt-assets/897c0bbcdf5d4e1784cbedea6dab7dce/hamburger-hill-1o1vm.jpg", "2026-11-30", false],
["Patience", "patience-20cb0a", "spt-assets/8789cb3966194e6cae98c5eae742c060/patience-1nxiv.png", "2026-11-30", false],
["Hometown Wash Simulator", "hometown-wash-simulator-4bfb6f", "spt-assets/20232299a62b470193766531c16775bb/hometown-wash-simulator-c910c.jpg", "2026-11-29", false],
["Out For Life", "out-for-life-23bb5b", "spt-assets/451712dfc4dd4d9cb983ee1fc89b35bb/out-for-life-kwjgm.png", "2026-11-29", false],
["Car Sim Online", "car-sim-online-938464", "spt-assets/72a898cdd707453ba0bd95b82090aba9/car-sim-online-1tdlr.png", "2026-11-29", false],
["Operation Sci-Fi: Forbidden Girls", "operation-scifi-forbidden-girls-f78694", "spt-assets/7727522fdf9841919edcce2330a5e942/operation-scifi-forbidden-girls-u6orc.jpg", "2026-11-29", false],
["Trimmings", "trimmings-b64105", "spt-assets/4fbdd49d80cf4147b6c358265a4c6158/trimmings-17bx3.png", "2026-11-29", false],
["Grand Vista Hotel", "grand-vista-hotel-81292c", "spt-assets/e5bfc33dd9d4417c84c142d2f11028ac/grand-vista-hotel-1kju9.png", "2026-11-28", false],
["ANU: Tablets of Thoth", "anu-tablets-of-thoth-d28810", "spt-assets/9967055beeb64126acb45054b7adacc7/anu-tablets-of-thoth-16dwa.jpg", "2026-11-28", false],
["Block Apprentice Duels", "block-apprentice-duels-a62674", "spt-assets/9556ae030b32450b83ee6279c6bfba61/block-apprentice-duels-1hsbj.jpg", "2026-11-28", false],
["Adventure Economics", "adventure-economics-ac1e6c", "spt-assets/8b50f8d03b8f426090b23da7acb8a841/adventure-economics-12fwp.jpg", "2026-11-28", false],
["Dark Hearts", "dark-hearts-8c1781", "spt-assets/efd76ab65f054384aec2e48df7f9c71c/dark-hearts-16aiz.jpg", "2026-11-28", false],
["NO TRUE COLOR", "no-true-color-ce28c8", "spt-assets/d10c8ac8eebe436eb0f69a184eb78bc3/no-true-color-mtm2j.jpg", "2026-11-27", false],
["Mars Clicker", "mars-clicker-8bbcc7", "spt-assets/ebb8abaab8e34a9fbbdea2e618764a1d/mars-clicker-19o33.png", "2026-11-27", false],
["SLAY THROUGH HELL", "slay-through-hell-d49a16", "spt-assets/a0a2c44264ea4563a62acbd8eae0d7b3/slay-through-hell-maybc.jpg", "2026-11-27", false],
["Happy Catgirl", "happy-catgirl-d259d1", "spt-assets/208306bb2f074240acf73456a76d8b70/happy-catgirl-1h3ag.png", "2026-11-27", false],
["CarGT", "cargt-e492fe", "spt-assets/9929b67cfb324ddb914b059bd7db81bf/cargt-83req.png", "2026-11-27", false],
["Creator Tycoon", "creator-tycoon-ce0750", "spt-assets/3de508c7850d41d094d29373eddafd52/creator-tycoon-18708.jpg", "2026-11-27", false],
["Mudlands Rally", "mudlands-rally-946d6f", "spt-assets/8b0692ff2c014a1ba21fce78345e3356/mudlands-rally-lfg7a.jpg", "2026-11-26", false],
["Unboxing the Cryptic Killer", "unboxing-the-cryptic-killer-58ec1f", "spt-assets/171939dc09024873ad2631fffede8aa7/unboxing-the-cryptic-killer-ui2x8.png", "2026-11-26", false],
["Parallel Experiment", "parallel-experiment-ae459a", "spt-assets/9ac83d0a1ee84fa99fa44063507df5bf/parallel-experiment-kjwut.png", "2026-11-26", false],
["Clanker Calamity", "clankercalamity-983f6e", "spt-assets/35608c3656fc445b9f5c6224a246b7bc/clankercalamity-1pqnn.jpg", "2026-11-26", false],
["The Legend of Dark Witch Episode 4", "the-legend-of-dark-witch-episode-4-ca31c1", "spt-assets/fae61bac298b49b78005326d004a47ca/the-legend-of-dark-witch-episode-4-dc4nd.jpg", "2026-11-25", false],
["Aquatic Store Simulator", "aquatic-store-simulator-5cf3fc", "spt-assets/5b9d3c4b11234785806937621d3b7fdc/aquatic-store-simulator-ucxps.png", "2026-11-25", false],
["Mountain Surfer Drone Racing Game", "mountain-surfer-drone-racing-game-1d68bb", "spt-assets/242e8002c056467a901f912d76c69574/mountain-surfer-drone-racing-game-rzytx.jpg", "2026-11-25", false],
["CZO: Ultimate Edition", "czo-ultimate-edition-5b910c", "spt-assets/87f0a0a23aa1463fb84e4130f01a0824/czo-ultimate-edition-12o3n.png", "2026-11-25", false],
["SANITY’S ECHO: PRISON OF THE MIND", "sanitys-echo-prison-of-the-mind-19c9f1", "spt-assets/8123366df76345cea334a3d27345c8bf/sanitys-echo-prison-of-the-mind-16aof.jpg", "2026-11-24", false],
["Road Battle- City Streets", "road-battle-6fc4b5", "spt-assets/a01f390e45c64b6393e89820bf145417/road-battle-1sc9k.jpg", "2026-11-24", false],
["The Lawbreakers Club", "the-lawbreakers-club-f28477", "spt-assets/aae103f8cf17446dadc6d884d984bb0d/the-lawbreakers-club-1segh.png", "2026-11-24", false],
["Seoul, The Night", "seoul-the-night-5a6f01", "spt-assets/131eb9f0a24044c18c9164a28d205d1c/seoul-the-night-uquv7.png", "2026-11-24", false],
["KIMON: Eight Demons of the Gate", "kimon-eight-demons-of-the-gate-e443fa", "spt-assets/55f4939d2e884812bb52b859b95d025e/kimon-eight-demons-of-the-gate-jeuxy.jpg", "2026-11-24", false],
["K-FISHING: Angler Nation", "kfishing-angler-nation-93b6c5", "spt-assets/769be9d82f0c489b8f8cd1d98cbb28a8/kfishing-angler-nation-1v0wg.jpg", "2026-11-23", false],
["THE RED ACE: Jasta 11", "the-red-ace-jasta-11-b9623b", "spt-assets/41906e0ebec34d03bc897505f0537724/the-red-ace-jasta-11-1t1te.jpg", "2026-11-23", false],
["Refund Me TD 2", "refund-me-td-2-cada5b", "spt-assets/bcf42f671f694ad1beca79b1b3c0f7ea/refund-me-td-2-1ly7j.jpg", "2026-11-23", false],
["Mates And Crates", "mates-and-crates-0d6d90", "spt-assets/d5672720abb24b8493fb3b6a33d54658/mates-and-crates-1leb6.jpg", "2026-11-23", false],
["Neo Light", "neo-light-a96aff", "spt-assets/6eeaff161d5f4e1ebe76c4273927466f/neo-light-1akqt.jpg", "2026-11-23", false],
["Mantle", "mantle-b9a88b", "spt-assets/b1ab2116c11e4b7ba8d2b1214f93928c/mantle-2qdge.png", "2026-11-23", false],
["Quizune", "quizune-a04594", "spt-assets/26adc22a41eb44b3b2183a5edf497029/quizune-vkd26.jpg", "2026-11-22", false],
["Phone Shop Simulator", "phone-shop-simulator-c8a682", "spt-assets/ad6f17c275fb48b3b89588b31c809b02/phone-shop-simulator1-16vj4.png", "2026-11-22", false],
["Brave Dungeon: The Meaning of Justice", "brave-dungeon-the-meaning-of-justice-531f3e", "spt-assets/9156b10537324a27808b8de78211d996/brave-dungeon-the-meaning-of-justice-u0wsj.jpg", "2026-11-22", false],
["Fell in love with coser 17", "fell-in-love-with-coser-17-c4ddce", "spt-assets/46c01fa9728d46fd85a70eda82f0e11c/fell-in-love-with-coser-17-u59tq.png", "2026-11-21", false],
["Wyrmhold", "wyrmhold-03f024", "spt-assets/93a145bfdb5c42aa893feb2c382972d0/wyrmhold-1y4qz.jpg", "2026-11-20", false],
["Matchnight Football Simulator", "matchnight-football-simulator-c6e1e9", "spt-assets/6de8249d4934403d8868f00325767bc4/matchnight-football-simulator-1wb0z.jpg", "2026-11-20", false],
["Gamma Seven", "gamma-seven-4e58a1", "spt-assets/b8958872405d48bc96b3a4c0493e771e/gamma-seven-1c19d.jpg", "2026-11-20", false],
["MiniHero: Wonderbound", "minihero-wonderbound-117e52", "spt-assets/8df8f2cef7a140329c201e458ee88d9f/minihero-wonderbound-13a6d.jpg", "2026-11-20", false],
["TOO EZ!", "too-ez-f9edd9", "spt-assets/f6c4332a4dab4fbea4117308fa12b46d/too-ez-1tisn.jpg", "2026-11-20", false],
["Dead Route: Outlaw Trail", "dead-route-outlaw-trail-5b69c2", "spt-assets/978f096dd7bf4237800c4d563d4e6a5f/dead-route-outlaw-trail-1006d.jpg", "2026-11-20", false],
["Reef Defense", "reef-defense-4d2d35", "spt-assets/7c6b40928bd0462b98b4f9b811d01441/reef-defense-1pbv6.png", "2026-11-20", false],
["Honeybun Hill", "honeybun-hill-5e7e8c", "spt-assets/703822a0a11047d4b13803389fdf9faa/honeybun-hill-cpex5.png", "2026-11-20", false],
["T Rex In Backrooms", "t-rex-in-backrooms-bb9e8f", "spt-assets/9d4eb0eb17a74fa0a15db527398ecdf0/t-rex-in-backrooms-1dsqm.jpg", "2026-11-19", false],
["Strike Warfare : Battle Fury", "strike-warfare-battle-fury-928539", "spt-assets/1628098d969e436fbc4ab8caef5a3586/strike-warfare--battle-fury-m3r3f.jpg", "2026-11-19", false],
["Sci-Fi Space Battle", "scifi-space-battle-dbdf3f", "spt-assets/361eeb0d259a4ca38c1fd963c1ba92d1/scifi-space-battle-1semq.jpg", "2026-11-19", false],
["Perfect Ninja Painter", "perfect-ninja-painter-6598fa", "spt-assets/9093e151cc284340bdf4aadf1a50c83c/perfect-ninja-painter-1eupx.png", "2026-11-19", false],
["Flame, Forest & Flood", "flame-forest-flood-67bf65", "spt-assets/9b74aa1116e040768133f06fede103ad/flame-forest-flood-uchzt.jpg", "2026-11-19", false],
["Gently Packed", "gently-packed-b89dd0", "spt-assets/3d5fdf965077497fa3b5a198e0296d21/gently-packed-1abz3.png", "2026-11-19", false],
["BeatCloud", "beatcloud-253c22", "spt-assets/a4db63ea532841ccb3afca480b8000fa/beatcloud-cb2bi.png", "2026-11-19", false],
["Faroda", "faroda-64c557", "spt-assets/eea66d91590e4cf7881b25b31e3b8b63/faroda-ehcje.png", "2026-11-18", false],
["Space Station Designer", "space-station-designer-2cb664", "spt-assets/1dc0fe7b93464524b3225886979d28e0/space-station-designer-1fw3f.jpg", "2026-11-18", false],
["Mini Tower Racers", "mini-tower-racers-8116f1", "spt-assets/c093c7458150442fa179bba5cb16dcfe/mini-tower-racers-glna4.png", "2026-11-18", false],
["101 Circuits", "101-circuits-f6133c", "spt-assets/007ceb90643f4e80aa3bb4d6ad68a561/101-circuits-u93q2.jpg", "2026-11-18", false],
["Heartbeat Blind Box: Room of Romance", "heartbeat-blind-box-room-of-romance-fef7b6", "spt-assets/bca6988bfffe4dd59cf324fce683b24e/heartbeat-blind-box-room-of-romance-1d4f3.png", "2026-11-18", false],
["Vice: Magic City Mayhem", "vice-magic-city-mayhem-4ae1ae", "spt-assets/11927aad1a5f46a8847f99fa182ddad0/vice-magic-city-mayhem-b06g6.png", "2026-11-18", false],
["Eternal Exodus", "eternal-exodus-3e2f8d", "spt-assets/ee7a58a7a5da4756a22d37ee5d430d98/eternal-exodus-1o3co.png", "2026-11-17", false],
["Unicorn Academy: Island of Magic", "unicorn-academy-island-of-magic-9d955f", "spt-assets/fb13f06edd404ab380888360fa02c4c7/unicorn-academy-island-of-magic-op5so.jpg", "2026-11-17", false],
["SARUR", "sarur-ca9054", "spt-assets/15aade465e3a411fb0f0bfe36e610e6c/sarur-1i0d4.jpg", "2026-11-17", false],
["Ember and Tide", "ember-and-tide-2f44ec", "spt-assets/e2f531985e45434cb7fa3ac8de7c07d8/ember-and-tide-3caft.jpg", "2026-11-16", false],
["The Bibik's Kart", "bibiks_kart-af35ee", "spt-assets/3f653ca8f095416cbd928ebdb1aec31a/bibiks_kart-v0tfl.png", "2026-11-16", false],
["The Prometheus Saga", "the-prometheus-saga-e93fa2", "spt-assets/70c57a3225d7420a8392a32ec3a8407b/lepopee-du-promethee-1104w.png", "2026-11-16", false],
["Spirit Crossing", "spirit-crossing-215317", "spt-assets/3084f70601404f87bf66464bc3c41a93/spirit-crossing-1dpkj.png", "2026-11-16", false],
["Littlelands", "littlelands-7774b6", "spt-assets/283820c938cc4a928a6f81a16fa95fb4/littlelands-k4zal.jpg", "2026-11-16", false],
["Naïl: Under the Roots", "nail-under-the-roots-e118b5", "spt-assets/e2ff5b99a52c4a3086b18660aedc1c31/nail-under-the-roots-18ini.png", "2026-11-16", false],
["Flowerbank: Roots to Riches", "flowerbank-roots-to-riches-96d4d6", "spt-assets/f27f7c2a510848bc9e729cad19266746/flowerbank-roots-to-riches-cb3io.jpg", "2026-11-16", false],
["Duskshore: Coastal Courier", "duskshore-coastal-courier-b84e90", "spt-assets/eb3c89dccdab4db585d963557b4970a7/duskshore--coastal-courier-rru7n.jpg", "2026-11-16", false],
["OriginArts", "originarts-1eb24b", "spt-assets/64ce6f12ea5a442b8eee35c6043cab58/originarts-z16ls.jpg", "2026-11-16", false],
["Global Conflict Simulator", "global-conflict-simulator-0cda76", "spt-assets/11114032e9ad4ee5bf117ed5ec0c6207/global-conflict-simulator-qmy4n.jpg", "2026-11-15", false],
["Xenobiome Command", "xenobiome-command-9e42ee", "spt-assets/d5cf574c959b4d49bd8dc194bf71cb33/xenobiome-command-p2ofi.jpg", "2026-11-15", false],
["Cats Against Humanity", "cats-against-humanity-df13d2", "spt-assets/7c6419b2ae914d0fbeddaf10f6e9c125/cats-against-humanity-axiqs.jpg", "2026-11-15", false],
["The Last Camp : Dawn", "the-last-camp-dawn-d9e503", "spt-assets/60d7158c01344181a0987d33dd6d029f/the-last-camp--dawn-1f8dg.jpg", "2026-11-15", false],
["Conquest Tactics : Realm of Sin", "conquest-tactics-realm-of-sin-26e8eb", "spt-assets/ac44eddde0a24ebc9666d03a1697cbf1/conquest-tactics--realm-of-sin-1fobh.jpg", "2026-11-14", false],
["Bloop Brigade", "bloop-brigade-5922cd", "spt-assets/3e5787e2a2914384bd4cf9df29194ccc/bloop-brigade-n2h5d.png", "2026-11-14", false],
["Case Unknown: The Complete Files", "case-unknown-the-complete-files-d68a1c", "spt-assets/69b983aa806b475aa8587b16c5ac684d/case-unknown-the-complete-files-773nx.jpg", "2026-11-14", false],
["Oilman OPS", "oilmanops-88f2fa", "spt-assets/5fff63722ba94c05a2a5d067c33155c0/oilmanops-15put.png", "2026-11-13", false],
["Port Solano City: Gangster War", "port-solano-city-gangster-war-db090c", "spt-assets/791ffd3f63f849a08097c8949e2a6a8a/port-solano-city-gangster-war-h49oh.jpg", "2026-11-13", false],
["Drawbacks: Draw. Guess. Sabotage.", "drawbacks-draw-guess-sabotage-0424c5", "spt-assets/346b462d1a4543ccb91c27588d44fd69/drawbacks-draw-guess-sabotage-6urx7.jpg", "2026-11-13", false],
["DERELIKT", "derelikt-80b75e", "spt-assets/eb93bb6c78b94da7965f49b4fb1d7054/derelikt-15qms.png", "2026-11-13", false],
["Simulators with Shotguns", "simulators-with-shotguns-27e0d6", "spt-assets/9c8bed13d286410581791fe4b2a1122b/warhouse-1qi5f.jpg", "2026-11-13", false],
["Iron Blight", "iron-blight-055b1d", "spt-assets/f6129f68d0d6411e89476d4b4896889c/iron-blight-1ug4o.png", "2026-11-13", false],
["So Many Cats!", "so-many-cats-fc75d4", "spt-assets/a9b99d7912154c99b317f5b69894c236/so-many-cats-18wqt.jpg", "2026-11-13", false],
["WW2 Rebuilder", "ww2-rebuilder-00b05d", "spt-assets/207d81d90f1e4846874c9892eb50692e/ww2-rebuilder-1qg9m.png", "2026-11-13", false],
["Boom and Bust: A Minister's Dilemma", "boom-and-bust-a-ministers-dilemma-f5cfeb", "spt-assets/aea103d41b444a37bd236f9282aa7c59/boom-and-bust-a-ministers-dilemma-14dt2.jpg", "2026-11-12", false],
["PROCEDURE ZERO", "procedure-zero-4c90bc", "spt-assets/a5e50108156f4e169ca77fc3c7dd881e/procedure-zero-15a5y.jpg", "2026-11-12", false],
["The Universim", "the-universim-89f2d8", "spt-assets/1e0328bd33924e46ba3edcd40fd7daf1/the-universim-offer-1j7h1.jpg", "2026-11-12", false],
["Apocalypse Cruise", "apocalypse-cruise-c66283", "spt-assets/9722ce1dbb144cd08810ba94c015e81f/apocalypse-cruise-lmswd.jpg", "2026-11-12", false],
["Main Sequence", "main-sequence-c0393e", "spt-assets/b57ccc804f8c4ce6b9e9445891127616/main-sequence-1na7f.png", "2026-11-12", false],
["Ravenspire", "ravenspire-fcadb2", "spt-assets/b7ae44ab71a149f59da749933722d04c/ravenspire-138o8.jpg", "2026-11-12", false],
["CampingSim", "campingsim-211008", "spt-assets/e27e0fe02e3345868a9d43ed03066226/campingsim-n1gb0.jpg", "2026-11-12", false],
["Knightica", "knightica-3be45c", "spt-assets/357100ca5613420e98208c5f14585e9d/knightica-1nuxm.png", "2026-11-12", false],
["Pro Basketball Manager 2027", "pro-basketball-manager-2027-875b40", "spt-assets/46a36ab7ca874c9bbce5ae2a626615f5/pro-basketball-manager-2027-bbven.png", "2026-11-12", false],
["Fakin It XL", "fakin-it-xl-568932", "spt-assets/ca12008f8de1417daa1adbb4d2a90834/fakin-it-xl-5l3z6.jpg", "2026-11-12", false],
["Hazard Levels", "hazard-levels-605952", "spt-assets/6d417ebf274b4e88b1cc6ce7a940de14/hazard-levels-850ra.png", "2026-11-12", false],
["Limit Shoot", "limit-shoot-d3a13a", "spt-assets/6485fafe668a4d0391981cef0eb4e6e2/limit-shoot-nj42f.png", "2026-11-12", false],
["White Whisper", "white-whisper-cd1c54", "spt-assets/46fc27a8d34142878ee99f5499c61ae2/white-whisper-jbczc.png", "2026-11-11", false],
["Wall World Strategy", "wall-world-strategy-27e9a3", "spt-assets/30b8f00cf29444208df12f39e2459293/wall-world-strategy-1d208.png", "2026-11-11", false],
["BLACKOUT", "blackout-f646ef", "spt-assets/ca229ce103e044b3b87bfe6dddd7f757/blackout-mdsnm.jpg", "2026-11-11", false],
["Eldritch Descent X", "eldritch-descent-x-bae6b8", "spt-assets/b1e9118ae2814bb9a065e8e009173a71/eldritch-descent-x-1bdap.jpg", "2026-11-11", false],
["Midnight Road", "midnight-road-c148bf", "spt-assets/a791e781459c4a21913984da831d2acf/midnight-road-xxh21.jpg", "2026-11-11", false],
["Void Reaver", "void-reaver-a0c86a", "spt-assets/d6d2ab0bb9834512aa9afc8038c89ede/void-reaver-5xk8a.png", "2026-11-11", false],
["Glibber Cup: Beach Volleyball", "glibber-cup-beach-volleyball-78b5b1", "spt-assets/2c191daf883f460596bbf44649ddd56a/glibber-cup-1lukj.jpg", "2026-11-10", false],
["The Ripe Blood Anthology: This World Is Just for the Two of Us", "the-ripe-blood-anthology-this-world-is-just-for-the-two-of-us-f6adcf", "spt-assets/cbe56b0bf9f24473ac0e843de2ebf550/the-ripe-blood-anthology-this-world-is-just-for-the-two-of-us-ex499.png", "2026-11-10", false],
["Shrek 2 Remastered", "shrek-2-remastered-f5f6a6", "spt-assets/d79bcf4dd95c44b0ab6af502269a0b4e/shrek-2-remastered-va33v.jpg", "2026-11-10", false],
["Football Manager 27", "football-manager-27-391032", "spt-assets/be4bec86be564b77a6ce19e7eb807381/football-manager-27-zlod0.jpg", "2026-11-10", false],
["Hillbilly Racing", "hillbilly-racing-de6812", "spt-assets/73684f26a5df492cb22bcc51ac6e4582/hillbilly-racing-1a42j.png", "2026-11-10", false],
["A Needle In A Haystack", "needle-in-a-haystack-43a784", "spt-assets/33b1d9dd91e24df89e88327aea36bb61/needle-in-a-haystack-1tktq.jpg", "2026-11-09", false],
["Furyball: Rogue Revenge", "furyball-rogue-revenge-979a5f", "spt-assets/4574062ba46f47e087d429cd055f1baf/furyball-rogue-revenge-kn50y.jpg", "2026-11-09", false],
["Cat-Astrophy", "catastrophy-0a35aa", "spt-assets/eba6282e390f48a9ac76792b2e2bedbd/catastrophy-txq66.png", "2026-11-09", false],
["Avalon: Legacy Edition", "avalon-legacy-edition-52ceab", "spt-assets/2d8a13fc03604e7d944affab8e6654fc/avalon-legacy-edition-1atwn.jpg", "2026-11-09", false],
["SnowBound", "snowbound-385638", "spt-assets/94d1c259e1fc4277873b04382fe2c5d1/snowbound-kd04p.jpg", "2026-11-09", false],
["Cinema Theater Tycoon", "cinema-theater-tycoon-c5adf9", "spt-assets/081f735d252d47efabcf1b8ee18e2802/cinema-theater-tycoon-p5azc.png", "2026-11-09", false],
["Camping Resort Simulator", "camping-resort-simulator-979b70", "spt-assets/f23656ceac3f45b0bf1728b998c5633a/camping-resort-simulator-122j0.jpg", "2026-11-08", false],
["Physical Yut", "physical-yut-372fd5", "spt-assets/6e350802b2394a94a2c7f855cfca1156/physical-yut-xf5x6.png", "2026-11-08", false],
["Lizard Lady vs The Aliens", "lizard-lady-vs-the-aliens-722ef4", "spt-assets/e8aa2fa0211f449c8cc3fdb277169f45/lizard-lady-vs-the-aliens-lb36f.png", "2026-11-08", false],
["Obra Urbana", "obra-urbana-83b83e", "spt-assets/d8568fb4e9ac4da09e12601b68a06580/obra-urbana-1x2k3.png", "2026-11-07", false],
["Heroes of the Forgotten Land", "heroes-of-the-forgotten-land-d301f7", "spt-assets/9255655e53a74d0b827700f42b3ae12d/heroes-of-the-forgotten-land-1hbd9.jpg", "2026-11-07", false],
["Skl Survivor", "skl-survivor-cc7ead", "spt-assets/5f277af0b3644110b1c03e2d8f96a41c/skl-survivor-3u07o.png", "2026-11-07", false],
["The Collector's Legacy", "the-collectors-legacy-20277b", "spt-assets/bf50f4e24c804bd7bea3a934579e301c/the-collectors-legacy-1b8z8.png", "2026-11-06", false],
["Ravenford: The Last Raven Warden", "ravenford-the-last-raven-warden-0443b4", "spt-assets/7769a68c917c4a8eaeacd3ee2f760af7/ravenford-the-last-raven-warden-1vtqr.jpg", "2026-11-06", false],
["Corner Convenience Store", "corner_convenience_store-5a0970", "spt-assets/c76bf54e379349f282fee1a8f5210e62/corner_convenience_store-rfgd5.jpg", "2026-11-06", false],
["KICKDOWN: Highway Traffic Racing", "kickdown-highway-traffic-racing-fc8a87", "spt-assets/1acf187987da4210810ed43a80504e27/kickdown-highway-traffic-racing-nf1zg.jpg", "2026-11-06", false],
["DPORT Pro Skimboarder", "dport-pro-skimboarder-e99f70", "spt-assets/097adf68ae0e49c88765a1f3be23eb61/dport-pro-skimboarder-krep7.png", "2026-11-06", false],
["Gecko Gods", "gecko-gods-afabd3", "spt-assets/ca2f9b31c4eb4ba4b9f92b4e1427d803/gecko-gods-1mkad.png", "2026-11-06", false],
["Zeal", "zeal-bbcba2", "spt-assets/ae4a7664f7a24dbfb6cd2996c644a09c/zeal-1bdo1.png", "2026-11-06", false],
["Ping Pong Rumble!", "ping-pong-rumble-a9e56c", "spt-assets/c73b4c3c1ebd4990b942d6438bb4df7e/ping-pong-rumble-1mhea.jpg", "2026-11-05", false],
["Cash is King! Business Simulator", "cash-is-king-business-simulator-a674ab", "spt-assets/105720ce490c4f39bca5b061959fec16/cash-is-king-business-simulator-tu4it.jpg", "2026-11-05", false],
["Tidy Up The Gun Club", "tidy-up-the-gun-club-070c16", "spt-assets/38093f87e49848f59405512d390fd189/tidy-up-the-gun-club-zncl2.png", "2026-11-05", false],
["Flotsam", "flotsam-266287", "spt-assets/5c36b876e80d4285b9993947efeeaf2b/flotsam-1yczl.jpg", "2026-11-05", false],
["Truck World: Australia", "truck-world-australia-3c2185", "spt-assets/9c177ee535e74126a72084aa2dd3c3b7/truck-world-australia-14fli.jpg", "2026-11-05", false],
["Faraway", "faraway-68fee8", "spt-assets/512e698bc50240ef8aef6a4e95fe29bf/faraway-plwx7.jpg", "2026-11-05", false],
["Psycho-Sleuth", "psycho-sleuth-d86a1d", "spt-assets/b4e2eeac72dc4f15bb35d6bc1274b2ed/psycho-sleuth-2c7lw.png", "2026-11-05", false],
["Contractors of Fortune: Deniable Work, 1980 to 2000", "contractors-of-fortune-deniable-work-1980-to-2000-f80bf5", "spt-assets/90d60aee2da041879a2120ff45e847ff/contractors-of-fortune-deniable-work--1980-to-2000-i9xzl.jpg", "2026-11-05", false],
["Medieval Merge", "medieval-merge-422a83", "spt-assets/51124793fae440928fd82323fe3cd0fa/medieval-merge-18qlh.jpg", "2026-11-05", false],
["ZephRun", "zephrun-8284a4", "spt-assets/4f5d8fe956614feda1fe335da0d52462/zephrun-ynrqp.png", "2026-11-05", false],
["Sango Heroes", "sango-heroes-84694a", "spt-assets/7802c8d589e64efcb45e71cc92ef4120/sango-heroes-cactm.jpg", "2026-11-05", false],
["Red Glare The Reckoning", "red-glare-the-reckoning-b309cc", "spt-assets/58cf580871b74a1cac31c305712676fe/red-glare-the-reckoning-14ube.jpg", "2026-11-04", false],
["Razor Squadron", "razor-squadron-fdb747", "spt-assets/5c988bb0a82845a48b6d7b3690affac3/razor-squadron--epic-games-store-167m7.jpg", "2026-11-04", false],
["Football B-side", "football-bside-006d26", "spt-assets/9e36c095af4e46f2a635d63bf206942d/football-bside-imdcs.png", "2026-11-04", false],
["VOID/BREAKER", "voidbreaker-bcdd11", "spt-assets/e2d900f57c254c9e9bda005b58fac44a/voidbreaker-1o0rr.jpg", "2026-11-04", false],
["Post-Utopia: Europe2999", "postutopia-europe2999-1e45b0", "spt-assets/c8a0cca85146499a89eb1a2373191e3e/postutopia-europe2999-1rq6q.png", "2026-11-04", false],
["Tattoo Shop Simulator", "tattoo-shop-simulator-b27112", "spt-assets/287fb44554634e01b998032edec136c0/tattoo-shop-simulator-2q0k4.jpg", "2026-11-04", false],
["Lost Twins 2", "lost-twins-2-bf7c81", "spt-assets/3f9484be084f4b4e8c45f8f8f7eed992/lost-twins-2-11xq4.png", "2026-11-04", false],
["Strike Star", "strike-star-520fc2", "spt-assets/2880fb2528254c03bae5be221ac9f8f2/strike-star-1e7ku.jpg", "2026-11-04", false],
["Warehouse Bots", "warehouse-bots-ad9042", "spt-assets/b77c5328b3284bb291f2b0cd113a72c4/warehouse-bots-ltt92.png", "2026-11-03", false],
["Deadly Match", "deadly-match-8b6a85", "spt-assets/388c950a58d146ba849ff951ab236188/deadly-match-1yfve.png", "2026-11-03", false],
["Loftia", "loftia-2b7234", "spt-assets/fefb6f8d353744039875b47cccadacbd/loftia-15mao.jpg", "2026-11-03", false],
["HELIOBANE", "heliobane-ad6470", "spt-assets/f659d651941846cbb459cd97065fb2c1/heliobane-1hpuz.png", "2026-11-02", false],
["TonightSky", "tonightsky-565acb", "spt-assets/ad156ba745ac4ab1bbb81db93c7b818f/tonightsky-1plle.png", "2026-11-01", false],
["European Truck Manager", "european-truck-manager-63d67b", "spt-assets/1eb0a8ffef6e4d4d88cb8470a08cf613/european-truck-manager-p3eim.png", "2026-11-01", false],
["GuangQi", "guangqi-9b19eb", "spt-assets/d5cb78efe96f41d0983fb0ab43d4e20d/guangqi-1nrxp.png", "2026-11-01", false],
["Crazy Mini Racers", "crazy-mini-racers-c45c6d", "spt-assets/d2e05780935f4d539715ea1ab551327f/crazy-mini-racers-ayyen.jpg", "2026-11-01", false],
["Ringwold: The Last Collector", "ringwold-the-last-collector-29fbe9", "spt-assets/c785f9a55b244608b36f84ebf4cab336/ringwold-the-last-collector-1mc4s.png", "2026-11-01", false],
["LeMrosh in the Lazy Kingdom", "lemrosh-in-the-lazy-kingdom-478809", "spt-assets/4780301b489242fcafd805233e2c782b/lemrosh-in-the-lazy-kingdom-d1yi8.png", "2026-11-01", false],
["Goblins At The Gates", "goblins-at-the-gates-42ab2e", "spt-assets/5a6ecc4a4a654ff8a8fbef8ec4333955/goblins-at-the-gates-1e67f.jpg", "2026-10-31", false],
["SCAM", "scam-d9dbbf", "spt-assets/069f22dc13df478dbfc0a782097b6aaf/scam-1217j.jpg", "2026-10-31", false],
["Ballerspiel", "ballerspiel-d7f196", "spt-assets/bc70ddf73a5c4408b73538da8ef67b26/ballerspiel-11tuc.png", "2026-10-31", false],
["Crazy Poke Button", "crazy-poke-button-e77d09", "spt-assets/5b2909ce379e4debb9b331c183277e27/crazy-poke-button-4cj8g.png", "2026-10-31", false],
["ImpossiBot", "impossibot-9cd8b3", "spt-assets/f6adae157d904bb8978298d5d981bfcd/impossibot-3lil4.png", "2026-10-31", false],
["Agentos", "agentos-73f365", "spt-assets/68ef0010353c4c1385e0883d9be0e03a/agentos-1mj70.png", "2026-10-30", false],
["Mafia: Blood & Honor", "mafia-blood-and-honor-8974fe", "spt-assets/30caf24b8b784fd9885a82afaaf53fae/mafia-blood-and-honor-ubnla.jpg", "2026-10-30", false],
["Courtside Idle", "courtside-idle-d68bfb", "spt-assets/59878d75df6d4340badbd6b7c5a49ced/courtside-idle-p563c.png", "2026-10-30", false],
["Knuckleball: Free Kick Football", "knuckleball-free-kick-football-f9f814", "spt-assets/c8c14c79d41c46b98c43c2c3cce3bf7b/knuckleball-free-kick-football-1siis.jpg", "2026-10-30", false],
["MoonlightWitch", "moonlightwitch-855d75", "spt-assets/1ca9a0303e0844f6aa0a95b45fd74d8f/moonlightwhich-rsjds.png", "2026-10-30", false],
["The Golden Caravan", "the-golden-caravan-ff4ca9", "spt-assets/f294302163c946d7a3705e44bf815d96/the-golden-caravan-ttjm2.png", "2026-10-30", false],
["District Null", "district-null-1d1751", "spt-assets/67d1086681184574ba1bcc2a329cdb0e/district-null-17mtm.jpg", "2026-10-30", false],
["RC Tandems", "rc-tandems-845b42", "spt-assets/099c71e2312b4eb6bf7c2502e440f4c8/rc-tandems-90dfq.png", "2026-10-30", false],
["Pocket Warzone", "pocket-warzone-fc69da", "spt-assets/fbe57d96cd9c462689145852b0e0053e/pocket-warzone-g2ibx.jpg", "2026-10-30", false],
["Good Children Say Grace", "good-children-say-grace-41aaa2", "spt-assets/f303c9c3144b45599d4498a946269e9c/good-children-say-grace-6qv99.png", "2026-10-29", false],
["Cricket Manager 27", "cricket-manager-27-39767c", "spt-assets/329298e292e4424790020b565a8d6d46/cricket-manager-27-1icbq.png", "2026-10-29", false],
["Dead Party", "dead-party-faae12", "spt-assets/9d885ee5565240079eac2f7c73a7965f/dead-party-1sod4.jpg", "2026-10-29", false],
["Terrible Lizards", "terrible-lizards-4527d2", "spt-assets/c43ec8581acb4360889debeddf2f3b82/terrible-lizards-f1g56.jpg", "2026-10-29", false],
["Marshmallow & CO", "marshmallow-and-co-bea867", "spt-assets/c4483ef925a7454eb66d054162d00c8e/marshmallow-and-co-1asp1.jpg", "2026-10-29", false],
["As Long As She Forgot", "as-long-as-she-forgot-f71fa7", "spt-assets/222fb7804a3447be891fe98973119de8/as-long-as-she-forgot-16kfa.png", "2026-10-29", false],
["Anvil Life", "anvil-life-cacfb1", "spt-assets/0849ffc78147498f8278d52f688ddbaf/anvil-life-1ngw7.jpg", "2026-10-29", false],
["Titanium Court", "titanium-court-b0caa6", "spt-assets/5159b6f76a7047b3acb08dfcb91ce70a/titanium-court-hsxly.jpg", "2026-10-29", false],
["The Wolf Among Us Remastered", "the-wolf-among-us-remastered-73d444", "spt-assets/ad333c12d5394332a9d679831f2bb7f4/the-wolf-among-us-remastered-11u8c.png", "2026-10-29", false],
["The Zibbo Show", "the-zibbo-show-cb17fd", "spt-assets/84005615f8e4463a9cd7874e0a936e33/the-zibbo-show-is1eh.jpg", "2026-10-29", false],
["MXGP 26 - The Official Game", "mxgp-26-ca31d4", "spt-assets/9df52e8b51184513bfe67830e816cd54/mxgp-26--the-official-game-1kt7w.jpg", "2026-10-29", false],
["The Last Tuesday", "the-last-tuesday-b12a17", "spt-assets/020efb355b9441b1a1c8e9b0ae62e389/the-last-tuesday-1d2my.jpg", "2026-10-28", false],
["While Shifu's Away: Senior Sister, I've Fallen for You!", "while-shifu-is-away-senior-sister-i-have-fallen-for-you-afaa3c", "spt-assets/3d82b1ce2b934d46ab82cd550085b612/while-shifu-is-away-senior-sister-i-have-fallen-for-you-3h18b.jpg", "2026-10-28", false],
["Vice Signal", "vice-signal-9f5e5f", "spt-assets/c9b74b4f58a042bd8616ed0802563ca0/vice-signal-w8v2v.jpg", "2026-10-28", false],
["My Peach blossom luck", "my-peach-blossom-luck-658281", "spt-assets/ffae2a8660cd474bae5428f94c802f8a/my-peach-blossom-luck-1icfd.png", "2026-10-28", false],
["Broke Wizards", "broke-wizards-42bfa8", "spt-assets/03ce3a8307554cd880e3f9286abab9a2/broke-wizards-n1zhu.png", "2026-10-28", false],
["ZERO Sievert", "zero-sievert-c1f8d9", "spt-assets/bed5531f51424896aec5d54de3144529/zero-sievert-tw4qu.jpg", "2026-10-28", false],
["Inearth", "inearth-b859f4", "spt-assets/22a6333be35e451e9f88c793a3967eb8/inearth-1d3k9.png", "2026-10-27", false],
["Remothered: Red Nun's Legacy", "remothered-red-nuns-legacy-65d7b9", "spt-assets/d20ac4d2ee164290a1dc6592af47fa88/remothered-red-nuns-legacy-1kvul.jpg", "2026-10-27", false],
["Starlight Garden", "starlight-garden-6522d7", "spt-assets/9bf691ff6f7044e89e3c23fe296b8e05/starlight-garden-17lc3.jpg", "2026-10-27", false],
["VAMPIR", "vampir-1aa152", "spt-assets/fdef32f1a3fe42c7abc71078dd002bbc/vampir-nctah.jpg", "2026-10-27", false],
["Abiotic Factor - Mod Editor", "abiotic-factor-mod-editor-3b7438", "spt-assets/e0bd4bf264434636bb8e1dd477ea7788/abiotic-factor-mod-editor-1vhu1.png", "2026-10-26", false],
["Fangtopia", "fangtopia-7911bb", "spt-assets/7b6803ec52fc4a8a86a439676e8ec5fd/fangtopia-1ado0.jpg", "2026-10-26", false],
["Color Fear", "color-fear-49bdee", "spt-assets/c3726bcbf6a34767bc1d108348ec095b/color-fear-1wl20.png", "2026-10-26", false],
["The Cable Guy", "the-cable-guy-8f4e0b", "spt-assets/93395571f98c4b658f639acee6612387/the-cable-guy-b799c.jpg", "2026-10-26", false],
["Starfarer", "starfarer-19422d", "spt-assets/92814fada31f4c6384ce0cb2aa913666/starfarer-1fnrs.png", "2026-10-25", false],
["Swordtide: Age of Immortals", "swordtide-age-of-immortals-fc9069", "spt-assets/02468e9d381b4784abf2c879fad4d891/swordtide-age-of-immortals-aev7n.jpg", "2026-10-24", false],
["Backrooms Realms", "backrooms-realms-d21947", "spt-assets/5117f09145d04931986dc955b70d63f0/backrooms-realms-12xt2.jpg", "2026-10-23", false],
["Warrior Cats: Clans of the Forest", "warrior-cats-clans-of-the-forest-6e00fa", "spt-assets/b1a76d02b90c48329582a15565900e6c/warrior-cats-clans-of-the-forest-17lw8.png", "2026-10-23", false],
["Emerald Burst", "emerald-burst-c1a6cc", "spt-assets/8c0fa1aa7c31446c9615bc1eae445b05/emerald-burst-y6s9d.jpg", "2026-10-23", false],
["Chronicles of Veldoria", "chronicles-of-veldoria-6591be", "spt-assets/e4ad4784169b4cc3bf25579f0d2c54b0/chronicles-of-veldoria-hg0ar.png", "2026-10-23", false],
["Bohnice - Within the Mind", "bohnice-within-the-mind-6d0726", "spt-assets/ecc0c733aa284797bcb637229d5b5e62/bohnice--within-the-mind-1nood.jpg", "2026-10-23", false],
["Subway Loop", "subway-loop-531e45", "spt-assets/1e257fbfa5e44de9aaddd5497278c6ff/subway-loop-1qshb.jpg", "2026-10-23", false],
["AI Digital Human Lab", "ai-digital-human-lab-884f3b", "spt-assets/1694576a00d24a548548f71c1b29426a/ai-digital-human-lab-plu4e.jpg", "2026-10-22", false],
["Courier of the Dead", "courier-of-the-dead-a4dcd9", "spt-assets/d7fd6e5b2a3d47afb250e5ae7028105e/courier-of-the-dead-tjg6d.png", "2026-10-22", false],
["Wondering Heart", "wondering-heart-411758", "spt-assets/4b4d027289464943a73640029c3a2423/wondering-heart-1lqha.jpg", "2026-10-22", false],
["Zero Stress King: Idle Defense", "zero-stress-king-idle-defense-9c4b50", "spt-assets/8551326ca58f4d7ca32ce1c618ec92f5/zero-stress-king-idle-defense-8uj9w.png", "2026-10-22", false],
["Buster: Carrot Town Chronicles", "buster-carrot-town-chronicles-0ae40d", "spt-assets/ac3ac7148a6a451b863e1c381f9d8e43/buster-carrot-town-chronicles-1vl0n.jpg", "2026-10-22", false],
["Gold Miner Online: Claw Chaos", "gold-miner-online-claw-chaos-542d05", "spt-assets/4d3afe169e334bfabc62035ea4cc5dbb/gold-miner-online-claw-chaos-17wc8.jpg", "2026-10-22", false],
["Home - A Unique Horror Adventure", "home-19212a", "spt-assets/46fc0cdb9f164a848e916249a8f68fc7/home-1f6qi.png", "2026-10-22", false],
["REAL ESTATE Simulator - FROM BUM TO MILLIONAIRE", "real-estate-simulator-from-bum-to-millionaire-b23da7", "spt-assets/a420762443074195b12de3a8033c8bf4/real-estate-simulator--from-bum-to-millionaire-limrj.jpg", "2026-10-22", false],
["Otherside Tapes: Favela", "otherside-tapes-favela-77bd36", "spt-assets/93061fbe234e41b697a345c266525ca7/otherside-tapes-favela-zlo8b.jpg", "2026-10-22", false],
["Escape From Cluckov 2", "escape-from-cluckov-2-b5746a", "spt-assets/2bb05cdc9efb443cb09c778af9d6dbf2/keep-her-safe-w90gj.png", "2026-10-22", false],
["Aftertide: Lost Depth Survival", "aftertide-lost-depth-survival-e9b16b", "spt-assets/8c0e9689fb92479c8e15745919d7b089/aftertide-lost-depth-survival-h396q.jpg", "2026-10-22", false],
["Wrestle Bounce Online", "wrestle-bounce-online-618ec2", "spt-assets/4a44d04a1d2d4b56baf7b402bc43f3ce/wrestle-bounce-online-15n9y.jpg", "2026-10-21", false],
["Cozy Grove: Camp Spirit", "cozy-grove-camp-spirit-d2520f", "spt-assets/e1081f654f8443b8a6204ebb7acf068f/cozy-grove-camp-spirit-1wgjo.jpg", "2026-10-21", false],
["Dimhaven - The Lost Source", "dimhaven-the-lost-source-8f6bb4", "spt-assets/23f8e61232f54513b410eb56f3526d50/dimhaven--the-lost-source-13l0i.png", "2026-10-21", false],
["Dead Week", "dead-week-09b4c6", "spt-assets/fcfaef3f07f6443987d8619ac3b284fb/dead-week-1jpzd.png", "2026-10-21", false],
["The Killing Stone", "the-killing-stone-6a1e24", "spt-assets/12fff78293604ea7880b06629f4d4752/the-killing-stone-a0ud0.png", "2026-10-21", false],
["Hippocratic Chaos", "hippocratic-chaos-86b081", "spt-assets/af783f13f9294496a183647275a477bd/hippocratic-chaos-r9prd.jpg", "2026-10-21", false],
["CatGirl Survivor Complete Edition", "catgirl-survivor-complete-edition-59b8ab", "spt-assets/34a4646e8b744654b30c1e4a320ad42a/catgirl-survivor-complete-edition-1it48.jpg", "2026-10-21", false],
["DynaBomber", "dynabomber-741704", "spt-assets/0f2e99b4f63d4b5e829e0b8e2e94c3fd/dynabomber-1gm1i.jpg", "2026-10-21", false],
["Hauntbound: The Hollow Book", "hauntbound-the-hollow-book-56bd5c", "spt-assets/2b688a2db8764017bd9142e68b14b856/hauntbound-the-hollow-book-m3mbc.png", "2026-10-20", false],
["Alien Market Simulator", "alien-market-simulator-c98c2b", "spt-assets/3d69f4ec8c6445d5915898d88e8986da/alien-market-simulator-1crut.png", "2026-10-20", false],
["CANDYLAND: Sweet Survival", "candyland-sweet-survival-97c3b3", "spt-assets/47cb4ca05b1947ffb09dd0c3d680b148/candyland-sweet-survival-1puhm.jpg", "2026-10-20", false],
["IRON FURY", "iron-fury-2405f3", "spt-assets/0d768eb4463249e3a1dfa4b65d0e1b28/iron-fury-5pm4y.jpg", "2026-10-20", false],
["Welcome, Whatever You Are", "welcome-whatever-you-are-c2e268", "spt-assets/fe06183affeb4da2be3564d917649a93/welcome-whatever-you-are-1jdxv.jpg", "2026-10-19", false],
["Stygian Dungeon - Crypts of Chaos", "stygian-dungeon-crypts-of-chaos-37ef68", "spt-assets/31134754b3244ec3a6114c933d04c350/stygian-dungeon--crypts-of-chaos-7wcbp.png", "2026-11-08", false]
].map(([name,slug,img,date,free])=>({name,slug,image:img?'https://cdn1.epicgames.com/'+img:'',date,free}));
const epicName=s=>String(s||'').replace(/[™®©]/g,'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const epicPage=s=>typeof s==='string'&&/^[\w-]+$/.test(s||'')?'https://store.epicgames.com/en-US/p/'+s:'';
const epicPhoto=s=>/^https:\/\/(?:cdn[0-9]*\.epicgames\.com|cdn[0-9]*\.unrealengine\.com)\//i.test(s||'')?s:'';
const epicBase=s=>s&&!/\b(demo|trial|DLC|addon|upgrade|deluxe|premium edition|soundtrack|bundle|playtest|season pass|test server|beta)\b/i.test(s);
const epicEntries=VERIFIED_PRODUCT_REGISTRY.filter(e=>!e.stores||e.stores.includes('epic'));
const epicStore=createStoreCache(country=>PS_LOCALE_MAP[country]?.currency);
let epicPause=0;
async function epicCached(key,ttl,load){
 const cached=getCached(key);
 if(cached)return cached;
 return shared(key,async()=>{
   const value=await load();
   if(value)setCached(key,value,ttl);
   return value;
 });
}
async function epicGiveaways(country){
 return epicCached('give13:'+country,180000,async()=>{
  const r=await fetch('https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country='+country+'&allowCountries='+country);
  if(!r.ok)throw Error('promotions');
  const elements=(await r.json()).data.Catalog.searchStore.elements,rows=[];
  for(const g of elements){
   if(!g.title||!g.categories?.some(c=>c.path==='games')||g.categories.some(c=>/addons|dlc|demo/i.test(c.path)))continue;
   const current=g.promotions?.promotionalOffers||[],upcoming=g.promotions?.upcomingPromotionalOffers||[];
   for(const group of [...current,...upcoming])for(const p of group.promotionalOffers||[]){
    const start=Date.parse(p.startDate),end=Date.parse(p.endDate),total=g.price?.totalPrice;
    if(!(start<end&&end>Date.now())||p.discountSetting?.discountPercentage!==0||p.discountSetting.discountType!=='PERCENTAGE')continue;
    const gift=current.includes(group);
    if(gift && (start>Date.now()||total?.discountPrice!==0||total.currencyCode!==PS_LOCALE_MAP[country].currency))continue;
    if(!gift&&start<=Date.now())continue;
    const slug=g.productSlug||g.offerMappings?.[0]?.pageSlug||g.catalogNs?.mappings?.[0]?.pageSlug;
    const img=g.keyImages?.find(x=>/wide|landscape/i.test(x.type))||g.keyImages?.[0];
    rows.push({name:g.title,start,end,gift,upcoming:!gift,image:epicPhoto(img?.url),
      url:epicPage(slug)||'https://store.epicgames.com/en-US/free-games'});
   }
  }
  return rows;
 }).catch(()=>null);
}
// Only read structured listing records from the public store page, never execute site scripts.
function epicListings(html){
 const match=html.match(/streamController\.enqueue\(("(?:[^"\\]|\\.)*")\)/);
 if(!match)return [];
 const a=JSON.parse(JSON.parse(match[1]));
 if(!Array.isArray(a))return [];
 const field=(obj,key)=>a[obj?.['_'+a.indexOf(key)]];
 const records=[];
 for(const obj of a){
  if(!obj||typeof obj!=='object'||field(obj,'offerType')!=='BASE_GAME'||field(obj,'isSubscription')||field(obj,'isProductBundle'))continue;
  const name=field(obj,'title'),slug=field(obj,'pageSlug'),c=field(field(obj,'purchase'),'current');
  if(!epicBase(name)||!epicPage(slug)||field(c,'type')!=='AVAILABLE'||field(c,'offerLifecycleState')!=='RELEASE')continue;
  const price=field(c,'price'),free=field(price,'type')==='CLAIM'&&field(price,'rawPrice')===0&&!field(c,'discount');
  const image=epicPhoto(field(field(field(obj,'media'),'offerImageWide'),'url'));
  records.push({name,slug,image,date:String(field(obj,'releaseDate')||field(obj,'pcReleaseDate')||'').slice(0,10),free});
 }
 return records;
}
async function epicFresh(){
 return epicCached('epic-front13',3600000,async()=>{
  const sets=await Promise.all(['','browse?category=Game&count=42','browse?priceTier=tierFree&category=Game&count=42'].map(async path=>{
   try{
    const resp=await fetch('https://store.epicgames.com/en-US/'+path);
    return resp.ok?epicListings(await resp.text()):[];
   }catch{return [];}
  }));
  return sets.flat();
 });
}
async function epicPost(path,body){
 if(Date.now()<epicPause||!ITAD_API_KEY)throw Error('pricing paused');
 const r=await fetch('https://api.isthereanydeal.com/'+path+(path.includes('?')?'&':'?')+'key='+encodeURIComponent(ITAD_API_KEY),
  {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(r.status===429)epicPause=Date.now()+Math.max(60000,(Number(r.headers.get('retry-after'))||300)*1000);
 if(!r.ok)throw Error('pricing unavailable');
 return r.json();
}
async function lookupEpicTitle(title){
 const key='epic-title:'+titleKey(title);
 const prior=getCached(key);
 if(prior)return prior;
 return shared(key,async()=>{
   if(!ITAD_API_KEY||Date.now()<epicPause)return null;
   const result=await fetch('https://api.isthereanydeal.com/games/lookup/v1?key='+encodeURIComponent(ITAD_API_KEY)+'&title='+encodeURIComponent(title));
   if(result.status===429)epicPause=Date.now()+300000;
   if(!result.ok)return null;
   const game=(await result.json())?.game;
   if(!exactGame(game,title))return null;
   setCached(key,game,21600000);
   return game;
 });
}
async function epicMatches(){
 await Promise.race([refreshSteam().catch(()=>{}),new Promise(r=>setTimeout(r,1800))]);
 const titles=[...new Map([...epicSeeds,...(getCached('epic-front13')||[])].map(g=>[g.slug,g])).values()];
 const byName=new Map(titles.map(g=>[epicName(g.name),g]));
 const allById=new Map(steamList('all').map(g=>[String(g.id),g]));
 for(const entry of VERIFIED_PRODUCT_REGISTRY){
  const id=String(entry.steamAppId||'');
  if(id&&!allById.has(id))allById.set(id,{id,name:entry.title,image:'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/'+id+'/header.jpg'});
 }
 const steam=[...allById.values()].filter(g=>epicBase(g.name)&&/^\d+$/.test(g.id));
 let incomplete=false;
 const matches=new Map();
 for(const [pool,viaSteam] of [[steam,true],[titles,false]]){
  for(let i=0;i<pool.length;i+=180){
   const part=pool.slice(i,i+180),ids=part.map(g=>viaSteam?'app/'+g.id:g.name);
   const dict=await epicPost(viaSteam?'lookup/id/shop/61/v1':'lookup/id/title/v1',ids).catch(()=>null);
   if(!dict){incomplete=true;continue;}
   for(const [k,id] of ids.entries()){
    const gid=dict[id];
    if(typeof gid!=='string'||!/^[-a-f0-9]{36}$/i.test(gid))continue;
    if(matches.has(gid)){
     const previous=matches.get(gid);
     if(!viaSteam&&previous.steamId)matches.set(gid,{...part[k],steamId:previous.steamId});
     continue;
    }
    const g=part[k],base=byName.get(epicName(g.name));
    matches.set(gid,viaSteam?{...(base||g),steamId:g.id}:g);
   }
  }
 }
 // A game can be listed under different Steam and Epic records.
 await addEpicMatches(matches,epicEntries,async ids=>{
   const result=await epicPost('lookup/id/shop/16/v1',ids).catch(()=>null);
   if(!result)incomplete=true;
   return result;
 },lookupEpicTitle);
 const records=[...matches].filter(([,g])=>{
   const entry=VERIFIED_BY_STEAM_ID.get(String(g.steamId));
   return !requiresEpicPurchaseCheck(entry?.slug) && !requiresEpicPurchaseCheck(g.slug);
 });
 if(records.length)setCached('epic-ids13',records,incomplete?180000:21600000);
 return records;
}
async function epicRefresh(country){
 if(!ITAD_API_KEY)return;
 const key='epic-offers13:'+country;
 return shared(key,async()=>{
  const ids=getCached('epic-ids13')||await shared('epic-ids13',epicMatches);
  const rows=new Map((getCached(key)||[]).filter(g=>Date.now()-Date.parse(g.verifiedAt)<21600000 &&
    (!g.end||g.end>Date.now())).map(g=>[g.gid,g]));
  for(let i=0;i<ids.length;i+=180){
   const batch=new Map(ids.slice(i,i+180).filter(([id])=>{
     const row=rows.get(id);
     return !row||Date.now()-Date.parse(row.verifiedAt)>=900000;
   }));
   if(!batch.size)continue;
   const results=await epicPost('games/prices/v3?shops=16&country='+country,[...batch.keys()]).catch(()=>null);
   if(!Array.isArray(results))continue;
   for(const row of results){
    const g=batch.get(row?.id),d=epicOffer(row,country);
    if(!g||!d)continue;
    const url=epicPage(g.slug)||d.url;
    if(!/^https:\/\/(?:[\w-]+\.)*(?:isthereanydeal\.com|epicgames\.com|itad\.link)\//i.test(url))continue;
    rows.set(row.id,{...g,url,price:d.price,cut:Number(d.cut)||0,end:Date.parse(d.expiry)||0,gid:row.id,regular:d.regular?.amount??d.price.amount,verifiedAt:new Date().toISOString()});
   }
   if(rows.size)setCached(key,[...rows.values()],21600000);
  }
 });
}
function epicWarm(country){
 if(!Object.hasOwn(PS_LOCALE_MAP,country))return;
 epicStore.refresh(country,epicEntries).catch(()=>{});
 const key='warm13:'+country;
 if(getCached(key))return inFlight.get('epic-offers13:'+country)?.catch(()=>{});
 setCached(key,{},180000);
 epicFresh().catch(()=>{});
 return epicRefresh(country).catch(()=>{});
}
app.get('/api/epic/discover',async(req,res)=>{
 try{
  const country=(req.query.country||DEFAULT_COUNTRY).toUpperCase(),now=Date.now();
  const view=['all','new','free','deals','giveaways','matched'].includes(req.query.view)?req.query.view:'all';
  const q=epicName(req.query.q).slice(0,80);
  epicWarm(country);
  const promos=await Promise.race([epicGiveaways(country),new Promise(resolve=>setTimeout(()=>resolve(null),1750))]);
  const fresh=getCached('epic-front13')||[],priced=getCached('epic-offers13:'+country);
  const games=new Map();
  for(const g of [...epicSeeds,...fresh]){
   const key=g.slug;
   games.set(key,{...g,url:epicPage(g.slug)});
  }
  for(const row of priced||[]){
   if((row.end&&row.end<=now)||now-Date.parse(row.verifiedAt)>=21600000)continue;
   const key=row.slug||'steam:'+row.steamId;
   games.set(key,{...games.get(key),...row,free:row.price.amount===0&&!row.end});
  }
  const keysBySteam=new Map([...games].filter(([,g])=>g.steamId).map(([key,g])=>[g.steamId,key]));
  for(const entry of epicEntries){
    const offer=epicStore.get(country,entry.slug);
    if(!offer)continue;
    const slug=offer.url.includes('/p/')?offer.url.split('/').at(-1):'catalog:'+entry.slug;
    const key=keysBySteam.get(entry.steamAppId)||slug;
    const old=games.get(key)||games.get(slug);
    games.set(key,{...old,slug,name:offer.storeTitle,url:offer.url,steamId:entry.steamAppId,
      image:old?.image||(entry.steamAppId?'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/'+entry.steamAppId+'/header.jpg':''),
      price:{amount:offer.price,currency:offer.currency},cut:offer.cut,regular:offer.regular,
      free:offer.priceType==='free_to_play',end:Date.parse(offer.expiresAt)||0,verifiedAt:offer.verifiedAt});
    if(key!==slug)games.delete(slug);
  }
  const priceCount=[...games.values()].filter(g=>g.price).length;
  const gifts=(promos||[]).filter(g=>g.gift?g.start<=Date.now()&&g.end>Date.now():g.start>Date.now());
  gifts.sort((a,b)=>Number(b.gift)-Number(a.gift)||a.start-b.start);
  let rows=[...games.values()];
  if(view==='giveaways')rows=gifts;
  if(view==='matched')rows=rows.filter(g=>g.steamId);
  if(view==='free')rows=rows.filter(g=>g.free);
  if(view==='new')rows=rows.filter(g=>g.date&&Date.parse(g.date)<=now).sort((a,b)=>b.date.localeCompare(a.date));
  if(view==='deals')rows=rows.filter(g=>g.cut>0).sort((a,b)=>b.cut-a.cut);
  if(view==='all')rows.sort((a,b)=>Number(!!b.price)-Number(!!a.price));
  if(q)rows=rows.filter(g=>epicName(g.name).includes(q));
  const pages=Math.max(1,Math.ceil(rows.length/24)),page=Math.min(pages,Math.max(1,parseInt(req.query.page)||1));
  res.json({country,view,page,pages,total:rows.length,items:rows.slice((page-1)*24,page*24),
    gifts,feedOk:!!promos,pricesReady:priceCount>0,library:games.size,priced:priceCount});
 }catch{res.status(503).json({error:'Epic discovery unavailable'});}
});

function epicOffer(row,country) {
  return publicEpicDeal(row,PS_LOCALE_MAP[country]?.currency);
}
function epicMatchCounts(country){
  const counts={epicId:0,epicTitle:0,steamId:0};
  const matches=regionalMatches(getCached('epic-offers13:'+country),PS_LOCALE_MAP[country]?.currency);
  for(const entry of VERIFIED_PRODUCT_REGISTRY){
    const match=matches.get(String(entry.steamAppId));
    if(match&&!epicReviewReason(entry.slug,country))counts[match.matchedBy||'steamId']++;
  }
  return counts;
}
function regionalEpicQuote(entry,match,country){
  if(!match || !entry || epicReviewReason(entry.slug,country) || String(match.steamId)!==String(entry.steamAppId) ||
     match.price.currency!==PS_LOCALE_MAP[country].currency ||
     !validatePriceBounds(match.price.amount,match.price.currency,{...entry,minPriceInr:null,minPriceUsd:null}).ok)return;
  const listing=reviewedEpicListings.get(entry.slug);
  return {live:true,verified:true,liveDirect:true,priceStatus:'live',isStandaloneBaseGame:true,
    productId:match.gid,matchedSteamId:match.steamId,epicSlug:entry.slug,matchedBy:match.matchedBy||'steamId',
    title:entry.title,storeTitle:listing?.title,country,
    price:match.price.amount,regular:match.regular,cut:match.cut,currency:match.price.currency,url:listing?.url||match.url,
    priceType:match.price.amount===0?(match.end?'giveaway':'free_to_play'):match.cut?'discounted':'standard',
    verifiedAt:match.verifiedAt,expiresAt:match.end?new Date(match.end).toISOString():null};
}
// The catalogue and detail page use the same fallback order. Never reset the
// timestamp on a cached price, even when a direct Epic request is blocked.
function epicBackupPrice(entry,country,cached,match){
  if(!entry||epicReviewReason(entry.slug,country))return;
  const backup=regionalEpicQuote(entry,match,country);
  if(usablePrice(cached)&&cached.epicSlug===entry.slug&&cached.country===country&&
    cached.currency===PS_LOCALE_MAP[country].currency&&
    (!backup||Date.parse(cached.verifiedAt)>Date.parse(backup.verifiedAt)))return cached;
  return backup;
}
// Editions without their own catalogue entry stay out of the main offer cache.
// Require a shop-16 lookup for this exact Epic offer, never a Steam ID or a fuzzy title.
async function editionBackup(edition) {
  const key='epic-edition:IN:'+edition.offerId;
  const cached=getCached(key);
  if(cached)return usablePrice(cached)?cached:null;
  return shared(key,async()=>{
    try {
      const mapping=await epicPost('lookup/id/shop/16/v1',[edition.offerId]);
      const id=mapping?.[edition.offerId];
      if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))return null;
      const prices=await epicPost('games/prices/v3?shops=16&country=IN',[id]);
      const row=Array.isArray(prices)&&prices.find(p=>p.id===id);
      const deal=epicOffer(row,'IN');
      if(!deal)return null;
      const offer={
        live:true,verified:true,matchedBy:'epicId',country:'IN',currency:deal.price.currency,
        productId:edition.offerId,epicSlug:edition.slug,title:edition.title,url:edition.url,
        price:deal.price.amount,regular:deal.regular?.amount??deal.price.amount,cut:deal.cut||0,
        priceType:deal.price.amount===0?(deal.expiry?'giveaway':'free_to_play'):'paid',
        verifiedAt:new Date().toISOString(),expiresAt:deal.expiry||null
      };
      setCached(key,offer,Math.min(900000,(Date.parse(deal.expiry)||Infinity)-Date.now()));
      return offer;
    }catch{return null;}
    finally{if(!getCached(key))setCached(key,{verified:false},60000);}
  });
}
app.get('/api/epic/edition',async(req,res)=>{
  const edition=indiaEpicEdition(String(req.query.slug||''));
  if(!edition||req.query.country!=='IN')return res.status(404).json({live:false});
  const direct=await epicStore.detail('IN',edition).catch(()=>null);
  const offer=direct||(!epicStore.rejected('IN',edition.slug) && await editionBackup(edition));
  return res.json(offer?{...offer,displayOnly:true}:{live:false,verified:false});
});

app.get('/api/epic/price', async (req, res) => {
  try {
    const q=String(req.query.q||'').trim();
    const country=String(req.query.country||DEFAULT_COUNTRY).toUpperCase();
    if(!q||!Object.hasOwn(PS_LOCALE_MAP,country))return res.status(400).json({error:'Invalid title or country'});
    const regEntry=VERIFIED_PRODUCT_REGISTRY.find(e=>titleKey(e.title)===titleKey(q));
    if(regEntry){
      const direct=await epicStore.detail(country,regEntry);
      if(direct)return res.json(direct);
      const rejectedReason=epicReviewReason(regEntry.slug,country)||
        (epicStore.rejected(country,regEntry.slug)?'purchase_unconfirmed':null);
      if(rejectedReason){
        return res.json({live:false,verified:false,priceStatus:'unverified',country,rejectedReason,
          epicRestriction:epicStore.restriction(country,regEntry.slug)});
      }
    }
    const cacheKey = `epic_price_v8:${country}:${q.toLowerCase()}`;
    const cached = getCached(cacheKey);
    if(regEntry){
      const match=regEntry.steamAppId&&regionalMatches(getCached('epic-offers13:'+country),PS_LOCALE_MAP[country].currency).get(String(regEntry.steamAppId));
      const quote=epicBackupPrice(regEntry,country,cached,match);
      if(quote)return res.json(quote);
    }else if(usablePrice(cached))return res.json(cached);
    if(!ITAD_API_KEY || Date.now()<epicPause)return res.json({live:false,verified:false,priceStatus:'unverified'});

    // Compare the catalogue title and reviewed Epic name in a single price request.
    const titles=regEntry?lookupTitles(regEntry):[q];
    const games=new Map();
    const candidates=await Promise.all(titles.map(title=>lookupEpicTitle(title).catch(()=>null)));
    for(const [index,title] of titles.entries()){
      const game=candidates[index];
      if(!exactGame(game,title))continue;
      const check=classifyBaseGameTitleMatch(game.title,title);
      if(check.ok&&!check.isPremium)games.set(game.id,{game,check});
    }
    if(!games.size)return res.json({live:false,verified:false,priceStatus:'unverified',country,rejectedReason:'no_exact_epic_title'});
    const prices=await epicPost('games/prices/v3?country='+country+'&shops=16',[...games.keys()]);
    let epicDeal,gameId,gameNode,titleCheck;
    for(const [id,{game,check}] of [...games].reverse()){
      const deal=epicOffer(Array.isArray(prices)?prices.find(row=>row.id===id):null,country);
      if(!deal)continue;
      if(epicDeal) return res.json({live:false,verified:false,priceStatus:'unverified',country,rejectedReason:'ambiguous_epic_price'});
      epicDeal=deal;
      gameId=id;
      gameNode=game;
      titleCheck=check;
    }
    if(!epicDeal)return res.json({live:false,verified:false,priceStatus:'unverified',country,rejectedReason:'no_matching_epic_price'});

    const bounds = validatePriceBounds(epicDeal.price.amount, epicDeal.price.currency, regEntry && {...regEntry,minPriceInr:null,minPriceUsd:null});
    if (!bounds.ok) {
      return res.json({ live: false, verified: false, priceStatus: 'unverified', country, rejectedReason: bounds.reason });
    }

    const nowIso = new Date().toISOString();
    const cut = epicDeal.cut || 0;
    const payload = {
      live: true,
      verified: true,
      priceStatus: 'live',
      isStandaloneBaseGame: true,
      epicSlug:regEntry?.slug, productId: gameId,
      title: regEntry?.title || gameNode.title, storeTitle:gameNode.title,matchedBy:'exactTitle',
      edition: titleCheck.edition,
      expiresAt: epicDeal.expiry || null,
      priceType: epicDeal.price.amount===0 ? (epicDeal.expiry?'giveaway':'free_to_play') : cut > 0 ? 'discounted' : 'standard',
      format: 'Digital',
      condition: 'New',
      country,
      price: epicDeal.price.amount,
      regular: epicDeal.regular?.amount ?? epicDeal.price.amount,
      cut,
      currency: epicDeal.price.currency,
      historyLow: epicDeal.price.amount,
      url: reviewedEpicListings.get(regEntry?.slug)?.url || epicDeal.url || '',
      verifiedAt: nowIso,
      fetchedAt: nowIso,
    };

    setCached(cacheKey, payload, 15 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.json({ live: false, verified: false, priceStatus: 'unverified', error: 'Price service unavailable' });
  }
});

// =====================================================================
// 4. REAL-TIME XBOX LIVE PRICING (Microsoft Display Catalog — Standalone Game Verified)
// =====================================================================
const XBOX_LOCALE_MAP = {
  IN: 'en-in',
  US: 'en-us',
  GB: 'en-gb',
  DE: 'de-de',
  FR: 'fr-fr',
  CA: 'en-ca',
  AU: 'en-au',
  JP: 'ja-jp',
  BR: 'pt-br',
  SG: 'en-sg',
  AE: 'en-ae',
};

async function parseXboxProduct(product, market = 'IN', expectedTitle = '') {
  const inspection = inspectXboxStandaloneGame(product, expectedTitle);
  const loc = product.LocalizedProperties?.[0] || {};
  const allAvails = (product.DisplaySkuAvailabilities || [])
    .filter(s=>!s.Sku?.Properties?.IsTrial && !s.Sku?.Properties?.IsDemo)
    .flatMap(s=>(s.Availabilities||[]).map(a=>({...a,preorder:!!s.Sku?.Properties?.IsPreOrder})));

  const hasGamePass = allAvails.some((a) => {
    const rem = JSON.stringify(a.RemediationRequired || a.Conditions || '').toLowerCase();
    return rem.includes('gamepass') || rem.includes('game pass') || rem.includes('9nqpsl29bfff') || rem.includes('cfq7ttc0k6l8');
  });

  const purchasable =
    allAvails.find(
      (a) =>
        a.Actions?.includes('Purchase') &&
        a.Conditions?.ClientConditions?.AllowedPlatforms?.some(p=>p.PlatformName==='Windows.Xbox') &&
        // Xbox paid purchases can support Redeem on the same availability.
        a.OrderManagementData?.Price?.CurrencyCode === PS_LOCALE_MAP[market]?.currency &&
        !(Date.parse(a.Conditions?.StartDate) > Date.now()) &&
        !(Date.parse(a.Conditions?.EndDate) <= Date.now()) &&
        !/game\s*pass|9nqpsl29bfff|cfq7ttc0k6l8|subscription/i.test(JSON.stringify([a.RemediationRequired,a.Conditions])) &&
        a.OrderManagementData?.Price &&
        typeof a.OrderManagementData.Price.ListPrice === 'number' &&
        (a.OrderManagementData.Price.ListPrice > 0 ||
         (product.ProductId==='9ND8N4RW5GHX' && a.OrderManagementData.Price.ListPrice===0 &&
          a.OrderManagementData.Price.MSRP===0 && !a.RemediationRequired))
    );
  const priceObj = purchasable?.OrderManagementData?.Price;
  const listPrice = priceObj?.ListPrice ?? null;
  const msrp = priceObj?.MSRP ?? listPrice;
  const currency = priceObj?.CurrencyCode;
  if (priceObj && (!currency || currency !== PS_LOCALE_MAP[market]?.currency)) return {bigId:product.ProductId,verified:false,isStandaloneBaseGame:false,rejectedReason:'currency_mismatch'};

  const regEntry = findVerifiedRegistryEntry({ bigId: product.ProductId, title: expectedTitle || loc.ProductTitle });
  const boundsCheck =
    listPrice !== null ? validatePriceBounds(listPrice, currency, inspection.pinned ? null : regEntry) : { ok: false, reason: 'no_purchasable_price' };

  const isFullyVerified = Boolean(inspection.ok && listPrice !== null && listPrice >= 0 && boundsCheck.ok);
  const rejectedReason = !inspection.ok ? inspection.reason : !boundsCheck.ok ? boundsCheck.reason : null;

  const images = loc.Images || [];
  const boxArt =
    images.find((im) => im.ImagePurpose === 'TitledHeroArt') ||
    images.find((im) => im.ImagePurpose === 'BoxArt') ||
    images[0];
  let imageUrl = boxArt?.Uri || null;
  if (imageUrl && imageUrl.startsWith('//')) imageUrl = `https:${imageUrl}`;

  const locale = XBOX_LOCALE_MAP[market] || 'en-us';
  const slug =
    (loc.ProductTitle || 'game')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'game';

  const nowIso = new Date().toISOString();
  const cut =
    isFullyVerified && msrp && listPrice !== null && msrp > listPrice
      ? Math.round(((msrp - listPrice) / msrp) * 100)
      : 0;
  const priceType = !isFullyVerified ? 'unavailable' : listPrice===0 ? 'free_to_play' : purchasable.preorder ? 'preorder' : cut > 0 ? 'discounted' : 'standard';

  const historyLow = isFullyVerified
    ? await recordConsoleLow(`xbox:${product.ProductId}:${market}`, listPrice, currency, {
        verified: true,
        isStandaloneBaseGame: true,
        priceType,
        productId: product.ProductId,
        title: loc.ProductTitle,
        expectedTitle,
        edition: inspection.edition,
        regularAmount: msrp,
        format: 'Digital',
        condition: 'New',
      })
    : null;

  return {
    expiresAt: purchasable?.Conditions?.EndDate,
    bigId: product.ProductId,
    productId: product.ProductId,
    title: loc.ProductTitle || 'Unknown Xbox Title',
    publisher: loc.PublisherName || null,
    image: imageUrl,
    productKind: product.ProductKind || 'Unknown',
    isStandaloneBaseGame: isFullyVerified,
    rejectedReason,
    matchScore: inspection.ok ? inspection.score : -100,
    edition: isFullyVerified ? inspection.edition : 'Add-On / Non-Standalone',
    priceType,
    subscriptionIncluded: hasGamePass ? 'Xbox Game Pass' : null,
    format: 'Digital',
    condition: 'New',
    liveDirect: isFullyVerified,
    verified: isFullyVerified,
    priceStatus: isFullyVerified ? 'live' : 'unavailable',
    shop: { id: 'xbox', name: 'Xbox Store' },
    price: isFullyVerified ? { amount: listPrice, currency } : null,
    regular: isFullyVerified && msrp !== null ? { amount: msrp, currency } : null,
    historyLow,
    cut,
    url: `https://www.xbox.com/${locale}/games/store/${slug}/${product.ProductId}`,
    verifiedAt: nowIso,
    fetchedAt: nowIso,
  };
}

async function getXboxProducts(bigIds, market = DEFAULT_COUNTRY, expectedTitle = '') {
  if (!bigIds.length) return [];
  if (bigIds.length>25) {
    const parts=[];
    for(let i=0;i<bigIds.length;i+=25) parts.push(getXboxProducts(bigIds.slice(i,i+25),market,expectedTitle));
    const completed = await Promise.allSettled(parts);
    return completed.flatMap(p=>p.status==='fulfilled'?p.value:[]);
  }
  const locale = XBOX_LOCALE_MAP[market]?.startsWith('en-') ? XBOX_LOCALE_MAP[market] : 'en-us';
  const url = `https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=${bigIds.join(
    ','
  )}&market=${market}&languages=${locale}&MS-CV=DGU1mcuYo0WMMp`;
  // Use stable English store titles while keeping the selected local market and currency.
  const res = await globalThis.fetch(url,{signal:AbortSignal.timeout(10000)});
  if(res.status===429)xboxCooldown=Date.now()+Math.min(600000,Math.max(30000,(Number(res.headers.get('retry-after'))||60)*1000));
  if (!res.ok) throw new Error(`Xbox Catalog ${res.status}`);
  const json = await res.json();
  return Promise.all((json.Products || []).filter(p=>bigIds.includes(p.ProductId))
    .map(p => parseXboxProduct(p, market, expectedTitle)));
}

app.get('/api/xbox/deals', async (req, res) => {
  try {
    const market = (req.query.market || DEFAULT_COUNTRY).toUpperCase();
    const count = Math.min(Number(req.query.count) || 20, 40);
    const skip = Number(req.query.skip) || 0;

    const cacheKey = `xbox_deals_v8:${market}:${count}:${skip}`;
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
      deals: products.filter((p) => p.isStandaloneBaseGame && p.price !== null),
    };

    setCached(cacheKey, payload, 5 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: 'Price service unavailable' });
  }
});

app.get('/api/xbox/game/:bigId', async (req, res) => {
  try {
    const bigId = String(req.params.bigId || '').toUpperCase();
    const market = (req.query.market || DEFAULT_COUNTRY).toUpperCase();
    const expectedTitle = String(req.query.title || '').trim();
    if (!/^[A-Z0-9]{10,16}$/.test(bigId)) return res.status(400).json({error:'Invalid Xbox ID'});
    const cacheKey = `xbox_game_v8:${bigId}:${market}:${expectedTitle.toLowerCase()}`;
    const cached = getCached(cacheKey);
    if (cached&&usablePrice(cached)) return res.json(cached);

    if (BLOCKED_XBOX_ADDON_IDS.has(bigId)) {
      return res.json({
        bigId,
        live: false,
        verified: false,
        isStandaloneBaseGame: false,
        priceStatus: 'unavailable',
        rejectedReason: 'blocked_known_addon_bigid',
      });
    }

    const [product] = await getXboxProducts([bigId], market, expectedTitle);
    if (!product) return res.status(404).json({ error: 'Xbox product not found' });
    if (!product.isStandaloneBaseGame) {
      return res.json({
        bigId,
        title: product.title,
        live: false,
        verified: false,
        isStandaloneBaseGame: false,
        priceStatus: 'unavailable',
        rejectedReason: product.rejectedReason,
      });
    }

    rememberXbox(market,product);
    setCached(cacheKey, product, 5 * 60 * 1000);
    res.json(product);
  } catch (err) {
    res.status(500).json({ error: 'Price service unavailable' });
  }
});

app.get('/api/xbox/batch', async (req, res) => {
  try {
    const market = (req.query.market || DEFAULT_COUNTRY).toUpperCase();
    const bigIds = String(req.query.bigIds || '')
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^[A-Z0-9]{10,16}$/i.test(s) && !BLOCKED_XBOX_ADDON_IDS.has(s))
      .slice(0, 35);

    if (!bigIds.length) return res.json({ market, prices: {} });

    // Never consult the aggregate snapshot for missing products.
    const products=await loadXboxIds(market,bigIds,true);
    const prices = {};
    for (const p of products) {
      if (p.isStandaloneBaseGame && p.price && typeof p.price.amount === 'number') {
        prices[p.bigId] = {
          bigId: p.bigId, expiresAt:p.expiresAt,
          productId: p.bigId,
          title: p.title,
          price: p.price.amount,
          regular: p.regular?.amount ?? p.price.amount,
          cut: p.cut || 0,
          priceType: p.priceType,
          subscriptionIncluded: p.subscriptionIncluded,
          currency: p.price.currency,
          historyLow: p.historyLow?.amount ?? p.price.amount,
          edition: p.edition,
          url: p.url,
          verified: true,
          liveDirect: true,
          verifiedAt: p.verifiedAt,
        };
      }
    }

    const payload = { market, count: Object.keys(prices).length, prices };
    res.set('Cache-Control','no-store');
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: 'Price service unavailable' });
  }
});

app.get('/api/xbox/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const appId = String(req.query.appId || '').trim();
    const market = (req.query.market || DEFAULT_COUNTRY).toUpperCase();
    if (!q) return res.status(400).json({ error: 'Missing query parameter q' });

    const cacheKey = `xbox_search_v8:${market}:${appId}:${q.toLowerCase()}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const knownEntry =
      (appId && VERIFIED_XBOX_BASE_IDS[appId]) ||
      Object.values(VERIFIED_XBOX_BASE_IDS).find((v) => normalizeGameTitle(v.title) === normalizeGameTitle(q));

    if (knownEntry) {
      const [verifiedProduct] = await getXboxProducts([knownEntry.bigId], market, q);
      if (verifiedProduct && verifiedProduct.isStandaloneBaseGame && verifiedProduct.price !== null) {
        setCached(cacheKey, verifiedProduct, 10 * 60 * 1000);
        return res.json(verifiedProduct);
      }
      return res.json({
        live: false,
        verified: false,
        bigId: knownEntry.bigId,
        priceStatus: 'unavailable',
        market,
        rejectedReason: verifiedProduct?.rejectedReason || 'verified_product_unavailable_in_market',
      });
    }

    const locale = XBOX_LOCALE_MAP[market] || 'en-us';
    const suggestUrl = `https://displaycatalog.mp.microsoft.com/v7.0/productFamilies/Games/products?query=${encodeURIComponent(
      q
    )}&market=${market}&languages=${locale}&top=15`;
    const suggestRes = await fetch(suggestUrl);
    let candidateIds = [];

    if (suggestRes.ok) {
      const sJson = await suggestRes.json();
      candidateIds = (sJson.Products || [])
        .map((p) => String(p.ProductId || '').toUpperCase())
        .filter((id) => id && !BLOCKED_XBOX_ADDON_IDS.has(id));
    }

    if (!candidateIds.length) {
      return res.json({ live: false, verified: false, priceStatus: 'unavailable', market, error: 'No matching Xbox product found' });
    }

    const evaluated = await getXboxProducts(candidateIds, market, q);
    const validStandalone = evaluated
      .filter((p) => p.isStandaloneBaseGame && p.price !== null && p.matchScore >= 75 && p.edition === 'Standard Edition')
      .sort((a, b) => b.matchScore - a.matchScore);

    if (!validStandalone.length) {
      return res.json({
        live: false,
        verified: false,
        priceStatus: 'unavailable',
        market,
        rejectedCandidates: evaluated.map((p) => ({ bigId: p.bigId, title: p.title, reason: p.rejectedReason })),
        error: 'No high-confidence standalone base game matched on Xbox Store',
      });
    }

    const best = validStandalone[0];
    setCached(cacheKey, best, 10 * 60 * 1000);
    res.json(best);
  } catch (err) {
    res.status(500).json({ error: 'Price service unavailable' });
  }
});

// =====================================================================
// 4b. LIVE LOCAL PHYSICAL CONSOLE DISC PRICING (Authorized Retailers Only)
// =====================================================================
const TRUSTED_PHYSICAL_STORES_BY_COUNTRY = {
  IN: [
    'amazon.in',
    'amazon',
    'flipkart',
    'games the shop',
    'gamestheshop',
    'mx2games',
    'e2zstore',
    'e2z store',
    'mcubegames',
    'mcube games',
    'croma',
    'reliance digital',
    'vijay sales',
    'sony center',
    'shopatsc',
  ],
  US: ['amazon', 'best buy', 'walmart', 'target', 'gamestop'],
  GB: ['amazon', 'argos', 'currys', 'game', 'smyths', 'shopto', 'the game collection'],
};

const PREOWNED_ONLY_STORES = ['gameloot', 'gamenation', 'cex', 'cashify'];

const BLOCKED_PHYSICAL_RETAILERS = [
  'ubuy',
  'desertcart',
  'ebay',
  'etsy',
  'olx',
  'quikr',
  'indiamart',
  'alibaba',
  'aliexpress',
  'wish',
  'dhgate',
  'g2a',
  'eneba',
  'cdkeys',
  'kinguin',
];

function inspectPhysicalListing(item, expectedTitle, country = 'IN', currency = 'INR') {
  const title = String(item?.title || '').trim();
  const source = String(item?.source || '').trim();
  const lowerSource = source.toLowerCase();
  const price = typeof item?.extracted_price === 'number' ? item.extracted_price : null;

  if (!title || !source || price === null || price <= 0) {
    return { ok: false, reason: 'missing_title_source_or_price' };
  }

  for (const blocked of BLOCKED_PHYSICAL_RETAILERS) {
    if (lowerSource.includes(blocked)) {
      return { ok: false, reason: `blocked_grey_market_retailer:${source}` };
    }
  }

  for (const rx of PHYSICAL_REJECT_PATTERNS) {
    if (rx.test(title)) {
      return { ok: false, reason: `rejected_non_disc_product:${rx.source}`, title, source };
    }
  }

  if (!/\b(ps5|playstation\s*5|ps4|playstation\s*4|xbox|series\s*x|disc|cd)\b/i.test(title)) {
    return { ok: false, reason: 'missing_console_disc_indicator', title, source };
  }

  const regEntry = findVerifiedRegistryEntry({ title: expectedTitle });
  const titleCheck = classifyBaseGameTitleMatch(title, expectedTitle, regEntry?.altTitles || []);
  if (!titleCheck.ok || titleCheck.score < 70) {
    return { ok: false, reason: titleCheck.reason || 'title_mismatch', title, source };
  }

  const boundsCheck = validatePriceBounds(price, currency, regEntry);
  if (!boundsCheck.ok) {
    return { ok: false, reason: boundsCheck.reason, title, source };
  }

  const isPreOwnedStore = PREOWNED_ONLY_STORES.some((s) => lowerSource.includes(s));
  const isPreOwnedTitle = PREOWNED_PATTERNS.some((rx) => rx.test(title));
  const condition = isPreOwnedStore || isPreOwnedTitle ? 'Pre-Owned' : 'New';

  const trustedList = TRUSTED_PHYSICAL_STORES_BY_COUNTRY[country] || TRUSTED_PHYSICAL_STORES_BY_COUNTRY.US;
  const isTrusted = trustedList.some((t) => lowerSource.includes(t)) || isPreOwnedStore;
  if (!isTrusted) {
    return { ok: false, reason: `unverified_physical_retailer:${source}`, title, source };
  }

  return {
    ok: true,
    title,
    source,
    price,
    condition,
    edition: titleCheck.edition,
  };
}

app.get('/api/physical/prices', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    if (!q) return res.status(400).json({ error: 'Missing query parameter q' });

    if (!findVerifiedRegistryEntry({title:q})) return res.json({live:false,verified:false,offers:[],newOffers:[],preOwnedOffers:[],country});
    if (!SERPAPI_KEY) {
      return res.json({
        live: false,
        verified: false,
        priceStatus: 'unavailable',
        country,
        offers: [],
        newOffers: [],
        preOwnedOffers: [],
        note: 'SERPAPI_KEY not configured — physical disc prices unavailable until verified live feed is active.',
      });
    }

    const cacheKey = `physical_v8:${country}:${q.toLowerCase()}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const glMap = { IN: 'in', US: 'us', GB: 'uk', DE: 'de', FR: 'fr', CA: 'ca', AU: 'au', JP: 'jp', BR: 'br', SG: 'sg', AE: 'ae' };
    const gl = glMap[country] || 'in';
    const expectedCurrency = PS_LOCALE_MAP[country].currency;
    const searchQuery = `${q} PS5 Xbox physical game disc`;

    const serpUrl = `https://serpapi.com/search.json?engine=google_shopping&q=${encodeURIComponent(
      searchQuery
    )}&gl=${gl}&hl=en&num=20&api_key=${encodeURIComponent(SERPAPI_KEY)}`;

    const serpRes = await fetch(serpUrl);
    if (!serpRes.ok) throw new Error(`SerpApi ${serpRes.status}`);
    const serpJson = await serpRes.json();

    const shoppingResults = serpJson.shopping_results || [];
    const nowIso = new Date().toISOString();
    const newOffers = [];
    const preOwnedOffers = [];
    const seenRetailerCondition = new Set();

    for (const item of shoppingResults) {
      const check = inspectPhysicalListing(item, q, country, expectedCurrency);
      if (!check.ok) continue;

      const dedupKey = `${check.source.toLowerCase()}:${check.condition}`;
      if (seenRetailerCondition.has(dedupKey)) continue;
      seenRetailerCondition.add(dedupKey);

      const directLink =
        item.product_link && !String(item.product_link).includes('google.com/shopping')
          ? item.product_link
          : item.link || '';

      const offerObj = {
        retailer: check.source,
        productTitle: check.title,
        edition: check.edition,
        format: 'Physical Disc',
        condition: check.condition,
        price: check.price,
        currency: expectedCurrency,
        delivery: item.delivery || (check.condition === 'Pre-Owned' ? 'Pre-Owned / Tested Disc' : 'New Sealed Disc'),
        url: directLink,
        verified: true,
        isStandaloneBaseGame: true,
        priceStatus: 'live',
        verifiedAt: nowIso,
      };

      if (check.condition === 'Pre-Owned') {
        preOwnedOffers.push(offerObj);
      } else {
        newOffers.push(offerObj);
      }
    }

    newOffers.sort((a, b) => a.price - b.price);
    preOwnedOffers.sort((a, b) => a.price - b.price);
    const offers = [...newOffers, ...preOwnedOffers];

    const bestNew = newOffers[0];
    const historyLow = bestNew
      ? await recordConsoleLow(`disc:${country}:${q.toLowerCase()}`, bestNew.price, expectedCurrency, {
          verified: true,
          isStandaloneBaseGame: true,
          priceType: 'standard',
          title: bestNew.productTitle,
          expectedTitle: q,
          edition: bestNew.edition,
          format: 'Physical Disc',
          condition: 'New',
        })
      : null;

    const payload = {
      live: offers.length > 0,
      verified: offers.length > 0,
      priceStatus: offers.length > 0 ? 'live' : 'unavailable',
      country,
      query: q,
      offers,
      newOffers,
      preOwnedOffers,
      historyLow,
      verifiedAt: nowIso,
      fetchedAt: nowIso,
    };

    setCached(cacheKey, payload, 30 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ live: false, verified: false, priceStatus: 'unavailable', error: 'Price service unavailable' });
  }
});

// =====================================================================
// 4d. REAL-TIME PLAYSTATION STORE PRICE LOOKUP (4-Layer Verified Pipeline + URL Recovery)
// =====================================================================
const PS_LOCALE_MAP = {
  IN: { locale: 'en-in', currency: 'INR', decimals: 2 },
  US: { locale: 'en-us', currency: 'USD', decimals: 2 },
  GB: { locale: 'en-gb', currency: 'GBP', decimals: 2 },
  DE: { locale: 'de-de', currency: 'EUR', decimals: 2 },
  FR: { locale: 'fr-fr', currency: 'EUR', decimals: 2 },
  CA: { locale: 'en-ca', currency: 'CAD', decimals: 2 },
  AU: { locale: 'en-au', currency: 'AUD', decimals: 2 },
  JP: { locale: 'ja-jp', currency: 'JPY', decimals: 0 },
  BR: { locale: 'pt-br', currency: 'BRL', decimals: 2 },
  SG: { locale: 'en-sg', currency: 'SGD', decimals: 2 },
  AE: { locale: 'en-ae', currency: 'AED', decimals: 2 },
};

const PS_BLOCKED_CLASSIFICATIONS = new Set([
  'ADD_ON',
  'ADD-ON',
  'ADDON',
  'LEVEL',
  'COSTUME',
  'ITEM',
  'VIRTUAL_CURRENCY',
  'DEMO',
  'SOUNDTRACK',
  'AVATAR',
  'THEME',
  'MAP',
  'WEAPON',
  'SEASON_PASS',
  'CHARACTER',
  'VEHICLE',
  'PACK',
  'EPISODE',
  'TRIAL',
]);

function parsePsMoneyString(str) {
  const raw = String(str ?? '').trim();
  if (!raw || /free|gratuit|included|subscribe|trial|announced|wishlist|ea\s*play|ubisoft\+|ps\s*plus|%|[-−]/i.test(raw)) return null;
  let s = raw.replace(/(?:Rs\.?|INR|USD|CAD|AUD|SGD|GBP|AED|JPY|EUR|BRL|R\$|US\$|CA\$|AU\$|S\$|[₹€£¥￥$]|\s)/gi,'');
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(s)) s=s.replaceAll('.','');
  if (/^\d+,\d{1,2}$/.test(s)) s=s.replace(',','.');
  if (/^\d{1,3}(?:,\d{2})*,\d{3}(?:\.\d{1,2})?$/.test(s)) s=s.replaceAll(',','');
  return /^\d+(?:\.\d{1,2})?$/.test(s) && Number(s)>0 ? Number(s) : null;
}

function extractPsCandidatesFromHtml(html, expectedTitle, psCfg, regEntry, sourceUrl) {
  const candidates = [];

  function considerCandidate(cand) {
    if (!cand || !cand.name || typeof cand.priceVal !== 'number' || cand.priceVal <= 0) return;
    const classification = String(cand.classification || '').toUpperCase().replace(/\s+/g, '_');
    if (classification && PS_BLOCKED_CLASSIFICATIONS.has(classification)) return;

    const titleCheck = classifyBaseGameTitleMatch(cand.name, expectedTitle || '', regEntry?.altTitles || []);
    if (!titleCheck.ok || titleCheck.isPremium || (expectedTitle && titleCheck.score < 68)) return;

    const targetReg = regEntry || findVerifiedRegistryEntry({ title: cand.name });
    if (!validatePriceBounds(cand.priceVal, psCfg.currency, targetReg).ok) return;

    const regVal = typeof cand.regularVal === 'number' && cand.regularVal >= cand.priceVal ? cand.regularVal : cand.priceVal;
    const cut = regVal > cand.priceVal ? Math.round(((regVal - cand.priceVal) / regVal) * 100) : 0;
    const psPlatformVersion = detectPlayStationPlatformVersion(cand.name, cand.id || '');

    let score = titleCheck.score + (cand.bonusScore || 15);
    if (classification === 'FULL_GAME' || classification === 'STANDARD_EDITION' || classification === 'GAME') score += 30;
    else if (classification === 'PREMIUM_EDITION' || classification === 'GAME_BUNDLE') score -= 12;
    if (psPlatformVersion === 'PS5' || psPlatformVersion === 'PS4 & PS5') score += 12;

    candidates.push({
      id: cand.id || null,
      name: cand.name,
      priceVal: cand.priceVal,
      regularVal: regVal,
      classification: classification || 'FULL_GAME',
      edition: titleCheck.edition,
      psPlatformVersion,
      priceType: cut > 0 ? 'discounted' : 'standard',
      subscriptionIncluded: cand.subscriptionIncluded || null,
      url: cand.id ? `https://store.playstation.com/${psCfg.locale}/product/${cand.id}` : cand.url || sourceUrl,
      score,
    });
  }

  // Method A: Legacy __NEXT_DATA__ Apollo State
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (nextDataMatch) {
    try {
      const nextData = JSON.parse(nextDataMatch[1]);
      const apolloState = nextData?.props?.apolloState || {};
      for (const [k, val] of Object.entries(apolloState)) {
        if (!k.startsWith('Product:') || !val || !val.name) continue;
        const priceRef = val.price?.__ref ? apolloState[val.price.__ref] : val.price;
        if (!priceRef) continue;
        const discVal = parsePsMoneyString(priceRef.discountedPrice);
        const baseVal = parsePsMoneyString(priceRef.basePrice);
        const priceVal = discVal !== null ? discVal : baseVal;
        if (priceVal === null) continue;
        considerCandidate({
          id: val.id || null,
          name: val.name,
          priceVal,
          regularVal: baseVal !== null ? baseVal : priceVal,
          classification: val.storeDisplayClassification || val.localizedStoreDisplayClassification || val.productType || '',
          bonusScore: 20,
        });
      }
    } catch {}
  }

  // Method B: Modern 2026 Next.js App Router RSC Flight Chunks
  const flightChunks = [];
  const flightRegex = /self\.__next_f\.push\(\[\s*\d+\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\)/g;
  let fMatch;
  while ((fMatch = flightRegex.exec(html)) !== null) {
    try {
      flightChunks.push(JSON.parse(fMatch[1]));
    } catch {}
  }
  const flightBlob = flightChunks.join('\n') || html;

  const pricePairRegex = /"basePrice"\s*:\s*"([^"\\]{1,40})"[\s\S]{0,350}?"discountedPrice"\s*:\s*"([^"\\]{1,40})"/g;
  let pMatch;
  while ((pMatch = pricePairRegex.exec(flightBlob)) !== null) {
    const baseStr = pMatch[1];
    const discStr = pMatch[2];
    const discVal = parsePsMoneyString(discStr);
    const baseVal = parsePsMoneyString(baseStr);
    const priceVal = discVal !== null ? discVal : baseVal;
    if (priceVal === null) continue;

    const beforeSlice = flightBlob.slice(Math.max(0, pMatch.index - 1600), pMatch.index);
    const afterSlice = flightBlob.slice(pMatch.index, Math.min(flightBlob.length, pMatch.index + 1600));
    const fullWindow = beforeSlice + afterSlice;

    const classMatch = fullWindow.match(/"storeDisplayClassification"\s*:\s*"([A-Z0-9_-]+)"/i);
    const classification = classMatch ? classMatch[1] : '';

    const idMatch = fullWindow.match(/"(?:productId|id)"\s*:\s*"([A-Z0-9]{6}-[A-Z0-9_]{9,25}-[A-Z0-9_]{4,30})"/);
    const prodId = idMatch ? idMatch[1] : null;

    const nameMatchesBefore = [...beforeSlice.matchAll(/"name"\s*:\s*"([^"\\]{2,140})"/g)];
    const nameMatchesAfter = [...afterSlice.matchAll(/"name"\s*:\s*"([^"\\]{2,140})"/g)];
    const closestBefore = nameMatchesBefore.length ? nameMatchesBefore[nameMatchesBefore.length - 1][1] : null;
    const closestAfter = nameMatchesAfter.length ? nameMatchesAfter[0][1] : null;

    for (const candidateName of [closestBefore, closestAfter]) {
      if (!candidateName) continue;
      considerCandidate({
        id: prodId,
        name: candidateName,
        priceVal,
        regularVal: baseVal !== null ? baseVal : priceVal,
        classification,
        bonusScore: 18,
      });
    }
  }

  // Method C: Schema.org JSON-LD (<script type="application/ld+json">)
  const ldRegex = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi;
  let ldMatch;
  while ((ldMatch = ldRegex.exec(html)) !== null) {
    try {
      const ld = JSON.parse(ldMatch[1]);
      const nodes = Array.isArray(ld) ? ld : ld['@graph'] ? ld['@graph'] : [ld];
      for (const node of nodes) {
        if (!node || !node.name) continue;
        const offersList = Array.isArray(node.offers) ? node.offers : node.offers ? [node.offers] : [];
        for (const off of offersList) {
          const rawPrice = off?.price ?? off?.lowPrice;
          const priceVal = typeof rawPrice === 'number' ? rawPrice : parsePsMoneyString(rawPrice);
          if (priceVal === null) continue;
          const offCurrency = String(off?.priceCurrency || psCfg.currency).toUpperCase();
          if (offCurrency !== psCfg.currency) continue;
          considerCandidate({
            id: node.sku || null,
            name: node.name,
            priceVal,
            regularVal: priceVal,
            classification: 'FULL_GAME',
            url: off?.url || node.url || sourceUrl,
            bonusScore: 25,
          });
        }
      }
    } catch {}
  }

  candidates.sort((a, b) => b.score - a.score || a.priceVal - b.priceVal);
  return candidates;
}

async function fetchPsPriceFromChihiro(q, country, psCfg, regEntry) {
  const searchTerms = [q, ...(Array.isArray(regEntry?.altTitles) ? regEntry.altTitles.slice(0, 2) : [])];
  const candidates = [];
  let lastStatus = 0;

  for (const term of searchTerms) {
    const chihiroUrl = `https://store.playstation.com/store/api/chihiro/00_09_000/tumbler/${encodeURIComponent(
      country
    )}/en/999/${encodeURIComponent(term)}?suggested_size=15&mode=game`;
    try {
      const res = await fetch(chihiroUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
      });
      lastStatus = res.status;
      if (!res.ok) continue;
      const json = await res.json();
      const links = Array.isArray(json?.links) ? json.links : [];

      for (const item of links) {
        if (!item || !item.name || !item.default_sku) continue;
        if(regEntry?.expanded&&(!matchesPin(regEntry,country,item.id)||item.game_contentType!=='Full Game'))continue;
        const contentType = String(item.game_contentType || item.top_category || '').toUpperCase().replace(/\s+/g, '_');
        if (contentType && PS_BLOCKED_CLASSIFICATIONS.has(contentType)) continue;

        const titleCheck = classifyBaseGameTitleMatch(item.name, q, regEntry?.altTitles || []);
        if (!titleCheck.ok || titleCheck.isPremium || titleCheck.score < 68) continue;

        const sku = item.default_sku;
        const rewards = Array.isArray(sku.rewards) ? sku.rewards : [];

        const plusReward = rewards.find((r) => r.isPlus || /ps_plus|plus/i.test(String(r.upsellService || r.bonus_entitlement?.name || '')));
        const subscriptionIncluded =
          plusReward || /included|ps\s*plus/i.test(String(sku.display_price || '')) ? 'PlayStation Plus' : null;

        const rawNumericBase = typeof sku.price === 'number' && sku.price > 0 ? sku.price / (psCfg.decimals === 0 ? 1 : 100) : null;
        const shown=String(sku.display_price||'');
        if(/included|trial|subscribe|free|ps\s*plus/i.test(shown))continue;
        if(country==='IN'&&/[$€£¥]|USD/i.test(shown))continue;
        if(country==='US'&&/₹|\bRs\b|INR|€|£|¥|CA\$|AU\$/i.test(shown))continue;
        const baseVal = parsePsMoneyString(shown) ?? rawNumericBase;
        const publicReward = rewards.find(
          (r) => !r.isPlus && typeof r.display_price === 'string' && parsePsMoneyString(r.display_price) !== null
        );
        const priceVal = publicReward ? parsePsMoneyString(publicReward.display_price) : baseVal;
        if (priceVal === null || priceVal <= 0) continue;

        if (!validatePriceBounds(priceVal, psCfg.currency, regEntry).ok) continue;

        const regularVal = baseVal && baseVal >= priceVal ? baseVal : priceVal;
        const cut = regularVal > priceVal ? Math.round(((regularVal - priceVal) / regularVal) * 100) : 0;
        const psPlatformVersion = detectPlayStationPlatformVersion(item.name, item.id || '');

        let score = titleCheck.score + 22;
        if (contentType === 'FULL_GAME' || contentType === 'GAME') score += 25;
        if (psPlatformVersion === 'PS5' || psPlatformVersion === 'PS4 & PS5') score += 12;

        candidates.push({
          id: item.id || null,
          name: item.name,
          priceVal,
          regularVal,
          classification: contentType || 'FULL_GAME',
          edition: titleCheck.edition,
          psPlatformVersion,
          priceType: cut > 0 ? 'discounted' : 'standard',
          subscriptionIncluded,
          url: item.id ? `https://store.playstation.com/${psCfg.locale}/product/${item.id}` : `https://store.playstation.com/${psCfg.locale}/search/${encodeURIComponent(q)}`,
          score,
          sourceChannel: 'sony_chihiro_json',
        });
      }
      if (candidates.length > 0) break;
    } catch {}
  }

  candidates.sort((a, b) => b.score - a.score || a.priceVal - b.priceVal);
  return { candidate: candidates[0] || null, status: lastStatus || 200 };
}

function resolveSinglePsGame(q,country,psCfg,regEntry) {
  return shared('ps:'+country+':'+q.toLowerCase(),()=>resolvePs(q,country,psCfg,regEntry));
}
// Require the regional product ID, currency, and visible purchase price to agree.
// Only reviewed regional SKUs may use this path. Premium and bundle names
// must match the reviewed edition, never a fuzzy title or a price alone.
function reviewedSonyPrice(html,entry,country,cfg){
 const row=reviewedSony[entry?.slug]?.[country];
 if(!row)return null;
 const [id,name,category,edition]=row;
 for(const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)){
  let p;try{p=JSON.parse(m[1])}catch{continue}
  if(p?.['@type']!=='Product'||p.sku!==id||p.name!==name||p.category!==category||p.offers?.['@type']!=='Offer')continue;
  const amount=Number(p.offers.price);
  for(const price of html.matchAll(/data-qa="mfeCtaMain#(offer\d+)#finalPrice"[^>]*>([^<]+)/g)){
    const shown=price[2].replaceAll('&nbsp;',' ').trim();
    const key='data-qa="mfeCtaMain#'+price[1]+'#';
    if(html.includes(key+'serviceIcon'))continue;
    const info=html.split(key+'discountInfo"')[1]?.split('>')[1]?.split('<')[0]||'';
    if(/trial|membership|subscribe|ea play|game pass|playstation plus|ps plus/i.test(info))continue;
    const free=entry.slug==='path-of-exile-2'&&shown==='Free'&&p.category==='Full Game'&&
      /free-to-play/i.test(p.description)&&!html.includes(key+'discountInfo')&&
      (p.offers.price==null||amount===0);
    if(!free&&(p.offers.priceCurrency!==cfg.currency||!Number.isFinite(amount)||amount<=0||
      amount>(country==='IN'?15000:200)||!(country==='IN'?/^(Rs\.?|₹|INR)/:/^(US)?\$/).test(shown)||
      parsePsMoneyString(shown)!==amount))continue;
    const platform=detectPlayStationPlatformVersion(name,id);
    const original=html.split(key+'originalPrice"')[1]?.slice(0,480).match(/^[^>]*>(?:<span[^>]*><\/span>)*([^<]+)<\/span>/)?.[1];
    const regular=original&&html.includes(key+'discountBadge"')&&
      (country==='IN'?/^(Rs\.?|₹|INR)/:/^(US)?\$/).test(original.trim())?parsePsMoneyString(original):null;
    return {id,name,priceVal:free?0:amount,regularVal:free?0:regular>amount&&regular<=(country==='IN'?15000:200)?regular:amount,classification:category,
      edition:edition||'Standard Edition',psPlatformVersion:platform+(edition?' · '+edition:''),
      url:'https://store.playstation.com/'+cfg.locale+'/product/'+id,free};
  }
 }
 return null;
}
function sonyPurchase(html,entry,country,cfg){
 if(reviewedSony[entry?.slug]?.[country])return reviewedSonyPrice(html,entry,country,cfg);
 const id=entry?.psRegionProductIds?.[country];
 if(!id||!['IN','US'].includes(country))return null;
 const complete=entry.slug==='ghost-of-yotei'&&id==='UP9000-PPSA26344_00-GHOST2CE00000000';
 for(const m of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)){
  let p;try{p=JSON.parse(m[1])}catch{continue}
  if(p?.['@type']!=='Product'||p.sku!==id||p.offers?.priceCurrency!==cfg.currency)continue;
  if(complete?p.name!=='Ghost of Yōtei™ Complete Edition':p.category!=='Full Game')continue;
  const amount=Number(p.offers.price);
  if(!Number.isFinite(amount)||amount<=0||amount>(country==='IN'?15000:200))continue;
  for(const price of html.matchAll(/data-qa="mfeCtaMain#(offer\d+)#finalPrice"[^>]*>([^<]+)/g)){
    const shown=price[2].replaceAll('&nbsp;',' ').trim();
    if(!(country==='IN'?/^(Rs\.?|₹|INR)/:/^(US)?\$/).test(shown)||parsePsMoneyString(shown)!==amount)continue;
    if(html.includes('data-qa="mfeCtaMain#'+price[1]+'#serviceIcon'))continue;
    return {id,name:p.name,priceVal:amount,regularVal:amount,classification:complete?'COMPLETE_EDITION':'FULL_GAME',
      edition:complete?'Complete Edition':'Standard Edition',psPlatformVersion:complete?'PS5 · Complete Edition':detectPlayStationPlatformVersion(p.name,id),
      url:'https://store.playstation.com/'+cfg.locale+'/product/'+id};
  }
 }
 return null;
}

function matchesPin(entry,country,id) {
  if(entry?.slug==='horizon-forbidden-west-complete-edition'&&!String(id).includes('HFWCE'))return false;
  if(entry?.slug==='the-last-of-us-part-ii-remastered'&&!String(id).includes('-PPSA'))return false;
  if(sonyPins[entry?.slug]?.[country])return sonyPins[entry.slug][country]===id;
  if(entry?.slug==='horizon-zero-dawn-complete-edition'&&!String(id).includes('HRZCE00000000000'))return false;
  if(entry?.expanded&&entry.psRegionProductIds?.[country])return entry.psRegionProductIds[country]===id;
  return entry?.slug !== 'crimson-desert' || country !== 'IN' || id === entry.psRegionProductIds.IN;
}
async function resolvePs(q, country, psCfg, regEntry) {
  const cacheKey = `ps_price_v8:${country}:${q.toLowerCase()}`;
  const strict=!!reviewedSony[regEntry?.slug]?.[country];
  const cached = getCached(cacheKey);
  if (cached && cached.live && cached.verified && typeof cached.price === 'number' && (cached.price > 0||cached.priceType==='free_to_play')) {
    return cached;
  }

  const searchUrl = `https://store.playstation.com/${psCfg.locale}/search/${encodeURIComponent(q)}`;
  let bestProduct = null;
  let lastStatus = 0;
  let sourceChannel = 'none';

  // Channel 1: Direct Regional Product Page if mapped in registry or learned cache
  const slugKey = regEntry?.slug || '';
  const learned = slugKey ? learnedPsMappings[`${slugKey}:${country}`] : null;
  const regionalProdId = regEntry?.psRegionProductIds?.[country] || learned?.productId || null;

  const fetchHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': `${psCfg.locale},en;q=0.9`,
    'Cache-Control': 'no-cache',
  };

  // New registry pins came from Sony's Full Game records. Try that source first.
  if(!strict&&regEntry?.expanded&&regionalProdId){
    const hit=await fetchPsPriceFromChihiro(q,country,psCfg,regEntry).catch(()=>null);
    if(hit?.candidate&&hit.candidate.id===regionalProdId){
      bestProduct=hit.candidate;
      sourceChannel='sony_chihiro_json';
    }
  }
  if (regionalProdId&&!bestProduct) {
    const directProdUrl = `https://store.playstation.com/${psCfg.locale}/product/${regionalProdId}`;
    try {
      const pRes = await fetch(directProdUrl, { headers: fetchHeaders });
      lastStatus = pRes.status;
      if (pRes.ok) {
        const html = await pRes.text();
        const purchase=sonyPurchase(html,regEntry,country,psCfg);
        const cands = purchase?[purchase]:strict?[]:extractPsCandidatesFromHtml(html, q, psCfg, regEntry, directProdUrl);
        if (cands.length) {
          bestProduct = cands.find(c=>matchesPin(regEntry,country,c.id));
          sourceChannel = 'ps_verified_product_id';
        }
      }
    } catch {}
  }

  // Channel 2: Sony Chihiro JSON API (with altTitles fallback)
  if (!bestProduct&&!strict&&!(regEntry?.expanded&&regionalProdId)) {
    const chihiroResult = await fetchPsPriceFromChihiro(q, country, psCfg, regEntry).catch(() => ({ candidate: null, status: 0 }));
    lastStatus = chihiroResult.status;
    if (chihiroResult.candidate && matchesPin(regEntry,country,chihiroResult.candidate.id)) {
      bestProduct = chihiroResult.candidate;
      sourceChannel = chihiroResult.candidate.sourceChannel;
    }
  }

  // Channel 3: Automatic URL-Change Recovery via Concept Page & Search Page
  if (!bestProduct&&!strict&&!(regEntry?.expanded&&regionalProdId)) {
    const candidateUrls = [];
    if (regEntry?.psConceptId) {
      candidateUrls.push(`https://store.playstation.com/${psCfg.locale}/concept/${regEntry.psConceptId}`);
    }
    candidateUrls.push(searchUrl);
    if (Array.isArray(regEntry?.altTitles) && regEntry.altTitles[0]) {
      candidateUrls.push(`https://store.playstation.com/${psCfg.locale}/search/${encodeURIComponent(regEntry.altTitles[0])}`);
    }

    for (const targetUrl of candidateUrls) {
      try {
        const psRes = await fetch(targetUrl, { headers: fetchHeaders });
        lastStatus = psRes.status;
        if (!psRes.ok) continue;
        const html = await psRes.text();
        const cands = extractPsCandidatesFromHtml(html, q, psCfg, regEntry, targetUrl);
        if (cands.length) {
          bestProduct = cands.find(c=>matchesPin(regEntry,country,c.id));
          if (!bestProduct) continue;
          sourceChannel = targetUrl.includes('/concept/') ? 'ps_concept_html_recovery' : 'ps_search_html_recovery';
          break;
        }
      } catch {}
    }
  }

  if(bestProduct && !matchesPin(regEntry,country,bestProduct.id))bestProduct=null;
  if (!bestProduct) {
    return {
      live: false,
      verified: false,
      priceStatus: 'unavailable',
      country,
      url: regionalProdId
        ? `https://store.playstation.com/${psCfg.locale}/product/${regionalProdId}`
        : regEntry?.psConceptId
        ? `https://store.playstation.com/${psCfg.locale}/concept/${regEntry.psConceptId}`
        : searchUrl,
      rejectedReason: lastStatus === 403 ? 'ps_akamai_waf_blocked_403' : `ps_no_verified_price_payload_http_${lastStatus || 0}`,
    };
  }

  const { priceVal, regularVal } = bestProduct;
  const cut =
    regularVal && priceVal !== null && regularVal > priceVal
      ? Math.round(((regularVal - priceVal) / regularVal) * 100)
      : 0;
  const priceType = bestProduct.free?'free_to_play':cut > 0 ? 'discounted' : 'standard';

  if (slugKey) {
    await persistLearnedPsMapping(slugKey, country, {
      productId: bestProduct.id || regionalProdId || regEntry?.psConceptId || null,
      psConceptId: regEntry?.psConceptId || null,
      title: bestProduct.name,
      psPlatformVersion: bestProduct.psPlatformVersion || 'PS5',
      url: bestProduct.url,
    });
  }

  const nowIso = new Date().toISOString();
  const lowRec = bestProduct.free?null:await recordConsoleLow(`ps:${country}:${q.toLowerCase()}${strict?":"+bestProduct.id:""}${bestProduct.classification==="COMPLETE_EDITION"?":complete":""}`, priceVal, psCfg.currency, {
    verified: true,
    isStandaloneBaseGame: true,
    priceType,
    productId: bestProduct.id || regEntry?.psConceptId || null,
    title: bestProduct.name,
    expectedTitle: q,
    edition: bestProduct.edition,
    regularAmount: regularVal,
    format: 'Digital',
    condition: 'New',
  });

  const payload = {
    live: true,
    verified: true,
    priceStatus: 'live',
    isStandaloneBaseGame: true,
    sourceChannel, editionVerified:strict,
    productId: bestProduct.id || regEntry?.psConceptId || null,
    classification: bestProduct.classification,
    edition: bestProduct.edition,
    psPlatformVersion: bestProduct.psPlatformVersion || detectPlayStationPlatformVersion(bestProduct.name, bestProduct.id || ''),
    priceType,
    subscriptionIncluded: bestProduct.subscriptionIncluded || null,
    format: 'Digital',
    condition: 'New',
    country,
    title: bestProduct.name,
    price: priceVal,
    regular: regularVal,
    cut,
    currency: psCfg.currency,
    historyLow: lowRec?.amount ?? priceVal,
    url: bestProduct.url,
    verifiedAt: nowIso,
    fetchedAt: nowIso,
  };

  setCached(cacheKey, payload, 20 * 60 * 1000);
  apiCache.delete(`catalog_live_v8:${country}`);
  return payload;
}

// Refresh all tracked PlayStation titles in bounded groups independently of page requests.
const psRound=new Map(), psDirectory=VERIFIED_PRODUCT_REGISTRY.filter(e=>e.slug!=='hades-ii'&&(!e.stores||e.stores.includes('ps')));
let psActive=0;
const psQueue=[];
function pumpPs(){
  while(psQueue.length&&psActive<5){
    const task=psQueue.shift();psActive++;
    Promise.resolve().then(task.load).catch(()=>null).then(task.resolve).finally(()=>{psActive--;pumpPs();});
  }
}
function psExpansion(country){
  const state=psRound.get(country)||{next:0,prices:new Map(),busy:null};
  psRound.set(country,state);
  if(!state.busy&&Date.now()>=state.next){
    state.next=Date.now()+1200000;
    state.busy=(async()=>{
      const list=psDirectory.slice().sort((a,b)=>Number(state.prices.has(a.slug))-Number(state.prices.has(b.slug))||Number(!!reviewedSony[b.slug]?.[country])-Number(!!reviewedSony[a.slug]?.[country])||Number(!!sonyPins[b.slug]?.[country])-Number(!!sonyPins[a.slug]?.[country]));
      // Keep five global slots busy even when one Sony response is slow.
      let cursor=0;
      await Promise.all(Array.from({length:5},async()=>{
        while(cursor<list.length){
          const g=list[cursor++];
          await new Promise(resolve=>{
          psQueue.push({resolve,load:async()=>{
            const o=await resolveSinglePsGame(g.title,country,PS_LOCALE_MAP[country],g);
            if((o?.price>0||o?.priceType==='free_to_play')&&usablePrice(o)&&o.currency===PS_LOCALE_MAP[country].currency&&matchesPin(g,country,o.productId))
              state.prices.set(g.slug,o);
          }});
          pumpPs();
        });
        }
      }));
    })().catch(()=>{}).finally(()=>{state.busy=null;});
  }
  const result={};
  for(const [slug,o] of state.prices){
    if(usablePrice(o))result[slug]=o;else state.prices.delete(slug);
  }
  return result;
}

async function fetchPsDealsBatch(country = DEFAULT_COUNTRY) {
  const psCfg = PS_LOCALE_MAP[country] || PS_LOCALE_MAP.US;
  const cacheKey = `ps_deals_batch_v8:${country}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const bySlug = {};
  const dealsUrl = `https://store.playstation.com/${psCfg.locale}/category/3f772501-f6f8-49b7-abac-874a88ca4897/1`;
  try {
    const res = await fetch(dealsUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': `${psCfg.locale},en;q=0.9`,
      },
    });
    if (res.ok) {
      const html = await res.text();
      const allCandidates = extractPsCandidatesFromHtml(html, '', psCfg, null, dealsUrl);
      const nowIso = new Date().toISOString();

      for (const regEntry of VERIFIED_PRODUCT_REGISTRY) {
        let bestMatch = null;
        for (const cand of allCandidates) {
          const check = classifyBaseGameTitleMatch(cand.name, regEntry.title, regEntry.altTitles || []);
          if (!matchesPin(regEntry,country,cand.id) || !check.ok || check.isPremium || check.score < 80) continue;
          if (!validatePriceBounds(cand.priceVal, psCfg.currency, regEntry).ok) continue;
          if (!bestMatch || check.score > bestMatch.matchScore) {
            bestMatch = { ...cand, matchScore: check.score };
          }
        }
        if (bestMatch) {
          const cut =
            bestMatch.regularVal > bestMatch.priceVal
              ? Math.round(((bestMatch.regularVal - bestMatch.priceVal) / bestMatch.regularVal) * 100)
              : 0;
          bySlug[regEntry.slug] = {
            productId: bestMatch.id || regEntry.psConceptId || null,
            psPlatformVersion: bestMatch.psPlatformVersion || 'PS5',
            price: bestMatch.priceVal,
            regular: bestMatch.regularVal,
            cut,
            priceType: cut > 0 ? 'discounted' : 'standard',
            subscriptionIncluded: bestMatch.subscriptionIncluded || null,
            currency: psCfg.currency,
            url: bestMatch.url,
            verified: true,
            liveDirect: true,
            verifiedAt: nowIso,
          };
        }
      }
    }
  } catch {}


  if (Object.keys(bySlug).length > 0) {
    setCached(cacheKey, bySlug, 20 * 60 * 1000);
  }
  return bySlug;
}

app.get('/api/ps/price', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    if (!q) return res.status(400).json({ error: 'Missing query parameter q' });

    const psCfg = PS_LOCALE_MAP[country] || PS_LOCALE_MAP.US;
    const regEntry = findVerifiedRegistryEntry({ title: q });
    if(/^grand theft auto (san andreas|vice city|iii) (the )?definitive edition$/.test(normalizeGameTitle(q)))
      return res.json({live:false,verified:false,priceStatus:'bundle_only',slug:editionListings[0].slug});
    const payload = await resolveSinglePsGame(q, country, psCfg, regEntry);
    res.json(payload);
  } catch (err) {
    res.json({ live: false, verified: false, priceStatus: 'unavailable', error: 'Price service unavailable' });
  }
});

// =====================================================================
// 5a. UNIFIED CATALOG LIVE PRICES ENDPOINT (Steam + Xbox + PlayStation + Epic Batch)
// =====================================================================
// Keep each source independently, including its original observation time.
// A late response warms the next request without blocking the Worker.
async function trilogyPrice(country){
 const r=await fetch('https://store.steampowered.com/api/packagedetails?packageids=817628&cc='+country+'&l=english');
 if(!r.ok)return null;
 const pkg=(await r.json())['817628'],p=pkg?.data?.price;
 if(!pkg?.success||pkg.data.apps?.map(x=>x.id).sort().join(',')!=='1546970,1546990,1547000'||
   p?.currency!==PS_LOCALE_MAP[country].currency||!Number.isSafeInteger(p.final)||p.final<=0||
   !Number.isSafeInteger(p.initial)||p.initial<p.final)return null;
 return {productId:'sub/817628',price:p.final/100,regular:p.initial/100,cut:Math.round(100*(1-p.final/p.initial)),
   currency:p.currency,priceType:p.final<p.initial?'discounted':'standard',verified:true,liveDirect:true,
   verifiedAt:new Date().toISOString(),url:'https://store.steampowered.com/sub/817628/'};
}
function source(country,name,load) {
  const key = 'source:'+country+':'+name;
  const cached = getCached(key);
  if (cached) return Promise.resolve(cached);
  return shared(key,async()=>{
    const time = new Date().toISOString();
    const data = await load().catch(()=>null);
    const result = {data,time};
    const short = !data || !Object.keys(data).length;
    setCached(key,result,short ? 60000 : 600000);
    return result;
  });
}
// Publish successful chunks as they finish. A failed chunk never empties other rows.
const lastVerified=new Map();
const xboxMarkets=new Map(), xboxIds=[...VERIFIED_BY_XBOX_BIGID.keys()];
const xboxQueue=[];
let xboxActive=0, xboxCooldown=0;
function xboxState(country){
  if(!xboxMarkets.has(country))xboxMarkets.set(country,{prices:new Map(),next:0,loading:null,errors:0,pending:new Map()});
  return xboxMarkets.get(country);
}
function usablePrice(p,now=Date.now()){
  const time=Date.parse(p?.verifiedAt);
  return p?.verified===true && Number.isFinite(time)&&time<=now+60000&&now-time<21600000&&
    (!p.expiresAt||Date.parse(p.expiresAt)>now);
}
function rememberXbox(country,p){
  if(!p?.isStandaloneBaseGame||!VERIFIED_BY_XBOX_BIGID.has(p.bigId)||p.productId!==p.bigId||
      p.price?.currency!==PS_LOCALE_MAP[country].currency||!usablePrice(p))return;
  const prices=xboxState(country).prices,old=prices.get(p.bigId);
  if(!old||Date.parse(p.verifiedAt)>=Date.parse(old.verifiedAt))prices.set(p.bigId,p);
}
function xboxSnapshot(country){
  const state=xboxState(country);
  for(const [id,p] of state.prices)if(!usablePrice(p))state.prices.delete(id);
  return [...state.prices.values()];
}
function pumpXbox(){
  while(xboxActive<4&&xboxQueue.length){
    const job=xboxQueue.shift();xboxActive++;
    Promise.resolve().then(job.load).then(job.resolve,job.reject).finally(()=>{xboxActive--;pumpXbox();});
  }
}
function xboxChunk(country,ids,priority){
  const key='ms14:'+country+':'+[...ids].sort().join(',');
  return shared(key,()=>new Promise((resolve,reject)=>{
    const load=async()=>{
      if(Date.now()<xboxCooldown)return [];
      try{
        const found=await getXboxProducts(ids,country);
        for(const product of found)rememberXbox(country,product);
        return found;
      }catch(e){xboxState(country).errors++;return [];}
    };
    xboxQueue[priority?'unshift':'push']({load,resolve,reject});pumpXbox();
  }));
}
async function loadXboxIds(country,ids,priority=false){
  const state=xboxState(country),now=Date.now();
  const wanted=[...new Set(ids)];
  const missing=wanted.filter(id=>{
    const old=state.prices.get(id);
    return !usablePrice(old,now)||now-Date.parse(old.verifiedAt)>=600000;
  });
  const jobs=new Set(),size=priority?8:12;
  const queue=[];
  for(const id of missing){
    const pending=state.pending.get(id);
    if(pending)jobs.add(pending);else queue.push(id);
  }
  for(let i=0;i<queue.length;i+=size){
    const chunk=queue.slice(i,i+size);
    const request=xboxChunk(country,chunk,priority).finally(()=>{
      for(const id of chunk)state.pending.delete(id);
    });
    jobs.add(request);
    for(const id of chunk)state.pending.set(id,request);
  }
  const results=(await Promise.all(jobs)).flat().filter(p=>wanted.includes(p.bigId));
  const products=new Map(results.filter(p=>usablePrice(p)).map(p=>[p.bigId,p]));
  for(const id of wanted){
    const p=state.prices.get(id);
    if(usablePrice(p))products.set(id,p);
  }
  return [...products.values()];
}
function catalogXbox(country){
  const state=xboxState(country);
  if(!state.loading&&Date.now()>=state.next){
    state.loading=loadXboxIds(country,xboxIds).then(data=>{
      state.next=Date.now()+(data.length<xboxIds.length*0.92?45000:300000);
      return {data};
    }).finally(()=>{state.loading=null;});
  }
  const data=xboxSnapshot(country);
  return data.length||!state.loading?Promise.resolve({data}):state.loading;
}

app.get('/api/catalog/live-prices', async (req, res) => {
  refreshSteam().catch(()=>{});
  try {
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    const backupTask=epicWarm(country);

    const nowIso = new Date().toISOString();
    psExpansion(country);
    const tasks = {
      trilogy:source(country,"trilogy",()=>trilogyPrice(country)),
      steam:steamCatalogue.refresh(country).then(()=>true),
      xbox:catalogXbox(country),
      ps:source(country,'ps',()=>fetchPsDealsBatch(country)),
      epic:epicStore.refresh(country,epicEntries),
      backup:backupTask
    };
    const results = {};
    const complete = Promise.all(Object.entries(tasks).map(async ([name,p])=>{results[name]=await p;}));
    let timer;
    try {
      await Promise.race([complete,new Promise(resolve=>{timer=setTimeout(resolve,xboxSnapshot(country).length>120?400:1350);})]);
    } finally {clearTimeout(timer);}
    // Leave headroom for cold starts and transfer inside the 12-second Cron timeout.
    // Interactive requests still return as soon as the normal deadline passes.
    if(req.query.waitForSteam==='1'&&!results.steam){
      const remaining=8000-(Date.now()-Date.parse(nowIso));
      if(remaining>0){
        try{
          await Promise.race([tasks.steam,new Promise(resolve=>{timer=setTimeout(resolve,remaining);})]);
        }finally{clearTimeout(timer);}
      }
    }
    const {data:steamJson,stats}=steamCatalogue.snapshot(country);
    const xboxProducts = xboxSnapshot(country);
    const psDealsMap = {...results.ps?.data,...psExpansion(country)};

    const bySteamId=regionalMatches(getCached('epic-offers13:'+country), PS_LOCALE_MAP[country].currency);
    const xboxByBigId = new Map(xboxProducts.filter((p) => p.isStandaloneBaseGame && p.price).map((p) => [p.bigId, p]));
    const bySlug = {};
    const previous=lastVerified.get(country)||new Map();
    lastVerified.set(country,previous);

    for (const entry of VERIFIED_PRODUCT_REGISTRY) {
      const stores = {};
      const sPo = entry.steamAppId && steamJson?.[entry.steamAppId]?.success ? steamJson[entry.steamAppId]?.data?.price_overview : null;
      if (sPo?.currency === PS_LOCALE_MAP[country].currency && typeof sPo.final === 'number' && sPo.final >= 0) {
        const sPrice = +(sPo.final / 100).toFixed(2);
        const sReg = +(sPo.initial / 100).toFixed(2) || sPrice;
        if (Number.isFinite(sPrice) && sReg>=sPrice) {
          const sCut = sPo.discount_percent || 0;
          stores.steam = {
            productId: entry.steamAppId,
            price: sPrice,
            regular: sReg,
            cut: sCut,
            priceType: steamJson[entry.steamAppId].free?'free_to_play':sPrice===0?'giveaway':sCut > 0 ? 'discounted' : 'standard',
            currency: sPo.currency,
            url: `https://store.steampowered.com/app/${entry.steamAppId}/`,
            verified: true,
            liveDirect: true,
            verifiedAt: steamJson[entry.steamAppId].checked,expiresAt:sPo.expiresAt,packageId:sPo.packageId,
          };
        }
      }

      // A cold refresh can time out before the Steam batch. Reuse the original
      // timestamp only while the previous visibility check is still current.
      const prior=previous.get(entry.slug)?.steamRestriction;
      const restriction=steamJson[entry.steamAppId]?.restriction ||
        (!steamJson[entry.steamAppId] && prior?.country===country &&
          Date.now()-Date.parse(prior.verifiedAt)<3600000 ? prior : null);
      if(restriction&&!entry.steamPackageId)stores.steamRestriction=restriction;
      if(steamJson[entry.steamAppId]?.alternative)stores.steamAlternative=steamJson[entry.steamAppId].alternative;
      if(entry.steamPackageId&&results.trilogy?.data)stores.steam=results.trilogy.data;
      // Reuse R9 detail lookups only within this market and for the same game.
      const titleKey = entry.title.toLowerCase();
      const detail = entry.xboxBigId && getCached(`xbox_game_v8:${entry.xboxBigId}:${country}:${titleKey}`);
      const batch = xboxByBigId.get(entry.xboxBigId);
      const xp = detail && (!batch || detail.verifiedAt > batch.verifiedAt) ? detail : batch;
      if (entry.xboxBigId && xp?.verified && xp.isStandaloneBaseGame && xp.price?.currency === PS_LOCALE_MAP[country].currency &&
          entry.xboxBigId === xp.bigId && !(Date.parse(xp.expiresAt)<=Date.now())) {
        stores.xbox = {
          productId: xp.bigId,
          bigId: xp.bigId,
          title: xp.title, expiresAt: xp.expiresAt,
          price: xp.price.amount,
          regular: xp.regular?.amount ?? xp.price.amount,
          cut: xp.cut || 0,
          priceType: xp.priceType || (xp.cut > 0 ? 'discounted' : 'standard'),
          subscriptionIncluded: xp.subscriptionIncluded || null,
          currency: xp.price.currency,
          historyLow: xp.historyLow?.amount ?? xp.price.amount,
          url: xp.url,
          verified: true,
          liveDirect: true,
          verifiedAt: xp.verifiedAt || nowIso,
        };
      }

      const cachedPs = getCached(`ps_price_v8:${country}:${entry.title.toLowerCase()}`);
      if (cachedPs && cachedPs.live && cachedPs.verified && typeof cachedPs.price === 'number' && (cachedPs.price > 0||cachedPs.priceType==='free_to_play')) {
        stores.ps = {
          editionVerified:cachedPs.editionVerified,productId: cachedPs.productId || entry.psConceptId || null,
          psPlatformVersion: cachedPs.psPlatformVersion || 'PS5',
          price: cachedPs.price,
          regular: cachedPs.regular ?? cachedPs.price,
          cut: cachedPs.cut || 0,
          priceType: cachedPs.priceType || (cachedPs.cut > 0 ? 'discounted' : 'standard'),
          subscriptionIncluded: cachedPs.subscriptionIncluded || null,
          currency: cachedPs.currency,
          historyLow: cachedPs.historyLow ?? cachedPs.price,
          url: cachedPs.url,
          verified: true,
          liveDirect: true,
          verifiedAt: cachedPs.verifiedAt || nowIso,
        };
      } else if (psDealsMap[entry.slug]&&matchesPin(entry,country,psDealsMap[entry.slug].productId)&&(!reviewedSony[entry.slug]?.[country]||psDealsMap[entry.slug].editionVerified)) {
        stores.ps = psDealsMap[entry.slug];
      }

      const direct=epicStore.get(country,entry.slug);
      const cachedEpic=getCached(`epic_price_v8:${country}:${entry.title.toLowerCase()}`);
      const match=bySteamId.get(String(entry.steamAppId));
      const epicBlocked=epicStore.restriction(country,entry.slug);
      if(direct)stores.epic=direct;
      else if(epicBlocked)stores.epicRestriction=epicBlocked;
      else{
        const offer=epicBackupPrice(entry,country,cachedEpic,match);
        if(offer)stores.epic=offer;
      }
      const prev=previous.get(entry.slug)||{};
      for(const key of ['xbox','steam','ps','epic']){
        if(key==='steam'&&restriction)continue;
        if(key==='epic'&&(epicBlocked||epicReviewReason(entry.slug,country)&&!prev.epic?.epicPurchaseVerified))continue;
        const older=prev[key],latest=stores[key];
        if(usablePrice(older)&&(!usablePrice(latest)||Date.parse(latest.verifiedAt)<Date.parse(older.verifiedAt))){
          stores[key]=older;
        }else if(!usablePrice(latest))delete stores[key];
      }
      previous.set(entry.slug,stores);
      bySlug[entry.slug] = {
        slug: entry.slug,
        title: entry.title,
        steamAppId: entry.steamAppId,
        xboxBigId: entry.xboxBigId,
        psConceptId: entry.psConceptId || null,
        stores,
      };
    }

    const payload = {
      country,
      buildVersion: BUILD_VERSION,
      verifiedAt: nowIso,
      bySlug,
    };
    payload.steamRefresh=catalogueStatus(stats);
    payload.pendingStores = Object.keys(tasks).filter(k=>!results[k]||k==='ps'&&psRound.get(country)?.busy||k==='xbox'&&xboxState(country).loading);
    payload.coverage=Object.fromEntries(['steam','xbox','ps','epic'].map(k=>[k,Object.values(bySlug).filter(g=>g.stores[k]).length]));
    res.set('Cache-Control','no-store');
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: 'Price service unavailable' });
  }
});

// =====================================================================
// 5b. HISTORICAL RECORD AUDIT & LIVE CATALOG VERIFICATION ENDPOINTS
// =====================================================================
app.get('/api/audit/lows', async (req, res) => {
  const report = await auditAndSanitizeConsoleLows(false);
  res.json({ buildVersion: BUILD_VERSION, ...report });
});

app.post('/api/audit/lows', async (req, res) => {
  const apply = req.query.apply === '1' || req.query.apply === 'true';
  const report = await auditAndSanitizeConsoleLows(apply);
  res.json({ buildVersion: BUILD_VERSION, ...report });
});

app.get('/api/audit/verify-catalog', async (req, res) => {
  try {
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    const sampleGames = VERIFIED_PRODUCT_REGISTRY.slice(0, 25);

    const xboxIds = sampleGames.map((g) => g.xboxBigId).filter(Boolean);
    const steamIds = sampleGames.map((g) => g.steamAppId).filter(Boolean);

    const [xboxProds, steamRes] = await Promise.all([
      getXboxProducts(xboxIds, country),
      fetch(`https://store.steampowered.com/api/appdetails?appids=${steamIds.join(',')}&cc=${country}&filters=price_overview`)
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({})),
    ]);

    const xboxById = new Map(xboxProds.map((p) => [p.bigId, p]));
    const results = sampleGames.map((g) => {
      const sPo = steamRes?.[g.steamAppId]?.data?.price_overview || null;
      const xProd = g.xboxBigId ? xboxById.get(g.xboxBigId) : null;
      return {
        title: g.title,
        slug: g.slug,
        psConceptId: g.psConceptId || null,
        steam: sPo
          ? { verified: true, productId: g.steamAppId, price: +(sPo.final / 100).toFixed(2), regular: +(sPo.initial / 100).toFixed(2), currency: sPo.currency }
          : { verified: false, priceStatus: 'unavailable' },
        xbox: g.xboxBigId
          ? xProd && xProd.isStandaloneBaseGame && xProd.price
            ? { verified: true, bigId: xProd.bigId, matchedTitle: xProd.title, edition: xProd.edition, price: xProd.price.amount, regular: xProd.regular?.amount, currency: xProd.price.currency, url: xProd.url }
            : { verified: false, priceStatus: 'unavailable', rejectedReason: xProd?.rejectedReason || 'not_found' }
          : { notAvailableOnPlatform: true },
      };
    });

    const dlcGuardPassed =
      BLOCKED_XBOX_ADDON_IDS.has('9N5MDNHB2L6S') &&
      !classifyBaseGameTitleMatch('Resident Evil Requiem - Deluxe Kit', 'Resident Evil Requiem').ok;

    const physicalGuardPassed =
      !inspectPhysicalListing({ title: 'Resident Evil Requiem PS5', source: 'Cashify', extracted_price: 799 }, 'Resident Evil Requiem', 'IN', 'INR').ok &&
      !inspectPhysicalListing({ title: 'Resident Evil Requiem PS5', source: 'Ubuy India', extracted_price: 191032 }, 'Resident Evil Requiem', 'IN', 'INR').ok;

    res.json({
      buildVersion: BUILD_VERSION,
      country,
      auditedAt: new Date().toISOString(),
      testedCount: results.length,
      residentEvilRequiemDlcBlocked: dlcGuardPassed,
      cashifyAndUbuyOutliersBlocked: physicalGuardPassed,
      results,
    });
  } catch (err) {
    res.status(500).json({ error: 'Price service unavailable' });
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
    refreshSteam().catch(()=>{});
    // Warm the two main regions without delaying the health endpoint.
    for(const [index,country] of [...new Set([DEFAULT_COUNTRY,'US'])].entries()){
      setTimeout(()=>{
        if(!PS_LOCALE_MAP[country])return;
        source(country,"trilogy",()=>trilogyPrice(country)).catch(()=>{});
        catalogXbox(country).catch(()=>{});
        psExpansion(country);
        epicWarm(country);
        steamCatalogue.refresh(country).catch(()=>{});
      },index*1500).unref();
    }
    console.log(`GamePulse Unified Backend (${BUILD_VERSION}) running on http://localhost:${PORT}`);
  });
});
