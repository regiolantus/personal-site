// content collections: folders of files the site reads at build time.
// adding a post is adding a file; no code changes. see src/content/ramblings/README.md.
import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const ramblings = defineCollection({
  // every .md file in the folder is a post; its file name is its url
  // (why-i-cook.md -> /ramblings/why-i-cook). README.md is the how-to, not a post.
  loader: glob({ pattern: ["*.md", "!README.md"], base: "./src/content/ramblings" }),
  schema: z.object({
    title: z.string(),
    /** publish date, e.g. 2026-12-20. posts list newest first. */
    date: z.coerce.date(),
    /** a sentence for the list page and link previews. */
    summary: z.string().optional(),
    tags: z.array(z.string()).default([]),
    /** true: shown by `npm run dev` only, left out of the built site. */
    draft: z.boolean().default(false),
  }),
});

export const collections = { ramblings };
