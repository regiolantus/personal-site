import { getCollection, type CollectionEntry } from "astro:content";

export type Rambling = CollectionEntry<"ramblings">;

/** the blurb for the list page's link preview and the rss feed. */
export const ramblingsDescription = "Regi's writing about interests, hobbies and whatever else comes up.";

/** published posts, newest first. drafts show only under `npm run dev`. */
export async function getRamblings(): Promise<Rambling[]> {
  const posts = await getCollection("ramblings", (p) => import.meta.env.DEV || !p.data.draft);
  return posts.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

/** "December 20, 2026". read in utc: a bare yyyy-mm-dd date is midnight utc. */
export function formatDate(date: Date): string {
  return date.toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
}

/** yyyy-mm-dd, for <time datetime>. */
export function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
