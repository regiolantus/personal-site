// what the "Code I pushed" tooltips say: the projects i committed to each day, and
// what changed in them.
//
// the browser asks github itself, once a visitor points at the card. without a token
// github allows 10 searches a minute per address, and the worker's addresses are
// shared with every other site on cloudflare.
import { GITHUB_USER } from "../server/github";
import type { HeatmapDay, HeatmapItem } from "../types/heatmap";

const API = "https://api.github.com/search/commits";
const PER_PAGE = 100;
/** github's limit is 10 searches a minute, and a page is about 60 KB. days past the last page keep only their count. */
const MAX_PAGES = 5;
const WINDOW_DAYS = 366;
/** messages shown for a day spent on one project; days with several show one each. */
const MAX_MESSAGES = 3;

/** messages that say nothing about what changed. */
const NOISE = /^(merge\b|init(ial)? commit$)/i;
/** shown only when a project has nothing better that day. */
const DULL = /^update readme/i;

export interface Commit {
  /** YYYY-MM-DD where it was written, the day github's calendar counts it on. */
  date: string;
  repo: string;
  /** first line of the message. */
  message: string;
}

/** YYYY-MM-DD -> the day's projects, for days with public commits to my own repos. rejects when github cannot be read. */
export async function projectsByDay(): Promise<Map<string, Partial<HeatmapDay>>> {
  return toProjects(await fetchCommits());
}

/** my public commits of the last year to my own repos, newest first. */
export async function fetchCommits(): Promise<Commit[]> {
  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
  const commits: Commit[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const query = new URLSearchParams({
      q: `author:${GITHUB_USER} user:${GITHUB_USER} author-date:>=${since}`,
      sort: "author-date",
      order: "desc",
      per_page: String(PER_PAGE),
      page: String(page),
    });
    try {
      const res = await fetch(`${API}?${query}`, { headers: { Accept: "application/vnd.github+json" } });
      if (!res.ok) throw new Error(`github commits error ${res.status}`);
      const { items } = (await res.json()) as { items?: unknown };
      if (!Array.isArray(items)) throw new Error("github commits: no items");
      commits.push(...items.map(parseCommit).filter((c) => c !== null));
      if (items.length < PER_PAGE) break;
    } catch (err) {
      // the newest days are worth showing without the older ones.
      if (page === 1) throw err;
      break;
    }
  }
  return commits;
}

function parseCommit(value: unknown): Commit | null {
  const { commit, repository } = (value ?? {}) as {
    commit?: { message?: unknown; author?: { date?: unknown } };
    repository?: { name?: unknown; owner?: { login?: unknown } };
  };
  const message = commit?.message;
  const date = commit?.author?.date;
  const repo = repository?.name;
  if (typeof message !== "string" || typeof date !== "string" || typeof repo !== "string") return null;
  // the search asks for my repos only; never name anyone else's, whatever it answers.
  if (repository?.owner?.login !== GITHUB_USER) return null;
  return { date: date.slice(0, 10), repo, message: message.split("\n")[0].trim() };
}

/** each day's projects, most commits first; one with only a readme touched up goes last. */
export function toProjects(commits: Commit[]): Map<string, Partial<HeatmapDay>> {
  const byDay = new Map<string, Map<string, string[]>>();
  for (const { date, repo, message } of commits) {
    const repos = byDay.get(date) ?? new Map<string, string[]>();
    byDay.set(date, repos);
    repos.set(repo, [...(repos.get(repo) ?? []), message]);
  }

  const days = new Map<string, Partial<HeatmapDay>>();
  for (const [date, repos] of byDay) {
    // a repo split out of another carries copies of its commits: the busier one keeps them.
    const seen = new Set<string>();
    const projects = [...repos]
      .sort(([, a], [, b]) => b.length - a.length)
      .map(([repo, messages]) => ({ repo, messages: tellingFirst(messages, seen) }))
      .filter(({ messages }) => messages.length > 0)
      .sort((a, b) => Number(DULL.test(a.messages[0])) - Number(DULL.test(b.messages[0])));
    if (projects.length === 0) continue;
    const shown = projects.length === 1 ? MAX_MESSAGES : 1;
    days.set(date, {
      items: projects.map(({ repo, messages }): HeatmapItem => ({ title: repo, note: messages.slice(0, shown) })),
    });
  }
  return days;
}

/** the messages worth showing that are not in `seen` yet: new things first, then the ones that say most. */
function tellingFirst(messages: string[], seen: Set<string>): string[] {
  const kept: string[] = [];
  for (const raw of messages) {
    // "(#33)" is the pull request github adds to a squashed commit.
    const message = raw.replace(/\s*\(#\d+\)$/, "");
    if (!message || NOISE.test(message) || seen.has(message)) continue;
    seen.add(message);
    kept.push(message);
  }
  const rank = (m: string) => (/^add\b/i.test(m) ? 0 : DULL.test(m) ? 2 : 1);
  return kept.sort((a, b) => rank(a) - rank(b) || b.length - a.length);
}
