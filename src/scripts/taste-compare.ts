// the taste comparison on /music (src/components/TasteCompare.astro): a visitor
// names their listenbrainz account, and their all-time top artists
// (/api/listener-artists, which asks listenbrainz from the worker) are matched
// against mine (/api/music-taste). the url carries ?compare=<username>, so
// every result is a link.
import type { ListenerArtistsResponse, ListenerProblem, MusicTasteResponse } from "../types/music-taste";
import { matchLabel, matchTaste, type ArtistCount } from "./taste-match";

const LB_USER_PAGE = "https://listenbrainz.org/user/";
/** rows in each list. */
const LIST_LENGTH = 8;
/** listenbrainz (musicbrainz) usernames are at most this long. */
const MAX_NAME = 64;
const PARAM = "compare";

const numFmt = new Intl.NumberFormat("en-US");

/** a failure the visitor is told about in these words. */
class Problem extends Error {}

for (const root of document.querySelectorAll<HTMLElement>("[data-taste-compare]")) {
  mount(root, root.dataset.tasteCompare!, root.dataset.listenerEndpoint!);
}

function mount(root: HTMLElement, endpoint: string, listenerEndpoint: string): void {
  const form = root.querySelector<HTMLFormElement>(".taste-form")!;
  const input = form.querySelector<HTMLInputElement>("input")!;
  const status = root.querySelector<HTMLElement>(".taste-status")!;
  const result = root.querySelector<HTMLElement>(".taste-result")!;
  const copy = root.querySelector<HTMLButtonElement>(".taste-copy")!;

  // mine changes slowly: fetched once, again only after a failure.
  let mine: Promise<ArtistCount[]> | null = null;
  const loadMine = () => (mine ??= fetchMine(endpoint).catch((err) => ((mine = null), Promise.reject(err))));
  // only the newest comparison may draw; an older one finishing late is dropped.
  let run = 0;

  async function compare(raw: string): Promise<void> {
    const user = raw.trim();
    if (!user) return;
    const id = ++run;
    root.setAttribute("aria-busy", "true");
    status.textContent = `Comparing with ${user}…`;
    try {
      if (user.length > MAX_NAME) throw new Problem("That's longer than any ListenBrainz username.");
      const [m, t] = await Promise.all([loadMine(), fetchTheirs(listenerEndpoint, user)]);
      if (id !== run) return;
      render(root, user, m, t);
      status.textContent = "";
      result.hidden = false;
      setParam(user);
    } catch (err) {
      if (id !== run) return;
      result.hidden = true;
      status.textContent = err instanceof Problem ? err.message : "Something went wrong. Try again in a bit.";
    } finally {
      if (id === run) root.removeAttribute("aria-busy");
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void compare(input.value);
  });

  if (navigator.clipboard) {
    copy.hidden = false;
    copy.addEventListener("click", () => {
      navigator.clipboard.writeText(root.querySelector<HTMLAnchorElement>(".taste-link")!.href).then(
        () => (copy.textContent = "Copied!"),
        () => (copy.textContent = "Couldn't copy")
      );
      setTimeout(() => (copy.textContent = "Copy link"), 2000);
    });
  }

  const asked = new URL(location.href).searchParams.get(PARAM);
  if (asked) {
    input.value = asked;
    void compare(asked);
  }
}

async function fetchMine(endpoint: string): Promise<ArtistCount[]> {
  const res = await fetch(endpoint);
  const data = (await res.json()) as MusicTasteResponse;
  if (!res.ok || data.artists.length === 0) throw new Problem("My own listens didn't load. Try again in a bit.");
  return data.artists;
}

/** what the visitor reads for each way their side can fail. */
function problemWords(problem: ListenerProblem, user: string): string {
  switch (problem) {
    case "bad-name":
      return "That doesn't look like a ListenBrainz username.";
    case "not-found":
      return `There's no ListenBrainz user called ${user}.`;
    case "no-stats":
      return `ListenBrainz hasn't worked out ${user}'s stats yet. They update daily.`;
    case "no-listens":
      return `${user} has no listens on ListenBrainz yet.`;
    case "rate-limited":
      return "Lots of comparisons right now, and ListenBrainz asks us to take it slow. Try again in a minute.";
    case "blocked":
      return "ListenBrainz is turning requests away right now. Try again later.";
    default:
      return "ListenBrainz isn't answering right now. Try again in a bit.";
  }
}

