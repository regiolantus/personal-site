// fills the AnilistRecent card from /api/anilist-recent, once per page load.
import type { AnilistActivity, AnilistRecentResponse } from "../types/anilist";
import { timeAgo } from "./time-ago";

(function () {
  const root = document.getElementById("anilist-recent");
  if (!root) return;

  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const cover = $<HTMLImageElement>("img.ac-cover");
  const coverEmpty = $<HTMLElement>(".ac-cover-empty");
  const status = $<HTMLElement>(".ac-status");
  const title = $<HTMLAnchorElement>(".ac-title");
  const details = $<HTMLElement>(".ac-details");
  const spine = $<HTMLElement>(".ac-spine");

  function render(a: AnilistActivity): void {
    status.textContent = `${a.action} · ${timeAgo(a.createdAt)}`;
    title.textContent = a.title;
    if (a.url && /^https:\/\//.test(a.url)) title.href = a.url;
    else title.removeAttribute("href");
    details.textContent = a.details;
    details.hidden = !a.details;
    // the format alone ("TV", "Manga") runs down the case's spine.
    spine.textContent = a.details.split(" · ")[0];

    if (a.image) {
      cover.src = a.image;
      cover.alt = `${a.title} cover`;
    }
    cover.hidden = !a.image;
    coverEmpty.hidden = !!a.image;
    // the blurred cover behind the card (src/styles/anilist-recent.css).
    root!.style.setProperty("--ac-cover", a.image ? `url(${JSON.stringify(a.image)})` : "none");
    root!.removeAttribute("aria-busy");
  }

  fetch("/api/anilist-recent")
    .then(async (res) => {
      const data = (await res.json()) as AnilistRecentResponse;
      if (!res.ok || !data.activity) throw new Error(data.error ?? "no activity");
      render(data.activity);
    })
    .catch(() => root.remove());
})();
