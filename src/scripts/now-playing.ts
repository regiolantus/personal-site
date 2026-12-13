// fills the NowPlaying card from /api/now-playing and plays its preview clip.
// refreshes every minute while the tab is visible and no preview is playing.
import type { NowPlayingResponse, NowPlayingTrack } from "../types/now-playing";
import { timeAgo } from "./time-ago";

const REFRESH_MS = 60_000;
/** waits before retrying a card that has not loaded yet; it is removed once these run out. */
export const RETRY_MS = [5_000, 15_000, 60_000];
const PREVIEW_VOLUME = 0.05;
/** localStorage key for the visitor's chosen volume (0 to 1) and mute. */
const VOLUME_KEY = "np-volume";
const MUTED_KEY = "np-muted";
/** seconds an arrow key moves the seek bar. */
const SEEK_KEYS: Record<string, number> = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 };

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
  const seek = $<HTMLInputElement>(".np-seek");
  const audio = $<HTMLAudioElement>(".np-audio");
  const mute = $<HTMLButtonElement>(".np-mute");
  const muteIcon = mute.querySelector("i")!;
  const slider = $<HTMLInputElement>(".np-volume-slider");

  audio.volume = storedVolume();
  audio.muted = readStorage(MUTED_KEY) === "1";
  showVolume();

  let shown: NowPlayingTrack | null = null;

  function render(t: NowPlayingTrack): void {
    const previous = shown;
    shown = t;
    root!.removeAttribute("aria-busy");

    bars.hidden = !t.nowPlaying;
    // spins the record (src/styles/now-playing.css).
    root!.toggleAttribute("data-live", t.nowPlaying);
    label.textContent = t.nowPlaying ? "Listening now" : `Last listened ${timeAgo(t.playedAt)}`;
    title.textContent = t.name;
    if (t.url && /^https?:\/\//.test(t.url)) title.href = t.url;
    else title.removeAttribute("href");
    artist.textContent = t.album ? `${t.artist} · ${t.album}` : t.artist;

    if (t.image) {
      if (art.src !== t.image) art.src = t.image;
      art.alt = t.album ? `${t.album} cover` : "";
    }
    // the blurred cover behind the card (src/styles/now-playing.css).
    root!.style.setProperty("--np-cover", t.image ? `url(${JSON.stringify(t.image)})` : "none");
    art.hidden = !t.image;
    artEmpty.hidden = !!t.image;

    preview.hidden = !t.preview;
    if (!t.preview) {
      audio.removeAttribute("src");
    } else if (t.preview.deezerId !== previous?.preview?.deezerId) {
      // stable url: the server redirects it to a fresh, short-lived clip url.
      audio.src = `/api/preview?id=${t.preview.deezerId}`;
      pendingSeek = null;
      showProgress(0);
      setPlaying(false);
    }
  }

  let loading = false;
  /** failed loads before the first song showed; they stop counting once one shows. */
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;

  async function load(): Promise<void> {
    // never swap the song out from under a playing preview.
    if (loading || document.hidden || !audio.paused) return;
    clearTimeout(retry);
    retry = undefined;
    loading = true;
    try {
      const res = await fetch("/api/now-playing");
      const data = (await res.json()) as NowPlayingResponse;
      if (!res.ok) throw new Error(data.error ?? `status ${res.status}`);
      // the account has no listens: nothing to show, and nothing to retry.
      if (!data.track) {
        if (!shown) stop();
        return;
      }
      render(data.track);
    } catch {
      // keep the last good card. with none yet, keep the placeholder and retry
      // a few times: one blip must not hide the card until the next page load.
      if (!shown) retryLater();
    } finally {
      loading = false;
    }
  }

  function retryLater(): void {
    if (failures >= RETRY_MS.length) return stop();
    retry = setTimeout(() => {
      retry = undefined;
      load();
    }, RETRY_MS[failures++]);
  }

  /** drops the card for good, and with it the refreshes. */
  function stop(): void {
    clearInterval(refresh);
    clearTimeout(retry);
    document.removeEventListener("visibilitychange", onVisible);
    root!.remove();
  }

  function setPlaying(playing: boolean): void {
    playIcon.className = playing ? "fa-solid fa-pause" : "fa-solid fa-play";
    play.setAttribute("aria-label", playing ? "Pause preview" : "Play 30s preview");
    root!.toggleAttribute("data-playing", playing);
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
    showProgress(0);
    setPlaying(false);
    load();
  });
  audio.addEventListener("timeupdate", () => {
    // leave the thumb where the visitor is dragging it.
    if (!dragging) showProgress(audio.currentTime);
  });

  // seeking. with preload="none" the clip's length is unknown until it first
  // loads, so a seek before then is held and applied once metadata arrives;
  // the bar assumes deezer's 30 seconds meanwhile.
  let dragging = false;
  let pendingSeek: number | null = null;

  function clipLength(): number {
    return Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 30;
  }

  function showProgress(time: number): void {
    const length = clipLength();
    seek.max = String(length);
    seek.value = String(time);
    seek.style.setProperty("--fill", `${(Math.min(time, length) / length) * 100}%`);
    // a 29.99s clip reads as 0:30, not 0:29.
    seek.setAttribute("aria-valuetext", `${clock(time)} of ${clock(Math.round(length))}`);
  }

  function seekTo(time: number): void {
    showProgress(time);
    if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) audio.currentTime = time;
    else pendingSeek = time;
  }

  seek.addEventListener("pointerdown", () => (dragging = true));
  seek.addEventListener("input", () => seekTo(Number(seek.value)));
  // step="any" leaves arrow keys moving a fraction of a second; jump 5s instead.
  seek.addEventListener("keydown", (e) => {
    const delta = SEEK_KEYS[e.key];
    if (delta === undefined) return;
    e.preventDefault();
    seekTo(Math.max(0, Math.min(Number(seek.value) + delta, clipLength())));
  });
  seek.addEventListener("change", () => (dragging = false));
  // pointerup also covers a press that never moved the thumb.
  seek.addEventListener("pointerup", () => (dragging = false));
  audio.addEventListener("loadedmetadata", () => {
    if (pendingSeek !== null) audio.currentTime = Math.min(pendingSeek, audio.duration);
    pendingSeek = null;
    showProgress(audio.currentTime);
  });
  audio.addEventListener("error", () => {
    if (audio.getAttribute("src")) preview.hidden = true;
  });

  /** slider shows 0 while muted, so the icon and the bar never disagree. */
  function showVolume(): void {
    const silent = audio.muted || audio.volume === 0;
    const level = silent ? 0 : Math.round(audio.volume * 100);
    slider.value = String(level);
    slider.style.setProperty("--fill", `${level}%`);
    slider.setAttribute("aria-valuetext", silent ? "Muted" : `${level}%`);
    muteIcon.className = silent
      ? "fa-solid fa-volume-xmark"
      : audio.volume < 0.5
        ? "fa-solid fa-volume-low"
        : "fa-solid fa-volume-high";
    mute.setAttribute("aria-pressed", String(silent));
  }

  slider.addEventListener("input", () => {
    audio.volume = Number(slider.value) / 100;
    audio.muted = audio.volume === 0;
  });
  mute.addEventListener("click", () => {
    if (audio.muted || audio.volume === 0) {
      // unmuting from a slider dragged to 0 needs somewhere audible to land.
      if (audio.volume === 0) audio.volume = PREVIEW_VOLUME;
      audio.muted = false;
    } else {
      audio.muted = true;
    }
  });
  audio.addEventListener("volumechange", () => {
    showVolume();
    writeStorage(VOLUME_KEY, String(audio.volume));
    writeStorage(MUTED_KEY, audio.muted ? "1" : "0");
  });

  const onVisible = () => load();
  document.addEventListener("visibilitychange", onVisible);
  // a pending retry already has its time; the minute refresh would only cut it short.
  const refresh = setInterval(() => retry === undefined && load(), REFRESH_MS);
  load();
})();

function storedVolume(): number {
  const v = Number(readStorage(VOLUME_KEY) ?? NaN);
  return v >= 0 && v <= 1 ? v : PREVIEW_VOLUME;
}

// storage throws when blocked (some private modes, disabled cookies): volume then lasts the visit.
function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

/** seconds as m:ss. */
function clock(seconds: number): string {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

