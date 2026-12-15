// the taste comparison on /music (src/scripts/taste-compare.ts) on the rendered
// TasteCompare component, fed faked /api/music-taste and /api/listener-artists answers.
import { beforeEach, describe, expect, it } from "vitest";
import type { ListenerArtistsResponse, ListenerProblem, MusicTasteResponse } from "../../src/types/music-taste";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";
import { $, flush, mountFixture, runScript } from "./dom";

const LISTENER = `${location.origin}/api/listener-artists`;
/** the visitor's side for one username. */
const their = (user: string) => (u: URL) => u.pathname === "/api/listener-artists" && u.searchParams.get("user") === user;

let net: FetchMock;
beforeEach(() => {
  net = mockFetch();
  history.replaceState(null, "", "/music");
});

const mine: MusicTasteResponse = {
  artists: [
    { name: "Polkadot Stingray", listens: 900 },
    { name: "Radiohead", listens: 300 },
    { name: "Zutomayo", listens: 120 },
  ],
};

function theirs(artists: [string, number][], user = "visitor"): ListenerArtistsResponse {
  return { user, artists: artists.map(([name, listens]) => ({ name, listens })) };
}

function problem(user: string, kind: ListenerProblem, status: number): Response {
  return json({ user, artists: [], problem: kind } satisfies ListenerArtistsResponse, status);
}

async function start(url = "/music"): Promise<void> {
  history.replaceState(null, "", url);
  net.on((u) => u.pathname === "/api/music-taste", json(mine));
  mountFixture("taste-compare");
  await runScript(() => import("../../src/scripts/taste-compare"));
}

async function submit(user: string): Promise<void> {
  $<HTMLInputElement>("#taste-user").value = user;
  $<HTMLFormElement>(".taste-form").dispatchEvent(new Event("submit", { cancelable: true }));
  await flush();
}

const status_ = () => $(".taste-status").textContent;
const result = () => $(".taste-result");
const names = (list: string) =>
  [...document.querySelectorAll(`.taste-list[data-list="${list}"] .taste-name`)].map((n) => n.textContent);

describe("taste comparison", () => {
  it("waits for a username", async () => {
    await start();
    expect(net.requests).toHaveLength(0);
    expect(result().hidden).toBe(true);
  });

  it("scores and lists the artists, then puts the username in the url", async () => {
    await start();
    net.on(their("some one"), json(theirs([["Taylor Swift", 500], ["radiohead", 40]])));
    await submit("  some one ");

    expect(net.calls(LISTENER)[0].url).toBe(`${LISTENER}?user=some+one`);
    expect(result().hidden).toBe(false);
    expect($(".taste-percent").textContent).toMatch(/^\d+%$/);
    expect($(".taste-label").textContent).toBe("Aux privileges granted");
    expect($(".taste-summary").textContent).toBe("1 artist in common between some one and me, out of 2 of theirs and 3 of mine.");
    expect($<HTMLAnchorElement>(".taste-summary a").href).toBe("https://listenbrainz.org/user/some%20one");
    expect(names("shared")).toEqual(["Radiohead"]);
    expect(names("mine")).toEqual(["Polkadot Stingray", "Zutomayo"]);
    expect(names("theirs")).toEqual(["Taylor Swift"]);
    expect(new URL(location.href).searchParams.get("compare")).toBe("some one");
    expect($<HTMLAnchorElement>(".taste-link").href).toBe(location.href);
    expect(status_()).toBe("");
    expect(document.querySelector("[data-taste-compare]")!.hasAttribute("aria-busy")).toBe(false);
  });

  it("runs the comparison named in the url on load", async () => {
    net.on(their("visitor"), json(theirs([["Radiohead", 10]])));
    await start("/music?compare=visitor");
    expect($<HTMLInputElement>("#taste-user").value).toBe("visitor");
    expect(result().hidden).toBe(false);
    expect(names("shared")).toEqual(["Radiohead"]);
  });

  it("hides a list with nothing in it", async () => {
    await start();
    net.on(their("twin"), json(theirs(mine.artists.map((a) => [a.name, a.listens]))));
    await submit("twin");
    expect($(".taste-percent").textContent).toBe("100%");
    expect($(".taste-label").textContent).toBe("One shared brain cell (musical)");
    expect($<HTMLElement>('.taste-list[data-list="mine"]').hidden).toBe(true);
    expect($<HTMLElement>('.taste-list[data-list="theirs"]').hidden).toBe(true);
  });

  it.each<[ListenerProblem, number, string]>([
    ["not-found", 404, "There's no ListenBrainz user called ghost."],
    ["no-stats", 200, "ListenBrainz hasn't worked out ghost's stats yet. They update daily."],
    ["no-listens", 200, "ghost has no listens on ListenBrainz yet."],
    ["rate-limited", 503, "Lots of comparisons right now, and ListenBrainz asks us to take it slow. Try again in a minute."],
    ["blocked", 502, "ListenBrainz is turning requests away right now. Try again later."],
    ["failed", 502, "ListenBrainz isn't answering right now. Try again in a bit."],
    ["bad-name", 400, "That doesn't look like a ListenBrainz username."],
  ])("explains %s", async (kind, status, words) => {
    await start();
    net.on(their("ghost"), problem("ghost", kind, status));
    await submit("ghost");
    expect(status_()).toBe(words);
    expect(result().hidden).toBe(true);
  });

  it("explains when the site can't be reached", async () => {
    await start();
    net.on(their("x"), () => Promise.reject(new TypeError("Failed to fetch")));
    await submit("x");
    expect(status_()).toBe("ListenBrainz isn't answering right now. Try again in a bit.");
  });

  it("explains when my own listens fail, and asks for them again next time", async () => {
    await start();
    net.on((u) => u.pathname === "/api/music-taste", json({ artists: [], error: "Could not load listens" }, 500));
    net.on(their("visitor"), json(theirs([["Radiohead", 10]])));
    await submit("visitor");
    expect(status_()).toBe("My own listens didn't load. Try again in a bit.");

    net.on((u) => u.pathname === "/api/music-taste", json(mine));
    await submit("visitor");
    expect(result().hidden).toBe(false);
    expect(net.calls(location.origin + "/api/music-taste")).toHaveLength(2);
  });

  it("asks for my artists only once", async () => {
    await start();
    net.on(their("a"), json(theirs([["Radiohead", 10]], "a")));
    net.on(their("b"), json(theirs([["Zutomayo", 10]], "b")));
    await submit("a");
    await submit("b");
    expect(net.calls(location.origin + "/api/music-taste")).toHaveLength(1);
    expect(names("shared")).toEqual(["Zutomayo"]);
  });

  it("turns away a name too long to be a username, without asking listenbrainz", async () => {
    await start();
    await submit("x".repeat(65));
    expect(status_()).toBe("That's longer than any ListenBrainz username.");
    expect(net.calls(LISTENER)).toHaveLength(0);
  });
});
