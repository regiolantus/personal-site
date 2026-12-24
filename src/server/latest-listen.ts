// the last /api/now-playing answer, kept in D1 (migrations/0008) so every worker
// isolate can answer at once, even while listenbrainz is slow or down.
import { env } from "cloudflare:workers";
import type { NowPlayingResponse } from "../types/now-playing";

export interface SavedListen {
  body: NowPlayingResponse;
  /** unix ms the answer was loaded. */
  loadedAt: number;
}

/** a song saved as playing is believed for this long; after that it has likely ended. */
const PLAYING_MS = 10 * 60_000;

/** the saved answer, or null before the first. */
export async function readLatest(): Promise<SavedListen | null> {
  const row = await env.DB.prepare(`SELECT body, loaded_at FROM latest_listen WHERE id = 1`).first<{
    body: string;
    loaded_at: number;
  }>();
  if (!row) return null;
  const body = JSON.parse(row.body) as NowPlayingResponse;
  if (body.track?.nowPlaying && Date.now() - row.loaded_at > PLAYING_MS) {
    body.track.nowPlaying = false;
    body.track.playedAt = new Date(row.loaded_at).toISOString();
  }
  return { body, loadedAt: row.loaded_at };
}

export async function saveLatest(body: NowPlayingResponse): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO latest_listen (id, body, loaded_at, tried_at) VALUES (1, ?1, ?2, ?2)
     ON CONFLICT (id) DO UPDATE SET body = ?1, loaded_at = ?2, tried_at = ?2`
  )
    .bind(JSON.stringify(body), Date.now())
    .run();
}

/**
 * true for the one caller that may refresh the saved answer now. across all
 * isolates, a refresh starts at most every `everyMs`, failed ones included.
 */
export async function claimRefresh(everyMs: number): Promise<boolean> {
  const claimed = await env.DB.prepare(
    `UPDATE latest_listen SET tried_at = ?1 WHERE id = 1 AND tried_at <= ?1 - ?2 RETURNING id`
  )
    .bind(Date.now(), everyMs)
    .first();
  return claimed !== null;
}
