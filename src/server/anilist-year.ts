// one load of my anilist updates, shared by /api/anilist-activity (the heatmap)
// and /api/anilist-recent (the latest-update card).
import { DAY_MS, WINDOW_DAYS, fetchListUpdates, toActivity, toHeatmap, type AnilistYear } from "./anilist";
import { sharedLoad } from "./shared-load";

/** updates change a few times a day at most; anilist also rate limits by ip. */
const TTL_MS = 10 * 60_000;

async function load(): Promise<AnilistYear> {
  const now = Date.now();
  const updates = await fetchListUpdates(now - WINDOW_DAYS * DAY_MS);
  return {
    heatmap: toHeatmap(updates, now),
    recent: updates.length ? toActivity(updates[0]) : null,
  };
}

/** in-memory per isolate. */
export const anilistYear = sharedLoad(TTL_MS, load);
