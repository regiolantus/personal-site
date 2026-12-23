// the ramblings feed at /rss.xml, built with the pages: a new post is in it once
// the site deploys.
import rss from "@astrojs/rss";
import type { APIContext } from "astro";
import { getRamblings, ramblingsDescription } from "../data/ramblings";
import { siteTitle, siteUrl } from "../site";

export async function GET(context: APIContext): Promise<Response> {
  const posts = await getRamblings();
  return rss({
    title: `${siteTitle} ramblings`,
    description: ramblingsDescription,
    site: context.site ?? siteUrl,
    // posts are served at /ramblings/some-post, no slash at the end
    trailingSlash: false,
    items: posts.map((post) => ({
      title: post.data.title,
      link: `/ramblings/${post.id}`,
      pubDate: post.data.date,
      description: post.data.summary,
      categories: post.data.tags,
    })),
  });
}
