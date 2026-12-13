// deezer client (src/server/deezer.ts): search matching, track lookup, and
// deezer's habit of reporting errors with status 200.
import { beforeEach, describe, expect, it } from "vitest";
import { findTrack, getTrack } from "../../src/server/deezer";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";

const SEARCH = "https://api.deezer.com/search";
const TRACK = "https://api.deezer.com/track/";

let net: FetchMock;
beforeEach(() => {
  net = mockFetch();
});

function track(id: number, title: string, artist: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    title,
    title_short: title,
    link: `https://www.deezer.com/track/${id}`,
    preview: `https://cdnt-preview.dzcdn.net/${id}.mp3?hdnea=exp=1`,
    artist: { name: artist },
    album: { cover_medium: `https://cdn-images.dzcdn.net/${id}/250x250.jpg` },
    ...extra,
  };
}

describe("findTrack", () => {
  it("searches for artist and title, limited to 10 results", async () => {
    net.on(SEARCH, { data: [] });
    await findTrack("Radiohead", "Reckoner");
    const url = new URL(net.requests[0].url);
    expect(url.origin + url.pathname).toBe(SEARCH);
    expect(url.searchParams.get("q")).toBe("Radiohead Reckoner");
    expect(url.searchParams.get("limit")).toBe("10");
  });

  it("strips feat., live and remaster suffixes from the query", async () => {
    net.on(SEARCH, { data: [] });
    await findTrack("Daft Punk", "Get Lucky (feat. Pharrell Williams) [Radio Edit] - Remastered 2013");
    expect(new URL(net.requests[0].url).searchParams.get("q")).toBe("Daft Punk Get Lucky");
  });

  it("returns the exact title match with id, link and cover", async () => {
    net.on(SEARCH, {
      data: [track(1, "Reckoner (Live)", "Radiohead"), track(2, "Reckoner", "Radiohead")],
    });
    expect(await findTrack("Radiohead", "Reckoner")).toEqual({
      id: 1,
      link: "https://www.deezer.com/track/1",
      cover: "https://cdn-images.dzcdn.net/1/250x250.jpg",
    });
  });

  it("prefers an exact title over a prefix match later in the list", async () => {
    net.on(SEARCH, {
      data: [track(1, "Reckoner Extended Mix", "Radiohead"), track(2, "Reckoner", "Radiohead")],
    });
    expect((await findTrack("Radiohead", "Reckoner"))?.id).toBe(2);
  });

  it("falls back to a title that starts with the wanted one", async () => {
    net.on(SEARCH, { data: [track(3, "Bohemian Rhapsody Remastered", "Queen")] });
    expect((await findTrack("Queen", "Bohemian Rhapsody"))?.id).toBe(3);
  });

  it("ignores case, accents, punctuation and & vs and", async () => {
    net.on(SEARCH, { data: [track(4, "Café Del Mar!", "Simon and Garfunkel")] });
    expect((await findTrack("Simon & Garfunkel", "cafe del mar"))?.id).toBe(4);
  });

  it("matches non-latin titles", async () => {
    net.on(SEARCH, { data: [track(5, "夜に駆ける", "YOASOBI")] });
    expect((await findTrack("YOASOBI", "夜に駆ける"))?.id).toBe(5);
  });

  it("lets either artist name contain the other", async () => {
    net.on(SEARCH, { data: [track(6, "Under Pressure", "Queen")] });
    expect((await findTrack("Queen & David Bowie", "Under Pressure"))?.id).toBe(6);
  });

  it("uses title_short when the full title carries extras", async () => {
    net.on(SEARCH, {
      data: [track(7, "Song (Deluxe Edition Bonus)", "Band", { title_short: "Song" })],
    });
    expect((await findTrack("Band", "Song"))?.id).toBe(7);
  });

  it("returns null for the right title by another artist", async () => {
    net.on(SEARCH, { data: [track(8, "Hurt", "Johnny Cash")] });
    expect(await findTrack("Nine Inch Nails", "Hurt")).toBeNull();
  });

  it("returns null for another song by the right artist", async () => {
    net.on(SEARCH, { data: [track(9, "Karma Police", "Radiohead")] });
    expect(await findTrack("Radiohead", "Reckoner")).toBeNull();
  });

  it("skips tracks without a preview", async () => {
    net.on(SEARCH, {
      data: [track(10, "Reckoner", "Radiohead", { preview: "" }), track(11, "Reckoner", "Radiohead")],
    });
    expect((await findTrack("Radiohead", "Reckoner"))?.id).toBe(11);
  });

  it("gives a null cover when the album has none", async () => {
    net.on(SEARCH, { data: [track(12, "Song", "Band", { album: {} })] });
    expect((await findTrack("Band", "Song"))?.cover).toBeNull();
  });

  it("returns null for empty or missing results", async () => {
    net.on(SEARCH, {});
    expect(await findTrack("Nobody", "Nothing")).toBeNull();
  });

  it("never matches empty strings to everything", async () => {
    net.on(SEARCH, { data: [track(13, "Anything", "Anyone")] });
    expect(await findTrack("!!!", "???")).toBeNull();
  });

  it("throws on an http error", async () => {
    net.on(SEARCH, new Response("busy", { status: 503 }));
    await expect(findTrack("a", "b")).rejects.toThrow("deezer error 503");
  });

  it("throws on an error object sent with status 200", async () => {
    net.on(SEARCH, { error: { type: "Exception", message: "Quota limit exceeded", code: 4 } });
    await expect(findTrack("a", "b")).rejects.toThrow("deezer error 4: Quota limit exceeded");
  });
});

describe("getTrack", () => {
  it("returns the match with its fresh preview url", async () => {
    net.on(`${TRACK}3135556`, track(3135556, "Harder, Better, Faster, Stronger", "Daft Punk"));
    expect(await getTrack(3135556)).toEqual({
      id: 3135556,
      link: "https://www.deezer.com/track/3135556",
      cover: "https://cdn-images.dzcdn.net/3135556/250x250.jpg",
      preview: "https://cdnt-preview.dzcdn.net/3135556.mp3?hdnea=exp=1",
    });
  });

  it("returns null for deezer's not-found error (code 800)", async () => {
    net.on(TRACK, { error: { type: "DataException", message: "no data", code: 800 } });
    expect(await getTrack(1)).toBeNull();
  });

  it("returns null for a track without a preview", async () => {
    net.on(TRACK, track(2, "x", "y", { preview: "" }));
    expect(await getTrack(2)).toBeNull();
  });

  it("throws on other deezer errors", async () => {
    net.on(TRACK, { error: { type: "Exception", message: "Quota", code: 4 } });
    await expect(getTrack(3)).rejects.toThrow("deezer error 4");
  });

  it("throws on network failure", async () => {
    net.on(TRACK, () => {
      throw new TypeError("fetch failed");
    });
    await expect(getTrack(4)).rejects.toThrow("fetch failed");
  });

  it("throws on an http error", async () => {
    net.on(TRACK, json({}, 500));
    await expect(getTrack(5)).rejects.toThrow("deezer error 500");
  });
});
