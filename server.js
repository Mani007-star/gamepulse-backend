/**
 * GamePulse Unified Real-Time Backend Server (Node.js + Express)
 * Build: v2026.12.16-tabs-r12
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
const BUILD_VERSION = 'v2026.12.16-tabs-r12';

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
  { key: '2483190', slug: 'forza-horizon-6', stores: ["steam", "xbox", "ps"], title: 'Forza Horizon 6', altTitles: ['Forza Horizon 6 PS5', 'Forza Horizon 6 Standard Edition'], steamAppId: '2483190', xboxBigId: '9N431PX143P8', xboxTitle: "Forza Horizon 6 Standard Edition", psConceptId: '10016840', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  { key: '1245620', slug: 'elden-ring', stores: ["steam", "ps", "xbox"], title: 'ELDEN RING', altTitles: ['ELDEN RING PS4 & PS5', 'Elden Ring PS5'], steamAppId: '1245620', xboxBigId: '9P3J32CTXLRZ', xboxTitle: "ELDEN RING", psConceptId: '10000333', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 6500, minPriceUsd: 18, maxPriceUsd: 85 },
  { key: '1091500', slug: 'cyberpunk-2077', title: 'Cyberpunk 2077', altTitles: ['Cyberpunk 2077 PS4 & PS5', 'Cyberpunk 2077 PS5'], steamAppId: '1091500', xboxBigId: 'BX3M8L83BBRW', xboxTitle: "Cyberpunk 2077", psConceptId: '234567', edition: 'Standard Edition', minPriceInr: 800, maxPriceInr: 6000, minPriceUsd: 12, maxPriceUsd: 85 },
  { key: '1174180', slug: 'red-dead-redemption-2', title: 'Red Dead Redemption 2', altTitles: ['Red Dead Redemption 2 PS4'], steamAppId: '1174180', xboxBigId: '9N2ZDN7NWQKV', xboxTitle: "Red Dead Redemption 2", psConceptId: '227490', edition: 'Standard Edition', minPriceInr: 700, maxPriceInr: 6000, minPriceUsd: 10, maxPriceUsd: 85 },
  { key: '271590', slug: 'grand-theft-auto-v-enhanced', title: 'Grand Theft Auto V', altTitles: ['Grand Theft Auto V Enhanced', 'Grand Theft Auto V (PlayStation®5)', 'Grand Theft Auto V PS5', 'GTA V'], steamAppId: '271590', xboxBigId: '9P8RQH67TTT1', xboxTitle: "Grand Theft Auto V (Xbox One & Xbox Series X|S)", psConceptId: '10001130', edition: 'Standard Edition', minPriceInr: 600, maxPriceInr: 5500, minPriceUsd: 9, maxPriceUsd: 75 },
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
  { key: '1593500', slug: 'god-of-war', title: 'God of War', altTitles: ['God of War PS4'], steamAppId: '1593500', xboxBigId: null, psConceptId: '227319', edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5500, minPriceUsd: 8, maxPriceUsd: 70 },
  { key: '2215430', slug: 'ghost-of-tsushima-directors-cut', title: 'Ghost of Tsushima DIRECTOR’S CUT', altTitles: ["Ghost of Tsushima Director's Cut", 'Ghost of Tsushima'], steamAppId: '2215430', xboxBigId: null, psConceptId: '233202', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '1817070', slug: 'marvels-spider-man-remastered', title: "Marvel's Spider-Man Remastered", altTitles: ["Marvel’s Spider-Man Remastered"], steamAppId: '1817070', xboxBigId: null, psConceptId: '10000908', edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5500, minPriceUsd: 20, maxPriceUsd: 75 },
  { key: '2651280', slug: 'marvels-spider-man-2', title: "Marvel's Spider-Man 2", altTitles: ["Marvel’s Spider-Man 2", "Marvel's Spider-Man 2 PS5"], steamAppId: '2651280', xboxBigId: null, psConceptId: '10002456', edition: 'Standard Edition', minPriceInr: 2000, maxPriceInr: 6500, minPriceUsd: 30, maxPriceUsd: 85 },
  { key: '2322010', slug: 'god-of-war-ragnarok', title: 'God of War Ragnarök', altTitles: ['God of War Ragnarok', 'God of War Ragnarök PS5'], steamAppId: '2322010', xboxBigId: null, psConceptId: '10001850', edition: 'Standard Edition', minPriceInr: 2000, maxPriceInr: 6500, minPriceUsd: 30, maxPriceUsd: 85 },
  // Expanded PS5 / PS4 verified catalog coverage (all 40+ previously unmapped titles)
  { key: '1771300', slug: 'kingdom-come-deliverance-ii', title: 'Kingdom Come: Deliverance II', altTitles: ['Kingdom Come: Deliverance 2'], steamAppId: '1771300', xboxBigId: '9N4W31HSMVVD', xboxTitle: "Kingdom Come: Deliverance II", psConceptId: '10009261', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  { key: '3008130', slug: 'dying-light-the-beast', title: 'Dying Light: The Beast', altTitles: ['Dying Light The Beast PS5'], steamAppId: '3008130', xboxBigId: '9P7ZG9MQKKLN', xboxTitle: "Dying Light: The Beast", psConceptId: '10011898', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '1941540', slug: 'mafia-the-old-country', stores: ["steam", "ps", "xbox"], title: 'Mafia: The Old Country', altTitles: ['Mafia The Old Country PS5'], steamAppId: '1941540', xboxBigId: '9P834N9S4LL0', xboxTitle: "Mafia: The Old Country", psConceptId: '10011895', edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  { key: '2420110', slug: 'horizon-forbidden-west-complete-edition', title: 'Horizon Forbidden West Complete Edition', altTitles: ['Horizon Forbidden West'], steamAppId: '2420110', xboxBigId: null, psConceptId: '10000886', edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  { key: '1151640', slug: 'horizon-zero-dawn-complete-edition', title: 'Horizon Zero Dawn Complete Edition', altTitles: ['Horizon Zero Dawn Remastered', 'Horizon Zero Dawn'], steamAppId: '1151640', xboxBigId: null, psConceptId: '217500', edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5500, minPriceUsd: 10, maxPriceUsd: 75 },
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
  { key: '1547000', slug: 'grand-theft-auto-san-andreas-the-definitive-edition', stores: ["steam", "ps", "xbox"], title: 'Grand Theft Auto: San Andreas – The Definitive Edition', altTitles: ['Grand Theft Auto: The Trilogy – The Definitive Edition'], steamAppId: '1547000', xboxBigId: '9P7RSGG6Z699', xboxTitle: "Grand Theft Auto: San Andreas – The Definitive Edition", psConceptId: '10003497', edition: 'Standard Edition', minPriceInr: 800, maxPriceInr: 5500, minPriceUsd: 15, maxPriceUsd: 70 },
  { key: '1546990', slug: 'grand-theft-auto-vice-city-the-definitive-edition', stores: ["steam", "ps", "xbox"], title: 'Grand Theft Auto: Vice City – The Definitive Edition', altTitles: ['Grand Theft Auto: The Trilogy – The Definitive Edition'], steamAppId: '1546990', xboxBigId: '9PC16M34CB91', xboxTitle: "Grand Theft Auto: Vice City – The Definitive Edition", psConceptId: '10003497', edition: 'Standard Edition', minPriceInr: 800, maxPriceInr: 5500, minPriceUsd: 15, maxPriceUsd: 70 },
  { key: '1546970', slug: 'grand-theft-auto-iii-the-definitive-edition', stores: ["steam", "ps", "xbox"], title: 'Grand Theft Auto III – The Definitive Edition', altTitles: ['Grand Theft Auto: The Trilogy – The Definitive Edition'], steamAppId: '1546970', xboxBigId: '9NF3HCF7MWB4', xboxTitle: "Grand Theft Auto III – The Definitive Edition", psConceptId: '10003497', edition: 'Standard Edition', minPriceInr: 800, maxPriceInr: 5500, minPriceUsd: 15, maxPriceUsd: 70 },
  { key: 'death-stranding-2', slug: 'death-stranding-2-on-the-beach', stores: ["ps"], title: 'Death Stranding 2: On The Beach', altTitles: ['DEATH STRANDING 2: ON THE BEACH'], steamAppId: '', xboxBigId: null, psConceptId: '10004199', edition: 'Standard Edition', minPriceInr: 2500, maxPriceInr: 7000, minPriceUsd: 40, maxPriceUsd: 90 },
  { key: 'ghost-of-yotei', slug: 'ghost-of-yotei', stores: ["ps"], title: 'Ghost of Yōtei', altTitles: ['Ghost of Yotei', 'GHOST OF YŌTEI'], steamAppId: '', xboxBigId: null, psConceptId: '10011897', edition: 'Standard Edition', minPriceInr: 2500, maxPriceInr: 7000, minPriceUsd: 40, maxPriceUsd: 90 },
  { key: 'gta-vi', slug: 'grand-theft-auto-vi', stores: ["ps", "xbox"], title: 'Grand Theft Auto VI', altTitles: ['Grand Theft Auto 6', 'GTA VI'], steamAppId: '', xboxBigId: '9NP019G7NZXT', xboxTitle: "Grand Theft Auto VI", psConceptId: '10009568', edition: 'Standard Edition', minPriceInr: 3500, maxPriceInr: 9500, minPriceUsd: 50, maxPriceUsd: 110 },
  {"key": "12210", "slug": "grand-theft-auto-iv-the-complete-edition", "title": "Grand Theft Auto IV: The Complete Edition", "steamAppId": "12210", "xboxBigId": null, "altTitles": [], "edition": "Standard Edition", "stores": ["steam", "xbox"]},
  {"key": "1466860", "slug": "age-of-empires-iv-anniversary-edition", "title": "Age of Empires IV: Anniversary Edition", "steamAppId": "1466860", xboxBigId: '9PHH1ZWRSZ41', xboxTitle: "Age of Empires IV: Anniversary Edition", "altTitles": [], "edition": "Standard Edition", "stores": ["steam", "xbox"]},
  {"key": "949230", "slug": "cities-skylines-ii", "title": "Cities: Skylines II", "steamAppId": "949230", xboxBigId: '9NH213LRNGPC', xboxTitle: "Cities: Skylines II", "altTitles": [], "edition": "Standard Edition", "stores": ["steam", "xbox"]},
  {"key": "1363080", "slug": "manor-lords", "title": "Manor Lords", "steamAppId": "1363080", "xboxBigId": null, "altTitles": [], "edition": "Standard Edition", "stores": ["steam", "epic", "xbox"]},
  {"key": "1145350", "slug": "hades-ii", "title": "Hades II", "steamAppId": "1145350", xboxBigId: '9PCR3Z2MSM4T', xboxTitle: "Hades II", "altTitles": [], "edition": "Standard Edition", "stores": ["steam", "epic", "ps", "xbox"]},
  {"key": "fable", "slug": "fable", "title": "Fable", "steamAppId": "", xboxBigId: '9NMVCQLV8BD4', xboxTitle: "Fable Standard Edition", "altTitles": [], "edition": "Standard Edition", "stores": ["steam", "xbox"]},
];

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
    const match = productKind === 'Game' && norm(title) === norm(pinned.xboxTitle) &&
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
      await saveJson(LOWS_FILE, consoleLows);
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
      await saveJson(LOWS_FILE, consoleLows);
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
  ["1547000", "Grand Theft Auto: San Andreas – The Definitive Edition", "capsule_231x87.jpg"],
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
  for(const country of Object.keys(PS_LOCALE_MAP)){
    steamState.prices.delete(country+':'+id);
    apiCache.delete('steam-visibility:'+country+':'+id);
    apiCache.delete('steam_single_v8:'+country+':'+id);
    if(VERIFIED_BY_STEAM_ID.has(id))apiCache.delete('source:'+country+':steam');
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
      const input={ids:group.map(id=>({appid:Number(id)})),context:{country_code:country,language:'english'},data_request:{}};
      const url='https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json='+encodeURIComponent(JSON.stringify(input));
      const r=await globalThis.fetch(url,{signal:AbortSignal.timeout(2000)});
      if(r.status===429)steamState.browsePause=Date.now()+300000;
      if(!r.ok)return [];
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
        const entry={state,time:new Date().toISOString()};
        setCached(key+id,entry,state==='free'?1800000:600000);
        out.push([id,entry]);
      }
      return out;
    }).catch(()=>[]);
    for(const [id,entry] of result)hits.set(id,entry);
  }));
  return hits;
}
async function regionalSteamBatch(ids,country){
  const currency=PS_LOCALE_MAP[country].currency;
  const [prices,visibility]=await Promise.all([
    fetch('https://store.steampowered.com/api/appdetails?appids='+ids.join(',')+'&cc='+country+'&filters=price_overview')
      .then(r=>{if(r.status===429)steamState.paused=Date.now()+300000;return r.ok?r.json():{};}).catch(()=>({})),
    steamVisibility(ids,country)
  ]);
  const records={};
  for(const id of ids){
    const row=prices?.[id],p=row?.success&&row?.data?.price_overview;
    const meta=visibility.get(id);
    if(meta?.state==='unavailable'){records[id]={success:false,unavailable:true};continue;}
    const paid=p&&p.currency===currency&&Number.isSafeInteger(p.final)&&p.final>=0&&Number.isSafeInteger(p.initial)&&p.initial>0&&p.initial>=p.final;
    if(paid)records[id]={success:true,data:{price_overview:p}};
    else if(!p&&meta?.state==='free'){
      records[id]={success:true,free:true,checked:meta.time,data:{price_overview:{initial:0,final:0,currency,discount_percent:0}}};
    }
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
        cache.set(country+':'+id,{until:now+(ok?600000:120000),value,unavailable:!!rec?.unavailable});
      }
    }).catch(()=>{});
  }
  return rows.map(g=>{
    const rec=cache.get(country+':'+g.id);
    const fresh=rec?.until>Date.now();
    return {...g,price:fresh?rec.value:null,unavailable:!!(fresh&&rec.unavailable)};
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
    const list=(view==='rotation'?steamSeeds:steamList(view)).filter(g=>!q || g.name.toLowerCase().includes(q));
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
    steam: steamStatus(),
    itadConfigured: Boolean(ITAD_API_KEY),
    physicalLiveConfigured: Boolean(SERPAPI_KEY),
    verifiedRegistryCount: VERIFIED_PRODUCT_REGISTRY.length,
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
          verifiedAt: nowIso,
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
    const appId = String(req.params.appId || '').trim();
    if (!validId(appId)) return res.status(400).json({ error: 'Invalid Steam appId' });
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();

    const cacheKey = `steam_single_v8:${country}:${appId}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const result=await shared('details:'+cacheKey,async()=>{
    const [detailsRes, playersRes] = await Promise.all([
      fetch(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=${encodeURIComponent(country)}&l=english`),
      fetch(`https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=${appId}`).catch(() => null),
    ]);

    if (!detailsRes.ok) throw new Error(`Steam details ${detailsRes.status}`);
    const detailsJson = await detailsRes.json();
    const gameData = detailsJson?.[appId]?.success ? detailsJson[appId].data : null;
    if (!gameData || gameData.type!=='game' || String(gameData.steam_appid)!==appId) return null;

    const currency=PS_LOCALE_MAP[country].currency;
    const raw=gameData.price_overview;
    const po=raw?.currency===currency && Number.isSafeInteger(raw.final) && raw.final>=0 &&
      Number.isSafeInteger(raw.initial) && raw.initial>=raw.final ? raw:null;
    const isFree=gameData.is_free===true && !raw;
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
      isFree,
      verified: priceAmt !== null,
      liveDirect: priceAmt !== null,
      priceStatus: priceAmt !== null ? 'live' : 'unavailable',
      price: priceAmt !== null ? { amount: priceAmt, currency } : null,
      regular: regularAmt !== null ? { amount: regularAmt, currency } : null,
      cut: po?.discount_percent || 0,
      currentPlayers,
      url: `https://store.steampowered.com/app/${appId}/`,
      verifiedAt: nowIso,
      fetchedAt: nowIso,
    };

    setCached(cacheKey, payload, 5 * 60 * 1000);
    return payload;
    });
    if(!result){
      const info=(await steamVisibility([appId],country)).get(appId);
      if(info?.state==='unavailable')return res.json({appId,title:steamList('all').find(g=>g.id===appId)?.name||'Steam game',verified:false,unavailable:true});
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
      .filter((it) => validId(it.id) && it.type === 'app' && classifyBaseGameTitleMatch(it.name, '').ok)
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
function epicOffer(row,country) {
  // ITAD shop 16. Do not substitute the first deal from another shop.
  if (!Array.isArray(row?.deals)) return undefined;
  return row.deals.find(d => Number(d?.shop?.id) === 16 &&
    d.price?.currency === PS_LOCALE_MAP[country]?.currency &&
    Number.isFinite(d.price.amount) && d.price.amount > 0);
}
app.get('/api/epic/price', async (req, res) => {
  try {
    if (!ITAD_API_KEY) {
      return res.json({ live: false, verified: false, priceStatus: 'unavailable', note: 'ITAD_API_KEY not configured' });
    }
    const q = String(req.query.q || '').trim();
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    if (!q) return res.status(400).json({ error: 'Missing query parameter q' });

    const cacheKey = `epic_price_v8:${country}:${q.toLowerCase()}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const lookupRes = await fetch(
      `https://api.isthereanydeal.com/games/lookup/v1?key=${encodeURIComponent(ITAD_API_KEY)}&title=${encodeURIComponent(q)}`
    );
    if (!lookupRes.ok) return res.json({ live: false, verified: false, priceStatus: 'unavailable', country, rejectedReason: 'lookup_http_' + lookupRes.status });
    const lookupJson = await lookupRes.json();
    const gameNode = lookupJson?.game;
    const gameId = gameNode?.id;
    if (!gameId) return res.json({ live: false, verified: false, priceStatus: 'unavailable', country, rejectedReason: 'title_not_found' });

    if (gameNode.type && String(gameNode.type).toLowerCase() !== 'game') {
      return res.json({
        live: false,
        verified: false,
        priceStatus: 'unavailable',
        country,
        rejectedReason: `itad_non_game_type:${gameNode.type}`,
      });
    }
    const regEntry = findVerifiedRegistryEntry({ title: q });
    const titleCheck = classifyBaseGameTitleMatch(gameNode.title, q, regEntry?.altTitles || []);
    if (!titleCheck.ok || titleCheck.isPremium) {
      return res.json({
        live: false,
        verified: false,
        priceStatus: 'unavailable',
        country,
        rejectedReason: titleCheck.reason,
      });
    }

    const pricesRes = await fetch(
      `https://api.isthereanydeal.com/games/prices/v3?key=${encodeURIComponent(ITAD_API_KEY)}&country=${country}&shops=16`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([gameId]),
      }
    );
    if (!pricesRes.ok) return res.json({ live: false, verified: false, priceStatus: 'unavailable', country, rejectedReason: 'prices_http_' + pricesRes.status });
    const pricesJson = await pricesRes.json();
    const entry = Array.isArray(pricesJson) ? pricesJson[0] : null;
    const epicDeal = epicOffer(entry,country);
    if (!epicDeal || typeof epicDeal.price?.amount !== 'number' || epicDeal.price.amount <= 0) {
      return res.json({ live: false, verified: false, priceStatus: 'unavailable', country, rejectedReason: 'no_matching_epic_price' });
    }

    const bounds = validatePriceBounds(epicDeal.price.amount, epicDeal.price.currency, regEntry);
    if (!bounds.ok) {
      return res.json({ live: false, verified: false, priceStatus: 'unavailable', country, rejectedReason: bounds.reason });
    }

    const nowIso = new Date().toISOString();
    const cut = epicDeal.cut || 0;
    const payload = {
      live: true,
      verified: true,
      priceStatus: 'live',
      isStandaloneBaseGame: true,
      productId: gameId,
      title: gameNode.title || q,
      edition: titleCheck.edition,
      priceType: cut > 0 ? 'discounted' : 'standard',
      format: 'Digital',
      condition: 'New',
      country,
      price: epicDeal.price.amount,
      regular: epicDeal.regular?.amount ?? epicDeal.price.amount,
      cut,
      currency: epicDeal.price.currency,
      historyLow: epicDeal.price.amount,
      url: epicDeal.url || '',
      verifiedAt: nowIso,
      fetchedAt: nowIso,
    };

    setCached(cacheKey, payload, 15 * 60 * 1000);
    res.json(payload);
  } catch (err) {
    res.json({ live: false, verified: false, priceStatus: 'unavailable', error: 'Price service unavailable' });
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
  const res = await fetch(url);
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
    if (cached) return res.json(cached);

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

    const cacheKey = `xbox_batch_v8:${market}:${bigIds.sort().join(',')}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const products = bigIds.every(id=>VERIFIED_BY_XBOX_BIGID.has(id))
      ? ((await catalogXbox(market)).data||[]).filter(p=>bigIds.includes(p.bigId))
      : await getXboxProducts(bigIds, market);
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
    setCached(cacheKey, payload, payload.count ? 5 * 60 * 1000 : 30000);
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
        const baseVal = parsePsMoneyString(sku.display_price) ?? rawNumericBase;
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
function matchesPin(entry,country,id) {
  return entry?.slug !== 'crimson-desert' || country !== 'IN' || id === entry.psRegionProductIds.IN;
}
async function resolvePs(q, country, psCfg, regEntry) {
  const cacheKey = `ps_price_v8:${country}:${q.toLowerCase()}`;
  const cached = getCached(cacheKey);
  if (cached && cached.live && cached.verified && typeof cached.price === 'number' && cached.price > 0) {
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

  if (regionalProdId) {
    const directProdUrl = `https://store.playstation.com/${psCfg.locale}/product/${regionalProdId}`;
    try {
      const pRes = await fetch(directProdUrl, { headers: fetchHeaders });
      lastStatus = pRes.status;
      if (pRes.ok) {
        const html = await pRes.text();
        const cands = extractPsCandidatesFromHtml(html, q, psCfg, regEntry, directProdUrl);
        if (cands.length) {
          bestProduct = cands.find(c=>matchesPin(regEntry,country,c.id));
          sourceChannel = 'ps_verified_product_id';
        }
      }
    } catch {}
  }

  // Channel 2: Sony Chihiro JSON API (with altTitles fallback)
  if (!bestProduct) {
    const chihiroResult = await fetchPsPriceFromChihiro(q, country, psCfg, regEntry).catch(() => ({ candidate: null, status: 0 }));
    lastStatus = chihiroResult.status;
    if (chihiroResult.candidate && matchesPin(regEntry,country,chihiroResult.candidate.id)) {
      bestProduct = chihiroResult.candidate;
      sourceChannel = chihiroResult.candidate.sourceChannel;
    }
  }

  // Channel 3: Automatic URL-Change Recovery via Concept Page & Search Page
  if (!bestProduct) {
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
  const priceType = cut > 0 ? 'discounted' : 'standard';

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
  const lowRec = await recordConsoleLow(`ps:${country}:${q.toLowerCase()}`, priceVal, psCfg.currency, {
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
    sourceChannel,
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

  const missingPsEntries = VERIFIED_PRODUCT_REGISTRY.filter(e => (!e.stores || e.stores.includes('ps')) && !bySlug[e.slug]);
  const CHUNK_SIZE = 8;
  for (let i = 0; i < missingPsEntries.length; i += CHUNK_SIZE) {
    const slice = missingPsEntries.slice(i, i + CHUNK_SIZE);
    await Promise.all(
      slice.map(async (entry) => {
        const res = await resolveSinglePsGame(entry.title, country, psCfg, entry).catch(() => null);
        if (res && res.live && res.verified && typeof res.price === 'number' && res.price > 0) {
          bySlug[entry.slug] = {
            productId: res.productId,
            psPlatformVersion: res.psPlatformVersion || 'PS5',
            price: res.price,
            regular: res.regular,
            cut: res.cut || 0,
            priceType: res.priceType || (res.cut > 0 ? 'discounted' : 'standard'),
            subscriptionIncluded: res.subscriptionIncluded || null,
            currency: res.currency,
            historyLow: res.historyLow,
            url: res.url,
            verified: true,
            liveDirect: true,
            verifiedAt: res.verifiedAt,
          };
        }
      })
    );
  }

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
    const payload = await resolveSinglePsGame(q, country, psCfg, regEntry);
    res.json(payload);
  } catch (err) {
    res.json({ live: false, verified: false, priceStatus: 'unavailable', error: 'Price service unavailable' });
  }
});

// =====================================================================
// 5a. UNIFIED CATALOG LIVE PRICES ENDPOINT (Steam + Xbox + PlayStation + Epic Batch)
// =====================================================================
async function fetchEpicBatchByTitles(entries, country = DEFAULT_COUNTRY) {
  if (!ITAD_API_KEY || !entries.length) return {};
  const cacheKey = `epic_batch_v8:${country}`;
  const cached = getCached(cacheKey);
  if (cached) return cached;

  const bySlug = {};
  const nowIso = new Date().toISOString();
  const idToEntry = new Map();

  for (let i = 0; i < entries.length; i += 8) {
    const chunk = entries.slice(i, i + 8);
    await Promise.all(
      chunk.map(async (entry) => {
        try {
          const idKey = 'itad-id:'+entry.slug;
          const hit = getCached(idKey);
          if (hit) { idToEntry.set(hit.id,entry); return; }
          const r = await fetch(
            `https://api.isthereanydeal.com/games/lookup/v1?key=${encodeURIComponent(ITAD_API_KEY)}&title=${encodeURIComponent(entry.title)}`
          );
          if (!r.ok) return;
          const j = await r.json();
          const gNode = j?.game;
          if (!gNode?.id) return;
          if (gNode.type && String(gNode.type).toLowerCase() !== 'game') return;
          const match = classifyBaseGameTitleMatch(gNode.title, entry.title, entry.altTitles || []);
          if (!match.ok || match.isPremium) return;
          setCached(idKey,{id:gNode.id},86400000);
          idToEntry.set(gNode.id, entry);
        } catch {}
      })
    );
  }

  const itadIds = Array.from(idToEntry.keys());
  if (itadIds.length > 0) {
    try {
      const pRes = await fetch(
        `https://api.isthereanydeal.com/games/prices/v3?key=${encodeURIComponent(ITAD_API_KEY)}&country=${encodeURIComponent(country)}&shops=16`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(itadIds),
        }
      );
      if (pRes.ok) {
        const pJson = await pRes.json();
        for (const item of Array.isArray(pJson) ? pJson : []) {
          const entry = idToEntry.get(item.id);
          if (!entry) continue;
          const epicDeal = epicOffer(item,country);
          if (!epicDeal || typeof epicDeal.price?.amount !== 'number' || epicDeal.price.amount <= 0) continue;
          if (!validatePriceBounds(epicDeal.price.amount, epicDeal.price.currency, entry).ok) continue;
          const cut = epicDeal.cut || 0;
          bySlug[entry.slug] = {
            productId: item.id,
            price: epicDeal.price.amount,
            regular: epicDeal.regular?.amount ?? epicDeal.price.amount,
            cut,
            priceType: cut > 0 ? 'discounted' : 'standard',
            currency: epicDeal.price.currency,
            historyLow: epicDeal.price.amount,
            url: epicDeal.url || '',
            verified: true,
            liveDirect: true,
            verifiedAt: nowIso,
          };
        }
      }
    } catch {}
  }

  if (Object.keys(bySlug).length > 0) {
    setCached(cacheKey, bySlug, 20 * 60 * 1000);
  }
  return bySlug;
}

// Keep each source independently, including its original observation time.
// A late response warms the next request without blocking the Worker.
function source(country,name,load) {
  const key = 'source:'+country+':'+name;
  const cached = getCached(key);
  if (cached) return Promise.resolve(cached);
  return shared(key,async()=>{
    const time = new Date().toISOString();
    const data = await load().catch(()=>null);
    const result = {data,time};
    const short = !data || !Object.keys(data).length || (name==='xbox' && data.length<65);
    setCached(key,result,short ? 60000 : 600000);
    return result;
  });
}
function catalogXbox(country) {
  return source(country,'xbox',()=>getXboxProducts(VERIFIED_PRODUCT_REGISTRY.map(e=>e.xboxBigId).filter(Boolean),country));
}
app.get('/api/catalog/live-prices', async (req, res) => {
  refreshSteam().catch(()=>{});
  try {
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    const steamIds = VERIFIED_PRODUCT_REGISTRY.map(e=>e.steamAppId).filter(Boolean);

    const epicEntries = VERIFIED_PRODUCT_REGISTRY.filter(e=>!e.stores || e.stores.includes('epic'));
    const nowIso = new Date().toISOString();
    const tasks = {
      steam:source(country,'steam',()=>regionalSteamBatch(steamIds,country)),
      xbox:catalogXbox(country),
      ps:source(country,'ps',()=>fetchPsDealsBatch(country)),
      epic:source(country,'epic',()=>fetchEpicBatchByTitles(epicEntries,country))
    };
    const results = {};
    const complete = Promise.all(Object.entries(tasks).map(async ([name,p])=>{results[name]=await p;}));
    let timer;
    try {
      await Promise.race([complete,new Promise(resolve=>{timer=setTimeout(resolve,1800);})]);
    } finally {clearTimeout(timer);}
    const steam = results.steam;
    const steamJson = steam?.data || {};
    const xboxProducts = results.xbox?.data || [];
    const psDealsMap = results.ps?.data || {};
    const epicBatchMap = results.epic?.data || {};
    const xboxByBigId = new Map(xboxProducts.filter((p) => p.isStandaloneBaseGame && p.price).map((p) => [p.bigId, p]));
    const bySlug = {};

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
            verifiedAt: steam.time,
          };
        }
      }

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
      if (cachedPs && cachedPs.live && cachedPs.verified && typeof cachedPs.price === 'number' && cachedPs.price > 0) {
        stores.ps = {
          productId: cachedPs.productId || entry.psConceptId || null,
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
      } else if (psDealsMap[entry.slug]) {
        stores.ps = psDealsMap[entry.slug];
      }

      const cachedEpic = getCached(`epic_price_v8:${country}:${entry.title.toLowerCase()}`);
      if (cachedEpic && cachedEpic.live && cachedEpic.verified && typeof cachedEpic.price === 'number' && cachedEpic.price > 0) {
        stores.epic = {
          productId: cachedEpic.productId || null,
          price: cachedEpic.price,
          regular: cachedEpic.regular ?? cachedEpic.price,
          cut: cachedEpic.cut || 0,
          priceType: cachedEpic.cut > 0 ? 'discounted' : 'standard',
          currency: cachedEpic.currency,
          historyLow: cachedEpic.historyLow ?? cachedEpic.price,
          url: cachedEpic.url,
          verified: true,
          liveDirect: true,
          verifiedAt: cachedEpic.verifiedAt || nowIso,
        };
      } else if (epicBatchMap[entry.slug]) {
        stores.epic = epicBatchMap[entry.slug];
      }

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
    payload.pendingStores = Object.keys(tasks).filter(k=>!results[k]);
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
    console.log(`GamePulse Unified Backend (${BUILD_VERSION}) running on http://localhost:${PORT}`);
  });
});