async function fetchTheirs(endpoint: string, user: string): Promise<ArtistCount[]> {
  let data: ListenerArtistsResponse;
  try {
    const res = await fetch(`${endpoint}?${new URLSearchParams({ user })}`);
    data = (await res.json()) as ListenerArtistsResponse;
  } catch {
    throw new Problem(problemWords("failed", user));
  }
  if (data.problem) throw new Problem(problemWords(data.problem, user));
  if (!Array.isArray(data.artists) || data.artists.length === 0) throw new Problem(problemWords("no-listens", user));
  return data.artists;
}

function render(root: HTMLElement, user: string, mine: ArtistCount[], theirs: ArtistCount[]): void {
  const match = matchTaste(mine, theirs);
  const percent = Math.round(match.score * 100);

  root.querySelector(".taste-percent")!.textContent = `${percent}%`;
  root.querySelector(".taste-label")!.textContent = matchLabel(match.score);
  root.querySelector<HTMLElement>(".taste-score")!.style.setProperty("--score", `${percent}%`);

  const summary = root.querySelector(".taste-summary")!;
  const profile = document.createElement("a");
  profile.href = LB_USER_PAGE + encodeURIComponent(user);
  profile.target = "_blank";
  profile.rel = "noopener";
  profile.textContent = user;
  const n = match.shared.length;
  summary.replaceChildren(
    `${n === 0 ? "No" : numFmt.format(n)} ${plural(n, "artist")} in common between `,
    profile,
    ` and me, out of ${numFmt.format(theirs.length)} of theirs and ${numFmt.format(mine.length)} of mine.`
  );

  list(root, "shared", match.shared.slice(0, LIST_LENGTH).map((a) => [a.name, `${numFmt.format(a.mine)} · ${numFmt.format(a.theirs)}`, `${numFmt.format(a.mine)} listens from me, ${numFmt.format(a.theirs)} from ${user}`]));
  list(root, "mine", match.onlyMine.slice(0, LIST_LENGTH).map((a) => [a.name, numFmt.format(a.listens), `${numFmt.format(a.listens)} ${plural(a.listens, "listen")}`]));
  list(root, "theirs", match.onlyTheirs.slice(0, LIST_LENGTH).map((a) => [a.name, numFmt.format(a.listens), `${numFmt.format(a.listens)} ${plural(a.listens, "listen")}`]));

  const link = root.querySelector<HTMLAnchorElement>(".taste-link")!;
  link.href = shareUrl(user);
  link.textContent = "Link to this comparison";
}

/** fills one list with [artist, count shown, count read aloud] rows, or hides it when empty. */
function list(root: HTMLElement, name: string, rows: [string, string, string][]): void {
  const section = root.querySelector<HTMLElement>(`.taste-list[data-list="${name}"]`)!;
  section.hidden = rows.length === 0;
  section.querySelector("ol")!.replaceChildren(
    ...rows.map(([artist, shown, spoken]) => {
      const li = document.createElement("li");
      const label = el("span", "taste-name", artist);
      label.title = artist;
      const count = el("span", "taste-count", shown);
      count.setAttribute("aria-hidden", "true");
      li.append(label, count, el("span", "visually-hidden", `, ${spoken}`));
      return li;
    })
  );
}

function shareUrl(user: string): string {
  const url = new URL(location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set(PARAM, user);
  return url.href;
}

/** puts the username in the address bar without a reload or a history entry. */
function setParam(user: string): void {
  history.replaceState(history.state, "", shareUrl(user));
}

function el(tag: string, className: string, text: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function plural(n: number, word: string): string {
  return n === 1 ? word : `${word}s`;
}
