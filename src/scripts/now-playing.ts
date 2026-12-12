// fills the NowPlaying card from /api/now-playing and plays its preview clip.
// refreshes every minute while the tab is visible and no preview is playing.
import type { NowPlayingResponse, NowPlayingTrack } from "../types/now-playing";

const REFRESH_MS = 60_000;
const PREVIEW_VOLUME = 0.5;

(function () {
  const root = document.getElementById("now-playing");
  if (!root) return;

  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const art = $<HTMLImageElement>("img.np-art");
  const artEmpty = $<HTMLElement>(".np-art-empty");
  const bars = $<HTMLElement>(".np-bars");
  const label = $<HTMLElement>(".np-label");
  const title = $<HTMLAnchorElement>(".np-title");
  const artist = $<HTMLElement>(".np-artist");
  const preview = $<HTMLElement>(".np-preview");
  const play = $<HTMLButtonElement>(".np-play");
  const playIcon = play.querySelector("i")!;
  const progress = $<HTMLElement>(".np-progress-bar");
  const audio = $<HTMLAudioElement>(".np-audio");
  audio.volume = PREVIEW_VOLUME;

  let shown: NowPlayingTrack | null = null;

  function render(t: NowPlayingTrack): void {
    const previous = shown;
    shown = t;
    root!.removeAttribute("aria-busy");

    bars.hidden = !t.nowPlaying;
    label.textContent = t.nowPlaying ? "Listening now" : `Last listened ${timeAgo(t.playedAt)}`;
    title.textContent = t.name;
    if (t.url && /^https?:\/\//.test(t.url)) title.href = t.url;
    else title.removeAttribute("href");
    artist.textContent = t.album ? `${t.artist} · ${t.album}` : t.artist;

    if (t.image) {
      if (art.src !== t.image) art.src = t.image;
      art.alt = t.album ? `${t.album} cover` : "";
    }
    art.hidden = !t.image;
    artEmpty.hidden = !!t.image;

    preview.hidden = !t.preview;
    if (!t.preview) {
      audio.removeAttribute("src");
    } else if (t.preview.deezerId !== previous?.preview?.deezerId) {
      // stable url: the server redirects it to a fresh, short-lived clip url.
      audio.src = `/api/preview?id=${t.preview.deezerId}`;
      progress.style.width = "0";
      setPlaying(false);
    }
  }

  async function load(): Promise<void> {
    // never swap the song out from under a playing preview.
    if (document.hidden || !audio.paused) return;
    try {
      const res = await fetch("/api/now-playing");
      const data = (await res.json()) as NowPlayingResponse;
      if (!res.ok || !data.track) throw new Error(data.error ?? "no track");
      render(data.track);
    } catch {
      // keep the last good card; with none yet, drop the placeholder.
      if (!shown) root!.remove();
    }
  }

  function setPlaying(playing: boolean): void {
    playIcon.className = playing ? "fa-solid fa-pause" : "fa-solid fa-play";
    play.setAttribute("aria-label", playing ? "Pause preview" : "Play 30s preview");
  }

  play.addEventListener("click", () => {
    if (audio.paused) {
      audio.play().catch(() => (preview.hidden = true));
    } else {
      audio.pause();
    }
  });
  audio.addEventListener("play", () => setPlaying(true));
  audio.addEventListener("pause", () => setPlaying(false));
  audio.addEventListener("ended", () => {
    audio.currentTime = 0;
    progress.style.width = "0";
    setPlaying(false);
    load();
  });
  audio.addEventListener("timeupdate", () => {
    if (audio.duration) progress.style.width = `${(audio.currentTime / audio.duration) * 100}%`;
  });
  audio.addEventListener("error", () => {
    if (audio.getAttribute("src")) preview.hidden = true;
  });

  document.addEventListener("visibilitychange", () => load());
  setInterval(load, REFRESH_MS);
  load();
})();

/** "just now", "5 min ago", "3 hr ago", "yesterday", "4 days ago". */
function timeAgo(iso: string | null): string {
  if (!iso) return "recently";
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (!(minutes >= 1)) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
