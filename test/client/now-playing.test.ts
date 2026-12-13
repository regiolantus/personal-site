// the now-playing card (src/scripts/now-playing.ts) on the rendered NowPlaying
// component: filling it in, and riding out failed loads. the card used to be
// removed after one failed first load, so a single blip upstream hid it until
// the next page load.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NowPlayingResponse, NowPlayingTrack } from "../../src/types/now-playing";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";
import { $, mountFixture } from "./dom";

const ENDPOINT = "/api/now-playing";
const MINUTE = 60_000;

// the script's timers are faked; fetches and json parsing still need real turns.
// setImmediate, not a real setTimeout: windows rounds those up to about 15 ms.
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
}

const track: NowPlayingTrack = {
  name: "Reckoner",
  artist: "Radiohead",
  album: "In Rainbows",
  url: "https://www.deezer.com/track/77",
  image: "https://cdn-images.dzcdn.net/77.jpg",
  nowPlaying: true,
  playedAt: null,
  preview: { deezerId: 77 },
};

type Answer = NowPlayingResponse | Response | (() => Response);

let net: FetchMock;
/** answers for the next loads, in order; the last one repeats. */
let answers: Answer[];

// each test runs the script afresh; drop the document listeners earlier runs left.
let listeners: [string, EventListenerOrEventListenerObject][] = [];

