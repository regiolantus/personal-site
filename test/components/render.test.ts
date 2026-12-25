// the markup each browser script is written against, rendered from the real
// components. a change to a component fails here until the fixtures are
// refreshed with `npm test -- -u`, so the client tests never drift from it.
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { describe, expect, it } from "vitest";
import AnilistActivity from "../../src/components/AnilistActivity.astro";
import AnilistRecent from "../../src/components/AnilistRecent.astro";
import AnkiActivity from "../../src/components/AnkiActivity.astro";
import Comments from "../../src/components/Comments.astro";
import GithubActivity from "../../src/components/GithubActivity.astro";
import ListeningHours from "../../src/components/ListeningHours.astro";
import MusicStats from "../../src/components/MusicStats.astro";
import StudyStats from "../../src/components/StudyStats.astro";
import TasteCompare from "../../src/components/TasteCompare.astro";
import GuitarCover from "../../src/components/GuitarCover.astro";
import NowPlaying from "../../src/components/NowPlaying.astro";
import Default from "../../src/layouts/Default.astro";

type Component = Parameters<AstroContainer["renderToString"]>[0];

/** drops script tags: the tests load the bundled scripts themselves. */
function markup(html: string): string {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "").trim() + "\n";
}

async function render(component: Component, path = "/", props: Record<string, unknown> = {}) {
  // the layout makes absolute links from it
  const container = await AstroContainer.create({ astroConfig: { site: "https://site.test" } });
  return container.renderToString(component, { request: new Request(`https://site.test${path}`), props });
}

describe("the redirect from the old address", () => {
  /** runs the page's first script at `url`; returns where it sent the visitor, if anywhere. */
  async function visit(url: string): Promise<string | null> {
    const html = await render(Default, "/about", { title: "About" });
    const script = /<script\b[^>]*>([\s\S]*?)<\/script>/.exec(html)![1];
    let sentTo: string | null = null;
    const { hostname, pathname, search, hash } = new URL(url);
    const location = { hostname, pathname, search, hash, replace: (to: string) => (sentTo = to) };
    new Function("location", script)(location);
    return sentTo;
  }

  it.each([
    ["/", "/"],
    ["/ramblings/jobful#comments", "/ramblings/jobful#comments"],
    ["/music?compare=someone", "/music?compare=someone"],
  ])("keeps the page: %s", async (from, to) => {
    expect(await visit(`https://site.regiolantus.workers.dev${from}`)).toBe(`https://regiolantus.com${to}`);
  });

  it.each(["https://regiolantus.com/about", "http://localhost:4321/about"])("leaves %s alone", async (url) => {
    expect(await visit(url)).toBeNull();
  });
});

describe("Comments", () => {
  it("matches the client fixture", async () => {
    await expect(markup(await render(Comments, "/about"))).toMatchFileSnapshot("../client/fixtures/comments.html");
  });

  it("with private messages matches its client fixture", async () => {
    await expect(markup(await render(Comments, "/messages", { privateMessages: true }))).toMatchFileSnapshot(
      "../client/fixtures/comments-private.html"
    );
  });

  it("offers no private choice unless asked to", async () => {
    const html = await render(Comments, "/about");
    expect(html).not.toContain('name="visibility"');
    expect(html).not.toContain('name="contact"');
  });

  it("offers public first and checked, private second", async () => {
    const html = await render(Comments, "/messages", { privateMessages: true });
    expect(html).toMatch(/value="public" checked[\s\S]*value="private"/);
    expect(html).toMatch(/name="contact"[^>]*maxlength="200"/);
  });

  it.each([
    ["/about", "/about"],
    ["/about/", "/about"],
    ["/about.html", "/about"],
    ["/", "/"],
    ["/messages", "/messages"],
  ])("keys comments on %s by %s", async (path, page) => {
    const html = await render(Comments, path);
    expect(html).toContain(`data-page="${page}"`);
  });

  it("says comments go to discord only where they do", async () => {
    expect(await render(Comments, "/about")).not.toContain("Discord server");
    expect(await render(Comments, "/ramblings/jobful", { discordThread: true })).toContain("Discord server");
  });

  it("loads the turnstile widget script", async () => {
    expect(await render(Comments)).toContain("https://challenges.cloudflare.com/turnstile/v0/api.js");
  });

  it("limits inputs to what the api accepts", async () => {
    const html = await render(Comments);
    expect(html).toMatch(/name="name"[^>]*maxlength="50"/);
    expect(html).toMatch(/name="body"[^>]*maxlength="2000"[^>]*required/);
  });
});

