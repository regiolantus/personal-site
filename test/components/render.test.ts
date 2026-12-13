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
import NowPlaying from "../../src/components/NowPlaying.astro";

/** drops script tags: the tests load the bundled scripts themselves. */
function markup(html: string): string {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "").trim() + "\n";
}

async function render(component: Parameters<AstroContainer["renderToString"]>[0], path = "/") {
  const container = await AstroContainer.create();
  return container.renderToString(component, { request: new Request(`https://site.test${path}`) });
}

describe("Comments", () => {
  it("matches the client fixture", async () => {
    await expect(markup(await render(Comments, "/about"))).toMatchFileSnapshot("../client/fixtures/comments.html");
  });

  it.each([
    ["/about", "/about"],
    ["/about/", "/about"],
    ["/about.html", "/about"],
    ["/", "/"],
    ["/random-stuff", "/random-stuff"],
  ])("keys comments on %s by %s", async (path, page) => {
    const html = await render(Comments, path);
    expect(html).toContain(`data-page="${page}"`);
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
