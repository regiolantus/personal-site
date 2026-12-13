// the latest anilist update card (src/scripts/anilist-recent.ts) on the rendered
// AnilistRecent component.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnilistActivity } from "../../src/types/anilist";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";
import { $, mountFixture, runScript } from "./dom";

const ENDPOINT = "/api/anilist-recent";

const activity: AnilistActivity = {
  action: "Watched episodes 1–2",
  createdAt: "2026-12-04T01:30:41.000Z",
  title: "Girls' Last Tour",
  details: "TV · 12 episodes",
  url: "https://anilist.co/anime/99420",
  image: "https://s4.anilist.co/cover.png",
};

let net: FetchMock;
beforeEach(() => {
  net = mockFetch();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-12T20:00:00Z") });
});

async function start(answer: Response): Promise<void> {
  net.on((u) => u.pathname === ENDPOINT, answer);
  mountFixture("anilist-recent");
  await runScript(() => import("../../src/scripts/anilist-recent"));
}

const card = () => document.getElementById("anilist-recent");

describe("the anilist card", () => {
  it("shows the latest update with its cover", async () => {
    await start(json({ activity }));
    const root = card()!;
    expect(root.hasAttribute("aria-busy")).toBe(false);
    expect($(".ac-status", root).textContent).toBe("Watched episodes 1–2 · 9 days ago");
    const title = $<HTMLAnchorElement>(".ac-title", root);
    expect(title.textContent).toBe("Girls' Last Tour");
    expect(title.href).toBe("https://anilist.co/anime/99420");
    expect($(".ac-details", root).textContent).toBe("TV · 12 episodes");
    expect($(".ac-spine", root).textContent).toBe("TV");
    const cover = $<HTMLImageElement>("img.ac-cover", root);
    expect(cover.hidden).toBe(false);
    expect(cover.src).toBe("https://s4.anilist.co/cover.png");
    expect(cover.alt).toBe("Girls' Last Tour cover");
    expect($(".ac-cover-empty", root).hidden).toBe(true);
    expect(root.style.getPropertyValue("--ac-cover")).toBe('url("https://s4.anilist.co/cover.png")');
  });

  it("keeps the placeholder art, an unlinked title and no details line when anilist has none", async () => {
    await start(json({ activity: { ...activity, url: null, image: null, details: "" } }));
    const root = card()!;
    expect($(".ac-title", root).hasAttribute("href")).toBe(false);
    expect($(".ac-details", root).hidden).toBe(true);
    expect($(".ac-spine", root).textContent).toBe("");
    expect($("img.ac-cover", root).hidden).toBe(true);
    expect($(".ac-cover-empty", root).hidden).toBe(false);
    expect(root.style.getPropertyValue("--ac-cover")).toBe("none");
  });

  it("never links a title to anything but https", async () => {
    await start(json({ activity: { ...activity, url: "javascript:alert(1)" } }));
    expect($(".ac-title", card()!).hasAttribute("href")).toBe(false);
  });

  it("removes itself when there was no update this year", async () => {
    await start(json({ activity: null }));
    expect(card()).toBeNull();
  });

  it("removes itself when the api fails", async () => {
    await start(json({ activity: null, error: "Could not load anime" }, 502));
    expect(card()).toBeNull();
  });
});
