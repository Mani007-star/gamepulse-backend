/**
 * GamePulse Unified Real-Time Backend Server (Node.js + Express)
 * Build: v2026.12.16-xbox-r10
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
const BUILD_VERSION = 'v2026.12.16-xbox-r10';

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
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'GamePulse Unified Backend',
    buildVersion: BUILD_VERSION,
    defaultCountry: DEFAULT_COUNTRY,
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

    const url = `https://store.steampowered.com/api/appdetails?appids=${appids.join(',')}&cc=${encodeURIComponent(country)}&filters=price_overview`;
    const steamRes = await fetch(url);
    if (!steamRes.ok) throw new Error(`Steam API ${steamRes.status}`);
    const json = await steamRes.json();

    const nowIso = new Date().toISOString();
    const prices = {};
    for (const id of appids) {
      const node = json?.[id];
      const po = node?.success ? node?.data?.price_overview : null;
      if (po && typeof po.final === 'number' && po.final > 0) {
        const finalPrice = +(po.final / 100).toFixed(2);
        const initialPrice = +(po.initial / 100).toFixed(2);
        const regEntry = VERIFIED_BY_STEAM_ID.get(String(id));
        const bounds = validatePriceBounds(finalPrice, po.currency, regEntry);
        if (!bounds.ok) continue;

        prices[id] = {
          productId: String(id),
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
    if (!/^\d+$/.test(appId)) return res.status(400).json({ error: 'Invalid Steam appId' });
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();

    const cacheKey = `steam_single_v8:${country}:${appId}`;
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const [detailsRes, playersRes] = await Promise.all([
      fetch(`https://store.steampowered.com/api/appdetails?appids=${appId}&cc=${encodeURIComponent(country)}`),
      fetch(`https://api.steampowered.com/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=${appId}`).catch(() => null),
    ]);

    if (!detailsRes.ok) throw new Error(`Steam details ${detailsRes.status}`);
    const detailsJson = await detailsRes.json();
    const gameData = detailsJson?.[appId]?.success ? detailsJson[appId].data : null;
    if (!gameData) return res.status(404).json({ error: 'Steam game not found' });

    const po = gameData.price_overview || null;
    const isFree = Boolean(gameData.is_free);
    const priceAmt = isFree ? 0 : po ? +(po.final / 100).toFixed(2) : null;
    const regularAmt = isFree ? 0 : po ? +(po.initial / 100).toFixed(2) : priceAmt;
    const currency = po?.currency || (country === 'IN' ? 'INR' : 'USD');

    const regEntry = VERIFIED_BY_STEAM_ID.get(appId);
    if (priceAmt !== null) {
      const bounds = validatePriceBounds(priceAmt, currency, regEntry);
      if (!bounds.ok) {
        return res.json({
          appId,
          verified: false,
          priceStatus: 'unavailable',
          rejectedReason: bounds.reason,
        });
      }
    }

    let currentPlayers = 0;
    if (playersRes && playersRes.ok) {
      const pJson = await playersRes.json();
      currentPlayers = pJson?.response?.player_count || 0;
    }

    const nowIso = new Date().toISOString();
    const payload = {
      appId,
      productId: appId,
      title: gameData.name,
      image: gameData.header_image,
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
    res.json(payload);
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
      .filter((it) => it.type === 'app' && classifyBaseGameTitleMatch(it.name, '').ok)
      .slice(0, 12)
      .map((it) => {
        const hasPrice = it.price && typeof it.price.final === 'number';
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
  try {
    const country = (req.query.country || DEFAULT_COUNTRY).toUpperCase();
    const steamIds = VERIFIED_PRODUCT_REGISTRY.map(e=>e.steamAppId).filter(Boolean);

    const epicEntries = VERIFIED_PRODUCT_REGISTRY.filter(e=>!e.stores || e.stores.includes('epic'));
    const nowIso = new Date().toISOString();
    const tasks = {
      steam:source(country,'steam',async()=>{
        const r = await fetch(`https://store.steampowered.com/api/appdetails?appids=${steamIds.join(',')}&cc=${country}&filters=price_overview`);
        return r.ok ? r.json() : null;
      }),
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
      if (sPo?.currency === PS_LOCALE_MAP[country].currency && typeof sPo.final === 'number' && sPo.final > 0) {
        const sPrice = +(sPo.final / 100).toFixed(2);
        const sReg = +(sPo.initial / 100).toFixed(2) || sPrice;
        if (validatePriceBounds(sPrice, sPo.currency, entry).ok) {
          const sCut = sPo.discount_percent || 0;
          stores.steam = {
            productId: entry.steamAppId,
            price: sPrice,
            regular: sReg,
            cut: sCut,
            priceType: sCut > 0 ? 'discounted' : 'standard',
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
    console.log(`GamePulse Unified Backend (${BUILD_VERSION}) running on http://localhost:${PORT}`);
  });
});
