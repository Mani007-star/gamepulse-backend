// Compare the exact rows saved at each refresh. Revalidating the previous
// snapshot now would hide losses caused by offers expiring between runs.
export function recordChanges(previous, offers, games, stores, status) {
  const events = [];
  if (previous.offers) {
    for (const game of games) {
      for (const store of stores) {
        const before = !!previous.offers[game.id]?.[store];
        const after = !!offers[game.id]?.[store];
        if (before !== after) events.push([game.slug, store, after]);
      }
    }
  }
  const entry = {
    time: status.time, build: status.build,
    previousTime: previous.status?.time || null,
    baseline: !previous.offers, events
  };
  // One day at the current 15-minute interval, in the existing KV write.
  return [...(previous.changes || []).slice(-95), entry];
}

export function describeChanges(entry, bySlug) {
  if (!entry) return null;
  const {events, ...result} = entry;
  result.gained = [];
  result.lost = [];
  for (const [slug, store, added] of events) {
    result[added ? 'gained' : 'lost'].push({store, slug, title: bySlug.get(slug)?.title || slug});
  }
  return result;
}
