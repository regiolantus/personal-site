// shapes shared by /api/now-playing and the browser script calling it.

export interface TrackPreview {
  /** deezer track id; play it through /api/preview?id=..., which redirects to a fresh clip. */
  deezerId: number;
}

export interface NowPlayingTrack {
  name: string;
  artist: string;
  /** release name; empty when listenbrainz has none. */
  album: string;
  /** a page for the song (spotify, musicbrainz or deezer), or null. */
  url: string | null;
  /** album art url, or null when none was found. */
  image: string | null;
  /** true while the song is still playing. */
  nowPlaying: boolean;
  /** ISO time the listen started; null while playing. */
  playedAt: string | null;
  /** null when no matching deezer song has a preview. */
  preview: TrackPreview | null;
}

export interface NowPlayingResponse {
  /** null when the account has no listens. */
  track: NowPlayingTrack | null;
  error?: string;
}
