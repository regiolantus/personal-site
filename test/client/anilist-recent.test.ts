// the latest anilist update card (src/scripts/anilist-recent.ts) on the rendered
// AnilistRecent component. the browser asks anilist itself; anilist's answers
// are faked here.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { API, page, raw } from "../helpers/anilist";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";
import { $, mountFixture, runScript } from "./dom";

let net: FetchMock;
beforeEach(() => {
  net = mockFetch();
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-12T20:00:00Z") });
});

async function start(answer: Response): Promise<void> {
  net.on(API, answer);
  mountFixture("anilist-recent");
  await runScript(() => import("../../src/scripts/anilist-recent"));
}

const card = () => document.getElementById("anilist-recent");

describe("the anilist card", () => {
  it("shows the latest update with its cover", async () => {
    await start(json(page([raw(), raw({ at: "2026-11-28T18:00:00Z", english: "Older" })])));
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
    await start(json(page([raw({ url: null, image: null, format: null, episodes: null })])));
    const root = card()!;
    expect($(".ac-title", root).hasAttribute("href")).toBe(false);
    expect($(".ac-details", root).hidden).toBe(true);
    expect($(".ac-spine", root).textContent).toBe("");
    expect($("img.ac-cover", root).hidden).toBe(true);
    expect($(".ac-cover-empty", root).hidden).toBe(false);
    expect(root.style.getPropertyValue("--ac-cover")).toBe("none");
  });

  it("never links a title to anything but https", async () => {
    await start(json(page([raw({ url: "javascript:alert(1)" })])));
    expect($(".ac-title", card()!).hasAttribute("href")).toBe(false);
  });

  it("removes itself when there was no update this year", async () => {
    await start(json(page([])));
    expect(card()).toBeNull();
  });

  it("removes itself when anilist refuses", async () => {
    await start(json({ data: null, errors: [{ message: "You have been manually blocked.", status: 403 }] }, 403));
    expect(card()).toBeNull();
  });

  it("removes itself when anilist cannot be reached", async () => {
    net.on(API, () => {
      throw new TypeError("Failed to fetch");
    });
    mountFixture("anilist-recent");
    await runScript(() => import("../../src/scripts/anilist-recent"));
    expect(card()).toBeNull();
  });
});

describe("the anilist heatmap and card together", () => {
  it("share one load of anilist", async () => {
    net.on(API, json(page([raw(), raw({ at: "2026-11-28T18:00:00Z", progress: "2 - 23" })])));
    mountFixture("anilist-heatmap", "anilist-recent");
    await runScript(async () => {
      await import("../../src/scripts/heatmap");
      await import("../../src/scripts/anilist-recent");
    });
    const heatmap = document.querySelector<HTMLElement>("[data-heatmap='anilist']")!;
    expect($(".hm-total", heatmap).textContent).toBe("24 episodes in the last year");
    expect(heatmap.querySelectorAll(".hm-grid .hm-cell")).toHaveLength(365);
    expect($(".ac-title", card()!).textContent).toBe("Girls' Last Tour");
    expect(net.calls(API)).toHaveLength(1);
  });

  it("both go when anilist fails", async () => {
    net.on(API, new Response("", { status: 500 }));
    mountFixture("anilist-heatmap", "anilist-recent");
    await runScript(async () => {
      await import("../../src/scripts/heatmap");
      await import("../../src/scripts/anilist-recent");
    });
    expect(document.querySelector("[data-heatmap='anilist']")).toBeNull();
    expect(card()).toBeNull();
  });
});
