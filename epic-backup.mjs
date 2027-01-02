import {epicListings} from './epic-listings.mjs';
import {titleKey} from './epic-pricing.mjs';

const gameId = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

// Use only reviewed store titles. Console aliases may refer to unrelated editions.
export function lookupTitles(entry) {
  const listing = epicListings.get(entry.slug);
  const titles = [entry.title];
  if (listing && titleKey(listing.title) !== titleKey(entry.title)) titles.push(listing.title);
  return titles;
}

export function exactGame(candidate, expected) {
  return gameId.test(candidate?.id) && (!candidate.type || String(candidate.type).toLowerCase() === 'game') &&
    titleKey(candidate.title) === titleKey(expected);
}

// ITAD can have a separate record for a renamed Epic listing. Keep both IDs
// until a regional shop-16 price is available. Never relink another Steam game.
export async function addEpicMatches(matches, entries, byShop, byTitle) {
  const targets = entries.filter(e => e.steamAppId && epicListings.has(e.slug));
  const claims = new Map();
  function claim(id, entry, method) {
    if (!gameId.test(id)) return;
    const existing = claims.get(id);
    if (existing && existing.entry.slug !== entry.slug) claims.set(id, null);
    else if (!claims.has(id)) claims.set(id, {entry, method});
  }
  const ids = targets.map(e => epicListings.get(e.slug).offerId);
  for (let i = 0; i < ids.length; i += 180) {
    const batch = ids.slice(i, i + 180);
    const data = await byShop(batch).catch(() => null);
    if (data) batch.forEach((id, j) => claim(data[id], targets[i + j], 'epicId'));
  }
  for (const entry of targets) {
    const alias = lookupTitles(entry)[1];
    if (!alias) continue;
    const candidate = await byTitle(alias).catch(() => null);
    if (exactGame(candidate, alias)) claim(candidate.id, entry, 'epicTitle');
  }
  for (const [id, record] of claims) {
    if (!record) continue;
    const {entry, method} = record;
    const old = matches.get(id);
    if (old?.steamId && String(old.steamId) !== String(entry.steamAppId)) continue;
    const listing = epicListings.get(entry.slug);
    matches.set(id, {...old, name: listing.title, slug: listing.page,
      steamId: entry.steamAppId, matchedBy: method});
  }
}

export function regionalMatches(rows, currency, now = Date.now()) {
  const selected = new Map();
  const priority = {epicId: 2, epicTitle: 1};
  // Prefer a current offer to a stale one, then a verified Epic store ID.
  const score = o => (now - Date.parse(o.verifiedAt) < 900000 ? 3 : 0) + (priority[o.matchedBy] || 0);
  for (const row of rows || []) {
    const checked = Date.parse(row?.verifiedAt);
    if (!row?.steamId || row.price?.currency !== currency ||
        !Number.isFinite(row.price.amount) || row.price.amount<0 ||
        (row.regular!=null && (!Number.isFinite(row.regular)||row.regular<row.price.amount)) ||
        (row.end!=null && !Number.isFinite(row.end)) ||
        !Number.isFinite(checked) || checked > now + 300000 || now - checked >= 21600000 ||
        (row.end && row.end <= now)) continue;
    const key = String(row.steamId);
    const old = selected.get(key);
    if (!old || score(row) > score(old) ||
        (score(row) === score(old) && checked > Date.parse(old.verifiedAt))) selected.set(key, row);
  }
  return selected;
}

// A shop response may include a voucher, a different currency, or an expired
// promotion alongside the public price. Never infer a free game from a missing price.
function rejection(d,currency,now) {
  if (Number(d?.shop?.id)!==16) return 'other_shop';
  if (d.voucher) return 'voucher';
  if (!d.price) return 'missing_price';
  if (d.price.currency!==currency) return 'currency';
  const amount=d.price.amount, regular=d.regular?.amount;
  if (!Number.isFinite(amount)||amount<0) return 'invalid_price';
  if (d.expiry && !(Date.parse(d.expiry)>now)) return 'expired_or_invalid_date';
  if (d.regular && (d.regular.currency!==currency||!Number.isFinite(regular)||regular<amount)) return 'invalid_regular';
  if (amount>0 || regular===0&&!d.expiry&&!d.cut ||
      regular>0&&d.cut===100&&Date.parse(d.expiry)>now) return;
  return 'unconfirmed_free';
}

export function inspectEpicDeal(row,currency,now=Date.now()) {
  if (!Array.isArray(row?.deals)||!currency) return {reason:'malformed'};
  if (!row.deals.length) return {reason:'no_deals'};
  let deal,reason;
  for (const candidate of row.deals) {
    const invalid=rejection(candidate,currency,now);
    if (invalid) {
      if (!reason||reason==='other_shop') reason=invalid;
    } else if (deal) return {reason:'ambiguous'};
    else deal=candidate;
  }
  return deal?{deal}:{reason};
}

export function publicEpicDeal(row,currency,now=Date.now()) {
  return inspectEpicDeal(row,currency,now).deal;
}
