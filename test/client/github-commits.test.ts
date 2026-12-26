// the projects behind each day of the "Code I pushed" card (src/scripts/github-commits.ts).
import { beforeEach, describe, expect, it } from "vitest";
import { fetchCommits, toProjects, type Commit } from "../../src/scripts/github-commits";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";

const DAY = "2026-12-23";
const on = (repo: string, ...messages: string[]): Commit[] => messages.map((message) => ({ date: DAY, repo, message }));
const items = (...commits: Commit[][]) => toProjects(commits.flat()).get(DAY)?.items;

describe("toProjects", () => {
  it("lists the busiest project first, with one change each", () => {
    expect(items(on("bot", "add captions"), on("site", "fix a typo in the footer", "add an rss feed"))).toEqual([
      { title: "site", note: ["add an rss feed"] },
      { title: "bot", note: ["add captions"] },
    ]);
  });

  it("puts a project that only had its readme updated last", () => {
    expect(items(on("profile", "Update README.md", "Initial commit"), on("site", "add photos"))?.map((i) => i.title)).toEqual(["site", "profile"]);
  });

  it("says more about a day spent on one project: new things, then the longest", () => {
    const messages = ["fix it", "Update README.md", "make the gallery much faster", "add photos", "tidy up styles"];
    expect(items(on("site", ...messages))).toEqual([
      { title: "site", note: ["add photos", "make the gallery much faster", "tidy up styles"] },
    ]);
  });

  it("skips merges and first commits, and a project with nothing else", () => {
    expect(items(on("site", "Merge pull request #5 from x/y", "merge resolution", "Initial commit", "init commit"))).toBeUndefined();
    expect(items(on("site", "Merge branch 'main'", "Update README.md", "Update README.md"))).toEqual([
      { title: "site", note: ["Update README.md"] },
    ]);
  });

  it("drops the pull request number of a squashed commit", () => {
    expect(items(on("site", "describe kanji shades (#33)"))).toEqual([{ title: "site", note: ["describe kanji shades"] }]);
  });

  it("leaves commits copied into a split-out repo to the one they came from", () => {
    expect(items(on("addon", "add heatmap"), on("site", "add heatmap", "add photos"))).toEqual([
      { title: "site", note: ["add heatmap", "add photos"] },
    ]);
  });
});

describe("fetchCommits", () => {
  const raw = (owner = "regiolantus", message = "add photos") => ({
    commit: { message, author: { date: "2026-12-23T23:59:00.000-05:00" } },
    repository: { name: "site", owner: { login: owner } },
  });
  let net: FetchMock;
  beforeEach(() => {
    net = mockFetch();
  });
  const serve = (answer: (page: number) => Response) =>
    net.on((u) => u.hostname === "api.github.com", (req: Request) => answer(Number(new URL(req.url).searchParams.get("page"))));

  it("keeps the day it was written on, the first line, and only my repos", async () => {
    serve(() => json({ items: [raw("regiolantus", "add photos\n\ndetails"), raw("someone-else"), null, { commit: {} }] }));
    expect(await fetchCommits()).toEqual([{ date: "2026-12-23", repo: "site", message: "add photos" }]);
    const q = new URL(net.requests[0].url).searchParams.get("q");
    expect(q).toMatch(/^author:regiolantus user:regiolantus author-date:>=\d{4}-\d{2}-\d{2}$/);
  });

  it("reads on while pages are full, and keeps what it has when one fails", async () => {
    serve((page) => (page < 3 ? json({ items: Array(100).fill(raw()) }) : json({}, 403)));
    expect(await fetchCommits()).toHaveLength(200);
    expect(net.requests).toHaveLength(3);
  });

  it("rejects when the first page fails", async () => {
    serve(() => json({}, 403));
    await expect(fetchCommits()).rejects.toThrow("github commits error 403");
  });
});