beforeEach(() => {
  const add = document.addEventListener.bind(document);
  vi.spyOn(document, "addEventListener").mockImplementation((type, listener, options) => {
    if (listener) listeners.push([type, listener]);
    add(type, listener, options);
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  localStorage.clear();
  net = mockFetch();
  answers = [];
  net.on(
    (u) => u.pathname === ENDPOINT,
    () => {
      const next = answers.length > 1 ? answers.shift()! : answers[0];
      if (typeof next === "function") return next();
      return next instanceof Response ? next.clone() : json(next);
    }
  );
});

afterEach(() => {
  for (const [type, listener] of listeners) document.removeEventListener(type, listener);
  listeners = [];
  vi.useRealTimers();
  setHidden(false);
});

async function start(...queue: Answer[]): Promise<void> {
  answers = queue;
  mountFixture("now-playing");
  vi.resetModules();
  await import("../../src/scripts/now-playing");
  await settle();
}

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}

function setHidden(hidden: boolean): void {
  Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
}

const card = () => document.getElementById("now-playing");
const loads = () => net.calls("").filter((r) => new URL(r.url).pathname === ENDPOINT).length;
const label = () => $(".np-label", card()!).textContent;

const down: Answer = json({ track: null, error: "Could not load listens" }, 502);
/** cloudflare's own error page, when the worker fails outright. */
const htmlErrorPage: Answer = new Response("<!DOCTYPE html><title>502 Bad Gateway</title>", {
  status: 502,
  headers: { "Content-Type": "text/html" },
});
const offline: Answer = () => {
  throw new TypeError("Failed to fetch");
};

describe("loading the card", () => {
  it("shows the latest song", async () => {
    await start({ track });
    expect(card()!.hasAttribute("aria-busy")).toBe(false);
    expect(label()).toBe("Listening now");
    expect($(".np-title", card()!).textContent).toBe("Reckoner");
    expect($(".np-artist", card()!).textContent).toBe("Radiohead · In Rainbows");
    expect($<HTMLAudioElement>(".np-audio", card()!).getAttribute("src")).toBe("/api/preview?id=77");
  });

  it("lights the card with the song's cover, and clears it for a song without one", async () => {
    await start({ track }, { track: { ...track, name: "Nude", image: null } });
    expect(card()!.style.getPropertyValue("--np-cover")).toBe('url("https://cdn-images.dzcdn.net/77.jpg")');
    await advance(MINUTE);
    expect(card()!.style.getPropertyValue("--np-cover")).toBe("none");
  });

  it("spins the record only while I'm listening", async () => {
    await start({ track }, { track: { ...track, nowPlaying: false } });
    expect(card()!.hasAttribute("data-live")).toBe(true);
    await advance(MINUTE);
    expect(card()!.hasAttribute("data-live")).toBe(false);
  });

  it("spins the record while the preview plays", async () => {
    await start({ track: { ...track, nowPlaying: false } });
    const audio = $<HTMLAudioElement>(".np-audio", card()!);
    audio.dispatchEvent(new Event("play"));
    expect(card()!.hasAttribute("data-playing")).toBe(true);
    audio.dispatchEvent(new Event("pause"));
    expect(card()!.hasAttribute("data-playing")).toBe(false);
  });

  it("refreshes every minute", async () => {
    await start({ track }, { track: { ...track, name: "Nude" } });
    expect(loads()).toBe(1);
    await advance(MINUTE);
    expect(loads()).toBe(2);
    expect($(".np-title", card()!).textContent).toBe("Nude");
  });

  it("removes the card at once for an account with no listens", async () => {
    await start({ track: null });
    expect(card()).toBeNull();
    await advance(10 * MINUTE);
    expect(loads()).toBe(1);
  });
});

describe("a failed first load", () => {
  it.each([
    ["a 502 from the api", down],
    ["cloudflare's html error page", htmlErrorPage],
    ["a network failure", offline],
  ])("keeps the placeholder after %s and retries in 5 seconds", async (_, failure) => {
    await start(failure, { track });
    expect(card()).not.toBeNull();
    expect(card()!.getAttribute("aria-busy")).toBe("true");
    expect(label()).toBe("Loading last song…");

    await advance(4_999);
    expect(loads()).toBe(1);
    await advance(1);
    expect(loads()).toBe(2);
    expect($(".np-title", card()!).textContent).toBe("Reckoner");
  });

  it("backs off 5, 15 and 60 seconds, then removes the card", async () => {
    await start(down);
    await advance(5_000);
    expect(loads()).toBe(2);
    await advance(14_999);
    expect(loads()).toBe(2);
    await advance(1);
    expect(loads()).toBe(3);
    // the minute refresh lands mid-wait and must not cut the 60 seconds short.
    await advance(59_999);
    expect(loads()).toBe(3);
    expect(card()).not.toBeNull();
    await advance(1);
    expect(loads()).toBe(4);
    expect(card()).toBeNull();
  });

  it("stops every refresh once the card is gone", async () => {
    await start(down);
    await advance(80_000);
    expect(card()).toBeNull();
    await advance(30 * MINUTE);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(loads()).toBe(4);
  });

  it("holds a retry while the tab is hidden, and loads when it comes back", async () => {
    await start(down, { track });
    setHidden(true);
    await advance(5_000);
    expect(loads()).toBe(1);
    await advance(10 * MINUTE);
    expect(loads()).toBe(1);
    expect(card()).not.toBeNull();

    setHidden(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(loads()).toBe(2);
    expect($(".np-title", card()!).textContent).toBe("Reckoner");
  });

  it("loads at once when the tab comes back during a wait", async () => {
    await start(down, { track });
    await advance(2_000);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(loads()).toBe(2);
    expect($(".np-title", card()!).textContent).toBe("Reckoner");
    // the retry it replaced does not fire as well.
    await advance(10_000);
    expect(loads()).toBe(2);
  });

  it("never runs two loads at once", async () => {
    let release!: () => void;
    mountFixture("now-playing");
    net.on(
      (u) => u.pathname === ENDPOINT,
      () => new Promise<Response>((resolve) => (release = () => resolve(json({ track }))))
    );
    vi.resetModules();
    await import("../../src/scripts/now-playing");
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(loads()).toBe(1);
    release();
    await settle();
    expect($(".np-title", card()!).textContent).toBe("Reckoner");
  });
});

describe("after a song is on show", () => {
  it.each([
    ["a 502", down],
    ["an html error page", htmlErrorPage],
    ["a network failure", offline],
  ])("keeps it through %s, waiting for the next minute's refresh", async (_, failure) => {
    await start({ track }, failure);
    await advance(MINUTE);
    expect(loads()).toBe(2);
    expect(card()).not.toBeNull();
    expect($(".np-title", card()!).textContent).toBe("Reckoner");
    // no retries: the card is fine as it is.
    await advance(MINUTE - 1);
    expect(loads()).toBe(2);
    await advance(1);
    expect(loads()).toBe(3);
  });
});
