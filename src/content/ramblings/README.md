# Ramblings

Each `.md` file in this folder is a post on `/ramblings`. To publish, add a file and push to `main`. The deploy workflow rebuilds the site, and you don't need to change any code.

From a phone or any browser: open this folder on GitHub, choose **Add file → Create new file**, write the post and commit it to `main`.

## A post

The file name becomes the URL: `why-i-cook.md` is served at `/ramblings/why-i-cook`. Use lowercase words joined by hyphens.

```md
---
title: Why I cook
date: 2026-12-20
summary: One sentence for the list page and link previews.
tags: [cooking, hobbies]
draft: false
---

The post itself, in Markdown. A blank line starts a new paragraph.

## A subheading

- lists
- **bold**, *italic*, [links](https://example.com)

![Describe the image for screen readers](./images/dumplings.jpg)
```

- `title` and `date` are required. The build fails with a clear message if either is missing or malformed.
- `summary`, `tags` and `draft` are optional.
- Posts are listed newest first, by `date`.
- `draft: true` shows the post in `npm run dev` only. It's left out of the built site, so you can push a draft without it going live.
- Images go in `src/content/ramblings/images/` and are linked with a relative path, as above. They're resized and compressed at build time.
- Each post gets its own comment section.
- A new post is announced in Discord once, after it deploys (`scripts/announce-ramblings.ts`). A draft is announced when you publish it. Renaming a post's file changes its URL, so it's announced again.

This README is not a post: the loader in `src/content.config.ts` skips it.
