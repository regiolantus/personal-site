// fills the /study stats (src/components/StudyStats.astro) from /api/study:
// six headline numbers, a progress bar per deck, and the most-forgotten words.
import type { AnkiDeck, AnkiStats, AnkiWord, StudyResponse } from "../types/anki";

// every date but the push time is a calendar date; print it in utc so no zone shifts the day.
const numFmt = new Intl.NumberFormat("en-US");
const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthYearFmt = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const pushedFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

for (const root of document.querySelectorAll<HTMLElement>("[data-study-stats]")) {
  mount(root, root.dataset.studyStats!);
}

function mount(root: HTMLElement, endpoint: string): void {
  fetch(endpoint)
    .then(async (res) => {
      const data = (await res.json()) as StudyResponse;
      if (!res.ok || !data.stats || data.stats.reviews === 0) throw new Error(data.error ?? "no stats");
      render(root, data.stats, data.pushedAt);
    })
    .catch(() => root.remove());
}

function render(root: HTMLElement, stats: AnkiStats, pushedAt: number | null): void {
  const { since, busiest, retention, decks } = stats;
  const sum = (key: "total" | "started" | "mature") => decks.reduce((n, d) => n + d[key], 0);
  const has = decks.length > 0;

  tile(root, "reviews", numFmt.format(stats.reviews), since ? `reviews since ${monthYearFmt.format(day(since))}` : "reviews");
  tile(root, "hours", numFmt.format(Math.round(stats.seconds / 3600)), "hours of flashcards");
  tile(root, "busiest", busiest && numFmt.format(busiest.reviews), busiest ? `reviews on my busiest day, ${dayFmt.format(day(busiest.date))}` : "");
  tile(root, "started", has ? numFmt.format(sum("started")) : null, `cards started, of ${numFmt.format(sum("total"))} in these decks`);
  tile(root, "mature", has ? numFmt.format(sum("mature")) : null, "cards mature");
  tile(
    root,
    "retention",
    retention.reviews > 0 ? `${Math.round((retention.passed / retention.reviews) * 100)}%` : null,
    "of reviews remembered in the last year"
  );

  const note = [`Studied on ${numFmt.format(stats.days)} ${stats.days === 1 ? "day" : "days"}`];
  if (pushedAt) note.push(`Last synced from Anki on ${pushedFmt.format(pushedAt)}`);
  root.querySelector(".ms-note")!.textContent = note.join(" · ");

  fill(root.querySelector<HTMLElement>(".st-decks")!, ".st-deck-list", decks.map(deckRow));
  fill(root.querySelector<HTMLElement>(".st-words")!, ".st-word-list", stats.words.map(wordRow));
  root.removeAttribute("aria-busy");
}

/** sets a tile's number and words, or removes the tile when the number is unknown. */
function tile(root: HTMLElement, stat: string, value: string | null, label: string): void {
  const node = root.querySelector<HTMLElement>(`.ms-tile[data-stat="${stat}"]`)!;
  if (value === null) {
    node.remove();
    return;
  }
  node.querySelector(".ms-value")!.textContent = value;
  node.querySelector(".ms-label")!.textContent = label;
}

/** puts the rows in the card's list, or removes the card when there are none. */
function fill(card: HTMLElement, list: string, rows: HTMLElement[]): void {
  if (rows.length === 0) card.remove();
  else card.querySelector(list)!.replaceChildren(...rows);
}

/** the deck's name and share started, a bar split by how well its cards are known, and the split in numbers. */
function deckRow({ name, total, started, mature }: AnkiDeck): HTMLElement {
  const li = el("li", "st-deck");
  // "Parent::Child" reads as the child alone.
  const label = el("span", "st-deck-name", name.split("::").at(-1));
  label.lang = "ja";
  label.title = name.replaceAll("::", " › ");
  // rounded down, so 100% means no card is left to start.
  const share = total > 0 ? Math.floor((started / total) * 100) : 0;

  const parts: [kind: string, words: string, cards: number][] = [
    ["mature", "mature", mature],
    ["young", "still learning", started - mature],
    ["new", "not started", total - started],
  ];
  const bar = el("span", "st-deck-bar");
  bar.setAttribute("aria-hidden", "true");
  const key = el("p", "st-deck-key");
  for (const [kind, words, cards] of parts) {
    if (cards > 0) {
      const part = el("span", "st-part");
      part.dataset.part = kind;
      part.style.flexGrow = String(cards);
      bar.append(part);
    }
    const entry = el("span", "st-key", `${numFmt.format(cards)} ${words}`);
    entry.dataset.part = kind;
    key.append(entry, " ");
  }
  li.append(label, el("span", "st-deck-share", `${share}% started`), bar, key);
  return li;
}

function wordRow({ word, reading, meaning, lapses }: AnkiWord): HTMLElement {
  const li = el("li", "st-word");
  const written = el("span", "st-word-ja", word);
  written.lang = "ja";
  li.append(written);
  // a word in kana is its own reading.
  if (reading && reading !== word) {
    const kana = el("span", "st-word-reading", reading);
    kana.lang = "ja";
    li.append(kana);
  }
  li.append(el("span", "st-word-meaning", meaning), el("span", "st-word-lapses", `${numFmt.format(lapses)} ${lapses === 1 ? "time" : "times"}`));
  return li;
}

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** midnight utc of a YYYY-MM-DD date. */
function day(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}
