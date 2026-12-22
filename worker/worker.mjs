import {collection} from './collection.mjs';
import {showcase,filters,theme,client} from './showroom.mjs';
import {priceInsight,recordedLow,alertState,searchKey,adviceMarkup} from './insights.mjs';
import {recordChanges,describeChanges} from './coverage-changes.mjs';
import {epicListings,epicReviewReason,indiaEpicEdition,indiaProducts} from '../epic-listings.mjs';
import {steamCorrections,requiresPackage} from '../steam-pricing.mjs';
import {readStore,storeError} from '../epic-pricing.mjs';
import {recoverMarket,steamRecovery,validAlternative} from './store-recovery.mjs';
import { additions, slugifyTitle } from './catalogue.mjs';
// GamePulse R12 • one scheduled KV writer, validated regional snapshots and read-only reporting.

const DEFAULT_PUBLIC_BASE_URL = '';
const DEFAULT_BACKEND_URL = 'https://gamepulse-backend-ycvb.onrender.com';
const DEFAULT_FALLBACK_COUNTRY = 'IN';
const MIN_INDEXABLE_PSEO_GAMES = 3;
const GOOGLE_SITE_VERIFICATION_TOKEN = 'cnETD4-Ok6V33SLq3oYhHySgx-ccodfOnNGt4BHyroo';
const BUILD_VERSION = 'r23';

function getTodayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

function safeDecodeURIComponent(str) {
  try {
    return decodeURIComponent(str);
  } catch {
    return String(str || '');
  }
}

function escapeXml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}


function normalizeTitleSimple(str) {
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

function formatVerifiedTimestamp(isoStr) {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  } catch {
    return '';
  }
}

function detectPsPlatformVersion(title = '', productId = '') {
  const t = String(title || '');
  const pid = String(productId || '').toUpperCase();
  const hasPs5 = /\bps5\b|\bplaystation\s*5\b/i.test(t) || pid.includes('PPSA');
  const hasPs4 = /\bps4\b|\bplaystation\s*4\b/i.test(t) || pid.includes('CUSA');
  if (hasPs5 && hasPs4) return 'PS4 & PS5';
  if (hasPs5) return 'PS5';
  if (hasPs4) return 'PS4';
  return 'PS5';
}

// =========================================================================
// 1. REGIONS & PERMANENT VERIFIED PRODUCT ID MAPPING (ALL STORES & GAMES)
// =========================================================================
const REGIONS = {
  IN: { code: 'IN', name: 'India', flag: '🇮🇳', currency: 'INR', symbol: '₹', locale: 'en-IN', decimals: 0, xboxLocale: 'en-in', psLocale: 'en-in' },
  US: { code: 'US', name: 'United States', flag: '🇺🇸', currency: 'USD', symbol: '$', locale: 'en-US', decimals: 2, xboxLocale: 'en-us', psLocale: 'en-us' },
  GB: { code: 'GB', name: 'United Kingdom', flag: '🇬🇧', currency: 'GBP', symbol: '£', locale: 'en-GB', decimals: 2, xboxLocale: 'en-gb', psLocale: 'en-gb' },
  DE: { code: 'DE', name: 'Germany', flag: '🇩🇪', currency: 'EUR', symbol: '€', locale: 'de-DE', decimals: 2, xboxLocale: 'de-de', psLocale: 'de-de' },
  FR: { code: 'FR', name: 'France', flag: '🇫🇷', currency: 'EUR', symbol: '€', locale: 'fr-FR', decimals: 2, xboxLocale: 'fr-fr', psLocale: 'fr-fr' },
  CA: { code: 'CA', name: 'Canada', flag: '🇨🇦', currency: 'CAD', symbol: 'CA$', locale: 'en-CA', decimals: 2, xboxLocale: 'en-ca', psLocale: 'en-ca' },
  AU: { code: 'AU', name: 'Australia', flag: '🇦🇺', currency: 'AUD', symbol: 'A$', locale: 'en-AU', decimals: 2, xboxLocale: 'en-au', psLocale: 'en-au' },
  JP: { code: 'JP', name: 'Japan', flag: '🇯🇵', currency: 'JPY', symbol: '¥', locale: 'ja-JP', decimals: 0, xboxLocale: 'ja-jp', psLocale: 'ja-jp' },
  BR: { code: 'BR', name: 'Brazil', flag: '🇧🇷', currency: 'BRL', symbol: 'R$', locale: 'pt-BR', decimals: 2, xboxLocale: 'pt-br', psLocale: 'pt-br' },
  SG: { code: 'SG', name: 'Singapore', flag: '🇸🇬', currency: 'SGD', symbol: 'S$', locale: 'en-SG', decimals: 2, xboxLocale: 'en-sg', psLocale: 'en-sg' },
  AE: { code: 'AE', name: 'UAE', flag: '🇦🇪', currency: 'AED', symbol: 'AED ', locale: 'en-AE', decimals: 2, xboxLocale: 'en-ae', psLocale: 'en-ae' },
};

const VERIFIED_PRODUCT_IDS = {
  '3764200': { steamAppId: '3764200', xboxBigId: '9NMFWR0NRLZS', psConceptId: '10015533', psRegionProductIds: { IN: 'EP0102-PPSA25337_00-REREQUIEM0000000', US: 'UP0102-PPSA25336_00-REREQUIEM0000000' }, altTitles: ['Resident Evil Requiem PS5', 'Resident Evil 9'], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  '3321460': { steamAppId: '3321460', xboxBigId: '9P6HVHDP2PGK', psConceptId: '10006794', psRegionProductIds: { IN: 'UP4162-PPSA25286_00-0653729629077452', US: 'UP4062-PPSA14943_00-CRIMSONDESERT000' }, altTitles: ['Crimson Desert Enhanced', 'Crimson Desert PS5', 'Crimson Desert Standard Edition'], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  '2483190': { steamAppId: '2483190', xboxBigId: '9N431PX143P8', psConceptId: '10016840', altTitles: ['Forza Horizon 6 PS5', 'Forza Horizon 6 Standard Edition'], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  '1245620': { steamAppId: '1245620', xboxBigId: '9P3J32CTXLRZ', psConceptId: '10000333', altTitles: ['ELDEN RING PS4 & PS5', 'Elden Ring PS5'], edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 6500, minPriceUsd: 18, maxPriceUsd: 85 },
  '1091500': { steamAppId: '1091500', xboxBigId: 'BX3M8L83BBRW', psConceptId: '234567', altTitles: ['Cyberpunk 2077 PS4 & PS5', 'Cyberpunk 2077 PS5'], edition: 'Standard Edition', minPriceInr: 800, maxPriceInr: 6000, minPriceUsd: 12, maxPriceUsd: 85 },
  '1174180': { steamAppId: '1174180', xboxBigId: '9N2ZDN7NWQKV', psConceptId: '227490', altTitles: ['Red Dead Redemption 2 PS4'], edition: 'Standard Edition', minPriceInr: 700, maxPriceInr: 6000, minPriceUsd: 10, maxPriceUsd: 85 },
  '3240220': { steamAppId: '3240220', xboxBigId: '9P8RQH67TTT1', psConceptId: '10001130', altTitles: ['Grand Theft Auto V', 'Grand Theft Auto V (PlayStation®5)', 'Grand Theft Auto V PS5', 'GTA V'], edition: 'Standard Edition', minPriceInr: 600, maxPriceInr: 5500, minPriceUsd: 9, maxPriceUsd: 75 },
  '292030': { steamAppId: '292030', xboxBigId: 'C261457LCNMJ', psConceptId: '204711', altTitles: ['The Witcher 3: Wild Hunt – Complete Edition', 'The Witcher 3 PS5'], edition: 'Standard Edition', minPriceInr: 200, maxPriceInr: 4500, minPriceUsd: 4, maxPriceUsd: 65 },
  '1086940': { steamAppId: '1086940', xboxBigId: '9ND58LQTG09T', psConceptId: '10007460', altTitles: ["Baldur's Gate 3", "Baldur's Gate 3 PS5"], edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 7000, minPriceUsd: 25, maxPriceUsd: 90 },
  '2246340': { steamAppId: '2246340', xboxBigId: '9NMT6XFN0LVD', psConceptId: '10009096', altTitles: ['Monster Hunter Wilds PS5'], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  '3159330': { steamAppId: '3159330', xboxBigId: '9P42LWGMC7K4', psConceptId: '10007891', altTitles: ["Assassin's Creed Shadows", "Assassin's Creed Shadows PS5"], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  '3017860': { steamAppId: '3017860', xboxBigId: '9PH9X0760B0T', psConceptId: '10010539', altTitles: ['DOOM: The Dark Ages PS5'], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  '2417610': { steamAppId: '2417610', xboxBigId: '9PJLN214RTKQ', psConceptId: '10008168', altTitles: ['METAL GEAR SOLID DELTA: SNAKE EATER', 'Metal Gear Solid Delta Snake Eater'], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7500, minPriceUsd: 25, maxPriceUsd: 95 },
  '2050650': { steamAppId: '2050650', xboxBigId: '9N7JCPPCPN37', psConceptId: '10004473', altTitles: ['Resident Evil 4 Remake', 'Resident Evil 4 PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 700, maxPriceInr: 5500, minPriceUsd: 10, maxPriceUsd: 75 },
  '883710': { steamAppId: '883710', xboxBigId: 'BWMH951M3G3P', psConceptId: '229500', altTitles: ['Resident Evil 2 Remake', 'Resident Evil 2 PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 4500, minPriceUsd: 6, maxPriceUsd: 65 },
  '1196590': { steamAppId: '1196590', xboxBigId: '9N2S04LGXXH4', psConceptId: '10001850', altTitles: ['Resident Evil Village PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5000, minPriceUsd: 8, maxPriceUsd: 65 },
  '1551360': { steamAppId: '1551360', xboxBigId: '9NKX70BBCDRN', psConceptId: '10014174', altTitles: ['Forza Horizon 5 PS5', 'Forza Horizon 5 Standard Edition'], edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 6500, minPriceUsd: 18, maxPriceUsd: 85 },
  '990080': { steamAppId: '990080', xboxBigId: '9MT5NJ5W7B8Z', psConceptId: '10002016', altTitles: ['Hogwarts Legacy PS5 Version', 'Hogwarts Legacy PS4 Version'], edition: 'Standard Edition', minPriceInr: 800, maxPriceInr: 6500, minPriceUsd: 10, maxPriceUsd: 85 },
  '1172380': { steamAppId: '1172380', xboxBigId: 'C2CSDTSCBZ0C', psConceptId: '233106', altTitles: ['Star Wars Jedi Fallen Order PS5'], edition: 'Standard Edition', minPriceInr: 150, maxPriceInr: 4500, minPriceUsd: 3, maxPriceUsd: 65 },
  '1774580': { steamAppId: '1774580', xboxBigId: '9PGC82V0DXFS', psConceptId: '10005168', altTitles: ['Star Wars Jedi Survivor PS5'], edition: 'Standard Edition', minPriceInr: 700, maxPriceInr: 6500, minPriceUsd: 10, maxPriceUsd: 85 },
  '1426210': { steamAppId: '1426210', xboxBigId: '9NXVC0482QS5', psConceptId: '10001616', altTitles: ['It Takes Two PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 4500, minPriceUsd: 6, maxPriceUsd: 65 },
  '2001120': { steamAppId: '2001120', xboxBigId: '9N1WXXD1RL8D', psConceptId: '10011756', altTitles: ['Split Fiction PS5'], edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 80 },
  '814380': { steamAppId: '814380', xboxBigId: 'BQD5WRRP2D6Q', psConceptId: '232449', altTitles: ['Sekiro: Shadows Die Twice - Game of the Year Edition'], edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5500, minPriceUsd: 20, maxPriceUsd: 75 },
  '1627720': { steamAppId: '1627720', xboxBigId: '9PCM4CMTPPGC', psConceptId: '10005232', altTitles: ['Lies of P PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5500, minPriceUsd: 20, maxPriceUsd: 75 },
  '1888160': { steamAppId: '1888160', xboxBigId: '9P4SV7R7N3HW', psConceptId: '10004365', altTitles: ['ARMORED CORE VI FIRES OF RUBICON PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5500, minPriceUsd: 20, maxPriceUsd: 75 },
  '2183900': { steamAppId: '2183900', xboxBigId: '9N9PCZWHVP2L', psConceptId: '10004628', altTitles: ['Warhammer 40,000: Space Marine 2', 'Warhammer 40,000: Space Marine 2 PS5'], edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  '1693980': { steamAppId: '1693980', xboxBigId: '9NLB6V0GNC9P', psConceptId: '10003835', altTitles: ['Dead Space Remake', 'Dead Space PS5'], edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5500, minPriceUsd: 10, maxPriceUsd: 75 },
  '2344520': { steamAppId: '2344520', xboxBigId: '9N8117TM8JL3', psConceptId: '10003904', altTitles: ['Diablo IV - Standard Edition', 'Diablo 4'], edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  '2694490': { steamAppId: '2694490', xboxBigId: '9ND8N4RW5GHX', psConceptId: '10010523', altTitles: ['Path of Exile 2 Early Access'], edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 5000, minPriceUsd: 15, maxPriceUsd: 70 },
  '1364780': { steamAppId: '1364780', xboxBigId: '9NM79B7N9JM6', psConceptId: '10004426', altTitles: ['Street Fighter 6 PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 5500, minPriceUsd: 15, maxPriceUsd: 75 },
  '1778820': { steamAppId: '1778820', xboxBigId: '9PPSM14VKCLW', psConceptId: '10005921', altTitles: ['Tekken 8 PS5'], edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 6000, minPriceUsd: 20, maxPriceUsd: 85 },
  '2054970': { steamAppId: '2054970', xboxBigId: '9PJQMBMJ3154', psConceptId: '10006055', altTitles: ["Dragon's Dogma 2", "Dragon's Dogma 2 PS5"], edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  '1687950': { steamAppId: '1687950', xboxBigId: '9NZDHXL9SJJ8', psConceptId: '234824', altTitles: ['Persona 5 Royal PS5'], edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 5500, minPriceUsd: 15, maxPriceUsd: 75 },
  '2679460': { steamAppId: '2679460', xboxBigId: '9N5DV8310XP7', psConceptId: '10008384', altTitles: ['Metaphor: ReFantazio PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 6500, minPriceUsd: 28, maxPriceUsd: 85 },
  '377160': { steamAppId: '377160', xboxBigId: 'C3KLDKZBHNCZ', psConceptId: '201930', altTitles: ['Fallout 4 PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 180, maxPriceInr: 3500, minPriceUsd: 4, maxPriceUsd: 50 },
  '1716740': { steamAppId: '1716740', xboxBigId: '9NCJSXWZTP88', psConceptId: null, edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  '582010': { steamAppId: '582010', xboxBigId: 'BNG91PT95LQN', psConceptId: '227495', altTitles: ['Monster Hunter World'], edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 4000, minPriceUsd: 7, maxPriceUsd: 55 },
  '1172620': { steamAppId: '1172620', xboxBigId: '9P2N57MC619K', psConceptId: '10009911', altTitles: ['Sea of Thieves PS5'], edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 4500, minPriceUsd: 10, maxPriceUsd: 60 },
  '892970': { steamAppId: '892970', xboxBigId: '9NCBL78CG9N7', psConceptId: null, edition: 'Standard Edition', minPriceInr: 250, maxPriceInr: 2500, minPriceUsd: 6, maxPriceUsd: 35 },
  '275850': { steamAppId: '275850', xboxBigId: 'BQVQTL3PCH05', psConceptId: '201657', altTitles: ["No Man's Sky", "No Man's Sky PS4 & PS5"], edition: 'Standard Edition', minPriceInr: 700, maxPriceInr: 5000, minPriceUsd: 15, maxPriceUsd: 70 },
  '264710': { steamAppId: '264710', xboxBigId: 'BX3S1Q5DVHRD', psConceptId: '231079', altTitles: ['Subnautica PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 250, maxPriceInr: 3000, minPriceUsd: 6, maxPriceUsd: 45 },
  '1145360': { steamAppId: '1145360', xboxBigId: '9P8DL6W0JBB8', psConceptId: '10002648', altTitles: ['Hades PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 250, maxPriceInr: 2500, minPriceUsd: 6, maxPriceUsd: 35 },
  '2358720': { steamAppId: '2358720', xboxBigId: null, psConceptId: '10007144', altTitles: ['Black Myth: Wukong PS5'], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 7000, minPriceUsd: 25, maxPriceUsd: 85 },
  '1593500': { steamAppId: '1593500', xboxBigId: null, psConceptId: '227319', altTitles: ['God of War PS4'], edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5500, minPriceUsd: 8, maxPriceUsd: 70 },
  '2215430': { steamAppId: '2215430', xboxBigId: null, psConceptId: '233202', altTitles: ["Ghost of Tsushima Director's Cut", 'Ghost of Tsushima'], edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  '1817070': { steamAppId: '1817070', xboxBigId: null, psConceptId: '10000908', altTitles: ["Marvel's Spider-Man Remastered"], edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5500, minPriceUsd: 20, maxPriceUsd: 75 },
  '2651280': { steamAppId: '2651280', xboxBigId: null, psConceptId: '10002456', altTitles: ["Marvel's Spider-Man 2", "Marvel's Spider-Man 2 PS5"], edition: 'Standard Edition', minPriceInr: 2000, maxPriceInr: 6500, minPriceUsd: 30, maxPriceUsd: 85 },
  '2322010': { steamAppId: '2322010', xboxBigId: null, psConceptId: '10001850', altTitles: ['God of War Ragnarok', 'God of War Ragnarök PS5'], edition: 'Standard Edition', minPriceInr: 2000, maxPriceInr: 6500, minPriceUsd: 30, maxPriceUsd: 85 },
  // Expanded PS5 / PS4 verified mappings for all remaining 40+ PlayStation titles
  '1771300': { steamAppId: '1771300', xboxBigId: null, psConceptId: '10009261', altTitles: ['Kingdom Come: Deliverance 2'], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  '3008130': { steamAppId: '3008130', xboxBigId: null, psConceptId: '10011898', altTitles: ['Dying Light The Beast PS5'], edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  '1941540': { steamAppId: '1941540', xboxBigId: null, psConceptId: '10011895', altTitles: ['Mafia The Old Country PS5'], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  '2420110': { steamAppId: '2420110', xboxBigId: null, psConceptId: '10000886', altTitles: ['Horizon Forbidden West™ Complete Edition'], edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  '1151640': { steamAppId: '1151640', xboxBigId: null, psConceptId: '217500', altTitles: ['Horizon Zero Dawn: Complete Edition'], edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5500, minPriceUsd: 10, maxPriceUsd: 75 },
  '1888930': { steamAppId: '1888930', xboxBigId: null, psConceptId: '10002690', altTitles: ['The Last of Us Part 1'], edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  '2531310': { steamAppId: '2531310', xboxBigId: null, psConceptId: '10008362', altTitles: ['The Last of Us Part 2 Remastered'], edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  '2124490': { steamAppId: '2124490', xboxBigId: null, psConceptId: '10005529', altTitles: ['Silent Hill 2 Remake', 'SILENT HILL 2 PS5'], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  '553850': { steamAppId: '553850', xboxBigId: null, psConceptId: '10003686', altTitles: ['Helldivers 2 PS5'], edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5500, minPriceUsd: 20, maxPriceUsd: 70 },
  '4384550': { steamAppId: '4384550', xboxBigId: null, psConceptId: '10009665', altTitles: ['Call of Duty®: Black Ops 6 - Cross-Gen Bundle'], edition: 'Standard Edition', minPriceInr: 2000, maxPriceInr: 7500, minPriceUsd: 30, maxPriceUsd: 95 },
  '1517290': { steamAppId: '1517290', xboxBigId: null, psConceptId: '10000757', altTitles: ['Battlefield™ 2042 PS5', 'Battlefield 2042 PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 250, maxPriceInr: 5500, minPriceUsd: 5, maxPriceUsd: 75 },
  '1237970': { steamAppId: '1237970', xboxBigId: null, psConceptId: '220030', altTitles: ['Titanfall™ 2: Ultimate Edition', 'Titanfall 2 Standard Edition'], edition: 'Standard Edition', minPriceInr: 150, maxPriceInr: 3500, minPriceUsd: 3, maxPriceUsd: 50 },
  '782330': { steamAppId: '782330', xboxBigId: null, psConceptId: '232445', altTitles: ['DOOM Eternal Standard Edition'], edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 5000, minPriceUsd: 8, maxPriceUsd: 70 },
  '412020': { steamAppId: '412020', xboxBigId: null, psConceptId: '228605', altTitles: ['Metro Exodus PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 250, maxPriceInr: 4000, minPriceUsd: 5, maxPriceUsd: 55 },
  '1623730': { steamAppId: '1623730', xboxBigId: null, psConceptId: '10011648', altTitles: ['Palworld PS5'], edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 4000, minPriceUsd: 15, maxPriceUsd: 50 },
  '548430': { steamAppId: '548430', xboxBigId: null, psConceptId: '10002828', altTitles: ['Deep Rock Galactic PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 3500, minPriceUsd: 8, maxPriceUsd: 45 },
  '252490': { steamAppId: '252490', xboxBigId: null, psConceptId: '234264', altTitles: ['Rust Console Edition'], edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 5500, minPriceUsd: 15, maxPriceUsd: 70 },
  '1846380': { steamAppId: '1846380', xboxBigId: null, psConceptId: '10004103', altTitles: ['Need for Speed™ Unbound'], edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 5500, minPriceUsd: 6, maxPriceUsd: 75 },
  '3059520': { steamAppId: '3059520', xboxBigId: null, psConceptId: '10013421', altTitles: ['EA SPORTS™ F1® 25'], edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  '3405690': { steamAppId: '3405690', xboxBigId: null, psConceptId: '10014320', altTitles: ['EA SPORTS FC™ 26 PS4 & PS5', 'EA Sports FC 26'], edition: 'Standard Edition', minPriceInr: 1500, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  '1971870': { steamAppId: '1971870', xboxBigId: null, psConceptId: '10007290', altTitles: ['Mortal Kombat™ 1'], edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 6000, minPriceUsd: 15, maxPriceUsd: 80 },
  '289070': { steamAppId: '289070', xboxBigId: null, psConceptId: '233834', altTitles: ["Sid Meier's Civilization VI"], edition: 'Standard Edition', minPriceInr: 250, maxPriceInr: 4500, minPriceUsd: 5, maxPriceUsd: 60 },
  '1295660': { steamAppId: '1295660', xboxBigId: null, psConceptId: '10010530', altTitles: ["Sid Meier's Civilization VII", "Sid Meier's Civilization 7"], edition: 'Standard Edition', minPriceInr: 2000, maxPriceInr: 6500, minPriceUsd: 30, maxPriceUsd: 85 },
  '1601580': { steamAppId: '1601580', xboxBigId: null, psConceptId: '10009567', altTitles: ['Frostpunk 2 PS5'], edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5000, minPriceUsd: 20, maxPriceUsd: 65 },
  '812140': { steamAppId: '812140', xboxBigId: null, psConceptId: '231072', altTitles: ["Assassin's Creed Odyssey", "Assassin's Creed® Odyssey"], edition: 'Standard Edition', minPriceInr: 400, maxPriceInr: 5000, minPriceUsd: 8, maxPriceUsd: 70 },
  '2208920': { steamAppId: '2208920', xboxBigId: null, psConceptId: '10000405', altTitles: ["Assassin's Creed Valhalla", "Assassin's Creed® Valhalla PS4 & PS5"], edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5500, minPriceUsd: 10, maxPriceUsd: 75 },
  '552520': { steamAppId: '552520', xboxBigId: null, psConceptId: '227494', altTitles: ['Far Cry®5'], edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 4500, minPriceUsd: 7, maxPriceUsd: 65 },
  '2369390': { steamAppId: '2369390', xboxBigId: null, psConceptId: '10000836', altTitles: ['Far Cry®6 Standard Edition PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 500, maxPriceInr: 5500, minPriceUsd: 10, maxPriceUsd: 75 },
  '2909400': { steamAppId: '2909400', xboxBigId: null, psConceptId: '10004437', altTitles: ['Final Fantasy VII Rebirth', 'Final Fantasy 7 Rebirth'], edition: 'Standard Edition', minPriceInr: 2000, maxPriceInr: 6500, minPriceUsd: 30, maxPriceUsd: 85 },
  '2515020': { steamAppId: '2515020', xboxBigId: null, psConceptId: '10002100', altTitles: ['Final Fantasy XVI', 'Final Fantasy 16'], edition: 'Standard Edition', minPriceInr: 1800, maxPriceInr: 6500, minPriceUsd: 25, maxPriceUsd: 85 },
  '870780': { steamAppId: '870780', xboxBigId: null, psConceptId: '10001053', altTitles: ['Control'], edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 4000, minPriceUsd: 7, maxPriceUsd: 55 },
  '1850570': { steamAppId: '1850570', xboxBigId: null, psConceptId: '10001951', altTitles: ["Death Stranding Director's Cut"], edition: 'Standard Edition', minPriceInr: 1000, maxPriceInr: 5000, minPriceUsd: 15, maxPriceUsd: 65 },
  '397540': { steamAppId: '397540', xboxBigId: null, psConceptId: '233108', altTitles: ['Borderlands 3 PS4™ & PS5™'], edition: 'Standard Edition', minPriceInr: 350, maxPriceInr: 5000, minPriceUsd: 7, maxPriceUsd: 70 },
  '534380': { steamAppId: '534380', xboxBigId: null, psConceptId: '10001614', altTitles: ['Dying Light 2 Stay Human PS4&PS5'], edition: 'Standard Edition', minPriceInr: 700, maxPriceInr: 5500, minPriceUsd: 12, maxPriceUsd: 75 },
  '2668510': { steamAppId: '2668510', xboxBigId: null, psConceptId: '10007524', altTitles: ['Red Dead Redemption PS4 & PS5'], edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 5000, minPriceUsd: 20, maxPriceUsd: 65 },
};

const VERIFIED_SLUG_PRODUCT_IDS = {
  'alan-wake-2': { psConceptId: '10003737', altTitles: ['Alan Wake II'], edition: 'Standard Edition', minPriceInr: 1200, maxPriceInr: 6500, minPriceUsd: 20, maxPriceUsd: 85 },
  'death-stranding-2-on-the-beach': { psConceptId: '10001538', altTitles: ['DEATH STRANDING 2: ON THE BEACH'], edition: 'Standard Edition', minPriceInr: 2500, maxPriceInr: 7000, minPriceUsd: 40, maxPriceUsd: 90 },
  'ghost-of-yotei': { psConceptId: '10003923', altTitles: ['Ghost of Yotei', 'GHOST OF YŌTEI'], edition: 'Standard Edition', minPriceInr: 2500, maxPriceInr: 7000, minPriceUsd: 40, maxPriceUsd: 90 },
  'grand-theft-auto-vi': { psConceptId: '10009568', altTitles: ['Grand Theft Auto 6', 'GTA VI'], edition: 'Standard Edition', minPriceInr: 3500, maxPriceInr: 9500, minPriceUsd: 50, maxPriceUsd: 110 },
};

const BLOCKED_XBOX_ADDON_IDS = new Set([
  '9N5MDNHB2L6S',
  '9NG412CG7BGK',
  '9NNV9TXLP3S9',
  '9P5VV5ZP5CSD',
  '9N1FHD9S3FP3',
  '9MVDQB026HVV',
  '9NPJG185RS2Z',
  '9MVH0ZCSTTQP',
  '9N7859SH5MBH',
  '9P0KHDZSGQH8',
]);

const BLOCKED_PHYSICAL_RETAILERS = new Set([
  'ubuy',
  'ubuy india',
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
]);

function getVerifiedProductMapping(game) {
  if(game?.expanded)return game;
  if (!game) return null;
  if (game.steamAppId && VERIFIED_PRODUCT_IDS[String(game.steamAppId)]) {
    return VERIFIED_PRODUCT_IDS[String(game.steamAppId)];
  }
  if (game.slug && VERIFIED_SLUG_PRODUCT_IDS[String(game.slug)]) {
    return VERIFIED_SLUG_PRODUCT_IDS[String(game.slug)];
  }
  return null;
}

function validateVerifiedOffer(offer, game, currency) {
  if(offer?.expiresAt && !(Date.parse(offer.expiresAt)>Date.now()))return false;
  if (!offer || typeof offer.price !== 'number' || !Number.isFinite(offer.price) || offer.price < 0) {
    return false;
  }
  if (offer.currency && currency && String(offer.currency).toUpperCase() !== currency) return false;
  if (offer.price === 0 && offer.priceType && ['ps_plus', 'game_pass', 'free_trial'].includes(offer.priceType)) {
    return false;
  }
  if (offer.price === 0 && offer.subscriptionIncluded) {
    return false;
  }
  if (offer.isStandaloneBaseGame === false) return false;
  if (offer.productId && BLOCKED_XBOX_ADDON_IDS.has(String(offer.productId).toUpperCase())) {
    return false;
  }
  if (offer.title && /\b(dlc|deluxe\s+kit|upgrade\s+kit|season\s+pass|expansion\s+pass|soundtrack|demo|trial|beta)\b/i.test(offer.title)) {
    return false;
  }
  if (offer.retailer) {
    const rLow = String(offer.retailer).toLowerCase().trim();
    for (const blocked of BLOCKED_PHYSICAL_RETAILERS) {
      if (rLow.includes(blocked)) return false;
    }
    if (offer.condition !== 'Pre-Owned' && /\b(cashify|gameloot|gamenation|cex)\b/i.test(rLow)) {
      return false;
    }
  }

  const mapping = getVerifiedProductMapping(game);
  if (mapping && offer.price > 0 && !(offer.productId && game.psRegionProductIds?.[currency==='INR'?'IN':currency==='USD'?'US':'']===offer.productId && offer.price<=(currency==='INR'?15000:200)) && !(game.steamAppId && String(offer.productId)===String(game.steamAppId) && offer.url?.startsWith('https://store.steampowered.com/app/'+game.steamAppId+'/')) && !(game.xboxBigId && offer.bigId === game.xboxBigId && offer.productId === game.xboxBigId)) {
    const cur = String(currency || offer.currency || '').toUpperCase();
    if (cur === 'INR') {
      if (!(offer.epicSlug===game.slug && offer.productId && offer.verified===true) && mapping.minPriceInr && offer.price < mapping.minPriceInr) return false;
      if (mapping.maxPriceInr && offer.price > mapping.maxPriceInr) return false;
    } else if (cur === 'USD') {
      if (!(offer.epicSlug===game.slug && offer.productId && offer.verified===true) && mapping.minPriceUsd && offer.price < mapping.minPriceUsd) return false;
      if (mapping.maxPriceUsd && offer.price > mapping.maxPriceUsd) return false;
    }
  }
  return true;
}

// =========================================================================
// 1b. CLOUDFLARE EDGE PLAYSTATION STORE EXTRACTOR + PERSISTENT MAPPING RECOVERY
// =========================================================================
const PS_BLOCKED_CLASSES = new Set([
  'ADD_ON', 'ADD-ON', 'ADDON', 'LEVEL', 'COSTUME', 'ITEM', 'VIRTUAL_CURRENCY',
  'DEMO', 'SOUNDTRACK', 'AVATAR', 'THEME', 'MAP', 'WEAPON', 'SEASON_PASS',
  'CHARACTER', 'VEHICLE', 'PACK', 'EPISODE', 'TRIAL',
]);

function parseEdgePsMoney(str) {
  const raw = String(str ?? '').trim();
  if (!raw || /free|gratuit|included|subscribe|trial|announced|wishlist|ea\s*play|ubisoft\+|ps\s*plus|%|[-−]/i.test(raw)) return null;
  let s = raw.replace(/(?:Rs\.?|INR|USD|CAD|AUD|SGD|GBP|AED|JPY|EUR|BRL|R\$|US\$|CA\$|AU\$|S\$|[₹€£¥￥$]|\s)/gi,'');
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(s)) s=s.replaceAll('.','');
  if (/^\d+,\d{1,2}$/.test(s)) s=s.replace(',','.');
  if (/^\d{1,3}(?:,\d{2})*,\d{3}(?:\.\d{1,2})?$/.test(s)) s=s.replaceAll(',','');
  return /^\d+(?:\.\d{1,2})?$/.test(s) && Number(s)>0 ? Number(s) : null;
}

function edgeIsStandaloneTitle(candName, expectedTitle = '', altTitles = []) {
  if (!candName) return false;
  if (/\b(dlc|add[\s-]?on|expansion|season\s+pass|upgrade|deluxe\s+(kit|pack)|starter\s+pack|skin\s+pack|costume|soundtrack|ost|demo|trial|beta|virtual\s+currency|points|coins|credits)\b/i.test(candName)) {
    return false;
  }
  const targets = [expectedTitle, ...(Array.isArray(altTitles) ? altTitles : [])].filter(Boolean);
  if (!targets.length) return true;
  const key = s => normalizeTitleSimple(String(s).replace(/[™®©]/g,''))
    .replace(/\b(?:ps[45]|playstation [45]|standard edition|for ps[45])\b/g,' ').replace(/\s+/g,' ').trim();
  return targets.some(t=>key(t) && key(t)===key(candName));
}

async function readLearnedPsMapping(slug, countryCode, env) {
  if (!slug) return null;
  const key = `ps_map_v9:${countryCode}:${slug}`;
  if (env && env.GAMEPULSE_PRICES && typeof env.GAMEPULSE_PRICES.get === 'function') {
    try {
      const kv = await env.GAMEPULSE_PRICES.get(key, 'json');
      if (kv && kv.url) return kv;
    } catch {}
  }
  try {
    const hit = await caches.default.match(new Request(`https://gamepulse-edge-cache.workers.dev/${key}`));
    if (hit) return await hit.json();
  } catch {}
  return null;
}

async function writeLearnedPsMapping(slug, countryCode, mappingObj, ctx, env) {
  if (!slug || !mappingObj || !mappingObj.url) return;
  const key = `ps_map_v9:${countryCode}:${slug}`;
  const serialized = JSON.stringify({ ...mappingObj, savedAt: new Date().toISOString() });
  const tasks = [];
  try {
    tasks.push(
      caches.default.put(
        new Request(`https://gamepulse-edge-cache.workers.dev/${key}`),
        new Response(serialized, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=86400' } })
      ).catch(() => {})
    );
  } catch {}
  if (env && env.GAMEPULSE_PRICES && typeof env.GAMEPULSE_PRICES.put === 'function') {
    try {
      tasks.push(env.GAMEPULSE_PRICES.put(key, serialized, { expirationTtl: 604800 }).catch(() => {}));
    } catch {}
  }
  if (ctx && typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(Promise.allSettled(tasks));
  } else {
    await Promise.allSettled(tasks);
  }
}

function extractEdgePsCandidatesFromHtml(html, expectedTitle, region, sourceUrl, altTitles = []) {
  const candidates = [];

  function pushCand(name, priceVal, regularVal, id, classification, bonus = 15, subscriptionIncluded = null) {
    if (!name || typeof priceVal !== 'number' || priceVal <= 0) return;
    const cls = String(classification || '').toUpperCase().replace(/\s+/g, '_');
    if (cls && PS_BLOCKED_CLASSES.has(cls)) return;
    if (!edgeIsStandaloneTitle(name, expectedTitle, altTitles)) return;

    const normCand = normalizeTitleSimple(name);
    const normExp = normalizeTitleSimple(expectedTitle);
    const psPlatformVersion = detectPsPlatformVersion(name, id || '');
    let score = bonus + (normCand === normExp ? 45 : normCand.startsWith(normExp) ? 25 : 12);
    if (cls === 'FULL_GAME' || cls === 'STANDARD_EDITION' || cls === 'GAME') score += 25;
    if (psPlatformVersion === 'PS5' || psPlatformVersion === 'PS4 & PS5') score += 12;
    if (/\b(deluxe|ultimate|gold|premium|collector)\b/i.test(name) && !/\b(deluxe|ultimate|gold|premium|collector)\b/i.test(expectedTitle)) {
      score -= 22;
    }

    const regV = typeof regularVal === 'number' && regularVal >= priceVal ? regularVal : priceVal;
    const cut = regV > priceVal ? Math.round(((regV - priceVal) / regV) * 100) : 0;

    candidates.push({
      id: id || null,
      name,
      priceVal,
      regularVal: regV,
      classification: cls || 'FULL_GAME',
      psPlatformVersion,
      priceType: cut > 0 ? 'discounted' : 'standard',
      subscriptionIncluded,
      url: id ? `https://store.playstation.com/${region.psLocale}/product/${id}` : sourceUrl,
      score,
    });
  }

  // Method 1: Legacy __NEXT_DATA__
  const ndMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (ndMatch) {
    try {
      const nd = JSON.parse(ndMatch[1]);
      const apollo = nd?.props?.apolloState || {};
      for (const [k, val] of Object.entries(apollo)) {
        if (!k.startsWith('Product:') || !val?.name) continue;
        const pRef = val.price?.__ref ? apollo[val.price.__ref] : val.price;
        if (!pRef) continue;
        const dVal = parseEdgePsMoney(pRef.discountedPrice);
        const bVal = parseEdgePsMoney(pRef.basePrice);
        const pVal = dVal !== null ? dVal : bVal;
        if (pVal !== null) pushCand(val.name, pVal, bVal, val.id, val.storeDisplayClassification || '', 20);
      }
    } catch {}
  }

  // Method 2: Modern Next.js RSC Flight Chunks
  const chunks = [];
  const fRx = /self\.__next_f\.push\(\[\s*\d+\s*,\s*("(?:[^"\\]|\\.)*")\s*\]\)/g;
  let fm;
  while ((fm = fRx.exec(html)) !== null) {
    try {
      chunks.push(JSON.parse(fm[1]));
    } catch {}
  }
  const blob = chunks.join('\n') || html;

  const pRx = /"basePrice"\s*:\s*"([^"\\]{1,40})"[\s\S]{0,350}?"discountedPrice"\s*:\s*"([^"\\]{1,40})"/g;
  let pm;
  while ((pm = pRx.exec(blob)) !== null) {
    const bVal = parseEdgePsMoney(pm[1]);
    const dVal = parseEdgePsMoney(pm[2]);
    const pVal = dVal !== null ? dVal : bVal;
    if (pVal === null) continue;

    const before = blob.slice(Math.max(0, pm.index - 1600), pm.index);
    const after = blob.slice(pm.index, Math.min(blob.length, pm.index + 1600));
    const win = before + after;
    const clsM = win.match(/"storeDisplayClassification"\s*:\s*"([A-Z0-9_-]+)"/i);
    const idM = win.match(/"(?:productId|id)"\s*:\s*"([A-Z0-9]{6}-[A-Z0-9_]{9,25}-[A-Z0-9_]{4,30})"/);
    const beforeNames = [...before.matchAll(/"name"\s*:\s*"([^"\\]{2,140})"/g)];
    const afterNames = [...after.matchAll(/"name"\s*:\s*"([^"\\]{2,140})"/g)];
    const cBefore = beforeNames.length ? beforeNames[beforeNames.length - 1][1] : null;
    const cAfter = afterNames.length ? afterNames[0][1] : null;
    if (cBefore) pushCand(cBefore, pVal, bVal, idM ? idM[1] : null, clsM ? clsM[1] : '', 18);
    if (cAfter) pushCand(cAfter, pVal, bVal, idM ? idM[1] : null, clsM ? clsM[1] : '', 18);
  }

  // Method 3: JSON-LD
  const ldRx = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi;
  let lm;
  while ((lm = ldRx.exec(html)) !== null) {
    try {
      const ld = JSON.parse(lm[1]);
      const nodes = Array.isArray(ld) ? ld : ld['@graph'] ? ld['@graph'] : [ld];
      for (const node of nodes) {
        if (!node?.name) continue;
        const offs = Array.isArray(node.offers) ? node.offers : node.offers ? [node.offers] : [];
        for (const off of offs) {
          const pVal = typeof off?.price === 'number' ? off.price : parseEdgePsMoney(off?.price);
          if (pVal === null) continue;
          if (off?.priceCurrency && String(off.priceCurrency).toUpperCase() !== region.currency) continue;
          pushCand(node.name, pVal, pVal, node.sku || null, 'FULL_GAME', 25);
        }
      }
    } catch {}
  }

  candidates.sort((a, b) => b.score - a.score || a.priceVal - b.priceVal);
  return candidates;
}

async function fetchEdgePsSingleGame(game, region, ctx, env = null) {
  const cacheKey = new Request(`https://gamepulse-edge-cache.workers.dev/edge-ps-single-v9/${region.code}/${game.slug}`);
  try {
    const cached = await caches.default.match(cacheKey);
    if (cached) {
      const parsed = await cached.json();
      if (parsed && parsed.verified && validateVerifiedOffer(parsed, game, region.currency)) {
        return parsed;
      }
    }
  } catch {}

  const mapping = getVerifiedProductMapping(game);
  const learnedMap = await readLearnedPsMapping(game.slug, region.code, env);
  const altTitles = mapping?.altTitles || [];
  const regionalProductId = mapping?.psRegionProductIds?.[region.code] || learnedMap?.productId || null;

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8',
    'Accept-Language': `${region.psLocale},en;q=0.9`,
  };

  let best = null;
  let sourceChannel = '';

  // Channel 1: Direct Verified Regional Product ID Page (if mapped or previously learned)
  if (regionalProductId) {
    const directUrl = `https://store.playstation.com/${region.psLocale}/product/${regionalProductId}`;
    try {
      const res = await boundedFetch(directUrl, { headers });
      if (res.ok) {
        const html = await res.text();
        const cands = extractEdgePsCandidatesFromHtml(html, game.title, region, directUrl, altTitles);
        for (const c of cands) {
          const cand = {
            productId: c.id || regionalProductId,
            title: c.name,
            psPlatformVersion: c.psPlatformVersion || detectPsPlatformVersion(c.name, c.id || regionalProductId),
            price: c.priceVal,
            regular: c.regularVal,
            cut: c.regularVal > c.priceVal ? Math.round(((c.regularVal - c.priceVal) / c.regularVal) * 100) : 0,
            priceType: c.priceType || (c.regularVal > c.priceVal ? 'discounted' : 'standard'),
            subscriptionIncluded: c.subscriptionIncluded || null,
            currency: region.currency,
            url: c.url,
            verified: true,
            isStandaloneBaseGame: true,
            liveDirect: true,
            verifiedAt: new Date().toISOString(),
          };
          if (acceptsPS(cand, game, region) && validateVerifiedOffer(cand, game, region.currency)) {
            best = cand;
            sourceChannel = 'edge_ps_verified_product_id';
            break;
          }
        }
      }
    } catch {}
  }

  // Channel 2: Sony Chihiro JSON API from Cloudflare Edge (with altTitles support)
  if (!best) {
    const searchQueries = [game.title];
    for (const qTerm of searchQueries) {
      try {
        const chihiroUrl = `https://store.playstation.com/store/api/chihiro/00_09_000/tumbler/${encodeURIComponent(
          region.code
        )}/en/999/${encodeURIComponent(qTerm)}?suggested_size=15&mode=game`;
        const cRes = await boundedFetch(chihiroUrl, { headers: { ...headers, Accept: 'application/json' } });
        if (!cRes.ok) continue;
        const cJson = await cRes.json();
        const validChihiro = [];

        for (const item of cJson?.links || []) {
          if (!item?.name || !item?.default_sku) continue;
          const cType = String(item.game_contentType || '').toUpperCase().replace(/\s+/g, '_');
          if (cType && PS_BLOCKED_CLASSES.has(cType)) continue;
          if (!edgeIsStandaloneTitle(item.name, game.title, altTitles)) continue;

          const sku = item.default_sku;
          const rewards = Array.isArray(sku.rewards) ? sku.rewards : [];
          const plusRew = rewards.find((r) => r.isPlus || /ps_plus|plus/i.test(String(r.upsellService || r.bonus_entitlement?.name || '')));
          const subscriptionIncluded =
            plusRew || /included|ps\s*plus/i.test(String(sku.display_price || '')) ? 'PlayStation Plus' : null;
          const rawNumericBase = null; // Unknown raw units are not purchase prices.
          const baseVal = parseEdgePsMoney(sku.display_price) ?? rawNumericBase;
          if (baseVal === null || baseVal <= 0) continue;
          const pubRew = rewards.find((r) => !r.isPlus && parseEdgePsMoney(r.display_price) !== null);
          const priceVal = pubRew ? parseEdgePsMoney(pubRew.display_price) : baseVal;
          const regVal = baseVal >= priceVal ? baseVal : priceVal;
          const cut = regVal > priceVal ? Math.round(((regVal - priceVal) / regVal) * 100) : 0;
          const psPlatformVersion = detectPsPlatformVersion(item.name, item.id || '');

          const cand = {
            productId: item.id || game.psConceptId || null,
            title: item.name,
            psPlatformVersion,
            price: priceVal,
            regular: regVal,
            cut,
            priceType: cut > 0 ? 'discounted' : 'standard',
            subscriptionIncluded,
            currency: region.currency,
            url: item.id ? `https://store.playstation.com/${region.psLocale}/product/${item.id}` : `https://store.playstation.com/${region.psLocale}/search/${encodeURIComponent(game.title)}`,
            verified: true,
            isStandaloneBaseGame: true,
            liveDirect: true,
            verifiedAt: new Date().toISOString(),
            _score: (psPlatformVersion === 'PS5' || psPlatformVersion === 'PS4 & PS5' ? 20 : 10) + (cType === 'FULL_GAME' ? 20 : 0),
          };
          if (acceptsPS(cand, game, region) && validateVerifiedOffer(cand, game, region.currency)) {
            validChihiro.push(cand);
          }
        }

        if (validChihiro.length) {
          validChihiro.sort((a, b) => b._score - a._score);
          const picked = validChihiro[0];
          delete picked._score;
          best = picked;
          sourceChannel = 'edge_sony_chihiro';
          break;
        }
      } catch {}
    }
  }

  // Channel 3: Automatic Recovery via Concept Page & Search Page (if product URL changed)
  if (!best) {
    const urls = [];
    if (game.psConceptId) urls.push(`https://store.playstation.com/${region.psLocale}/concept/${game.psConceptId}`);
    urls.push(`https://store.playstation.com/${region.psLocale}/search/${encodeURIComponent(game.title)}`);
    if (!game.psConceptId && altTitles[0]) urls.push(`https://store.playstation.com/${region.psLocale}/search/${encodeURIComponent(altTitles[0])}`);

    for (const targetUrl of urls) {
      try {
        const res = await boundedFetch(targetUrl, { headers });
        if (!res.ok) continue;
        const html = await res.text();
        const cands = extractEdgePsCandidatesFromHtml(html, game.title, region, targetUrl, altTitles);
        for (const c of cands) {
          const cand = {
            productId: c.id || game.psConceptId || null,
            title: c.name,
            psPlatformVersion: c.psPlatformVersion || detectPsPlatformVersion(c.name, c.id || ''),
            price: c.priceVal,
            regular: c.regularVal,
            cut: c.regularVal > c.priceVal ? Math.round(((c.regularVal - c.priceVal) / c.regularVal) * 100) : 0,
            priceType: c.priceType || (c.regularVal > c.priceVal ? 'discounted' : 'standard'),
            subscriptionIncluded: c.subscriptionIncluded || null,
            currency: region.currency,
            url: c.url,
            verified: true,
            isStandaloneBaseGame: true,
            liveDirect: true,
            verifiedAt: new Date().toISOString(),
          };
          if (acceptsPS(cand, game, region) && validateVerifiedOffer(cand, game, region.currency)) {
            best = cand;
            sourceChannel = targetUrl.includes('/concept/') ? 'edge_ps_concept_recovery' : 'edge_ps_search_recovery';
            break;
          }
        }
        if (best) break;
      } catch {}
    }
  }

  if (best) {
    best.sourceChannel = sourceChannel;
    if (best.productId && best.productId !== regionalProductId && String(best.productId).includes("-")) await writeLearnedPsMapping(
      game.slug,
      region.code,
      {
        productId: best.productId,
        psConceptId: game.psConceptId || null,
        title: best.title,
        psPlatformVersion: best.psPlatformVersion || 'PS5',
        url: best.url,
      },
      ctx,
      env
    );
    if (ctx && typeof ctx.waitUntil === 'function') {
      try {
        ctx.waitUntil(
          caches.default.put(
            cacheKey,
            new Response(JSON.stringify(best), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=1200' } })
          ).catch(() => {})
        );
      } catch {}
    }
  }
  return best;
}

async function fetchEdgePsDealsBatch(region, ctx, env = null) {
  const cacheKey = new Request(`https://gamepulse-edge-cache.workers.dev/edge-ps-deals-v9/${region.code}`);
  try {
    const cached = await caches.default.match(cacheKey);
    if (cached) {
      const parsed = await cached.json();
      if (parsed && Object.keys(parsed).length > 0) return parsed;
    }
  } catch {}

  const byGameId = {};
  const dealsUrl = `https://store.playstation.com/${region.psLocale}/category/3f772501-f6f8-49b7-abac-874a88ca4897/1`;
  try {
    const res = await boundedFetch(dealsUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': `${region.psLocale},en;q=0.9`,
      },
    });
    if (res.ok) {
      const html = await res.text();
      const allCands = extractEdgePsCandidatesFromHtml(html, '', region, dealsUrl);
      const nowIso = new Date().toISOString();

      for (const game of CATALOG) {
        if (!game.stores.includes('ps')) continue;
        const mapping = getVerifiedProductMapping(game);
        for (const c of allCands) {
          if (!edgeIsStandaloneTitle(c.name, game.title, mapping?.altTitles || [])) continue;
          const cut = c.regularVal > c.priceVal ? Math.round(((c.regularVal - c.priceVal) / c.regularVal) * 100) : 0;
          const cand = {
            productId: c.id || game.psConceptId || null,
            title: c.name,
            psPlatformVersion: c.psPlatformVersion || 'PS5',
            price: c.priceVal,
            regular: c.regularVal,
            cut,
            priceType: cut > 0 ? 'discounted' : 'standard',
            subscriptionIncluded: c.subscriptionIncluded || null,
            currency: region.currency,
            url: c.url,
            verified: true,
            isStandaloneBaseGame: true,
            liveDirect: true,
            verifiedAt: nowIso,
          };
          if (acceptsPS(cand, game, region) && validateVerifiedOffer(cand, game, region.currency)) {
            byGameId[game.id] = cand;
            break;
          }
        }
      }
    }
  } catch {}



  if (Object.keys(byGameId).length > 0 && ctx && typeof ctx.waitUntil === 'function') {
    try {
      ctx.waitUntil(
        caches.default.put(
          cacheKey,
          new Response(JSON.stringify(byGameId), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=1200' } })
        ).catch(() => {})
      );
    } catch {}
  }
  return byGameId;
}

// =========================================================================
// 2. CURATED CATALOG (Metadata Only — ZERO Hardcoded Current Prices!)
// =========================================================================
const FEATURED_AAA = [
  {
    id: 'aaa-gta-vi',
    title: 'Grand Theft Auto VI',
    year: 2026,
    steamAppId: '',
    players: 0,
    rating: 'Most Anticipated 2026',
    stores: ['ps', 'xbox'],
    tags: ['open world', 'action', 'crime', 'upcoming', 'multiplayer', '2026', 'aaa'],
    heroBlurb: 'Return to Vice City and the state of Leonida in Rockstar Games’ next-generation open-world blockbuster for PS5 and Xbox Series X|S.',
  },
  {
    id: 'aaa-1245620',
    title: 'ELDEN RING',
    year: 2022,
    steamAppId: '1245620',
    players: 78500,
    rating: '93% Very Positive',
    stores: ['steam', 'ps', 'xbox'],
    tags: ['rpg', 'open world', 'soulslike', 'action', 'co-op', '2022', 'aaa'],
    heroBlurb: 'Rise, Tarnished, and explore the Lands Between in FromSoftware’s Game of the Year action RPG across PC, PS5, and Xbox.',
  },
  {
    id: 'aaa-3764200',
    title: 'Resident Evil Requiem',
    year: 2026,
    steamAppId: '3764200',
    players: 46200,
    rating: '92% Very Positive',
    stores: ['steam', 'ps', 'xbox'],
    tags: ['horror', 'survival', 'action', 'upcoming', '2026', 'aaa'],
    heroBlurb: 'Capcom’s flagship next-generation survival horror chapter returns to Raccoon City with RE Engine visuals on PC, PS5, and Xbox.',
  },
  {
    id: 'aaa-2483190',
    title: 'Forza Horizon 6',
    year: 2026,
    steamAppId: '2483190',
    players: 62100,
    rating: '94% Very Positive',
    stores: ['steam', 'xbox', 'ps'],
    tags: ['racing', 'open world', 'multiplayer', 'upcoming', '2026', 'aaa'],
    heroBlurb: 'Experience open-world festival racing with dynamic seasons and hundreds of licensed supercars across PC, Xbox, and PS5.',
  },
  {
    id: 'aaa-2358720',
    title: 'Black Myth: Wukong',
    year: 2024,
    steamAppId: '2358720',
    players: 84200,
    rating: '96% Overwhelmingly Positive',
    stores: ['steam', 'ps', 'xbox'],
    tags: ['rpg', 'soulslike', 'action', '2024', 'aaa'],
    heroBlurb: 'Rooted in Chinese mythology, embark on a visually stunning action RPG journey as the Destined One.',
  },
  {
    id: 'aaa-1091500',
    title: 'Cyberpunk 2077',
    year: 2020,
    steamAppId: '1091500',
    players: 52400,
    rating: '86% Very Positive',
    stores: ['steam', 'epic', 'ps', 'xbox'],
    tags: ['rpg', 'open world', 'shooter', 'sci-fi', '2020', 'aaa'],
    heroBlurb: 'Explore Night City in CD PROJEKT RED’s massive open-world sci-fi RPG with full ray tracing and Phantom Liberty support.',
  },
  {
    id: 'aaa-1174180',
    title: 'Red Dead Redemption 2',
    year: 2019,
    steamAppId: '1174180',
    players: 68900,
    rating: '91% Very Positive',
    stores: ['steam', 'epic', 'ps', 'xbox'],
    tags: ['open world', 'action', 'story', 'multiplayer', '2019', 'aaa'],
    heroBlurb: 'Rockstar Games’ epic tale of outlaw life across the American frontier with Red Dead Online included.',
  },
  {
    id: 'aaa-3321460',
    title: 'Crimson Desert',
    year: 2026,
    steamAppId: '3321460',
    players: 18400,
    rating: 'Upcoming 2026 AAA',
    stores: ['steam', 'ps', 'xbox'],
    tags: ['rpg', 'open world', 'action', 'upcoming', '2026', 'aaa'],
    heroBlurb: 'Pearl Abyss’ sprawling single-player open-world action-adventure across the war-torn continent of Pywel.',
  },
];

const EXTRA_AAA_2018_2026 = [
  ['Grand Theft Auto V Enhanced', 2025, '3240220', 145000, ['steam', 'epic', 'ps', 'xbox'], ['open world', 'action', 'multiplayer', 'crime','GTA 5','GTA V','GTA5','GTAV','Grand Theft Auto 5']],
  ['Grand Theft Auto IV: The Complete Edition', 2020, '12210', 3400, ['steam', 'xbox'], ['open world', 'action', 'crime']],
  ['Red Dead Redemption', 2024, '2668510', 6800, ['steam', 'epic', 'ps', 'xbox'], ['open world', 'action', 'story']],
  ['The Witcher 3: Wild Hunt', 2022, '292030', 28500, ['steam', 'epic', 'ps', 'xbox'], ['rpg', 'open world', 'fantasy']],
  ['Baldur’s Gate 3', 2023, '1086940', 92000, ['steam', 'ps', 'xbox'], ['rpg', 'co-op', 'multiplayer', 'strategy']],
  ['Monster Hunter Wilds', 2025, '2246340', 112000, ['steam', 'ps', 'xbox'], ['rpg', 'action', 'co-op', 'multiplayer']],
  ['Kingdom Come: Deliverance II', 2025, '1771300', 64000, ['steam', 'epic', 'ps', 'xbox'], ['rpg', 'open world', 'story']],
  ['Assassin’s Creed Shadows', 2025, '3159330', 38000, ['steam', 'epic', 'ps', 'xbox'], ['open world', 'rpg', 'action']],
  ['Dying Light: The Beast', 2026, '3008130', 15000, ['steam', 'epic', 'ps', 'xbox'], ['horror', 'open world', 'co-op', 'upcoming']],
  ['Mafia: The Old Country', 2026, '1941540', 12000, ['steam', 'ps', 'xbox'], ['action', 'story', 'crime', 'upcoming']],
  ['DOOM: The Dark Ages', 2025, '3017860', 41000, ['steam', 'ps', 'xbox'], ['shooter', 'action']],
  ['METAL GEAR SOLID Δ: SNAKE EATER', 2025, '2417610', 27000, ['steam', 'ps', 'xbox'], ['action', 'stealth', 'story']],
  ['Ghost of Tsushima DIRECTOR’S CUT', 2024, '2215430', 21000, ['steam', 'epic', 'ps'], ['open world', 'action', 'multiplayer']],
  ['God of War', 2022, '1593500', 14200, ['steam', 'epic', 'ps'], ['action', 'story', 'rpg']],
  ['God of War Ragnarök', 2024, '2322010', 19500, ['steam', 'epic', 'ps'], ['action', 'story', 'rpg']],
  ['Marvel’s Spider-Man Remastered', 2022, '1817070', 13400, ['steam', 'epic', 'ps'], ['open world', 'action']],
  ['Marvel’s Spider-Man 2', 2025, '2651280', 24000, ['steam', 'epic', 'ps'], ['open world', 'action']],
  ['Horizon Forbidden West Complete Edition', 2024, '2420110', 11800, ['steam', 'epic', 'ps'], ['open world', 'rpg', 'action']],
  ['Horizon Zero Dawn Complete Edition', 2020, '1151640', 8900, ['steam', 'epic', 'ps'], ['open world', 'rpg', 'action']],
  ['The Last of Us Part I', 2023, '1888930', 9800, ['steam', 'epic', 'ps'], ['horror', 'action', 'story']],
  ['The Last of Us Part II Remastered', 2025, '2531310', 22000, ['steam', 'epic', 'ps'], ['horror', 'action', 'story']],
  ['Resident Evil 4', 2023, '2050650', 24500, ['steam', 'ps', 'xbox'], ['horror', 'action', 'shooter']],
  ['Resident Evil 2', 2019, '883710', 11200, ['steam', 'ps', 'xbox'], ['horror', 'survival']],
  ['Resident Evil Village', 2021, '1196590', 8400, ['steam', 'ps', 'xbox'], ['horror', 'shooter']],
  ['SILENT HILL 2', 2024, '2124490', 12600, ['steam', 'ps', 'xbox'], ['horror', 'story']],
  ['Alan Wake 2', 2023, '', 9200, ['epic', 'ps', 'xbox'], ['horror', 'story', 'action']],
  ['Dead Space', 2023, '1693980', 4900, ['steam', 'epic', 'ps', 'xbox'], ['horror', 'shooter', 'sci-fi']],
  ['Sekiro: Shadows Die Twice', 2019, '814380', 16800, ['steam', 'ps', 'xbox'], ['soulslike', 'action']],
  ['Lies of P', 2023, '1627720', 10200, ['steam', 'ps', 'xbox'], ['soulslike', 'rpg', 'action']],
  ['Armored Core VI Fires of Rubicon', 2023, '1888160', 8600, ['steam', 'ps', 'xbox'], ['action', 'sci-fi', 'multiplayer']],
  ['HELLDIVERS 2', 2024, '553850', 76000, ['steam', 'ps', 'xbox'], ['shooter', 'co-op', 'multiplayer']],
  ['Space Marine 2', 2024, '2183900', 34000, ['steam', 'epic', 'ps', 'xbox'], ['shooter', 'co-op', 'multiplayer', 'action']],
  ['Call of Duty: Black Ops 6', 2024, '2933620', 88000, ['steam', 'ps', 'xbox'], ['shooter', 'multiplayer']],
  ['Battlefield 2042', 2021, '1517290', 16500, ['steam', 'epic', 'ps', 'xbox'], ['shooter', 'multiplayer']],
  ['Titanfall 2', 2020, '1237970', 6400, ['steam', 'epic', 'ps', 'xbox'], ['shooter', 'multiplayer', 'sci-fi']],
  ['DOOM Eternal', 2020, '782330', 5800, ['steam', 'ps', 'xbox'], ['shooter', 'action']],
  ['Metro Exodus', 2019, '412020', 4300, ['steam', 'epic', 'ps', 'xbox'], ['shooter', 'horror', 'open world']],
  ['STAR WARS Jedi: Fallen Order', 2019, '1172380', 5100, ['steam', 'epic', 'ps', 'xbox'], ['action', 'soulslike', 'story']],
  ['STAR WARS Jedi: Survivor', 2023, '1774580', 7900, ['steam', 'epic', 'ps', 'xbox'], ['action', 'soulslike', 'story']],
  ['Hogwarts Legacy', 2023, '990080', 29000, ['steam', 'epic', 'ps', 'xbox'], ['open world', 'rpg', 'fantasy']],
  ['Palworld', 2024, '1623730', 64000, ['steam', 'ps', 'xbox'], ['open world', 'co-op', 'multiplayer', 'survival']],
  ['It Takes Two', 2021, '1426210', 21000, ['steam', 'epic', 'ps', 'xbox'], ['co-op', 'multiplayer', 'adventure']],
  ['Split Fiction', 2025, '2001120', 54000, ['steam', 'epic', 'ps', 'xbox'], ['co-op', 'multiplayer', 'adventure']],
  ['Deep Rock Galactic', 2020, '548430', 18500, ['steam', 'ps', 'xbox'], ['shooter', 'co-op', 'multiplayer']],
  ['Rust', 2018, '252490', 118000, ['steam', 'ps', 'xbox'], ['survival', 'open world', 'multiplayer']],
  ['Sea of Thieves', 2020, '1172620', 22400, ['steam', 'ps', 'xbox'], ['open world', 'co-op', 'multiplayer']],
  ['Valheim', 2021, '892970', 26000, ['steam', 'xbox'], ['survival', 'open world', 'co-op', 'multiplayer']],
  ['Forza Horizon 5', 2021, '1551360', 24000, ['steam', 'xbox', 'ps'], ['racing', 'open world', 'multiplayer']],
  ['Need for Speed Unbound', 2022, '1846380', 5200, ['steam', 'epic', 'ps', 'xbox'], ['racing', 'open world', 'multiplayer']],
  ['F1 25', 2025, '3059520', 14500, ['steam', 'epic', 'ps', 'xbox'], ['racing', 'multiplayer', 'simulation']],
  ['EA SPORTS FC 26', 2025, '3405690', 52000, ['steam', 'epic', 'ps', 'xbox'], ['sports', 'multiplayer']],
  ['TEKKEN 8', 2024, '1778820', 12800, ['steam', 'ps', 'xbox'], ['fighting', 'multiplayer']],
  ['Street Fighter 6', 2023, '1364780', 19400, ['steam', 'ps', 'xbox'], ['fighting', 'multiplayer']],
  ['Mortal Kombat 1', 2023, '1971870', 6200, ['steam', 'epic', 'ps', 'xbox'], ['fighting', 'multiplayer']],
  ['Sid Meier’s Civilization VI', 2018, '289070', 42000, ['steam', 'epic', 'ps', 'xbox'], ['strategy', 'multiplayer', 'simulation']],
  ['Sid Meier’s Civilization VII', 2025, '1295660', 31000, ['steam', 'epic', 'ps', 'xbox'], ['strategy', 'multiplayer', 'simulation']],
  ['Age of Empires IV: Anniversary Edition', 2021, '1466860', 19500, ['steam', 'xbox'], ['strategy', 'multiplayer']],
  ['Cities: Skylines II', 2023, '949230', 14200, ['steam', 'xbox'], ['simulation', 'strategy']],
  ['Manor Lords', 2024, '1363080', 15800, ['steam', 'epic', 'xbox'], ['strategy', 'simulation']],
  ['Frostpunk 2', 2024, '1601580', 6800, ['steam', 'epic', 'ps', 'xbox'], ['strategy', 'simulation', 'survival']],
  ['Fallout 4', 2018, '377160', 24000, ['steam', 'epic', 'ps', 'xbox'], ['rpg', 'open world', 'shooter']],
  ['Starfield', 2023, '1716740', 11200, ['steam', 'xbox'], ['rpg', 'open world', 'sci-fi']],
  ['Monster Hunter: World', 2018, '582010', 44000, ['steam', 'ps', 'xbox'], ['rpg', 'action', 'co-op', 'multiplayer']],
  ['Assassin’s Creed Odyssey', 2018, '812140', 9800, ['steam', 'epic', 'ps', 'xbox'], ['rpg', 'open world', 'action']],
  ['Assassin’s Creed Valhalla', 2020, '2208920', 7600, ['steam', 'epic', 'ps', 'xbox'], ['rpg', 'open world', 'action']],
  ['Far Cry 5', 2018, '552520', 5400, ['steam', 'epic', 'ps', 'xbox'], ['open world', 'shooter', 'co-op']],
  ['Far Cry 6', 2021, '2369390', 4200, ['steam', 'epic', 'ps', 'xbox'], ['open world', 'shooter', 'co-op']],
  ['Persona 5 Royal', 2022, '1687950', 14800, ['steam', 'ps', 'xbox'], ['rpg', 'jrpg', 'story']],
  ['Metaphor: ReFantazio', 2024, '2679460', 16200, ['steam', 'ps', 'xbox'], ['rpg', 'jrpg', 'story']],
  ['FINAL FANTASY VII REBIRTH', 2025, '2909400', 26500, ['steam', 'epic', 'ps', 'xbox'], ['rpg', 'jrpg', 'open world']],
  ['FINAL FANTASY XVI', 2024, '2515020', 8900, ['steam', 'epic', 'ps', 'xbox'], ['rpg', 'jrpg', 'action']],
  ['Dragon’s Dogma 2', 2024, '2054970', 9400, ['steam', 'ps', 'xbox'], ['rpg', 'open world', 'action']],
  ['Hades', 2020, '1145360', 11500, ['steam', 'epic', 'ps', 'xbox'], ['rpg', 'action']],
  ['Hades II', 2025, '1145350', 28000, ['steam', 'epic', 'xbox'], ['rpg', 'action']],
  ['No Man’s Sky', 2018, '275850', 21000, ['steam', 'ps', 'xbox'], ['open world', 'survival', 'multiplayer', 'sci-fi']],
  ['Subnautica', 2018, '264710', 9200, ['steam', 'epic', 'ps', 'xbox'], ['open world', 'survival', 'horror']],
  ['Control Ultimate Edition', 2020, '870780', 3200, ['steam', 'epic', 'ps', 'xbox'], ['action', 'sci-fi', 'story']],
  ['DEATH STRANDING DIRECTOR’S CUT', 2022, '1850570', 5400, ['steam', 'epic', 'ps', 'xbox'], ['open world', 'sci-fi', 'story']],
  ['Death Stranding 2: On The Beach', 2026, '', 0, ['ps'], ['open world', 'sci-fi', 'story', 'upcoming']],
  ['Fable', 2026, '', 0, ['steam', 'xbox'], ['rpg', 'open world', 'fantasy', 'upcoming']],
  ['Ghost of Yōtei', 2026, '', 0, ['ps'], ['open world', 'action', 'story', 'upcoming']],
  ['Diablo IV', 2023, '2344520', 24000, ['steam', 'ps', 'xbox'], ['rpg', 'multiplayer', 'co-op']],
  ['Path of Exile 2', 2025, '2694490', 98000, ['steam', 'ps', 'xbox'], ['rpg', 'multiplayer', 'co-op']],
  ['Borderlands 3', 2020, '397540', 7800, ['steam', 'epic', 'ps', 'xbox'], ['shooter', 'rpg', 'co-op', 'multiplayer']],
  ['Dying Light 2 Stay Human', 2022, '534380', 9200, ['steam', 'epic', 'ps', 'xbox'], ['horror', 'open world', 'co-op', 'multiplayer']],
];

const XBOX_CATALOG = {
  "grand-theft-auto-vi": ["9NP019G7NZXT", "Grand Theft Auto VI"],
  "elden-ring": ["9P3J32CTXLRZ", "ELDEN RING"],
  "resident-evil-requiem": ["9NMFWR0NRLZS", "Resident Evil Requiem"],
  "forza-horizon-6": ["9N431PX143P8", "Forza Horizon 6 Standard Edition"],
  "black-myth-wukong": ["9NWQ1Q1FR0C9", "Black Myth: Wukong"],
  "cyberpunk-2077": ["BX3M8L83BBRW", "Cyberpunk 2077"],
  "red-dead-redemption-2": ["9N2ZDN7NWQKV", "Red Dead Redemption 2"],
  "crimson-desert": ["9P6HVHDP2PGK", "Crimson Desert Enhanced"],
  "grand-theft-auto-v-enhanced": ["9P8RQH67TTT1", "Grand Theft Auto V (Xbox One & Xbox Series X|S)"],
  "red-dead-redemption": ["9P5B3ZVDK19D", "Red Dead Redemption"],
  "the-witcher-3-wild-hunt": ["C261457LCNMJ", "The Witcher 3: Wild Hunt — Remastered"],
  "baldurs-gate-3": ["9ND58LQTG09T", "Baldur's Gate 3"],
  "monster-hunter-wilds": ["9NMT6XFN0LVD", "Monster Hunter Wilds"],
  "kingdom-come-deliverance-ii": ["9N4W31HSMVVD", "Kingdom Come: Deliverance II"],
  "assassins-creed-shadows": ["9P42LWGMC7K4", "Assassin's Creed Shadows"],
  "dying-light-the-beast": ["9P7ZG9MQKKLN", "Dying Light: The Beast"],
  "mafia-the-old-country": ["9P834N9S4LL0", "Mafia: The Old Country"],
  "doom-the-dark-ages": ["9PH9X0760B0T", "DOOM: The Dark Ages"],
  "metal-gear-solid-delta-snake-eater": ["9PJLN214RTKQ", "METAL GEAR SOLID Δ: SNAKE EATER"],
  "resident-evil-4": ["9N7JCPPCPN37", "Resident Evil 4"],
  "resident-evil-2": ["BWMH951M3G3P", "RESIDENT EVIL 2"],
  "resident-evil-village": ["9N2S04LGXXH4", "Resident Evil Village"],
  "alan-wake-2": ["9PNZH065X7PV", "Alan Wake 2"],
  "dead-space": ["9NLB6V0GNC9P", "Dead Space"],
  "sekiro-shadows-die-twice": ["BQD5WRRP2D6Q", "Sekiro™: Shadows Die Twice - GOTY Edition"],
  "lies-of-p": ["9PCM4CMTPPGC", "Lies of P"],
  "armored-core-vi-fires-of-rubicon": ["9P4SV7R7N3HW", "ARMORED CORE™ VI FIRES OF RUBICON™"],
  "space-marine-2": ["9N9PCZWHVP2L", "Warhammer 40,000: Space Marine 2"],
  "call-of-duty-black-ops-6": ["9N1N0NQNGK9W", "Call of Duty®: Black Ops 6 - Cross-Gen Bundle"],
  "battlefield-2042": ["9NMGP6S6NJPR", "Battlefield™ 2042 Xbox One & Xbox Series X|S"],
  "titanfall-2": ["C0X2HNVH08FB", "Titanfall™ 2"],
  "doom-eternal": ["9P5S26314HWQ", "DOOM Eternal Standard Edition"],
  "metro-exodus": ["C1TBTQBVJMFL", "METRO Exodus"],
  "star-wars-jedi-fallen-order": ["C2CSDTSCBZ0C", "STAR WARS Jedi: Fallen Order™"],
  "star-wars-jedi-survivor": ["9PGC82V0DXFS", "STAR WARS Jedi: Survivor™"],
  "hogwarts-legacy": ["9MT5NJ5W7B8Z", "Hogwarts Legacy"],
  "palworld": ["9NKV34XDW014", "Palworld"],
  "it-takes-two": ["9NXVC0482QS5", "It Takes Two - Digital Version"],
  "split-fiction": ["9N1WXXD1RL8D", "Split Fiction"],
  "deep-rock-galactic": ["9NHFVWX1V7QJ", "Deep Rock Galactic"],
  "rust": ["9PJVJ4WF031H", "Rust Console Edition X|S"],
  "sea-of-thieves": ["9P2N57MC619K", "Sea of Thieves: 2026 Edition"],
  "valheim": ["9NCBL78CG9N7", "Valheim"],
  "forza-horizon-5": ["9NKX70BBCDRN", "Forza Horizon 5 Standard Edition"],
  "need-for-speed-unbound": ["9PP837L3Q75D", "Need for Speed™ Unbound"],
  "f1-25": ["9NWPW7F19FS5", "F1® 25"],
  "ea-sports-fc-26": ["9MXZBTLG26VX", "EA SPORTS FC™ 26 Standard Edition Xbox One & Xbox Series X|S"],
  "tekken-8": ["9PPSM14VKCLW", "TEKKEN 8"],
  "street-fighter-6": ["9NM79B7N9JM6", "Street Fighter™ 6"],
  "mortal-kombat-1": ["9N7271QN4SGB", "Mortal Kombat™ 1"],
  "sid-meiers-civilization-vi": ["9N4RSG99KV1X", "Sid Meier's Civilization VI"],
  "sid-meiers-civilization-vii": ["9NG6VZHN5GQL", "Sid Meier's Civilization® VII"],
  "age-of-empires-iv-anniversary-edition": ["9PHH1ZWRSZ41", "Age of Empires IV: Anniversary Edition"],
  "cities-skylines-ii": ["9NH213LRNGPC", "Cities: Skylines II"],
  "frostpunk-2": ["9N0KN24FWP6B", "Frostpunk 2"],
  "fallout-4": ["C3KLDKZBHNCZ", "Fallout 4"],
  "starfield": ["9NCJSXWZTP88", "Starfield"],
  "monster-hunter-world": ["BNG91PT95LQN", "MONSTER HUNTER: WORLD™"],
  "assassins-creed-odyssey": ["BW9TWC8L4JCS", "Assassin's Creed Odyssey"],
  "assassins-creed-valhalla": ["9P4NJFH17MRT", "Assassin's Creed Valhalla"],
  "far-cry-5": ["BR7X7MVBBQKM", "Far Cry® 5"],
  "far-cry-6": ["9PBNGCVBGML0", "FARCRY 6"],
  "persona-5-royal": ["9NZDHXL9SJJ8", "Persona 5 Royal"],
  "metaphor-refantazio": ["9N5DV8310XP7", "Metaphor: ReFantazio"],
  "dragons-dogma-2": ["9PJQMBMJ3154", "Dragon's Dogma 2"],
  "hades": ["9P8DL6W0JBB8", "Hades"],
  "no-mans-sky": ["BQVQTL3PCH05", "No Man's Sky"],
  "subnautica": ["BX3S1Q5DVHRD", "Subnautica"],
  "control-ultimate-edition": ["9P4D0K92BM7V", "Control Ultimate Edition - Xbox Series X|S"],
  "death-stranding-directors-cut": ["9NQGN8TGNT8P", "DEATH STRANDING DIRECTOR'S CUT"],
  "fable": ["9NMVCQLV8BD4", "Fable Standard Edition"],
  "diablo-iv": ["9N8117TM8JL3", "Diablo® IV - Standard Edition"],
  "path-of-exile-2": ["9ND8N4RW5GHX", "Path of Exile 2"],
  "borderlands-3": ["C34NB0F1B5WQ", "Borderlands 3"],
  "dying-light-2-stay-human": ["BPCL0TXCGJ1W", "Dying Light 2: Stay Human - Reloaded Edition"],
  "silent-hill-2": ["9PNVDQKPJRQV", "SILENT HILL 2"],
  "helldivers-2": ["9P3PT7PQJD0M", "HELLDIVERS™ 2"],
  "final-fantasy-vii-rebirth": ["9NP9F7WWKRP1", "FINAL FANTASY VII REBIRTH"],
  "final-fantasy-xvi": ["9PNN223H8MLZ", "FINAL FANTASY XVI"],
  "hades-ii": ["9PCR3Z2MSM4T", "Hades II"],
};
const CATALOG = [];
const GAMES_BY_SLUG = new Map();
const usedSlugs = new Set();

function registerCatalogGame(raw) {
  let slug = slugifyTitle(raw.title);
  if (usedSlugs.has(slug)) {
    slug = `${slug}-${raw.year || 'edition'}`;
  }
  usedSlugs.add(slug);
  if(steamCorrections.has(slug)){
    raw.steamAppId=steamCorrections.get(slug);
    if(!raw.stores.includes('steam'))raw.stores.push('steam');
  }
  const mapping = (raw.steamAppId && VERIFIED_PRODUCT_IDS[String(raw.steamAppId)]) || VERIFIED_SLUG_PRODUCT_IDS[slug] || null;
  const game = {
    ...raw,
    slug,
    epicPage: epicListings.get(slug)?.page,
    xboxBigId: raw.xboxBigId || XBOX_CATALOG[slug]?.[0] || null,
    xboxTitle: raw.xboxTitle || XBOX_CATALOG[slug]?.[1] || null,
    psConceptId: mapping?.psConceptId || null,
    psRegionProductIds: raw.psRegionProductIds || mapping?.psRegionProductIds || null,
    altTitles: raw.altTitles || mapping?.altTitles || [],
  };
  CATALOG.push(game);
  GAMES_BY_SLUG.set(slug, game);
}

FEATURED_AAA.forEach((g) => registerCatalogGame(g));
EXTRA_AAA_2018_2026.forEach(([title, year, steamAppId, players, stores, tags], idx) => {
  registerCatalogGame({
    id: steamAppId ? `aaa-${steamAppId}` : `aaa-extra-${idx}`,
    title,
    year,
    steamAppId,
    players,
    rating: year >= 2025 ? '91% Very Positive' : '89% Very Positive',
    stores,
    tags: [...new Set([...tags, String(year), 'aaa'])],
  });
});

// =========================================================================
// 3. UNIFIED LIVE PRICING & SERVER-SIDE RENDERING HELPERS
// =========================================================================
const expansion=[{"title":"A Game About Digging A Hole Together","steamAppId":"4018610","stores":["steam","ps","xbox"],"xboxBigId":"9NB9DVK9HXVF","xboxTitle":"A Game About Digging A Hole™ Together","psRegionProductIds":{"IN":"EP5049-PPSA34252_00-0820894554270005","US":"EP5049-PPSA34252_00-0820894554270005"},"psLabel":"PS5","altTitles":["A Game About Digging A Hole™ Together"],"year":2026,"tags":["2026"],"art":"5cdba8a2426b6ec9a84c834deeda41a59f2f1895/header.jpg"},{"title":"Moonlighter 2: The Endless Vault","steamAppId":"2350790","stores":["steam","ps","xbox"],"xboxBigId":"9NDJX252Q5BW","xboxTitle":"Moonlighter 2: The Endless Vault","psRegionProductIds":{"IN":"EP4361-PPSA15789_00-0000MOONLIGHTER2","US":"EP4361-PPSA15789_00-0000MOONLIGHTER2"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["rpg","action-adventure","2026"],"art":"header.jpg"},{"title":"Solarpunk","steamAppId":"1805110","stores":["steam","ps","xbox"],"xboxBigId":"9N8BRH7PGJMJ","xboxTitle":"Solarpunk","psRegionProductIds":{"IN":"EP5049-PPSA27103_00-0717490137052430","US":"EP5049-PPSA27103_00-0717490137052430"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["co-op","2026"],"art":"9512e707770080499c95c50976ff1b6f712a95ba/header.jpg"},{"title":"TCG Card Shop Simulator","steamAppId":"3070070","stores":["steam","ps","xbox"],"xboxBigId":"9P9GX5D8H9DW","xboxTitle":"TCG Card Shop Simulator","psRegionProductIds":{"IN":"UB1454-PPSA36301_00-0390548391883702","US":"UB1454-PPSA36301_00-0390548391883702"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["simulation","singleplayer","2026"],"art":"b4f36532c943011a9f1600c2585ca7065ef5b1bb/header.jpg"},{"title":"Valor Mortis","steamAppId":"2828710","stores":["steam","ps","xbox"],"xboxBigId":"9P861V1542BL","xboxTitle":"Valor Mortis","psRegionProductIds":{"IN":"EB2076-PPSA32793_00-VALORMORTIS00000","US":"EB2076-PPSA32793_00-VALORMORTIS00000"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["first-person","rpg","action","2026"],"art":"62f6064a7f59aef836f5cb8931f8f55fd15c6d41/header_alt_assets_3.jpg"},{"title":"Vampire Crawlers: The Turbo Wildcard from Vampire Survivors","steamAppId":"3265700","stores":["steam","ps","xbox"],"xboxBigId":"9NMPVJ7TCFD0","xboxTitle":"Vampire Crawlers: The Turbo Wildcard from Vampire Survivors","psRegionProductIds":{"IN":"UB0134-PPSA30703_00-0033478242037726","US":"UB0134-PPSA30703_00-0033478242037726"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["strategy","2026"],"art":"5590e42cab09dacabee973dd2c3e27ef12ed4950/header.jpg"},{"title":"Warhammer Survivors","steamAppId":"3669620","stores":["steam","ps","xbox"],"xboxBigId":"9MZZWGTF7V65","xboxTitle":"Warhammer Survivors","psRegionProductIds":{"IN":"EP5778-PPSA33563_00-WARHAMSURV000001","US":"EP5778-PPSA33563_00-WARHAMSURV000001"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["action","2026"],"art":"0e882e68c39c3c271e1c1066af190c0cf72b4495/header_alt_assets_1.jpg"},{"title":"ARC Raiders","steamAppId":"1808500","stores":["steam","ps","xbox"],"xboxBigId":"9NDF1F263RZ4","xboxTitle":"ARC Raiders","psRegionProductIds":{"IN":"EP6848-PPSA04998_00-4085881659726287","US":"EP6848-PPSA04998_00-4085881659726287"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["multiplayer","2025"],"art":"11ddff01a57313a3cc3fa0b74dc78a13b3a3fce1/header_alt_assets_11.jpg"},{"title":"Abiotic Factor","steamAppId":"427410","stores":["steam","ps","xbox"],"xboxBigId":"9P4NV23Q6QC2","xboxTitle":"Abiotic Factor","psRegionProductIds":{"IN":"EP3495-PPSA26012_00-0867930864684348","US":"EP3495-PPSA26012_00-0867930864684348"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["survival","2025"],"art":"0bccdb269cdbb25c701cd00c3179cc29647e1fb8/header_alt_assets_7.jpg"},{"title":"Abyssus","steamAppId":"1721110","stores":["steam","ps","xbox"],"xboxBigId":"9P8NKVVB0XQJ","xboxTitle":"Abyssus","psRegionProductIds":{"IN":"EP1470-PPSA32559_00-0311398312658520","US":"EP1470-PPSA32559_00-0311398312658520"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["fps","co-op","2025"],"art":"ec646be95fc7565db6952ad4c42a687c3244cf76/header.jpg"},{"title":"Blue Prince","steamAppId":"1569580","stores":["steam","ps","xbox"],"xboxBigId":"9PFRTPRQ569Q","xboxTitle":"Blue Prince","psRegionProductIds":{"IN":"EP2187-PPSA25009_00-BLUEPRINCE000000","US":"EP2187-PPSA25009_00-BLUEPRINCE000000"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["2025"],"art":"879ac248a3b548a6bbc32771b950756378e7e922/header.jpg"},{"title":"Date Everything!","steamAppId":"2201320","stores":["steam","ps","xbox"],"xboxBigId":"9N0CCPMBLJQ8","xboxTitle":"Date Everything!","psRegionProductIds":{"IN":"EP4064-PPSA22788_00-0687926157599588","US":"EP4064-PPSA22788_00-0687926157599588"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["simulation","2025"],"art":"ab3232570bb8f41f23d39545e6c34f54b0bd4fdf/header.jpg"},{"title":"Escape the Backrooms","steamAppId":"1943950","stores":["steam","ps","xbox"],"xboxBigId":"9MW15L8FRT9P","xboxTitle":"Escape the Backrooms","psRegionProductIds":{"IN":"UP8634-PPSA23300_00-0097358964792948","US":"UP8634-PPSA23300_00-0097358964792948"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["horror","multiplayer","co-op","2025"],"art":"f3dac53a5d3e68a4bb67786872b4693260049b26/header.jpg"},{"title":"Hollow Knight: Silksong","steamAppId":"1030300","stores":["steam","ps","xbox"],"xboxBigId":"9N116V0599HB","xboxTitle":"Hollow Knight: Silksong","psRegionProductIds":{"IN":"EP1805-PPSA12544_00-HKSILKSONGPS5000","US":"EP1805-PPSA12544_00-HKSILKSONGPS5000"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["platformer","indie","2025"],"art":"825cc71ed73a41c2c172be2ed8c4d970838a4720/header.jpg"},{"title":"Jurassic World Evolution 3","steamAppId":"2958130","stores":["steam","ps","xbox"],"xboxBigId":"9NX7HCWL13Z9","xboxTitle":"Jurassic World Evolution 3","psRegionProductIds":{"IN":"EP2377-PPSA25153_00-JWEVOLUTION30000","US":"EP2377-PPSA25153_00-JWEVOLUTION30000"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["simulation","strategy","2025"],"art":"e2ee818c1321037457a44e4868e16c0841be7e5e/header_alt_assets_1.jpg"},{"title":"Like a Dragon: Pirate Yakuza in Hawaii","steamAppId":"3061810","stores":["steam","ps","xbox"],"xboxBigId":"9P1303FCXW6X","xboxTitle":"Like a Dragon: Pirate Yakuza in Hawaii","psRegionProductIds":{"IN":"JP0177-PPSA24478_00-MAINGAME00000000","US":"JP0177-PPSA24478_00-MAINGAME00000000"},"psLabel":"PS5","altTitles":["Like a Dragon: Pirate Yakuza in Hawaii PS4 & PS5"],"year":2025,"tags":["action","adventure","rpg","2025"],"art":"header.jpg"},{"title":"PowerWash Simulator 2","steamAppId":"2968420","stores":["steam","ps","xbox"],"xboxBigId":"9P45GGDTFNSM","xboxTitle":"PowerWash Simulator 2","psRegionProductIds":{"IN":"EP4143-PPSA23671_00-0913383672682674","US":"EP4143-PPSA23671_00-0913383672682674"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["simulation","2025"],"art":"91fea40a711c5a74cce1bb1a9e05c48a379f6aa0/header.jpg"},{"title":"REMATCH","steamAppId":"2138720","stores":["steam","ps","xbox"],"xboxBigId":"9N5K7HWXL4Q6","xboxTitle":"REMATCH","psRegionProductIds":{"IN":"EP2566-PPSA23770_00-REMATCH000000PS5","US":"EP2566-PPSA23770_00-REMATCH000000PS5"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["multiplayer","2025"],"art":"header.jpg"},{"title":"South of Midnight","steamAppId":"1934570","stores":["steam","ps","xbox"],"xboxBigId":"9NJCVGS6T30K","xboxTitle":"South of Midnight","psRegionProductIds":{"IN":"UP6312-PPSA29642_00-0514019496666397","US":"UP6312-PPSA29642_00-0514019496666397"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["action-adventure","story-rich","singleplayer","2025"],"art":"56f64e713504dd2558077d038eb7470c8689a559/header.jpg"},{"title":"The Alters","steamAppId":"1601570","stores":["steam","ps","xbox"],"xboxBigId":"9N0P25WJHM8C","xboxTitle":"The Alters","psRegionProductIds":{"IN":"EP4361-PPSA16033_00-0158231446437401","US":"EP4361-PPSA16033_00-0158231446437401"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["survival","sci-fi","2025"],"art":"05e3c5b872152c1ba70f6a0def8cf49ae2123a4b/header.jpg"},{"title":"The Elder Scrolls IV: Oblivion Remastered","steamAppId":"2623190","stores":["steam","ps","xbox"],"xboxBigId":"9NQR437K7PQH","xboxTitle":"The Elder Scrolls IV: Oblivion Remastered","psRegionProductIds":{"IN":"UP1003-PPSA21203_00-ALTAR00000000000","US":"UP1003-PPSA21203_00-ALTAR00000000000"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["rpg","open-world","fantasy","singleplayer","adventure","2025"],"art":"a7cee9165bb1bfc092c390c5cff215ce0e381dfc/header.jpg"},{"title":"Tiny Bookshop","steamAppId":"2133760","stores":["steam","ps","xbox"],"xboxBigId":"9ND19JDMBS3R","xboxTitle":"Tiny Bookshop","psRegionProductIds":{"IN":"EP6337-PPSA34086_00-0057338072280755","US":"EP6337-PPSA34086_00-0057338072280755"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["2025"],"art":"519031e524f64d61ea58b75df39dccfe31b68834/header.jpg"},{"title":"Balatro","steamAppId":"2379780","stores":["steam","ps","xbox"],"xboxBigId":"9PK087LNGJC5","xboxTitle":"Balatro","psRegionProductIds":{"IN":"EP3495-PPSA21402_00-0421077938281357","US":"UP3639-PPSA21401_00-0767712965312971"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["singleplayer","2024"],"art":"7a85430784e4d613cdb0547414d8cf16ffa45747/header.jpg"},{"title":"Dead Island 2","steamAppId":"934700","stores":["steam","ps","xbox"],"xboxBigId":"C3L4J3H7H12R","xboxTitle":"Dead Island 2","psRegionProductIds":{"IN":"EP4062-PPSA03099_00-DI2MAINSIEEPS500","US":"UP2047-PPSA03098_00-DI2MAINSIEAPS500"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["co-op","first-person","action-adventure","2024"],"art":"header.jpg"},{"title":"Farming Simulator 25","steamAppId":"2300320","stores":["steam","ps","xbox"],"xboxBigId":"9NMCDQ6RCJKH","xboxTitle":"Farming Simulator 25","psRegionProductIds":{"IN":"EP4399-PPSA19644_00-FARMSIMULAT25PS5"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["simulation","multiplayer","2024"],"art":"c2a205133d23cd24faf3c152d972a1d0177661b8/header.jpg"},{"title":"Goat Simulator 3","steamAppId":"850190","stores":["steam","ps","xbox"],"xboxBigId":"9NMB4T25W817","xboxTitle":"Goat Simulator 3","psRegionProductIds":{"IN":"EP4837-PPSA04158_00-GS3MAINGAMEPACK0","US":"UP4664-PPSA04159_00-GS3MAINGAMEPACK0"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["open-world","simulation","2024"],"art":"8d86157e7fb48b963d95879e81b97ff9f7b619d5/header.jpg"},{"title":"INDIKA","steamAppId":"1373960","stores":["steam","ps","xbox"],"xboxBigId":"9N020KFQG301","xboxTitle":"INDIKA","psRegionProductIds":{"IN":"EP4361-PPSA16214_00-0000000000INDIKA","US":"UP4361-PPSA16215_00-0000000000INDIKA"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["story-rich","horror","2024"],"art":"header.jpg"},{"title":"Indiana Jones and the Great Circle","steamAppId":"2677660","stores":["steam","ps","xbox"],"xboxBigId":"9N8FQ28Z6QX3","xboxTitle":"Indiana Jones and the Great Circle","psRegionProductIds":{"IN":"UP1003-PPSA26786_00-INDIANAJONESATGC","US":"UP1003-PPSA26786_00-INDIANAJONESATGC"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["action-adventure","first-person","story-rich","singleplayer","2024"],"art":"151ae5a881f05ef630defef85d99b38146b7055c/header.jpg"},{"title":"Like a Dragon: Infinite Wealth","steamAppId":"2072450","stores":["steam","ps","xbox"],"xboxBigId":"9P00SVGWDJCP","xboxTitle":"Like a Dragon: Infinite Wealth","psRegionProductIds":{"IN":"EP0177-PPSA06436_00-LIKEADRAGON80000","US":"UP0177-PPSA06435_00-LIKEADRAGON80000"},"psLabel":"PS5","altTitles":["Like a Dragon: Infinite Wealth PS4 & PS5"],"year":2024,"tags":["action","adventure","2024"],"art":"header.jpg"},{"title":"Mouthwashing","steamAppId":"2475490","stores":["steam","ps","xbox"],"xboxBigId":"9MVNCSJ14754","xboxTitle":"Mouthwashing","psRegionProductIds":{"IN":"UP7176-PPSA34836_00-0893827677310778","US":"UP7176-PPSA34836_00-0893827677310778"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["horror","story-rich","atmospheric","2024"],"art":"header.jpg"},{"title":"Nine Sols","steamAppId":"1809540","stores":["steam","ps","xbox"],"xboxBigId":"9N3LGKGF3CC2","xboxTitle":"Nine Sols","psRegionProductIds":{"IN":"JP4443-PPSA25414_00-0905368681809535","US":"JP4443-PPSA25414_00-0905368681809535"},"psLabel":"PS5","altTitles":["Nine Sols PS4 & PS5"],"year":2024,"tags":["platformer","2d","2024"],"art":"header.jpg"},{"title":"Planet Coaster 2","steamAppId":"2688950","stores":["steam","ps","xbox"],"xboxBigId":"9PK5WS0HXQKQ","xboxTitle":"Planet Coaster 2","psRegionProductIds":{"IN":"EP2377-PPSA19633_00-PLANETCOASTER200","US":"EP2377-PPSA19633_00-PLANETCOASTER200"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["simulation","strategy","2024"],"art":"3e00b8058170a870a9954f0b8633bee579ccf91a/header_alt_assets_5.jpg"},{"title":"The Outlast Trials","steamAppId":"1304930","stores":["steam","ps","xbox"],"xboxBigId":"9NR13RF1V2WV","xboxTitle":"The Outlast Trials","psRegionProductIds":{"IN":"EP4467-PPSA05004_00-3353269409144813","US":"UP2113-PPSA05003_00-2441492154131447"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["horror","multiplayer","co-op","2024"],"art":"5db73c4b8d5c7095b112804e20ed08bfb070adfd/header_alt_assets_5.jpg"},{"title":"The Planet Crafter","steamAppId":"1284190","stores":["steam","ps","xbox"],"xboxBigId":"9N072VV7MFK7","xboxTitle":"The Planet Crafter","psRegionProductIds":{"IN":"HB2212-PPSA35396_00-0596873862006390","US":"HB2212-PPSA35396_00-0596873862006390"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["survival","co-op","2024"],"art":"0d2d148f49e184539ec68269e903671014c622ee/header_alt_assets_14.jpg"},{"title":"Brotato","steamAppId":"1942280","stores":["steam","ps","xbox"],"xboxBigId":"9P9VNSQK1W3K","xboxTitle":"Brotato","psRegionProductIds":{"IN":"EP4425-PPSA17624_00-0875566639075585","US":"UP4425-PPSA18472_00-0566161477848897"},"psLabel":"PS5","altTitles":["Brotato PS4 & PS5"],"year":2023,"tags":["singleplayer","2023"],"art":"f98281910016f8924be37cce3d4b119f5223a358/header.jpg"},{"title":"DREDGE","steamAppId":"1562430","stores":["steam","ps","xbox"],"xboxBigId":"9MSVVM5NS9L6","xboxTitle":"DREDGE","psRegionProductIds":{"IN":"EP4064-PPSA09076_00-0619528414081649","US":"UP4064-PPSA09077_00-0441220012296936"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["open-world","adventure","2023"],"art":"header.jpg"},{"title":"Disney Dreamlight Valley","steamAppId":"1401590","stores":["steam","ps","xbox"],"xboxBigId":"9NSF0BGH8D86","xboxTitle":"Disney Dreamlight Valley","psRegionProductIds":{"IN":"EP2006-PPSA08591_00-7676708866687130","US":"UP2006-PPSA05825_00-5943095808502838"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["adventure","2023"],"art":"75d93354f2e88500f256a1cd75ef8c6d25591d14/header.jpg"},{"title":"Immortals of Aveum","steamAppId":"2009100","stores":["steam","ps","xbox"],"xboxBigId":"9NSD4HTWM8HT","xboxTitle":"Immortals of Aveum™","psRegionProductIds":{"IN":"EP0006-PPSA08237_00-ARTEMISGAME00000","US":"UP0006-PPSA08236_00-ARTEMISGAME00000"},"psLabel":"PS5","altTitles":["Immortals of Aveum™"],"year":2023,"tags":["action","adventure","fps","fantasy","2023"],"art":"header.jpg"},{"title":"Minecraft Legends","steamAppId":"1928870","stores":["steam","ps","xbox"],"xboxBigId":"9NF0D13RPX5L","xboxTitle":"Minecraft Legends","psRegionProductIds":{"IN":"EP4433-PPSA05510_00-1296939562310362","US":"UP4433-PPSA05509_00-8852642893808980"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["strategy","action","multiplayer","fantasy","tactical","2023"],"art":"header.jpg"},{"title":"As Dusk Falls","steamAppId":"1341820","stores":["steam","ps","xbox"],"xboxBigId":"9NR7XDNVP5SW","xboxTitle":"As Dusk Falls","psRegionProductIds":{"IN":"EP4805-PPSA17815_00-0116471426676322","US":"UP4633-PPSA17818_00-0075138244833922"},"psLabel":"PS5","altTitles":["As Dusk Falls PS4® & PS5®"],"year":2022,"tags":["story-rich","co-op","2022"],"art":"header.jpg"},{"title":"Chivalry 2","steamAppId":"1824220","stores":["steam","ps","xbox"],"xboxBigId":"9N7CJX93ZGWN","xboxTitle":"Chivalry 2","psRegionProductIds":{"IN":"EP0114-PPSA02184_00-6997552349846199","US":"UP0115-PPSA02183_00-3211965506283656"},"psLabel":"PS5","altTitles":["Chivalry 2 PS4 & PS5"],"year":2022,"tags":["multiplayer","2022"],"art":"header.jpg"},{"title":"Construction Simulator","steamAppId":"1273400","stores":["steam","ps","xbox"],"xboxBigId":"9NLFZVMSQ7CC","xboxTitle":"Construction Simulator","psRegionProductIds":{"IN":"EP2430-PPSA04383_00-5354442459740074","US":"UP2565-PPSA04379_00-8001017598364664"},"psLabel":"PS5","altTitles":[],"year":2022,"tags":["simulation","multiplayer","open-world","2022"],"art":"header.jpg"},{"title":"Crash Bandicoot 4: It’s About Time","steamAppId":"1378990","stores":["steam","ps","xbox"],"xboxBigId":"9PMXPQ307Z5P","xboxTitle":"Crash Bandicoot™ 4: It’s About Time","psRegionProductIds":{"IN":"EP0002-PPSA02433_00-CB4THEGAME000001","US":"UP0002-PPSA02432_00-CB4THEGAME000001"},"psLabel":"PS5","altTitles":["Crash Bandicoot™ 4: It’s About Time"],"year":2022,"tags":["action","adventure","2022"],"art":"header.jpg"},{"title":"Grounded","steamAppId":"962130","stores":["steam","ps","xbox"],"xboxBigId":"9PJTHRNVH62H","xboxTitle":"Grounded","psRegionProductIds":{"IN":"EP6311-PPSA17008_00-OGUNQUIT00000000","US":"UP6312-PPSA15547_00-OGUNQUIT00000000"},"psLabel":"PS5","altTitles":["Grounded PS4® & PS5®"],"year":2022,"tags":["survival","multiplayer","co-op","2022"],"art":"header.jpg"},{"title":"High On Life","steamAppId":"1583230","stores":["steam","ps","xbox"],"xboxBigId":"9NL4714VTLRS","xboxTitle":"High On Life","psRegionProductIds":{"IN":"EP2886-PPSA15389_00-0937721911272224","US":"UP3024-PPSA15388_00-0636789504534087"},"psLabel":"PS5","altTitles":[],"year":2022,"tags":["fps","singleplayer","adventure","2022"],"art":"header.jpg"},{"title":"Immortals Fenyx Rising","steamAppId":"2221920","stores":["steam","ps","xbox"],"xboxBigId":"C07KJZRH0L7S","xboxTitle":"Immortals Fenyx Rising™","psRegionProductIds":{"IN":"EP0001-PPSA01506_00-GAME000000000000","US":"UP0001-PPSA01507_00-GAME000000000000"},"psLabel":"PS5","altTitles":["Immortals Fenyx Rising™ PS4 & PS5"],"year":2022,"tags":["adventure","open-world","rpg","2022"],"art":"header.jpg"},{"title":"Pentiment","steamAppId":"1205520","stores":["steam","ps","xbox"],"xboxBigId":"9NX6K9HN4F4K","xboxTitle":"Pentiment","psRegionProductIds":{"IN":"EP6311-PPSA16616_00-PLATITUDE0000000","US":"UP6312-PPSA15546_00-PLATITUDE0000000"},"psLabel":"PS5","altTitles":[],"year":2022,"tags":["story-rich","adventure","2022"],"art":"header.jpg"},{"title":"Vampire Survivors","steamAppId":"1794680","stores":["steam","ps","xbox"],"xboxBigId":"9PD5BM2Z8C4L","xboxTitle":"Vampire Survivors","psRegionProductIds":{"IN":"EB0324-PPSA21703_00-0027916840515656","US":"EB0324-PPSA21703_00-0027916840515656"},"psLabel":"PS5","altTitles":[],"year":2022,"tags":["2022"],"art":"2ca07b690dde645771125ed9d9206c4c5fde4dd4/header.jpg"},{"title":"Car Mechanic Simulator 2021","steamAppId":"1190000","stores":["steam","ps","xbox"],"xboxBigId":"9NH019ZFFHTV","xboxTitle":"Car Mechanic Simulator 2021","psRegionProductIds":{"IN":"EP1549-PPSA02401_00-00CARMECHSIM2021","US":"UP1564-PPSA02400_00-00CARMECHSIM2021"},"psLabel":"PS5","altTitles":[],"year":2021,"tags":["simulation","2021"],"art":"header.jpg"},{"title":"DEATHLOOP","steamAppId":"1252330","stores":["steam","ps","xbox"],"xboxBigId":"9P5Z4530318L","xboxTitle":"DEATHLOOP","psRegionProductIds":{"IN":"EP1003-PPSA01670_00-DEATHLOOP0000000","US":"UP1003-PPSA01302_00-DEATHLOOP0000000"},"psLabel":"PS5","altTitles":[],"year":2021,"tags":["fps","action","first-person","2021"],"art":"header.jpg"},{"title":"Doki Doki Literature Club Plus!","steamAppId":"1388880","stores":["steam","ps","xbox"],"xboxBigId":"9MWQ4NQ5WX37","xboxTitle":"Doki Doki Literature Club Plus!","psRegionProductIds":{"IN":"EP0600-PPSA03733_00-DOKIDOKILITCLUBP","US":"UP0604-PPSA03732_00-DOKIDOKILITCLUBP"},"psLabel":"PS5","altTitles":[],"year":2021,"tags":["2021"],"art":"2918402fa9090ab9ab944af2469d47d670007387/header.jpg"},{"title":"Inscryption","steamAppId":"1092790","stores":["steam","ps","xbox"],"xboxBigId":"9P8NSTDMZ11P","xboxTitle":"Inscryption","psRegionProductIds":{"IN":"EP3643-PPSA07023_00-4852126409539921","US":"UP3643-PPSA07022_00-3600510866394395"},"psLabel":"PS5","altTitles":[],"year":2021,"tags":["story-rich","horror","2021"],"art":"header.jpg"},{"title":"Legend of Mana","steamAppId":"1175830","stores":["steam","ps","xbox"],"xboxBigId":"9P2S2QVRB97N","xboxTitle":"Legend of Mana","psRegionProductIds":{"IN":"EP0082-CUSA24496_00-LOMPS4EU00000001","US":"UP0082-CUSA24495_00-LOMPS4NA00000001"},"psLabel":"PS4","altTitles":[],"year":2021,"tags":["rpg","2021"],"art":"header.jpg"},{"title":"Mass Effect Legendary Edition","steamAppId":"1328670","stores":["steam","ps","xbox"],"xboxBigId":"9PKWHT7G60WQ","xboxTitle":"Mass Effect™ Legendary Edition","psRegionProductIds":{"IN":"EP0006-CUSA19515_00-METR000000000000","US":"UP0006-CUSA19500_00-METR000000000000"},"psLabel":"PS4","altTitles":["Mass Effect™ Legendary Edition"],"year":2021,"tags":["story-rich","rpg","sci-fi","singleplayer","2021"],"art":"header.jpg"},{"title":"MechWarrior 5: Mercenaries","steamAppId":"784080","stores":["steam","ps","xbox"],"xboxBigId":"9PB86W3JK8Z5","xboxTitle":"MechWarrior 5: Mercenaries","psRegionProductIds":{"IN":"EP2520-PPSA03859_00-MWARRIOR5SIEEPS5","US":"UP2660-PPSA03858_00-MWARRIOR5SIEAPS5"},"psLabel":"PS5","altTitles":[],"year":2021,"tags":["simulation","fps","action","co-op","2021"],"art":"33d11250c669e8c755c12678d1ef401e70e1c4a5/header.jpg"},{"title":"Medieval Dynasty","steamAppId":"1129580","stores":["steam","ps","xbox"],"xboxBigId":"9PDDP6ML6XHF","xboxTitle":"Medieval Dynasty","psRegionProductIds":{"IN":"EP3550-PPSA07933_00-MEDIEVALDYNPS5EU","US":"UP3696-PPSA07934_00-MEDIEVALDYNPS5NA"},"psLabel":"PS5","altTitles":[],"year":2021,"tags":["multiplayer","survival","2021"],"art":"header.jpg"},{"title":"Minecraft Dungeons","steamAppId":"1672970","stores":["steam","ps","xbox"],"xboxBigId":"9N8NJ74FZTG9","xboxTitle":"Minecraft Dungeons","psRegionProductIds":{"IN":"EP4433-CUSA18797_00-DUNGEONSPS400000","US":"UP4433-CUSA18779_00-DUNGEONSPS400000"},"psLabel":"PS4","altTitles":[],"year":2021,"tags":["adventure","rpg","action","2021"],"art":"header.jpg"},{"title":"Psychonauts 2","steamAppId":"607080","stores":["steam","ps","xbox"],"xboxBigId":"9NBR2VXT87SJ","xboxTitle":"Psychonauts 2","psRegionProductIds":{"IN":"EP6311-CUSA27146_00-PSYCHONAUTS2SIEE","US":"UP6312-CUSA27145_00-PSYCHONAUTS2SIEA"},"psLabel":"PS4","altTitles":[],"year":2021,"tags":["story-rich","singleplayer","2021"],"art":"header.jpg"},{"title":"Battlefield 4","steamAppId":"1238860","stores":["steam","ps","xbox"],"xboxBigId":"BP15SF17LH13","xboxTitle":"Battlefield 4","psRegionProductIds":{"IN":"EP0006-CUSA00049_00-BATTLEFIELD40000","US":"UP0006-CUSA00110_00-BATTLEFIELD40000"},"psLabel":"PS4","altTitles":["Battlefield 4™"],"year":2020,"tags":["multiplayer","fps","singleplayer","shooter","2020"],"art":"header.jpg"},{"title":"DOOM 64","steamAppId":"1148590","stores":["steam","ps","xbox"],"xboxBigId":"9MXND4PQLK3W","xboxTitle":"DOOM 64","psRegionProductIds":{"IN":"EP1003-CUSA16296_00-DOOM64X199700000","US":"UP1003-CUSA16287_00-DOOM64X199700000"},"psLabel":"PS4","altTitles":[],"year":2020,"tags":["action","fps","2020"],"art":"header.jpg"},{"title":"Fallout 76","steamAppId":"1151340","stores":["steam","ps","xbox"],"xboxBigId":"BS6WJ2L56B10","xboxTitle":"Fallout 76","psRegionProductIds":{"IN":"EP1003-PPSA30933_00-PROJECTSYMES0000","US":"UP1003-PPSA30932_00-PROJECTSYMES0000"},"psLabel":"PS5","altTitles":["Fallout 76 PS4 & PS5"],"year":2020,"tags":["open-world","multiplayer","rpg","2020"],"art":"3af8a3ccfb301d46baf5a3b6e0c59c4380bf55b9/header.jpg"},{"title":"Need for Speed Heat","steamAppId":"1222680","stores":["steam","ps","xbox"],"xboxBigId":"BRZZLBF5T245","xboxTitle":"Need for Speed™ Heat","psRegionProductIds":{"IN":"EP0006-CUSA15090_00-NEEDFORSPEED2020","US":"UP0006-CUSA15081_00-NEEDFORSPEED2020"},"psLabel":"PS4","altTitles":["Need for Speed™ Heat"],"year":2020,"tags":["casual","multiplayer","open-world","singleplayer","2020"],"art":"header.jpg"},{"title":"ASTRONEER","steamAppId":"361420","stores":["steam","ps","xbox"],"xboxBigId":"9NBLGGH43KZB","xboxTitle":"ASTRONEER","psRegionProductIds":{"IN":"EP2330-PPSA27623_00-ASTRONEER0000000","US":"UP2467-PPSA27622_00-ASTRONEER0000000"},"psLabel":"PS5","altTitles":[],"year":2019,"tags":["multiplayer","open-world","survival","2019"],"art":"1c44099d86c824a6fd1098a4215097878d68664e/header.jpg"},{"title":"Anno 1800","steamAppId":"916440","stores":["steam","ps","xbox"],"xboxBigId":"9PHKWCSZ0SQJ","xboxTitle":"Anno 1800","psRegionProductIds":{"IN":"EP0001-PPSA04719_00-ANNO1800PS000000","US":"UP0001-PPSA04716_00-ANNO1800PS000000"},"psLabel":"PS5","altTitles":[],"year":2019,"tags":["strategy","simulation","multiplayer","2019"],"art":"5700506bb522c60ca89754d3d887833d52debd65/header.jpg"},{"title":"Cooking Simulator","steamAppId":"641320","stores":["steam","ps","xbox"],"xboxBigId":"9N3DKKRHSJBT","xboxTitle":"Cooking Simulator","psRegionProductIds":{"IN":"EP5703-CUSA20218_00-001AP2020COOKING","US":"UP5522-CUSA28608_00-4983824635911138"},"psLabel":"PS4","altTitles":[],"year":2019,"tags":["simulation","singleplayer","2019"],"art":"8e52427e8dfcfcd7f407fe1a82b19b2f46cd7ff7/header.jpg"},{"title":"Descenders","steamAppId":"681280","stores":["steam","ps","xbox"],"xboxBigId":"C37XBX7DCBZ0","xboxTitle":"Descenders","psRegionProductIds":{"IN":"EP3999-CUSA10465_00-DESCENDERSGAMEEE","US":"UP4256-CUSA10441_00-DESCENDERSUSPS4V"},"psLabel":"PS4","altTitles":[],"year":2019,"tags":["casual","action","2019"],"art":"header.jpg"},{"title":"Disco Elysium - The Final Cut","steamAppId":"632470","stores":["steam","ps","xbox"],"xboxBigId":"9NTRS771L8HL","xboxTitle":"Disco Elysium - The Final Cut","psRegionProductIds":{"IN":"EP6757-PPSA03329_00-0902745586622586","US":"UP6758-PPSA03268_00-6401393671841114"},"psLabel":"PS5","altTitles":[],"year":2019,"tags":["rpg","story-rich","2019"],"art":"816ea59d6d8ac525f79a07c3a7afa94eddb3437c/header.jpg"},{"title":"Far Cry New Dawn","steamAppId":"939960","stores":["steam","ps","xbox"],"xboxBigId":"C1DDW4PRF6K5","xboxTitle":"Far Cry® New Dawn","psRegionProductIds":{"IN":"EP0001-CUSA13885_00-FARCRYBOWMORE000","US":"UP0001-CUSA13917_00-FARCRYBOWMORE000"},"psLabel":"PS4","altTitles":["Far Cry® New Dawn"],"year":2019,"tags":["open-world","fps","action","multiplayer","co-op","2019"],"art":"header.jpg"},{"title":"Ni no Kuni Wrath of the White Witch Remastered","steamAppId":"798460","stores":["steam","ps","xbox"],"xboxBigId":"9P7SL78VHVMF","xboxTitle":"Ni no Kuni Wrath of the White Witch™ Remastered","psRegionProductIds":{"IN":"EP0700-CUSA13079_00-NINOKUNIWOTWW000","US":"UP0700-CUSA14156_00-NINOKUNIWOTWW000"},"psLabel":"PS4","altTitles":["Ni no Kuni: Wrath of the White Witch Remastered","Ni no Kuni: Wrath of the White Witch™ Remastered"],"year":2019,"tags":["rpg","adventure","action","2019"],"art":"header.jpg"},{"title":"RAGE 2","steamAppId":"548570","stores":["steam","ps","xbox"],"xboxBigId":"C2DCJ95ZXBMS","xboxTitle":"RAGE 2","psRegionProductIds":{"IN":"EP1003-CUSA10300_00-RAGE02FULLGAME00","US":"UP1003-CUSA10339_00-RAGE02FULLGAME00"},"psLabel":"PS4","altTitles":[],"year":2019,"tags":["action","fps","open-world","2019"],"art":"header.jpg"},{"title":"Spyro Reignited Trilogy","steamAppId":"996580","stores":["steam","ps","xbox"],"xboxBigId":"BWHFZNSL0PB5","xboxTitle":"Spyro™ Reignited Trilogy","psRegionProductIds":{"IN":"EP0002-CUSA12085_00-SPYROTRILOGY0001","US":"UP0002-CUSA12125_00-SPYROTRILOGY0001"},"psLabel":"PS4","altTitles":["Spyro™ Reignited Trilogy"],"year":2019,"tags":["adventure","2019"],"art":"header.jpg"},{"title":"Trailmakers","steamAppId":"585420","stores":["steam","ps","xbox"],"xboxBigId":"9NSFGM8J6MBJ","xboxTitle":"Trailmakers","psRegionProductIds":{"IN":"EP3585-PPSA08379_00-PS5TRAILMAKESIEE","US":"UP3731-PPSA08380_00-PS5TRAILMAKESIEA"},"psLabel":"PS5","altTitles":[],"year":2019,"tags":["action","action-adventure","2019"],"art":"007e3884b218b63a0fdcd10a278bd07e179b4db1/header.jpg"},{"title":"Among Us","steamAppId":"945360","stores":["steam","ps","xbox"],"xboxBigId":"9NG07QJNK38J","xboxTitle":"Among Us","psRegionProductIds":{"IN":"EP7028-PPSA03596_00-AMONGUS5SIEE0001","US":"UP7032-PPSA03595_00-AMONGUS5SIEA0001"},"psLabel":"PS5","altTitles":[],"year":2018,"tags":["multiplayer","survival","2018"],"art":"d611f3f87743b5121532023b1d3ee2dd0e96e772/header.jpg"},{"title":"DayZ","steamAppId":"221100","stores":["steam","ps","xbox"],"xboxBigId":"BSR9NLHVF1KL","xboxTitle":"DayZ","psRegionProductIds":{"IN":"EP2601-CUSA05645_00-DAYZ000000000001","US":"UP2739-CUSA15510_00-DAYZ000000000001"},"psLabel":"PS4","altTitles":[],"year":2018,"tags":["survival","open-world","multiplayer","2018"],"art":"header.jpg"},{"title":"House Flipper","steamAppId":"613100","stores":["steam","ps","xbox"],"xboxBigId":"9NBFGKQLMV33","xboxTitle":"House Flipper","psRegionProductIds":{"IN":"EP5347-CUSA23089_00-HOUSEFLIPPER00EU","US":"UP5167-CUSA23090_00-HOUSEFLIPPER00US"},"psLabel":"PS4","altTitles":[],"year":2018,"tags":["simulation","singleplayer","multiplayer","2018"],"art":"6cee40fe293f0bab47534e78bcda64487902efc1/header.jpg"},{"title":"Kingdom Two Crowns","steamAppId":"701160","stores":["steam","ps","xbox"],"xboxBigId":"BWT2GPVWCH2F","xboxTitle":"Kingdom Two Crowns","psRegionProductIds":{"IN":"EP2187-CUSA13501_00-KINGDOMTWOCROWNS","US":"UP2320-CUSA13597_00-KINGDOMTWOCROWNS"},"psLabel":"PS4","altTitles":[],"year":2018,"tags":["2018"],"art":"d72cfd4ce3ae1d24e54bf05d6255d56b6e20d5b5/header.jpg"},{"title":"The Crew 2","steamAppId":"646910","stores":["steam","ps","xbox"],"xboxBigId":"BV05F8VT7JJ4","xboxTitle":"The Crew® 2","psRegionProductIds":{"IN":"EP0001-CUSA08609_00-THECREW2SCEE0000","US":"UP0001-CUSA08600_00-THECREW2SCEA0000"},"psLabel":"PS4","altTitles":["The Crew® 2","The Crew® 2 Standard Edition"],"year":2018,"tags":["casual","open-world","multiplayer","2018"],"art":"header.jpg"},{"title":"Gang Beasts","steamAppId":"285900","stores":["steam","ps","xbox"],"xboxBigId":"BPQZT43FWD49","xboxTitle":"Gang Beasts","psRegionProductIds":{"IN":"EP2154-CUSA04865_00-GANGBEASTSPS04EU","US":"UP2154-CUSA04794_00-GANGBEASTSPS04NA"},"psLabel":"PS4","altTitles":[],"year":2017,"tags":["multiplayer","co-op","action","2017"],"art":"header.jpg"},{"title":"Prey","steamAppId":"480490","stores":["steam","ps","xbox"],"xboxBigId":"BQMVWCMB8P59","xboxTitle":"Prey","psRegionProductIds":{"IN":"EP1003-CUSA06559_00-PREYPS4FULLGAME1","US":"UP1003-CUSA04493_00-PREYPS4FULLGAME1"},"psLabel":"PS4","altTitles":[],"year":2017,"tags":["sci-fi","singleplayer","horror","2017"],"art":"9ed715575a2205350e937e5e6d25b3e8a494605e/header.jpg"},{"title":"The Elder Scrolls Online","steamAppId":"306130","stores":["steam","ps","xbox"],"xboxBigId":"BRKX5CRMRTC2","xboxTitle":"The Elder Scrolls Online: Standard Edition","psRegionProductIds":{"IN":"EP1003-PPSA02018_00-OSPREYGAMECLIENT","US":"UP1003-PPSA02017_00-OSPREYGAMECLIENT"},"psLabel":"PS5","altTitles":["The Elder Scrolls Online (PS5)"],"year":2017,"tags":["rpg","open-world","fantasy","adventure","2017"],"art":"786e3fad22ed71dd78ad2f2ae7e41daa62ba2904/header.jpg"},{"title":"The Evil Within 2","steamAppId":"601430","stores":["steam","ps","xbox"],"xboxBigId":"C40860J5R2MP","xboxTitle":"The Evil Within® 2","psRegionProductIds":{"IN":"EP1003-CUSA08975_00-PRJGDN0000000000","US":"UP1003-CUSA06166_00-PRJGDN0000000000"},"psLabel":"PS4","altTitles":[],"year":2017,"tags":["horror","story-rich","open-world","2017"],"art":"header.jpg"},{"title":"The Long Dark","steamAppId":"305620","stores":["steam","ps","xbox"],"xboxBigId":"C41ZDFQ82M1G","xboxTitle":"The Long Dark","psRegionProductIds":{"IN":"EP2845-PPSA30659_00-TLDRKFULLGAMEPS5","US":"UP2982-PPSA30658_00-TLDRKFULLGAMEPS5"},"psLabel":"PS5","altTitles":["The Long Dark PS4 & PS5"],"year":2017,"tags":["survival","open-world","atmospheric","2017"],"art":"6c82ea1073946b0e83974a0ae6bd9d29d93911f9/header.jpg"},{"title":"DOOM","steamAppId":"379720","stores":["steam","ps","xbox"],"xboxBigId":"C3QH42WRGM3R","xboxTitle":"DOOM","psRegionProductIds":{"IN":"EP1003-CUSA02092_00-DOOMEUROPEROWSKU","US":"UP1003-CUSA02085_00-DOOMNORTHAMERICA"},"psLabel":"PS4","altTitles":[],"year":2016,"tags":["fps","action","shooter","2016"],"art":"header.jpg"},{"title":"Dead by Daylight","steamAppId":"381210","stores":["steam","ps","xbox"],"xboxBigId":"C0N22P73QZ60","xboxTitle":"Dead by Daylight","psRegionProductIds":{"IN":"EP3367-PPSA02049_00-DEADBYDAYLIGHT00","US":"UP3509-PPSA02048_00-DEADBYDAYLIGHT00"},"psLabel":"PS5","altTitles":["Dead by Daylight PS4® & PS5®"],"year":2016,"tags":["horror","multiplayer","2016"],"art":"header.jpg"},{"title":"Dishonored 2","steamAppId":"403640","stores":["steam","ps","xbox"],"xboxBigId":"BSZM480TSWGP","xboxTitle":"Dishonored 2","psRegionProductIds":{"IN":"EP1003-CUSA03604_00-DISHONOREDTWOPS4","US":"UP1003-CUSA03642_00-DISHONORED2NAMER"},"psLabel":"PS4","altTitles":[],"year":2016,"tags":["first-person","action","singleplayer","2016"],"art":"header.jpg"},{"title":"Far Cry Primal","steamAppId":"371660","stores":["steam","ps","xbox"],"xboxBigId":"BV6BRSLFJW3W","xboxTitle":"FAR CRY PRIMAL","psRegionProductIds":{"IN":"EP0001-CUSA03309_00-PRIMALGAME000001","US":"UP0001-CUSA03352_00-PRIMALGAME000001"},"psLabel":"PS4","altTitles":["Far Cry® Primal"],"year":2016,"tags":["open-world","survival","action","adventure","2016"],"art":"header.jpg"},{"title":"Human Fall Flat","steamAppId":"477160","stores":["steam","ps","xbox"],"xboxBigId":"BSMZH25V6V46","xboxTitle":"Human Fall Flat","psRegionProductIds":{"IN":"EP4395-PPSA02429_00-HFFGAME000000PS5","US":"UP4395-PPSA02431_00-HFFGAME000000PS5"},"psLabel":"PS5","altTitles":["Human: Fall Flat PS4 & PS5"],"year":2016,"tags":["co-op","multiplayer","2016"],"art":"9258286b309480a3ce438c07cb51fadf3ea2f1d1/header_alt_assets_27.jpg"},{"title":"INSIDE","steamAppId":"304430","stores":["steam","ps","xbox"],"xboxBigId":"C17GQF31D617","xboxTitle":"INSIDE","psRegionProductIds":{"IN":"EP2054-CUSA02754_00-INSIDE0000000000","US":"UP2054-CUSA05297_00-INSIDE0000000000"},"psLabel":"PS4","altTitles":[],"year":2016,"tags":["atmospheric","horror","2016"],"art":"header.jpg"},{"title":"Stardew Valley","steamAppId":"413150","stores":["steam","ps","xbox"],"xboxBigId":"C3D891Z6TNQM","xboxTitle":"Stardew Valley","psRegionProductIds":{"IN":"EP2319-CUSA26625_00-2010147637670638","US":"UP2456-CUSA06840_00-STARDEW00000SIEA"},"psLabel":"PS4","altTitles":[],"year":2016,"tags":["multiplayer","2016"],"art":"header.jpg"},{"title":"The Elder Scrolls V: Skyrim Special Edition","steamAppId":"489830","stores":["steam","ps","xbox"],"xboxBigId":"BQ1W1T1FC14W","xboxTitle":"The Elder Scrolls V: Skyrim Special Edition","psRegionProductIds":{"IN":"EP1003-PPSA03747_00-TESVSKYRIM000000","US":"UP1003-PPSA03746_00-TESVSKYRIM000000"},"psLabel":"PS5","altTitles":["The Elder Scrolls V: Skyrim Special Edition - PS5 & PS4"],"year":2016,"tags":["open-world","rpg","fantasy","adventure","singleplayer","2016"],"art":"header.jpg"},{"title":"Elite Dangerous","steamAppId":"359320","stores":["steam","ps","xbox"],"xboxBigId":"C3LW50BQJ878","xboxTitle":"Elite Dangerous Standard Edition","psRegionProductIds":{"IN":"EP2377-CUSA05308_00-EDBASEGAME000000","US":"UP2514-CUSA06362_00-EDBASEGAME000000"},"psLabel":"PS4","altTitles":[],"year":2015,"tags":["open-world","sci-fi","2015"],"art":"header.jpg"},{"title":"Child of Light","steamAppId":"256290","stores":["steam","ps","xbox"],"xboxBigId":"BQ9Q620NC614","xboxTitle":"Child of Light","psRegionProductIds":{"IN":"EP0001-CUSA00074_00-CHILDOFLIGHT0001","US":"UP0001-CUSA00339_00-CHILDOFLIGHT0001"},"psLabel":"PS4","altTitles":["Child of Light™"],"year":2014,"tags":["rpg","fantasy","2014"],"art":"header.jpg"},{"title":"Far Cry 4","steamAppId":"298110","stores":["steam","ps","xbox"],"xboxBigId":"C0KJ40T9QD86","xboxTitle":"Far Cry® 4","psRegionProductIds":{"IN":"EP0001-CUSA00462_00-FC4GAMEPS4000001","US":"UP0001-CUSA00496_00-FC4GAMEPS4000001"},"psLabel":"PS4","altTitles":["Far Cry® 4  "],"year":2014,"tags":["open-world","action","fps","co-op","multiplayer","2014"],"art":"731cff7e53820cb83436f93bfa86e493f6a0af45/header.jpg"},{"title":"The Evil Within","steamAppId":"268050","stores":["steam","ps","xbox"],"xboxBigId":"C2M8HBNVPT1T","xboxTitle":"The Evil Within","psRegionProductIds":{"IN":"EP1003-CUSA00375_00-THEEVILWITHINROW","US":"UP1003-CUSA00203_00-THEEVILWITHINENG"},"psLabel":"PS4","altTitles":[],"year":2014,"tags":["horror","atmospheric","2014"],"art":"header.jpg"},{"title":"Rayman Legends","steamAppId":"242550","stores":["steam","ps","xbox"],"xboxBigId":"C26K4DVGR45B","xboxTitle":"Rayman Legends","psRegionProductIds":{"IN":"EP0001-CUSA00031_00-RAYMANLEGENDS001","US":"UP0001-CUSA00069_00-RAYMANLEGENDS001"},"psLabel":"PS4","altTitles":["Rayman® Legends "],"year":2013,"tags":["adventure","action","2d","2013"],"art":"baa48d04ecc914d5f193550c640c8450ddf67065/header.jpg"},{"title":"Shadowrun Returns","steamAppId":"234650","stores":["steam","ps","xbox"],"xboxBigId":"9N6PHQ93Z451","xboxTitle":"Shadowrun Returns","psRegionProductIds":{"IN":"EP4139-PPSA04120_00-SHADOWRUNRETEU01","US":"UP4139-PPSA04121_00-SHADOWRUNRETNA01"},"psLabel":"PS5","altTitles":[],"year":2013,"tags":["rpg","sci-fi","2013"],"art":"header.jpg"},{"title":"DOOM 3","steamAppId":"208200","stores":["steam","ps","xbox"],"xboxBigId":"9NSL68D814GC","xboxTitle":"DOOM 3","psRegionProductIds":{"IN":"EP1003-CUSA16295_00-DOOM030000000000","US":"UP1003-CUSA16286_00-DOOM030000000000"},"psLabel":"PS4","altTitles":[],"year":2012,"tags":["fps","horror","action","shooter","2012"],"art":"header.jpg"},{"title":"LIMBO","steamAppId":"48000","stores":["steam","ps","xbox"],"xboxBigId":"BTQMHK78ZPF9","xboxTitle":"LIMBO","psRegionProductIds":{"IN":"EP2054-CUSA01369_00-PLAYDEADD11LIMBO","US":"UP2054-CUSA01664_00-PLAYDEADD11LIMBO"},"psLabel":"PS4","altTitles":[],"year":2011,"tags":["indie","2011"],"art":"header.jpg"},{"title":"Denshattack!","steamAppId":"2524850","stores":["steam","xbox"],"xboxBigId":"9N18L56XHK8Z","xboxTitle":"Denshattack!","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["arcade","2026"],"art":"9e82089d034705eaa84ecb130d04ed1084ce574c/header.jpg"},{"title":"Gears of War: E-Day","steamAppId":"3010850","stores":["steam","xbox"],"xboxBigId":"9N4PT8HGCDHQ","xboxTitle":"Gears of War: E-Day","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["action","shooter","2026"],"art":"1abb0c5ef76c14f463dd6e3964adb64f984237d2/header.jpg"},{"title":"Halo: Campaign Evolved","steamAppId":"2806050","stores":["steam","xbox"],"xboxBigId":"9N6J4RNFPKKL","xboxTitle":"Halo: Campaign Evolved - Standard Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["fps","action","co-op","singleplayer","sci-fi","2026"],"art":"30d8542d35d7919b34e5f5dbe955d04c3f99e6da/header.jpg"},{"title":"Hela: of Mice & Magic","steamAppId":"3161310","stores":["steam","xbox"],"xboxBigId":"9NMBDPRKK1XF","xboxTitle":"Hela: of Mice & Magic","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["adventure","co-op","2026"],"art":"868b1938e4540924707c8db978d494322757e28d/header.jpg"},{"title":"REPLACED","steamAppId":"1663850","stores":["steam","xbox"],"xboxBigId":"9NV3L234VGXD","xboxTitle":"REPLACED","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["2026"],"art":"9079d7a26c8720ed0616f1bd7f912ccc22a535d4/header.jpg"},{"title":"RuneScape: Dragonwilds","steamAppId":"1374490","stores":["steam","xbox"],"xboxBigId":"9P402RWR63H4","xboxTitle":"RuneScape: Dragonwilds","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["open-world","survival","multiplayer","co-op","2026"],"art":"247639e2b2512f68a0f9b456145b1dd89020f5f4/header_alt_assets_5.jpg"},{"title":"Shift At Midnight","steamAppId":"3722330","stores":["steam","xbox"],"xboxBigId":"9N0WDPMXNHWN","xboxTitle":"Shift At Midnight","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["horror","multiplayer","co-op","2026"],"art":"49ecbe3893d5369ffedb17dc3d14a47d702f883a/header_alt_assets_2.jpg"},{"title":"TerraTech Legion","steamAppId":"3596700","stores":["steam","xbox"],"xboxBigId":"9NG66K0Z31LH","xboxTitle":"TerraTech Legion","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["2026"],"art":"1478a3b3ffb23c415b31c1323dc2079df1ce6e9f/header.jpg"},{"title":"Battlefield 6","steamAppId":"2807960","stores":["steam","xbox"],"xboxBigId":"9P2FF14JZLL3","xboxTitle":"Battlefield™ 6","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["multiplayer","fps","singleplayer","shooter","2025"],"art":"c12d12ce3c7d217398d3fcad77427bfc9d57c570/header.jpg"},{"title":"Dune: Awakening","steamAppId":"1172710","stores":["steam","xbox"],"xboxBigId":"9PJ6FV3130QZ","xboxTitle":"Dune: Awakening","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["survival","story-rich","2025"],"art":"c74fb3793fe59a5f11f71aeb3776c20875c8f1a5/header.jpg"},{"title":"ROUTINE","steamAppId":"606160","stores":["steam","xbox"],"xboxBigId":"9PCJT6TLCGGV","xboxTitle":"ROUTINE","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["sci-fi","singleplayer","atmospheric","2025"],"art":"ebdc630cc5e78005f5912721bca3a70bdc620a7e/header.jpg"},{"title":"RV There Yet?","steamAppId":"3949040","stores":["steam","xbox"],"xboxBigId":"9MW79BJVF3QX","xboxTitle":"RV There Yet?","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["multiplayer","co-op","adventure","2025"],"art":"cae24b4ed7f4531be51f0d63f785b7d253f92dc3/header.jpg"},{"title":"Soulstone Survivors","steamAppId":"2066020","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"HB1034-PPSA27121_00-0602044320444798","US":"HB1034-PPSA27121_00-0602044320444798"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["2025"],"art":"f9f5721461d7fed1c0ac6f406840e0899500acb3/header.jpg"},{"title":"Supermarket Simulator","steamAppId":"2670630","stores":["steam","xbox"],"xboxBigId":"9NR0GCBSLDW4","xboxTitle":"Supermarket Simulator","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["simulation","multiplayer","singleplayer","2025"],"art":"267eef055b0e5d45cb1c874f816a31dded4bb88e/header.jpg"},{"title":"Assassin's Creed Mirage","steamAppId":"3035570","stores":["steam","xbox"],"xboxBigId":"9NZCJF5VF1NV","xboxTitle":"Assassin’s Creed® Mirage","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["action-adventure","open-world","2024"],"art":"header.jpg"},{"title":"Avatar: Frontiers of Pandora","steamAppId":"2840770","stores":["steam","xbox"],"xboxBigId":"9N9QJG4S82B5","xboxTitle":"Avatar: Frontiers of Pandora™","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["open-world","adventure","action","multiplayer","2024"],"art":"27aa6d8f9c3f11dc93a557164d30a9ba08a7c46a/header.jpg"},{"title":"Buckshot Roulette","steamAppId":"2835570","stores":["steam","xbox"],"xboxBigId":"9P5B8CPQ9S7F","xboxTitle":"Buckshot Roulette","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["multiplayer","horror","first-person","2024"],"art":"header.jpg"},{"title":"Dragon Age: The Veilguard","steamAppId":"1845910","stores":["steam","xbox"],"xboxBigId":"BSDX4FNNC0DK","xboxTitle":"Dragon Age™: The Veilguard","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["fantasy","singleplayer","rpg","2024"],"art":"header.jpg"},{"title":"Horizon Zero Dawn Remastered","steamAppId":"2561580","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP9000-PPSA13427_00-HORIZONREMASTER1","US":"UP9000-PPSA13428_00-HORIZONREMASTER1"},"psLabel":"PS5","altTitles":["Horizon Zero Dawn™ Remastered"],"year":2024,"tags":["open-world","action-adventure","2024"],"art":"header.jpg"},{"title":"Little Kitty, Big City","steamAppId":"1177980","stores":["steam","xbox"],"xboxBigId":"9NF5S7MLM8XT","xboxTitle":"Little Kitty, Big City","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["2024"],"art":"c6f401a25f3c49c72adbb8936013648a51935c4b/header.jpg"},{"title":"Microsoft Flight Simulator 2024","steamAppId":"2537590","stores":["steam","xbox"],"xboxBigId":"9P2VGCTBMM52","xboxTitle":"Microsoft Flight Simulator 2024 - Standard Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["simulation","multiplayer","2024"],"art":"header.jpg"},{"title":"V Rising","steamAppId":"1604030","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0775-PPSA16262_00-0000000000000001","US":"UP0779-PPSA16263_00-0000000000000001"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["survival","open-world","multiplayer","2024"],"art":"be49834ab147ad22ba17005fb847c93917d18b97/header.jpg"},{"title":"ARK: Survival Ascended","steamAppId":"2399830","stores":["steam","xbox"],"xboxBigId":"9P33VJGVPHVP","xboxTitle":"ARK: Survival Ascended","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["survival","open-world","multiplayer","2023"],"art":"d934813ca531af0fce69fe36bc972f1c90d1aa19/header.jpg"},{"title":"Blasphemous 2","steamAppId":"2114740","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4064-PPSA13579_00-BLASPHEMOUS20000","US":"UP4064-PPSA13580_00-BLASPHEMOUS20000"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["fantasy","platformer","2023"],"art":"f159b10bb670fabbe0a4a1837b16547f9f9f6a78/header.jpg"},{"title":"Hi-Fi RUSH","steamAppId":"1817230","stores":["steam","xbox"],"xboxBigId":"9NFTC552K3GJ","xboxTitle":"Hi-Fi RUSH","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["action","singleplayer","2023"],"art":"header.jpg"},{"title":"OCTOPATH TRAVELER II","steamAppId":"1971650","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0082-PPSA09809_00-OCTOPATH2PS5E000","US":"UP0082-PPSA09797_00-OCTOPATH2PS5N000"},"psLabel":"PS5","altTitles":["OCTOPATH TRAVELER II PS4＆PS5"],"year":2023,"tags":["rpg","2023"],"art":"header.jpg"},{"title":"REMNANT II","steamAppId":"1282100","stores":["steam","xbox"],"xboxBigId":"9P9278ZMGQLJ","xboxTitle":"Remnant II® - Standard Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["co-op","action","adventure","2023"],"art":"header.jpg"},{"title":"Redfall","steamAppId":"1294810","stores":["steam","xbox"],"xboxBigId":"9P8JRMWRQP4H","xboxTitle":"Redfall","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["open-world","co-op","fps","action","action-adventure","2023"],"art":"header.jpg"},{"title":"Returnal","steamAppId":"1649240","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP9000-PPSA01285_00-RETURNALGAME0001","US":"UP9000-PPSA01284_00-RETURNALGAME0001"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["action","singleplayer","2023"],"art":"header.jpg"},{"title":"Sifu","steamAppId":"2138710","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2566-PPSA03001_00-4693207696815642","US":"UP2703-PPSA05132_00-4856299050197748"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["action","2023"],"art":"header.jpg"},{"title":"Tom Clancy’s The Division 2","steamAppId":"2221490","stores":["steam","xbox"],"xboxBigId":"BVQ3V30ZXVT5","xboxTitle":"Tom Clancy’s The Division 2","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["open-world","multiplayer","singleplayer","2023"],"art":"435c1429d764a6a05a0dd3564f3d23c469656338/header_alt_assets_14.jpg"},{"title":"Warhammer 40,000: Rogue Trader","steamAppId":"2186680","stores":["steam","xbox"],"xboxBigId":"9P30BFHZ1BKN","xboxTitle":"Warhammer 40,000: Rogue Trader","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["rpg","2023"],"art":"c7b0bd6f233f6c03fa68eee2fd1108a183329230/header.jpg"},{"title":"A Plague Tale: Requiem","steamAppId":"1182900","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4133-PPSA02785_00-APLAGUEOUTBURST0","US":"UP4133-PPSA05366_00-APLAGUEOUTBURST0"},"psLabel":"PS5","altTitles":[],"year":2022,"tags":["adventure","action","action-adventure","2022"],"art":"header.jpg"},{"title":"FINAL FANTASY VI","steamAppId":"1173820","stores":["steam","xbox"],"xboxBigId":"9N255K81XBD3","xboxTitle":"FINAL FANTASY VI","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2022,"tags":["rpg","2d","singleplayer","adventure","2022"],"art":"header.jpg"},{"title":"FINAL FANTASY VII REMAKE INTERGRADE","steamAppId":"1462040","stores":["steam","xbox"],"xboxBigId":"9NRQVQ7ZRM7Z","xboxTitle":"FINAL FANTASY VII REMAKE INTERGRADE","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2022,"tags":["rpg","singleplayer","action-adventure","2022"],"art":"67aebedbdfc261278fc5e3cd45b519212ac0555a/header.jpg"},{"title":"Ghostwire: Tokyo","steamAppId":"1475810","stores":["steam","xbox"],"xboxBigId":"9PKP39CL0C8D","xboxTitle":"Ghostwire: Tokyo","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2022,"tags":["singleplayer","open-world","first-person","horror","2022"],"art":"header.jpg"},{"title":"PowerWash Simulator","steamAppId":"1290000","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0082-PPSA04988_00-0663121687499994","US":"UP0082-PPSA04987_00-3528315769842001"},"psLabel":"PS5","altTitles":[],"year":2022,"tags":["simulation","multiplayer","2022"],"art":"header.jpg"},{"title":"Raft","steamAppId":"648800","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP7540-PPSA23241_00-0438218401573452","US":"UP7540-PPSA23241_00-0438218401573452"},"psLabel":"PS5","altTitles":[],"year":2022,"tags":["survival","multiplayer","co-op","2022"],"art":"header.jpg"},{"title":"Warhammer 40,000: Darktide","steamAppId":"1361210","stores":["steam","xbox"],"xboxBigId":"9NT3WC6RKBVQ","xboxTitle":"Warhammer 40,000: Darktide","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2022,"tags":["co-op","fps","2022"],"art":"ac845891f8918f8e8aade533c5f26cd5d2e3cdf9/header_alt_assets_22.jpg"},{"title":"Days Gone","steamAppId":"1259420","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP9000-CUSA09175_00-DAYSGONECOMPLETE","US":"UP9000-CUSA08966_00-DAYSGONECOMPLETE"},"psLabel":"PS4","altTitles":["Days Gone™"],"year":2021,"tags":["open-world","singleplayer","survival","2021"],"art":"header.jpg"},{"title":"Escape Simulator","steamAppId":"1435790","stores":["steam","xbox"],"xboxBigId":"9NKBDN695GTT","xboxTitle":"Escape Simulator","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2021,"tags":["co-op","first-person","adventure","2021"],"art":"d151a5d01f3889e77631fd6a0a3ceb7802c791c3/header_alt_assets_22.jpg"},{"title":"FINAL FANTASY","steamAppId":"1173770","stores":["steam","xbox"],"xboxBigId":"9P20JCF7BV93","xboxTitle":"FINAL FANTASY","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2021,"tags":["rpg","2021"],"art":"header.jpg"},{"title":"FINAL FANTASY II","steamAppId":"1173780","stores":["steam","xbox"],"xboxBigId":"9P8S1MN4066K","xboxTitle":"FINAL FANTASY II","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2021,"tags":["rpg","2d","2021"],"art":"header.jpg"},{"title":"FINAL FANTASY III","steamAppId":"1173790","stores":["steam","xbox"],"xboxBigId":"9NWDPFPPK30V","xboxTitle":"FINAL FANTASY III","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2021,"tags":["rpg","singleplayer","2d","adventure","2021"],"art":"header.jpg"},{"title":"FINAL FANTASY IV","steamAppId":"1173800","stores":["steam","xbox"],"xboxBigId":"9N8C07SS8C9D","xboxTitle":"FINAL FANTASY IV","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2021,"tags":["rpg","2d","2021"],"art":"header.jpg"},{"title":"FINAL FANTASY V","steamAppId":"1173810","stores":["steam","xbox"],"xboxBigId":"9N9C8SV0S16W","xboxTitle":"FINAL FANTASY V","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2021,"tags":["rpg","singleplayer","2d","2021"],"art":"header.jpg"},{"title":"Little Nightmares II","steamAppId":"860510","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA02154_00-LITTLENIGHTS2000","US":"UP0700-PPSA02200_00-LITTLENIGHTS2000"},"psLabel":"PS5","altTitles":["Little Nightmares II PS4 & PS5"],"year":2021,"tags":["horror","adventure","singleplayer","2021"],"art":"header.jpg"},{"title":"SnowRunner","steamAppId":"1465360","stores":["steam","xbox"],"xboxBigId":"9PNRSC0J6DT8","xboxTitle":"SnowRunner","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2021,"tags":["simulation","multiplayer","adventure","2021"],"art":"header.jpg"},{"title":"Battlefield 1","steamAppId":"1238840","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0006-CUSA02387_00-BATTLEFIELD01000","US":"UP0006-CUSA02429_00-BATTLEFIELD01000"},"psLabel":"PS4","altTitles":["Battlefield™ 1"],"year":2020,"tags":["fps","multiplayer","singleplayer","2020"],"art":"header.jpg"},{"title":"Battlefield V","steamAppId":"1238810","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0006-CUSA08670_00-BATTLEFIELDV0000","US":"UP0006-CUSA08724_00-BATTLEFIELDV0000"},"psLabel":"PS4","altTitles":["Battlefield™ V"],"year":2020,"tags":["fps","multiplayer","singleplayer","shooter","2020"],"art":"header.jpg"},{"title":"Battletoads","steamAppId":"1244950","stores":["steam","xbox"],"xboxBigId":"9N7GCF5SGCXC","xboxTitle":"Battletoads","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["action","adventure","co-op","fighting","2020"],"art":"header.jpg"},{"title":"Burnout Paradise Remastered","steamAppId":"1238080","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0006-CUSA10851_00-STELLARPARADISE0","US":"UP0006-CUSA10866_00-STELLARPARADISE0"},"psLabel":"PS4","altTitles":["Burnout™ Paradise Remastered"],"year":2020,"tags":["casual","action","arcade","multiplayer","adventure","2020"],"art":"header.jpg"},{"title":"Crusader Kings III","steamAppId":"1158310","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4139-PPSA02308_00-TTL0000000000002","US":"UP4139-PPSA02307_00-TTL0000000000001"},"psLabel":"PS5","altTitles":[],"year":2020,"tags":["strategy","simulation","rpg","2020"],"art":"8a7e814d13f8e73c0d40471f585ece908f9be282/header.jpg"},{"title":"Dead Space 3","steamAppId":"1238060","stores":["steam","xbox"],"xboxBigId":"BP73LMGB1DFD","xboxTitle":"Dead Space™ 3","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["horror","action","co-op","sci-fi","2020"],"art":"header.jpg"},{"title":"Gears Tactics","steamAppId":"1184050","stores":["steam","xbox"],"xboxBigId":"9NN3HCKW5TPC","xboxTitle":"Gears Tactics","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["strategy","tactical","2020"],"art":"header.jpg"},{"title":"Mirror's Edge Catalyst","steamAppId":"1233570","stores":["steam","xbox"],"xboxBigId":"C48LBRJJCP2L","xboxTitle":"Mirror's Edge™ Catalyst","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["open-world","first-person","2020"],"art":"header.jpg"},{"title":"Need for Speed Hot Pursuit Remastered","steamAppId":"1328660","stores":["steam","xbox"],"xboxBigId":"9NMBJQ0265ZK","xboxTitle":"Need for Speed™ Hot Pursuit Remastered","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["casual","multiplayer","open-world","2020"],"art":"header.jpg"},{"title":"Ori and the Will of the Wisps","steamAppId":"1057090","stores":["steam","xbox"],"xboxBigId":"9N8CD0XZKLP4","xboxTitle":"Ori and the Will of the Wisps","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["platformer","singleplayer","2020"],"art":"header.jpg"},{"title":"Risk of Rain 2","steamAppId":"632360","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0290-PPSA06517_00-RISKOFRAIN2SIEE0","US":"UP0292-PPSA06516_00-RISKOFRAIN2SIEA0"},"psLabel":"PS5","altTitles":[],"year":2020,"tags":["multiplayer","co-op","2020"],"art":"header.jpg"},{"title":"STAR WARS: Squadrons","steamAppId":"1222730","stores":["steam","xbox"],"xboxBigId":"BV9CWVQWNS4P","xboxTitle":"STAR WARS™: Squadrons","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["multiplayer","singleplayer","2020"],"art":"header.jpg"},{"title":"A Plague Tale: Innocence","steamAppId":"752590","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4133-PPSA02387_00-APLAGUETALEGAME0","US":"UP4133-PPSA02388_00-APLAGUETALEGAME0"},"psLabel":"PS5","altTitles":[],"year":2019,"tags":["story-rich","adventure","2019"],"art":"header.jpg"},{"title":"Age of Empires II: Definitive Edition","steamAppId":"813780","stores":["steam","xbox"],"xboxBigId":"9N42SSSX2MTG","xboxTitle":"Age of Empires II: Definitive Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2019,"tags":["strategy","multiplayer","2019"],"art":"header.jpg"},{"title":"Assassin's Creed III Remastered","steamAppId":"911400","stores":["steam","xbox"],"xboxBigId":"BPMJ413V6BB2","xboxTitle":"Assassin's Creed® III Remastered","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2019,"tags":["action","adventure","open-world","2019"],"art":"header.jpg"},{"title":"Halo: The Master Chief Collection","steamAppId":"976730","stores":["steam","xbox"],"xboxBigId":"9MT8PTGVHX2P","xboxTitle":"Halo: The Master Chief Collection","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2019,"tags":["fps","multiplayer","story-rich","2019"],"art":"header.jpg"},{"title":"Mortal Kombat 11","steamAppId":"976310","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP1018-PPSA01619_00-00MORTALKOMBAT11","US":"UP1018-PPSA01617_00-00MORTALKOMBAT11"},"psLabel":"PS5","altTitles":[],"year":2019,"tags":["fighting","multiplayer","action","2019"],"art":"header.jpg"},{"title":"Slay the Spire","steamAppId":"646570","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP3717-CUSA15338_00-SLAYTHESPIREGAME","US":"UP3864-CUSA15289_00-SLAYTHESPIREGAME"},"psLabel":"PS4","altTitles":[],"year":2019,"tags":["2019"],"art":"header.jpg"},{"title":"Celeste","steamAppId":"504230","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2120-CUSA11235_00-CELESTEXXCELESTE","US":"UP2120-CUSA11302_00-CELESTEXXCELESTE"},"psLabel":"PS4","altTitles":[],"year":2018,"tags":["indie","2018"],"art":"header.jpg"},{"title":"DRAGON BALL FighterZ","steamAppId":"678950","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA09789_00-DBPROJECTZGOKU18","US":"UP0700-PPSA09790_00-DBPROJECTZGOKU18"},"psLabel":"PS5","altTitles":["DRAGON BALL FighterZ PS4 & PS5"],"year":2018,"tags":["fighting","action","multiplayer","2018"],"art":"header.jpg"},{"title":"Dead Cells","steamAppId":"588650","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP3862-PPSA15554_00-DEADCELLSPS5SIEE","US":"UP4016-PPSA15552_00-DEADCELLSPS5SIEA"},"psLabel":"PS5","altTitles":["Dead Cells (PS4® & PS5®)"],"year":2018,"tags":["adventure","platformer","2018"],"art":"header.jpg"},{"title":"Kingdom Come: Deliverance","steamAppId":"379430","stores":["steam","xbox"],"xboxBigId":"BNBWFH89FCF1","xboxTitle":"Kingdom Come: Deliverance","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2018,"tags":["rpg","open-world","singleplayer","2018"],"art":"43b72106345687f4a2bf94d5f98335e52c1cd598/header.jpg"},{"title":"Overcooked! 2","steamAppId":"728880","stores":["steam","xbox"],"xboxBigId":"BVJLKDG2TX8H","xboxTitle":"Overcooked! 2","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2018,"tags":["multiplayer","co-op","2018"],"art":"9305414f49b2f7aee7f7198dc507d6b66383fdd6/header.jpg"},{"title":"Strange Brigade","steamAppId":"312670","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4529-CUSA07905_00-STRANGE000000001","US":"UP4363-CUSA08335_00-STRANGE000000002"},"psLabel":"PS4","altTitles":[],"year":2018,"tags":["adventure","action","co-op","multiplayer","2018"],"art":"header.jpg"},{"title":"The Forest","steamAppId":"242760","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0238-CUSA12398_00-THEFOREST0000000","US":"UP0240-CUSA10518_00-THEFOREST0000000"},"psLabel":"PS4","altTitles":["THE FOREST"],"year":2018,"tags":["survival","horror","open-world","2018"],"art":"header.jpg"},{"title":"Assassin's Creed Origins","steamAppId":"582160","stores":["steam","xbox"],"xboxBigId":"BZGJRJC1FGF3","xboxTitle":"Assassin's Creed Origins","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["open-world","action-adventure","rpg","2017"],"art":"header.jpg"},{"title":"Cuphead","steamAppId":"268910","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP8254-CUSA20469_00-CUPHEAD000000000","US":"UP8062-CUSA20499_00-CUPHEAD000000000"},"psLabel":"PS4","altTitles":[],"year":2017,"tags":["co-op","2017"],"art":"header.jpg"},{"title":"Dishonored: Death of the Outsider","steamAppId":"614570","stores":["steam","xbox"],"xboxBigId":"C5F2XDQPPJKZ","xboxTitle":"Dishonored®: Death of the Outsider™","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["action","first-person","2017"],"art":"header.jpg"},{"title":"FOR HONOR","steamAppId":"304390","stores":["steam","xbox"],"xboxBigId":"9N3DWR830CVN","xboxTitle":"FOR HONOR - Standard Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["action","multiplayer","fighting","2017"],"art":"ce5963aba7ce4cbff9d0cc9e639320b501a9a559/header_alt_assets_15.jpg"},{"title":"Hellblade: Senua's Sacrifice","steamAppId":"414340","stores":["steam","xbox"],"xboxBigId":"C4Z7QM8FSXM2","xboxTitle":"Hellblade: Senua's Sacrifice","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["atmospheric","story-rich","2017"],"art":"header.jpg"},{"title":"Little Nightmares","steamAppId":"424840","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-CUSA05952_00-LITTLENIGHTMARES"},"psLabel":"PS4","altTitles":[],"year":2017,"tags":["horror","atmospheric","adventure","singleplayer","2017"],"art":"facf9a7a675c6d7f210d96d6b111caffe0386cd5/header.jpg"},{"title":"Resident Evil 7 Biohazard","steamAppId":"418370","stores":["steam","xbox"],"xboxBigId":"BVFDTJ1XF6CS","xboxTitle":"RESIDENT EVIL 7 biohazard","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["horror","first-person","singleplayer","2017"],"art":"header.jpg"},{"title":"South Park: The Fractured But Whole","steamAppId":"488790","stores":["steam","xbox"],"xboxBigId":"C4VLMWJWM7BG","xboxTitle":"South Park™: The Fractured but Whole™","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["rpg","2017"],"art":"header.jpg"},{"title":"What Remains of Edith Finch","steamAppId":"501300","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2333-PPSA06208_00-EFINCHPS5SIEE000","US":"UP2470-PPSA06207_00-EFINCHPS5SIEA000"},"psLabel":"PS5","altTitles":[],"year":2017,"tags":["story-rich","atmospheric","first-person","2017"],"art":"header.jpg"},{"title":"Wolfenstein II: The New Colossus","steamAppId":"612880","stores":["steam","xbox"],"xboxBigId":"C4LLMHFQ1BXQ","xboxTitle":"Wolfenstein® II: The New Colossus™","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["fps","action","singleplayer","2017"],"art":"header.jpg"},{"title":"theHunter: Call of the Wild","steamAppId":"518790","stores":["steam","xbox"],"xboxBigId":"BXBJQ1932138","xboxTitle":"theHunter: Call of the Wild™","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["open-world","multiplayer","2017"],"art":"2e88f554f349e6846f7c049926d273586a4a6851/header_alt_assets_12.jpg"},{"title":"Assassin’s Creed Chronicles: India","steamAppId":"359610","stores":["steam","xbox"],"xboxBigId":"BTMS1PXLQ6P6","xboxTitle":"Assassin's Creed® Chronicles: India","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2016,"tags":["action","adventure","2016"],"art":"header.jpg"},{"title":"Assassin’s Creed Chronicles: Russia","steamAppId":"359600","stores":["steam","xbox"],"xboxBigId":"BXQQQQ8HRBSF","xboxTitle":"Assassin's Creed® Chronicles: Russia","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2016,"tags":["action","adventure","2016"],"art":"header.jpg"},{"title":"Assassin's Creed Syndicate","steamAppId":"368500","stores":["steam","xbox"],"xboxBigId":"BXVQ8M4J9HNM","xboxTitle":"Assassin's Creed Syndicate","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2015,"tags":["open-world","action","2015"],"art":"header.jpg"},{"title":"Assassin’s Creed Chronicles: China","steamAppId":"354380","stores":["steam","xbox"],"xboxBigId":"BZQQ7HX8PZ05","xboxTitle":"Assassin's Creed® Chronicles: China","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2015,"tags":["action","2015"],"art":"e04e387c1b4222198786dbe10a92ed390b7724d1/header.jpg"},{"title":"Batman: Arkham Knight","steamAppId":"208650","stores":["steam","xbox"],"xboxBigId":"BSLX1RNXR6H7","xboxTitle":"Batman™: Arkham Knight","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2015,"tags":["action","open-world","singleplayer","2015"],"art":"header.jpg"},{"title":"METAL GEAR SOLID V: THE PHANTOM PAIN","steamAppId":"287700","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0101-CUSA01154_00-MAINGAME00000000","US":"UP0101-CUSA01140_00-MAINGAME00000000"},"psLabel":"PS4","altTitles":["Metal Gear Solid V: The Phantom Pain"],"year":2015,"tags":["open-world","action","story-rich","tactical","2015"],"art":"header.jpg"},{"title":"Resident Evil","steamAppId":"304240","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA01067_00-BHRHDPS400000001","US":"UP0102-CUSA01068_00-BHRHDPS400000001"},"psLabel":"PS4","altTitles":[],"year":2015,"tags":["horror","2015"],"art":"header.jpg"},{"title":"Undertale","steamAppId":"391540","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP3746-CUSA09415_00-CB00000000000084","US":"UP3893-CUSA08801_00-TFSHVCUTPS400084"},"psLabel":"PS4","altTitles":[],"year":2015,"tags":["story-rich","2015"],"art":"header.jpg"},{"title":"Assassin's Creed Unity","steamAppId":"289650","stores":["steam","xbox"],"xboxBigId":"BRQH27C9RGXS","xboxTitle":"Assassin's Creed Unity","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2014,"tags":["open-world","co-op","2014"],"art":"header.jpg"},{"title":"Fable Anniversary","steamAppId":"288470","stores":["steam","xbox"],"xboxBigId":"C2Q32JM0BPZL","xboxTitle":"Fable Anniversary","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2014,"tags":["rpg","open-world","fantasy","singleplayer","adventure","2014"],"art":"header.jpg"},{"title":"South Park: The Stick of Truth","steamAppId":"213670","stores":["steam","xbox"],"xboxBigId":"C0QDQ0KX4HDV","xboxTitle":"South Park™: The Stick of Truth ™","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2014,"tags":["rpg","adventure","2014"],"art":"header.jpg"},{"title":"The Binding of Isaac: Rebirth","steamAppId":"250900","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2103-CUSA01344_00-BINDINGOFISAACP4","US":"UP2103-CUSA00792_00-BINDINGOFISAACP4"},"psLabel":"PS4","altTitles":[],"year":2014,"tags":["indie","2014"],"art":"header.jpg"},{"title":"Wolfenstein: The New Order","steamAppId":"201810","stores":["steam","xbox"],"xboxBigId":"BT9FFLG51VVG","xboxTitle":"Wolfenstein: The New Order","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2014,"tags":["fps","action","shooter","singleplayer","2014"],"art":"header.jpg"},{"title":"Brutal Legend","steamAppId":"225260","stores":["steam","xbox"],"xboxBigId":"C5DZFZ6NC5SQ","xboxTitle":"Brütal Legend","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2013,"tags":["action","2013"],"art":"header.jpg"},{"title":"Dead Space 2","steamAppId":"47780","stores":["steam","xbox"],"xboxBigId":"C2PB7STLJGS0","xboxTitle":"Dead Space™ 2","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2011,"tags":["horror","shooter","survival","2011"],"art":"header.jpg"},{"title":"RAGE","steamAppId":"9200","stores":["steam","xbox"],"xboxBigId":"BR27BSZ2M3SR","xboxTitle":"RAGE","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2011,"tags":["fps","action","open-world","shooter","2011"],"art":"header.jpg"},{"title":"Terraria","steamAppId":"105600","stores":["steam","xbox"],"xboxBigId":"BTNPS60N3114","xboxTitle":"Terraria","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2011,"tags":["survival","multiplayer","2d","2011"],"art":"header.jpg"},{"title":"Fallout: New Vegas","steamAppId":"22380","stores":["steam","xbox"],"xboxBigId":"BX3JNK07Z6QK","xboxTitle":"Fallout: New Vegas","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2010,"tags":["open-world","rpg","singleplayer","2010"],"art":"header.jpg"},{"title":"Dragon Age: Origins","steamAppId":"17450","stores":["steam","xbox"],"xboxBigId":"BS9SX4Q6XJRF","xboxTitle":"Dragon Age: Origins","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2009,"tags":["rpg","fantasy","story-rich","singleplayer","2009"],"art":"header.jpg"},{"title":"Fallout 3","steamAppId":"22300","stores":["steam","xbox"],"xboxBigId":"C29HQ887KH4B","xboxTitle":"Fallout 3","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2008,"tags":["open-world","rpg","singleplayer","2008"],"art":"header.jpg"},{"title":"Psychonauts","steamAppId":"3830","stores":["steam","xbox"],"xboxBigId":"C5HHPG1TXDNG","xboxTitle":"Psychonauts","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2006,"tags":["adventure","singleplayer","action","2006"],"art":"header.jpg"},{"title":"Assassin’s Creed IV Black Flag","steamAppId":"242050","stores":["steam","xbox"],"xboxBigId":"BRKMHZX1RCF2","xboxTitle":"Assassin's Creed IV Black Flag","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":1970,"tags":["open-world","adventure","action","1970"],"art":"header.jpg"},{"title":"High On Life 2","steamAppId":"2069250","stores":["steam","ps","xbox"],"xboxBigId":"9NF6XPSBTTGB","xboxTitle":"High On Life 2","psRegionProductIds":{"IN":"UP3024-PPSA30094_00-0334583576730525","US":"UP3024-PPSA30094_00-0334583576730525"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["action-adventure","singleplayer","fps","2026"],"art":"14a0a45da992ca33d59eb318b5cb9598c070e1c1/header.jpg"},{"title":"Super Meat Boy 3D","steamAppId":"3288210","stores":["steam","ps","xbox"],"xboxBigId":"9NJ67TQQ51Z0","xboxTitle":"Super Meat Boy 3D","psRegionProductIds":{"IN":"EP0822-PPSA31162_00-SUPERMEATBOY3D05","US":"EP0822-PPSA31162_00-SUPERMEATBOY3D05"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["action","2026"],"art":"2e13226847bb546625411aed75e74471f6705b18/header.jpg"},{"title":"Avowed","steamAppId":"2457220","stores":["steam","ps","xbox"],"xboxBigId":"9MSVPJCHHRPR","xboxTitle":"Avowed Standard Edition","psRegionProductIds":{"IN":"UP6312-PPSA26136_00-0827146390058176","US":"UP6312-PPSA26136_00-0827146390058176"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["rpg","fantasy","singleplayer","first-person","2025"],"art":"header.jpg"},{"title":"MARVEL Cosmic Invasion","steamAppId":"2753970","stores":["steam","ps","xbox"],"xboxBigId":"9N79TQTZTQQ4","xboxTitle":"MARVEL Cosmic Invasion","psRegionProductIds":{"IN":"EP1470-PPSA29629_00-MARVELADOTEMUPS5","US":"EP1470-PPSA29629_00-MARVELADOTEMUPS5"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["arcade","co-op","2025"],"art":"84079d361d6ca4d1298066a5f5d2355de4be5d68/header_alt_assets_2.jpg"},{"title":"The Outer Worlds 2","steamAppId":"1449110","stores":["steam","ps","xbox"],"xboxBigId":"9P8RMKXRML7D","xboxTitle":"The Outer Worlds 2","psRegionProductIds":{"IN":"UP6312-PPSA24588_00-0872768154966924","US":"UP6312-PPSA24588_00-0872768154966924"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["rpg","singleplayer","open-world","2025"],"art":"fe273e39cbaf4997d1c8e53879800f07dba0ee03/header.jpg"},{"title":"Undisputed","steamAppId":"1451190","stores":["steam","ps","xbox"],"xboxBigId":"9NQ6Z171XZX8","xboxTitle":"Undisputed","psRegionProductIds":{"IN":"EP4062-PPSA21914_00-UNDISPUTEDPS5EU1","US":"UP2047-PPSA21915_00-UNDISPUTEDPS5NA1"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["2024"],"art":"header.jpg"},{"title":"Roboquest","steamAppId":"692890","stores":["steam","ps","xbox"],"xboxBigId":"9P47S7NJGWZL","xboxTitle":"Roboquest","psRegionProductIds":{"IN":"EP6719-PPSA21396_00-ROBOQUEST0000000","US":"EP6719-PPSA21396_00-ROBOQUEST0000000"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["fps","shooter","co-op","2023"],"art":"6a58a633941af70c3813702c55fa23d11b964d7d/header.jpg"},{"title":"Call of the Wild: The Angler","steamAppId":"1408610","stores":["steam","ps","xbox"],"xboxBigId":"9NDC5LJS839S","xboxTitle":"Call of the Wild: The Angler™","psRegionProductIds":{"IN":"EP3359-PPSA05537_00-TORTOISE00000000","US":"UP3501-PPSA05725_00-TORTOISE00000000"},"psLabel":"PS5","altTitles":["Call of the Wild: The Angler™"],"year":2022,"tags":["multiplayer","simulation","open-world","2022"],"art":"header.jpg"},{"title":"TUNIC","steamAppId":"553420","stores":["steam","ps","xbox"],"xboxBigId":"9NLRT31Z4RWM","xboxTitle":"TUNIC","psRegionProductIds":{"IN":"EP0403-PPSA03055_00-8262565741901804","US":"UP0406-PPSA03054_00-3390974934506823"},"psLabel":"PS5","altTitles":[],"year":2022,"tags":["platformer","2022"],"art":"header.jpg"},{"title":"007 First Light","steamAppId":"3768760","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["action-adventure","story-rich","2026"],"art":"02b4d5a10e71ab41ed0258064800f9414852e90d/header_alt_assets_6.jpg"},{"title":"Aniimo","steamAppId":"4126040","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["open-world","multiplayer","adventure","2026"],"art":"f2b4f7746305a58ed8025206aea05f4ab61aad97/header.jpg"},{"title":"Arknights: Endfield","steamAppId":"4732690","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["action","adventure","2026"],"art":"28ddc0e937d3aeae5357541417d2c6af792a85f4/header.jpg"},{"title":"Assassin's Creed Black Flag Resynced","steamAppId":"3751950","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["action-adventure","open-world","2026"],"art":"9b046115b1663a4be2b252712328e4f6c162da68/header.jpg"},{"title":"Black Jacket","steamAppId":"3100370","stores":["steam","xbox"],"xboxBigId":"9NTXGKBW2HSM","xboxTitle":"Black Jacket","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["singleplayer","2026"],"art":"7e26a9678a12f5e84d3524ae66399390ec69ce2b/header.jpg"},{"title":"CONTROL Resonant","steamAppId":"3669870","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["story-rich","2026"],"art":"dea88cff595dbbf2bf6eb2a306dca9b80c6871ee/header_alt_assets_0.jpg"},{"title":"Cairn","steamAppId":"1588550","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["indie","adventure","2026"],"art":"header.jpg"},{"title":"Chained Beasts","steamAppId":"3569420","stores":["steam","xbox"],"xboxBigId":"9PKZRN4RJRC9","xboxTitle":"Chained Beasts","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["co-op","multiplayer","2026"],"art":"5721e1136d2f8d431a0b0746ab68a2ef7f83e75c/header_alt_assets_5.jpg"},{"title":"Dead as Disco","steamAppId":"3404260","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["2026"],"art":"ae0f4b71735adf4f2494ecb7914fcbafee215277/header.jpg"},{"title":"Deep Dish Dungeon","steamAppId":"2871520","stores":["steam","xbox"],"xboxBigId":"9PPF72ZH6RP8","xboxTitle":"Deep Dish Dungeon","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["survival","multiplayer","2026"],"art":"58e25cdb85cf6ff97ca405741f65c4f0e1a86cd1/header.jpg"},{"title":"EA SPORTS College Football 27","steamAppId":"4032350","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["simulation","multiplayer","2026"],"art":"8a63bf94dbd8c96025732cf438c064ac431404fe/header.jpg"},{"title":"EA SPORTS FC 27","steamAppId":"4080220","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["multiplayer","singleplayer","open-world","2026"],"art":"ff6a3779f1ca83aae8ad3878454f6c11008ea24d/header.jpg"},{"title":"EA SPORTS Madden NFL 27","steamAppId":"3940610","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["simulation","strategy","2026"],"art":"8933188ca9465728dad0828372d5126f459205c1/header_alt_assets_1.jpg"},{"title":"Football Manager 27","steamAppId":"4530370","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["simulation","2026"],"art":"32b41d18ffaac3d2e1dc1a9c3915538db0ba3fca/header.jpg"},{"title":"FreeStyle Football 2","steamAppId":"4004820","stores":["steam","xbox"],"xboxBigId":"9N40V65R2R3R","xboxTitle":"FreeStyle Football 2 - Standard Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["arcade","2026"],"art":"0e131f5e9ca2918c342e8c8679341fee49b1b75e/header.jpg"},{"title":"Half Sword","steamAppId":"2397300","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["2026"],"art":"54d7f7be1eb9e289186fab6132dc668c3644f826/header.jpg"},{"title":"Hell Let Loose: Vietnam","steamAppId":"3079210","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["action","simulation","strategy","fps","shooter","2026"],"art":"eb1ac3445b65758453e2ad7fddb1c0853a7a0b84/header_alt_assets_0.jpg"},{"title":"IRON NEST: Heavy Turret Simulator","steamAppId":"2950790","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["simulation","2026"],"art":"e6c9e990560078611472e5dab98e79a405ed33f4/header.jpg"},{"title":"MARVEL Tōkon: Fighting Souls","steamAppId":"3787240","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["action","arcade","2026"],"art":"943fda32c11b3e3f451458ffa95a4adca1f316a4/header.jpg"},{"title":"Marathon","steamAppId":"3065800","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"JP9200-PPSA24487_00-MARBUNDLE0000001","US":"JP9200-PPSA24487_00-MARBUNDLE0000001"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["multiplayer","fps","sci-fi","2026"],"art":"7d0276cce495f4f3b661c2d61eab2aecd7c5626f/header.jpg"},{"title":"Myth of Empires: Throne","steamAppId":"4510830","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["action","strategy","2026"],"art":"3bfa4b4bb2e41c450e37df2c201f3f2935e7165f/header.jpg"},{"title":"NTE: Neverness to Everness","steamAppId":"4508340","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["open-world","rpg","story-rich","2026"],"art":"f5c5673445658e3eb4d66a634def8a96c8b400fb/header.jpg"},{"title":"Neon Abyss 2","steamAppId":"2235200","stores":["steam","xbox"],"xboxBigId":"9P5QV5XX8S9H","xboxTitle":"Neon Abyss 2","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["2026"],"art":"2bc551d4d2eb24fbbf890b7d8f62ac0cc4b1126c/header.jpg"},{"title":"No More Room in Hell 2","steamAppId":"292000","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["multiplayer","co-op","2026"],"art":"ba33a8aef67d6a1e3b17b0f1689731334c1ec541/header.jpg"},{"title":"OVERSPRAY","steamAppId":"5601240","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["fps","action","shooter","2026"],"art":"39e24a672442ba4908eb7ddb063d81c9b2700558/header.jpg"},{"title":"Onimusha: Way of the Sword","steamAppId":"2638890","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["action","singleplayer","action-adventure","2026"],"art":"ce31174fea86d0bafa21b26e853dcd0b7326e36f/header.jpg"},{"title":"Outbound","steamAppId":"2681030","stores":["steam","xbox"],"xboxBigId":"9PFWZMT737GG","xboxTitle":"Outbound","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["2026"],"art":"e09b76f30f1f45a50674d10b53fd9f11b0364cef/header_alt_assets_4.jpg"},{"title":"Permafrost","steamAppId":"2254990","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["survival","multiplayer","2026"],"art":"693eff202c061aaecba330b44d76485a672bea97/header.jpg"},{"title":"Phantom Blade Zero","steamAppId":"4115450","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["action","2026"],"art":"7f882f889630270d3d3fb93825ac6f55b55e7a6c/header.jpg"},{"title":"Planet Zoo 2","steamAppId":"3219030","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["simulation","strategy","2026"],"art":"a5131aa4b84d04a55e3b9c561d7c886cc22bbe1c/header.jpg"},{"title":"Planet of Lana II","steamAppId":"2997230","stores":["steam","xbox"],"xboxBigId":"9PL89B9HCZ9W","xboxTitle":"Planet of Lana II","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["adventure","2026"],"art":"7712fdf6cd6531709c16920f8b20b6ee146ac9f8/header.jpg"},{"title":"Quarantine Zone: The Last Check","steamAppId":"3419520","stores":["steam","xbox"],"xboxBigId":"9P9446P7D9TZ","xboxTitle":"Quarantine Zone: The Last Check","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["simulation","singleplayer","2026"],"art":"1d0c52c18371778eea17294941c606d465328b2e/header_alt_assets_2.jpg"},{"title":"REANIMAL","steamAppId":"2129530","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["horror","co-op","adventure","multiplayer","atmospheric","2026"],"art":"4cdda917a0155258a2e7909d7869f35d8f980f96/header.jpg"},{"title":"RIDE 6","steamAppId":"2815070","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4356-PPSA21725_00-RIDE6FULLGAME000","US":"EP4356-PPSA21725_00-RIDE6FULLGAME000"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["casual","simulation","2026"],"art":"4be2d85724afab7ccd40187b0d920dd03754991b/header.jpg"},{"title":"Rayman Legends Retold","steamAppId":"4084710","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["action-adventure","co-op","2026"],"art":"4fc23980ce04f33d7dc91bf38d74591ec00015cb/header.jpg"},{"title":"SONIC PICO PARK","steamAppId":"4304060","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EB2628-PPSA39090_00-0908169214820039","US":"EB2628-PPSA39090_00-0908169214820039"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["action","2026"],"art":"193353d185ee1af3d51068346d9d1a32e81e8ec5/header.jpg"},{"title":"STAGE TOUR","steamAppId":"4452700","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["action","atmospheric","multiplayer","2026"],"art":"7074777401ca32c928e7702567ee08c282ff7393/header.jpg"},{"title":"STAR WARS Zero Company","steamAppId":"2075800","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["sci-fi","singleplayer","2026"],"art":"2c7d5dad080c4888faaa03c4a955136c50f5bfae/header.jpg"},{"title":"STAR WARS: Galactic Racer","steamAppId":"4078430","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["casual","multiplayer","singleplayer","adventure","2026"],"art":"e1017a02f2a3747c9059d255136fa1331e189b16/header_alt_assets_0.jpg"},{"title":"Sanitarium Enhanced","steamAppId":"4980620","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["adventure","horror","2026"],"art":"f54c350bbd38a844d695aba4784cd91c319a4bb8/header.jpg"},{"title":"Silver Pines","steamAppId":"2333000","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["horror","platformer","2026"],"art":"2ce661be5b6e60b8fcc92ecdf3f9dc2dca2a9037/header.jpg"},{"title":"Sledding Game","steamAppId":"3438850","stores":["steam","xbox"],"xboxBigId":"9N9C1TB18R3B","xboxTitle":"Sledding Game","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["multiplayer","2026"],"art":"header.jpg"},{"title":"Soulmask","steamAppId":"2646460","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["survival","open-world","2026"],"art":"8580b9d3a4f484c8e865a51c89c8307521716151/header.jpg"},{"title":"Star Trek: Voyager - Across the Unknown","steamAppId":"2643390","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["strategy","2026"],"art":"63543fe69614564854ce601828805250c1778030/header_alt_assets_6.jpg"},{"title":"Starsand Island","steamAppId":"2966320","stores":["steam","xbox"],"xboxBigId":"9P86LLDCL5CC","xboxTitle":"Starsand Island","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["rpg","2026"],"art":"29147965072e19c602f20a7c28d6513c1d859a35/header.jpg"},{"title":"Subnautica 2","steamAppId":"1962700","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["multiplayer","survival","horror","2026"],"art":"header.jpg"},{"title":"Terrible Lizards","steamAppId":"2920220","stores":["steam","xbox"],"xboxBigId":"9PKFL1XJT73S","xboxTitle":"Terrible Lizards","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["horror","atmospheric","action-adventure","2026"],"art":"4b19bf2cbb1c1ef26cc0e898fc6e727776845b73/header.jpg"},{"title":"The Wolf Among Us Remastered","steamAppId":"3884860","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP5844-PPSA37266_00-RUBIKS000000SIEA","US":"UP5844-PPSA37266_00-RUBIKS000000SIEA"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["story-rich","2026"],"art":"80ddd096b6fdd5ab25162251bee4131c78cdf351/header.jpg"},{"title":"Thief: The Dark Project Remastered","steamAppId":"4200960","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["atmospheric","story-rich","2026"],"art":"20321014a4a5a0b71c8c70648eb37eef249466b1/header.jpg"},{"title":"Trails in the Sky 2nd Chapter","steamAppId":"4225980","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP8299-PPSA35169_00-TRAILSINTHESKY02","US":"UP8299-PPSA35169_00-TRAILSINTHESKY02"},"psLabel":"PS5","altTitles":[],"year":2026,"tags":["rpg","story-rich","adventure","2026"],"art":"4d0a1769f70fbdd8d1d84d0ce06c21bb5c2d0790/header.jpg"},{"title":"Train Sim World 7","steamAppId":"4678800","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["simulation","2026"],"art":"fbfacf45587dbb8f28446fa14bdba14ae512edb0/header.jpg"},{"title":"Transport Fever 3","steamAppId":"3493540","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["simulation","2026"],"art":"4c179a79a6286b15575ca3f1a6ca620e5d159b19/header.jpg"},{"title":"VOID/BREAKER","steamAppId":"2615540","stores":["steam","xbox"],"xboxBigId":"9N9K5QP9G3GL","xboxTitle":"VOID/BREAKER","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["fps","2026"],"art":"4f3789458cfd9c3375c2926620b19640135f7c4a/header_alt_assets_8.jpg"},{"title":"Well Dweller","steamAppId":"3699590","stores":["steam","xbox"],"xboxBigId":"9PLH7R84GJWP","xboxTitle":"Well Dweller","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["platformer","action-adventure","horror","action","2026"],"art":"49dd898fc6800fb34e599e23b7a015447f8209d5/header.jpg"},{"title":"Windrose","steamAppId":"3041230","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["survival","2026"],"art":"7e838d87d787735d5d29d72777c5ee55653dfb2b/header.jpg"},{"title":"Wish Upon A Llama","steamAppId":"2262630","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["2026"],"art":"b5c24badf75380c16ae29ff8e5181dfcf256f6b4/header.jpg"},{"title":"Zenless Zone Zero","steamAppId":"4162040","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2026,"tags":["action","2026"],"art":"7fbfc23ba3a4d9600cc9ad13a62e1e1c4d46e879/header_alt_assets_4.jpg"},{"title":"Absolum","steamAppId":"1904480","stores":["steam","xbox"],"xboxBigId":"9NR6NJ401NBS","xboxTitle":"Absolum","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["fantasy","2025"],"art":"65f868078425ea29b87cb85075fcd1b3a8b71400/header.jpg"},{"title":"Animal Shelter 2","steamAppId":"2658510","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UB2099-PPSA34416_00-GISHELTER2000001","US":"UB2099-PPSA34416_00-GISHELTER2000001"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["simulation","multiplayer","2025"],"art":"83fe75c6fb5dc3a0db115cbb74cdde29b47d996b/header.jpg"},{"title":"Arena Breakout: Infinite","steamAppId":"2073620","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["multiplayer","fps","2025"],"art":"eccc13f9398a6af599a78ec7a437d6540f43a3c5/header.jpg"},{"title":"BALL x PIT","steamAppId":"2062430","stores":["steam","xbox"],"xboxBigId":"9MWXF3SRD7QN","xboxTitle":"BALL x PIT","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["action","arcade","2025"],"art":"a157aa8de4bd9070194ddffb27c31636355dca05/header.jpg"},{"title":"Battlefield REDSEC","steamAppId":"3028330","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["multiplayer","fps","singleplayer","action","2025"],"art":"7f156ef258b0b34011363f8da61b7e2a714232c7/header.jpg"},{"title":"Borderlands 4","steamAppId":"1285190","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["fps","open-world","co-op","2025"],"art":"986a88d1b0e1420b00183def2a7034508353afa3/header.jpg"},{"title":"Clair Obscur: Expedition 33","steamAppId":"1903340","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["story-rich","fantasy","rpg","2025"],"art":"be3305b02d4db0dffa3458537118423bf2792d7e/header.jpg"},{"title":"CloverPit","steamAppId":"3314790","stores":["steam","xbox"],"xboxBigId":"9P8V7HR160B4","xboxTitle":"CloverPit","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["strategy","2025"],"art":"8ba81356b84aa937573fa29fdd708dbd96b01537/header.jpg"},{"title":"Crime Simulator","steamAppId":"2737070","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP5987-PPSA31325_00-ULGCRIMESIM00001","US":"EP5987-PPSA31325_00-ULGCRIMESIM00001"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["multiplayer","simulation","2025"],"art":"8894c5f80045262c8a9f7c2879b495cbaa7745cb/header.jpg"},{"title":"Cronos: The New Dawn","steamAppId":"2101960","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["horror","sci-fi","2025"],"art":"7eb7c03df66e711a68b101bcd00104eea6af2ba1/header.jpg"},{"title":"Demon Slayer -Kimetsu no Yaiba- The Hinokami Chronicles 2","steamAppId":"2928600","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"HP0177-PPSA25427_00-HINOKAMI20000000","US":"HP0177-PPSA25427_00-HINOKAMI20000000"},"psLabel":"PS5","altTitles":["Demon Slayer -Kimetsu no Yaiba- The Hinokami Chronicles 2 Standard Edition PS4 & PS5"],"year":2025,"tags":["multiplayer","action","adventure","2025"],"art":"f8a7d046233fb84b20fc546c98b8e2d3f3439033/header.jpg"},{"title":"Digimon Story Time Stranger","steamAppId":"1984270","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA24701_00-DIGIMONSTORYTS00","US":"UP0700-PPSA24702_00-DIGIMONSTORYTS00"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["rpg","2025"],"art":"723bccb3bf302c7c065201b578fbc7030b4e3c41/header.jpg"},{"title":"Dispatch","steamAppId":"2592160","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["story-rich","2025"],"art":"header.jpg"},{"title":"EA SPORTS Madden NFL 26","steamAppId":"3230400","stores":["steam","xbox"],"xboxBigId":"9NVD16NP4J8T","xboxTitle":"EA SPORTS™ Madden NFL 26","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["simulation","strategy","2025"],"art":"979a5bffcde6f49d7e56ca9db6980256d3a96ad6/header.jpg"},{"title":"Easy Delivery Co.","steamAppId":"3293010","stores":["steam","xbox"],"xboxBigId":"9PDC8J1BSV8B","xboxTitle":"Easy Delivery Co.","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["singleplayer","open-world","2025"],"art":"2d0ded07083fd997234193517d5a6c65a1cf7920/header.jpg"},{"title":"Hell is Us","steamAppId":"1620730","stores":["steam","xbox"],"xboxBigId":"9N9097G0XZMB","xboxTitle":"Hell is Us","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["action","singleplayer","adventure","atmospheric","2025"],"art":"7d40fd2849a6b259ee4de2b77dd643e9306104aa/header.jpg"},{"title":"Infinity Nikki","steamAppId":"3164330","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["open-world","2025"],"art":"ee0d5a2846a181ea16104ee1b7b65be982bef9e8/header.jpg"},{"title":"Killing Floor 3","steamAppId":"1430190","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["fps","co-op","shooter","2025"],"art":"a3d5b0b99c0b8d9de05981eae96e16acf8a8cd48/header_alt_assets_3.jpg"},{"title":"Monster Train 2","steamAppId":"2742830","stores":["steam","xbox"],"xboxBigId":"9NJC29JG70LM","xboxTitle":"Monster Train 2","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["2025"],"art":"header.jpg"},{"title":"Monsters are Coming!","steamAppId":"2934220","stores":["steam","xbox"],"xboxBigId":"9PJBKF27C16M","xboxTitle":"Monsters are Coming!","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["action","2025"],"art":"4cb4bcd77b5844de95aebf6c74cc066b0220f2f4/header.jpg"},{"title":"RoadCraft","steamAppId":"2104890","stores":["steam","xbox"],"xboxBigId":"9N4J937WLFPZ","xboxTitle":"RoadCraft","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["simulation","2025"],"art":"header.jpg"},{"title":"SILENT HILL f","steamAppId":"2947440","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"JP0101-PPSA21159_00-MAINGAME00000000","US":"JP0101-PPSA21159_00-MAINGAME00000000"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["horror","story-rich","2025"],"art":"7e5d923ac622bd1775ebc9b5d4b5b0a24bf5ed40/header.jpg"},{"title":"SWORN","steamAppId":"1763250","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4064-PPSA21617_00-SWORN00000000000","US":"EP4064-PPSA21617_00-SWORN00000000000"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["co-op","indie","2025"],"art":"header.jpg"},{"title":"SYNDUALITY Echo of Ada","steamAppId":"1245480","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA07140_00-SYNDUALITYADA000","US":"UP0700-PPSA07141_00-SYNDUALITYADA000"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["2025"],"art":"8c60c44c0775b6029ea6122dd55ea3c7555e399f/header.jpg"},{"title":"Shape of Dreams","steamAppId":"2444750","stores":["steam","xbox"],"xboxBigId":"9PK0DZ68LGC0","xboxTitle":"Shape of Dreams","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["co-op","2025"],"art":"cb79c21477092b71ba4f8558bbcead5f6b234837/header_alt_assets_5.jpg"},{"title":"Slime Rancher 2","steamAppId":"1657630","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["singleplayer","open-world","2025"],"art":"e0ebd5982e69895132d4ffdf80a1a6048ab53d25/header.jpg"},{"title":"Sonic Racing: CrossWorlds","steamAppId":"2486820","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["casual","multiplayer","singleplayer","2025"],"art":"05bd63661af5e8786b51aed30931af5012f8b762/header_alt_assets_20.jpg"},{"title":"SpongeBob SquarePants: Titans of the Tide","steamAppId":"2479650","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4389-PPSA26893_00-SPONGEBOBGOO00WW","US":"EP4389-PPSA26893_00-SPONGEBOBGOO00WW"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["adventure","action","2025"],"art":"f8d8218dfd7c0e2012459a0580cd908a8938a267/header.jpg"},{"title":"Surviving Mars: Relaunched","steamAppId":"3215050","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["simulation","strategy","sci-fi","2025"],"art":"8610027f06cd7737740792c8e81957829d6e202e/header_alt_assets_1.jpg"},{"title":"Tainted Grail: The Fall of Avalon","steamAppId":"1466060","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP8388-PPSA19411_00-0156050014836696","US":"EP8388-PPSA19411_00-0156050014836696"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["rpg","open-world","adventure","first-person","2025"],"art":"5660590ed7a97a0e2dddf20fd7a83379e23b7231/header.jpg"},{"title":"The Jackbox Party Pack 11","steamAppId":"3364070","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP2139-PPSA29371_00-0098826392284174"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["strategy","2025"],"art":"35c35317cc3f6ac5733896ab00c4cfbd5a1a025d/header.jpg"},{"title":"The Last Caretaker","steamAppId":"1783560","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["survival","open-world","2025"],"art":"684058b57eeffd521d8b5f94a026c9218ce74e58/header.jpg"},{"title":"The Séance of Blake Manor","steamAppId":"1395520","stores":["steam","xbox"],"xboxBigId":"9PNRLJNDPP4G","xboxTitle":"The Séance of Blake Manor","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["singleplayer","2025"],"art":"09df209c551539dc76679ca24b079b5771c2c281/header.jpg"},{"title":"Titan Quest II","steamAppId":"1154030","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["rpg","action","2025"],"art":"header.jpg"},{"title":"Tomb Raider IV-VI Remastered","steamAppId":"2525380","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["action","adventure","action-adventure","2025"],"art":"header.jpg"},{"title":"Trails in the Sky 1st Chapter","steamAppId":"3375780","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP8299-PPSA28465_00-TRAILSINTHESKY01","US":"UP8299-PPSA28465_00-TRAILSINTHESKY01"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["rpg","adventure","2025"],"art":"header.jpg"},{"title":"UNBEATABLE","steamAppId":"2240620","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP3639-PPSA21262_00-0702192039072195","US":"UP3639-PPSA21262_00-0702192039072195"},"psLabel":"PS5","altTitles":[],"year":2025,"tags":["story-rich","2025"],"art":"a3fe80f8848d0583be61f24292799e7f796e6319/header.jpg"},{"title":"WUCHANG: Fallen Feathers","steamAppId":"2277560","stores":["steam","xbox"],"xboxBigId":"9NPRHD8GQKQS","xboxTitle":"WUCHANG: Fallen Feathers","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["2025"],"art":"7dbbe47ac51463eb1627581f5c048b94ef856d5c/header.jpg"},{"title":"Where Winds Meet","steamAppId":"3564740","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["open-world","multiplayer","singleplayer","2025"],"art":"0247f0fd5d9007ac397fbed65c62f6ed14e0341f/header_alt_assets_11.jpg"},{"title":"Wobbly Life","steamAppId":"1211020","stores":["steam","xbox"],"xboxBigId":"9NS86BQ33SPX","xboxTitle":"Wobbly Life","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["adventure","multiplayer","open-world","co-op","2025"],"art":"7b8f4f904610418de9e36bc7ac2c85722d2ed9b0/header_alt_assets_3.jpg"},{"title":"Wuthering Waves","steamAppId":"3513350","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2025,"tags":["open-world","action","story-rich","2025"],"art":"e8eba9795ee09675873ba60232a7ddcc4f222ad9/header.jpg"},{"title":"Yakuza 0 Director's Cut","steamAppId":"2988580","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"JP0177-PPSA31327_00-MAINGAME00000000","US":"JP0177-PPSA31327_00-MAINGAME00000000"},"psLabel":"PS5","altTitles":["Yakuza 0 Director's Cut PS5"],"year":2025,"tags":["action","adventure","rpg","action-adventure","2025"],"art":"aaceda0f5c16fce191e63f7342d07323e86a1156/header.jpg"},{"title":"Age of Mythology: Retold","steamAppId":"1934680","stores":["steam","xbox"],"xboxBigId":"9NPKGVXPFRSX","xboxTitle":"Age of Mythology: Retold","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["strategy","2024"],"art":"header.jpg"},{"title":"Alone in the Dark","steamAppId":"1310410","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4389-PPSA08135_00-ALONEINTHEDARKEU","US":"UP4389-PPSA08240_00-ALONEINTHEDARKUS"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["horror","action","adventure","2024"],"art":"header.jpg"},{"title":"CarX Street","steamAppId":"1114150","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4910-PPSA25972_00-0195277423964282","US":"EP4910-PPSA25972_00-0195277423964282"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["casual","open-world","multiplayer","2024"],"art":"6fc20cf105543214d99b83d72bec0c9bb6a6ed76/header.jpg"},{"title":"Delta Force","steamAppId":"2507950","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["fps","multiplayer","2024"],"art":"a74c1a427d87ea2bc4ae1988ae7ba2a29cc2bfe8/header_alt_assets_15.jpg"},{"title":"Gray Zone Warfare","steamAppId":"2479810","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["tactical","2024"],"art":"0992474ceeff2245228858446ccfb618a1d869ff/header.jpg"},{"title":"Halls of Torment","steamAppId":"2218750","stores":["steam","xbox"],"xboxBigId":"9NMNMS626R59","xboxTitle":"Halls of Torment","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["2024"],"art":"header.jpg"},{"title":"Home Safety Hotline","steamAppId":"2357910","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP6776-PPSA23105_00-0601228882710534","US":"UP6778-PPSA23104_00-0782396638080530"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["horror","simulation","2024"],"art":"header.jpg"},{"title":"Jujutsu Kaisen Cursed Clash","steamAppId":"1877020","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA09535_00-JJKCVSX400000000","US":"UP0700-PPSA09536_00-JJKCVSX400000000"},"psLabel":"PS5","altTitles":["Jujutsu Kaisen Cursed Clash PS4 & PS5"],"year":2024,"tags":["action","multiplayer","2024"],"art":"header.jpg"},{"title":"KINGDOM HEARTS -HD 1.5+2.5 ReMIX-","steamAppId":"2552430","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["action","rpg","adventure","2024"],"art":"header.jpg"},{"title":"Marvel Rivals","steamAppId":"2767030","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["multiplayer","2024"],"art":"f106388f368f46b5c6d70831968a5d7e79665efb/header_alt_assets_11.jpg"},{"title":"MechWarrior 5: Clans","steamAppId":"2000890","stores":["steam","xbox"],"xboxBigId":"9P9FJCK32PMT","xboxTitle":"MechWarrior 5: Clans","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["action","simulation","shooter","fps","2024"],"art":"header.jpg"},{"title":"Morimens","steamAppId":"3052450","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["2024"],"art":"header.jpg"},{"title":"Once Human","steamAppId":"2139460","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["open-world","multiplayer","survival","co-op","2024"],"art":"8af850ebf637ea738add68231db67ce451b1fadf/header.jpg"},{"title":"Pacific Drive","steamAppId":"1458140","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["survival","story-rich","2024"],"art":"3a5fa1e845c13b48f9e2ed042f4538ac62bd16ed/header.jpg"},{"title":"Palia","steamAppId":"2707930","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["multiplayer","2024"],"art":"06ec97ff53fe477519971f4d42fc4182e13d1547/header.jpg"},{"title":"Pixel Gun 3D: PC Edition","steamAppId":"2524890","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["multiplayer","shooter","fps","2024"],"art":"7230af207a5a3d4107d4969ac66fd2093dd6dfdf/header.jpg"},{"title":"Predecessor","steamAppId":"961200","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["action","sci-fi","2024"],"art":"6fe96c50fc8e4bc6f001219761ca2b39784b99df/header.jpg"},{"title":"Prince of Persia The Lost Crown","steamAppId":"2751000","stores":["steam","xbox"],"xboxBigId":"9P4LSLG7B8CT","xboxTitle":"Prince of Persia The Lost Crown","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["platformer","action","2024"],"art":"header.jpg"},{"title":"S.T.A.L.K.E.R. 2: Heart of Chornobyl","steamAppId":"1643320","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["open-world","fps","survival","atmospheric","2024"],"art":"9c8da5440ab033af46b9c7fecfd37166479d2ea6/header.jpg"},{"title":"SMITE 2","steamAppId":"2437170","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["action","strategy","2024"],"art":"header.jpg"},{"title":"SWORD ART ONLINE Fractured Daydream","steamAppId":"1858630","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA06568_00-SWORDARTONLINE07","US":"UP0700-PPSA06569_00-SWORDARTONLINE07"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["action","rpg","multiplayer","2024"],"art":"header.jpg"},{"title":"Satisfactory","steamAppId":"526870","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["open-world","multiplayer","2024"],"art":"header.jpg"},{"title":"Sengoku Dynasty","steamAppId":"1702010","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP3550-PPSA26057_00-SENGOKUDYNPS5GP0","US":"EP3550-PPSA26057_00-SENGOKUDYNPS5GP0"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["open-world","survival","2024"],"art":"16a107028f000149c4a391b2eb4db71bac77c9b5/header.jpg"},{"title":"Strinova","steamAppId":"1282270","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["2024"],"art":"e585ce95e0326a6ef1ae8c7e48017fe2b62ad1bf/header.jpg"},{"title":"Taiko no Tatsujin: Rhythm Festival","steamAppId":"2288630","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA16412_00-TAIKORHYTHMFES00","US":"UP0700-PPSA16411_00-TAIKORHYTHMFES00"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["multiplayer","singleplayer","2024"],"art":"header.jpg"},{"title":"The Crew Motorfest","steamAppId":"2698940","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0001-CUSA26572_00-THECREWORL000000","US":"UP0001-CUSA26571_00-THECREWORL000000"},"psLabel":"PS4","altTitles":[],"year":2024,"tags":["casual","open-world","multiplayer","arcade","2024"],"art":"715d1f1e53a55a46ca00e689a1b7651c17fa592f/header.jpg"},{"title":"The Lord of the Rings: Return to Moria","steamAppId":"2933130","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP7581-PPSA16618_00-0277621140622233","US":"UP7583-PPSA16617_00-0214089695784057"},"psLabel":"PS5","altTitles":["The Lord of the Rings: Return to Moria™"],"year":2024,"tags":["survival","2024"],"art":"6b8f8cf6304969c5c1d72fb3b33e5a31a1255f83/header.jpg"},{"title":"Void Crew","steamAppId":"1063420","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4133-PPSA28509_00-VOIDCREWGAME0000","US":"EP4133-PPSA28509_00-VOIDCREWGAME0000"},"psLabel":"PS5","altTitles":[],"year":2024,"tags":["co-op","multiplayer","2024"],"art":"header_alt_assets_1.jpg"},{"title":"Witchfire","steamAppId":"3156770","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["fps","shooter","rpg","2024"],"art":"3e222a764e93b6f5c10d114a8a82d71f221a7cd9/header.jpg"},{"title":"ZERO Sievert","steamAppId":"1782120","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2024,"tags":["adventure","action","2024"],"art":"7594fbfe4b455fcb722e6a53711a234c0e13b64e/header_alt_assets_8.jpg"},{"title":"Age of Wonders 4","steamAppId":"1669000","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["strategy","fantasy","2023"],"art":"6117cd8a24c0af366d7c9cdb2fc1565c4a97d8cf/header.jpg"},{"title":"Aimlabs","steamAppId":"714010","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["fps","shooter","simulation","action","2023"],"art":"d5e9221e92990e5736994f070ffcd7c4e3af9345/header.jpg"},{"title":"Bomb Rush Cyberfunk","steamAppId":"1353230","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2422-PPSA06690_00-5067157425365296","US":"UP2557-PPSA11326_00-3935354892661937"},"psLabel":"PS5","altTitles":["Bomb Rush Cyberfunk PS4 & PS5"],"year":2023,"tags":["action","adventure","2023"],"art":"header.jpg"},{"title":"Cassette Beasts","steamAppId":"1321440","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["adventure","2023"],"art":"header.jpg"},{"title":"DAVE THE DIVER","steamAppId":"1868140","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["adventure","2023"],"art":"81bdb3bce15d27ca1b4554a642d91096e89be229/header.jpg"},{"title":"Fae Farm","steamAppId":"2230110","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"UP2233-PPSA21994_00-FAEFARMBASEPS500","US":"UP2233-PPSA21994_00-FAEFARMBASEPS500"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["rpg","co-op","2023"],"art":"header.jpg"},{"title":"Forza Motorsport","steamAppId":"2440510","stores":["steam","xbox"],"xboxBigId":"9PLKVSWR299F","xboxTitle":"Forza Motorsport Standard Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["casual","multiplayer","simulation","2023"],"art":"header.jpg"},{"title":"In Stars And Time","steamAppId":"1677310","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["story-rich","rpg","2023"],"art":"header.jpg"},{"title":"Jagged Alliance 3","steamAppId":"1084160","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4389-PPSA09572_00-JAGGEDALLIANCE03","US":"UP4389-PPSA09569_00-JAGGEDALLIANCE03"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["strategy","tactical","2023"],"art":"header.jpg"},{"title":"Killer Frequency","steamAppId":"1903620","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4064-PPSA09522_00-KILLERFREQUENCY0","US":"UP4064-PPSA09523_00-KILLERFREQUENCY0"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["horror","adventure","2023"],"art":"header.jpg"},{"title":"Lords of the Fallen","steamAppId":"1501750","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["2023"],"art":"c793d85dc133f22112c7283b79dd89e2c0aa58a4/header.jpg"},{"title":"Magic: The Gathering Arena","steamAppId":"2141910","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["strategy","2023"],"art":"894f736356409672add0bfd2b6a1ce13d30120c8/header.jpg"},{"title":"Mega Man Battle Network Legacy Collection Vol. 2","steamAppId":"1798020","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA31430_00-MMBNC20000000000","US":"UP0102-CUSA31429_00-MMBNC20000000000"},"psLabel":"PS4","altTitles":[],"year":2023,"tags":["rpg","action","singleplayer","2023"],"art":"header.jpg"},{"title":"My Time at Sandrock","steamAppId":"1084600","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2011-PPSA14718_00-0195772321035412","US":"UP2011-PPSA14717_00-0297864284132060"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["multiplayer","2023"],"art":"header.jpg"},{"title":"PAYDAY 3","steamAppId":"1272080","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["co-op","multiplayer","action","2023"],"art":"1d66ef7e731a18e40b037d39618f7c3dfd614a90/header.jpg"},{"title":"Ready or Not","steamAppId":"1144200","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["tactical","fps","shooter","multiplayer","2023"],"art":"2b44644b033a996a9efb95051bb01809215d0d23/header.jpg"},{"title":"Riders Republic","steamAppId":"2290180","stores":["steam","xbox"],"xboxBigId":"9P1RPXHWZ1C7","xboxTitle":"Riders Republic™","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["casual","open-world","multiplayer","2023"],"art":"5427bea5b9a92b69a446b70af45e52a0f6919826/header_alt_assets_6.jpg"},{"title":"RoboCop: Rogue City","steamAppId":"1681430","stores":["steam","xbox"],"xboxBigId":"9PKF2LDFPXTN","xboxTitle":"RoboCop: Rogue City","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["fps","action","singleplayer","first-person","2023"],"art":"header.jpg"},{"title":"Roots of Pacha","steamAppId":"1245560","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EB0275-PPSA18928_00-0700800232590792","US":"UB0085-PPSA18837_00-0948967029670211"},"psLabel":"PS5","altTitles":["Roots of Pacha PS4 & PS5"],"year":2023,"tags":["indie","2023"],"art":"fb243da1a884f5ae805d4cd09aed4714728af7c7/header.jpg"},{"title":"Slay the Princess — The Pristine Cut","steamAppId":"1989270","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["story-rich","horror","2023"],"art":"74a54248cfec29144de5e867a333c30e6d62801d/header.jpg"},{"title":"Thief Simulator 2","steamAppId":"1332720","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP5987-PPSA21997_00-0261948773137492","US":"UP5805-PPSA21998_00-0601561958036511"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["simulation","singleplayer","action","2023"],"art":"header.jpg"},{"title":"This Bed We Made","steamAppId":"1243850","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP7664-PPSA17885_00-0347604013795669","US":"UP7666-PPSA17884_00-0193558750092408"},"psLabel":"PS5","altTitles":[],"year":2023,"tags":["story-rich","2023"],"art":"cf108b466d6ba0453317aad551f3d5cf6476e12a/header_alt_assets_3.jpg"},{"title":"Tom Clancy's Ghost Recon Breakpoint","steamAppId":"2231380","stores":["steam","xbox"],"xboxBigId":"C3VVNLQQ54F8","xboxTitle":"Tom Clancy's Ghost Recon Breakpoint","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2023,"tags":["open-world","shooter","multiplayer","singleplayer","co-op","2023"],"art":"3e05f31b9aa9fd29b9709f035e73761a908e9fbe/header.jpg"},{"title":"We Love Katamari REROLL+ Royal Reverie","steamAppId":"1730700","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA08951_00-WELOVEKINGJR0000","US":"UP0700-PPSA08954_00-WELOVEKINGJR0000"},"psLabel":"PS5","altTitles":["We Love Katamari REROLL+ Royal Reverie PS4 & PS5"],"year":2023,"tags":["action","singleplayer","2023"],"art":"header.jpg"},{"title":"Builder Simulator","steamAppId":"1120320","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP6941-CUSA44625_00-0316758119206169","US":"UP6946-CUSA44624_00-0059795613280096"},"psLabel":"PS4","altTitles":[],"year":2022,"tags":["simulation","singleplayer","2022"],"art":"header.jpg"},{"title":"Destroy All Humans! 2 - Reprobed","steamAppId":"1266700","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2022,"tags":["action-adventure","sci-fi","co-op","2022"],"art":"header.jpg"},{"title":"Dome Keeper","steamAppId":"1637320","stores":["steam","xbox"],"xboxBigId":"9P8XKV2D5DZ5","xboxTitle":"Dome Keeper","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2022,"tags":["singleplayer","action","sci-fi","2022"],"art":"334439c379674a719de3f12028f76977aeb176c6/header.jpg"},{"title":"Guild Wars 2","steamAppId":"1284210","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2022,"tags":["adventure","rpg","2022"],"art":"header.jpg"},{"title":"HITMAN World of Assassination","steamAppId":"1659040","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2022,"tags":["singleplayer","action","2022"],"art":"a5296d01885f78286a5dea976a039f4b3bc45cf9/header_alt_assets_17.jpg"},{"title":"Mount & Blade II: Bannerlord","steamAppId":"261550","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2022,"tags":["strategy","open-world","rpg","2022"],"art":"header.jpg"},{"title":"PlateUp!","steamAppId":"1599600","stores":["steam","xbox"],"xboxBigId":"9P2HHT3VS7MP","xboxTitle":"PlateUp!","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2022,"tags":["co-op","2022"],"art":"fb43872161bed61b812c1875810f5a7b5f120ef9/header_alt_assets_21.jpg"},{"title":"SIGNALIS","steamAppId":"1262350","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP3717-CUSA34423_00-SIGNALIS0000004E","US":"UP3864-CUSA34422_00-SIGNALIS0000004A"},"psLabel":"PS4","altTitles":[],"year":2022,"tags":["sci-fi","atmospheric","2022"],"art":"header.jpg"},{"title":"STALZONE","steamAppId":"1818450","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2022,"tags":["fps","open-world","2022"],"art":"03ac3c6b881ac2c344fb465bfec8a707d24f33a9/header.jpg"},{"title":"Ship of Fools","steamAppId":"1286580","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4064-PPSA07582_00-9476789458723104","US":"UP4064-PPSA07583_00-9168714881607318"},"psLabel":"PS5","altTitles":[],"year":2022,"tags":["2022"],"art":"4ff91ed3d568665ee52dc987b1a6ba64e6c847f9/header.jpg"},{"title":"Sniper Elite 5","steamAppId":"1029690","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4529-PPSA04444_00-SNIPERELITE50000","US":"UP4363-PPSA01685_00-SNIPERELITE50000"},"psLabel":"PS5","altTitles":["Sniper Elite 5 PS4™ & PS5™"],"year":2022,"tags":["singleplayer","co-op","multiplayer","2022"],"art":"header.jpg"},{"title":"The Dark Pictures Anthology: The Devil in Me","steamAppId":"1567020","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA05921_00-SMGDARKPICTURESD","US":"UP0700-PPSA05922_00-SMGDARKPICTURESD"},"psLabel":"PS5","altTitles":["The Dark Pictures Anthology: The Devil in Me PS4™ & PS5™"],"year":2022,"tags":["horror","action-adventure","2022"],"art":"header.jpg"},{"title":"Total War: WARHAMMER III","steamAppId":"1142710","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2022,"tags":["strategy","fantasy","2022"],"art":"header.jpg"},{"title":"Five Nights at Freddy's: Security Breach","steamAppId":"747660","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0634-PPSA04677_00-9725862811759774","US":"UP0638-PPSA01797_00-FNAFSECUREBREACH"},"psLabel":"PS5","altTitles":[],"year":2021,"tags":["horror","singleplayer","first-person","2021"],"art":"header.jpg"},{"title":"Gas Station Simulator","steamAppId":"1149620","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP6300-PPSA29133_00-0183098064082274","US":"UP6301-PPSA29132_00-0363326950872546"},"psLabel":"PS5","altTitles":[],"year":2021,"tags":["simulation","singleplayer","2021"],"art":"ba073f748dc99c26ea9bf8e2eacda8ef449802a2/header.jpg"},{"title":"Hell Let Loose","steamAppId":"686810","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2021,"tags":["shooter","multiplayer","singleplayer","2021"],"art":"e6ed2c89de329524797fb1d7c6c711eb1a26f857/header_alt_assets_7.jpg"},{"title":"Jurassic World Evolution 2","steamAppId":"1244460","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2377-PPSA03286_00-JWEVOLUTION2AAAA","US":"UP2514-PPSA03287_00-JWEVOLUTION2AAAA"},"psLabel":"PS5","altTitles":[],"year":2021,"tags":["simulation","2021"],"art":"header.jpg"},{"title":"Library Of Ruina","steamAppId":"1256670","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0036-CUSA46313_00-PS4LOR0000000000","US":"UP0036-CUSA46312_00-PS4LOR0000000000"},"psLabel":"PS4","altTitles":[],"year":2021,"tags":["story-rich","strategy","2021"],"art":"header.jpg"},{"title":"Monster Hunter Stories 2: Wings of Ruin","steamAppId":"1277400","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA43547_00-FULLGAME00000001","US":"UP0102-CUSA43546_00-FULLGAME00000001"},"psLabel":"PS4","altTitles":[],"year":2021,"tags":["rpg","adventure","2021"],"art":"header.jpg"},{"title":"Poppy Playtime","steamAppId":"1721470","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2021,"tags":["horror","singleplayer","first-person","2021"],"art":"00ca34a0c863a8d86c6582904249216d6aa263bd/header.jpg"},{"title":"Sherlock Holmes Chapter One","steamAppId":"1137300","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP5205-PPSA01978_00-SHCOFROGWARESUAK","US":"UP5025-PPSA01979_00-SHCOFROGWARESUAK"},"psLabel":"PS5","altTitles":[],"year":2021,"tags":["open-world","story-rich","2021"],"art":"header.jpg"},{"title":"The Dark Pictures Anthology: House of Ashes","steamAppId":"1281590","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-PPSA02594_00-SMGDARKPICTURESC","US":"UP0700-PPSA02595_00-SMGDARKPICTURESC"},"psLabel":"PS5","altTitles":["The Dark Pictures Anthology: House of Ashes PS4 & PS5"],"year":2021,"tags":["horror","2021"],"art":"header.jpg"},{"title":"The Medium","steamAppId":"1293160","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4176-PPSA03718_00-5144890209675501","US":"UP4176-PPSA03717_00-5917275044455248"},"psLabel":"PS5","altTitles":[],"year":2021,"tags":["adventure","horror","atmospheric","2021"],"art":"ff6a1eb4fdcfc69e2f89dcdece51817be3a9d319/header.jpg"},{"title":"The Sinking City Remastered","steamAppId":"750130","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP5205-PPSA01772_00-TSCUA00000000004","US":"UP5025-PPSA01771_00-TSCUA00000000003"},"psLabel":"PS5","altTitles":[],"year":2021,"tags":["story-rich","horror","2021"],"art":"4fb51a8ba323000002ce2c7ffb77ed2a27aba835/header.jpg"},{"title":"Totally Accurate Battle Simulator","steamAppId":"508440","stores":["steam","xbox"],"xboxBigId":"9PC4RWP34M2D","xboxTitle":"Totally Accurate Battle Simulator","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2021,"tags":["simulation","strategy","2021"],"art":"header.jpg"},{"title":"A Way Out","steamAppId":"1222700","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0006-CUSA08004_00-AWAYOUTEU0000000","US":"UP0006-CUSA07995_00-HAZELIGHTAWAYOUT"},"psLabel":"PS4","altTitles":[],"year":2020,"tags":["co-op","story-rich","2020"],"art":"header.jpg"},{"title":"Ancestors: The Humankind Odyssey","steamAppId":"536270","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["survival","open-world","singleplayer","2020"],"art":"header.jpg"},{"title":"Apex Legends","steamAppId":"1172470","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["multiplayer","fps","shooter","2020"],"art":"4219c147f1e094297c726d537518babba7f3ae2d/header.jpg"},{"title":"Mega Man Zero/ZX Legacy Collection","steamAppId":"999020","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA15020_00-MMZZLC0000000001","US":"UP0102-CUSA15023_00-MMZZLC0000000001"},"psLabel":"PS4","altTitles":[],"year":2020,"tags":["action","rpg","2d","2020"],"art":"header.jpg"},{"title":"Outer Wilds","steamAppId":"753640","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["story-rich","adventure","2020"],"art":"079ae4a7ff4b5875adc5c63c4c0b84e5a3e6966b/header.jpg"},{"title":"Phantasy Star Online 2 New Genesis","steamAppId":"1056640","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["multiplayer","2020"],"art":"5e88c2de1891e5e97b6e178da835b536849f6b1d/header_alt_assets_22.jpg"},{"title":"Red Dead Online","steamAppId":"1404210","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP1004-CUSA08519_00-REDEMPTION000002","US":"UP1004-CUSA03041_00-REDEMPTION000002"},"psLabel":"PS4","altTitles":[],"year":2020,"tags":["open-world","multiplayer","action","2020"],"art":"header.jpg"},{"title":"STAR WARS Battlefront II","steamAppId":"1237950","stores":["steam","xbox"],"xboxBigId":"C0GWTPD0S8S1","xboxTitle":"STAR WARS™ Battlefront™ II","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["multiplayer","shooter","singleplayer","2020"],"art":"header.jpg"},{"title":"State of Decay 2: Juggernaut Edition","steamAppId":"495420","stores":["steam","xbox"],"xboxBigId":"9NT4X7P8B9NB","xboxTitle":"State of Decay 2: Juggernaut Edition","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["survival","open-world","multiplayer","2020"],"art":"header.jpg"},{"title":"The Sims 4","steamAppId":"1222670","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2020,"tags":["simulation","2020"],"art":"header.jpg"},{"title":"Wingspan","steamAppId":"1054490","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2723-PPSA20773_00-WINGSPAN0EU0PS5D","US":"EP2723-PPSA20773_00-WINGSPAN0EU0PS5D"},"psLabel":"PS5","altTitles":["Wingspan PS4 & PS5"],"year":2020,"tags":["strategy","2020"],"art":"header.jpg"},{"title":"Children of Morta","steamAppId":"330020","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4361-CUSA10646_00-CHILDRENOFMORTA0","US":"UP4361-CUSA10862_00-CHILDRENOFMORTA0"},"psLabel":"PS4","altTitles":[],"year":2019,"tags":["multiplayer","2019"],"art":"header.jpg"},{"title":"Darksiders Genesis","steamAppId":"710920","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4389-CUSA12979_00-DARKSIDERSSSEU00","US":"UP4389-CUSA12988_00-DARKSIDERSSSUS00"},"psLabel":"PS4","altTitles":[],"year":2019,"tags":["action","adventure","co-op","2019"],"art":"header.jpg"},{"title":"Destiny 2","steamAppId":"1085660","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2019,"tags":["open-world","multiplayer","2019"],"art":"0ccf0dc0a8c4ec078db7ab99ddc820b2fa884441/header.jpg"},{"title":"Hypnospace Outlaw","steamAppId":"844590","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP3999-CUSA19126_00-HYPNOSPACEOUTLEU","US":"UP4256-CUSA19129_00-HYPNOSPACEOUTLUS"},"psLabel":"PS4","altTitles":[],"year":2019,"tags":["simulation","2019"],"art":"header.jpg"},{"title":"Remnant: From the Ashes","steamAppId":"617290","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2019,"tags":["action","co-op","rpg","adventure","2019"],"art":"header.jpg"},{"title":"The Jackbox Party Pack 6","steamAppId":"1005300","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP8915-CUSA15870_00-JBGPARTYPACK6PS4","US":"UP2139-CUSA15888_00-JBGPARTYPACK6PS4"},"psLabel":"PS4","altTitles":[],"year":2019,"tags":["multiplayer","indie","2019"],"art":"header.jpg"},{"title":"Touhou Luna Nights","steamAppId":"851100","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0122-PPSA17752_00-TOUHOULUNANIGHTS","US":"UP0969-PPSA17751_00-TOUHOULUNANIGHTS"},"psLabel":"PS5","altTitles":[],"year":2019,"tags":["platformer","2019"],"art":"header.jpg"},{"title":"Bloons TD 6","steamAppId":"960090","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2018,"tags":["strategy","multiplayer","singleplayer","2018"],"art":"header.jpg"},{"title":"Conan Exiles Enhanced","steamAppId":"440900","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2018,"tags":["survival","open-world","2018"],"art":"710f42dec831fa88bcf736d0715152822231505f/header.jpg"},{"title":"Crash Bandicoot N. Sane Trilogy","steamAppId":"731490","stores":["steam","xbox"],"xboxBigId":"C27XPR5XDMFT","xboxTitle":"Crash Bandicoot™ N. Sane Trilogy","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2018,"tags":["2018"],"art":"header.jpg"},{"title":"Darksiders III","steamAppId":"606280","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4389-CUSA08798_00-DARKSIDERS3EU001","US":"UP4389-CUSA08880_00-DARKSIDERS3US001"},"psLabel":"PS4","altTitles":[],"year":2018,"tags":["action","singleplayer","2018"],"art":"header.jpg"},{"title":"Katamari Damacy REROLL","steamAppId":"848350","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0700-CUSA24205_00-KMDMCMGMMAINGAME","US":"UP0700-CUSA24361_00-KMDMCMGMMAINGAME"},"psLabel":"PS4","altTitles":[],"year":2018,"tags":["2018"],"art":"header.jpg"},{"title":"Mega Man X Legacy Collection","steamAppId":"743890","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA10713_00-RXAC100000000001","US":"UP0102-CUSA10785_00-RXAC100000000001"},"psLabel":"PS4","altTitles":[],"year":2018,"tags":["action","2d","2018"],"art":"header.jpg"},{"title":"Return of the Obra Dinn","steamAppId":"653530","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2741-CUSA16799_00-ROTODBASEGAME001","US":"UP2879-CUSA16867_00-ROTODBASEGAME001"},"psLabel":"PS4","altTitles":[],"year":2018,"tags":["story-rich","atmospheric","2018"],"art":"header.jpg"},{"title":"RimWorld","steamAppId":"294100","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2018,"tags":["survival","strategy","2018"],"art":"76e0613b8197327299d5dbabb0a7fd7828a689a2/header.jpg"},{"title":"Warhammer 40,000: Gladius - Relics of War","steamAppId":"489630","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2018,"tags":["strategy","multiplayer","2018"],"art":"3222d08a9992bd35d64d51cb308270af3c276428/header.jpg"},{"title":"Warhammer: Vermintide 2","steamAppId":"552500","stores":["steam","xbox"],"xboxBigId":"BXZWT67JBZJH","xboxTitle":"Warhammer: Vermintide 2","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2018,"tags":["co-op","multiplayer","2018"],"art":"d82d41d91f84794b7bf44ef4e35df13640a1ef55/header.jpg"},{"title":"We Happy Few","steamAppId":"320240","stores":["steam","xbox"],"xboxBigId":"BPR2TBS2KMQJ","xboxTitle":"We Happy Few","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2018,"tags":["adventure","open-world","survival","action","2018"],"art":"header.jpg"},{"title":"ARK: Survival Evolved","steamAppId":"346110","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["survival","multiplayer","open-world","2017"],"art":"header.jpg"},{"title":"Brawlhalla","steamAppId":"291550","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["multiplayer","fighting","2017"],"art":"7245c29fd18d60653b045b58de68aa8c4e097b1c/header_alt_assets_14.jpg"},{"title":"Fishing Planet","steamAppId":"380600","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["simulation","multiplayer","2017"],"art":"7fb05c7345e028dfdfec90b07fd43dc0c19a7114/header_alt_assets_21.jpg"},{"title":"Hello Neighbor","steamAppId":"521890","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0096-PPSA35154_00-HNREMASTERED0000","US":"UP0097-PPSA35090_00-HNREMASTERED0000"},"psLabel":"PS5","altTitles":[],"year":2017,"tags":["horror","first-person","story-rich","2017"],"art":"header.jpg"},{"title":"PUBG: BATTLEGROUNDS","steamAppId":"578080","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["survival","shooter","multiplayer","fps","2017"],"art":"841ea38bc58cabb70aef65365cf50bc2d79329d9/header.jpg"},{"title":"Rain World","steamAppId":"312520","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["atmospheric","survival","indie","2017"],"art":"dc5bd100e86dbdb088e7ff17cdb601e7eb2e00bc/header.jpg"},{"title":"Slime Rancher","steamAppId":"433340","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2149-CUSA11650_00-SLIMERANCHER0001","US":"UP2293-CUSA11587_00-SLIMERANCHER0001"},"psLabel":"PS4","altTitles":[],"year":2017,"tags":["adventure","singleplayer","open-world","2017"],"art":"header.jpg"},{"title":"Tom Clancy's Ghost Recon Wildlands","steamAppId":"460930","stores":["steam","xbox"],"xboxBigId":"C2N9CS4FS1QR","xboxTitle":"Tom Clancy's Ghost Recon Wildlands","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["open-world","shooter","multiplayer","singleplayer","co-op","2017"],"art":"36ca0e082902bb8b6f4f0f3ae20de41b1a3c54c6/header.jpg"},{"title":"UNO","steamAppId":"470220","stores":["steam","xbox"],"xboxBigId":"BNSDHDK45KBR","xboxTitle":"UNO™","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["multiplayer","2017"],"art":"b8741c3f32ce4560f33d6a7af256ec8c9828f285/header.jpg"},{"title":"World of Warships","steamAppId":"552990","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2017,"tags":["2017"],"art":"ff9ff26d35b84845cf97e2d1a8b6d3f7353811e0/header.jpg"},{"title":"DEAD RISING","steamAppId":"427190","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA04671_00-DEADRISING001PS4","US":"UP0102-CUSA04513_00-DEADRISING001PS4"},"psLabel":"PS4","altTitles":["Dead Rising"],"year":2016,"tags":["action","adventure","singleplayer","open-world","2016"],"art":"header.jpg"},{"title":"Darkest Dungeon","steamAppId":"262060","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP2483-CUSA05967_00-RHSDDPS4BND00001","US":"UP2619-CUSA05254_00-RHSDDPS400000001"},"psLabel":"PS4","altTitles":["Darkest Dungeon®"],"year":2016,"tags":["rpg","2016"],"art":"58cc9af814f8767242167a3f8ad013c1ac471074/header.jpg"},{"title":"Tom Clancy’s The Division","steamAppId":"365590","stores":["steam","xbox"],"xboxBigId":"BRGPD72KHM3Q","xboxTitle":"Tom Clancy’s The Division","psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2016,"tags":["open-world","multiplayer","action","2016"],"art":"e36fd6a73af2b20d6286633ee3a089acf53397ff/header.jpg"},{"title":"XCOM 2","steamAppId":"268500","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP1001-CUSA04530_00-XCOM200000000000","US":"UP1001-CUSA04552_00-XCOM200000000000"},"psLabel":"PS4","altTitles":["XCOM® 2"],"year":2016,"tags":["strategy","tactical","rpg","2016"],"art":"header.jpg"},{"title":"Barony","steamAppId":"371970","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2015,"tags":["multiplayer","2015"],"art":"0f8975e4b2af32eb0d68c309f1eff56d470e73dc/header.jpg"},{"title":"BeamNG.drive","steamAppId":"284160","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2015,"tags":["simulation","2015"],"art":"17f8af1312bc48e6cd90e5fb639d4981682af260/header.jpg"},{"title":"Cities: Skylines","steamAppId":"255710","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2015,"tags":["simulation","strategy","2015"],"art":"header.jpg"},{"title":"Darksiders II Deathinitive Edition","steamAppId":"388410","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP4389-PPSA23806_00-DARKSIDERS2PS5GP","US":"UP4389-PPSA23807_00-DARKSIDERS2PS5GP"},"psLabel":"PS5","altTitles":[],"year":2015,"tags":["action","adventure","rpg","open-world","2015"],"art":"header.jpg"},{"title":"SOMA","steamAppId":"282140","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2015,"tags":["horror","atmospheric","story-rich","sci-fi","2015"],"art":"header.jpg"},{"title":"Universe Sandbox","steamAppId":"230290","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2015,"tags":["simulation","2015"],"art":"d1ecf76fb9560f8e2527f7ba1e48a4cb6c5bb153/header.jpg"},{"title":"PAYDAY 2","steamAppId":"218620","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2013,"tags":["co-op","action","fps","multiplayer","2013"],"art":"c44949287e8ffa2518f01b5033b8431dd0f984e4/header.jpg"},{"title":"Path of Exile","steamAppId":"238960","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2013,"tags":["2013"],"art":"19a8acaddb5659ef3c1c91e5d6beb89abf10718d/header.jpg"},{"title":"Warframe","steamAppId":"230410","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2013,"tags":["action","2013"],"art":"5d14c0d5b8f09af3b7ee5f84aea51c1e0a357076/header.jpg"},{"title":"Star Trek Online","steamAppId":"9900","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2012,"tags":["sci-fi","2012"],"art":"52958e0d6ccd1f2397074b1d866513b5c5f49e79/header.jpg"},{"title":"Dead Rising 2: Off the Record","steamAppId":"45770","stores":["steam","ps"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{"IN":"EP0102-CUSA04673_00-DEADRISIN2OTRPS4","US":"UP0102-CUSA04273_00-DEADRISIN2OTRPS4"},"psLabel":"PS4","altTitles":["DEAD RISING 2 Off The Record","Dead Rising 2 Off The Record"],"year":2011,"tags":["action","open-world","adventure","2011"],"art":"header.jpg"},{"title":"EVE Online","steamAppId":"8500","stores":["steam","epic"],"xboxBigId":null,"xboxTitle":null,"psRegionProductIds":{},"psLabel":null,"altTitles":[],"year":2010,"tags":["open-world","adventure","2010"],"art":"fed1ea9b01dd6564101518a5201740fb44929fb4/header.jpg"}];
function registerSteamRow(row){
 const {art,...raw}=row;
 registerCatalogGame({...raw,id:'aaa-'+raw.steamAppId,expanded:true,artworkOverride:'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/'+raw.steamAppId+'/'+art});
}
for(const row of [...expansion,...additions])registerSteamRow(row);
const editionListings=[{"id":"gp-grand-theft-auto-the-trilogy-the-definitive-edition","slug":"grand-theft-auto-the-trilogy-the-definitive-edition","title":"Grand Theft Auto: The Trilogy – The Definitive Edition","stores":["steam","xbox","ps"],"xboxBigId":"9MXMJFNZMVWD","xboxTitle":"Grand Theft Auto: The Trilogy – The Definitive Edition","steamAppId":"","steamPackageId":"817628","year":2021,"artworkOverride":"https://store-images.s-microsoft.com/image/apps.24629.13891741615152497.1b51db0f-d07a-4f3e-99a9-33969e284e22.246aecc3-1c89-4dad-97a5-10815d8c0c26","tags":["open world","action","GTA","crime","San Andreas","Vice City","GTA III","GTA 3","trilogy"],"altTitles":[],"edition":"Trilogy bundle"},{"id":"gp-grand-theft-auto-iv","slug":"grand-theft-auto-iv","title":"Grand Theft Auto IV","stores":["xbox"],"xboxBigId":"BRQ2SCZCTXF2","xboxTitle":"Grand Theft Auto IV","steamAppId":"","steamPackageId":null,"year":2008,"artworkOverride":"https://store-images.s-microsoft.com/image/apps.32542.69304479265522151.5b8601c1-35b0-4bad-bcff-f51fb0ce43d8.c79f10c0-c283-400b-ba1e-3d9697084c66","tags":["open world","action","GTA","crime","GTA 4"],"altTitles":[],"edition":"Base game"}];
for(const g of editionListings)registerCatalogGame(g);
for(const row of collection)registerSteamRow({...row,recent:true});
for(const game of CATALOG){
 if(['12210','949230','1363080'].includes(game.steamAppId)){
   game.stores=game.stores.filter(s=>s!=='xbox');
   game.xboxBigId=null;game.xboxTitle=null;
 }
}
const sonyPins={"forza-horizon-6":{"IN":"UP6312-PPSA32152_00-0081086881064115","US":"UP6312-PPSA32152_00-0081086881064115"},"metal-gear-solid-delta-snake-eater":{"IN":"JP0101-PPSA15304_00-MGSDELTAMAINGAME","US":"JP0101-PPSA15304_00-MGSDELTAMAINGAME"},"horizon-forbidden-west-complete-edition":{"US":"UP9000-PPSA04072_00-FORBIDDENWESTPS5"},"the-last-of-us-part-i":{"US":"UP9000-PPSA03396_00-THELASTOFUSPART1"},"alan-wake-2":{"IN":"EP1464-PPSA02572_00-ALANWAKE20000000","US":"UP1477-PPSA02571_00-ALANWAKE20000000"},"armored-core-vi-fires-of-rubicon":{"US":"UP0700-PPSA06774_00-ARMOREDCORE60000"},"helldivers-2":{"IN":"EP9000-PPSA06016_00-HELLDIVERS200000","US":"UP9000-PPSA01413_00-HELLDIVERS200000"},"space-marine-2":{"IN":"EP4133-PPSA04451_00-SPACEMARINESII00","US":"UP4133-PPSA04452_00-SPACEMARINESII00"},"star-wars-jedi-survivor":{"US":"UP0006-CUSA33778_00-APPLEJACKGAME000"},"palworld":{"IN":"UP6360-PPSA23126_00-0112788005082769","US":"UP6360-PPSA23126_00-0112788005082769"},"sea-of-thieves":{"IN":"EP6311-PPSA17668_00-MINERVA000000000","US":"UP6312-PPSA17669_00-MINERVA000000000"},"forza-horizon-5":{"IN":"UP6312-PPSA22327_00-0629872585919347","US":"UP6312-PPSA22327_00-0629872585919347"},"f1-25":{"IN":"UP0006-PPSA24662_00-F12025PS5GAME000","US":"UP0006-PPSA24662_00-F12025PS5GAME000"},"tekken-8":{"US":"UP0700-PPSA10595_00-TEKKEN8000000000"},"mortal-kombat-1":{"IN":"EP1018-PPSA07571_00-MKONE00000000000","US":"UP1018-PPSA07570_00-MKONE00000000000"},"frostpunk-2":{"IN":"EP4361-PPSA16608_00-0409272951672325","US":"EP4361-PPSA16608_00-0409272951672325"},"persona-5-royal":{"IN":"EP0177-PPSA05110_00-P5RGAME000000000"},"death-stranding-2-on-the-beach":{"IN":"JP9000-PPSA02015_00-DS2OTB0000000001","US":"JP9000-PPSA02015_00-DS2OTB0000000001"},"farming-simulator-25":{"US":"EP4399-PPSA19644_00-FARMSIMULAT25PS5"},"ghost-of-yotei":{"IN":"UP9000-PPSA26344_00-GHOST2CE00000000","US":"UP9000-PPSA26344_00-GHOST2CE00000000"}};
const editionPins={"monster-hunter-wilds":{"IN":"UP0102-PPSA07862_00-MHWILDSSTANDARD0","US":"UP0102-PPSA07862_00-MHWILDSSTANDARD0"},"kingdom-come-deliverance-ii":{"IN":"EP4062-PPSA21704_00-KCD2MAINGAMEDSEU","US":"UP2047-PPSA21705_00-KCD2MAINGAMEDSUS"},"assassins-creed-shadows":{"IN":"EP0001-PPSA20397_00-GAME000000000000","US":"UP0001-PPSA20396_00-GAME000000000000"},"dying-light-the-beast":{"IN":"EP2911-PPSA24003_00-DLTHEBEASTP5EU00","US":"UP3050-PPSA24002_00-DLTHEBEASTP5US00"},"mafia-the-old-country":{"IN":"EP1001-PPSA14299_00-00000NEROPS5SIEE","US":"UP1001-PPSA14251_00-00000NEROPS5SIEA"},"doom-the-dark-ages":{"IN":"UP1003-PPSA20560_00-DTITAN0000000000","US":"UP1003-PPSA20560_00-DTITAN0000000000"},"marvels-spider-man-remastered":{"IN":"EP9000-PPSA01468_00-MARVELSSPIDERMAN","US":"UP9000-PPSA01467_00-MARVELSSPIDERMAN"},"sekiro-shadows-die-twice":{"IN":"EP0002-CUSA13801_00-SEKIROGAME000001","US":"UP0002-CUSA12047_00-SEKIROGAME000001"},"call-of-duty-black-ops-6":{"IN":"EP0002-PPSA07950_00-CODBO6CROSSGEN01","US":"UP0002-PPSA01649_00-CODBO6CROSSGEN01"},"split-fiction":{"IN":"UP0006-PPSA08560_00-SPLITSTANDARDED0","US":"UP0006-PPSA08560_00-SPLITSTANDARDED0"},"need-for-speed-unbound":{"IN":"EP0006-PPSA01717_00-NEEDFORSPEED2022","US":"UP0006-PPSA01716_00-NEEDFORSPEED2022"},"sid-meiers-civilization-vi":{"IN":"EP1001-CUSA15381_00-CIV6BASE00000000","US":"UP1001-CUSA15322_00-CIV6BASE00000000"},"sid-meiers-civilization-vii":{"IN":"UP1001-PPSA04203_00-CIV7CROSSGENPS50","US":"UP1001-PPSA04203_00-CIV7CROSSGENPS50"},"assassins-creed-odyssey":{"IN":"EP0001-CUSA09303_00-GAME000000000000","US":"UP0001-CUSA09311_00-GAME000000000000"},"assassins-creed-valhalla":{"IN":"EP0001-PPSA01490_00-GAME000000000000","US":"UP0001-PPSA01491_00-GAME000000000000"},"far-cry-6":{"IN":"EP0001-PPSA01870_00-FC6EDSTANDARD000","US":"UP0001-PPSA01876_00-FC6EDSTANDARD000"},"metaphor-refantazio":{"IN":"EP0177-PPSA20799_00-METAPHOREU000001","US":"UP0177-PPSA20800_00-METAPHORNA000001"},"final-fantasy-vii-rebirth":{"IN":"EP0082-PPSA08668_00-0783148264580163","US":"UP0082-PPSA08666_00-0783148264580163"},"dragons-dogma-2":{"IN":"EP0102-PPSA09664_00-DD2GAME000000000","US":"UP0102-PPSA09663_00-DD2GAME000000000"},"no-mans-sky":{"IN":"EP2034-PPSA01412_00-NOMANSSKYHG00001","US":"UP2034-PPSA02110_00-NOMANSSKYHG00001"},"path-of-exile-2":{"IN":"EP4956-PPSA22041_00-0205908300373942","US":"UP4781-PPSA22040_00-0829857219534790"},"little-nightmares":{"IN":"EP0700-PPSA10737_00-LITTLENIGHTMARES"},"grand-theft-auto-vi":{"IN":"EP1004-PPSA01547_00-GTAVISTANDARD001","US":"EP1004-PPSA01547_00-GTAVISTANDARD001"},"crimson-desert":{"IN":"UP4162-PPSA25286_00-0653729629077452","US":"UP4162-PPSA25286_00-0653729629077452"},"resident-evil-village":{"US":"UP0102-PPSA01556_00-VILLAGEFULLGAMEX"},"street-fighter-6":{"US":"UP0102-PPSA02632_00-SF600000STANDARD","IN":"EP0102-PPSA02633_00-SF600000STANDARD"},"the-jackbox-party-pack-11":{"US":"UP2139-PPSA29371_00-0098826392284174"},"horizon-zero-dawn-complete-edition":{"IN":"EP9000-CUSA10211_00-HRZCE00000000000","US":"UP9000-CUSA10237_00-HRZCE00000000000"},"grand-theft-auto-the-trilogy-the-definitive-edition":{"IN":"EP1004-PPSA05805_00-GTATRILOGYBUNDLE","US":"UP1004-PPSA05804_00-GTATRILOGYBUNDLE"},"horizon-forbidden-west-complete-edition":{"IN":"EP9000-PPSA17903_00-HFWCE00000000000","US":"UP9000-PPSA17905_00-HFWCE00000000000"},"the-last-of-us-part-i":{"IN":"EP9000-PPSA07642_00-THELASTOFUSPART1","US":"UP9000-PPSA03396_00-THELASTOFUSPART1"},"armored-core-vi-fires-of-rubicon":{"IN":"EP0700-PPSA06773_00-ARMOREDCORE60000","US":"UP0700-PPSA06774_00-ARMOREDCORE60000"},"titanfall-2":{"IN":"EP0006-CUSA04013_00-TITANFALL2RSPWN1","US":"UP0006-CUSA04027_00-TITANFALL2RSPWN1"},"star-wars-jedi-survivor":{"IN":"EP0006-PPSA07784_00-APPLEJACKGAME000","US":"UP0006-CUSA33778_00-APPLEJACKGAME000"},"the-last-of-us-part-ii-remastered":{"IN":"EP9000-PPSA15508_00-THELASTOFUSPART2","US":"UP9000-PPSA10662_00-THELASTOFUSPART2"},"palworld":{"IN":"UP6360-PPSA23126_00-0112788005082769","US":"UP6360-PPSA23126_00-0112788005082769"}};
for(const [slug,ids]of Object.entries(editionPins))sonyPins[slug]={...sonyPins[slug],...ids};
for(const game of CATALOG){
 if(sonyPins[game.slug])game.psRegionProductIds={...game.psRegionProductIds,...sonyPins[game.slug]};
}
for(const g of CATALOG){
  if(g.steamAppId==='1151640'){
    g.storeNote='Steam includes Complete Edition in the Remastered bundle.';
    g.epicStoreNote='On Epic, Complete Edition requires a redemption code.';
    g.relatedSlug='horizon-zero-dawn-remastered';
  }
  if((epicListings.has(g.slug)||indiaProducts.has(g.slug))&&!g.stores.includes('epic'))g.stores.push('epic');
  const edition=indiaEpicEdition(g.slug);
  if(edition)g.epicOtherIN=edition;
  if(g.steamAppId==='2561580'){
    g.storeNote='Compare the original Complete Edition separately.';
    g.relatedSlug='horizon-zero-dawn-complete-edition';
  }
  if(g.steamAppId==='17450')g.storeNote='Steam also lists the Ultimate Edition separately from the original game.';
  if(g.steamAppId==='12210'){g.storeNote='The Xbox base game is sold separately from the Complete Edition.';g.relatedSlug='grand-theft-auto-iv';}
  if(g.slug==='grand-theft-auto-iv'){g.storeNote='Xbox base game. Compare the Complete Edition on PC separately.';g.relatedSlug='grand-theft-auto-iv-the-complete-edition';}
  if(g.steamPackageId)g.storeNote='One bundle includes GTA III, Vice City and San Andreas. Prices are for all three games together.';
  if(['949230','1363080'].includes(g.steamAppId))g.storeNote='PC prices only. No standalone Xbox console purchase has been verified.';
}
const CATEGORY_PAGES = {
  '/platform/pc': {
    title: 'PC Game Prices & Price History — Steam & Epic Games | GamePulse',
    description: 'Compare PC game prices and historical lows across Steam and Epic Games Store. Track discounts and set price alerts on GamePulse.',
    h1: 'PC Game Prices (Steam & Epic Games)',
    filterFn: () => CATALOG.filter((g) => g.stores.includes('steam') || g.stores.includes('epic')),
  },
  '/platform/ps5': {
    title: 'PlayStation 5 Game Prices & PS Store Deals | GamePulse',
    description: 'Compare PS5 digital game prices on PlayStation Store alongside local physical disc retailers. Track historical lows on GamePulse.',
    h1: 'PlayStation 5 Game Prices & Deals',
    filterFn: () => CATALOG.filter((g) => g.stores.includes('ps') && g.psLabel!=='PS4'),
  },
  '/platform/playstation': {
    title:'All PlayStation game prices | GamePulse',
    description:'Browse PS4 and PS5 games. Open a game to compare regional store prices.',
    h1:'PlayStation games',
    filterFn: () => CATALOG.filter(g=>g.stores.includes('ps')),
  },
  '/platform/xbox': {
    title: 'Xbox Series X|S Game Prices & Xbox Store Deals | GamePulse',
    description: 'Compare Xbox Series X|S digital prices on Xbox Store and local physical game discs. Track historical lows on GamePulse.',
    h1: 'Xbox Series X|S Game Prices & Deals',
    filterFn: () => CATALOG.filter((g) => g.stores.includes('xbox')),
  },
  '/platform/physical-discs': {
    title: 'PS5 & Xbox Physical Game Disc Prices — Local Retailers | GamePulse',
    description: 'Compare boxed PS5 and Xbox Series X physical game disc prices across authorized local game retailers on GamePulse.',
    h1: 'Console Physical Game Disc Prices',
    filterFn: () => CATALOG.filter((g) => g.stores.includes('ps') || g.stores.includes('xbox')),
  },
};

const GENRE_LABELS = {
  rpg: 'RPG Games',
  'open-world': 'Open World Games',
  shooter: 'Shooter & FPS Games',
  horror: 'Horror & Survival Games',
  strategy: 'Strategy & RTS Games',
  soulslike: 'Soulslike Games',
  racing: 'Racing Games',
  fighting: 'Fighting Games',
  'co-op': 'Co-op & Multiplayer Games',
  simulation: 'Simulation & City Builder Games',
};

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatMoney(amount, region) {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) return 'Price unavailable';
  const val = Number(amount);
  if (val <= 0) return 'FREE';
  try {
    return new Intl.NumberFormat(region.locale, {
      style: 'currency',
      currency: region.currency,
      minimumFractionDigits: region.code==='IN'&&!Number.isInteger(val)?2:region.decimals,
      maximumFractionDigits: region.code==='IN'?2:region.decimals,
    }).format(val);
  } catch {
    return `${region.symbol}${val.toFixed(region.decimals)}`;
  }
}

function getGameArtworkUrl(game) {
  if(game.artworkOverride)return game.artworkOverride;
  const VERIFIED_ARTWORK = {
    'aaa-gta-vi': 'https://media-rockstargames-com.akamaized.net/mfe6/prod/__common/img/71d4d17edcd49703a5ea446cc0e588e6.jpg',
    '3764200': 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/3764200/ce5437442768e38eb575f205ab9397d0264017b0/header.jpg',
    '2483190': 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/2483190/27abb1584a118d50d0e3950fd48d557c51981db7/header.jpg',
    '3321460': 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/3321460/236f3814be7a97d86831800691b6096d449222a8/header.jpg',
    '3008130': 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/3008130/474a86847984d68aa1485734e450c0a86ada03b3/header.jpg',
    '1941540': 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1941540/d06980bb8f41737ca68da8eed40079347db09c84/header.jpg',
  };
  if (game.id && VERIFIED_ARTWORK[game.id]) return VERIFIED_ARTWORK[game.id];
  if (game.steamAppId && VERIFIED_ARTWORK[String(game.steamAppId)]) return VERIFIED_ARTWORK[String(game.steamAppId)];
  if (game.steamAppId) return `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${game.steamAppId}/header.jpg`;
  return 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/1245620/header.jpg';
}

function getGamePlatformLabels(game) {
  const list = [];
  if (game.stores.includes('steam') || game.stores.includes('epic') || game.steamAppId) list.push('PC');
  if (game.stores.includes('ps')) list.push(game.psLabel||'PS5');
  if (game.stores.includes('xbox')) list.push('Xbox');
  return list.length ? list : ['PC'];
}

function getGameStoreLabels(game) {
  const list = [];
  if (game.stores.includes('steam') || game.steamAppId) list.push('Steam');
  if (game.stores.includes('epic')) list.push('Epic Games');
  if (game.stores.includes('ps')) list.push('PlayStation');
  if (game.stores.includes('xbox')) list.push('Xbox');
  return list;
}

function formatOxford(items) {
  if (items.length <= 1) return items[0] || '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

const shops=['steam','epic','xbox','ps'];
const snapshotKey=code=>'gp9:catalog:'+code;
const catalogKey=code=>new Request('https://gamepulse-edge-cache.workers.dev/r18/catalog/'+code);
async function boundedFetch(url,options={}) {
  const ctrl=new AbortController(), timer=setTimeout(()=>ctrl.abort(),3500);
  try { return await fetch(url,{...options,signal:ctrl.signal}); }
  finally { clearTimeout(timer); }
}
async function cachedJSON(key) {
  try { const r=await caches.default.match(key); return r ? await r.json() : null; }
  catch { return null; }
}
async function cacheJSON(key,obj,ttl){
  try {await caches.default.put(key,Response.json(obj,{headers:{'Cache-Control':'public, max-age='+ttl}}));}
  catch { console.warn('GamePulse edge cache unavailable'); }
}
function acceptsPS(o,g,r) {
  if(g.slug==='horizon-forbidden-west-complete-edition'&&!String(o.productId).includes('HFWCE'))return false;
  if(g.slug==='the-last-of-us-part-ii-remastered'&&!String(o.productId).includes('-PPSA'))return false;
  const pin=g.psRegionProductIds?.[r.code], id=o.productId || o.url?.split('/product/')[1]?.split('?')[0];
  if((g.expanded||sonyPins[g.slug]?.[r.code])&&pin&&pin!==id)return false;
  if(editionPins[g.slug]?.[r.code])return o.editionVerified===true&&id===pin&&o.url==='https://store.playstation.com/'+r.psLocale+'/product/'+pin;
  if(g.slug==='horizon-zero-dawn-complete-edition'&&!String(id).includes('HRZCE00000000000'))return false;
  if(g.slug==='ghost-of-yotei'&&id==='UP9000-PPSA26344_00-GHOST2CE00000000')return o.psPlatformVersion==='PS5 · Complete Edition';
  if (g.slug==='crimson-desert' && r.code==='IN' && id!==pin) return false;
  return (!o.title && !!id) || edgeIsStandaloneTitle(o.title,g.title,g.altTitles);
}
function offerExpiry(o){
  const dates=[o.expiresAt,o.endDate,o.saleEndsAt].filter(Boolean);
  if(dates.some(d=>!Number.isFinite(Date.parse(d))))return 'invalid';
  return dates.sort((a,b)=>Date.parse(a)-Date.parse(b))[0];
}
function choose(game,region,key,old,o){
  if(!shops.includes(key)|| !game.stores.includes(key) && !(key==='steam'&&game.steamAppId)&&!(key==='epic'&&game.steamAppId&&String(o?.matchedSteamId)===String(game.steamAppId)))return old;
  if(!o || o.verified!==true || !validateVerifiedOffer(o,game,region.currency))return old;
  if(o.currency && String(o.currency).toUpperCase()!==region.currency)return old;
  if(o.country && o.country!==region.code)return old;
  if(o.url && (typeof o.url!=='string'|| !/^https:\/\//i.test(o.url)))return old;
  if(/trial|subscription|ps[_ -]?plus|game[_ -]?pass|member|rental/i.test(o.priceType||''))return old;
  if(!o.price && !/^(free_to_play|free_to_keep|giveaway)$/i.test(o.priceType||''))return old;
  if(key==='ps' && !acceptsPS(o,game,region))return old;
  if(key==='xbox' && (!game.xboxBigId || o.bigId!==game.xboxBigId || o.productId!==game.xboxBigId || o.currency!==region.currency))return old;
  if(key==='steam'&&requiresPackage(game.steamAppId)&&!o.packageId)return old;
  if(key==='steam'&&game.steamPackageId){
    if(o.productId!=='sub/'+game.steamPackageId||o.url!=='https://store.steampowered.com/sub/'+game.steamPackageId+'/')return old;
  }else if(key==='steam' && (!game.steamAppId || String(o.productId)!==String(game.steamAppId) ||
    o.url!=='https://store.steampowered.com/app/'+game.steamAppId+'/' || o.currency!==region.currency))return old;
  if(key==='epic' && epicReviewReason(game.slug,region.code) && o.epicPurchaseVerified!==true)return old;
  if(key==='epic' && (o.currency!==region.currency || (o.epicSlug && o.epicSlug!==game.slug)))return old;
  if(key==='epic'&&o.matchedSteamId&&String(o.matchedSteamId)!==String(game.steamAppId))return old;
  if(key==='epic' && o.title && !edgeIsStandaloneTitle(o.title,game.title,game.altTitles))return old;
  const t=Date.parse(o.verifiedAt), end=offerExpiry(o);
  if(!Number.isFinite(t)||t>Date.now()+300000||Date.now()-t>=21600000||end&&!(Date.parse(end)>Date.now())||old&&Date.parse(old.verifiedAt)>t)return old;
  const regular=Number.isFinite(o.regular)&&o.regular>=o.price?o.regular:o.price;
  const historyLow=Math.min(o.price,...[o.historyLow,old?.historyLow].filter(n=>Number.isFinite(n)&&n>=0));
  return {...o,expiresAt:end,regular,historyLow,trackedLow:o.trackedLow??old?.trackedLow??null,cut:regular?Math.round(100*(regular-o.price)/regular):0,currency:region.currency};
}
function combine(g,r,...sources){
  const row={};
  for(const src of sources){
    if(!src)continue;
    for(const k of shops){
      const o=choose(g,r,k,row[k],src[k]);
      if(o)row[k]=o;
    }
    const restriction=src.steamRestriction;
    const age=Date.now()-Date.parse(restriction?.verifiedAt);
    if(g.steamAppId && restriction?.productId===g.steamAppId && restriction.country===r.code &&
       age>=-300000 && age<3600000 && (!row.steamRestriction||Date.parse(restriction.verifiedAt)>Date.parse(row.steamRestriction.verifiedAt)))
      row.steamRestriction=restriction;
    const alt=src.steamAlternative;
    if(alt && validAlternative(g.steamAppId,alt,r) &&
       (!row.steamAlternative||Date.parse(alt.verifiedAt)>=Date.parse(row.steamAlternative.verifiedAt)))row.steamAlternative=alt;
    if(Array.isArray(src.physical)){
      const items=src.physical.filter(o=>{
        const age=Date.now()-Date.parse(o?.verifiedAt), end=o&&offerExpiry(o);
        return o?.verified===true && validateVerifiedOffer(o,g,r.currency) && o.price>0 &&
          (!o.country||o.country===r.code) && /^https:\/\//i.test(o.url) &&
          age>=-300000 && age<86400000 && (!end||Date.parse(end)>Date.now());
      });
      if(items.length&&(!row.physical||Date.parse(items[0].verifiedAt)>=Date.parse(row.physical[0].verifiedAt)))row.physical=items;
    }
  }
  if(row.steamRestriction){
    const t=Date.parse(row.steamRestriction.verifiedAt);
    for(const k of ['steam','steamAlternative']){
      if(Date.parse(row[k]?.verifiedAt)>t)delete row.steamRestriction;
      else delete row[k];
    }
  }
  return row;
}
// Preserve the existing coverage count for free games, physical copies and alternatives.
function hasOffer(row){
  return shops.some(k=>row?.[k])||!!row?.steamAlternative||!!row?.physical?.length;
}
function sanitizeMap(db,r){
  const result={};
  for(const g of CATALOG){
    const row=combine(g,r,db?.[g.id]);
    if(Object.keys(row).length)result[g.id]=row;
  }
  return result;
}
async function readSnapshot(r,env){
  try {return sanitizeMap((await env?.GAMEPULSE_PRICES?.get(snapshotKey(r.code),'json'))?.offers,r);}
  catch{console.warn('Could not read regional KV snapshot');return {};}
}
// Explicit, one-way links only. A related page alone does not establish an Epic offer.
const epicEditions=new Map([
  ['horizon-zero-dawn-complete-edition',{
    game:GAMES_BY_SLUG.get('horizon-zero-dawn-remastered'),
    productId:epicListings.get('horizon-zero-dawn-remastered').offerId, label:'Remastered Edition'
  }]
]);
function relatedEdition(g,region){
  const alt=region.code==='IN' && g.epicOtherIN;
  if(!alt)return epicEditions.get(g.slug);
  return {game:{...alt,stores:['epic']},productId:alt.offerId,label:alt.label};
}
function chooseRelatedEpic(link,region,previous,source){
  if(!link||!source?.productId||source.epicSlug!==link.game.slug)return previous;
  if(link.game.offerId && (region.code!=='IN'||source.country!=='IN'||source.url!==link.game.url||
      source.productId!==link.productId||source.title!==link.game.title))return previous;
  // Direct Epic offers have a fixed product ID. IsThereAnyDeal uses UUIDs,
  // with a Steam ID or exact title that choose() checks against the other game.
  const backup=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(source.productId);
  if(source.productId!==link.productId&&!(backup&&(source.matchedSteamId||source.title)))return previous;
  return choose(link.game,region,'epic',previous,source);
}
function withEpicEdition(g,region,row,map,live){
  const link=relatedEdition(g,region);
  if(!link||row?.epic)return row;
  const saved=chooseRelatedEpic(link,region,null,map[link.game.id]?.epic);
  const offer=chooseRelatedEpic(link,region,saved,live);
  if(!offer)return row;
  // Project a display-only price after validation, outside the snapshot and history.
  return {...row,epicAlternative:{
    title:link.label,price:offer.price,currency:offer.currency,country:region.code,
    verifiedAt:offer.verifiedAt,expiresAt:offer.expiresAt,
    url:link.game.url||epicListings.get(link.game.slug).url
  }};
}
async function detail(g,r,b,ctx,env,map,steamTask=null){
  const key=new Request('https://gamepulse-edge-cache.workers.dev/'+BUILD_VERSION+'/detail/'+r.code+'/'+g.slug);
  let fresh=await cachedJSON(key);
  if(fresh && (!fresh.offers || Object.keys(combine(g,r,fresh.offers)).length<Object.keys(fresh.offers).length))fresh=null;
  if(fresh?.relatedEpic && !chooseRelatedEpic(relatedEdition(g,r),r,null,fresh.relatedEpic))fresh=null;
  if(!fresh){
    const data=await fetchSingleGameDeepLivePrices(g,r,b,ctx,env,null,steamTask);
    fresh={offers:combine(g,r,data)};
    if(!fresh.offers.epic && data.relatedEpic){
      fresh.relatedEpic=chooseRelatedEpic(relatedEdition(g,r),r,null,data.relatedEpic);
    }
    await cacheJSON(key,fresh,Object.keys(fresh.offers).length?300:45);
  }
  const catalog=await map;
  return withEpicEdition(g,r,combine(g,r,catalog[g.id],fresh.offers),catalog,fresh.relatedEpic);
}

// Each country gets a short page cache and a separate last-known-good snapshot.
// The latter never extends an individual offer's verification time.
const backupKey=c=>new Request('https://gamepulse-edge-cache.workers.dev/r18/previous/'+c);
function mergeOffers(region,...maps){
  const out={};
  for(const game of CATALOG){
    const row=combine(game,region,...maps.map(db=>db?.[game.id]));
    if(Object.keys(row).length)out[game.id]=row;
  }
  return out;
}
function completeCatalogue(db){
  return CATALOG.every(g=>{
    const row=db[g.id];
    return row&&shops.some(k=>row[k])&&(!g.stores.includes('ps')||row.ps)&&
      (!g.stores.includes('xbox')||row.xbox)&&(g.steamAppId!=='3240220'||row.steam);
  });
}
function homeCacheSeconds(db){
  if(!completeCatalogue(db))return 0;
  let limit=Date.now()+60000;
  for(const row of Object.values(db))for(const key of shops){
    const o=row[key];if(!o)continue;
    limit=Math.min(limit,Date.parse(o.verifiedAt)+21600000);
    const end=offerExpiry(o);
    if(end)limit=Math.min(limit,Date.parse(end));
  }
  return Math.max(0,Math.floor((limit-Date.now())/1000));
}
function readySnapshot(db){
  const rows=Object.values(db);
  return rows.length>=CATALOG.length*0.95&&rows.filter(r=>r.steam).length>=490&&
    rows.filter(r=>r.xbox).length>=290&&rows.filter(r=>r.ps).length>=280&&rows.some(r=>r.epic);
}
function lookupTTL(db){
  const rows=Object.values(db);
  const count=k=>rows.filter(r=>r[k]&&Date.now()-Date.parse(r[k].verifiedAt)<3600000).length;
  if(rows.length<CATALOG.length*0.8)return 3;
  if(count('xbox')<250||count('steam')<400)return 18;
  return count('ps')<275?8:count('ps')<290?30:240;
}
async function saveRegion(region,db){
  if(!Object.keys(db).length)return;
  await Promise.all([cacheJSON(backupKey(region.code),db,21600),cacheJSON(catalogKey(region.code),db,lookupTTL(db))]);
}
async function fetchUnifiedCatalogLiveMap(region,...args){
  const db=await loadRegionalOffers(region,...args);
  let display=db;
  for(const slug of epicEditions.keys()){
    const game=GAMES_BY_SLUG.get(slug);
    const row=withEpicEdition(game,region,db[game.id],db);
    if(!row?.epicAlternative)continue;
    if(display===db)display={...db};
    display[game.id]=row;
  }
  return display;
}
async function loadRegionalOffers(region,backendUrl,ctx,timeoutMs=2800,env=null,forceRefresh=false,focus=null){
  const code=region.code;
  let partial;
  if(!forceRefresh){
    const cached=await cachedJSON(catalogKey(code));
    if(cached){
      const current=sanitizeMap(cached,region);
      if(readySnapshot(current)&&(!['IN','US'].includes(code)||completeCatalogue(current)))return current;
      partial=current;
    }
  }
  const [previous,snapshot]=await Promise.all([cachedJSON(backupKey(code)),readSnapshot(region,env)]);
  const seed=mergeOffers(region,partial,previous,snapshot);
  // Refresh a copy so late results cannot change a response while it renders.
  const progress={...seed};
  let publish;
  const firstPrices=new Promise(resolve=>{publish=resolve;});
  const job=refreshRegion(region,backendUrl,ctx,timeoutMs,env,progress,false,
    !forceRefresh&&ctx?.waitUntil?publish:null).catch(()=>sanitizeMap(progress,region));
  if(forceRefresh)return job;
  const save=job.then(db=>saveRegion(region,db)).catch(()=>{});
  if(!ctx?.waitUntil){await save;return job;}
  ctx.waitUntil(save);
  // A missing offer elsewhere should not block a verified game.
  if(focus&&canPreview(focus,region,seed))return seed;
  const rows=Object.values(seed);
  if(!focus&&readySnapshot(seed))return seed;
  // On a cold visit the storefront may still be filling. Send any verified
  // prices already collected, then allow the same job to complete off-page.
  let timer;
  try{
    return await Promise.race([job,firstPrices,new Promise(resolve=>{
      timer=setTimeout(()=>resolve(sanitizeMap(progress,region)),rows.length>=100?1400:Math.min(timeoutMs,4000));
    })]);
  }finally{clearTimeout(timer);}
}
async function refreshRegion(region,backendUrl,ctx,timeoutMs,env,resultMap,backendOnly=false,publish=null){
  const countryCode=region.code;
  const cleanBackend = String(backendUrl || '').replace(/\/+$/, '');
  const hasBackend = Boolean(cleanBackend && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(cleanBackend));

  const nowIso = new Date().toISOString();

  const edgePsBatchPromise = backendOnly?null:fetchEdgePsDealsBatch(region, ctx, env).catch(() => ({}));

  if (hasBackend) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(6500,timeoutMs));
    try {
      const res = await fetch(`${cleanBackend}/api/catalog/live-prices?country=${encodeURIComponent(countryCode)}`, {
        signal: controller.signal,
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.bySlug&&(!json.country||json.country===countryCode)) {
          for (const [slug, entry] of Object.entries(json.bySlug)) {
            const game = GAMES_BY_SLUG.get(slug);
            if (!game || !entry?.stores) continue;
            const cleanStores = combine(game,region,resultMap[game.id],{steamAlternative:entry.stores.steamAlternative,steamRestriction:entry.stores.steamRestriction});
            for (const [storeKey, offer] of Object.entries(entry.stores)) {
              if (shops.includes(storeKey) && validateVerifiedOffer(offer, game, region.currency)) {
                cleanStores[storeKey] = choose(game,region,storeKey,cleanStores[storeKey],{
                  ...offer,
                  verifiedAt: offer.verifiedAt,
                });
              }
            }
            if (Object.keys(cleanStores).length) {
              resultMap[game.id] = cleanStores;
            }
          }
        }
      }
    } catch {} finally {
      clearTimeout(timer);
    }
  }

  if(backendOnly)return sanitizeMap(resultMap,region);
  // A useful catalogue can render while slower console recovery finishes.
  if(publish&&Object.keys(resultMap).length>=CATALOG.length*0.9&&Object.values(resultMap).filter(r=>r.xbox).length>=290){
    const early=sanitizeMap(resultMap,region);
    if(Object.keys(early).length>=CATALOG.length*0.9)publish(early);
  }
  const edgePsBatch = await edgePsBatchPromise;
  for (const [gid, psOffer] of Object.entries(edgePsBatch || {})) {
    const game = CATALOG.find((g) => g.id === gid);
    if (!game) continue;
    if (!resultMap[gid]) resultMap[gid] = {};
    if (validateVerifiedOffer(psOffer, game, region.currency)) {
      resultMap[gid].ps = choose(game,region,"ps",resultMap[gid].ps,psOffer);
    }
  }

  // A fast Steam response can mask a late Xbox batch. Recover it independently.
  const missingXbox=CATALOG.filter(g=>g.xboxBigId&&!resultMap[g.id]?.xbox).map(g=>g.xboxBigId);
  const needXbox=hasBackend&&missingXbox.length>0;
  if (needXbox || Object.keys(resultMap).length < 25) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(8000,timeoutMs));
    try {
      const steamIds = Object.keys(resultMap).length < 25 ? CATALOG.map(g=>g.steamAppId).filter(Boolean) : [];
      const xboxIds = needXbox ? missingXbox : [];
      const groups=[];
      for(let i=0;i<xboxIds.length;i+=32) groups.push(xboxIds.slice(i,i+32));
      const read = url => fetch(url,{signal:controller.signal}).then(r=>r.ok?r.json():{}).catch(()=>({}));
      const [steamParts,...batches]=await Promise.all([
        Promise.all(Array.from({length:Math.ceil(steamIds.length/80)},(_,i)=>read(`https://store.steampowered.com/api/appdetails?appids=${steamIds.slice(i*80,i*80+80).join(',')}&cc=${countryCode}&filters=price_overview`))),
        ...groups.map(ids=>read(`${cleanBackend}/api/xbox/batch?market=${countryCode}&bigIds=${ids.join(',')}`))
      ]);
      const steamJson=Object.assign({},...steamParts);
      const xboxById = new Map(batches.flatMap(b=>b?.market===countryCode?Object.entries(b.prices||{}):[]));
      for (const game of CATALOG) {
        const bucket = resultMap[game.id] || {};
        if (game.steamAppId && steamJson?.[game.steamAppId]?.success) {
          const po = steamJson[game.steamAppId]?.data?.price_overview;
          if (po && typeof po.final === 'number' && po.final > 0) {
            const sPrice = +(po.final / 100).toFixed(2);
            const sCut = po.discount_percent || 0;
            const candidate = {
              productId: String(game.steamAppId),
              price: sPrice,
              regular: +(po.initial / 100).toFixed(2) || sPrice,
              cut: sCut,
              priceType: sCut > 0 ? 'discounted' : 'standard',
              currency: po.currency,
              url: `https://store.steampowered.com/app/${game.steamAppId}/`,
              verified: true,
              liveDirect: true,
              verifiedAt: nowIso,
            };
            if (validateVerifiedOffer(candidate, game, region.currency)) {
              bucket.steam = choose(game,region,"steam",bucket.steam,candidate);
            }
          }
        }
        if (game.xboxBigId && xboxById.has(game.xboxBigId)) {
          const xCand = xboxById.get(game.xboxBigId);
          if (validateVerifiedOffer(xCand, game, region.currency)) {
            bucket.xbox = choose(game,region,"xbox",bucket.xbox,xCand);
          }
        }
        if (Object.keys(bucket).length) {
          resultMap[game.id] = bucket;
        }
      }
    } catch {} finally {
      clearTimeout(timer);
    }
  }

  const clean = sanitizeMap(resultMap,region);

  return clean;
}

function coverage(db){
  return CATALOG.map(g=>{
    const row=db[g.id]||{};
    const prices=shops.map(k=>row[k]?.price??(k==='steam'&&row.steamRestriction?'Region restricted':k==='steam'&&row.steamAlternative?'Other edition':g.stores.includes(k)?'Missing':'—'));
    return [g.title,...prices];
  });
}
async function runScheduledBackgroundSync(env,ctx){
  const primary=REGIONS[String(env.DEFAULT_COUNTRY||'IN').toUpperCase()]||REGIONS.IN;
  const markets=[...new Set([primary.code,'IN','US'])];
  const results=await Promise.allSettled(markets.map(code=>syncMarket(env,ctx,REGIONS[code],code!==primary.code)));
  for(const [i,result] of results.entries()){
    if(result.status==='rejected')console.warn('Snapshot update failed',markets[i],result.reason?.message);
  }
  if(results[0].status==='rejected')throw results[0].reason;
  return results[0].value;
}
// Keep the four-game rotation intact. Spend one extra lookup on a missing
// or aging price, with a cooldown for titles unavailable in this market.
function priorityLookup(map, attempts, now, start){
  let best;
  for(let i=0;i<CATALOG.length;i++){
    const game=CATALOG[(start+i)%CATALOG.length];
    if(now-(attempts[game.id]||0)<3600000)continue;
    for(const store of shops){
      if(!game.stores.includes(store)||(store==='steam'&&!game.steamAppId))continue;
      const offer=map[game.id]?.[store];
      const age=offer?now-Date.parse(offer.verifiedAt):Infinity;
      if(age<3600000||(!offer?.cut&&age<10800000))continue;
      const score=(offer?.cut?3:!offer?2:1)+(game.players>0?0.5:0);
      if(!best||score>best.score)best={game,store,score};
    }
  }
  return best;
}
async function syncMarket(env,ctx,r,backendOnly){
  const kv=env.GAMEPULSE_PRICES;
  if(!kv)throw Error('Add the GAMEPULSE_PRICES KV binding before enabling Cron.');
  const b=env.BACKEND_URL||DEFAULT_BACKEND_URL;
  const key=snapshotKey(r.code);
  const previous=await kv.get(key,'json')||{};
  const start=Number(previous.cursor)||0;
  const steamPage=Number(previous.steamPage)||1;
  const steamTask=backendOnly?steamPage:steamRotation(env,r,b,steamPage).catch(()=>{console.warn('Steam rotation paused');return steamPage;});
  const seed=mergeOffers(r,previous.offers,await cachedJSON(backupKey(r.code)));
  const map=await refreshRegion(r,b,ctx,4500,env,seed,backendOnly);
  const recovery=await recoverMarket(CATALOG,map,r,previous.status?.recovery,combine);
  const batch=backendOnly?[]:Array.from({length:4},(_,i)=>CATALOG[(start+i)%CATALOG.length]);
  const nextCursor=(start+batch.length)%CATALOG.length;
  const pending=[];
  for(let i=0;i<batch.length;i+=2){
    await Promise.all(batch.slice(i,i+2).map(async g=>{
      const row=map[g.id]||{};
      const wanted=new Set(shops.filter(k=>g.stores.includes(k)&&(!row[k]||Date.now()-Date.parse(row[k].verifiedAt)>3*3600000)));
      if(g.stores.includes('ps')||g.stores.includes('xbox'))wanted.add('physical');
      if(!wanted.size)return;
      const fresh=await fetchSingleGameDeepLivePrices(g,r,b,ctx,env,wanted);
      map[g.id]=combine(g,r,row,fresh);
      for(const k of wanted)if(!map[g.id][k])pending.push(g.slug+'/'+k);
    }));
  }
  const now=Date.now();
  const attempts=Object.fromEntries(Object.entries(previous.attempts||{}).filter(([,t])=>now-t<3600000));
  if(!backendOnly){
    for(const g of batch)attempts[g.id]=now;
    const retry=priorityLookup(map,attempts,now,nextCursor);
    if(retry){
      const {game,store}=retry;
      attempts[game.id]=now;
      const fresh=await fetchSingleGameDeepLivePrices(game,r,b,ctx,env,new Set([store])).catch(()=>({}));
      map[game.id]=combine(game,r,map[game.id],fresh);
      if(!map[game.id][store])pending.push(game.slug+'/'+store);
      batch.push(game);
    }
  }
  const offers=sanitizeMap(map,r);
  if(!Object.values(offers).some(hasOffer))throw Error('No current prices — retained previous snapshot');
  const history=previous.history||{};
  for(const g of CATALOG){
    const oldId=previous.offers?.[g.id]?.xbox?.productId;
    if(oldId && oldId!==g.xboxBigId) delete history[g.id+':xbox'];
  }
  for(const g of CATALOG){
    for(const k of shops){
      const o=offers[g.id]?.[k];
      if(!o)continue;
      const id=priceHistoryId(g,k,r.code), points=history[id]||[], last=points.at(-1);
      const t=Date.parse(o.verifiedAt);
      if(!last||t>last[0]&&o.price!==last[1])points.push([t,o.price]);
      history[id]=points.slice(-365);
      o.trackedLow=recordedLow(history[id]);
      o.historyLow=Math.min(o.historyLow,...history[id].map(p=>p[1]).filter(v=>v>0));
    }
  }
  const status={time:new Date().toISOString(),country:r.code,build:BUILD_VERSION,
    recovery,checked:batch.map(g=>g.slug),pending,covered:Object.values(offers).filter(hasOffer).length};
  const nextSteamPage=await steamTask;
  const changes=recordChanges(previous,offers,CATALOG,shops,status);
  await kv.put(key,JSON.stringify({offers,history,changes,status,steamPage:nextSteamPage,attempts,cursor:nextCursor}));
  await saveRegion(r,offers);
  console.log(JSON.stringify(status));
  return status;
}
function priceHistoryId(g,k,country){
  if(k==='steam'&&(g.steamAppId==='4384550'||requiresPackage(g.steamAppId)))return g.id+':steam:base:'+g.steamAppId;
  if(g.steamAppId==='3240220'&&['ps','xbox'].includes(k))return 'aaa-271590:'+k;
  if(k==='ps'&&editionPins[g.slug]?.[country])return g.id+':ps:'+editionPins[g.slug][country];
  return g.id+':'+k+(g.slug==='ghost-of-yotei'&&k==='ps'&&['IN','US'].includes(country)?':complete':'');}
async function historyBlock(game,r,env){
  if(!env.GAMEPULSE_PRICES)return '';
  let data;
  try{data=(await env.GAMEPULSE_PRICES.get(snapshotKey(r.code),'json'))?.history;}catch{return '';}
  const sections=[];
  for(const [k,name] of Object.entries({steam:'Steam',epic:'Epic Games',ps:'PlayStation',xbox:'Xbox'})){
    if(game.stores&&!game.stores.includes(k)&&k!=='epic')continue;
    const raw=data?.[priceHistoryId(game,k,r.code)];
    if(!Array.isArray(raw))continue;
    const pts=raw.filter(p=>Array.isArray(p)&&Number.isFinite(p[0])&&p[0]>0&&p[0]<=Date.now()&&Number.isFinite(p[1])&&p[1]>=0);
    if(!pts.length)continue;
    const date=t=>new Date(t).toISOString().slice(0,16).replace('T',' ');
    const min=pts.reduce((p,x)=>x[1]<p[1]?x:p),max=Math.max(1,...pts.map(x=>x[1]));
    const dx=t=>Math.round(6+488*(t-pts[0][0])/Math.max(1,pts.at(-1)[0]-pts[0][0]));
    const dy=v=>Math.round(86-78*v/max);
    const path=pts.map(([t,v],i)=>i?'H'+dx(t)+' V'+dy(v):'M6 '+dy(v)).join(' ');
    const graph=pts.length<2?'<p>First observation saved. A chart appears after a price change.</p>':
      '<svg role="img" aria-label="Recorded price changes" viewBox="0 0 500 92" width="100%"><path stroke="#5eead4" fill="none" stroke-width="3" d="'+path+'"/></svg>';
    sections.push(`<details style="margin:10px 0"><summary style="cursor:pointer">${name} · Lowest recorded ${formatMoney(min[1],r)} on ${date(min[0])} UTC</summary>${graph}<ol style="max-height:144px;overflow:auto">${pts.slice().reverse().map(([t,v])=>'<li>'+date(t)+' UTC · '+formatMoney(v,r)+'</li>').join('')}</ol></details>`);
  }
  return sections.length?'<section style="background:#11192d;color:#d9e3ff;padding:16px;border-radius:14px;font-size:14px"><h3 style="font-weight:bold">Recorded price changes · '+r.currency+'</h3>'+sections.join('')+'</section>':'';
}

async function report(request,env,r,csv){
  const headers={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex','X-Content-Type-Options':'nosniff'};
  const secret=env.GAMEPULSE_ADMIN_PASSWORD;
  if(!secret||secret.length<24)return new Response('Not found',{status:404,headers});
  const expected='Basic '+btoa('admin:'+secret);
  const hash=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
  const [a,b]=await Promise.all([hash(expected),hash(request.headers.get('Authorization')||'')]);
  if(a.reduce((n,x,i)=>n|(x^b[i]),0)!==0)return new Response('Sign in',{status:401,headers:{...headers,'WWW-Authenticate':'Basic realm="GamePulse report"'}});
  const data=await env.GAMEPULSE_PRICES?.get(snapshotKey(r.code),'json');
  const rows=coverage(sanitizeMap(data?.offers,r));
  const labels=['Game','Steam','Epic','Xbox','PlayStation'];
  const summary=labels.slice(1).map((k,i)=>k+' '+rows.filter(row=>typeof row[i+1]==='number').length+'/'+rows.filter(row=>row[i+1]!=='—').length).join(' · ');
  if(csv)return new Response([labels,...rows].map(row=>row.map(x=>'"'+String(x).replaceAll('"','""')+'"').join(',')).join('\r\n'),{headers:{...headers,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="coverage.csv"'}});
  return new Response(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>GamePulse coverage</title>
  <style>body{background:#0b1020;color:#eef;font:16px system-ui;max-width:980px;margin:auto;padding:3%}a,b{color:#6ee7cb}table{width:100%;text-align:left}td,th{padding:9px;border-bottom:1px solid #334155}th{background:#24224b;position:sticky;top:0}.miss{color:#fcb27c}</style>
  <h1>GamePulse · ${r.code} / ${r.currency}</h1><b>${summary}</b>
  <p>Last saved sync · ${escapeHtml(data?.status?.time||'No snapshot yet. Check KV and Cron settings.')}</p>
  <p>Last batch · ${escapeHtml(data?.status?.checked?.join(', ')||'—')}</p>
  <p>Still missing in that batch · ${escapeHtml(data?.status?.pending?.join(', ')||'—')}</p>
  <p>Missing means no current quote. A dash means the store is outside this game’s configured list.</p>
  <a href="/coverage.csv?country=${r.code}">Download CSV</a><div style="overflow:auto"><table><tr>${labels.map(v=>'<th>'+v+'</th>').join('')}</tr>${rows.map(row=>'<tr>'+row.map(v=>'<td class="'+(v==='Missing'?'miss':'')+'">'+escapeHtml(String(v))+'</td>').join('')+'</tr>').join('')}</table></div>`,{headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
}

function buildSsrGameOffers(game, region, liveData = {}) {
  const offers = [];

  if (game.stores.includes('steam') || game.steamAppId) {
    const s = liveData.steam && validateVerifiedOffer(liveData.steam, game, region.currency) ? liveData.steam : null;
    offers.push({
      id: 'steam',
      restricted: !s && !!liveData.steamRestriction,
      alternative: !s && validAlternative(game.steamAppId,liveData.steamAlternative,region)?liveData.steamAlternative:null,
      store: 'Steam',
      platform: 'PC',
      price: s ? s.price : null,
      regular: s ? s.regular : null,
      low: s ? (s.historyLow ?? s.price) : null,
      cut: s ? s.cut || 0 : 0,
      priceType: s ? (s.priceType || (s.cut > 0 ? 'discounted' : 'standard')) : 'unavailable',
      subscriptionIncluded: s?.subscriptionIncluded || null,
      liveDirect: Boolean(s),
      verified: Boolean(s),
      priceStatus: s ? 'live' : liveData.steamRestriction?'region_restricted':'unverified',
      verifiedAt: s?.verifiedAt || null,
      url: s?.url || (game.steamPackageId?'https://store.steampowered.com/sub/'+game.steamPackageId+'/':null) || (game.steamAppId ? `https://store.steampowered.com/app/${game.steamAppId}/` : `https://store.steampowered.com/search/?term=${encodeURIComponent(game.title)}`),
    });
  }

  if (game.stores.includes('epic') || liveData.epic?.matchedSteamId || (region.code==='IN' && game.epicOtherIN)) {
    const e = liveData.epic && validateVerifiedOffer(liveData.epic, game, region.currency) ? liveData.epic : null;
    offers.push({
      id: 'epic',
      editionName: !e && region.code==='IN' && game.epicOtherIN?.label,
      alternative: !e ? liveData.epicAlternative : null,
      store: 'Epic Games Store',
      platform: 'PC',
      price: e ? e.price : null,
      regular: e ? e.regular : null,
      low: e ? (e.historyLow ?? e.price) : null,
      cut: e ? e.cut || 0 : 0,
      priceType: e ? (e.priceType || (e.cut > 0 ? 'discounted' : 'standard')) : 'unavailable',
      subscriptionIncluded: null,
      liveDirect: Boolean(e),
      verified: Boolean(e),
      priceStatus: e ? 'live' : 'unverified',
      verifiedAt: e?.verifiedAt || null,
      url: e?.url || (region.code==='IN' && game.epicOtherIN && 'https://store.epicgames.com/en-US/p/'+game.epicOtherIN.page) || epicListings.get(game.slug)?.url || `https://store.epicgames.com/en-US/browse?q=${encodeURIComponent(game.title)}`,
    });
  }

  if (game.stores.includes('xbox')) {
    const x = liveData.xbox && validateVerifiedOffer(liveData.xbox, game, region.currency) ? liveData.xbox : null;
    const directXboxUrl =
      x?.url ||
      (game.xboxBigId
        ? `https://www.xbox.com/${region.xboxLocale}/games/store/${slugifyTitle(game.title)}/${game.xboxBigId}`
        : `https://www.xbox.com/${region.xboxLocale}/Search/Results?q=${encodeURIComponent(game.title)}`);
    offers.push({
      id: 'xbox',
      store: 'Xbox Store',
      platform: (x?.priceType==='preorder'?'Pre-order · ':'')+(game.xboxTitle || 'Xbox Series X|S'),
      productId: game.xboxBigId || x?.bigId || null,
      price: x ? x.price : null,
      regular: x ? x.regular : null,
      low: x ? (x.historyLow ?? x.price) : null,
      cut: x ? x.cut || 0 : 0,
      priceType: x ? (x.priceType || (x.cut > 0 ? 'discounted' : 'standard')) : 'unavailable',
      subscriptionIncluded: x?.subscriptionIncluded || null,
      liveDirect: Boolean(x),
      verified: Boolean(x),
      priceStatus: x ? 'live' : 'unavailable',
      verifiedAt: x?.verifiedAt || null,
      url: directXboxUrl,
    });
  }

  if (game.stores.includes('ps')) {
    const p = liveData.ps && validateVerifiedOffer(liveData.ps, game, region.currency) ? liveData.ps : null;
    const regionalProdId = game.psRegionProductIds?.[region.code] || null;
    const directPsUrl =
      p?.url ||
      (regionalProdId
        ? `https://store.playstation.com/${region.psLocale}/product/${regionalProdId}`
        : game.psConceptId
        ? `https://store.playstation.com/${region.psLocale}/concept/${game.psConceptId}`
        : `https://store.playstation.com/${region.psLocale}/search/${encodeURIComponent(game.title)}`);
    offers.push({
      id: 'ps',
      store: 'PlayStation Store',
      platform: p?.psPlatformVersion || game.psLabel || 'PS5',
      price: p ? p.price : null,
      regular: p ? p.regular : null,
      low: p ? (p.historyLow ?? p.price) : null,
      cut: p ? p.cut || 0 : 0,
      priceType: p ? (p.priceType || (p.cut > 0 ? 'discounted' : 'standard')) : 'unavailable',
      subscriptionIncluded: p?.subscriptionIncluded || null,
      liveDirect: Boolean(p),
      verified: Boolean(p),
      priceStatus: p ? 'live' : 'unavailable',
      verifiedAt: p?.verifiedAt || null,
      url: directPsUrl,
    });
  }

  const physicalOffers = Array.isArray(liveData.physical)
    ? liveData.physical.filter((o) => validateVerifiedOffer(o, game, region.currency))
    : [];

  for(const offer of offers)if(offer.verified)offer.trackedLow=liveData[offer.id]?.trackedLow??null;
  const verifiedDigital = offers
    .filter((o) => o.verified && typeof o.price === 'number')
    .sort((a, b) => a.price - b.price);

  const bestOffer = verifiedDigital[0] || {
    store: offers[0]?.store || 'Store',
    price: null,
    regular: null,
    low: null,
    cut: 0,
    verified: false,
    url: offers[0]?.url || '#',
  };

  const bestPhysical = physicalOffers.filter((p) => p.condition !== 'Pre-Owned')[0] || physicalOffers[0] || null;
  const isAtHistoricalLow=!!priceInsight(bestOffer)?.low;

  return {
    digitalOffers: offers,
    physicalOffers,
    bestOffer,
    bestPhysical,
    isAtHistoricalLow,
  };
}

async function fetchSingleGameDeepLivePrices(game, region, backendUrl, ctx, env = null, only = null, steamTask = null) {
  const cleanBackend = String(backendUrl || '').replace(/\/+$/, '');
  const hasBackend = Boolean(cleanBackend && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(cleanBackend));
  const deep = {};

  const tasks = [];
  if ((!only || only.has('steam')) && hasBackend && game.steamAppId) {
    tasks.push(
      (steamTask||steamRead(cleanBackend,'game/'+game.steamAppId+'?country='+region.code,240))
        .then((d) => {
          if(d?.alternative && String(d.appId)===game.steamAppId)deep.steamAlternative=d.alternative;
          if (d?.verified && typeof d.price?.amount === 'number' && String(d.appId)===String(game.steamAppId)) {
            deep.steam = {
              productId: String(d.appId),packageId:d.packageId,
              expiresAt: offerExpiry(d),
              price: d.price.amount,
              regular: d.regular?.amount ?? d.price.amount,
              cut: d.cut || 0,
              priceType: d.isFree?'free_to_play':d.price.amount===0?'giveaway':(d.cut || 0) > 0 ? 'discounted' : 'standard',
              currency: d.price.currency,
              url: d.url,
              verified: true,
              liveDirect: true,
              verifiedAt: d.verifiedAt,
            };
          }
        })
        .catch(() => {})
    );
  }

  if ((!only || only.has('xbox')) && hasBackend && game.xboxBigId && game.stores.includes('xbox')) {
    const xUrl = `${cleanBackend}/api/xbox/game/${encodeURIComponent(game.xboxBigId)}?market=${region.code}&title=${encodeURIComponent(game.title)}`;
    tasks.push(
      boundedFetch(xUrl)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && d.verified && d.isStandaloneBaseGame && d.price && typeof d.price.amount === 'number') {
            deep.xbox = {
              productId: d.bigId,
              bigId: d.bigId, expiresAt:d.expiresAt,
              title: d.title,
              price: d.price.amount,
              regular: d.regular?.amount ?? d.price.amount,
              historyLow: d.historyLow?.amount ?? d.price.amount,
              cut: d.cut || 0,
              priceType: d.priceType || ((d.cut || 0) > 0 ? 'discounted' : 'standard'),
              subscriptionIncluded: d.subscriptionIncluded || null,
              currency: d.price.currency,
              url: d.url,
              verified: true,
              isStandaloneBaseGame: true,
              liveDirect: true,
              verifiedAt: d.verifiedAt,
            };
          }
        })
        .catch(() => {})
    );
  }

  if ((!only || only.has('ps')) && game.stores.includes('ps')) {
    tasks.push(
      (async () => {
        if (hasBackend) {
          try {
            const r = await boundedFetch(`${cleanBackend}/api/ps/price?q=${encodeURIComponent(game.title)}&country=${region.code}`);
            if (r.ok) {
              const d = await r.json();
              if (d && d.live && d.verified && d.isStandaloneBaseGame && typeof d.price === 'number' && (d.price>0||d.priceType==='free_to_play') && acceptsPS(d,game,region)) {
                deep.ps = {
                  expiresAt:offerExpiry(d),editionVerified:d.editionVerified,productId: d.productId,
                  title: d.title,
                  psPlatformVersion: d.psPlatformVersion || 'PS5',
                  price: d.price,
                  regular: d.regular ?? d.price,
                  historyLow: d.historyLow ?? d.price,
                  cut: d.cut || 0,
                  priceType: d.priceType || ((d.cut || 0) > 0 ? 'discounted' : 'standard'),
                  subscriptionIncluded: d.subscriptionIncluded || null,
                  currency: d.currency || region.currency,
                  url: d.url,
                  verified: true,
                  isStandaloneBaseGame: true,
                  liveDirect: true,
                  verifiedAt: d.verifiedAt,
                };
                return;
              }
            }
          } catch {}
        }
        const edgePs = await fetchEdgePsSingleGame(game, region, ctx, env).catch(() => null);
        if (edgePs && validateVerifiedOffer(edgePs, game, region.currency)) {
          deep.ps = edgePs;
        }
      })()
    );
  }

  const edition=!only && relatedEdition(game,region);
  if ((!only || only.has('epic')) && hasBackend && (game.stores.includes('epic')||edition)) {
    const lookupEpic=(target,key)=>
      boundedFetch(target.offerId?`${cleanBackend}/api/epic/edition?slug=${encodeURIComponent(game.slug)}&country=${region.code}`:`${cleanBackend}/api/epic/price?q=${encodeURIComponent(target.title)}&country=${region.code}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && d.live && d.verified && typeof d.price === 'number') {
            deep[key] = { epicPurchaseVerified:d.epicPurchaseVerified, epicSlug:d.epicSlug, matchedSteamId:d.matchedSteamId, matchedBy:d.matchedBy, country:d.country, expiresAt:d.expiresAt, title:d.title, subscriptionIncluded:d.subscriptionIncluded, isStandaloneBaseGame:d.isStandaloneBaseGame,
              productId: d.productId,
              price: d.price,
              regular: d.regular ?? d.price,
              historyLow: d.historyLow ?? d.price,
              cut: d.cut || 0,
              priceType: d.priceType || ((d.cut || 0) > 0 ? 'discounted' : 'standard'),
              currency: d.currency,
              url: d.url,
              verified: true,
              liveDirect: true,
              verifiedAt: d.verifiedAt,
            };
          }
        })
        .catch(() => {});
    if(game.stores.includes('epic'))tasks.push(lookupEpic(game,'epic'));
    if(edition)tasks.push(lookupEpic(edition.game,'relatedEpic'));
  }

  if ((!only || only.has('physical')) && hasBackend && (game.stores.includes('ps') || game.stores.includes('xbox'))) {
    tasks.push(
      boundedFetch(`${cleanBackend}/api/physical/prices?q=${encodeURIComponent(game.title)}&country=${region.code}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && d.live && Array.isArray(d.offers)) {
            deep.physical = d.offers.filter((o) => validateVerifiedOffer(o, game, region.currency));
          }
        })
        .catch(() => {})
    );
  }

  await Promise.all(tasks);
  // On a detail request recover missing offers even when Render is unavailable.
  // Scheduled runs already have a bounded batch recovery step.
  if(!only){
    const checked=combine(game,region,deep);
    const fallback=[];
    if(game.steamAppId&&!checked.steam&&!checked.steamAlternative){
      fallback.push(steamRecovery([game],region).then(rows=>Object.assign(deep,rows[game.steamAppId]))
        .catch(error=>console.warn('Steam detail',storeError(error))));
    }
    if((game.stores.includes('epic')||edition)&&!checked.epic){
      const targets=edition?[...(game.stores.includes('epic')?[game]:[]),edition.game]:[game];
      fallback.push(readStore(targets,region.code,region.currency,fetch,rejected=>{
        if(rejected===edition?.game)delete deep.relatedEpic;
      }).then(rows=>{
        for(const offer of rows){
          if(offer.epicSlug===game.slug)deep.epic=offer;
          else if(edition)deep.relatedEpic=chooseRelatedEpic(edition,region,deep.relatedEpic,offer);
        }
      })
        .catch(error=>console.warn('Epic detail',storeError(error))));
    }
    await Promise.all(fallback);
  }
  return deep;
}

async function fetchLiveFreeGames(ctx, timeoutMs = 1800) {
  const cacheKey = new Request('https://gamepulse-edge-cache.workers.dev/free-games-feed-v8');
  try {
    const cached = await caches.default.match(cacheKey);
    if (cached) return await cached.json();
  } catch {}

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('https://www.cheapshark.com/api/1.0/deals?storeID=1,25&upperPrice=0&pageSize=20', {
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const deals = await res.json();
    if (!Array.isArray(deals)) return [];
    const nowIso = new Date().toISOString();
    const seen = new Set();
    const verifiedFree = [];

    for (const d of deals) {
      if (Number(d.salePrice) !== 0 || Number(d.normalPrice) <= 0 || !d.title || !d.dealID) continue;
      if (/\b(dlc|pack|soundtrack|artbook|demo|trial|beta)\b/i.test(d.title)) continue;
      const norm = d.title.toLowerCase().trim();
      if (seen.has(norm)) continue;
      seen.add(norm);
      const isEpic = String(d.storeID) === '25';
      verifiedFree.push({
        id: `free-${d.dealID}`,
        slug: '',
        title: d.title,
        year: 2026,
        steamAppId: d.steamAppID || '',
        artworkOverride: d.thumb || '',
        stores: [isEpic ? 'epic' : 'steam'],
        tags: ['free', 'giveaway'],
        verifiedStore: isEpic ? 'Epic Games Store' : 'Steam',
        verifiedAt: nowIso,
        externalUrl: `https://www.cheapshark.com/redirect?dealID=${encodeURIComponent(d.dealID)}`,
      });
    }

    if (ctx && typeof ctx.waitUntil === 'function') {
      try {
        ctx.waitUntil(
          caches.default.put(
            cacheKey,
            new Response(JSON.stringify(verifiedFree), {
              headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=600' },
            })
          ).catch(() => {})
        );
      } catch {}
    }
    return verifiedFree;
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}

const PROGRAMMATIC_PAGES = [
  {
    path: '/deals',
    navLabel: 'All Deals',
    shortLabel: '⚡ All Game Deals',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: null,
    storeFocus: null,
    related: ['/steam-deals', '/ps5-deals', '/xbox-deals', '/historical-lows', '/games-under-500-india'],
    title: ({ region }) => `Best PC & Console Game Deals (${region.currency}) — Steam, Epic, PS5 & Xbox | GamePulse`,
    description: ({ count, lowestStr, maxCut, region }) =>
      `Compare ${count} verified PC and console game deals in ${region.currency} across Steam, Epic Games, PlayStation and Xbox — starting from ${lowestStr} with discounts up to ${maxCut}% off.`,
    h1: ({ region }) => `Best PC & Console Game Deals (${region.currency})`,
    intro: ({ count, lowestStr, maxCut, region }) =>
      `Browse ${count} actively discounted AAA and popular games across Steam, Epic Games Store, PlayStation Store, and Xbox Store in ${region.name} (${region.currency}). Listings update automatically from verified store feeds, starting from ${lowestStr} with savings up to ${maxCut}% off.`,
    select: (enriched) =>
      enriched
        .filter((x) => x.offers.bestOffer.verified && x.offers.bestOffer.cut > 0)
        .sort((a, b) => b.offers.bestOffer.cut - a.offers.bestOffer.cut || a.offers.bestOffer.price - b.offers.bestOffer.price),
  },
  {
    path: '/free-games',
    navLabel: 'Free Games',
    shortLabel: 'Free Games',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: null,
    storeFocus: null,
    usesFreeFeed: true,
    related: ['/deals', '/games-under-500-india', '/games-under-10-usd', '/steam-deals', '/epic-games-deals'],
    title: () => 'Free PC Games & 100% Off Store Giveaways — Steam & Epic | GamePulse',
    description: ({ count }) =>
      count >= MIN_INDEXABLE_PSEO_GAMES
        ? `Claim ${count} verified 100% free PC game giveaways currently live on Steam and Epic Games Store. Automatically refreshed on GamePulse.`
        : 'Track verified 100% free PC game giveaways on Steam and Epic Games Store. Updated automatically whenever official giveaways go live on GamePulse.',
    h1: () => 'Free PC Games & Official Store Giveaways',
    intro: ({ count }) =>
      count >= MIN_INDEXABLE_PSEO_GAMES
        ? `We are currently tracking ${count} verified 100% off official game giveaways live on Steam and Epic Games Store. Claim them directly from the official storefronts before the promotion ends.`
        : 'GamePulse monitors Steam and Epic Games Store for verified 100% off official giveaways and only publishes active free titles when verified promotions are live.',
    select: (enriched, region, freeFeed) => {
      const catalogFree = enriched.filter((x) => x.offers.bestOffer.verified && x.offers.bestOffer.price === 0);
      const feedItems = (freeFeed || []).map((f) => ({
        game: f,
        offers: {
          digitalOffers: [
            {
              id: f.stores[0],
              store: f.verifiedStore,
              platform: 'PC',
              price: 0,
              regular: null,
              low: 0,
              cut: 100,
              liveDirect: true,
              verified: true,
              priceStatus: 'live',
              verifiedAt: f.verifiedAt,
              url: f.externalUrl,
            },
          ],
          physicalOffers: [],
          bestOffer: { store: f.verifiedStore, price: 0, regular: null, low: 0, cut: 100, verified: true, verifiedAt: f.verifiedAt, url: f.externalUrl },
          bestPhysical: null,
          isAtHistoricalLow: true,
        },
      }));
      return [...catalogFree, ...feedItems];
    },
  },
  {
    path: '/steam-deals',
    navLabel: 'Steam Deals',
    shortLabel: 'Steam Deals',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: null,
    storeFocus: 'steam',
    related: ['/epic-games-deals', '/historical-lows', '/games-under-500-india', '/games-under-10-usd', '/deals'],
    title: ({ region }) => `Best Steam Game Deals & Discounts (${region.currency}) | GamePulse`,
    description: ({ count, lowestStr, maxCut, region }) =>
      `Compare ${count} discounted Steam PC games in ${region.currency}, starting at ${lowestStr} with verified discounts up to ${maxCut}% off and historical low tracking.`,
    h1: ({ region }) => `Steam Deals & PC Price Drops (${region.currency})`,
    intro: ({ count, lowestStr, maxCut, region }) =>
      `Compare ${count} verified Steam deals currently discounted in ${region.name} (${region.currency}), starting from ${lowestStr} and reaching up to ${maxCut}% off regular store pricing.`,
    select: (enriched) =>
      enriched
        .map((x) => ({ ...x, focusOffer: x.offers.digitalOffers.find((o) => o.id === 'steam' && o.verified) }))
        .filter((x) => x.focusOffer && x.focusOffer.cut > 0)
        .sort((a, b) => b.focusOffer.cut - a.focusOffer.cut || a.focusOffer.price - b.focusOffer.price),
  },
  {
    path: '/epic-games-deals',
    navLabel: 'Epic Deals',
    shortLabel: 'Epic Games Deals',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: null,
    storeFocus: 'epic',
    related: ['/steam-deals', '/free-games', '/historical-lows', '/deals', '/best-open-world-deals'],
    title: ({ region }) => `Epic Games Store Deals & PC Discounts (${region.currency}) | GamePulse`,
    description: ({ count, lowestStr, maxCut, region }) =>
      `Explore ${count} discounted PC games available on Epic Games Store in ${region.currency}, starting from ${lowestStr} with up to ${maxCut}% savings.`,
    h1: ({ region }) => `Epic Games Store Deals (${region.currency})`,
    intro: ({ count, lowestStr, maxCut, region }) =>
      `Discover ${count} verified PC games discounted on the Epic Games Store in ${region.name} (${region.currency}), starting at ${lowestStr} with discounts up to ${maxCut}% off.`,
    select: (enriched) =>
      enriched
        .map((x) => ({ ...x, focusOffer: x.offers.digitalOffers.find((o) => o.id === 'epic' && o.verified) }))
        .filter((x) => x.focusOffer && x.focusOffer.cut > 0)
        .sort((a, b) => b.focusOffer.cut - a.focusOffer.cut || a.focusOffer.price - b.focusOffer.price),
  },
  {
    path: '/ps5-deals',
    navLabel: 'PS5 Deals',
    shortLabel: 'PS5 Deals',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: null,
    storeFocus: 'ps',
    related: ['/physical-game-deals', '/xbox-deals', '/historical-lows', '/best-open-world-deals', '/deals'],
    title: ({ region }) => `Best PS5 Game Deals & PlayStation Store Sales (${region.currency}) | GamePulse`,
    description: ({ count, lowestStr, maxCut, region }) =>
      `Track ${count} PlayStation 5 digital deals in ${region.currency} from ${lowestStr} (up to ${maxCut}% off) alongside local boxed PS5 disc comparisons on GamePulse.`,
    h1: ({ region }) => `PS5 Deals & PlayStation Store Discounts (${region.currency})`,
    intro: ({ count, lowestStr, maxCut, region }) =>
      `Compare ${count} verified PlayStation 5 game discounts on PlayStation Store (${region.currency}) starting from ${lowestStr} with up to ${maxCut}% off.`,
    select: (enriched) =>
      enriched
        .map((x) => ({ ...x, focusOffer: x.offers.digitalOffers.find((o) => o.id === 'ps' && o.verified && x.game.psLabel!=='PS4' && o.platform!=='PS4') }))
        .filter((x) => x.focusOffer && x.focusOffer.cut > 0)
        .sort((a, b) => b.focusOffer.cut - a.focusOffer.cut || a.focusOffer.price - b.focusOffer.price),
  },
  {
    path: '/xbox-deals',
    navLabel: 'Xbox Deals',
    shortLabel: 'Xbox Deals',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: null,
    storeFocus: 'xbox',
    related: ['/ps5-deals', '/physical-game-deals', '/steam-deals', '/historical-lows', '/deals'],
    title: ({ region }) => `Best Xbox Series X|S Game Deals & Store Sales (${region.currency}) | GamePulse`,
    description: ({ count, lowestStr, maxCut, region }) =>
      `Browse ${count} verified Xbox Store game deals in ${region.currency} starting from ${lowestStr} with discounts up to ${maxCut}% off on GamePulse.`,
    h1: ({ region }) => `Xbox Series X|S Game Deals (${region.currency})`,
    intro: ({ count, lowestStr, maxCut, region }) =>
      `Compare ${count} actively discounted standalone Xbox Series X|S base games on the Xbox Store in ${region.name} (${region.currency}), starting at ${lowestStr} and saving up to ${maxCut}% off MSRP.`,
    select: (enriched) =>
      enriched
        .map((x) => ({ ...x, focusOffer: x.offers.digitalOffers.find((o) => o.id === 'xbox' && o.verified) }))
        .filter((x) => x.focusOffer && x.focusOffer.cut > 0)
        .sort((a, b) => b.focusOffer.cut - a.focusOffer.cut || a.focusOffer.price - b.focusOffer.price),
  },
  {
    path: '/physical-game-deals',
    navLabel: 'Physical Deals',
    shortLabel: '💿 Physical Game Deals',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: null,
    storeFocus: 'physical',
    related: ['/ps5-deals', '/xbox-deals', '/games-under-1000-india', '/deals', '/upcoming-games'],
    title: ({ region }) => `PS5 & Xbox Physical Game Disc Deals (${region.name}) | GamePulse`,
    description: ({ count, lowestStr, region }) =>
      `Compare ${count} boxed PS5 and Xbox Series X physical game disc deals across verified local retailers in ${region.name}, starting from ${lowestStr}.`,
    h1: ({ region }) => `Physical Console Game Disc Deals (${region.name})`,
    intro: ({ count, lowestStr, region }) =>
      `Find ${count} verified PS5 and Xbox Series X physical boxed disc listings across authorized local retailers in ${region.name} (${region.currency}), starting from ${lowestStr}.`,
    select: (enriched) =>
      enriched
        .filter((x) => x.offers.bestPhysical && typeof x.offers.bestPhysical.price === 'number')
        .sort((a, b) => (b.offers.bestPhysical.cut || 0) - (a.offers.bestPhysical.cut || 0) || a.offers.bestPhysical.price - b.offers.bestPhysical.price),
  },
  {
    path: '/historical-lows',
    navLabel: 'Historical Lows',
    shortLabel: '★ Historical Lows',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: null,
    storeFocus: null,
    related: ['/deals', '/steam-deals', '/ps5-deals', '/xbox-deals', '/games-under-500-india'],
    title: ({ region }) => `Games at Tracked Historical Low Prices (${region.currency}) | GamePulse`,
    description: ({ count, lowestStr, maxCut, region }) =>
      `Shop ${count} verified PC and console games currently matching their lowest tracked price in ${region.currency}, starting from ${lowestStr} (up to ${maxCut}% off).`,
    h1: ({ region }) => `Games at Tracked Historical Low Prices (${region.currency})`,
    intro: ({ count, lowestStr, maxCut, region }) =>
      `Never buy too early — these ${count} standalone base games are currently discounted to their lowest verified regional price in ${region.name} (${region.currency}), starting from ${lowestStr} with cuts up to ${maxCut}% off.`,
    select: (enriched) =>
      enriched
        .filter((x) => x.offers.isAtHistoricalLow)
        .sort((a, b) => b.offers.bestOffer.cut - a.offers.bestOffer.cut || a.offers.bestOffer.price - b.offers.bestOffer.price),
  },
  {
    path: '/upcoming-games',
    navLabel: 'Upcoming',
    shortLabel: 'Upcoming 2026 Games',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: null,
    storeFocus: null,
    related: ['/deals', '/ps5-deals', '/xbox-deals', '/steam-deals', '/physical-game-deals'],
    title: ({ region }) => `Upcoming & New 2026 AAA Games — Launch Prices & Pre-Orders (${region.currency}) | GamePulse`,
    description: ({ count, region }) =>
      `Track ${count} major 2026 upcoming and flagship PC, PS5 & Xbox game releases including GTA VI, Resident Evil Requiem, Forza Horizon 6 and Crimson Desert in ${region.currency}.`,
    h1: ({ region }) => `Upcoming & Flagship 2026 Game Price Tracker (${region.currency})`,
    intro: ({ count, region }) =>
      `Track verified launch pricing and official store availability for ${count} major 2026 flagship releases in ${region.name} (${region.currency}).`,
    select: (enriched) =>
      enriched
        .filter((x) => x.game.year >= 2026 || (x.game.tags || []).includes('upcoming'))
        .sort((a, b) => b.game.year - a.game.year || (b.game.players || 0) - (a.game.players || 0)),
  },
  {
    path: '/games-under-500-india',
    navLabel: 'Under ₹500',
    shortLabel: '🇮🇳 Games Under ₹500',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: 'IN',
    storeFocus: null,
    related: ['/games-under-1000-india', '/steam-deals', '/historical-lows', '/deals', '/best-rpg-deals'],
    title: () => 'Best PC & Console Games Under ₹500 in India (Verified INR Prices) | GamePulse',
    description: ({ count, lowestStr, maxCut }) =>
      `Discover ${count} verified PC and console games under ₹500 in India across Steam, Epic, PlayStation and Xbox — starting from ${lowestStr} (up to ${maxCut}% off).`,
    h1: () => 'Best Games Under ₹500 in India (INR)',
    intro: ({ count, lowestStr, maxCut }) =>
      `Track ${count} verified standalone games priced at ₹500 or less in Indian Rupees (INR), starting from ${lowestStr} with discounts up to ${maxCut}% off across official storefronts.`,
    select: (enriched) =>
      enriched
        .filter((x) => x.offers.bestOffer.verified && x.offers.bestOffer.price > 0 && x.offers.bestOffer.price <= 500)
        .sort((a, b) => a.offers.bestOffer.price - b.offers.bestOffer.price || b.offers.bestOffer.cut - a.offers.bestOffer.cut),
  },
  {
    path: '/games-under-1000-india',
    navLabel: 'Under ₹1,000',
    shortLabel: '🇮🇳 Games Under ₹1,000',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: 'IN',
    storeFocus: null,
    related: ['/games-under-500-india', '/steam-deals', '/ps5-deals', '/historical-lows', '/deals'],
    title: () => 'Best PC & Console Games Under ₹1,000 in India (Verified INR Deals) | GamePulse',
    description: ({ count, lowestStr, maxCut }) =>
      `Compare ${count} verified games priced under ₹1,000 in India across Steam, Epic Games, PS5 and Xbox — starting at ${lowestStr} with up to ${maxCut}% savings.`,
    h1: () => 'Best Games Under ₹1,000 in India (INR)',
    intro: ({ count, lowestStr, maxCut }) =>
      `Explore ${count} verified standalone PC and console games currently available under ₹1,000 INR in India, starting from ${lowestStr} with discounts up to ${maxCut}% off.`,
    select: (enriched) =>
      enriched
        .filter((x) => x.offers.bestOffer.verified && x.offers.bestOffer.price > 0 && x.offers.bestOffer.price <= 1000)
        .sort((a, b) => a.offers.bestOffer.price - b.offers.bestOffer.price || b.offers.bestOffer.cut - a.offers.bestOffer.cut),
  },
  {
    path: '/games-under-10-usd',
    navLabel: 'Under $10',
    shortLabel: '🇺🇸 Games Under $10',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: 'US',
    storeFocus: null,
    related: ['/games-under-20-usd', '/steam-deals', '/historical-lows', '/deals', '/best-rpg-deals'],
    title: () => 'Best PC & Console Games Under $10 USD — Verified Store Deals | GamePulse',
    description: ({ count, lowestStr, maxCut }) =>
      `Compare ${count} verified AAA PC, PS5 & Xbox games currently under $10 USD across Steam, Epic, PlayStation and Xbox — starting from ${lowestStr} (up to ${maxCut}% off).`,
    h1: () => 'Best PC & Console Games Under $10 USD',
    intro: ({ count, lowestStr, maxCut }) =>
      `Browse ${count} verified PC and console games currently priced at $10 USD or less on official digital storefronts, starting from ${lowestStr} with discounts up to ${maxCut}% off.`,
    select: (enriched) =>
      enriched
        .filter((x) => x.offers.bestOffer.verified && x.offers.bestOffer.price > 0 && x.offers.bestOffer.price <= 10)
        .sort((a, b) => a.offers.bestOffer.price - b.offers.bestOffer.price || b.offers.bestOffer.cut - a.offers.bestOffer.cut),
  },
  {
    path: '/games-under-20-usd',
    navLabel: 'Under $20',
    shortLabel: '🇺🇸 Games Under $20',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: 'US',
    storeFocus: null,
    related: ['/games-under-10-usd', '/steam-deals', '/ps5-deals', '/xbox-deals', '/historical-lows'],
    title: () => 'Best PC & Console Games Under $20 USD — Verified Price Tracker | GamePulse',
    description: ({ count, lowestStr }) =>
      `Find ${count} verified PC, PS5 and Xbox games priced under $20 USD across Steam, Epic Games, PlayStation Store and Xbox Store — starting from ${lowestStr}.`,
    h1: () => 'Best PC & Console Games Under $20 USD',
    intro: ({ count, lowestStr, maxCut }) =>
      `Compare ${count} verified PC, PlayStation, and Xbox games priced at $20 USD or below across official digital stores, starting at ${lowestStr} with discounts up to ${maxCut}% off.`,
    select: (enriched) =>
      enriched
        .filter((x) => x.offers.bestOffer.verified && x.offers.bestOffer.price > 0 && x.offers.bestOffer.price <= 20)
        .sort((a, b) => a.offers.bestOffer.price - b.offers.bestOffer.price || b.offers.bestOffer.cut - a.offers.bestOffer.cut),
  },
  {
    path: '/best-rpg-deals',
    navLabel: 'RPG Deals',
    shortLabel: '⚔️ Best RPG Deals',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: null,
    storeFocus: null,
    related: ['/best-open-world-deals', '/best-multiplayer-deals', '/historical-lows', '/steam-deals', '/deals'],
    title: ({ region }) => `Best RPG Game Deals — PC, PS5 & Xbox Discounts (${region.currency}) | GamePulse`,
    description: ({ count, lowestStr, maxCut, region }) =>
      `Compare ${count} discounted RPG games in ${region.currency} across Steam, Epic, PS5 and Xbox — starting from ${lowestStr} with savings up to ${maxCut}% off.`,
    h1: ({ region }) => `Best RPG Game Deals (${region.currency})`,
    intro: ({ count, lowestStr, maxCut, region }) =>
      `Discover ${count} verified role-playing games (RPGs, JRPGs, and action RPGs) currently discounted across PC, PlayStation 5, and Xbox in ${region.currency}, starting from ${lowestStr} with savings up to ${maxCut}% off.`,
    select: (enriched) =>
      enriched
        .filter((x) => x.offers.bestOffer.verified && x.offers.bestOffer.cut > 0 && (x.game.tags || []).some((t) => t === 'rpg' || t === 'jrpg'))
        .sort((a, b) => b.offers.bestOffer.cut - a.offers.bestOffer.cut || (b.game.players || 0) - (a.game.players || 0)),
  },
  {
    path: '/best-open-world-deals',
    navLabel: 'Open World Deals',
    shortLabel: '🌍 Best Open World Deals',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: null,
    storeFocus: null,
    related: ['/best-rpg-deals', '/best-multiplayer-deals', '/ps5-deals', '/xbox-deals', '/deals'],
    title: ({ region }) => `Best Open World Game Deals — PC, PS5 & Xbox (${region.currency}) | GamePulse`,
    description: ({ count, lowestStr, maxCut, region }) =>
      `Explore ${count} discounted open-world games in ${region.currency} across Steam, Epic, PlayStation and Xbox — starting from ${lowestStr} (up to ${maxCut}% off).`,
    h1: ({ region }) => `Best Open World Game Deals (${region.currency})`,
    intro: ({ count, lowestStr, maxCut, region }) =>
      `Compare ${count} verified open-world action, RPG, and racing games currently on sale in ${region.name} (${region.currency}), starting from ${lowestStr} and saving up to ${maxCut}% off regular pricing.`,
    select: (enriched) =>
      enriched
        .filter((x) => x.offers.bestOffer.verified && x.offers.bestOffer.cut > 0 && (x.game.tags || []).includes('open world'))
        .sort((a, b) => b.offers.bestOffer.cut - a.offers.bestOffer.cut || (b.game.players || 0) - (a.game.players || 0)),
  },
  {
    path: '/best-multiplayer-deals',
    navLabel: 'Multiplayer Deals',
    shortLabel: '👥 Best Multiplayer Deals',
    minGames: MIN_INDEXABLE_PSEO_GAMES,
    lockedRegion: null,
    storeFocus: null,
    related: ['/best-rpg-deals', '/best-open-world-deals', '/steam-deals', '/xbox-deals', '/deals'],
    title: ({ region }) => `Best Multiplayer & Co-op Game Deals — PC, PS5 & Xbox (${region.currency}) | GamePulse`,
    description: ({ count, lowestStr, maxCut, region }) =>
      `Compare ${count} discounted multiplayer and co-op games in ${region.currency} across Steam, Epic, PlayStation and Xbox — starting from ${lowestStr} (up to ${maxCut}% off).`,
    h1: ({ region }) => `Best Multiplayer & Co-op Game Deals (${region.currency})`,
    intro: ({ count, lowestStr, maxCut, region }) =>
      `Team up for less with ${count} verified multiplayer and co-op games currently discounted across Steam, Epic Games, PS5, and Xbox in ${region.currency}, starting from ${lowestStr} with discounts up to ${maxCut}% off.`,
    select: (enriched) =>
      enriched
        .filter((x) => x.offers.bestOffer.verified && x.offers.bestOffer.cut > 0 && (x.game.tags || []).some((t) => t === 'multiplayer' || t === 'co-op'))
        .sort((a, b) => b.offers.bestOffer.cut - a.offers.bestOffer.cut || (b.game.players || 0) - (a.game.players || 0)),
  },
];

const PROGRAMMATIC_PAGES_BY_PATH = new Map(PROGRAMMATIC_PAGES.map((p) => [p.path, p]));

async function evaluateProgrammaticPage(pageDef, requestRegion, backendUrl, ctx, sharedMemo = {}, env = null) {
  const effectiveRegion = pageDef.lockedRegion ? REGIONS[pageDef.lockedRegion] : requestRegion;
  const liveKey = `live:${effectiveRegion.code}`;
  if (!sharedMemo[liveKey]) {
    sharedMemo[liveKey] = await fetchUnifiedCatalogLiveMap(effectiveRegion, backendUrl, ctx, 2800, env);
  }
  const liveMap = sharedMemo[liveKey];

  const enrichedKey = `enriched:${effectiveRegion.code}`;
  if (!sharedMemo[enrichedKey]) {
    sharedMemo[enrichedKey] = CATALOG.map((game) => ({
      game,
      offers: buildSsrGameOffers(game, effectiveRegion, liveMap[game.id] || {}),
    }));
  }

  let freeFeed = [];
  if (pageDef.usesFreeFeed) {
    if (!sharedMemo.freeFeed) {
      sharedMemo.freeFeed = await fetchLiveFreeGames(ctx);
    }
    freeFeed = sharedMemo.freeFeed;
  }

  const items = pageDef.select(sharedMemo[enrichedKey], effectiveRegion, freeFeed);
  const count = items.length;
  const indexable = count >= (pageDef.minGames || MIN_INDEXABLE_PSEO_GAMES);

  const prices = items
    .map((x) => (pageDef.storeFocus === 'physical' ? x.offers.bestPhysical?.price : x.focusOffer ? x.focusOffer.price : x.offers.bestOffer.price))
    .filter((v) => typeof v === 'number' && !Number.isNaN(v));
  const cuts = items
    .map((x) => (pageDef.storeFocus === 'physical' ? x.offers.bestPhysical?.cut : x.focusOffer ? x.focusOffer.cut : x.offers.bestOffer.cut))
    .filter((v) => typeof v === 'number' && v > 0);

  const lowestPrice = prices.length ? Math.min(...prices) : null;
  const maxCut = cuts.length ? Math.max(...cuts) : 0;
  const lowestStr = lowestPrice !== null ? formatMoney(lowestPrice, effectiveRegion) : 'verified store rates';
  const liveCount = Object.values(liveMap).filter(hasOffer).length;

  const metaCtx = { region: effectiveRegion, count, lowestPrice, lowestStr, maxCut, liveCount };
  return {
    pageDef,
    region: effectiveRegion,
    liveMap,
    items,
    count,
    indexable,
    lowestPrice,
    lowestStr,
    maxCut,
    liveCount,
    title: pageDef.title(metaCtx),
    description: pageDef.description(metaCtx),
    h1: pageDef.h1(metaCtx),
    intro: pageDef.intro(metaCtx),
  };
}

function getSimilarGames(game, limit = 6) {
  const tags = new Set((game.tags || []).filter((t) => t !== 'aaa' && !/^\d{4}$/.test(t)));
  return CATALOG
    .filter((other) => other.id !== game.id)
    .map((other) => ({
      other,
      score: (other.tags || []).filter((t) => tags.has(t)).length,
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (b.other.players || 0) - (a.other.players || 0))
    .slice(0, limit)
    .map((x) => x.other);
}

// =========================================================================
// 4. SITEMAP.XML & ROBOTS.TXT GENERATORS
// =========================================================================
async function buildSitemapXml(baseUrl, backendUrl, ctx, env) {
  const today = getTodayIsoDate();
  const urls = [
    { loc: `${baseUrl}/steam`, lastmod:today,changefreq:'daily',priority:'0.9' },
    { loc: `${baseUrl}/epic`, lastmod:today,changefreq:'daily',priority:'0.9' },
    { loc: `${baseUrl}/`, lastmod: today, changefreq: 'daily', priority: '1.0' },
  ];

  const memo = {
    'live:IN': await fetchUnifiedCatalogLiveMap(REGIONS.IN, backendUrl, ctx, 1200, env),
    'live:US': await fetchUnifiedCatalogLiveMap(REGIONS.US,backendUrl,ctx,1400,env),
    freeFeed: await fetchLiveFreeGames(ctx, 700),
  };

  for (const pageDef of PROGRAMMATIC_PAGES) {
    try {
      const res = await evaluateProgrammaticPage(pageDef, REGIONS[DEFAULT_FALLBACK_COUNTRY], backendUrl, ctx, memo, env);
      if (res.indexable) {
        urls.push({
          loc: `${baseUrl}${pageDef.path}`,
          lastmod: today,
          changefreq: 'daily',
          priority: pageDef.path === '/deals' ? '0.95' : '0.88',
        });
      }
    } catch {}
  }

  Object.keys(CATEGORY_PAGES).forEach((catPath) => {
    urls.push({
      loc: `${baseUrl}${catPath}`,
      lastmod: today,
      changefreq: 'daily',
      priority: '0.82',
    });
  });

  Object.keys(GENRE_LABELS).forEach((gSlug) => {
    urls.push({
      loc: `${baseUrl}/genre/${gSlug}`,
      lastmod: today,
      changefreq: 'weekly',
      priority: '0.78',
    });
  });

  CATALOG.forEach((game) => {
    urls.push({
      loc: `${baseUrl}/games/${game.slug}`,
      lastmod: today,
      changefreq: 'daily',
      priority: game.year >= 2025 ? '0.9' : '0.8',
    });
  });

  const body = urls
    .map(
      (u) => `  <url>
    <loc>${escapeXml(u.loc)}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</urlset>`;
}

function buildRobotsTxt(baseUrl) {
  return `User-agent: *
Allow: /
Allow: /games/
Allow: /platform/
Allow: /genre/
Allow: /deals
Allow: /free-games
Allow: /steam-deals
Allow: /epic-games-deals
Allow: /ps5-deals
Allow: /xbox-deals
Allow: /physical-game-deals
Allow: /historical-lows
Allow: /upcoming-games
Allow: /games-under-
Allow: /best-
Disallow: /api/
Disallow: /edge-api/
Disallow: /*?*admin=
Disallow: /*?*q=

Sitemap: ${baseUrl}/sitemap.xml
`;
}

// =========================================================================
// 5. SERVER-SIDE RENDERED HTML SHELL & COMPONENTS
// =========================================================================
function moreButton(size){
 return size>24?`<div class="flex flex-col items-center gap-3 py-5"><span id="gridStatus" class="text-sm text-slate-300" aria-live="polite">24 of ${size} games</span>
 <button type="button" class="bg-indigo-600 hover:bg-indigo-500 text-white px-6 py-3 rounded-xl font-bold" id="moreGames">Show more games ↓</button></div>`:'';
}
function renderPageShell({
  gridIds=null,
  title,
  description,
  canonical,
  ogImage,
  jsonLdObj,
  noindex = false,
  ssrMainHtml,
  initialGameSlug = '',
  initialRoutePath = '/',
  lockedRegionCode = '',
  ssrLiveMap = {},
  baseUrl,
  backendUrl,
  region,
}) {
  const safeJsonLd = JSON.stringify(jsonLdObj).replaceAll('<', '\\u003c');
  const isDiscovery=initialRoutePath==='/epic'||initialRoutePath==='/steam'||initialRoutePath.startsWith('/steam/');
  const pageSet=gridIds?new Set(gridIds):null;
  const focus=initialGameSlug&&GAMES_BY_SLUG.get(initialGameSlug);
  const visible=focus?[focus,...getSimilarGames(focus,6)]:isDiscovery?[]:pageSet?CATALOG.filter(g=>pageSet.has(g.id)):CATALOG;
  // Direct game pages only use their own offers and the related cards.
  if(focus)ssrLiveMap=Object.fromEntries(visible.filter(g=>ssrLiveMap[g.id]).map(g=>[g.id,ssrLiveMap[g.id]]));
  const mappings=(source,key)=>isDiscovery?{}:focus?Object.fromEntries(visible.filter(g=>source[g[key]]).map(g=>[g[key],source[g[key]]])):source;
  const shown=new Set(gridIds?.slice(0,24)||[]);
  const gridPrices={};
  if(pageSet){
    const subset={};
    for(const g of visible){
      const row=ssrLiveMap[g.id];
      if(!row)continue;
      if(shown.has(g.id)||row.steamRestriction||row.steamAlternative||row.epicAlternative){subset[g.id]=row;continue;}
      const prices={};
      for(const k of shops){
        const o=row[k];if(!o?.verified)continue;
        prices[k]=[o.price,o.regular,o.cut,o.verifiedAt,o.expiresAt,o.priceType,k==='epic'?o.url:null,o.matchedSteamId,o.psPlatformVersion,o.productId,o.historyLow,o.epicSlug,o.trackedLow];
      }
      gridPrices[g.id]=prices;
    }
    ssrLiveMap=subset;
  }
  const bootPayload = JSON.stringify({
    gridIds,gridPrices,
    catalog: visible.map(({artworkOverride,heroBlurb,...g})=>{
      const row={...g,artworkUrl:artworkOverride||getGameArtworkUrl(g)};
      for(const key of Object.keys(row))if(row[key]==null||Array.isArray(row[key])&&!row[key].length)delete row[key];
      return row;
    }),
    regions: REGIONS,
    verifiedProductIds: mappings(VERIFIED_PRODUCT_IDS,'steamAppId'),
    verifiedSlugProductIds: mappings(VERIFIED_SLUG_PRODUCT_IDS,'slug'),
    blockedXboxAddonIds: Array.from(BLOCKED_XBOX_ADDON_IDS),
    blockedPhysicalRetailers: Array.from(BLOCKED_PHYSICAL_RETAILERS),
    ssrLiveMap,
    buildVersion: BUILD_VERSION,
    initialGameSlug,
    initialRoutePath,
    regionCode: region.code,
    lockedRegionCode,
  }).replaceAll('<', '\\u003c');

  const regionOptionsHtml = Object.values(REGIONS)
    .map(
      (r) =>
        `<option value="${r.code}"${r.code === region.code ? ' selected' : ''}>${r.flag} ${r.code} (${r.currency})</option>`
    )
    .join('');

  const navClass = (path, colorClass = 'text-slate-200 hover:border-indigo-500/60') =>
    initialRoutePath === path
      ? 'gp-tab gp-current px-3 py-1.5 rounded-xl border border-indigo-400/80 bg-indigo-600/25 text-white whitespace-nowrap'
      : `gp-tab px-3 py-1.5 rounded-xl border border-slate-800 bg-slate-900/80 ${colorClass} whitespace-nowrap`;

  return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="google-site-verification" content="${GOOGLE_SITE_VERIFICATION_TOKEN}" />
  <title>${escapeHtml(title)}</title>
  <meta id="metaDescription" name="description" content="${escapeHtml(description)}" />
  <meta id="metaRobots" name="robots" content="${noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large'}" />
  <link id="canonicalLink" rel="canonical" href="${escapeHtml(canonical)}" />
  <meta property="og:site_name" content="GamePulse" />
  <meta id="ogType" property="og:type" content="website" />
  <meta id="ogTitle" property="og:title" content="${escapeHtml(title)}" />
  <meta id="ogDescription" property="og:description" content="${escapeHtml(description)}" />
  <meta id="ogUrl" property="og:url" content="${escapeHtml(canonical)}" />
  <meta id="ogImage" property="og:image" content="${escapeHtml(ogImage)}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta id="twitterTitle" name="twitter:title" content="${escapeHtml(title)}" />
  <meta id="twitterDescription" name="twitter:description" content="${escapeHtml(description)}" />
  <meta id="twitterImage" name="twitter:image" content="${escapeHtml(ogImage)}" />
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%236366f1'/%3E%3Cpath d='M18 4L7 18h8l-1 10 11-14h-8l1-10z' fill='%23fff'/%3E%3C/svg%3E" />
  <link rel="preconnect" href="https://shared.fastly.steamstatic.com" crossorigin />
  <link rel="dns-prefetch" href="https://shared.fastly.steamstatic.com" />
  <script id="dynamicJsonLd" type="application/ld+json">${safeJsonLd}</script>
  <style>*, ::before, ::after{--tw-border-spacing-x:0;--tw-border-spacing-y:0;--tw-translate-x:0;--tw-translate-y:0;--tw-rotate:0;--tw-skew-x:0;--tw-skew-y:0;--tw-scale-x:1;--tw-scale-y:1;--tw-pan-x: ;--tw-pan-y: ;--tw-pinch-zoom: ;--tw-scroll-snap-strictness:proximity;--tw-gradient-from-position: ;--tw-gradient-via-position: ;--tw-gradient-to-position: ;--tw-ordinal: ;--tw-slashed-zero: ;--tw-numeric-figure: ;--tw-numeric-spacing: ;--tw-numeric-fraction: ;--tw-ring-inset: ;--tw-ring-offset-width:0px;--tw-ring-offset-color:#fff;--tw-ring-color:rgb(59 130 246 / 0.5);--tw-ring-offset-shadow:0 0 #0000;--tw-ring-shadow:0 0 #0000;--tw-shadow:0 0 #0000;--tw-shadow-colored:0 0 #0000;--tw-blur: ;--tw-brightness: ;--tw-contrast: ;--tw-grayscale: ;--tw-hue-rotate: ;--tw-invert: ;--tw-saturate: ;--tw-sepia: ;--tw-drop-shadow: ;--tw-backdrop-blur: ;--tw-backdrop-brightness: ;--tw-backdrop-contrast: ;--tw-backdrop-grayscale: ;--tw-backdrop-hue-rotate: ;--tw-backdrop-invert: ;--tw-backdrop-opacity: ;--tw-backdrop-saturate: ;--tw-backdrop-sepia: ;--tw-contain-size: ;--tw-contain-layout: ;--tw-contain-paint: ;--tw-contain-style: }::backdrop{--tw-border-spacing-x:0;--tw-border-spacing-y:0;--tw-translate-x:0;--tw-translate-y:0;--tw-rotate:0;--tw-skew-x:0;--tw-skew-y:0;--tw-scale-x:1;--tw-scale-y:1;--tw-pan-x: ;--tw-pan-y: ;--tw-pinch-zoom: ;--tw-scroll-snap-strictness:proximity;--tw-gradient-from-position: ;--tw-gradient-via-position: ;--tw-gradient-to-position: ;--tw-ordinal: ;--tw-slashed-zero: ;--tw-numeric-figure: ;--tw-numeric-spacing: ;--tw-numeric-fraction: ;--tw-ring-inset: ;--tw-ring-offset-width:0px;--tw-ring-offset-color:#fff;--tw-ring-color:rgb(59 130 246 / 0.5);--tw-ring-offset-shadow:0 0 #0000;--tw-ring-shadow:0 0 #0000;--tw-shadow:0 0 #0000;--tw-shadow-colored:0 0 #0000;--tw-blur: ;--tw-brightness: ;--tw-contrast: ;--tw-grayscale: ;--tw-hue-rotate: ;--tw-invert: ;--tw-saturate: ;--tw-sepia: ;--tw-drop-shadow: ;--tw-backdrop-blur: ;--tw-backdrop-brightness: ;--tw-backdrop-contrast: ;--tw-backdrop-grayscale: ;--tw-backdrop-hue-rotate: ;--tw-backdrop-invert: ;--tw-backdrop-opacity: ;--tw-backdrop-saturate: ;--tw-backdrop-sepia: ;--tw-contain-size: ;--tw-contain-layout: ;--tw-contain-paint: ;--tw-contain-style: }/* ! tailwindcss v3.4.17 | MIT License | https://tailwindcss.com */*,::after,::before{box-sizing:border-box;border-width:0;border-style:solid;border-color:#e5e7eb}::after,::before{--tw-content:''}:host,html{line-height:1.5;-webkit-text-size-adjust:100%;-moz-tab-size:4;tab-size:4;font-family:ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Segoe UI Symbol", "Noto Color Emoji";font-feature-settings:normal;font-variation-settings:normal;-webkit-tap-highlight-color:transparent}body{margin:0;line-height:inherit}hr{height:0;color:inherit;border-top-width:1px}abbr:where([title]){-webkit-text-decoration:underline dotted;text-decoration:underline dotted}h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit}a{color:inherit;text-decoration:inherit}b,strong{font-weight:bolder}code,kbd,pre,samp{font-family:ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;font-feature-settings:normal;font-variation-settings:normal;font-size:1em}small{font-size:80%}sub,sup{font-size:75%;line-height:0;position:relative;vertical-align:baseline}sub{bottom:-.25em}sup{top:-.5em}table{text-indent:0;border-color:inherit;border-collapse:collapse}button,input,optgroup,select,textarea{font-family:inherit;font-feature-settings:inherit;font-variation-settings:inherit;font-size:100%;font-weight:inherit;line-height:inherit;letter-spacing:inherit;color:inherit;margin:0;padding:0}button,select{text-transform:none}button,input:where([type=button]),input:where([type=reset]),input:where([type=submit]){-webkit-appearance:button;background-color:transparent;background-image:none}:-moz-focusring{outline:auto}:-moz-ui-invalid{box-shadow:none}progress{vertical-align:baseline}::-webkit-inner-spin-button,::-webkit-outer-spin-button{height:auto}[type=search]{-webkit-appearance:textfield;outline-offset:-2px}::-webkit-search-decoration{-webkit-appearance:none}::-webkit-file-upload-button{-webkit-appearance:button;font:inherit}summary{display:list-item}blockquote,dd,dl,figure,h1,h2,h3,h4,h5,h6,hr,p,pre{margin:0}fieldset{margin:0;padding:0}legend{padding:0}menu,ol,ul{list-style:none;margin:0;padding:0}dialog{padding:0}textarea{resize:vertical}input::placeholder,textarea::placeholder{opacity:1;color:#9ca3af}[role=button],button{cursor:pointer}:disabled{cursor:default}audio,canvas,embed,iframe,img,object,svg,video{display:block;vertical-align:middle}img,video{max-width:100%;height:auto}[hidden]:where(:not([hidden=until-found])){display:none}.visible{visibility:visible}.fixed{position:fixed}.absolute{position:absolute}.relative{position:relative}.sticky{position:sticky}.inset-0{inset:0px}.end-1{inset-inline-end:0.25rem}.left-2\\.5{left:0.625rem}.right-2\\.5{right:0.625rem}.right-3{right:0.75rem}.top-0{top:0px}.top-1\\/2{top:50%}.top-2\\.5{top:0.625rem}.top-3{top:0.75rem}.z-20{z-index:20}.z-40{z-index:40}.z-50{z-index:50}.order-2{order:2}.order-3{order:3}.col-span-2{grid-column:span 2 / span 2}.float-right{float:right}.mx-4{margin-left:1rem;margin-right:1rem}.mx-auto{margin-left:auto;margin-right:auto}.mb-2{margin-bottom:0.5rem}.mr-3{margin-right:0.75rem}.mt-0\\.5{margin-top:0.125rem}.mt-1{margin-top:0.25rem}.mt-1\\.5{margin-top:0.375rem}.mt-3{margin-top:0.75rem}.line-clamp-1{overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:1}.block{display:block}.inline-block{display:inline-block}.flex{display:flex}.inline-flex{display:inline-flex}.table{display:table}.\\!grid{display:grid !important}.grid{display:grid}.hidden{display:none}.aspect-\\[16\\/9\\]{aspect-ratio:16/9}.aspect-video{aspect-ratio:16 / 9}.h-10{height:2.5rem}.h-6{height:1.5rem}.h-9{height:2.25rem}.h-full{height:100%}.max-h-\\[92vh\\]{max-height:92vh}.min-h-screen{min-height:100vh}.w-10{width:2.5rem}.w-20{width:5rem}.w-6{width:1.5rem}.w-9{width:2.25rem}.w-full{width:100%}.min-w-0{min-width:0px}.max-w-2xl{max-width:42rem}.max-w-4xl{max-width:56rem}.max-w-5xl{max-width:64rem}.max-w-7xl{max-width:80rem}.max-w-lg{max-width:32rem}.max-w-md{max-width:28rem}.max-w-sm{max-width:24rem}.max-w-xl{max-width:36rem}.flex-1{flex:1 1 0%}.shrink-0{flex-shrink:0}.-translate-y-1\\/2{--tw-translate-y:-50%;transform:translate(var(--tw-translate-x), var(--tw-translate-y)) rotate(var(--tw-rotate)) skewX(var(--tw-skew-x)) skewY(var(--tw-skew-y)) scaleX(var(--tw-scale-x)) scaleY(var(--tw-scale-y))}.transform{transform:translate(var(--tw-translate-x), var(--tw-translate-y)) rotate(var(--tw-rotate)) skewX(var(--tw-skew-x)) skewY(var(--tw-skew-y)) scaleX(var(--tw-scale-x)) scaleY(var(--tw-scale-y))}.cursor-pointer{cursor:pointer}.resize{resize:both}.grid-cols-1{grid-template-columns:repeat(1, minmax(0, 1fr))}.grid-cols-2{grid-template-columns:repeat(2, minmax(0, 1fr))}.flex-col{flex-direction:column}.flex-wrap{flex-wrap:wrap}.place-items-center{place-items:center}.items-center{align-items:center}.justify-end{justify-content:flex-end}.justify-center{justify-content:center}.justify-between{justify-content:space-between}.gap-1{gap:0.25rem}.gap-1\\.5{gap:0.375rem}.gap-2{gap:0.5rem}.gap-2\\.5{gap:0.625rem}.gap-3{gap:0.75rem}.gap-4{gap:1rem}.gap-5{gap:1.25rem}.gap-6{gap:1.5rem}.space-y-0\\.5 > :not([hidden]) ~ :not([hidden]){--tw-space-y-reverse:0;margin-top:calc(0.125rem * calc(1 - var(--tw-space-y-reverse)));margin-bottom:calc(0.125rem * var(--tw-space-y-reverse))}.space-y-1 > :not([hidden]) ~ :not([hidden]){--tw-space-y-reverse:0;margin-top:calc(0.25rem * calc(1 - var(--tw-space-y-reverse)));margin-bottom:calc(0.25rem * var(--tw-space-y-reverse))}.space-y-1\\.5 > :not([hidden]) ~ :not([hidden]){--tw-space-y-reverse:0;margin-top:calc(0.375rem * calc(1 - var(--tw-space-y-reverse)));margin-bottom:calc(0.375rem * var(--tw-space-y-reverse))}.space-y-2 > :not([hidden]) ~ :not([hidden]){--tw-space-y-reverse:0;margin-top:calc(0.5rem * calc(1 - var(--tw-space-y-reverse)));margin-bottom:calc(0.5rem * var(--tw-space-y-reverse))}.space-y-2\\.5 > :not([hidden]) ~ :not([hidden]){--tw-space-y-reverse:0;margin-top:calc(0.625rem * calc(1 - var(--tw-space-y-reverse)));margin-bottom:calc(0.625rem * var(--tw-space-y-reverse))}.space-y-3 > :not([hidden]) ~ :not([hidden]){--tw-space-y-reverse:0;margin-top:calc(0.75rem * calc(1 - var(--tw-space-y-reverse)));margin-bottom:calc(0.75rem * var(--tw-space-y-reverse))}.space-y-4 > :not([hidden]) ~ :not([hidden]){--tw-space-y-reverse:0;margin-top:calc(1rem * calc(1 - var(--tw-space-y-reverse)));margin-bottom:calc(1rem * var(--tw-space-y-reverse))}.space-y-5 > :not([hidden]) ~ :not([hidden]){--tw-space-y-reverse:0;margin-top:calc(1.25rem * calc(1 - var(--tw-space-y-reverse)));margin-bottom:calc(1.25rem * var(--tw-space-y-reverse))}.space-y-6 > :not([hidden]) ~ :not([hidden]){--tw-space-y-reverse:0;margin-top:calc(1.5rem * calc(1 - var(--tw-space-y-reverse)));margin-bottom:calc(1.5rem * var(--tw-space-y-reverse))}.space-y-8 > :not([hidden]) ~ :not([hidden]){--tw-space-y-reverse:0;margin-top:calc(2rem * calc(1 - var(--tw-space-y-reverse)));margin-bottom:calc(2rem * var(--tw-space-y-reverse))}.overflow-hidden{overflow:hidden}.overflow-y-auto{overflow-y:auto}.whitespace-nowrap{white-space:nowrap}.whitespace-pre-line{white-space:pre-line}.break-words{overflow-wrap:break-word}.rounded{border-radius:0.25rem}.rounded-2xl{border-radius:1rem}.rounded-3xl{border-radius:1.5rem}.rounded-full{border-radius:9999px}.rounded-lg{border-radius:0.5rem}.rounded-md{border-radius:0.375rem}.rounded-xl{border-radius:0.75rem}.border{border-width:1px}.border-b{border-bottom-width:1px}.border-l{border-left-width:1px}.border-t{border-top-width:1px}.border-amber-400{--tw-border-opacity:1;border-color:rgb(251 191 36 / var(--tw-border-opacity, 1))}.border-amber-500\\/30{border-color:rgb(245 158 11 / 0.3)}.border-amber-500\\/40{border-color:rgb(245 158 11 / 0.4)}.border-emerald-500\\/30{border-color:rgb(16 185 129 / 0.3)}.border-emerald-500\\/40{border-color:rgb(16 185 129 / 0.4)}.border-emerald-800{--tw-border-opacity:1;border-color:rgb(6 95 70 / var(--tw-border-opacity, 1))}.border-fuchsia-500\\/40{border-color:rgb(217 70 239 / 0.4)}.border-fuchsia-900\\/60{border-color:rgb(112 26 117 / 0.6)}.border-indigo-400{--tw-border-opacity:1;border-color:rgb(129 140 248 / var(--tw-border-opacity, 1))}.border-indigo-400\\/40{border-color:rgb(129 140 248 / 0.4)}.border-indigo-400\\/80{border-color:rgb(129 140 248 / 0.8)}.border-indigo-500\\/40{border-color:rgb(99 102 241 / 0.4)}.border-rose-500\\/40{border-color:rgb(244 63 94 / 0.4)}.border-sky-500\\/30{border-color:rgb(14 165 233 / 0.3)}.border-sky-800\\/50{border-color:rgb(7 89 133 / 0.5)}.border-slate-700{--tw-border-opacity:1;border-color:rgb(51 65 85 / var(--tw-border-opacity, 1))}.border-slate-700\\/80{border-color:rgb(51 65 85 / 0.8)}.border-slate-800{--tw-border-opacity:1;border-color:rgb(30 41 59 / var(--tw-border-opacity, 1))}.border-slate-800\\/60{border-color:rgb(30 41 59 / 0.6)}.border-slate-800\\/70{border-color:rgb(30 41 59 / 0.7)}.border-slate-800\\/80{border-color:rgb(30 41 59 / 0.8)}.border-slate-800\\/90{border-color:rgb(30 41 59 / 0.9)}.border-violet-800\\/60{border-color:rgb(91 33 182 / 0.6)}.bg-\\[\\#070b14\\]{--tw-bg-opacity:1;background-color:rgb(7 11 20 / var(--tw-bg-opacity, 1))}.bg-\\[\\#070b14\\]\\/80{background-color:rgb(7 11 20 / 0.8)}.bg-\\[\\#070b14\\]\\/90{background-color:rgb(7 11 20 / 0.9)}.bg-\\[\\#0b1120\\]{--tw-bg-opacity:1;background-color:rgb(11 17 32 / var(--tw-bg-opacity, 1))}.bg-amber-500{--tw-bg-opacity:1;background-color:rgb(245 158 11 / var(--tw-bg-opacity, 1))}.bg-amber-500\\/20{background-color:rgb(245 158 11 / 0.2)}.bg-amber-600\\/25{background-color:rgb(217 119 6 / 0.25)}.bg-black\\/70{background-color:rgb(0 0 0 / 0.7)}.bg-black\\/80{background-color:rgb(0 0 0 / 0.8)}.bg-emerald-400\\/15{background-color:rgb(52 211 153 / 0.15)}.bg-emerald-500{--tw-bg-opacity:1;background-color:rgb(16 185 129 / var(--tw-bg-opacity, 1))}.bg-emerald-500\\/15{background-color:rgb(16 185 129 / 0.15)}.bg-emerald-500\\/20{background-color:rgb(16 185 129 / 0.2)}.bg-emerald-950{--tw-bg-opacity:1;background-color:rgb(2 44 34 / var(--tw-bg-opacity, 1))}.bg-fuchsia-600\\/30{background-color:rgb(192 38 211 / 0.3)}.bg-indigo-500{--tw-bg-opacity:1;background-color:rgb(99 102 241 / var(--tw-bg-opacity, 1))}.bg-indigo-500\\/15{background-color:rgb(99 102 241 / 0.15)}.bg-indigo-500\\/20{background-color:rgb(99 102 241 / 0.2)}.bg-indigo-600{--tw-bg-opacity:1;background-color:rgb(79 70 229 / var(--tw-bg-opacity, 1))}.bg-indigo-600\\/20{background-color:rgb(79 70 229 / 0.2)}.bg-indigo-600\\/25{background-color:rgb(79 70 229 / 0.25)}.bg-indigo-600\\/30{background-color:rgb(79 70 229 / 0.3)}.bg-rose-500\\/15{background-color:rgb(244 63 94 / 0.15)}.bg-sky-300{--tw-bg-opacity:1;background-color:rgb(125 211 252 / var(--tw-bg-opacity, 1))}.bg-sky-500\\/15{background-color:rgb(14 165 233 / 0.15)}.bg-slate-800{--tw-bg-opacity:1;background-color:rgb(30 41 59 / var(--tw-bg-opacity, 1))}.bg-slate-900{--tw-bg-opacity:1;background-color:rgb(15 23 42 / var(--tw-bg-opacity, 1))}.bg-slate-900\\/60{background-color:rgb(15 23 42 / 0.6)}.bg-slate-900\\/80{background-color:rgb(15 23 42 / 0.8)}.bg-slate-900\\/85{background-color:rgb(15 23 42 / 0.85)}.bg-slate-900\\/90{background-color:rgb(15 23 42 / 0.9)}.bg-slate-950{--tw-bg-opacity:1;background-color:rgb(2 6 23 / var(--tw-bg-opacity, 1))}.bg-slate-950\\/60{background-color:rgb(2 6 23 / 0.6)}.bg-slate-950\\/70{background-color:rgb(2 6 23 / 0.7)}.bg-slate-950\\/80{background-color:rgb(2 6 23 / 0.8)}.bg-slate-950\\/85{background-color:rgb(2 6 23 / 0.85)}.bg-transparent{background-color:transparent}.bg-violet-300{--tw-bg-opacity:1;background-color:rgb(196 181 253 / var(--tw-bg-opacity, 1))}.bg-gradient-to-br{background-image:linear-gradient(to bottom right, var(--tw-gradient-stops))}.bg-gradient-to-r{background-image:linear-gradient(to right, var(--tw-gradient-stops))}.from-indigo-500{--tw-gradient-from:#6366f1 var(--tw-gradient-from-position);--tw-gradient-to:rgb(99 102 241 / 0) var(--tw-gradient-to-position);--tw-gradient-stops:var(--tw-gradient-from), var(--tw-gradient-to)}.from-indigo-950{--tw-gradient-from:#1e1b4b var(--tw-gradient-from-position);--tw-gradient-to:rgb(30 27 75 / 0) var(--tw-gradient-to-position);--tw-gradient-stops:var(--tw-gradient-from), var(--tw-gradient-to)}.from-sky-950{--tw-gradient-from:#082f49 var(--tw-gradient-from-position);--tw-gradient-to:rgb(8 47 73 / 0) var(--tw-gradient-to-position);--tw-gradient-stops:var(--tw-gradient-from), var(--tw-gradient-to)}.from-slate-900{--tw-gradient-from:#0f172a var(--tw-gradient-from-position);--tw-gradient-to:rgb(15 23 42 / 0) var(--tw-gradient-to-position);--tw-gradient-stops:var(--tw-gradient-from), var(--tw-gradient-to)}.from-violet-950{--tw-gradient-from:#2e1065 var(--tw-gradient-from-position);--tw-gradient-to:rgb(46 16 101 / 0) var(--tw-gradient-to-position);--tw-gradient-stops:var(--tw-gradient-from), var(--tw-gradient-to)}.from-white{--tw-gradient-from:#fff var(--tw-gradient-from-position);--tw-gradient-to:rgb(255 255 255 / 0) var(--tw-gradient-to-position);--tw-gradient-stops:var(--tw-gradient-from), var(--tw-gradient-to)}.via-\\[\\#0d1428\\]{--tw-gradient-to:rgb(13 20 40 / 0)  var(--tw-gradient-to-position);--tw-gradient-stops:var(--tw-gradient-from), #0d1428 var(--tw-gradient-via-position), var(--tw-gradient-to)}.via-indigo-200{--tw-gradient-to:rgb(199 210 254 / 0)  var(--tw-gradient-to-position);--tw-gradient-stops:var(--tw-gradient-from), #c7d2fe var(--tw-gradient-via-position), var(--tw-gradient-to)}.via-violet-500{--tw-gradient-to:rgb(139 92 246 / 0)  var(--tw-gradient-to-position);--tw-gradient-stops:var(--tw-gradient-from), #8b5cf6 var(--tw-gradient-via-position), var(--tw-gradient-to)}.to-fuchsia-200{--tw-gradient-to:#f5d0fe var(--tw-gradient-to-position)}.to-fuchsia-500{--tw-gradient-to:#d946ef var(--tw-gradient-to-position)}.to-slate-800{--tw-gradient-to:#1e293b var(--tw-gradient-to-position)}.to-slate-900{--tw-gradient-to:#0f172a var(--tw-gradient-to-position)}.to-slate-950{--tw-gradient-to:#020617 var(--tw-gradient-to-position)}.bg-clip-text{-webkit-background-clip:text;background-clip:text}.object-cover{object-fit:cover}.p-2{padding:0.5rem}.p-2\\.5{padding:0.625rem}.p-3{padding:0.75rem}.p-3\\.5{padding:0.875rem}.p-4{padding:1rem}.p-5{padding:1.25rem}.p-6{padding:1.5rem}.p-8{padding:2rem}.px-1\\.5{padding-left:0.375rem;padding-right:0.375rem}.px-2{padding-left:0.5rem;padding-right:0.5rem}.px-2\\.5{padding-left:0.625rem;padding-right:0.625rem}.px-3{padding-left:0.75rem;padding-right:0.75rem}.px-3\\.5{padding-left:0.875rem;padding-right:0.875rem}.px-4{padding-left:1rem;padding-right:1rem}.px-5{padding-left:1.25rem;padding-right:1.25rem}.px-6{padding-left:1.5rem;padding-right:1.5rem}.py-0\\.5{padding-top:0.125rem;padding-bottom:0.125rem}.py-1{padding-top:0.25rem;padding-bottom:0.25rem}.py-1\\.5{padding-top:0.375rem;padding-bottom:0.375rem}.py-2{padding-top:0.5rem;padding-bottom:0.5rem}.py-2\\.5{padding-top:0.625rem;padding-bottom:0.625rem}.py-3{padding-top:0.75rem;padding-bottom:0.75rem}.py-5{padding-top:1.25rem;padding-bottom:1.25rem}.py-6{padding-top:1.5rem;padding-bottom:1.5rem}.pb-3{padding-bottom:0.75rem}.pb-4{padding-bottom:1rem}.pb-6{padding-bottom:1.5rem}.pt-1{padding-top:0.25rem}.pt-2{padding-top:0.5rem}.pt-4{padding-top:1rem}.pt-8{padding-top:2rem}.text-left{text-align:left}.text-center{text-align:center}.text-2xl{font-size:1.5rem;line-height:2rem}.text-3xl{font-size:1.875rem;line-height:2.25rem}.text-\\[10px\\]{font-size:10px}.text-\\[11px\\]{font-size:11px}.text-\\[9px\\]{font-size:9px}.text-base{font-size:1rem;line-height:1.5rem}.text-lg{font-size:1.125rem;line-height:1.75rem}.text-sm{font-size:0.875rem;line-height:1.25rem}.text-xl{font-size:1.25rem;line-height:1.75rem}.text-xs{font-size:0.75rem;line-height:1rem}.font-black{font-weight:900}.font-bold{font-weight:700}.font-extrabold{font-weight:800}.uppercase{text-transform:uppercase}.leading-none{line-height:1}.leading-relaxed{line-height:1.625}.leading-snug{line-height:1.375}.leading-tight{line-height:1.25}.tracking-tight{letter-spacing:-0.025em}.tracking-wider{letter-spacing:0.05em}.tracking-widest{letter-spacing:0.1em}.text-amber-200{--tw-text-opacity:1;color:rgb(253 230 138 / var(--tw-text-opacity, 1))}.text-amber-300{--tw-text-opacity:1;color:rgb(252 211 77 / var(--tw-text-opacity, 1))}.text-amber-300\\/90{color:rgb(252 211 77 / 0.9)}.text-blue-300{--tw-text-opacity:1;color:rgb(147 197 253 / var(--tw-text-opacity, 1))}.text-emerald-200{--tw-text-opacity:1;color:rgb(167 243 208 / var(--tw-text-opacity, 1))}.text-emerald-300{--tw-text-opacity:1;color:rgb(110 231 183 / var(--tw-text-opacity, 1))}.text-emerald-400{--tw-text-opacity:1;color:rgb(52 211 153 / var(--tw-text-opacity, 1))}.text-fuchsia-200{--tw-text-opacity:1;color:rgb(245 208 254 / var(--tw-text-opacity, 1))}.text-fuchsia-300{--tw-text-opacity:1;color:rgb(240 171 252 / var(--tw-text-opacity, 1))}.text-indigo-200{--tw-text-opacity:1;color:rgb(199 210 254 / var(--tw-text-opacity, 1))}.text-indigo-300{--tw-text-opacity:1;color:rgb(165 180 252 / var(--tw-text-opacity, 1))}.text-indigo-400{--tw-text-opacity:1;color:rgb(129 140 248 / var(--tw-text-opacity, 1))}.text-rose-300{--tw-text-opacity:1;color:rgb(253 164 175 / var(--tw-text-opacity, 1))}.text-sky-300{--tw-text-opacity:1;color:rgb(125 211 252 / var(--tw-text-opacity, 1))}.text-slate-100{--tw-text-opacity:1;color:rgb(241 245 249 / var(--tw-text-opacity, 1))}.text-slate-200{--tw-text-opacity:1;color:rgb(226 232 240 / var(--tw-text-opacity, 1))}.text-slate-300{--tw-text-opacity:1;color:rgb(203 213 225 / var(--tw-text-opacity, 1))}.text-slate-400{--tw-text-opacity:1;color:rgb(148 163 184 / var(--tw-text-opacity, 1))}.text-slate-500{--tw-text-opacity:1;color:rgb(100 116 139 / var(--tw-text-opacity, 1))}.text-slate-950{--tw-text-opacity:1;color:rgb(2 6 23 / var(--tw-text-opacity, 1))}.text-teal-300{--tw-text-opacity:1;color:rgb(94 234 212 / var(--tw-text-opacity, 1))}.text-transparent{color:transparent}.text-violet-200{--tw-text-opacity:1;color:rgb(221 214 254 / var(--tw-text-opacity, 1))}.text-violet-300{--tw-text-opacity:1;color:rgb(196 181 253 / var(--tw-text-opacity, 1))}.text-white{--tw-text-opacity:1;color:rgb(255 255 255 / var(--tw-text-opacity, 1))}.underline{-webkit-text-decoration-line:underline;text-decoration-line:underline}.line-through{-webkit-text-decoration-line:line-through;text-decoration-line:line-through}.antialiased{-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}.placeholder-slate-400::placeholder{--tw-placeholder-opacity:1;color:rgb(148 163 184 / var(--tw-placeholder-opacity, 1))}.shadow-2xl{--tw-shadow:0 25px 50px -12px rgb(0 0 0 / 0.25);--tw-shadow-colored:0 25px 50px -12px var(--tw-shadow-color);box-shadow:var(--tw-ring-offset-shadow, 0 0 #0000), var(--tw-ring-shadow, 0 0 #0000), var(--tw-shadow)}.shadow-lg{--tw-shadow:0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1);--tw-shadow-colored:0 10px 15px -3px var(--tw-shadow-color), 0 4px 6px -4px var(--tw-shadow-color);box-shadow:var(--tw-ring-offset-shadow, 0 0 #0000), var(--tw-ring-shadow, 0 0 #0000), var(--tw-shadow)}.shadow-indigo-500\\/30{--tw-shadow-color:rgb(99 102 241 / 0.3);--tw-shadow:var(--tw-shadow-colored)}.outline-none{outline:2px solid transparent;outline-offset:2px}.backdrop-blur-md{--tw-backdrop-blur:blur(12px);-webkit-backdrop-filter:var(--tw-backdrop-blur) var(--tw-backdrop-brightness) var(--tw-backdrop-contrast) var(--tw-backdrop-grayscale) var(--tw-backdrop-hue-rotate) var(--tw-backdrop-invert) var(--tw-backdrop-opacity) var(--tw-backdrop-saturate) var(--tw-backdrop-sepia);backdrop-filter:var(--tw-backdrop-blur) var(--tw-backdrop-brightness) var(--tw-backdrop-contrast) var(--tw-backdrop-grayscale) var(--tw-backdrop-hue-rotate) var(--tw-backdrop-invert) var(--tw-backdrop-opacity) var(--tw-backdrop-saturate) var(--tw-backdrop-sepia)}.backdrop-blur-sm{--tw-backdrop-blur:blur(4px);-webkit-backdrop-filter:var(--tw-backdrop-blur) var(--tw-backdrop-brightness) var(--tw-backdrop-contrast) var(--tw-backdrop-grayscale) var(--tw-backdrop-hue-rotate) var(--tw-backdrop-invert) var(--tw-backdrop-opacity) var(--tw-backdrop-saturate) var(--tw-backdrop-sepia);backdrop-filter:var(--tw-backdrop-blur) var(--tw-backdrop-brightness) var(--tw-backdrop-contrast) var(--tw-backdrop-grayscale) var(--tw-backdrop-hue-rotate) var(--tw-backdrop-invert) var(--tw-backdrop-opacity) var(--tw-backdrop-saturate) var(--tw-backdrop-sepia)}.backdrop-blur-xl{--tw-backdrop-blur:blur(24px);-webkit-backdrop-filter:var(--tw-backdrop-blur) var(--tw-backdrop-brightness) var(--tw-backdrop-contrast) var(--tw-backdrop-grayscale) var(--tw-backdrop-hue-rotate) var(--tw-backdrop-invert) var(--tw-backdrop-opacity) var(--tw-backdrop-saturate) var(--tw-backdrop-sepia);backdrop-filter:var(--tw-backdrop-blur) var(--tw-backdrop-brightness) var(--tw-backdrop-contrast) var(--tw-backdrop-grayscale) var(--tw-backdrop-hue-rotate) var(--tw-backdrop-invert) var(--tw-backdrop-opacity) var(--tw-backdrop-saturate) var(--tw-backdrop-sepia)}.transition{transition-property:color, background-color, border-color, fill, stroke, opacity, box-shadow, transform, filter, -webkit-text-decoration-color, -webkit-backdrop-filter;transition-property:color, background-color, border-color, text-decoration-color, fill, stroke, opacity, box-shadow, transform, filter, backdrop-filter;transition-property:color, background-color, border-color, text-decoration-color, fill, stroke, opacity, box-shadow, transform, filter, backdrop-filter, -webkit-text-decoration-color, -webkit-backdrop-filter;transition-timing-function:cubic-bezier(0.4, 0, 0.2, 1);transition-duration:150ms}.duration-300{transition-duration:300ms}.selection\\:bg-indigo-500 *::selection{--tw-bg-opacity:1;background-color:rgb(99 102 241 / var(--tw-bg-opacity, 1))}.selection\\:text-white *::selection{--tw-text-opacity:1;color:rgb(255 255 255 / var(--tw-text-opacity, 1))}.selection\\:bg-indigo-500::selection{--tw-bg-opacity:1;background-color:rgb(99 102 241 / var(--tw-bg-opacity, 1))}.selection\\:text-white::selection{--tw-text-opacity:1;color:rgb(255 255 255 / var(--tw-text-opacity, 1))}.hover\\:border-amber-400:hover{--tw-border-opacity:1;border-color:rgb(251 191 36 / var(--tw-border-opacity, 1))}.hover\\:border-amber-500\\/60:hover{border-color:rgb(245 158 11 / 0.6)}.hover\\:border-blue-500\\/60:hover{border-color:rgb(59 130 246 / 0.6)}.hover\\:border-emerald-500\\/60:hover{border-color:rgb(16 185 129 / 0.6)}.hover\\:border-fuchsia-500\\/60:hover{border-color:rgb(217 70 239 / 0.6)}.hover\\:border-indigo-400:hover{--tw-border-opacity:1;border-color:rgb(129 140 248 / var(--tw-border-opacity, 1))}.hover\\:border-indigo-500\\/50:hover{border-color:rgb(99 102 241 / 0.5)}.hover\\:border-indigo-500\\/60:hover{border-color:rgb(99 102 241 / 0.6)}.hover\\:border-sky-400:hover{--tw-border-opacity:1;border-color:rgb(56 189 248 / var(--tw-border-opacity, 1))}.hover\\:border-sky-500\\/60:hover{border-color:rgb(14 165 233 / 0.6)}.hover\\:border-slate-500\\/60:hover{border-color:rgb(100 116 139 / 0.6)}.hover\\:border-teal-500\\/60:hover{border-color:rgb(20 184 166 / 0.6)}.hover\\:border-violet-400:hover{--tw-border-opacity:1;border-color:rgb(167 139 250 / var(--tw-border-opacity, 1))}.hover\\:border-violet-500\\/60:hover{border-color:rgb(139 92 246 / 0.6)}.hover\\:bg-amber-600:hover{--tw-bg-opacity:1;background-color:rgb(217 119 6 / var(--tw-bg-opacity, 1))}.hover\\:bg-fuchsia-600:hover{--tw-bg-opacity:1;background-color:rgb(192 38 211 / var(--tw-bg-opacity, 1))}.hover\\:bg-indigo-500:hover{--tw-bg-opacity:1;background-color:rgb(99 102 241 / var(--tw-bg-opacity, 1))}.hover\\:bg-slate-700:hover{--tw-bg-opacity:1;background-color:rgb(51 65 85 / var(--tw-bg-opacity, 1))}.hover\\:bg-slate-800:hover{--tw-bg-opacity:1;background-color:rgb(30 41 59 / var(--tw-bg-opacity, 1))}.hover\\:text-indigo-200:hover{--tw-text-opacity:1;color:rgb(199 210 254 / var(--tw-text-opacity, 1))}.hover\\:text-indigo-300:hover{--tw-text-opacity:1;color:rgb(165 180 252 / var(--tw-text-opacity, 1))}.hover\\:text-rose-400:hover{--tw-text-opacity:1;color:rgb(251 113 133 / var(--tw-text-opacity, 1))}.hover\\:text-slate-300:hover{--tw-text-opacity:1;color:rgb(203 213 225 / var(--tw-text-opacity, 1))}.hover\\:text-violet-300:hover{--tw-text-opacity:1;color:rgb(196 181 253 / var(--tw-text-opacity, 1))}.hover\\:text-white:hover{--tw-text-opacity:1;color:rgb(255 255 255 / var(--tw-text-opacity, 1))}.hover\\:underline:hover{-webkit-text-decoration-line:underline;text-decoration-line:underline}.focus\\:border-indigo-500:focus{--tw-border-opacity:1;border-color:rgb(99 102 241 / var(--tw-border-opacity, 1))}.group:hover .group-hover\\:scale-105{--tw-scale-x:1.05;--tw-scale-y:1.05;transform:translate(var(--tw-translate-x), var(--tw-translate-y)) rotate(var(--tw-rotate)) skewX(var(--tw-skew-x)) skewY(var(--tw-skew-y)) scaleX(var(--tw-scale-x)) scaleY(var(--tw-scale-y))}.group:hover .group-hover\\:bg-indigo-600{--tw-bg-opacity:1;background-color:rgb(79 70 229 / var(--tw-bg-opacity, 1))}.group:hover .group-hover\\:text-indigo-300{--tw-text-opacity:1;color:rgb(165 180 252 / var(--tw-text-opacity, 1))}.group:hover .group-hover\\:text-white{--tw-text-opacity:1;color:rgb(255 255 255 / var(--tw-text-opacity, 1))}@media (min-width: 640px){.sm\\:col-span-1{grid-column:span 1 / span 1}.sm\\:inline-block{display:inline-block}.sm\\:inline{display:inline}.sm\\:grid-cols-2{grid-template-columns:repeat(2, minmax(0, 1fr))}.sm\\:grid-cols-3{grid-template-columns:repeat(3, minmax(0, 1fr))}.sm\\:flex-row{flex-direction:row}.sm\\:p-10{padding:2.5rem}.sm\\:p-12{padding:3rem}.sm\\:p-6{padding:1.5rem}.sm\\:p-7{padding:1.75rem}.sm\\:p-8{padding:2rem}.sm\\:px-6{padding-left:1.5rem;padding-right:1.5rem}.sm\\:text-3xl{font-size:1.875rem;line-height:2.25rem}.sm\\:text-4xl{font-size:2.25rem;line-height:2.5rem}.sm\\:text-base{font-size:1rem;line-height:1.5rem}.sm\\:text-sm{font-size:0.875rem;line-height:1.25rem}.sm\\:text-xl{font-size:1.25rem;line-height:1.75rem}}@media (min-width: 768px){.md\\:col-span-2{grid-column:span 2 / span 2}.md\\:grid-cols-2{grid-template-columns:repeat(2, minmax(0, 1fr))}.md\\:grid-cols-3{grid-template-columns:repeat(3, minmax(0, 1fr))}.md\\:grid-cols-4{grid-template-columns:repeat(4, minmax(0, 1fr))}.md\\:p-7{padding:1.75rem}.md\\:p-8{padding:2rem}}@media (min-width: 1024px){.lg\\:order-2{order:2}.lg\\:order-3{order:3}.lg\\:max-w-xl{max-width:36rem}.lg\\:flex-1{flex:1 1 0%}.lg\\:grid-cols-2{grid-template-columns:repeat(2, minmax(0, 1fr))}.lg\\:grid-cols-3{grid-template-columns:repeat(3, minmax(0, 1fr))}.lg\\:grid-cols-4{grid-template-columns:repeat(4, minmax(0, 1fr))}.lg\\:grid-cols-5{grid-template-columns:repeat(5, minmax(0, 1fr))}}</style>
  <style>
    body { font-family: Inter, system-ui, -apple-system, sans-serif; background-color: #070b14; color: #f8fafc; overflow-x: hidden; }
    .no-scrollbar::-webkit-scrollbar { display: none; }
    .no-scrollbar { -ms-overflow-style: none; scrollbar-width: none; }
    .gp-categories{display:flex;align-items:center;gap:8px;min-width:0}
    #dealTabs{flex:1 1 auto;min-width:0;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:none;display:flex;align-items:center;padding:4px 2px}
    #dealTabs>*{flex:none}
    .gp-arrow{display:grid;place-items:center;flex:0 0 38px;height:38px;border:1px solid #465382;border-radius:12px;background:#1c2645;color:#e0e7ff;transition:background .15s,border-color .15s}
    .gp-arrow:hover:enabled{background:#4338ca;border-color:#818cf8}
    .gp-arrow:disabled{background:#0d1422;border-color:#202b42;color:#64748b;cursor:default}
    .gp-arrow:focus-visible,#dealTabs>*:focus-visible,.gp-sort:focus-within{outline:2px solid #a5b4fc;outline-offset:1px}
    .gp-arrow[hidden],.gp-sort[hidden]{display:none}
    .gp-sort{position:relative;flex:none;border-radius:12px}
    .gp-sort svg{display:none}
    @media(max-width:760px){
      .gp-categories{gap:5px}
      .gp-sort{display:grid;place-items:center;width:38px;height:40px;color:#cbd5e1;background:#111b32;border:1px solid #334155}
      .gp-sort svg{display:block;pointer-events:none}
      .gp-sort select{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
      .gp-arrow{height:40px}
    }
    .card-hover { transition: transform 0.2s ease, border-color 0.2s ease; }
    .card-hover:hover { transform: translateY(-3px); }
:root{--mint:#50e8bf;--ink:#090d12;--line:#27313b;--panel:#131a22;color-scheme:dark}
body.min-h-screen{background:var(--ink);font-family:Inter,"Segoe UI",Arial,sans-serif}
body>header.sticky,body>header>div:nth-child(2){background:#0d1219f7;border-color:#212933}
body>header>div:first-child{padding-block:16px}
.gp-brand,.gp-actions,.gp-actions a,.gp-offer,.gp-kicker,.gp-trending,.gp-guides,.gp-guides strong{display:flex;align-items:center}
.gp-brand{color:white;gap:8px;font-size:25px;font-weight:800;letter-spacing:-1px}
.gp-brand b,.gp-brand svg,.gp-trending svg,.gp-guides svg{color:var(--mint)}
#searchForm>svg{position:absolute;left:16px;top:50%;transform:translateY(-50%);color:#9daab9}
#searchInput,#regionSelect,#alertsBtn,#sortWrap select,header .gp-arrow{background:#151d26;border-color:#2c3743;border-radius:10px;color:#ebf1f7}
#searchInput{padding-left:45px}
#searchInput:focus{border-color:var(--mint);box-shadow:0 0 0 2px #4eeabd33}
#authBtn,.gp-actions a:first-child{background:var(--mint);color:#05231c;border-radius:10px}
#authBtn{padding-inline:19px;font-size:13px}
#alertsBtn,#authBtn,#regionSelect{height:40px}
#dealTabs>*{background:transparent;border:0;color:#afbaca;padding:9px 12px;font-size:13px;font-weight:600;border-radius:8px}
#dealTabs>.gp-current,#dealTabs>*:hover,header .gp-arrow:enabled:hover{color:var(--mint);background:#17322f}
header .gp-arrow:disabled{opacity:.5}
:focus-visible{outline:2px solid var(--mint);outline-offset:2px}
#liveSearchSection.hidden+#ssrMainContainer{margin-top:0}
#ssrMainContainer>.gp-feature{isolation:isolate;position:relative;overflow:hidden;background:#0c1b21;border-radius:20px;border:1px solid #2b4143}
.gp-feature>img,.gp-feature:after{position:absolute;right:0;top:0;height:100%;z-index:-2;object-fit:cover;width:78%}
.gp-feature:after{content:"";width:100%;z-index:-1;background:linear-gradient(90deg,#0d1c21 0%,#0d1c21 22%,#0d1c21dc 32%,transparent 58%),linear-gradient(0deg,#04090e77,transparent 32%)}
.gp-feature-copy{padding:36px 42px;max-width:520px}
.gp-kicker{color:var(--mint);text-transform:uppercase;letter-spacing:2px;font-size:11px;font-weight:800;gap:10px}
.gp-kicker i{width:7px;height:7px;background:currentColor;border-radius:50%;box-shadow:0 0 0 4px #4ceabb22}
.gp-feature h1{font-size:clamp(40px,4.35vw,62px);letter-spacing:-.045em;font-weight:850;line-height:1.12;margin:11px 0 9px;color:#fff}
.gp-feature p{color:#c1ccd0;max-width:390px;font-size:15px;line-height:1.55}
.gp-offer{margin:18px 0;gap:11px;flex-wrap:wrap}
.gp-offer strong{font-size:27px;letter-spacing:-.6px;color:white}
.gp-offer s,.gp-offer span{font-size:14px;color:#b5c3cb}
.gp-offer span{padding-left:11px;border-left:1px solid #526166;font-size:13px}
.gp-offer b,[data-game-card] [data-card-cut]{color:#07261c;background:var(--mint);font-weight:800;font-size:13px;border-radius:6px;padding:3px 8px}
.gp-offer :empty{display:none}
.gp-actions{gap:12px}
.gp-actions a{gap:13px;background:#ffffff0c;border:1px solid #ffffff38;border-radius:10px;padding:12px 20px;font-size:14px;font-weight:700}
.gp-actions a:hover,#authBtn:hover{filter:brightness(1.1);border-color:var(--mint)}
#ssrMainContainer .gp-feature+section{margin-top:20px}
.gp-guides{gap:9px;flex-wrap:wrap}
.gp-guides strong{gap:8px;font-size:14px;margin-right:6px}
.gp-guides a{color:#c5d0dc;background:#141b24;border:1px solid var(--line);border-radius:30px;font-size:13px;font-weight:500}
.gp-guides a:hover,[data-game-card]:hover{border-color:var(--mint);color:white}
.gp-trending{font-size:24px;color:white;font-weight:750;letter-spacing:-.6px;gap:10px}
.gp-trending svg{width:24px;height:24px}
[data-game-card]{background:var(--panel);border-color:var(--line);border-radius:15px}
[data-game-card]>div:first-child>div:first-child{aspect-ratio:2.06}
[data-game-card] [data-gp-year],[data-game-card] [data-gp-platforms]{background:#070d14e0;backdrop-filter:blur(6px);border:0;font-weight:600;padding:3px 7px}
[data-game-card] [data-card-store-pills]>span{background:transparent;padding:0;border:0;font-size:11px;font-weight:500;margin-right:6px;color:#b4c0ce}
[data-game-card]:hover h3,[data-card-best-price].text-emerald-400{color:var(--mint)}
[data-game-card]>div:last-child{border-color:var(--line);padding-top:12px}
[data-game-card]>div:last-child>span{color:var(--mint);border:1px solid #24554c;background:#12332d;border-radius:9px}
[data-game-card]:hover>div:last-child>span{background:var(--mint);color:#09251f}
[data-game-card] [data-card-best-price].text-base{font-size:19px}
@media(max-width:1100px){
.gp-feature-copy{max-width:47%;padding:30px}
.gp-guides{flex-wrap:nowrap;white-space:nowrap;overflow:auto;scrollbar-width:thin;scrollbar-color:#3b4a53 transparent;padding-bottom:5px}
}
@media(max-width:760px){
.gp-brand{font-size:20px;gap:4px}.gp-brand svg{width:28px}
body>header>div:first-child{gap:9px;padding-block:10px}
body>header>div:first-child>div{gap:5px}
#alertsBtn,#regionSelect,#authBtn{height:35px;padding:0 8px;font-size:12px}
#alertsBtn{width:35px;justify-content:center}
#alertsBtn span:not(#alertsCount){display:none}
#alertsCount{position:absolute;top:-5px;right:-5px}
#regionSelect{max-width:84px}
#searchInput{height:38px;font-size:16px}
#dealTabs>*{padding:9px 10px}
body>main{padding-top:14px!important}
.gp-feature>img{width:100%;height:70%;object-position:50% 40%}
.gp-feature:after{background:linear-gradient(0deg,#0d1c21 0%,#0d1c21 32%,#0d1c21ab 51%,transparent 76%)}
.gp-feature-copy{padding:148px 20px 22px;max-width:none}
.gp-feature p{display:none}.gp-feature h1{margin:5px 0}
.gp-kicker{font-size:10px}
.gp-offer{margin:8px 0 16px;gap:8px}
.gp-offer strong{font-size:23px}.gp-offer s,.gp-offer span{font-size:12px}
.gp-actions a{padding:11px 15px;font-size:13px}
.gp-guides strong{display:none}.gp-guides a{font-size:12px}
#ssrMainContainer .gp-feature+section{margin-top:13px}
#ssrMainContainer .gp-feature+section+section{margin-top:15px}
.gp-trending{font-size:19px;gap:7px}
.gp-trending+span{font-size:11px}
}
@media(max-width:370px){.gp-brand svg{display:none}.gp-brand{font-size:17px}#regionSelect{width:67px}.gp-actions a{padding:10px}.gp-trending{font-size:17px}}
@media(prefers-reduced-motion:reduce){[data-game-card], [data-game-card] img{transition:none!important;transform:none!important}}
#dealTabs #libraryTabBtn[aria-pressed=true]{background:#17322f;color:var(--mint)}
#ssrMainContainer.gp-filtered .gp-feature,#ssrMainContainer.gp-filtered .gp-feature+section{display:none}
#ssrMainContainer.gp-filtered .gp-feature+section+section{margin-top:0}
@media(max-width:760px){#regionSelect{width:74px;font-size:12px;padding:0 3px}}
@media(max-width:370px){#regionSelect{width:62px}}
@media(min-width:761px) and (max-width:1023px){.gp-feature p{font-size:14px}.gp-feature-copy{max-width:51%}.gp-feature:after{background:linear-gradient(90deg,#0d1c21 22%,#0d1c21ce 42%,transparent 62%)}}
  ${theme}

  </style>
  <script>
    window.__GP_PUBLIC_BASE_URL__ = ${JSON.stringify(baseUrl)};
    window.__GP_BACKEND_URL__ = ${JSON.stringify(backendUrl)};
    window.__gpImgFallback = function(img) {
      if (!img) return;
      var step = Number(img.dataset.fbStep || 0);
      var appId = img.dataset.appid || '';
      var title = img.dataset.title || img.alt || 'GamePulse';
      img.dataset.fbStep = String(step + 1);
      if (step === 0 && appId) {
        img.src = 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/' + appId + '/header.jpg';
        return;
      }
      if (step === 1 && appId) {
        img.src = 'https://cdn.cloudflare.steamstatic.com/steam/apps/' + appId + '/capsule_616x353.jpg';
        return;
      }
      var bUrl = window.__GP_BACKEND_URL__ || '';
      if (step === 2 && appId && bUrl && bUrl.indexOf('localhost') === -1 && bUrl.indexOf('127.0.0.1') === -1) {
        fetch(bUrl + '/api/game/' + encodeURIComponent(appId))
          .then(function(r) { return r.ok ? r.json() : null; })
          .then(function(d) {
            if (d && d.image && d.image !== img.src) {
              img.src = d.image;
            } else {
              window.__gpImgFallback(img);
            }
          })
          .catch(function() { window.__gpImgFallback(img); });
        return;
      }
      img.onerror = null;
      var safeTitle = String(title).split('<').join('').split('>').join('').split('&').join('').split('"').join('').slice(0, 36);
      var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 338"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1e1b4b"/><stop offset="100%" stop-color="#0f172a"/></linearGradient></defs><rect width="600" height="338" fill="url(#g)"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="24" font-weight="800">' + safeTitle + '</text></svg>';
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    };
  </script>
</head>
<body class="min-h-screen bg-[#070b14] text-slate-100 antialiased selection:bg-indigo-500 selection:text-white">
  <header class="sticky top-0 z-40 backdrop-blur-xl bg-[#070b14]/90 border-b border-slate-800/80">
    <div class="max-w-7xl mx-auto px-3 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
      <a href="/" class="gp-brand" aria-label="GamePulse home"><svg aria-hidden="true" viewBox="0 0 40 34" width="40" height="34"><path d="M2 18h8L16 4l7 26 6-12h9" stroke="currentColor" stroke-width="4.6" fill="none" stroke-linejoin="round" stroke-linecap="round"/></svg><span>Game<b>Pulse</b></span></a>
      <form id="searchForm" ${initialRoutePath==='/epic'?'hidden':''} action="/" method="get" class="order-3 lg:order-2 w-full lg:flex-1 lg:max-w-xl relative">
        <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 17l5 5M19 10.5a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0"/></svg><input aria-label="Search games or genres"
          id="searchInput"
          name="q"
          type="text"
          autocomplete="off"
          placeholder="Search games, genres or platforms…"
          class="w-full px-4 py-2.5 rounded-xl bg-slate-900/90 border border-slate-700/80 focus:border-indigo-500 text-sm text-white placeholder-slate-400 outline-none"
        />
        <kbd aria-hidden="true">/</kbd>
        <span id="liveSearchStatus" class="hidden absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-extrabold text-indigo-300">Searching Steam...</span>
      </form>

      <div class="order-2 lg:order-3 flex items-center gap-2 text-xs font-extrabold">
        <span id="adminBackendBadge" class="hidden px-2.5 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-extrabold">● Checking Backend...</span>
        <select id="regionSelect" aria-label="Select country and currency" class="px-2.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-100 text-xs font-bold outline-none cursor-pointer">
          ${regionOptionsHtml}
        </select>
        <button id="alertsBtn" aria-label="Price alerts" type="button" class="relative px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700/80 text-slate-200 flex items-center gap-1.5">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 9a6 6 0 1 0-12 0c0 6-3 6-3 8h18c0-2-3-2-3-8M10 21h4"/></svg>
          <span class="hidden sm:inline">Alerts</span>
          <span id="alertsCount" class="hidden px-1.5 py-0.5 rounded-full bg-indigo-500 text-[10px] text-white font-black">0</span>
        </button>
        <button id="authBtn" type="button" class="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold">Sign in</button>
      </div>
    </div>

    <div class="border-t border-slate-800/60 bg-[#070b14]/80">
      <div class="max-w-7xl mx-auto px-3 sm:px-6 py-2 gp-categories">
        <button id="tabsPrev" type="button" class="gp-arrow" aria-label="Previous categories" title="Previous categories" aria-controls="dealTabs" disabled><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg></button>
        <nav id="dealTabs" aria-label="Primary categories and deals" class="flex items-center gap-1.5 text-xs font-extrabold no-scrollbar">
          <a href="/" class="${navClass('/')}">Home</a>
          <a href="/deals" class="${navClass('/deals')}">All Deals</a>
          <a href="/steam?country=${region.code}" class="${navClass('/steam','text-sky-300 hover:border-sky-500/60')}">Discover Steam</a>
          <a href="/epic?country=${region.code}" class="${navClass('/epic','text-violet-300 hover:border-violet-500/60')}">Discover Epic</a>
          <a href="/steam-deals" class="${navClass('/steam-deals', 'text-sky-300 hover:border-sky-500/60')}">Steam Deals</a>
          <a href="/epic-games-deals" class="${navClass('/epic-games-deals', 'text-slate-200 hover:border-slate-500/60')}">Epic Deals</a>
          <a href="/platform/playstation" class="${navClass('/platform/playstation','text-blue-300 hover:border-blue-500/60')}">PlayStation</a>
          <a href="/ps5-deals" class="${navClass('/ps5-deals', 'text-blue-300 hover:border-blue-500/60')}">PS5 Deals</a>
          <a href="/platform/xbox" class="${navClass('/platform/xbox', 'text-emerald-300 hover:border-emerald-500/60')}">Xbox</a>
          <a href="/xbox-deals" class="${navClass('/xbox-deals', 'text-emerald-300 hover:border-emerald-500/60')}">Xbox Deals</a>
          <a href="/physical-game-deals" class="${navClass('/physical-game-deals', 'text-fuchsia-300 hover:border-fuchsia-500/60')}">Physical Deals</a>
          <a href="/historical-lows" class="${navClass('/historical-lows', 'text-amber-300 hover:border-amber-500/60')}">★ Historical Lows</a>
          <a href="/upcoming-games" class="${navClass('/upcoming-games', 'text-violet-300 hover:border-violet-500/60')}">Upcoming</a>
          <a href="/free-games" class="${navClass('/free-games', 'text-teal-300 hover:border-teal-500/60')}">Free Games</a>
          <button type="button" id="libraryTabBtn" class="px-3 py-1.5 rounded-xl border border-slate-800 bg-slate-900/80 text-amber-300 hover:border-amber-500/60 whitespace-nowrap">⭐ My Library (<span id="libraryCount">0</span>)</button>
        </nav>
        <button id="tabsNext" type="button" class="gp-arrow" aria-label="Next categories" title="Next categories" aria-controls="dealTabs" ><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg></button>
        <button id="gpBrowse" type="button" aria-expanded="false" aria-controls="gpMenu" aria-label="Browse all categories"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="2" y="2" width="6" height="6" rx="1.4"/><rect x="12" y="2" width="6" height="6" rx="1.4"/><rect x="2" y="12" width="6" height="6" rx="1.4"/><rect x="12" y="12" width="6" height="6" rx="1.4"/></svg>Browse</button>
        <nav class="gp-nav-menu" aria-label="All game categories" id="gpMenu" hidden></nav>
        <div id="sortWrap" class="gp-sort" ${initialRoutePath==='/epic'||initialRoutePath==='/steam'||initialRoutePath.startsWith('/steam/')?'hidden':''}>
          <svg width="20" height="20" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"><path d="M4 6h11M4 11h8M4 16h5M18 5v14m-3-3 3 3 3-3"/></svg>
          <select id="sortSelect" aria-label="Sort games" class="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs font-bold text-slate-200 outline-none">
            <option value="featured">Sort: Featured</option>
            <option value="price_asc">Price: Low to High</option>
            <option value="price_desc">Price: High to Low</option>
            <option value="cut_desc">Biggest Discount %</option>
            <option value="newest">Newest First</option>
          </select>
        </div>
      </div>
    </div>
  </header>

  <main class="max-w-7xl mx-auto px-3 sm:px-6 py-6 space-y-8">
    <section id="liveSearchSection" class="hidden space-y-4">
      <div class="flex items-center justify-between gap-2">
        <h2 id="liveSearchHeading" class="text-lg font-black text-indigo-300">Live Steam Catalog Results</h2>
        <button id="clearSearchBtn" type="button" class="text-xs font-bold text-slate-400 hover:text-white">Clear Search ✕</button>
      </div>
      <div id="liveSearchGrid" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"></div>
    </section>

    <div id="ssrMainContainer" class="space-y-8">
      ${ssrMainHtml}
    </div>

    <footer class="pt-8 pb-6 border-t border-slate-800/80 space-y-6 text-xs text-slate-400">
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-6">
        <div class="space-y-2">
          <h2 class="text-xs font-black uppercase tracking-wider text-slate-200">GamePulse Price Tracker</h2>
          <p class="leading-relaxed">Compare verified standalone PC &amp; console game prices across Steam, Epic Games, Xbox Store, PlayStation Store, and authorized local physical disc retailers.</p>
        </div>
        <div class="space-y-2">
          <h2 class="text-xs font-black uppercase tracking-wider text-slate-200">Store &amp; Deal Trackers</h2>
          <ul class="space-y-1.5">
            <li><a href="/deals" class="hover:text-indigo-300">All Digital Game Deals</a></li>
            <li><a href="/steam-deals" class="hover:text-indigo-300">Steam Deals</a></li>
            <li><a href="/epic" class="hover:text-violet-300">Discover Epic Games</a></li>
            <li><a href="/epic-games-deals" class="hover:text-indigo-300">Epic Games Store Deals</a></li>
            <li><a href="/ps5-deals" class="hover:text-indigo-300">PS5 Store Deals</a></li>
            <li><a href="/xbox-deals" class="hover:text-indigo-300">Xbox Store Deals</a></li>
            <li><a href="/physical-game-deals" class="hover:text-indigo-300">Physical Disc Deals</a></li>
            <li><a href="/historical-lows" class="hover:text-indigo-300">Tracked Historical Lows</a></li>
            <li><a href="/upcoming-games" class="hover:text-indigo-300">Upcoming 2026 Games</a></li>
            <li><a href="/free-games" class="hover:text-indigo-300">Free PC Games</a></li>
          </ul>
        </div>
        <div class="space-y-2">
          <h2 class="text-xs font-black uppercase tracking-wider text-slate-200">Budget &amp; Genre Deals</h2>
          <ul class="space-y-1.5">
            <li><a href="/games-under-500-india" class="hover:text-indigo-300">Games Under ₹500 (India)</a></li>
            <li><a href="/games-under-1000-india" class="hover:text-indigo-300">Games Under ₹1,000 (India)</a></li>
            <li><a href="/games-under-10-usd" class="hover:text-indigo-300">Games Under $10 USD</a></li>
            <li><a href="/games-under-20-usd" class="hover:text-indigo-300">Games Under $20 USD</a></li>
            <li><a href="/best-rpg-deals" class="hover:text-indigo-300">Best RPG Deals</a></li>
            <li><a href="/best-open-world-deals" class="hover:text-indigo-300">Best Open World Deals</a></li>
            <li><a href="/best-multiplayer-deals" class="hover:text-indigo-300">Best Multiplayer Deals</a></li>
          </ul>
        </div>
        <div class="space-y-2">
          <h2 class="text-xs font-black uppercase tracking-wider text-slate-200">Platforms &amp; Genres</h2>
          <ul class="space-y-1.5">
            <li><a href="/platform/pc" class="hover:text-indigo-300">All PC Games</a></li>
            <li><a href="/platform/ps5" class="hover:text-indigo-300">All PS5 Games</a></li>
            <li><a href="/platform/xbox" class="hover:text-indigo-300">Xbox</a></li>
            <li><a href="/platform/physical-discs" class="hover:text-indigo-300">All Physical Discs</a></li>
            <li><a href="/genre/rpg" class="hover:text-indigo-300">RPG Catalog</a></li>
            <li><a href="/genre/horror" class="hover:text-indigo-300">Horror Catalog</a></li>
            <li><a href="/genre/strategy" class="hover:text-indigo-300">Strategy &amp; RTS</a></li>
          </ul>
        </div>
        <div class="space-y-2">
          <h2 class="text-xs font-black uppercase tracking-wider text-slate-200">Popular Games</h2>
          <ul class="space-y-1.5">
            <li><a href="/games/grand-theft-auto-vi" class="hover:text-indigo-300">Grand Theft Auto VI Price</a></li>
            <li><a href="/games/elden-ring" class="hover:text-indigo-300">ELDEN RING Price History</a></li>
            <li><a href="/games/resident-evil-requiem" class="hover:text-indigo-300">Resident Evil Requiem Price</a></li>
            <li><a href="/games/crimson-desert" class="hover:text-indigo-300">Crimson Desert Price</a></li>
            <li><a href="/games/black-myth-wukong" class="hover:text-indigo-300">Black Myth: Wukong Price</a></li>
            <li><a href="/games/cyberpunk-2077" class="hover:text-indigo-300">Cyberpunk 2077 Price History</a></li>
          </ul>
        </div>
      </div>
      <div class="pt-4 border-t border-slate-800/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span id="footerRegionNote">© 2026 GamePulse (${escapeHtml(region.flag)} ${escapeHtml(region.currency)}) • Verified standalone base-game pricing • <strong class="text-slate-400">Build: ${escapeHtml(BUILD_VERSION)}</strong></span>
        <div class="flex items-center gap-4">
          <a href="/sitemap.xml" class="hover:text-slate-300">XML Sitemap</a>
          <a href="/robots.txt" class="hover:text-slate-300">Robots.txt</a>
        </div>
      </div>
    </footer>
  </main>

  <div id="comparisonModal" class="fixed inset-0 z-50 hidden items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-md">
    <div class="relative w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-3xl bg-[#0b1120] border border-slate-700/80 shadow-2xl">
      <button id="closeModalBtn" type="button" aria-label="Close popup" class="sticky top-3 float-right mr-3 mt-3 z-20 w-9 h-9 rounded-full bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white flex items-center justify-center font-bold">✕</button>
      <div id="modalBody" class="p-4 sm:p-7 space-y-6"></div>
    </div>
  </div>

  <button type="button" id="gpNotice" aria-live="polite"></button>
  <div id="alertsModal" class="fixed inset-0 z-50 hidden items-center justify-end bg-black/70 backdrop-blur-sm">
    <div class="w-full max-w-md h-full bg-[#0b1120] border-l border-slate-800 p-5 flex flex-col justify-between overflow-y-auto">
      <div class="space-y-4">
        <div class="flex items-center justify-between border-b border-slate-800 pb-3">
          <h3 class="text-base font-black text-white">🔔 Your Price Drop Alerts</h3>
          <button id="closeAlertsBtn" type="button" class="text-slate-400 hover:text-white font-bold">✕</button>
        </div>
        <div id="alertsList" class="space-y-3 text-xs"></div>
      </div>
      <p class="text-[11px] text-slate-500 pt-4 border-t border-slate-800">Alerts are saved in this browser. Check GamePulse for verified digital prices in your selected region.</p>
    </div>
  </div>

  <div id="authModal" class="fixed inset-0 z-50 hidden items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
    <div class="w-full max-w-sm rounded-3xl bg-[#0b1120] border border-slate-700 p-6 space-y-4">
      <div class="flex items-center justify-between">
        <h3 class="text-lg font-black text-white">Sign in to GamePulse</h3>
        <button id="closeAuthBtn" type="button" class="text-slate-400 hover:text-white font-bold">✕</button>
      </div>
      <p class="text-xs text-slate-400">Save your game library, track price drop alerts, and post community reviews.</p>
      <form id="authForm" class="space-y-3">
        <input id="authNameInput" type="text" required placeholder="Display Name (e.g. Alex)" class="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white outline-none focus:border-indigo-500" />
        <input id="authEmailInput" type="email" required placeholder="Email Address" class="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white outline-none focus:border-indigo-500" />
        <button type="submit" class="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-black">Continue</button>
      </form>
    </div>
  </div>

  <script id="gp-ssr-data" type="application/json">${bootPayload}</script>
  <script>
    (function() {
      function stripTrailingSlashes(val) {
        var s = String(val || '');
        while (s.length > 0 && s.charAt(s.length - 1) === '/') {
          s = s.slice(0, -1);
        }
        return s;
      }

      var boot = JSON.parse(document.getElementById('gp-ssr-data').textContent || '{}');
      var CATALOG_LIST = boot.catalog || [];
      var REGIONS_MAP = boot.regions || {};
      var VERIFIED_IDS = boot.verifiedProductIds || {};
      var VERIFIED_SLUG_IDS = boot.verifiedSlugProductIds || {};
      var BLOCKED_ADDON_IDS = new Set(boot.blockedXboxAddonIds || []);
      var BLOCKED_RETAILERS = boot.blockedPhysicalRetailers || [];
      var BUILD_VER = boot.buildVersion || 'r23';
      var BACKEND_URL = stripTrailingSlashes(window.__GP_BACKEND_URL__ || '');
      var HAS_LIVE_BACKEND = Boolean(BACKEND_URL && BACKEND_URL.indexOf('localhost') === -1 && BACKEND_URL.indexOf('127.0.0.1') === -1);

      var bySlug = new Map();
      var byId = new Map();
      CATALOG_LIST.forEach(function(g) {
        bySlug.set(g.slug, g);
        byId.set(g.id, g);
        var compact=boot.gridPrices||{};
        if(compact[g.id]){
          var bucket=boot.ssrLiveMap[g.id]={};
          Object.keys(compact[g.id]).forEach(function(k){
            var a=compact[g.id][k];
            bucket[k]={price:a[0],regular:a[1],cut:a[2],verifiedAt:a[3],expiresAt:a[4],priceType:a[5],url:k==='steam'?'https://store.steampowered.com/'+(g.steamPackageId?'sub/'+g.steamPackageId:'app/'+g.steamAppId)+'/':a[6],matchedSteamId:a[7],psPlatformVersion:a[8],productId:a[9],historyLow:a[10],epicSlug:a[11],trackedLow:a[12],
              currency:REGIONS_MAP[boot.regionCode].currency,bigId:k==='xbox'?a[9]:null,verified:true};
          });
        }
      });

      function getClientMapping(game) {
  if(game?.expanded)return game;
        if (!game) return null;
        if (game.steamAppId && VERIFIED_IDS[String(game.steamAppId)]) return VERIFIED_IDS[String(game.steamAppId)];
        if (game.slug && VERIFIED_SLUG_IDS[String(game.slug)]) return VERIFIED_SLUG_IDS[String(game.slug)];
        return null;
      }

      function safeStoreGet(key, fallback) {
        try {
          var v = window.localStorage.getItem(key);
          return v !== null ? v : fallback;
        } catch (e) {
          return fallback;
        }
      }

      function safeStoreSet(key, val) {
        try {
          window.localStorage.setItem(key, val);
        } catch (e) {}
      }

      function safeStoreJson(key, fallback) {
        try {
          var raw = window.localStorage.getItem(key);
          return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
          return fallback;
        }
      }

      var initialRegion = boot.lockedRegionCode || ((boot.initialRoutePath==='/epic'||boot.initialRoutePath==='/steam'||boot.initialRoutePath.indexOf('/steam/')===0)?boot.regionCode:'') || (new URLSearchParams(window.location.search).get('country')||'').toUpperCase() || safeStoreGet('gp_region_v8', '') || boot.regionCode || 'IN';
      if (!REGIONS_MAP[initialRegion]) initialRegion = 'IN';

      var initialLiveCache = {};
      if (boot.ssrLiveMap && typeof boot.ssrLiveMap === 'object') {
        Object.keys(boot.ssrLiveMap).forEach(function(gid) {
          initialLiveCache[gid + ':' + (boot.regionCode || initialRegion)] = boot.ssrLiveMap[gid];
        });
      }

      var state = {
        regionCode: initialRegion,
        lockedRegionCode: boot.lockedRegionCode || '',
        liveCache: initialLiveCache,
        liveSearchResults: [],
        alerts: [].concat(safeStoreJson('gp_alerts_v8', [])||[]).map(function(a){
          if(a?.gameId==='aaa-271590')return Object.assign({},a,{gameId:'aaa-3240220',title:'Grand Theft Auto V Enhanced'});
          if(!a||!['aaa-1547000','aaa-1546990','aaa-1546970'].includes(a.gameId))return a;
          return Object.assign({},a,{gameId:'gp-grand-theft-auto-the-trilogy-the-definitive-edition',slug:'grand-theft-auto-the-trilogy-the-definitive-edition',title:'Grand Theft Auto: The Trilogy – The Definitive Edition'});
        }).filter(Boolean),
        library: Array.from(new Set([].concat(safeStoreJson('gp_library_v8', [])||[]).map(function(id){if(id==='aaa-271590')return 'aaa-3240220';return ["aaa-1547000","aaa-1546990","aaa-1546970"].includes(id)?'gp-grand-theft-auto-the-trilogy-the-definitive-edition':id;}))),
        reviews: safeStoreJson('gp_reviews_v8', {}),
        user: safeStoreJson('gp_user_v8', null),
        activeGame: null,
        showingLibrary: false,
        isAdmin: false
      };

      var dom = {
        regionSelect: document.getElementById('regionSelect'),
        sortSelect: document.getElementById('sortSelect'),
        searchInput: document.getElementById('searchInput'),
        searchForm: document.getElementById('searchForm'),
        liveSearchStatus: document.getElementById('liveSearchStatus'),
        liveSearchSection: document.getElementById('liveSearchSection'),
        liveSearchHeading: document.getElementById('liveSearchHeading'),
        liveSearchGrid: document.getElementById('liveSearchGrid'),
        clearSearchBtn: document.getElementById('clearSearchBtn'),
        modal: document.getElementById('comparisonModal'),
        modalBody: document.getElementById('modalBody'),
        closeModalBtn: document.getElementById('closeModalBtn'),
        alertsBtn: document.getElementById('alertsBtn'),
        alertsCount: document.getElementById('alertsCount'),
        alertsModal: document.getElementById('alertsModal'),
        alertsList: document.getElementById('alertsList'),
        closeAlertsBtn: document.getElementById('closeAlertsBtn'),
        authBtn: document.getElementById('authBtn'),
        authModal: document.getElementById('authModal'),
        closeAuthBtn: document.getElementById('closeAuthBtn'),
        authForm: document.getElementById('authForm'),
        libraryTabBtn: document.getElementById('libraryTabBtn'),
        libraryCount: document.getElementById('libraryCount'),
        adminBadge: document.getElementById('adminBackendBadge'),
        footerRegionNote: document.getElementById('footerRegionNote')
      };

      function esc(s) {
        return String(s === null || s === undefined ? '' : s)
          .split('&').join('&amp;')
          .split('<').join('&lt;')
          .split('>').join('&gt;')
          .split('"').join('&quot;')
          .split("'").join('&#39;');
      }

      function slugifyClient(title) {
        return String(title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'game';
      }

      function formatVerifiedTime(iso) {
        if (!iso) return '';
        try {
          var d = new Date(iso);
          if (isNaN(d.getTime())) return '';
          return d.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
        } catch (e) {
          return '';
        }
      }

      function getRegion() {
        return REGIONS_MAP[state.regionCode] || REGIONS_MAP.IN;
      }

      function formatMoney(amount, reg) {
        reg = reg || getRegion();
        if (amount === null || amount === undefined || isNaN(Number(amount))) return 'Price unavailable';
        var val = Number(amount);
        if (val <= 0) return 'FREE';
        try {
          return new Intl.NumberFormat(reg.locale, {
            style: 'currency',
            currency: reg.currency,
            minimumFractionDigits: reg.code==='IN'&&!Number.isInteger(val)?2:reg.decimals,
            maximumFractionDigits: reg.code==='IN'?2:reg.decimals
          }).format(val);
        } catch (e) {
          return reg.symbol + val.toFixed(reg.decimals);
        }
      }

      function validateClientOffer(offer, game, currency) {
        var age=Date.now()-Date.parse(offer?.verifiedAt);
        if(offer?.verified!==true || !(age>=-300000 && age<(offer.retailer?86400000:21600000)))return false;
        if(offer.currency&&offer.currency!==currency)return false;
        if(offer.expiresAt&&!(Date.parse(offer.expiresAt)>Date.now()))return false;
        if (!offer || typeof offer.price !== 'number' || !isFinite(offer.price) || offer.price < 0) return false;
        if (offer.isStandaloneBaseGame === false) return false;
        if (offer.productId && BLOCKED_ADDON_IDS.has(String(offer.productId).toUpperCase())) return false;
        if (offer.title && new RegExp('\\\\b(dlc|deluxe\\\\s+kit|upgrade\\\\s+kit|season\\\\s+pass|expansion\\\\s+pass|soundtrack|demo|trial|beta)\\\\b', 'i').test(offer.title)) return false;
        if (offer.retailer) {
          var rLow = String(offer.retailer).toLowerCase();
          for (var i = 0; i < BLOCKED_RETAILERS.length; i++) {
            if (rLow.indexOf(BLOCKED_RETAILERS[i]) !== -1) return false;
          }
          if (offer.condition !== 'Pre-Owned' && (rLow.indexOf('cashify') !== -1 || rLow.indexOf('gameloot') !== -1 || rLow.indexOf('gamenation') !== -1)) {
            return false;
          }
        }
        var mapping = getClientMapping(game);
        if (mapping && offer.price > 0 && !(offer.productId && game.psRegionProductIds?.[currency==='INR'?'IN':currency==='USD'?'US':'']===offer.productId && offer.price<=(currency==='INR'?15000:200)) && !(game.steamAppId && String(offer.productId)===String(game.steamAppId) && offer.url?.startsWith('https://store.steampowered.com/app/'+game.steamAppId+'/')) && !(game.xboxBigId && offer.bigId === game.xboxBigId && offer.productId === game.xboxBigId)) {
          var cur = String(currency || offer.currency || '').toUpperCase();
          if (cur === 'INR') {
            if (!(offer.epicSlug===game.slug && offer.productId && offer.verified===true) && mapping.minPriceInr && offer.price < mapping.minPriceInr) return false;
            if (mapping.maxPriceInr && offer.price > mapping.maxPriceInr) return false;
          } else if (cur === 'USD') {
            if (!(offer.epicSlug===game.slug && offer.productId && offer.verified===true) && mapping.minPriceUsd && offer.price < mapping.minPriceUsd) return false;
            if (mapping.maxPriceUsd && offer.price > mapping.maxPriceUsd) return false;
          }
        }
        return true;
      }

      function computeOffers(game) {
        var reg = getRegion();
        var cacheKey = game.id + ':' + reg.code;
        var live = state.liveCache[cacheKey] || {};
        var stores = game.stores || ['steam'];
        var digital = [];

        if (stores.indexOf('steam') !== -1 || game.steamAppId) {
          var sCand = live.steam || (game.liveDirectPrice !== undefined && game.liveCountry === reg.code ? {
            productId: String(game.steamAppId || ''),
            price: game.liveDirectPrice,
            regular: game.liveDirectRegular || game.liveDirectPrice,
            cut: game.liveDirectRegular > game.liveDirectPrice ? Math.round(((game.liveDirectRegular - game.liveDirectPrice) / game.liveDirectRegular) * 100) : 0,
            currency: reg.currency,
            verified: true,
            liveDirect: true,
            verifiedAt: game.verifiedAt || new Date().toISOString()
          } : null);
          var alt=live.steamAlternative;
          var sOk = sCand && validateClientOffer(sCand, game, reg.currency);
          digital.push({
            id: 'steam',
            restricted: !sOk && live.steamRestriction?.country===reg.code && Date.now()-Date.parse(live.steamRestriction.verifiedAt)<3600000,
            alternative: !sOk && alt && alt.currency===reg.currency && Date.now()-Date.parse(alt.verifiedAt)<21600000 &&
              (!alt.expiresAt||Date.parse(alt.expiresAt)>Date.now())?alt:null,
            store: 'Steam',
            platform: 'PC',
            price: sOk ? sCand.price : null,
            regular: sOk ? sCand.regular : null,
            low: sOk ? (sCand.historyLow || sCand.price) : null,
            cut: sOk ? (sCand.cut || 0) : 0,
            liveDirect: Boolean(sOk),
            verified: Boolean(sOk),
            verifiedAt: sOk ? sCand.verifiedAt : null,
            url: (sOk && sCand.url) || (game.steamPackageId?'https://store.steampowered.com/sub/'+game.steamPackageId+'/':null) || (game.steamAppId ? 'https://store.steampowered.com/app/' + game.steamAppId + '/' : 'https://store.steampowered.com/search/?term=' + encodeURIComponent(game.title))
          });
        }

        if (stores.indexOf('epic') !== -1 || live.epic?.matchedSteamId || (reg.code==='IN' && game.epicOtherIN)) {
          var eCand = live.epic || null;
          var eOk = eCand && validateClientOffer(eCand, game, reg.currency);
          var edition=live.epicAlternative;
          var age=Date.now()-Date.parse(edition?.verifiedAt);
          digital.push({
            id: 'epic',
            editionName: !eOk && reg.code==='IN' && game.epicOtherIN?.label,
            alternative: !eOk && edition && edition.country===reg.code && edition.currency===reg.currency &&
              age>=-300000 && age<21600000 && (!edition.expiresAt||Date.parse(edition.expiresAt)>Date.now())?edition:null,
            store: 'Epic Games Store',
            platform: 'PC',
            price: eOk ? eCand.price : null,
            regular: eOk ? eCand.regular : null,
            low: eOk ? (eCand.historyLow || eCand.price) : null,
            cut: eOk ? (eCand.cut || 0) : 0,
            liveDirect: Boolean(eOk),
            verified: Boolean(eOk),
            verifiedAt: eOk ? eCand.verifiedAt : null,
            url: (eOk && eCand.url) || (reg.code==='IN' && game.epicOtherIN && 'https://store.epicgames.com/en-US/p/'+game.epicOtherIN.page) || (game.epicPage ? 'https://store.epicgames.com/en-US/p/' + game.epicPage
              : 'https://store.epicgames.com/en-US/browse?q=' + encodeURIComponent(game.title))
          });
        }

        if (stores.indexOf('xbox') !== -1) {
          var xCand = live.xbox || null;
          var xOk = xCand && game.xboxBigId && xCand.bigId===game.xboxBigId && xCand.currency===reg.currency && validateClientOffer(xCand, game, reg.currency);
          var mapping = getClientMapping(game);
          var bigId = game.xboxBigId || '';
          var directXboxUrl = (xOk && xCand.url) || (bigId
            ? 'https://www.xbox.com/' + reg.xboxLocale + '/games/store/' + slugifyClient(game.title) + '/' + bigId
            : 'https://www.xbox.com/' + reg.xboxLocale + '/Search/Results?q=' + encodeURIComponent(game.title));
          digital.push({
            id: 'xbox',
            store: 'Xbox Store',
            platform: (xOk && xCand.priceType==='preorder'?'Pre-order · ':'')+(game.xboxTitle || 'Xbox Series X|S'),
            priceType:xOk ? xCand.priceType : 'unavailable',
            price: xOk ? xCand.price : null,
            regular: xOk ? xCand.regular : null,
            low: xOk ? (xCand.historyLow || xCand.price) : null,
            cut: xOk ? (xCand.cut || 0) : 0,
            liveDirect: Boolean(xOk),
            verified: Boolean(xOk),
            verifiedAt: xOk ? xCand.verifiedAt : null,
            url: directXboxUrl
          });
        }

        if (stores.indexOf('ps') !== -1) {
          var pCand = live.ps || null;
          var pOk = pCand && validateClientOffer(pCand, game, reg.currency);
          var psMapping = getClientMapping(game);
          var regionalProdId = (psMapping && psMapping.psRegionProductIds && psMapping.psRegionProductIds[reg.code]) || '';
          var conceptId = (psMapping && psMapping.psConceptId) || game.psConceptId || '';
          var directPsUrl = (pOk && pCand.url) || (regionalProdId
            ? 'https://store.playstation.com/' + reg.psLocale + '/product/' + regionalProdId
            : conceptId
            ? 'https://store.playstation.com/' + reg.psLocale + '/concept/' + conceptId
            : 'https://store.playstation.com/' + reg.psLocale + '/search/' + encodeURIComponent(game.title));
          digital.push({
            id: 'ps',
            store: 'PlayStation Store',
            platform: (pOk && pCand.psPlatformVersion) || game.psLabel || 'PS5',
            price: pOk ? pCand.price : null,
            regular: pOk ? pCand.regular : null,
            low: pOk ? (pCand.historyLow || pCand.price) : null,
            cut: pOk ? (pCand.cut || 0) : 0,
            liveDirect: Boolean(pOk),
            verified: Boolean(pOk),
            verifiedAt: pOk ? pCand.verifiedAt : null,
            url: directPsUrl
          });
        }

        var physical = Array.isArray(live.physical)
          ? live.physical.filter(function(o) { return validateClientOffer(o, game, reg.currency); })
          : [];

        digital.forEach(function(o){if(o.verified)o.trackedLow=live[o.id]?.trackedLow??null});
        var verifiedDigital = digital.filter(function(o) { return o.verified && typeof o.price === 'number'; }).sort(function(a, b) { return a.price - b.price; });
        var best = verifiedDigital[0] || { store: (digital[0] && digital[0].store) || 'Store', price: null, regular: null, cut: 0, verified: false, url: '#' };
        return {
          digital: digital,
          physical: physical,
          best: best,
          currentPlayers: live.currentPlayers || 0
        };
      }

      var more=boot.gridIds&&document.getElementById('moreGames');
      var gridHost=more&&document.querySelector('[data-games-grid]');
      var priceInsight=${priceInsight.toString()}, alertState=${alertState.toString()};
      var searchKey=${searchKey.toString()}, adviceMarkup=${adviceMarkup.toString()};
      ${client}
      var gridLimit=24,gridQuery='',gridMode='featured';
      function storeFocusKey(){
        if(storeFilter?.value)return storeFilter.value;
        var path=boot.initialRoutePath;
        if(path==='/platform/xbox'||path==='/xbox-deals')return 'xbox';
        if(path==='/platform/ps5'||path==='/platform/playstation'||path==='/ps5-deals')return 'ps';
        if(path==='/steam-deals')return 'steam';
        if(path==='/epic-games-deals')return 'epic';
        return '';
      }
      function redraw(reset){
        if(!gridHost)return;
        if(reset)gridLimit=24;
        var reg=getRegion(),list=gameList(),filtered=!!gridQuery||state.showingLibrary||filterActive();
        var heading=document.querySelector('.gp-trending');
        if(heading){
          document.getElementById('ssrMainContainer').classList.toggle('gp-filtered',!!gridQuery||state.showingLibrary);
          heading.lastChild.textContent=state.showingLibrary?'My library':gridQuery?'Search results':
            collectionFilter?.value==='added'?'Just added':collectionFilter?.value==='picks'?'Deal picks':filtered?'Matching games':'Trending games';
          heading.nextElementSibling.textContent=filtered?list.length+(list.length===1?' game':' games'):boot.gridIds.length.toLocaleString('en-US')+' games tracked';
          if(dom.libraryTabBtn)dom.libraryTabBtn.setAttribute('aria-pressed',String(state.showingLibrary));
        }
        var frag=document.createDocumentFragment();
        var wanted=list.slice(0,gridLimit),reuse=gridHost.children.length===wanted.length&&wanted.every(function(g,i){return gridHost.children[i]===gridNodes.get(g.id)});
        wanted.forEach(function(g){
          var card=gridNodes.get(g.id);
          if(!card){
            card=gridTemplate.content.firstElementChild.cloneNode(true);
            card.setAttribute('data-game-slug',g.slug);
            card.querySelector('h3').textContent=g.title;
            var image=card.querySelector('img');
            image.setAttribute('data-appid',g.steamAppId||'');
            image.setAttribute('data-title',g.title);
            image.alt=g.title+' price comparison';
            image.loading='lazy';image.removeAttribute('fetchpriority');
            image.src=g.artworkUrl;
            card.querySelector('[data-gp-year]').textContent=g.year;
            var labels=[];
            if(g.steamAppId||g.stores.includes('epic'))labels.push('PC');
            if(g.stores.includes('ps'))labels.push(g.psLabel||'PS5');
            if(g.stores.includes('xbox'))labels.push('Xbox');
            card.querySelector('[data-gp-platforms]').textContent=labels.join(' • ');
            gridNodes.set(g.id,card);
          }
          card.href='/games/'+g.slug+'?country='+reg.code;
          if(!reuse)frag.appendChild(card);
        });
        if(!reuse)gridHost.replaceChildren(frag);
        more.hidden=gridLimit>=list.length;
        document.getElementById('gridStatus').textContent=list.length?Math.min(gridLimit,list.length)+' of '+list.length+' games':state.showingLibrary?'No saved games match this view.':'No games match this search.';
        updateVisibleCardsForRegion();
      }
      if(gridHost){
        var gridNodes=new Map(),gridTemplate=document.createElement('template');
        gridTemplate.innerHTML=gridHost.firstElementChild.outerHTML;
        gridHost.querySelectorAll('[data-game-slug]').forEach(function(el){
          var g=bySlug.get(el.getAttribute('data-game-slug'));if(g)gridNodes.set(g.id,el);
        });
        more.addEventListener('click',function(){gridLimit+=24;redraw(false);});
      }

      function updateFeaturePrice() {
        var reg = getRegion();
        var panel=document.querySelector('[data-pick]');
        if(panel){
          var item=bySlug.get(panel.dataset.pick);
          if(item){
            var offer=computeOffers(item).best;
            panel.querySelector('strong').textContent=offer.verified?formatMoney(offer.price,reg):'Check prices';
            panel.querySelector('s').textContent=offer.verified&&offer.cut>0&&offer.regular?formatMoney(offer.regular,reg):'';
            panel.querySelector('b').textContent=offer.verified&&offer.cut>0?'-'+offer.cut+'%':'';
            panel.querySelector('span').textContent=offer.verified?offer.store:'';
          }
        }
      }
      function updateVisibleCardsForRegion(){
        var reg=getRegion();
        updateFeaturePrice();
        syncAlerts();
        if (dom.footerRegionNote) {
          dom.footerRegionNote.innerHTML = '© 2026 GamePulse (' + esc(reg.flag) + ' ' + esc(reg.currency) + ') • Verified standalone base-game pricing • <strong class="text-slate-400">Build: ' + esc(BUILD_VER) + '</strong>';
        }
        document.querySelectorAll('[data-game-slug]').forEach(function(card) {
          var slug = card.getAttribute('data-game-slug');
          var game = bySlug.get(slug);
          if (!game) return;
          var m = computeOffers(game);
          var isXboxPage = boot.initialRoutePath==='/platform/xbox' || boot.initialRoutePath==='/xbox-deals';
          var focus=storeFocusKey();
          if(focus)m.best=m.digital.find(function(o){return o.id===focus;})||{verified:false};
          var bestEl = card.querySelector('[data-card-best-price]');
          var bestStoreEl = card.querySelector('[data-card-best-store]');
          var pillsEl = card.querySelector('[data-card-store-pills]');
          var cutEl = card.querySelector('[data-card-cut]');
          var signal=card.querySelector('[data-signal]'),insight=priceInsight(m.best);
          if(signal)signal.textContent=insight?.low?'↘ Tracked low':insight?.saving&&m.best.cut>=50?'Save '+formatMoney(insight.saving,reg):'';
          var checked=card.querySelector('[data-checked-at]');
          if(checked)checked.textContent=m.best.verified&&m.best.verifiedAt?'Checked '+formatVerifiedTime(m.best.verifiedAt):'';
          if (bestEl) {
            bestEl.textContent = m.best.verified ? formatMoney(m.best.price, reg) : 'Price unavailable';
            bestEl.className = m.best.verified ? 'text-base font-black text-emerald-400' : 'text-xs font-bold text-slate-400';
          }
          if (bestStoreEl) bestStoreEl.textContent = focus&&!isXboxPage ? (m.best.store||'Store') : isXboxPage ? (m.best.priceType==='preorder'?'Xbox Store (pre-order)':'Xbox Store') : m.best.verified ? (m.digital.some(o=>o.alternative)?'Best standalone (':'Best (') + m.best.store + ')' : 'Status';
          if (pillsEl) {
            pillsEl.innerHTML = m.digital.map(function(o) {
              return '<span class="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] font-bold ' + (o.verified ? 'text-slate-300' : 'text-slate-500') + '">' + esc(o.store.replace(' Store', '')) + ': ' + esc(o.verified ? formatMoney(o.price, reg) : o.alternative?o.alternative.title+' '+formatMoney(o.alternative.price,reg):o.id==='epic'?'Check Epic':'N/A') + '</span>';
            }).join('');
          }
          if (cutEl) {
            if (m.best.verified && m.best.cut > 0) {
              cutEl.textContent = '-' + m.best.cut + '%';
              cutEl.classList.remove('hidden');
            } else {
              cutEl.classList.add('hidden');
            }
          }
          card.setAttribute('data-sort-price', m.best.verified ? String(m.best.price) : '999999999');
          card.setAttribute('data-sort-cut', String(m.best.cut || 0));
        });
      }

      function sortVisibleGrid(mode) {
        if(gridHost){gridMode=mode;redraw(true);return;}
        var grid = document.querySelector('[data-games-grid]');
        if (!grid) return;
        var cards = Array.prototype.slice.call(grid.querySelectorAll('[data-game-card]'));
        cards.sort(function(a, b) {
          if (mode === 'price_asc') return Number(a.getAttribute('data-sort-price') || 999999999) - Number(b.getAttribute('data-sort-price') || 999999999);
          if (mode === 'price_desc') {
            var pa = Number(a.getAttribute('data-sort-price') || 999999999);
            var pb = Number(b.getAttribute('data-sort-price') || 999999999);
            if (pa >= 999999999 && pb >= 999999999) return 0;
            if (pa >= 999999999) return 1;
            if (pb >= 999999999) return -1;
            return pb - pa;
          }
          if (mode === 'cut_desc') return Number(b.getAttribute('data-sort-cut') || 0) - Number(a.getAttribute('data-sort-cut') || 0);
          if (mode === 'newest') return Number(b.getAttribute('data-sort-year') || 0) - Number(a.getAttribute('data-sort-year') || 0);
          return Number(a.getAttribute('data-sort-idx') || 0) - Number(b.getAttribute('data-sort-idx') || 0);
        });
        cards.forEach(function(c) { grid.appendChild(c); });
      }

      function filterCardsBySearch(q) {
        if(gridHost){gridQuery=String(q||'').trim();redraw(true);return;}
        var needle = String(q || '').toLowerCase().trim();
        document.querySelectorAll('[data-game-card]').forEach(function(card) {
          var hay = (card.getAttribute('data-search-hay') || '').toLowerCase();
          var slug = card.getAttribute('data-game-slug') || '';
          var game = bySlug.get(slug);
          var libMatch = !state.showingLibrary || (game && state.library.indexOf(game.id) !== -1);
          var words = needle.replace(/[^a-z0-9]+/g,' ').trim().split(' ').filter(Boolean);
          var cleanHay = hay.replace(/[^a-z0-9]+/g,' ');
          var textMatch = !needle || hay.indexOf(needle) !== -1 || (words.length>0 && words.every(function(word){ return cleanHay.indexOf(word)!==-1; }));
          card.style.display = libMatch && textMatch ? '' : 'none';
        });
      }

      function getSimilar(game) {
        var tags = (game.tags || []).filter(function(t) { return t !== 'aaa' && isNaN(Number(t)); });
        return CATALOG_LIST.filter(function(other) { return other.id !== game.id; })
          .map(function(other) {
            var score = (other.tags || []).filter(function(t) { return tags.indexOf(t) !== -1; }).length;
            return { other: other, score: score };
          })
          .filter(function(x) { return x.score > 0; })
          .sort(function(a, b) { return b.score - a.score || (b.other.players || 0) - (a.other.players || 0); })
          .slice(0, 4)
          .map(function(x) { return x.other; });
      }

      var charts=Object.create(null);
      function renderModalBody(game) {
        if (!game || !dom.modalBody) return;
        var reg = getRegion();
        var m = computeOffers(game);
        var storeNote = game.storeNote;
        if (game.epicStoreNote && !m.digital.some(o => o.id === 'epic' && o.verified)) {
          storeNote += ' ' + game.epicStoreNote;
        }
        var platforms = [];
        var st = game.stores || ['steam'];
        if (st.indexOf('steam') !== -1 || st.indexOf('epic') !== -1 || game.steamAppId) platforms.push('PC');
        if (st.indexOf('ps') !== -1) platforms.push(game.psLabel||'PS5');
        if (st.indexOf('xbox') !== -1) platforms.push('Xbox');
        var inLib = state.library.indexOf(game.id) !== -1;
        var gameReviews = state.reviews[game.id] || [];
        var similar = getSimilar(game);

        var digitalHtml = m.digital.map(function(o) {
          var liveTag = o.verified
            ? '<span class="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[9px] font-black">● VERIFIED</span>'
            : '<span class="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[9px] font-bold" >' + (o.alternative||o.editionName?'OTHER EDITION':o.restricted?'REGION RESTRICTED':o.id==='epic'||o.id==='steam'?'UNVERIFIED':'UNAVAILABLE') + '</span>';
          var cutTag = o.verified && o.cut > 0 ? '<span class="px-2 py-0.5 rounded bg-emerald-500 text-slate-950 text-xs font-black">-' + o.cut + '%</span>' : '';
          var regLine = o.verified && o.regular > o.price ? '<div class="text-xs text-slate-500 line-through">MRP: ' + esc(formatMoney(o.regular, reg)) + '</div>' : '';
          var lowLine = o.verified && o.trackedLow > 0 ? '<div class="text-[11px] text-amber-300/90 font-bold">Tracked paid low · ' + esc(formatMoney(o.trackedLow, reg)) + '</div>' : '';
          var timeLine = o.restricted?'':o.alternative?'<div class="text-[10px] text-slate-400">Checked '+esc(formatVerifiedTime(o.alternative.verifiedAt))+'</div>':o.verified && o.verifiedAt ? '<div class="text-[10px] text-slate-400">🕒 Verified ' + esc(formatVerifiedTime(o.verifiedAt)) + '</div>' : '<div class="text-[10px] text-slate-500">No verified price yet</div>';
          return '<div class="rounded-2xl border border-slate-800 bg-slate-950 p-4 flex flex-col justify-between gap-3">' +
            '<div>' +
              '<div class="flex items-center justify-between gap-1.5">' +
                '<span class="text-xs font-black text-indigo-300">' + esc(o.store) + '</span>' +
                cutTag +
              '</div>' +
              '<div class="flex items-center gap-1.5 mt-1.5">' +
                '<span class="text-[10px] text-slate-400 font-bold">' + esc(o.platform) + '</span>' +
                liveTag +
              '</div>' +
            '</div>' +
            '<div class="space-y-0.5">' +
              '<div class="' + (o.verified ? 'text-xl font-black text-white' : 'text-sm font-bold text-slate-400') + '">' + esc(o.verified ? formatMoney(o.price, reg) : o.alternative?o.alternative.title+' '+formatMoney(o.alternative.price,reg):o.editionName?'Check '+o.editionName+' on Epic':o.restricted?'Unavailable in this region':o.id==='steam'?'Check price on Steam':o.id==='epic'?'Check price on Epic':'Price unavailable') + '</div>' +
              regLine + lowLine + timeLine +
            '</div>' +
            '<a href="' + esc(o.alternative?.url||o.url) + '" target="_blank" rel="noopener noreferrer" class="block w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-center text-xs font-extrabold text-white transition">Open ' + esc(o.store.replace(' Store', '')) + ' ↗</a>' +
          '</div>';
        }).join('');

        var physicalHtml = '';
        if (st.indexOf('ps') !== -1 || st.indexOf('xbox') !== -1) {
          var newDiscs = m.physical.filter(function(p) { return p.condition !== 'Pre-Owned'; });
          var preOwnedDiscs = m.physical.filter(function(p) { return p.condition === 'Pre-Owned'; });
          physicalHtml = '<div class="space-y-3">' +
            '<div class="flex items-center justify-between">' +
              '<h4 class="text-xs font-black uppercase tracking-wider text-fuchsia-200">💿 Verified Local Physical Console Discs (' + esc(reg.flag) + ' ' + esc(reg.name) + ')</h4>' +
            '</div>' +
            (newDiscs.length ? '<div class="grid grid-cols-1 sm:grid-cols-3 gap-3">' +
              newDiscs.map(function(p) {
                return '<div class="rounded-2xl border border-slate-800 bg-slate-950 p-4 flex items-center justify-between gap-3">' +
                  '<div>' +
                    '<div class="flex items-center gap-1.5">' +
                      '<span class="text-xs font-black text-white">' + esc(p.retailer) + '</span>' +
                      '<span class="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-black">NEW • VERIFIED</span>' +
                    '</div>' +
                    '<div class="text-[11px] text-slate-400 mt-0.5">' + esc(p.delivery || 'New Sealed Disc') + '</div>' +
                    '<div class="text-lg font-black text-fuchsia-300 mt-1">' + esc(formatMoney(p.price, reg)) + '</div>' +
                    (p.verifiedAt ? '<div class="text-[10px] text-slate-400">🕒 Verified ' + esc(formatVerifiedTime(p.verifiedAt)) + '</div>' : '') +
                  '</div>' +
                  '<a href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer" class="px-3 py-2 rounded-xl bg-fuchsia-600/30 hover:bg-fuchsia-600 border border-fuchsia-500/40 text-xs font-extrabold text-white shrink-0">Buy Disc ↗</a>' +
                '</div>';
              }).join('') +
            '</div>' : '<div class="rounded-2xl border border-slate-800/80 bg-slate-950/60 px-4 py-3 text-xs text-slate-400">Physical disc price unavailable from authorized local retailers right now.</div>') +
            (preOwnedDiscs.length ? '<div class="pt-2 space-y-2"><div class="text-[11px] font-extrabold uppercase tracking-wider text-amber-300">Pre-Owned / Used Console Discs</div><div class="grid grid-cols-1 sm:grid-cols-3 gap-3">' +
              preOwnedDiscs.map(function(p) {
                return '<div class="rounded-2xl border border-amber-500/30 bg-slate-950 p-4 flex items-center justify-between gap-3">' +
                  '<div>' +
                    '<div class="flex items-center gap-1.5"><span class="text-xs font-black text-white">' + esc(p.retailer) + '</span><span class="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-black">PRE-OWNED</span></div>' +
                    '<div class="text-lg font-black text-amber-300 mt-1">' + esc(formatMoney(p.price, reg)) + '</div>' +
                    (p.verifiedAt ? '<div class="text-[10px] text-slate-400">🕒 Verified ' + esc(formatVerifiedTime(p.verifiedAt)) + '</div>' : '') +
                  '</div>' +
                  '<a href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer" class="px-3 py-2 rounded-xl bg-amber-600/25 hover:bg-amber-600 border border-amber-500/40 text-xs font-extrabold text-white shrink-0">View ↗</a>' +
                '</div>';
              }).join('') +
            '</div></div>' : '') +
          '</div>';
        }

        var similarHtml = similar.length ? (
          '<div class="rounded-2xl bg-slate-950/70 border border-slate-800/90 p-4 space-y-3">' +
            '<h4 class="text-xs font-black uppercase tracking-wider text-slate-300">Similar Games &amp; Price Trackers</h4>' +
            '<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">' +
              similar.map(function(sim) {
                var sm = computeOffers(sim);
                return '<a href="/games/' + esc(sim.slug) + '" class="rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/50 p-2.5 flex items-center justify-between gap-2 transition">' +
                  '<span class="text-xs font-bold text-slate-200 line-clamp-1">' + esc(sim.title) + '</span>' +
                  '<span class="text-xs font-black ' + (sm.best.verified ? 'text-emerald-400' : 'text-slate-500') + ' shrink-0">' + esc(sm.best.verified ? formatMoney(sm.best.price, reg) : 'N/A') + '</span>' +
                '</a>';
              }).join('') +
            '</div>' +
          '</div>'
        ) : '';

        var reviewsHtml = '<div class="rounded-2xl bg-slate-950/70 border border-slate-800 p-4 space-y-3">' +
          '<h4 class="text-xs font-black uppercase tracking-wider text-slate-300">Community Reviews (' + gameReviews.length + ')</h4>' +
          '<form id="modalReviewForm" class="flex flex-col sm:flex-row gap-2">' +
            '<input id="modalReviewInput" type="text" required placeholder="Share your quick take or deal tip for ' + esc(game.title) + '..." class="flex-1 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white outline-none focus:border-indigo-500" />' +
            '<button type="submit" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-extrabold text-white shrink-0">Post Review</button>' +
          '</form>' +
          (gameReviews.length ? '<div class="space-y-2">' + gameReviews.map(function(rv) {
            return '<div class="rounded-xl bg-slate-900/80 border border-slate-800 px-3 py-2 text-xs"><span class="font-bold text-indigo-300">' + esc(rv.author) + ':</span> <span class="text-slate-300">' + esc(rv.text) + '</span></div>';
          }).join('') + '</div>' : '<p class="text-[11px] text-slate-500">Be the first to share a tip or review for this game.</p>') +
        '</div>';

        var insight=priceInsight(m.best);
        var savedAlert=state.alerts.find(function(a){return a.gameId===game.id&&a.currency===reg.currency&&(!a.country||a.country===reg.code)});
        var targetDefault=savedAlert?.target??insight?.previous??(m.best.verified&&m.best.price>0?Number((m.best.price*.8).toFixed(reg.code==='IN'?2:reg.decimals)):'');

        dom.modalBody.innerHTML =
          '<div class="grid grid-cols-1 md:grid-cols-3 gap-5 items-center">' +
            '<div class="aspect-[16/9] rounded-2xl overflow-hidden border border-slate-800 bg-slate-950">' +
              '<img src="' + esc(game.artworkUrl || '') + '" alt="' + esc(game.title) + '" data-appid="' + esc(game.steamAppId || '') + '" data-title="' + esc(game.title) + '" onerror="window.__gpImgFallback(this)" width="600" height="338" class="w-full h-full object-cover" />' +
            '</div>' +
            '<div class="md:col-span-2 space-y-2.5">' +
              '<div class="flex flex-wrap items-center gap-2 text-xs font-extrabold">' +
                '<span class="px-2.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/40">' + esc(game.year || 'PC') + '</span>' +
                '<span class="px-2.5 py-0.5 rounded bg-slate-800 text-slate-200">' + esc(platforms.join(' • ')) + '</span>' +
                '<span class="px-2.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">' + esc(reg.flag + ' ' + reg.currency) + '</span>' +
                (m.currentPlayers > 0 ? '<span class="px-2.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">👥 ' + Number(m.currentPlayers).toLocaleString() + ' online</span>' : '') +
              '</div>' +
              '<h2 class="text-2xl sm:text-3xl font-black text-white">' + esc(game.title) + '</h2>' +
              '<div class="flex flex-wrap items-center gap-2 pt-1">' +
                '<button id="modalSaveLibBtn" type="button" class="px-3.5 py-2 rounded-xl ' + (inLib ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 hover:bg-slate-700 text-slate-200') + ' text-xs font-extrabold">' + (inLib ? '★ Saved in Library' : '☆ Save to Library') + '</button>' +
                '<div class="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1">' +
                  '<span class="text-[11px] text-slate-400 font-bold">Alert ≤ ' + esc(reg.symbol) + '</span>' +
                  '<input id="modalAlertTarget" type="number" aria-label="Alert target" placeholder="Target" min="0" step="any" inputmode="decimal" value="' + esc(targetDefault) + '" class="w-20 bg-transparent text-xs font-black text-white outline-none" />' +
                  '<button id="modalSetAlertBtn" type="button" class="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-[11px] font-extrabold text-white">' + (savedAlert?'Update alert':'Set alert') + '</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="space-y-3">' +
            (storeNote?'<p class="text-sm text-amber-200">'+esc(storeNote)+(game.relatedSlug?' <a class="underline" href="/games/'+game.relatedSlug+'?country='+reg.code+'">View other edition</a>':'')+'</p>':'')+
            adviceMarkup(insight,m.best,reg,formatMoney,esc)+
            '<h3 class="text-xs font-black uppercase tracking-wider text-slate-300">Official Digital Store Comparison (' + esc(reg.flag + ' ' + reg.currency) + ')</h3>' +
            '<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">' + digitalHtml + '</div>' +
          '</div>' +
          (charts[game.id+':'+reg.code]||'') +
          (game.steamAppId ? '<a class="inline-flex text-sky-300 font-bold text-sm py-2" href="/steam/'+encodeURIComponent(game.steamAppId)+'?country='+reg.code+'">Steam screenshots and PC requirements →</a>' : '') +
          physicalHtml +
          similarHtml +
          reviewsHtml;

        var saveBtn = document.getElementById('modalSaveLibBtn');
        if (saveBtn) {
          saveBtn.addEventListener('click', function() {
            var idx = state.library.indexOf(game.id);
            if (idx === -1) state.library.push(game.id);
            else state.library.splice(idx, 1);
            safeStoreSet('gp_library_v8', JSON.stringify(state.library));
            if(gridHost&&state.showingLibrary)redraw(false);
            updateCounters();
            renderModalBody(game);
          });
        }

        var alertBtn = document.getElementById('modalSetAlertBtn');
        if (alertBtn) {
          alertBtn.addEventListener('click', function() {
            var inp = document.getElementById('modalAlertTarget');
            var val = Number(inp.value);
            if (!inp.value||!Number.isFinite(val)||val<0||val!==Number(val.toFixed(reg.code==='IN'?2:reg.decimals))) {
              inp.setCustomValidity('Enter a valid target in '+reg.currency+'.');inp.reportValidity();inp.oninput=function(){inp.setCustomValidity('')};return;
            }
            inp.setCustomValidity('');
            var previous=state.alerts;
            state.alerts=previous.filter(function(a){return a.gameId!==game.id||a.currency!==reg.currency||a.country&&a.country!==reg.code});
            state.alerts.unshift({id:'al-'+Date.now(),gameId:game.id,slug:game.slug,title:game.title,target:val,country:reg.code,currency:reg.currency,symbol:reg.symbol});
            try{window.localStorage.setItem('gp_alerts_v8',JSON.stringify(state.alerts))}
            catch{state.alerts=previous;alertBtn.textContent='Storage blocked';return}
            updateCounters();syncAlerts();renderAlertsList();
            alertBtn.textContent='✓ Saved';
            setTimeout(function(){alertBtn.textContent='Update alert'},1500);
          });
        }

        var revForm = document.getElementById('modalReviewForm');
        if (revForm) {
          revForm.addEventListener('submit', function(ev) {
            ev.preventDefault();
            var inp = document.getElementById('modalReviewInput');
            var txt = inp ? inp.value.trim() : '';
            if (!txt) return;
            if (!state.reviews[game.id]) state.reviews[game.id] = [];
            state.reviews[game.id].unshift({ author: (state.user && state.user.name) || 'Gamer', text: txt, at: new Date().toISOString() });
            safeStoreSet('gp_reviews_v8', JSON.stringify(state.reviews));
            renderModalBody(game);
          });
        }
      }

      function applyOffers(game,reg,row){
        var key=game.id+':'+reg.code, bucket=state.liveCache[key]||(state.liveCache[key]={});
        Object.keys(row||{}).forEach(function(k){
          var o=row[k];
          if(k==='steamRestriction' && o.country===reg.code && o.productId===game.steamAppId){
            var time=Date.parse(o.verifiedAt);
            if(Date.now()-time>=3600000||time>Date.now()+300000||!Number.isFinite(time))return;
            if(Date.parse(bucket.steam?.verifiedAt)>time||Date.parse(bucket.steamAlternative?.verifiedAt)>time)return;
            delete bucket.steam;
            delete bucket.steamAlternative;
            bucket.steamRestriction=o;
            return;
          }
          if((k==='steam'||k==='steamAlternative')&&Date.parse(bucket.steamRestriction?.verifiedAt)>=Date.parse(o?.verifiedAt))return;
          if(k==='steamAlternative'||k==='epicAlternative'){
            if(!bucket[k]||Date.parse(o.verifiedAt)>=Date.parse(bucket[k].verifiedAt))bucket[k]=o;
            return;
          }
          if(k==='physical' && Array.isArray(o)){bucket.physical=o;return;}
          if(['ps','xbox','steam','epic'].indexOf(k)<0 || !validateClientOffer(o,game,reg.currency))return;
          if(!bucket[k] || Date.parse(o.verifiedAt)>=Date.parse(bucket[k].verifiedAt)){
            var prior=bucket[k];
            bucket[k]=prior?.trackedLow&&prior.productId===o.productId&&o.trackedLow==null?
              Object.assign({},o,{trackedLow:prior.trackedLow}):o;
          }
        });
      }
      if(boot.initialGameSlug)document.addEventListener('gp-detail-ready',function(e){
        var game=bySlug.get(boot.initialGameSlug);
        if(game&&state.regionCode===boot.regionCode)applyOffers(game,REGIONS_MAP[boot.regionCode],e.detail);
      },{once:true});
      function fetchLiveGameDetails(game){
        if(!game || !game.slug || !bySlug.has(game.slug))return;
        var reg=getRegion();
        fetch('/edge-api/detail?country='+reg.code+'&slug='+encodeURIComponent(game.slug))
          .then(function(r){return r.ok?r.json():null;})
          .then(function(data){
            if(!data || data.country!==reg.code || data.id!==game.id)return;
            applyOffers(game,reg,data.offers);
            charts[game.id+':'+reg.code]=data.chart;
            if(state.regionCode!==reg.code)return;
            if(state.activeGame===game && !dom.modal.classList.contains('hidden')&&!dom.modal.contains(document.activeElement))renderModalBody(game);
            updateVisibleCardsForRegion();
          }).catch(function(){});
      }
      // Re-evaluate discounts on open catalogue pages without polling stores.
      if(gridHost)setInterval(function(){
        if(!document.hidden){if(filterActive()||gridMode!=='featured')redraw(false);else updateVisibleCardsForRegion()}
      },60000);
      var priceRetryTimer,priceGeneration=0;
      // Recheck saved targets on visible catalogue pages at the normal refresh cadence.
      if(gridHost){
        var lastAlertCheck=Date.now();
        function checkTargets(){
          var reg=getRegion();
          if(document.hidden||Date.now()-lastAlertCheck<900000)return;
          if(!state.alerts.some(function(a){return byId.has(a.gameId)&&alertState(a,reg,null)!=='other'}))return;
          lastAlertCheck=Date.now();
          hydrateUnifiedCatalog(0,true);
        }
        setInterval(checkTargets,60000);
        document.addEventListener('visibilitychange',checkTargets);
      }
      function hydrateUnifiedCatalog(attempt,refreshTargets){
        var reg=getRegion(),field=storeFilter?'':storeFocusKey();
        if(boot.initialRoutePath==='/epic'||boot.initialRoutePath==='/steam'||boot.initialRoutePath.indexOf('/steam/')===0)return;
        attempt=Number(attempt)||0;
        clearTimeout(priceRetryTimer);
        var generation=++priceGeneration;
        var ids=boot.gridIds||CATALOG_LIST.map(function(g){return g.id;});
        function ready(){
          var available=ids.filter(function(id){
            var row=state.liveCache[id+':'+reg.code];
            return row&&(field?row[field]:row.steam||row.epic||row.xbox||row.ps);
          }).length;
          if(!field&&gridHost&&ids.length>200){
            var targets=CATALOG_LIST.filter(function(g){return g.stores.includes('ps');});
            if(targets.length>100&&targets.filter(function(g){return (state.liveCache[g.id+':'+reg.code]||{}).ps;}).length<targets.length*(['IN','US'].includes(reg.code)?1:0.95))return false;
          }
          return available>=ids.length*(field==='ps'?(['IN','US'].includes(reg.code)?1:0.95):0.9);
        }
        if(!refreshTargets&&!attempt&&ready())return;
        function retry(){
          if(generation!==priceGeneration||state.regionCode!==reg.code||attempt>=6||ready())return;
          priceRetryTimer=setTimeout(function(){
            if(generation===priceGeneration&&state.regionCode===reg.code)hydrateUnifiedCatalog(attempt+1);
          },[3000,8500,15000,24000,35000,50000][attempt]);
        }
        var psOnly=field==='ps'||(!field&&ids.length>200&&ids.filter(function(id){
          var row=state.liveCache[id+':'+reg.code];
          return row&&(row.steam||row.epic||row.xbox||row.ps);
        }).length>=ids.length*0.9);
        fetch('/edge-api/catalog?country='+reg.code+(psOnly&&!refreshTargets?'&store=ps':''))
          .then(function(r){return r.ok?r.json():null;})
          .then(function(data){
            if(generation!==priceGeneration||!data||data.country!==reg.code||!data.offers)return;
            CATALOG_LIST.forEach(function(g){if(data.offers[g.id])applyOffers(g,reg,data.offers[g.id]);});
            if(state.regionCode===reg.code){
              if(gridHost)redraw(false);else updateVisibleCardsForRegion();
              if(state.activeGame&&data.offers[state.activeGame.id]&&!dom.modal.classList.contains('hidden')&&!dom.modal.contains(document.activeElement))renderModalBody(state.activeGame);
            }
          }).then(retry,retry);
      }

      function openGamePopup(game, push) {
        if (!game) return;
        state.activeGame = game;
        if (push && game.slug && bySlug.has(game.slug)) {
          var target = '/games/' + game.slug;
          if (window.location.pathname !== target) {
            window.history.pushState({ slug: game.slug }, game.title, target+'?country='+getRegion().code);
          }
          document.title = game.title + ' Price & Price History | GamePulse';
        }
        renderModalBody(game);
        dom.modal.classList.remove('hidden');
        dom.modal.classList.add('flex');
        fetchLiveGameDetails(game);
      }

      function closeGamePopup(skipHistory) {
        dom.modal.classList.add('hidden');
        dom.modal.classList.remove('flex');
        state.activeGame = null;
        if (!skipHistory && window.location.pathname.indexOf('/games/') === 0 && !document.getElementById('ssr-game-article')) {
          window.history.pushState({}, '', boot.initialRoutePath || '/');
        }
      }

      function updateCounters() {
        if (dom.libraryCount) dom.libraryCount.textContent = String(state.library.length);
        if (dom.alertsCount) {
          dom.alertsCount.textContent = String(state.alerts.length);
          if (state.alerts.length > 0) dom.alertsCount.classList.remove('hidden');
          else dom.alertsCount.classList.add('hidden');
        }
        if (dom.authBtn) {
          dom.authBtn.textContent = state.user ? '👤 ' + state.user.name : 'Sign in';
        }
      }

      function renderAlertsList() {
        if (!dom.alertsList) return;
        if (!state.alerts.length) {
          dom.alertsList.innerHTML = '<p class="text-slate-400">No price alerts yet. Click any game card and set a target price!</p>';
          return;
        }
        dom.alertsList.innerHTML = state.alerts.map(function(al) {
          return '<div class="rounded-2xl bg-slate-900 border border-slate-800 p-3 flex items-center justify-between gap-2">' +
            '<div>' +
              '<a href="/games/' + esc(al.slug || '') + (al.country?'?country='+encodeURIComponent(al.country):'') + '" class="font-bold text-white hover:text-indigo-300">' + esc(al.title) + '</a>' +
              '<div class="text-[11px] text-emerald-400 font-bold">Target ≤ ' + esc(al.symbol || '') + esc(al.target) + ' (' + esc(al.currency) + ')</div>' +
              alertStatusMarkup(al) +
            '</div>' +
            '<button type="button" aria-label="Remove price alert" data-del-alert="' + esc(al.id) + '" class="text-slate-400 hover:text-rose-400 font-bold px-2">✕</button>' +
          '</div>';
        }).join('');
      }

      var liveSearchTimer = null;
      function runLiveSteamSearch(query) {
        if (boot.initialRoutePath==='/platform/xbox' || boot.initialRoutePath==='/xbox-deals') return;
        if (!query || query.length < 3 || !HAS_LIVE_BACKEND) {
          if (dom.liveSearchSection) dom.liveSearchSection.classList.add('hidden');
          return;
        }
        var reg = getRegion();
        if (dom.liveSearchStatus) dom.liveSearchStatus.classList.remove('hidden');
        var url = BACKEND_URL + '/api/steam/search?q=' + encodeURIComponent(query) + '&country=' + reg.code;

        fetch(url)
          .then(function(r) { return r.ok ? r.json() : null; })
          .then(function(data) {
            if (dom.liveSearchStatus) dom.liveSearchStatus.classList.add('hidden');
            if(dom.searchInput.value.trim()!==query||reg.code!==getRegion().code)return;
            var items = [];
            if (data && Array.isArray(data.results)) {
              items = data.results.map(function(it) {
                return {
                  id: 'steam-live-' + it.appId,
                  slug: '',
                  title: it.title,
                  year: 'Steam',
                  steamAppId: String(it.appId),
                  artworkUrl: it.image,
                  liveDirectPrice: it.hasPrice ? it.price : undefined,
                  liveDirectRegular: it.hasPrice ? it.regular : undefined,
                  liveCountry: reg.code,
                  verifiedAt: it.verifiedAt || new Date().toISOString(),
                  stores: ['steam'],
                  tags: ['steam']
                };
              });
            }
            if(gridHost)items=items.filter(function(g){return !byId.has('aaa-'+g.steamAppId)});
            if(filterActive()||state.showingLibrary)items=[];
            state.liveSearchResults = items;
            if (!items.length) {
              dom.liveSearchSection.classList.add('hidden');
              return;
            }
            dom.liveSearchHeading.textContent = '🌐 Live Steam Catalog Results for "' + query + '" (' + items.length + ')';
            dom.liveSearchGrid.innerHTML = items.map(function(g) {
              var m = computeOffers(g);
              return '<button type="button" data-live-result="' + esc(g.id) + '" class="text-left group block rounded-2xl bg-slate-900/90 border border-indigo-500/40 hover:border-indigo-400 overflow-hidden card-hover">' +
                '<div class="aspect-[16/9] bg-slate-950 overflow-hidden">' +
                  '<img src="' + esc(g.artworkUrl || '') + '" alt="' + esc(g.title) + '" data-appid="' + esc(g.steamAppId || '') + '" data-title="' + esc(g.title) + '" onerror="window.__gpImgFallback(this)" class="w-full h-full object-cover" />' +
                '</div>' +
                '<div class="p-3.5 space-y-1">' +
                  '<div class="text-sm font-extrabold text-white line-clamp-1">' + esc(g.title) + '</div>' +
                  '<div class="flex items-center justify-between pt-1">' +
                    '<span class="text-sm font-black ' + (m.best.verified ? 'text-emerald-400' : 'text-slate-400') + '">' + esc(m.best.verified ? formatMoney(m.best.price, reg) : 'Price unavailable') + '</span>' +
                    '<span class="text-[11px] font-bold text-indigo-300">Compare →</span>' +
                  '</div>' +
                '</div>' +
              '</button>';
            }).join('');
            dom.liveSearchSection.classList.remove('hidden');
          }).catch(function() {
            if (dom.liveSearchStatus) dom.liveSearchStatus.classList.add('hidden');
          });
      }

      var params = new URLSearchParams(window.location.search);

      if (dom.regionSelect) {
        if(window.matchMedia){
          var compactRegion=window.matchMedia('(max-width:760px)');
          function labelRegions(){
            Array.from(dom.regionSelect.options).forEach(function(option){
              var r=REGIONS_MAP[option.value];
              if(r)option.textContent=r.flag+' '+r.code+(compactRegion.matches?'':' ('+r.currency+')');
            });
          }
          labelRegions();
          if(compactRegion.addEventListener)compactRegion.addEventListener('change',labelRegions);
        }
        dom.regionSelect.value = state.regionCode;
        dom.regionSelect.addEventListener('change', function(e) {
          state.regionCode = e.target.value;
          if(boot.initialRoutePath==='/epic'||boot.initialRoutePath==='/steam'||boot.initialRoutePath.indexOf('/steam/')===0 || boot.initialRoutePath.indexOf('/games/')===0){
            safeStoreSet('gp_region_v8',state.regionCode);
            var next=new URL(window.location.href);next.searchParams.set('country',state.regionCode);
            window.location.assign(next.href);return;
          }
          if (['/platform/xbox','/platform/ps5','/platform/playstation','/xbox-deals','/ps5-deals'].includes(boot.initialRoutePath)) {
            safeStoreSet('gp_region_v8',state.regionCode);
            window.location.assign(boot.initialRoutePath+'?country='+encodeURIComponent(state.regionCode));
            return;
          }
          if (!state.lockedRegionCode) {
            safeStoreSet('gp_region_v8', state.regionCode);
          }
          if(maxFilter){maxFilter.value='';document.getElementById('gpCurrency').textContent=getRegion().symbol}
          if(gridHost)redraw(true);else updateVisibleCardsForRegion();
          hydrateUnifiedCatalog();
          if (state.activeGame && !dom.modal.classList.contains('hidden')) {
            renderModalBody(state.activeGame);
            fetchLiveGameDetails(state.activeGame);
          }
        });
      }

      if (dom.sortSelect) {
        dom.sortSelect.addEventListener('change', function(e) {
          sortVisibleGrid(e.target.value);
        });
      }

      if (dom.searchForm) {
        dom.searchForm.addEventListener('submit', function(e) {
          if(boot.initialRoutePath!=='/'&&!document.querySelector('[data-games-grid]'))return;
          e.preventDefault();
          var q = dom.searchInput ? dom.searchInput.value.trim() : '';
          filterCardsBySearch(q);
          runLiveSteamSearch(q);
        });
      }

      if (dom.searchInput) {
        dom.searchInput.addEventListener('input', function() {
          var q = dom.searchInput.value.trim();
          if(gridHost){gridQuery=q;scheduleDraw()}else filterCardsBySearch(q);
          dom.liveSearchSection?.classList.add('hidden');
          clearTimeout(liveSearchTimer);
          if (q.length >= 3) {
            liveSearchTimer = setTimeout(function() { runLiveSteamSearch(q); }, 400);
          } else if (dom.liveSearchSection) {
            dom.liveSearchSection.classList.add('hidden');
          }
        });
      }

      if (dom.clearSearchBtn) {
        dom.clearSearchBtn.addEventListener('click', function() {
          if (dom.searchInput) dom.searchInput.value = '';
          if (dom.liveSearchSection) dom.liveSearchSection.classList.add('hidden');
          filterCardsBySearch('');
        });
      }

      if (dom.libraryTabBtn) {
        dom.libraryTabBtn.addEventListener('click', function() {
          if(boot.initialRoutePath!=='/'){
            window.location.assign('/?library=1&country='+getRegion().code);return;
          }
          state.showingLibrary = !state.showingLibrary;
          dom.libraryTabBtn.classList.toggle('bg-amber-500/20', state.showingLibrary);
          dom.libraryTabBtn.classList.toggle('border-amber-400', state.showingLibrary);
          filterCardsBySearch(dom.searchInput ? dom.searchInput.value : '');
        });
      }

      if (dom.closeModalBtn) {
        dom.closeModalBtn.addEventListener('click', function() { closeGamePopup(false); });
      }
      if (dom.modal) {
        dom.modal.addEventListener('click', function(e) {
          if (e.target === dom.modal) closeGamePopup(false);
        });
      }

      if (dom.alertsBtn) {
        dom.alertsBtn.addEventListener('click', function() {
          renderAlertsList();
          dom.alertsModal.classList.remove('hidden');
          dom.alertsModal.classList.add('flex');
        });
      }
      if (dom.closeAlertsBtn) {
        dom.closeAlertsBtn.addEventListener('click', function() {
          dom.alertsModal.classList.add('hidden');
          dom.alertsModal.classList.remove('flex');
        });
      }
      if (dom.alertsModal) {
        dom.alertsModal.addEventListener('click', function(e) {
          if (e.target === dom.alertsModal) {
            dom.alertsModal.classList.add('hidden');
            dom.alertsModal.classList.remove('flex');
          }
        });
      }

      if (dom.authBtn) {
        dom.authBtn.addEventListener('click', function() {
          dom.authModal.classList.remove('hidden');
          dom.authModal.classList.add('flex');
        });
      }
      if (dom.closeAuthBtn) {
        dom.closeAuthBtn.addEventListener('click', function() {
          dom.authModal.classList.add('hidden');
          dom.authModal.classList.remove('flex');
        });
      }
      if (dom.authForm) {
        dom.authForm.addEventListener('submit', function(e) {
          e.preventDefault();
          var name = (document.getElementById('authNameInput').value || '').trim();
          var email = (document.getElementById('authEmailInput').value || '').trim();
          if (!name || !email) return;
          state.user = { name: name, email: email };
          safeStoreSet('gp_user_v8', JSON.stringify(state.user));
          updateCounters();
          dom.authModal.classList.add('hidden');
          dom.authModal.classList.remove('flex');
        });
      }

      document.addEventListener('click', function(e) {
        var delAlert = e.target.closest('[data-del-alert]');
        if (delAlert) {
          var aid = delAlert.getAttribute('data-del-alert');
          state.alerts = state.alerts.filter(function(a) { return a.id !== aid; });
          safeStoreSet('gp_alerts_v8', JSON.stringify(state.alerts));
          updateCounters();syncAlerts();
          renderAlertsList();
          return;
        }

        var liveCard = e.target.closest('[data-live-result]');
        if (liveCard) {
          var lid = liveCard.getAttribute('data-live-result');
          var found = state.liveSearchResults.find(function(x) { return x.id === lid; });
          if (found) window.location.assign('/steam/'+encodeURIComponent(found.steamAppId)+'?country='+getRegion().code);
          return;
        }

        var link = e.target.closest('a[href]');
        if (!link) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        var href = link.getAttribute('href') || '';
        if (href.indexOf('/games/') === 0 && (href.indexOf('?')===-1 || link.hasAttribute('data-game-card'))) {
          var slug = decodeURIComponent(href.slice(7).split('?')[0].split('/')[0]).toLowerCase();
          var g = bySlug.get(slug);
          if (g) {
            e.preventDefault();
            openGamePopup(g, true);
          }
        }
      });

      window.addEventListener('popstate', function() {
        var p = window.location.pathname || '/';
        if (p.indexOf('/games/') === 0) {
          var slug = decodeURIComponent(p.slice(7).split('/')[0]).toLowerCase();
          var g = bySlug.get(slug);
          if (g) openGamePopup(g, false);
        } else {
          closeGamePopup(true);
        }
      });

      document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape' && dom.modal && !dom.modal.classList.contains('hidden')) {
          closeGamePopup(false);
        }
      });

      if(boot.initialRoutePath==='/epic'||boot.initialRoutePath==='/steam'||boot.initialRoutePath.indexOf('/steam/')===0){
        document.querySelectorAll('img[data-steam-cover]').forEach(function(el){
          function missing(){el.style.display='none';}
          el.addEventListener('error',missing);
          if(el.complete&&!el.naturalWidth)missing();
        });
        if(dom.sortSelect)dom.sortSelect.classList.add('hidden');

      }
      if(gridHost)buildIndex();
      initFilters();initShowcase();initBrowse();
      updateCounters();
      updateVisibleCardsForRegion();
      hydrateUnifiedCatalog();
      function initDealTabs(){
        var rail=document.getElementById('dealTabs');
        if(!rail || !rail.children || !rail.scrollTo)return;
        var prev=document.getElementById('tabsPrev'), next=document.getElementById('tabsNext');
        var active=Array.from(rail.children).find(function(el){
          return el.tagName==='A' && el.pathname===boot.initialRoutePath;
        });
        if(boot.initialRoutePath==='/' && params.get('library')==='1')active=dom.libraryTabBtn;
        function sync(){
          var end=rail.scrollWidth-rail.clientWidth;
          prev.hidden=next.hidden=end<=1;
          prev.disabled=rail.scrollLeft<=1;
          next.disabled=rail.scrollLeft>=end-1;
        }
        function move(dir){
          var box=rail.getBoundingClientRect();
          var visible=Array.from(rail.children).filter(function(el){return el.offsetWidth>0;});
          var target=(dir>0?visible:visible.reverse()).find(function(el){
            var r=el.getBoundingClientRect();
            return dir>0?r.right>box.right+1:r.left<box.left-1;
          });
          if(!target){rail.scrollLeft=dir>0?rail.scrollWidth:0;sync();return;}
          var r=target.getBoundingClientRect();
          var delta=dir>0?r.left-box.left-2:r.right-box.right+2;
          if(dir*delta<12)delta=dir*Math.max(48,rail.clientWidth-20);
          rail.scrollTo({left:rail.scrollLeft+delta,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
        }
        prev.addEventListener('click',function(){move(-1);});
        next.addEventListener('click',function(){move(1);});
        rail.addEventListener('scroll',sync,{passive:true});
        rail.addEventListener('keydown',function(e){
          if(e.altKey || e.ctrlKey || e.metaKey)return;
          var items=Array.from(rail.children).filter(function(el){return el.offsetWidth>0;});
          var pos=items.indexOf(e.target);
          if(pos<0)return;
          if(e.key==='ArrowLeft')pos--;else if(e.key==='ArrowRight')pos++;
          else if(e.key==='Home')pos=0;else if(e.key==='End')pos=items.length-1;else return;
          e.preventDefault();
          var el=items[Math.max(0,Math.min(pos,items.length-1))];
          el.focus({preventScroll:true});el.scrollIntoView({block:'nearest',inline:'nearest'});
        });
        function layout(){
          if(active)rail.scrollLeft=active.offsetLeft-rail.offsetLeft-(rail.clientWidth-active.offsetWidth)/2;
          sync();
        }
        if(active)active.setAttribute('aria-current','page');
        if(window.ResizeObserver){
          var observer=new ResizeObserver(sync);
          observer.observe(rail);
          Array.from(rail.children).forEach(function(el){observer.observe(el);});
        }
        window.addEventListener('resize',sync);
        requestAnimationFrame(layout);
        if(document.fonts)document.fonts.ready.then(layout);
      }
      initDealTabs();
      if(boot.initialRoutePath==='/' && params.get('library')==='1' && dom.libraryTabBtn)dom.libraryTabBtn.click();
      var initialQ = params.get('q');
      if (initialQ && dom.searchInput) {
        dom.searchInput.value = initialQ;
        filterCardsBySearch(initialQ);
        runLiveSteamSearch(initialQ);
      }
    })();
  </script>
</body>
</html>`;
}

function renderGameCardHtml(game, region, idx = 0, options = {}) {
  const offers = options.offers || buildSsrGameOffers(game, region);
  const storeFocus = options.storeFocus || null;
  const imgUrl = game.artworkOverride || getGameArtworkUrl(game);
  const platforms = getGamePlatformLabels(game).join(' • ');
  const searchHay = `${game.title} ${game.xboxTitle || ''} ${(game.stores||[]).join(' ')} ${(game.tags || []).join(' ')} ${game.year}`.toLowerCase();

  let checkedAt=offers.bestOffer.verifiedAt;
  let headlinePrice = offers.bestOffer.verified ? offers.bestOffer.price : null;
  let headlineCut = offers.bestOffer.verified ? offers.bestOffer.cut : 0;
  const bestLabel=offers.digitalOffers.some(o=>o.alternative)?'Best standalone':'Best';
  let headlineLabel = offers.bestOffer.verified ? `${bestLabel} (${offers.bestOffer.store})` : 'Status';
  if (storeFocus === 'physical' && offers.bestPhysical) {
    checkedAt=offers.bestPhysical.verifiedAt;
    headlinePrice = offers.bestPhysical.price;
    headlineCut = offers.bestPhysical.cut || 0;
    headlineLabel = `Disc (${offers.bestPhysical.retailer})`;
  } else if (storeFocus && storeFocus !== 'physical') {
    const focused = offers.digitalOffers.find((o) => o.id === storeFocus && o.verified);
    if (!focused && ['xbox','ps'].includes(storeFocus)) {
      headlinePrice=null; headlineCut=0; headlineLabel=storeFocus==='ps'?'PlayStation Store':'Xbox Store';
    }
    if (focused) {
      checkedAt=focused.verifiedAt;
      headlinePrice = focused.price;
      headlineCut = focused.cut;
      headlineLabel = focused.store + (focused.priceType==='preorder'?' (pre-order)':'');
    }
  }

  const href = game.slug ? `/games/${escapeHtml(game.slug)}` : escapeHtml(game.externalUrl || '/deals');
  const linkAttrs = game.slug ? '' : 'target="_blank" rel="noopener noreferrer"';
  const slugAttr = game.slug ? `data-game-slug="${escapeHtml(game.slug)}"` : '';
  const hasPrice = typeof headlinePrice === 'number';

  return `
    <a href="${href}" ${linkAttrs} data-game-card="1" ${slugAttr} data-sort-idx="${idx}" data-sort-price="${hasPrice ? headlinePrice : 999999999}" data-sort-cut="${headlineCut}" data-sort-year="${game.year}" data-search-hay="${escapeHtml(searchHay)}" class="group block rounded-2xl bg-slate-900/85 border border-slate-800/90 hover:border-indigo-500/60 overflow-hidden flex flex-col justify-between card-hover">
      <div>
        <div class="relative aspect-[16/9] bg-slate-950 overflow-hidden">
          <img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(game.title)} price comparison" data-appid="${escapeHtml(game.steamAppId || '')}" data-title="${escapeHtml(game.title)}" onerror="window.__gpImgFallback(this)" width="600" height="338" loading="${idx < 4 ? 'eager' : 'lazy'}" ${idx < 4 ? 'fetchpriority="high"' : ''} decoding="async" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" />
          <div class="absolute top-2.5 left-2.5 flex items-center gap-1.5">
            <span data-gp-year class="px-2 py-0.5 rounded bg-slate-950/85 border border-slate-700 text-[10px] font-extrabold text-slate-200">${escapeHtml(String(game.year))}</span>
            <span data-gp-platforms class="px-2 py-0.5 rounded bg-slate-950/85 border border-slate-700 text-[10px] font-bold text-indigo-300">${escapeHtml(platforms)}</span>
          </div>
          <span data-card-cut="1" class="${headlineCut > 0 ? '' : 'hidden '}absolute top-2.5 right-2.5 px-2 py-1 rounded-lg bg-emerald-500 text-slate-950 text-xs font-black">-${headlineCut}%</span>
        </div>
        <div class="p-4 space-y-2">
          <h3 class="text-sm sm:text-base font-extrabold text-white group-hover:text-indigo-300 line-clamp-1">${escapeHtml(game.title)}</h3>
          <div data-card-store-pills="1" class="flex flex-wrap gap-1">
            ${
              storeFocus === 'physical' && offers.physicalOffers.length
                ? offers.physicalOffers
                    .slice(0, 3)
                    .map((p) => `<span class="px-2 py-0.5 rounded bg-slate-950 border border-fuchsia-900/60 text-[10px] font-bold text-fuchsia-200">${escapeHtml(p.retailer)}: ${formatMoney(p.price, region)}</span>`)
                    .join('')
                : offers.digitalOffers
                    .map((o) => `<span class="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-[10px] font-bold ${o.verified ? 'text-slate-300' : 'text-slate-500'}">${escapeHtml(o.store.replace(' Store', ''))}: ${o.verified ? formatMoney(o.price, region) : o.alternative?escapeHtml(o.alternative.title)+' '+formatMoney(o.alternative.price,region):o.id==='epic'?'Check Epic':'N/A'}</span>`)
                    .join('')
            }
          </div>
        </div>
      </div>
      <div class="px-4 pb-4 pt-2 border-t border-slate-800/70 flex items-center justify-between">
        <div>
          <div data-card-best-store="1" class="text-[10px] font-bold uppercase text-slate-400">${escapeHtml(headlineLabel)}</div>
          <div data-card-best-price="1" class="${hasPrice ? 'text-base font-black text-emerald-400' : 'text-xs font-bold text-slate-400'}">${hasPrice ? formatMoney(headlinePrice, region) : 'Price unavailable'}</div>
          <span class="gp-signal" data-signal>${!storeFocus&&offers.isAtHistoricalLow?'↘ Tracked low':''}</span>
          <div data-checked-at class="text-[10px] text-slate-400">${hasPrice&&checkedAt?'Checked '+formatVerifiedTimestamp(checkedAt):''}</div>
        </div>
        <span class="px-3 py-1.5 rounded-xl bg-indigo-600/20 group-hover:bg-indigo-600 text-indigo-300 group-hover:text-white border border-indigo-500/40 text-xs font-extrabold transition">${game.slug ? 'Compare →' : 'Claim ↗'}</span>
      </div>
    </a>
  `;
}

function renderProgrammaticPageHtml(evalResult, baseUrl, backendUrl) {
  const { pageDef, region, liveMap, items, count, indexable, lowestStr, maxCut, liveCount, title, description, h1, intro } = evalResult;
  const canonical = `${baseUrl}${pageDef.path}`;
  const ogImage = items[0] ? (items[0].game.artworkOverride || getGameArtworkUrl(items[0].game)) : getGameArtworkUrl(CATALOG[1]);

  const itemListElements = items
    .filter((x) => x.game.slug)
    .slice(0, 24)
    .map((x, idx) => ({
      '@type': 'ListItem',
      position: idx + 1,
      name: x.game.title,
      url: `${baseUrl}/games/${x.game.slug}`,
    }));

  const jsonLdObj = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
          { '@type': 'ListItem', position: 2, name: h1, item: canonical },
        ],
      },
      {
        '@type': 'CollectionPage',
        name: h1,
        url: canonical,
        description,
        mainEntity: itemListElements.length
          ? {
              '@type': 'ItemList',
              numberOfItems: itemListElements.length,
              itemListElement: itemListElements,
            }
          : undefined,
      },
    ],
  };

  const relatedLinks = (pageDef.related || [])
    .map((rPath) => PROGRAMMATIC_PAGES_BY_PATH.get(rPath))
    .filter(Boolean);

  const budgetQuickLinks = [
    { path: '/games-under-500-india', label: '🇮🇳 Under ₹500' },
    { path: '/games-under-1000-india', label: '🇮🇳 Under ₹1,000' },
    { path: '/games-under-10-usd', label: '🇺🇸 Under $10' },
    { path: '/games-under-20-usd', label: '🇺🇸 Under $20' },
    { path: '/best-rpg-deals', label: '⚔️ RPG Deals' },
    { path: '/best-open-world-deals', label: '🌍 Open World' },
    { path: '/best-multiplayer-deals', label: '👥 Multiplayer' },
  ];

  const mainGridHtml =
    count > 0
      ? `<section data-games-grid="1" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        ${items
          .map((x, i) =>
            renderGameCardHtml(x.game, region, i, {
              offers: x.offers,
              storeFocus: pageDef.storeFocus,
            })
          )
          .join('')}
      </section>`
      : `<section class="rounded-3xl bg-slate-900/80 border border-slate-800 p-8 text-center space-y-4">
        <div class="inline-block px-3 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/40 text-xs font-extrabold text-indigo-300">Live Verified Price Monitor</div>
        <h2 class="text-xl font-black text-white">No Verified Active Discounts Available Right Now</h2>
        <p class="text-xs sm:text-sm text-slate-400 max-w-xl mx-auto">We never display estimated, hardcoded, or unverified prices. Browse all tracked PS5 games or check active deals below.</p>
        <div class="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <a href="/platform/ps5" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-extrabold text-white">Browse All PS5 Games →</a>
          <a href="/deals" class="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-extrabold text-slate-200">Browse All Active Deals</a>
          <a href="/games-under-500-india" class="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-extrabold text-slate-200">Games Under ₹500 (India)</a>
        </div>
      </section>`;

  const ssrMainHtml = `
    <nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-2 text-xs text-slate-400">
      <a href="/" class="hover:text-indigo-300">Home</a>
      <span>/</span>
      <span class="text-slate-200 font-bold">${escapeHtml(h1)}</span>
    </nav>

    <section class="rounded-3xl bg-gradient-to-br from-slate-900 via-[#0d1428] to-slate-950 border border-slate-800/90 p-6 sm:p-8 space-y-5">
      <div class="flex flex-wrap items-center gap-2">
        <span class="px-2.5 py-1 rounded-lg bg-indigo-500/20 border border-indigo-400/40 text-indigo-200 text-[11px] font-black uppercase tracking-wider">${escapeHtml(region.flag)} ${escapeHtml(region.currency)} Verified Tracker</span>
        ${liveCount > 0 ? '<span class="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-extrabold">● Live Verified Store Feeds</span>' : ''}
      </div>

      <div class="space-y-2.5 max-w-4xl">
        <h1 class="text-2xl sm:text-4xl font-black tracking-tight text-white leading-tight">${escapeHtml(h1)}</h1>
        <p class="text-xs sm:text-sm text-slate-300 leading-relaxed">${escapeHtml(intro)}</p>
      </div>

      ${
        count > 0
          ? `<div class="grid grid-cols-2 sm:grid-cols-3 gap-3 max-w-2xl pt-1">
              <div class="rounded-2xl bg-slate-950/80 border border-slate-800 px-4 py-3">
                <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Verified Listings</div>
                <div class="text-lg sm:text-xl font-black text-white">${count} Games</div>
              </div>
              <div class="rounded-2xl bg-slate-950/80 border border-slate-800 px-4 py-3">
                <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Starting From</div>
                <div class="text-lg sm:text-xl font-black text-emerald-400">${escapeHtml(lowestStr)}</div>
              </div>
              <div class="col-span-2 sm:col-span-1 rounded-2xl bg-slate-950/80 border border-slate-800 px-4 py-3">
                <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Top Discount</div>
                <div class="text-lg sm:text-xl font-black text-indigo-300">${maxCut > 0 ? `Up to -${maxCut}%` : 'Verified Launch MRP'}</div>
              </div>
            </div>`
          : ''
      }

      <div class="flex flex-wrap items-center gap-1.5 pt-1">
        ${pageDef.storeFocus==='xbox' ? '<a class="rounded-xl bg-emerald-500/15 border border-emerald-500/40 px-3 py-1.5 text-xs font-bold text-emerald-300" href="/platform/xbox?country='+region.code+'">Browse all Xbox games →</a>' : ''}
        ${budgetQuickLinks
          .map((lnk) => {
            const active = lnk.path === pageDef.path;
            return `<a href="${lnk.path}" class="px-3 py-1.5 rounded-xl text-[11px] font-extrabold border transition ${
              active
                ? 'bg-indigo-600/30 border-indigo-400 text-white'
                : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-indigo-500/60 hover:text-white'
            }">${lnk.label}</a>`;
          })
          .join('')}
      </div>
    </section>

    ${mainGridHtml}

    ${
      relatedLinks.length
        ? `<section class="rounded-3xl bg-slate-900/60 border border-slate-800/80 p-5 sm:p-6 space-y-3">
            <h2 class="text-sm font-black uppercase tracking-wider text-slate-200">Related Price &amp; Deal Guides</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              ${relatedLinks
                .map(
                  (rel) =>
                    `<a href="${rel.path}" class="rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/50 px-3.5 py-2.5 text-xs font-extrabold text-slate-200 hover:text-indigo-200 flex items-center justify-between transition"><span>${escapeHtml(rel.shortLabel)}</span><span class="text-indigo-400">→</span></a>`
                )
                .join('')}
            </div>
          </section>`
        : ''
    }
  `;

  return renderPageShell({
    title,
    description,
    canonical,
    ogImage,
    jsonLdObj,
    noindex: !indexable,
    ssrMainHtml,
    initialRoutePath: pageDef.path,
    lockedRegionCode: pageDef.lockedRegion || '',
    ssrLiveMap: liveMap,
    baseUrl,
    backendUrl,
    region,
  });
}

// Additional Steam-only games do not participate in the console ID mapping.
const steamViews={all:'All games',popular:'Top sellers',played:'Most played',trending:'Rising',new:'New releases'};
const steamNote='<p class="text-xs text-slate-400 leading-relaxed">Game data from <a class="underline" href="https://store.steampowered.com/">Steam</a>. GamePulse is independent of Valve. Data is supplied as is, without warranties of accuracy, availability or fitness for a particular use. Check the price on Steam before buying. To the extent permitted by law, Valve and GamePulse are not liable for losses from use of this data.</p>';
function steamPhoto(src){
  try{const u=new URL(src);return u.protocol==='https:' && /(^|\.)steamstatic\.com$/i.test(u.hostname)?escapeHtml(u.href):'';}catch{return '';}
}
async function steamRead(backend,path,ttl=180){

  const key=new Request('https://gamepulse-edge-cache.workers.dev/steam22-2/'+path);
  if(ttl){const hit=await cachedJSON(key);if(hit)return hit;}
  try{
    const r=await boundedFetch(backend.replace(/\/+$/,'')+'/api/'+path);
    if(!r.ok)return {error:r.status};
    const data=await r.json();
    if(ttl && (!data.items||data.items.length)){
      const partial=data.items?.some(g=>!g.price&&!g.unavailable);
      await cacheJSON(key,data,partial?30:ttl);
    }
    return data;
  }catch{return {error:503};}
}
function steamExtras(game){
  if(!game?.info)return '';
  const info=game.info;
  const shots=(info.screenshots||[]).map(({thumb,full},i)=>{
    const a=steamPhoto(thumb), b=steamPhoto(full);
    return a&&b?'<a href="'+b+'" target="_blank" rel="noopener"><img class="rounded-xl w-full aspect-video object-cover" src="'+a+'" alt="'+escapeHtml(game.title)+' screenshot '+(i+1)+'" loading="lazy"></a>':'';
  }).join('');
  const specs=[['Minimum',info.minimum],['Recommended',info.recommended]].filter(x=>x[1]).map(([label,value])=>
    '<div class="p-4 rounded-xl bg-slate-950"><h4 class="font-bold text-sky-300 mb-2">'+label+'</h4><p class="whitespace-pre-line text-sm leading-relaxed text-slate-300">'+escapeHtml(value)+'</p></div>').join('');
  return `<section class="rounded-2xl border border-slate-800 bg-slate-900 p-5 space-y-4">
    <h2 class="font-bold text-xl">About ${escapeHtml(game.title)}</h2>
    <div class="text-sky-300 text-xs font-bold">${escapeHtml([info.developer,info.release].filter(Boolean).join(' · '))}</div>
    <p class="text-sm leading-relaxed text-slate-300">${escapeHtml(info.description)}</p>
    ${shots?'<div class="grid grid-cols-2 md:grid-cols-4 gap-3">'+shots+'</div>':''}
    ${specs?'<h3 class="font-bold">PC system requirements</h3><div class="grid md:grid-cols-2 gap-3">'+specs+'</div>':''}
    ${steamNote}</section>`;
}
const steamSeries=id=>requiresPackage(id)?id+':standalone':id;
const steamHistoryKey=(country,page)=>'gp11:steam:'+country+':'+page;
async function steamRotation(env,region,backend,page){
  const kv=env.GAMEPULSE_PRICES;
  const result=await steamRead(backend,'steam/discover?view=rotation&country='+region.code+'&page='+page,0);
  if(!result?.items?.length||result.country!==region.code||result.view!=='rotation')return page;
  const key=steamHistoryKey(region.code,result.page);
  const history=await kv.get(key,'json')||{};
  let changed=false;
  for(const row of result.items){
    const p=row.price,t=Date.parse(p?.time);
    if(!/^\d+$/.test(row.id)||p?.currency!==region.currency||!Number.isFinite(p.amount)||p.amount<0||!Number.isFinite(t))continue;
    const series=steamSeries(row.id);
    const pts=history[series]||[],last=pts.at(-1);
    if(!last||(last[0]<t && last[1]!==p.amount)){
      history[series]=[...pts.slice(-89),[t,p.amount]];
      changed=true;
    }
  }
  if(changed)await kv.put(key,JSON.stringify(history));
  return result.page>=result.pages?1:result.page+1;
}
async function steamHistory(env,region,d){
  if(!d?.historyPage||!env?.GAMEPULSE_PRICES)return '';
  try{
    const row=await env.GAMEPULSE_PRICES.get(steamHistoryKey(region.code,d.historyPage),'json');
    const series=steamSeries(d.appId);
    if(!row?.[series]?.length)return '';
    const id='steam-'+d.appId;
    return historyBlock({id},region,{GAMEPULSE_PRICES:{get:async()=>({history:{[id+':steam']:row[series]}})}});
  }catch{return '';}
}
async function epicRoute(url,baseUrl,backendUrl,region){
 const code=region.code,esc=escapeHtml;
 const views={all:'All games',giveaways:'Giveaways',free:'Free to play',deals:'Biggest discounts',new:'New on Epic',matched:'Also on Steam'};
 const value=url.searchParams.get('view'),view=Object.hasOwn(views,value)?value:'all';
 const term=(url.searchParams.get('term')||'').trim().slice(0,80);
 const page=Math.max(1,Math.min(200,parseInt(url.searchParams.get('page'))||1));
 const link=(tab,n=1,q='')=>'/epic?country='+code+'&amp;view='+tab+'&amp;page='+n+(q?'&amp;term='+encodeURIComponent(q):'');
 const data=await steamRead(backendUrl,'epic/discover?country='+code+'&view='+view+'&page='+page+'&q='+encodeURIComponent(term),0);
 const ok=data?.country===code&&Array.isArray(data.items)&&data.view===view;
 const now=Date.now(),valid=g=>(!g.end||g.end>now)&&(!g.upcoming||g.start>now);
 const gifts=ok?(data.gifts||[]).filter(g=>g.gift&&valid(g)):[];
 const safeUrl=u=>/^https:\/\/(?:[\w-]+\.)*(?:epicgames\.com|isthereanydeal\.com)\//i.test(u)||/^https:\/\/itad\.link\//i.test(u)?esc(u):'https://store.epicgames.com/en-US/free-games';
 const stamp=t=>new Date(t).toISOString().slice(0,16).replace('T',' ')+' UTC';
 const items=ok?data.items.filter(valid):[];
 const tabs=Object.entries(views).map(([k,label])=>`<a href="${link(k)}" ${k===view?'aria-current="page"':''} class="rounded-full text-sm font-bold px-4 py-2 ${k===view?'bg-violet-300 text-slate-950':'bg-slate-800 hover:bg-slate-700'}">${label}</a>`).join('');
 const promo=gifts[0];
 const banner=promo&&view!=='giveaways'?`<a class="block p-4 rounded-2xl bg-emerald-950 border border-emerald-800 text-emerald-200" href="${link('giveaways')}"><b>Free to claim · ${esc(promo.name)}</b><span class="block text-sm">Ends ${stamp(promo.end)} · See giveaways →</span></a>`:'';
 const cards=items.map((g,i)=>{
  const price=g.price?.currency===region.currency&&Number.isFinite(g.price.amount)&&g.price.amount>=0?g.price.amount:null;
  const pic=/^https:\/\/(?:cdn\d*\.epicgames\.com|cdn\d*\.unrealengine\.com|shared\.akamai\.steamstatic\.com|shared\.fastly\.steamstatic\.com|cdn\.akamai\.steamstatic\.com)\//i.test(g.image)?esc(g.image):'';
  const label=g.upcoming?'Coming soon':g.gift?'Free to claim':price!==null?formatMoney(price,region):g.free?'Free to play':'Check on Epic';
  const detail=g.upcoming?'Starts '+stamp(g.start):g.gift||g.end?'Ends '+stamp(g.end):view==='new'?esc(g.date):'Epic Games Store · PC';
  const steam=/^\d+$/.test(g.steamId)?g.steamId:'';
  const existing=CATALOG.find(x=>steam?x.steamAppId&&String(x.steamAppId)===steam:x.title.toLowerCase()===String(g.name).toLowerCase());
  return `<article data-epic-card class="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 hover:border-violet-400 flex flex-col">
   <a href="${safeUrl(g.url)}" target="_blank" rel="noopener noreferrer" class="flex flex-col flex-1">
    <div class="relative bg-gradient-to-br from-indigo-950 to-slate-800 grid place-items-center" style="aspect-ratio:16/9"><span aria-hidden="true" class="text-sm tracking-widest text-violet-300 font-bold">EPIC GAMES</span>
     ${pic?'<img data-steam-cover src="'+pic+'" loading="'+(i<4?'eager':'lazy')+'" class="absolute inset-0 w-full h-full object-cover" alt="">':''}</div>
    <div class="p-4 flex flex-col gap-2 flex-1"><span class="text-xs text-violet-300">${detail}</span>
    <h2 class="font-bold flex-1 break-words">${esc(g.name)}</h2>
    <div class="flex justify-between items-center gap-2"><b class="${price===null&&!g.gift&&!g.free?'text-slate-300':'text-emerald-300'}">${label} ↗</b>
    ${price!==null&&g.cut>0?'<span class="text-sm text-emerald-300">−'+Number(g.cut)+'%</span>':''}</div></div></a>
    ${existing||steam?'<a class="mx-4 border-t border-slate-800 py-3 text-sky-300 text-sm font-bold" href="'+(existing?'/games/'+existing.slug:'/steam/'+steam)+'?country='+code+'">'+(existing?'Compare stores':'See Steam price')+' →</a>':''}</article>`;
 }).join('');
 const here=Number(data.page),pages=Number(data.pages);
 const pager=pages>1?`<nav aria-label="Epic pages" class="flex gap-3 justify-center items-center text-sm font-bold">${here>1?'<a class="text-violet-300 p-2" href="'+link(view,here-1,term)+'">← Previous</a>':''} Page ${here} of ${pages} ${here<pages?'<a class="text-violet-300 p-2" href="'+link(view,here+1,term)+'">Next →</a>':''}</nav>`:'';
 const empty=!ok?'Epic discovery is temporarily unavailable. Please try again shortly.':view==='giveaways'&&!data.feedOk?'The giveaway feed is temporarily unavailable.':!data.pricesReady&&['matched','deals'].includes(view)?'Regional prices are still loading or unavailable. Try again shortly.':term?'No matches in this section.':view==='giveaways'?'No confirmed giveaways right now.':'No games in this section right now.';
 const body=`<section class="rounded-3xl border border-violet-800/60 bg-gradient-to-br from-violet-950 to-slate-900 p-5 md:p-8 space-y-4">
 <div class="text-violet-300 font-bold text-xs tracking-widest">PC GAMES · ${esc(region.name)} · ${esc(region.currency)}</div>
 <h1 class="font-black text-3xl">Discover Epic Games</h1>
 <nav class="flex gap-2 flex-wrap">${tabs}</nav>
 <form action="/epic" class="flex gap-2 max-w-lg"><input type="hidden" name="country" value="${code}"><input name="view" type="hidden" value="${view}">
 <input class="bg-slate-950 border border-slate-700 px-3 py-2 rounded-xl flex-1 min-w-0" type="search" aria-label="Search Epic games" placeholder="Search this section" name="term" maxlength="80" value="${esc(term)}"><button class="bg-violet-300 text-slate-950 rounded-xl font-bold px-4">Find</button></form>
 ${ok?'<p class="text-sm text-slate-300">'+(view==='all'&&!term?Number(data.library)+' games':Number(data.total)+' results')+(term?' · <a class="underline" href="'+link(view)+'">Clear search</a>':'')+'</p>':''}
 ${ok&&!data.pricesReady?'<p class="text-xs text-violet-200">Regional prices are refreshing or unavailable. <a class="underline" href="'+link(view,page,term)+'">Refresh prices</a></p>':''}
 </section>${banner}
 ${cards?'<div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">'+cards+'</div>'+pager:'<p class="p-5">'+empty+'</p>'}
 <p class="text-sm text-slate-400">Listings from <a class="underline" href="https://store.epicgames.com/en-US/">Epic Games</a>. Regional prices via <a class="underline" href="https://isthereanydeal.com/">IsThereAnyDeal</a>. Check local availability on Epic before purchasing. <a class="underline" href="https://store.epicgames.com/en-US/free-games">Official giveaways ↗</a></p>`;
 const title='Discover Epic Games · '+views[view]+' | GamePulse',canonical=baseUrl+'/epic';
 return new Response(renderPageShell({baseUrl,backendUrl,region,title,description:'Explore Epic Games Store PC titles, giveaways, free games and regional discounts.',canonical,initialRoutePath:'/epic',ogImage:getGameArtworkUrl(CATALOG[1]),ssrMainHtml:body,noindex:!ok||!!term||page>1||view!=='all',jsonLdObj:{'@context':'https://schema.org','@type':'CollectionPage',name:title,url:canonical}}),{status:ok?200:503,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store'}});
}

async function steamRoute(url,path,baseUrl,backendUrl,region,env){
  const esc=escapeHtml,code=region.code;
  const page=Math.max(1,Math.min(100,parseInt(url.searchParams.get('page'),10)||1));
  const term=(url.searchParams.get('term')||'').trim().slice(0,80);
  const v=url.searchParams.get('view'),view=Object.hasOwn(steamViews,v)?v:'all';
  const link=(tab,n=1,q='')=>'/steam?country='+code+'&amp;view='+tab+'&amp;page='+n+(q?'&amp;term='+encodeURIComponent(q):'');
  let status=200,title='Steam game prices',description='Explore PC games, Steam charts, new releases and regional prices.',body='',image=getGameArtworkUrl(CATALOG[1]);
  let canonical=baseUrl+path;
  if(path==='/steam'){
    const data=await steamRead(backendUrl,'steam/discover?country='+code+'&view='+view+'&page='+page+'&q='+encodeURIComponent(term),term?0:180);
    const ok=data?.country===code&&Array.isArray(data.items);
    if(!ok)status=503;
    const rows=ok?data.items:[];
    const tabs=Object.entries(steamViews).map(([k,label])=>`<a href="${link(k)}" class="rounded-full px-4 py-2 text-sm font-bold ${k===view?'bg-sky-300 text-slate-950':'bg-slate-800 hover:bg-slate-700 text-slate-200'}">${label}</a>`).join('');
    title='Steam · '+steamViews[view]+' | GamePulse';
    const label={all:'Browse PC games and check local Steam prices.',popular:'Top sellers from the US Steam Store, shown in your currency.',played:'Steam chart positions and peak concurrent players for games in this library.',trending:'Games in this library that climbed the Steam most-played chart since last week.',new:'Recent PC releases listed on the US Steam Store.'}[view];
    const cards=rows.filter(g=>/^[1-9]\d{0,9}$/.test(g.id)).map((g,i)=>{
      const p=g.price?.currency===region.currency&&Number.isFinite(g.price.amount)&&g.price.amount>=0?g.price:null;
      const alternative=validAlternative(String(g.id),g.alternative,region)?g.alternative:null;
      const tag=view==='trending'?'↑ '+g.rise+' places':view==='played'?'#'+g.rank+' · '+Number(g.peak).toLocaleString('en-US')+' peak':view==='new'?g.date:'Steam · PC';
      const picture=steamPhoto(g.image);
      return `<a href="/steam/${g.id}?country=${code}" class="group rounded-2xl overflow-hidden border border-slate-800 bg-slate-900 hover:border-sky-400 flex flex-col">
        ${picture?'<img class="w-full object-cover bg-slate-950" style="aspect-ratio:231/87" data-steam-cover alt="" width="231" height="87" loading="'+(i<4?'eager':'lazy')+'" src="'+picture+'">':''}
        <div class="flex flex-col flex-1 p-4 gap-2"><span class="text-xs text-sky-300 font-bold">${esc(tag||'PC')}</span>
        <h2 class="font-bold leading-snug flex-1">${esc(g.name)}</h2>
        <div class="flex items-center justify-between gap-2 pt-2"><span data-steam-price="${p?p.amount===0?'free':'paid':g.unavailable?'unavailable':'unknown'}" class="text-sm ${p?'text-emerald-300':'text-slate-400'} font-bold">${p?formatMoney(p.amount,region):alternative?esc(alternative.title)+' '+formatMoney(alternative.price,region):g.unavailable?'Unavailable in '+esc(region.name):'Price unavailable'}</span>
        ${p?.cut>0?'<span class="rounded bg-emerald-400/15 text-emerald-300 font-bold text-xs py-1 px-2">−'+Number(p.cut)+'%</span>':''}</div></div></a>`;
    }).join('');
    const here=Number(data.page)||1,pages=Number(data.pages)||1;
    const pager=pages>1?`<nav aria-label="Steam pages" class="flex gap-4 justify-center items-center text-sm font-bold">
      ${here>1?'<a class="text-sky-300 p-2" href="'+link(view,here-1,term)+'">← Previous</a>':''}
      <span>Page ${here} of ${pages}</span>
      ${here<pages?'<a class="text-sky-300 p-2" href="'+link(view,here+1,term)+'">Next →</a>':''}</nav>`:'';
    body=`<section class="rounded-3xl bg-gradient-to-br from-sky-950 to-slate-900 border border-sky-800/50 p-5 md:p-8 space-y-4">
      <div class="font-bold tracking-widest text-sky-300 text-xs">PC GAMES · ${esc(region.currency)}</div>
      <h1 class="text-3xl font-black">Discover Steam games</h1><p class="text-slate-300 text-sm">${label}</p>
      <nav class="flex gap-2 flex-wrap">${tabs}</nav>
      <form action="/steam" class="flex gap-2 max-w-lg">
       <input type="hidden" name="country" value="${code}"><input type="hidden" name="view" value="all">
       <input type="search" aria-label="Search Steam library" name="term" maxlength="80" class="bg-slate-950 border border-slate-700 px-4 py-2 rounded-xl flex-1 min-w-0" value="${esc(term)}" placeholder="Search this Steam library">
       <button class="bg-sky-300 text-slate-950 font-bold px-4 rounded-xl">Find</button></form>
      <p class="text-sm text-slate-300">${ok?Number(data.total)+' games'+(term?' matching “'+esc(term)+'”':''):''}</p></section>
      ${cards?'<div class="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">'+cards+'</div>'+pager:'<p>'+(ok?(term?'No matches in this library. Try the site search above.':'This Steam chart is being refreshed. Try again shortly.'):'Steam is temporarily unavailable. Try again shortly.')+'</p>'}${steamNote}`;
  }else{
    const id=path.split('/')[2];
    let d=await steamRead(backendUrl,'game/'+id+'?country='+code,240);
    const existing=CATALOG.find(g=>String(g.steamAppId)===id);
    if(d.expiresAt&&Date.parse(d.expiresAt)<=Date.now())d={...d,verified:false};
    if(existing&&!d.verified&&!d.unavailable&&!validAlternative(id,d.alternative,region)){
      const rows=await steamRecovery([existing],region).catch(()=>({}));
      const offer=rows[id]?.steam;
      if(rows[id])d={...d,appId:id,title:existing.title,alternative:rows[id].steamAlternative,verified:!!offer,
        price:offer&&{amount:offer.price,currency:region.currency},regular:offer&&{amount:offer.regular,currency:region.currency}};
    }
    if(d.appId!==id||!d.title){
      status=d.error===404?404:503;
      body='<p>Steam details are unavailable for this game.</p><a class="text-sky-300" href="'+link('all')+'">Return to Steam games</a>';
    }else{
      const alternative=!d.verified&&validAlternative(id,d.alternative,region)?d.alternative:null;
      const money=alternative?esc(alternative.title)+' '+formatMoney(alternative.price,region):d.unavailable?'Unavailable in '+esc(region.name):d.verified&&d.price?.currency===region.currency&&Number.isFinite(d.price.amount)?formatMoney(d.price.amount,region):'Price unavailable';
      title=d.title+' on Steam | GamePulse';
      description=d.info?.description||description;
      const cover=steamPhoto(d.image);
      if(cover)image=d.image;
      if(existing)canonical=baseUrl+'/games/'+existing.slug;
      const history=await steamHistory(env,region,d);
      body=`<a class="text-sky-300 text-sm font-bold" href="${link('all')}">← Browse Steam games</a>
        <section class="rounded-3xl bg-slate-900 p-5 md:p-7 border border-slate-800 grid md:grid-cols-2 gap-6 items-center">
        ${cover?'<img class="w-full rounded-xl" src="'+cover+'" alt="'+esc(d.title)+'">':''}
        <div class="space-y-4"><p class="text-xs font-bold tracking-widest text-sky-300">STEAM · ${esc(region.name)}</p>
        <h1 class="text-3xl font-black">${esc(d.title)}</h1>
        <div class="flex items-center gap-3"><strong class="text-2xl text-emerald-300">${money}</strong>
        ${d.verified&&d.cut>0&&d.regular?.currency===region.currency?'<s class="text-slate-400">'+formatMoney(d.regular.amount,region)+'</s> −'+Number(d.cut)+'%':''}</div>
        ${d.currentPlayers>0?'<p class="text-sm text-slate-300">'+Number(d.currentPlayers).toLocaleString('en-US')+' playing now</p>':''}
        <div class="flex flex-wrap gap-3"><a class="bg-sky-300 text-slate-950 px-4 py-2 rounded-xl font-bold" href="${alternative?esc(alternative.url):'https://store.steampowered.com/app/'+id+'/'}" target="_blank" rel="noopener">View on Steam ↗</a>
        ${existing?'<a class="text-sky-300 font-bold p-2" href="/games/'+existing.slug+'?country='+code+'">Compare stores →</a>':''}</div></div></section>
        ${history}${steamExtras(d)}`;
    }
  }
  const html=renderPageShell({baseUrl,backendUrl,region,title,description,canonical,ogImage:image,initialRoutePath:path,
    noindex:status!==200||!!term||page>1||view!=='all',ssrMainHtml:body,
    jsonLdObj:{'@context':'https://schema.org','@type':path==='/steam'?'CollectionPage':'WebPage',name:title,url:canonical}});
  return new Response(html,{status,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store'}});
}

function canPreview(game,region,map){
  const row=combine(game,region,map[game.id]);
  if(game.steamAppId==='3240220'&&!row.steam)return false;
  return shops.some(k=>row[k]);
}

async function handleGamePage(game, baseUrl, backendUrl, region, ctx, env = null) {
  const catalogTask=fetchUnifiedCatalogLiveMap(region,backendUrl,ctx,2800,env,false,game);
  const steamTask=game.steamAppId?steamRead(backendUrl,'game/'+game.steamAppId+'?country='+region.code,240):null;
  const all=Promise.all([
    detail(game,region,backendUrl,ctx,env,catalogTask,steamTask),steamTask,historyBlock(game,region,env),catalogTask
  ]);
  const render=(values,fragment=false)=>renderGameResult(game,baseUrl,backendUrl,region,values,fragment);
  // Keep fast cache hits in one response. Slow lookups continue on the same connection.
  let timer;
  const budget=new Promise(resolve=>{timer=setTimeout(resolve,150);});
  let result;
  try{result=await Promise.race([all,Promise.all([budget,catalogTask]).then(()=>null)]);}
  finally{clearTimeout(timer);}
  if(result)return render(result);
  const map=await catalogTask;
  if(!canPreview(game,region,map))return render(await all);
  const first=render([map[game.id],null,'',map]);
  const end=first.lastIndexOf('</body>');
  if(end<0)return render(await all);
  const encoder=new TextEncoder();
  let cancelled=false;
  return new ReadableStream({
    start(controller){
      controller.enqueue(encoder.encode(first.slice(0,end)));
      all.then(values=>{
        if(cancelled)return;
        const patch=render(values,true);
        const json=JSON.stringify(patch).replaceAll('<','\\u003c');
        const update=`<script>(function(p){
          var article=document.getElementById('ssr-game-article');
          if(!article)return;
          var template=document.createElement('template');
          template.innerHTML=p.article;
          var next=template.content.querySelector('article');
          if(!next)return;
          var active=document.activeElement;
          var href=article.contains(active)&&active.getAttribute('href');
          article.replaceWith(next);
          if(href){
            var match=Array.from(next.querySelectorAll('a')).find(function(a){return a.getAttribute('href')===href;});
            if(match)match.focus({preventScroll:true});
          }
          var ld=document.querySelector('script[type="application/ld+json"]');
          if(ld)ld.textContent=JSON.stringify(p.schema);
          var meta=document.querySelector('meta[name="description"]');
          if(meta)meta.content=p.description;
          document.dispatchEvent(new CustomEvent('gp-detail-ready',{detail:p.offers}));
        })(${json});</script>`;
        controller.enqueue(encoder.encode(update));
      }).catch(()=>console.warn('Game details refresh unavailable')).finally(()=>{
        if(cancelled)return;
        controller.enqueue(encoder.encode(first.slice(end)));
        controller.close();
      });
    },
    cancel(){cancelled=true;}
  });
}

function renderGameResult(game,baseUrl,backendUrl,region,[mergedLive,steamData,tracked,liveMap],fragment){
  const ssrLiveMap = { ...liveMap, [game.id]: mergedLive };

  const offers = buildSsrGameOffers(game, region, mergedLive);
  let storeNote = game.storeNote;
  if (game.epicStoreNote && !offers.digitalOffers.some(o => o.id === 'epic' && o.verified)) {
    storeNote += ' ' + game.epicStoreNote;
  }
  const platforms = getGamePlatformLabels(game);
  const storeNames = getGameStoreLabels(game);
  const canonical = `${baseUrl}/games/${game.slug}`;
  const image = getGameArtworkUrl(game);

  const metaTitle = `${game.title} Price & Price History – ${platforms.join(', ')} | GamePulse`;
  const pricePhrase =
    offers.bestOffer && offers.bestOffer.verified && typeof offers.bestOffer.price === 'number'
      ? ` starting from ${formatMoney(offers.bestOffer.price, region)}`
      : '';
  const metaDescription = `Compare ${game.title} prices across ${formatOxford(storeNames)}${pricePhrase}. Track verified historical prices, discounts and set price drop alerts on GamePulse.`;

  const jsonLdOffers = offers.digitalOffers
    .filter((o) => o.verified && typeof o.price === 'number')
    .map((o) => ({
      '@type': 'Offer',
      name: o.store,
      price: Number(o.price.toFixed(region.decimals)),
      priceCurrency: region.currency,
      availability: 'https://schema.org/InStock',
      url: o.url,
      seller: { '@type': 'Organization', name: o.store },
    }));

  const jsonLdObj = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
          { '@type': 'ListItem', position: 2, name: `${platforms[0]} Games`, item: `${baseUrl}/platform/${platforms[0] === 'PC' ? 'pc' : platforms[0].toLowerCase()}` },
          { '@type': 'ListItem', position: 3, name: game.title, item: canonical },
        ],
      },
      {
        '@type': ['VideoGame', 'Product'],
        name: game.title,
        url: canonical,
        image: [image],
        description: metaDescription,
        datePublished: String(game.year),
        genre: (game.tags || []).filter((t) => t !== 'aaa' && !/^\d{4}$/.test(t)),
        gamePlatform: platforms,
        offers: jsonLdOffers.length
          ? {
              '@type': 'AggregateOffer',
              priceCurrency: region.currency,
              lowPrice: Math.min(...jsonLdOffers.map((o) => o.price)),
              highPrice: Math.max(...jsonLdOffers.map((o) => o.price)),
              offerCount: jsonLdOffers.length,
              offers: jsonLdOffers,
            }
          : undefined,
      },
    ],
  };

  const similarGames = getSimilarGames(game, 6);
  const newPhysical = offers.physicalOffers.filter((p) => p.condition !== 'Pre-Owned');
  const preOwnedPhysical = offers.physicalOffers.filter((p) => p.condition === 'Pre-Owned');

  const ssrMainHtml = `
    <nav aria-label="Breadcrumb" class="flex flex-wrap items-center gap-2 text-xs text-slate-400">
      <a href="/" class="hover:text-indigo-300">Home</a>
      <span>/</span>
      <a href="/platform/${platforms[0] === 'PC' ? 'pc' : platforms[0].toLowerCase()}" class="hover:text-indigo-300">${escapeHtml(platforms[0])} Games</a>
      <span>/</span>
      <span class="text-slate-200 font-bold">${escapeHtml(game.title)}</span>
    </nav>

    <article id="ssr-game-article" class="rounded-3xl bg-slate-900/90 border border-slate-800 p-5 sm:p-8 space-y-6">
      <div class="grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
        <div class="aspect-[16/9] rounded-2xl overflow-hidden border border-slate-800 bg-slate-950">
          <img src="${escapeHtml(image)}" alt="${escapeHtml(game.title)} price comparison" data-appid="${escapeHtml(game.steamAppId || '')}" data-title="${escapeHtml(game.title)}" onerror="window.__gpImgFallback(this)" width="600" height="338" loading="eager" fetchpriority="high" decoding="async" class="w-full h-full object-cover" />
        </div>
        <div class="md:col-span-2 space-y-3">
          <div class="flex flex-wrap items-center gap-2">
            <span class="px-2.5 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-500/40 text-xs font-extrabold text-indigo-300">${escapeHtml(String(game.year))}</span>
            <span class="px-2.5 py-0.5 rounded-md bg-slate-800 text-xs font-bold text-slate-200">Platforms: ${escapeHtml(platforms.join(', '))}</span>
            <span class="px-2.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-xs font-extrabold text-emerald-300">${escapeHtml(region.flag)} ${escapeHtml(region.currency)}</span>
          </div>
          <h1 class="text-2xl sm:text-4xl font-black text-white">${escapeHtml(game.title)} Price &amp; Price History</h1>
          <p class="text-xs sm:text-sm text-slate-300 leading-relaxed">${escapeHtml(metaDescription)}</p>
          ${storeNote?'<p class="text-sm text-amber-200">'+escapeHtml(storeNote)+(game.relatedSlug?' <a class="underline" href="/games/'+game.relatedSlug+'?country='+region.code+'">View other edition</a>':'')+'</p>':''}
          <div class="pt-1">
            <a href="/games/${escapeHtml(game.slug)}" class="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-extrabold text-white transition">🔔 Open Interactive Price Comparison &amp; Alerts</a>
          </div>
        </div>
      </div>

      <section class="space-y-3">
        ${adviceMarkup(priceInsight(offers.bestOffer),offers.bestOffer,region,formatMoney,escapeHtml)}
        <h2 class="text-sm font-black uppercase tracking-wider text-slate-200">Official Digital Store Prices (${escapeHtml(region.flag)} ${escapeHtml(region.currency)})</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          ${offers.digitalOffers
            .map(
              (o) => `
              <div class="rounded-2xl border border-slate-800 bg-slate-950 p-4 flex flex-col justify-between gap-3">
                <div>
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-black text-indigo-300">${escapeHtml(o.store)}</span>
                    ${o.verified && o.cut > 0 ? `<span class="px-2 py-0.5 rounded bg-emerald-500 text-slate-950 text-xs font-black">-${o.cut}%</span>` : ''}
                  </div>
                  <div class="text-[11px] text-slate-400 mt-1">${escapeHtml(o.platform)} ${o.verified ? '• <span class="text-emerald-300 font-bold">● VERIFIED</span>' : o.alternative||o.editionName?'• Other edition':o.restricted?'• Region restricted':o.id==='epic'||o.id==='steam'?'• Unverified':'• Unavailable'}</div>
                </div>
                <div class="space-y-0.5">
                  <div class="${o.verified ? 'text-xl font-black text-white' : 'text-sm font-bold text-slate-400'}">${o.verified ? formatMoney(o.price, region) : o.alternative?escapeHtml(o.alternative.title)+' '+formatMoney(o.alternative.price,region):o.editionName?'Check '+o.editionName+' on Epic':o.restricted?'Unavailable in this region':o.id==='steam'?'Check price on Steam':o.id==='epic'?'Check price on Epic':'Price unavailable'}</div>
                  ${o.verified && o.regular > o.price ? `<div class="text-xs text-slate-500 line-through">MRP: ${formatMoney(o.regular, region)}</div>` : ''}
                  ${o.restricted?'':o.alternative?`<div class="text-[10px] text-slate-400">Checked ${formatVerifiedTimestamp(o.alternative.verifiedAt)}</div>`:o.verified && o.verifiedAt ? `<div class="text-[10px] text-slate-400">🕒 Verified ${escapeHtml(formatVerifiedTimestamp(o.verifiedAt))}</div>` : '<div class="text-[10px] text-slate-500">No verified price yet</div>'}
                </div>
                <a href="${escapeHtml(o.alternative?.url||o.url)}" target="_blank" rel="noopener noreferrer" class="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-center text-xs font-extrabold text-white">View on ${escapeHtml(o.store)} ↗</a>
              </div>
            `
            )
            .join('')}
        </div>
      </section>

      ${
        game.stores.includes('ps') || game.stores.includes('xbox')
          ? `<section class="space-y-3">
              <h2 class="text-sm font-black uppercase tracking-wider text-fuchsia-200">Verified Local Physical Console Disc Prices (${escapeHtml(region.flag)} ${escapeHtml(region.name)})</h2>
              ${
                newPhysical.length
                  ? `<div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      ${newPhysical
                        .map(
                          (p) => `
                          <div class="rounded-2xl border border-slate-800 bg-slate-950 p-4 flex items-center justify-between gap-3">
                            <div>
                              <div class="flex items-center gap-1.5">
                                <span class="text-xs font-black text-white">${escapeHtml(p.retailer)}</span>
                                <span class="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-black">NEW • VERIFIED</span>
                              </div>
                              <div class="text-[11px] text-slate-400">${escapeHtml(p.delivery || 'New Sealed Disc')}</div>
                              <div class="text-lg font-black text-fuchsia-300 mt-1">${formatMoney(p.price, region)}</div>
                              ${p.verifiedAt ? `<div class="text-[10px] text-slate-400">🕒 Verified ${escapeHtml(formatVerifiedTimestamp(p.verifiedAt))}</div>` : ''}
                            </div>
                            <a href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer" class="px-3 py-2 rounded-xl bg-fuchsia-600/30 hover:bg-fuchsia-600 border border-fuchsia-500/40 text-xs font-extrabold text-white">Buy Disc ↗</a>
                          </div>
                        `
                        )
                        .join('')}
                    </div>`
                  : `<div class="rounded-2xl border border-slate-800/80 bg-slate-950/60 px-4 py-3 text-xs text-slate-400">Physical disc price unavailable from authorized local retailers right now.</div>`
              }
              ${
                preOwnedPhysical.length
                  ? `<div class="pt-2 space-y-2">
                      <h3 class="text-xs font-extrabold uppercase tracking-wider text-amber-300">Pre-Owned / Used Console Discs</h3>
                      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        ${preOwnedPhysical
                          .map(
                            (p) => `
                            <div class="rounded-2xl border border-amber-500/30 bg-slate-950 p-4 flex items-center justify-between gap-3">
                              <div>
                                <div class="text-xs font-black text-white">${escapeHtml(p.retailer)} <span class="text-[10px] text-amber-300">(Pre-Owned)</span></div>
                                <div class="text-lg font-black text-amber-300 mt-1">${formatMoney(p.price, region)}</div>
                                ${p.verifiedAt ? `<div class="text-[10px] text-slate-400">🕒 Verified ${escapeHtml(formatVerifiedTimestamp(p.verifiedAt))}</div>` : ''}
                              </div>
                              <a href="${escapeHtml(p.url)}" target="_blank" rel="noopener noreferrer" class="px-3 py-2 rounded-xl bg-amber-600/25 hover:bg-amber-600 border border-amber-500/40 text-xs font-extrabold text-white">View ↗</a>
                            </div>
                          `
                          )
                          .join('')}
                      </div>
                    </div>`
                  : ''
              }
            </section>`
          : ''
      }
    ${tracked}
    ${steamExtras(steamData)}
    </article>

    ${
      similarGames.length
        ? `<section class="space-y-4">
            <div class="flex items-center justify-between">
              <h2 class="text-lg font-black text-white">Similar Games &amp; Price Comparisons</h2>
              <a href="/deals" class="text-xs font-bold text-indigo-300 hover:underline">View All Deals →</a>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              ${similarGames.map((sim, i) => renderGameCardHtml(sim, region, i, { offers: buildSsrGameOffers(sim, region, liveMap[sim.id] || {}) })).join('')}
            </div>
          </section>`
        : ''
    }
  `;

  if(fragment){
    const start=ssrMainHtml.indexOf('<article id="ssr-game-article"');
    const end=ssrMainHtml.indexOf('</article>',start);
    return {article:ssrMainHtml.slice(start,end+10),schema:jsonLdObj,description:metaDescription,offers:mergedLive};
  }
  return renderPageShell({
    title: metaTitle,
    description: metaDescription,
    canonical,
    ogImage: image,
    jsonLdObj,
    ssrMainHtml,
    initialGameSlug: game.slug,
    initialRoutePath: `/games/${game.slug}`,
    ssrLiveMap,
    baseUrl,
    backendUrl,
    region,
  });
}

function renderNotFoundPage(pathname, baseUrl, backendUrl, region, liveMap = {}) {
  const popular = CATALOG.slice(0, 8);
  const ssrMainHtml = `
    <section class="rounded-3xl bg-slate-900/80 border border-slate-800 p-8 sm:p-12 text-center space-y-4">
      <div class="inline-block px-3 py-1 rounded-full bg-rose-500/15 border border-rose-500/40 text-xs font-black text-rose-300">HTTP 404 • Page Not Found</div>
      <h1 class="text-2xl sm:text-4xl font-black text-white">Game or Page Not Found</h1>
      <p class="text-sm text-slate-400 max-w-lg mx-auto">We couldn’t find <code class="text-slate-200">${escapeHtml(pathname)}</code>. Explore our verified PC, PS5, Xbox and physical disc price trackers below.</p>
      <div class="flex flex-wrap items-center justify-center gap-3 pt-2">
        <a href="/" class="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-extrabold">← Back to Homepage</a>
        <a href="/deals" class="px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-extrabold">Browse All Deals</a>
      </div>
    </section>
    <section class="space-y-4">
      <h2 class="text-lg font-black text-white">Popular Game Price Trackers</h2>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        ${popular.map((g, i) => renderGameCardHtml(g, region, i, { offers: buildSsrGameOffers(g, region, liveMap[g.id] || {}) })).join('')}
      </div>
    </section>
  `;

  return renderPageShell({
    title: '404 Game Not Found | GamePulse',
    description: 'The requested game or page could not be found on GamePulse.',
    canonical: `${baseUrl}/404`,
    ogImage: getGameArtworkUrl(CATALOG[1]),
    jsonLdObj: { '@context': 'https://schema.org', '@type': 'WebPage', name: '404 Not Found' },
    noindex: true,
    ssrMainHtml,
    initialRoutePath: pathname,
    ssrLiveMap: liveMap,
    baseUrl,
    backendUrl,
    region,
  });
}

// =========================================================================
// 6. CLOUDFLARE WORKER FETCH ENTRYPOINT
// =========================================================================
export default {
  async scheduled(event, env, ctx) {
    await runScheduledBackgroundSync(env, ctx);
  },

  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const rawPath = url.pathname || '/';
      const cleanPath = rawPath.replace(/\/+$/, '') || '/';

      if(cleanPath==='/steam/271590'){
        url.pathname='/steam/3240220';
        return Response.redirect(url.toString(),301);
      }
      const trilogyPaths=["/games/grand-theft-auto-san-andreas-the-definitive-edition","/games/grand-theft-auto-vice-city-the-definitive-edition","/games/grand-theft-auto-iii-the-definitive-edition","/steam/1547000","/steam/1546990","/steam/1546970"];
      if(trilogyPaths.includes(cleanPath)){
        url.pathname='/games/'+editionListings[0].slug;
        return Response.redirect(url.toString(),301);
      }
      const configuredBase = String(env?.PUBLIC_BASE_URL || DEFAULT_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
      const baseUrl = configuredBase || url.origin;
      const backendUrl = String(env?.BACKEND_URL || DEFAULT_BACKEND_URL || '').trim().replace(/\/+$/, '');

      const cfCountry = String(url.searchParams.get('country') || request.cf?.country || env?.DEFAULT_COUNTRY || DEFAULT_FALLBACK_COUNTRY).toUpperCase();
      const region = Object.hasOwn(REGIONS,cfCountry)?REGIONS[cfCountry]:REGIONS.IN;

      if(cleanPath==='/epic')return await epicRoute(url,baseUrl,backendUrl,region);
      if(cleanPath==='/steam'||/^\/steam\/[1-9]\d{0,9}$/.test(cleanPath)){
        return await steamRoute(url,cleanPath,baseUrl,backendUrl,region,env);
      }
      if(cleanPath==='/coverage'||cleanPath==='/coverage.csv')return await report(request,env,region,cleanPath.endsWith('.csv'));
      if((cleanPath==='/edge-api/status'||cleanPath==='/edge-api/changes')&&request.method==='GET'){
        const code=region.code;
        let saved;
        try{saved=await env.GAMEPULSE_PRICES?.get(snapshotKey(code),'json');}catch{}
        if(cleanPath==='/edge-api/changes'){
          return Response.json({country:code,refreshes:(saved?.changes||[]).map(c=>describeChanges(c,GAMES_BY_SLUG)).reverse()},
            {headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex'}});
        }
        const offers=sanitizeMap(saved?.offers,region);
        return Response.json({country:code,build:BUILD_VERSION,snapshotBuild:saved?.status?.build||null,
          changes:describeChanges(saved?.changes?.at(-1),GAMES_BY_SLUG),
          recovery:saved?.status?.recovery||null,savedAt:saved?.status?.time||null,covered:Object.values(offers).filter(hasOffer).length,
          uncovered:saved?.offers?CATALOG.filter(g=>!hasOffer(offers[g.id])).map(g=>({
            title:g.title,steam:offers[g.id]?.steamRestriction?'region_restricted':g.steamAppId?'unverified':undefined
          })):null,
          stores:Object.fromEntries(shops.map(k=>[k,Object.values(offers).filter(row=>row[k]).length])),
          complete:completeCatalogue(offers)},{headers:{'Cache-Control':'private, no-store','X-Robots-Tag':'noindex'}});
      }
      if(cleanPath.startsWith('/edge-api/')){
        const single=cleanPath==='/edge-api/detail';
        const game=GAMES_BY_SLUG.get(url.searchParams.get('slug'));
        if(request.method!=='GET'||(single?!game:cleanPath!=='/edge-api/catalog'))return new Response('Not found',{status:404});
        const catalogTask=fetchUnifiedCatalogLiveMap(region,backendUrl,ctx,single?2800:4000,env,false,single?game:null);
        const [db,chart]=await Promise.all([single?detail(game,region,backendUrl,ctx,env,catalogTask):catalogTask,single?historyBlock(game,region,env):""]);
        const offers=single?db:url.searchParams.get('store')==='ps'
          ?Object.fromEntries(Object.entries(db).filter(([,row])=>row.ps).map(([id,row])=>[id,{ps:row.ps}])):db;

        return Response.json({country:region.code,id:single?game.id:null,offers,chart},{headers:{'Cache-Control':'no-store','X-Robots-Tag':'noindex'}});
      }


      if (cleanPath === '/robots.txt') {
        return new Response(buildRobotsTxt(baseUrl), {
          status: 200,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'public, max-age=3600, s-maxage=3600',
          },
        });
      }

      if (cleanPath === '/sitemap.xml') {
        const xml = await buildSitemapXml(baseUrl, backendUrl, ctx, env);
        return new Response(xml, {
          status: 200,
          headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            'Cache-Control': 'public, max-age=1800, s-maxage=1800',
          },
        });
      }

      if (PROGRAMMATIC_PAGES_BY_PATH.has(cleanPath)) {
        const pageDef = PROGRAMMATIC_PAGES_BY_PATH.get(cleanPath);
        const evalResult = await evaluateProgrammaticPage(pageDef, region, backendUrl, ctx, {}, env);
        const html = renderProgrammaticPageHtml(evalResult, baseUrl, backendUrl);
        return new Response(html, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': evalResult.indexable
              ? 'public, max-age=120, s-maxage=300, stale-while-revalidate=60'
              : 'public, max-age=60, s-maxage=120',
          },
        });
      }

      if (cleanPath.startsWith('/games/')) {
        const slug = safeDecodeURIComponent(cleanPath.slice('/games/'.length)).toLowerCase();
        const game = GAMES_BY_SLUG.get(slug);
        if (!game) {
          const html404 = renderNotFoundPage(cleanPath, baseUrl, backendUrl, region);
          return new Response(html404, {
            status: 404,
            headers: {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
            },
          });
        }

        const html = await handleGamePage(game, baseUrl, backendUrl, region, ctx, env);
        return new Response(html, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'private, no-store',
            'X-GP-Game': typeof html==='string'?'complete':'stream',
          },
        });
      }

      if (CATEGORY_PAGES[cleanPath]) {
        const cat = CATEGORY_PAGES[cleanPath];
        const games = cat.filterFn();
        const liveMap = await fetchUnifiedCatalogLiveMap(region, backendUrl, ctx, 2800, env);
        const xboxPage=cleanPath==='/platform/xbox';
        const psPage=['/platform/ps5','/platform/playstation'].includes(cleanPath);
        if(psPage)games.sort((a,b)=>Number(!!liveMap[b.id]?.ps)-Number(!!liveMap[a.id]?.ps));
        if(xboxPage) games.sort((a,b)=>Number(!!liveMap[b.id]?.xbox)-Number(!!liveMap[a.id]?.xbox));
        const canonical = `${baseUrl}${cleanPath}`;
        const jsonLdObj = {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Home', item: `${baseUrl}/` },
                { '@type': 'ListItem', position: 2, name: cat.h1, item: canonical },
              ],
            },
            {
              '@type': 'CollectionPage',
              name: cat.h1,
              url: canonical,
              description: cat.description,
            },
          ],
        };

        const ssrMainHtml = `
          <section class="space-y-2">
            <h1 class="text-2xl sm:text-3xl font-black text-white">${escapeHtml(cat.h1)}</h1>
            <p class="text-xs sm:text-sm text-slate-400">${escapeHtml(cat.description)} (${games.length} titles)${xboxPage?' · '+games.filter(g=>liveMap[g.id]?.xbox).length+' with Xbox prices · <a class="underline text-emerald-300" href="/xbox-deals?country='+region.code+'">Discounts only</a>':''}</p>
          </section>
          <section data-games-grid="1" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            ${games.slice(0,24).map((g, i) => renderGameCardHtml(g, region, i, { storeFocus:xboxPage?'xbox':psPage?'ps':null, offers: buildSsrGameOffers(g, region, liveMap[g.id] || {}) })).join('')}
          </section>
            ${moreButton(games.length)}
        `;

        const html = renderPageShell({
          gridIds:games.map(g=>g.id),
          title: cat.title,
          description: cat.description,
          canonical,
          ogImage: getGameArtworkUrl(games[0] || CATALOG[0]),
          jsonLdObj,
          ssrMainHtml,
          initialRoutePath: cleanPath,
          ssrLiveMap: liveMap,
          baseUrl,
          backendUrl,
          region,
        });

        return new Response(html, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=60',
          },
        });
      }

      if (cleanPath.startsWith('/genre/')) {
        const genreSlug = safeDecodeURIComponent(cleanPath.slice('/genre/'.length)).toLowerCase();
        const genreLabel = GENRE_LABELS[genreSlug];
        if (!genreLabel) {
          const html404 = renderNotFoundPage(cleanPath, baseUrl, backendUrl, region);
          return new Response(html404, {
            status: 404,
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
          });
        }

        const tagNeedle = genreSlug.replace(/-/g, ' ');
        const games = CATALOG.filter((g) => (g.tags || []).some((t) => t === tagNeedle || t === genreSlug));
        const liveMap = await fetchUnifiedCatalogLiveMap(region, backendUrl, ctx, 2800, env);
        const canonical = `${baseUrl}/genre/${genreSlug}`;
        const title = `Best ${genreLabel} Price Comparison — PC, PS5 & Xbox | GamePulse`;
        const description = `Compare ${genreLabel.toLowerCase()} prices and discounts across Steam, Epic Games, PlayStation Store and Xbox Store on GamePulse.`;

        const ssrMainHtml = `
          <section class="space-y-2">
            <h1 class="text-2xl sm:text-3xl font-black text-white">${escapeHtml(genreLabel)} — Price Comparison</h1>
            <p class="text-xs sm:text-sm text-slate-400">${escapeHtml(description)}</p>
          </section>
          <section data-games-grid="1" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            ${games.slice(0,24).map((g, i) => renderGameCardHtml(g, region, i, { offers: buildSsrGameOffers(g, region, liveMap[g.id] || {}) })).join('')}
          </section>
            ${moreButton(games.length)}
        `;

        const html = renderPageShell({
          gridIds:games.map(g=>g.id),
          title,
          description,
          canonical,
          ogImage: getGameArtworkUrl(games[0] || CATALOG[0]),
          jsonLdObj: {
            '@context': 'https://schema.org',
            '@type': 'CollectionPage',
            name: genreLabel,
            url: canonical,
            description,
          },
          ssrMainHtml,
          initialRoutePath: cleanPath,
          ssrLiveMap: liveMap,
          baseUrl,
          backendUrl,
          region,
        });

        return new Response(html, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=60',
          },
        });
      }

      if (cleanPath === '/') {
        const canonical = `${baseUrl}/`;
        const homeTitle = 'GamePulse — PC, PS5 & Xbox Game Price Comparison & Price History';
        const homeDesc = 'Compare PC, PS5, Xbox and local physical disc game prices across Steam, Epic Games, PlayStation Store and Xbox Store. Track historical prices and price drops on GamePulse.';
        const isAdmin = url.searchParams.get('admin') === '1';
        const cacheHome=request.method==='GET'&&!isAdmin&&[...url.searchParams.keys()].every(k=>k==='country')&&
          !request.headers.has('Authorization')&&!request.headers.has('Cookie')&&ctx?.waitUntil;
        const pageKey=new Request(url.origin+'/.gp-cache/'+BUILD_VERSION+'/home/'+region.code);
        if(cacheHome){
          try{
            const hit=await caches.default.match(pageKey);
            if(hit&&Number(hit.headers.get('X-GP-Until'))>Date.now()){
              const headers=new Headers(hit.headers);
              headers.set('Cache-Control','private, no-store');
              headers.set('X-GP-Home','hit');
              return new Response(hit.body,{headers});
            }
          }catch{}
        }

        const liveMap = await fetchUnifiedCatalogLiveMap(region, backendUrl, ctx, 2800, env);

        const jsonLdObj = {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'WebSite',
              name: 'GamePulse',
              url: canonical,
              potentialAction: {
                '@type': 'SearchAction',
                target: `${baseUrl}/?q={search_term_string}`,
                'query-input': 'required name=search_term_string',
              },
            },
            {
              '@type': 'Organization',
              name: 'GamePulse',
              url: canonical,
              logo: getGameArtworkUrl(CATALOG[1]),
            },
          ],
        };

        const spotlight = CATALOG[1];
        const spotlightOffers = buildSsrGameOffers(spotlight, region, liveMap[spotlight.id] || {});
        const pick=spotlightOffers.bestOffer;
        const ssrMainHtml = `
          <section class="gp-feature" aria-label="Featured game">
            <img src="https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${spotlight.steamAppId}/library_hero.jpg" alt="" fetchpriority="high" width="1920" height="620" onerror="this.style.display='none'"/>
            ${showcase(GAMES_BY_SLUG)}
            <div class="gp-feature-copy">
              <div class="gp-kicker"><i></i> Featured game</div>
              <h1>${escapeHtml(spotlight.title)}</h1>
              <p>${escapeHtml(spotlight.heroBlurb || homeDesc)}</p>
              <div class="gp-offer" data-pick="${escapeHtml(spotlight.slug)}">
                <strong>${pick.verified?formatMoney(pick.price,region):'Check prices'}</strong>
                <s>${pick.verified&&pick.cut>0&&pick.regular?formatMoney(pick.regular,region):''}</s>
                <b>${pick.verified&&pick.cut>0?'-'+pick.cut+'%':''}</b>
                <span>${pick.verified?escapeHtml(pick.store):''}</span>
              </div>
              <div class="gp-actions"><a href="/games/${escapeHtml(spotlight.slug)}">Compare prices <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h16m-7-7 7 7-7 7"/></svg></a><a href="/deals">All deals</a></div>
            </div>
          </section>

          <section aria-label="Curated Deal and Budget Guides" class="space-y-3">
            <div class="gp-guides"><strong><svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3h9l10 10-9 9L3 12zM8 8h.1"/></svg>Quick picks</strong>
              <a href="/games-under-500-india" class="px-3.5 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/60 text-xs font-extrabold text-slate-200 transition">Under ₹500</a>
              <a href="/games-under-1000-india" class="px-3.5 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/60 text-xs font-extrabold text-slate-200 transition">Under ₹1,000</a>
              <a href="/games-under-10-usd" class="px-3.5 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/60 text-xs font-extrabold text-slate-200 transition">Under $10</a>
              <a href="/games-under-20-usd" class="px-3.5 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/60 text-xs font-extrabold text-slate-200 transition">Under $20</a>
              <a href="/historical-lows" class="px-3.5 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-amber-500/30 hover:border-amber-400 text-xs font-extrabold text-amber-200 transition">Historical Lows</a>
              <a href="/best-rpg-deals" class="px-3.5 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/60 text-xs font-extrabold text-slate-200 transition">Best RPG Deals</a>
              <a href="/best-open-world-deals" class="px-3.5 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/60 text-xs font-extrabold text-slate-200 transition">Open World Deals</a>
              <a href="/best-multiplayer-deals" class="px-3.5 py-2 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-indigo-500/60 text-xs font-extrabold text-slate-200 transition">Multiplayer Deals</a>
            </div>
          </section>

          <section class="space-y-4">
            <div class="flex items-center justify-between">
              <h2 class="gp-trending"><svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2 18l8-8 4 4 8-9m-7 0h7v7"/></svg>Trending games</h2>
              <span class="text-xs font-bold text-slate-400" aria-live="polite">${CATALOG.length.toLocaleString("en-US")} games tracked</span>
            </div>
            ${filters}
            <div data-games-grid="1" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              ${CATALOG.slice(0,24).map((g, i) => renderGameCardHtml(g, region, i, { offers: buildSsrGameOffers(g, region, liveMap[g.id] || {}) })).join('')}
            </div>
            ${moreButton(CATALOG.length)}
          </section>
        `;

        const html = renderPageShell({
          gridIds:CATALOG.map(g=>g.id),
          title: homeTitle,
          description: homeDesc,
          canonical,
          ogImage: getGameArtworkUrl(spotlight),
          jsonLdObj,
          noindex: isAdmin,
          ssrMainHtml,
          initialRoutePath: '/',
          ssrLiveMap: liveMap,
          baseUrl,
          backendUrl,
          region,
        });

        const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store'};
        const ttl=cacheHome?homeCacheSeconds(liveMap):0;
        if(ttl>0){
          headers['X-GP-Home']='miss';
          const copy=new Response(html,{headers:{...headers,'Cache-Control':'public, max-age='+ttl,'X-GP-Until':String(Date.now()+ttl*1000)}});
          ctx.waitUntil(Promise.resolve().then(()=>caches.default.put(pageKey,copy)).catch(()=>{}));
        }
        return new Response(html,{headers});
      }

      const html404 = renderNotFoundPage(cleanPath, baseUrl, backendUrl, region);
      return new Response(html404, {
        status: 404,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    } catch (err) {
      return new Response(
        `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta name="google-site-verification" content="${GOOGLE_SITE_VERIFICATION_TOKEN}" /><title>GamePulse</title></head><body style="background:#070b14;color:#f8fafc;font-family:system-ui,sans-serif;padding:40px;text-align:center;"><h1>GamePulse</h1><p>Temporary edge error. Please refresh in a moment.</p><p><a href="/" style="color:#818cf8;">Return to Homepage</a></p><p style="color:#64748b;font-size:12px;">Build: ${BUILD_VERSION}</p></body></html>`,
        {
          status: 500,
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        }
      );
    }
  },
};