describe("Heatmap cards", () => {
  it("anki matches the client fixture", async () => {
    await expect(markup(await render(AnkiActivity))).toMatchFileSnapshot("../client/fixtures/anki-heatmap.html");
  });

  it("github matches the client fixture", async () => {
    await expect(markup(await render(GithubActivity))).toMatchFileSnapshot("../client/fixtures/github-heatmap.html");
  });

  it("anilist matches the client fixture", async () => {
    await expect(markup(await render(AnilistActivity))).toMatchFileSnapshot("../client/fixtures/anilist-heatmap.html");
  });

  it("anilist links its total to the profile and takes the amber tone", async () => {
    const html = await render(AnilistActivity);
    expect(html).toMatch(/data-tone="amber"/);
    expect(html).toMatch(/<a class="hm-total" href="https:\/\/anilist.co\/user\/regiolantus"/);
  });

  it("github links its total to the profile", async () => {
    expect(await render(GithubActivity)).toMatch(/<a class="hm-total" href="https:\/\/github.com\/regiolantus"/);
  });
});

describe("NowPlaying", () => {
  it("matches the client fixture", async () => {
    await expect(markup(await render(NowPlaying))).toMatchFileSnapshot("../client/fixtures/now-playing.html");
  });
});

describe("AnilistRecent", () => {
  it("matches the client fixture", async () => {
    await expect(markup(await render(AnilistRecent))).toMatchFileSnapshot("../client/fixtures/anilist-recent.html");
  });
});

describe("MusicStats", () => {
  it("matches the client fixture", async () => {
    await expect(markup(await render(MusicStats))).toMatchFileSnapshot("../client/fixtures/music-stats.html");
  });
});

describe("StudyStats", () => {
  it("matches the client fixture", async () => {
    await expect(markup(await render(StudyStats, "/study"))).toMatchFileSnapshot("../client/fixtures/study-stats.html");
  });
});

describe("AnkiActivity", () => {
  it("links to the study page only when asked", async () => {
    expect(await render(AnkiActivity, "/", { moreHref: "/study" })).toMatch(/<a class="hm-more" href="\/study">/);
    expect(await render(AnkiActivity)).not.toContain("hm-more");
  });

  it("is its own sheet only when asked", async () => {
    expect(await render(AnkiActivity, "/study", { sheet: true })).toMatch(/class="heatmap sketch"/);
    expect(await render(AnkiActivity)).not.toContain("sketch");
  });
});

describe("TasteCompare", () => {
  it("matches the client fixture", async () => {
    await expect(markup(await render(TasteCompare, "/music"))).toMatchFileSnapshot("../client/fixtures/taste-compare.html");
  });
});

describe("GuitarCover", () => {
  it("links to the video, and loads nothing from youtube until played", async () => {
    const html = await render(GuitarCover);
    expect(html).toContain('href="https://youtu.be/FkvHOXPQ4t8"');
    expect(html).toContain('data-embed="https://www.youtube-nocookie.com/embed/FkvHOXPQ4t8?autoplay=1&amp;rel=0"');
    expect(html).not.toMatch(/<iframe|ytimg\.com/);
  });
});

describe("ListeningHours", () => {
  it("links to the music page only when asked", async () => {
    expect(await render(ListeningHours, "/", { moreHref: "/music" })).toMatch(/<a class="hm-more" href="\/music">/);
    expect(await render(ListeningHours)).not.toContain("hm-more");
  });
});
