// one load of my anilist updates per page, shared by the heatmap
// (src/scripts/heatmap.ts) and the latest-update card (src/scripts/anilist-recent.ts).
//
// the browser asks anilist itself: anilist blocks requests from cloudflare's
// workers ("You have been manually blocked"), and its public api needs no key
// and answers cross-origin requests.
import { DAY_MS, WINDOW_DAYS, fetchListUpdates, toActivity, toHeatmap, type AnilistYear } from "../server/anilist";

let pending: Promise<AnilistYear> | undefined;

/** a year of my updates; rejects when anilist cannot be read. */
export function anilistYear(): Promise<AnilistYear> {
  pending ??= load();
  return pending;
}

async function load(): Promise<AnilistYear> {
  const now = Date.now();
  const updates = await fetchListUpdates(now - WINDOW_DAYS * DAY_MS);
  return {
    heatmap: toHeatmap(updates, now),
    recent: updates.length ? toActivity(updates[0]) : null,
  };
}
