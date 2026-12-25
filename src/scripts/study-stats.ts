// fills the /study stats (src/components/StudyStats.astro) from /api/study:
// the cards left in the deck i'm on, a wall of kanji, words as flashcards
// (study-words.ts), a progress bar per deck, and six numbers.
import { PACE_DAYS, type AnkiDeck, type AnkiKanji, type AnkiStats, type StudyResponse } from "../types/anki";
import { el, japanese, renderWords } from "./study-words";

// every date but the push time is a calendar date; print it in utc so no zone shifts the day.
const numFmt = new Intl.NumberFormat("en-US");
const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthYearFmt = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const goalFmt = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" });
const pushedFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

const DAY_MS = 86_400_000;
/** a finish further off than this is a guess not worth showing. */
const MAX_GOAL_DAYS = 730;
/** what each kanji level is called, from 0. */
const KANJI_LEVELS = ["not started", "reviewing often", "learning", "mature", "long-term"];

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
  renderGoal(root.querySelector<HTMLElement>(".st-goal")!, decks, pushedAt);
  renderKanji(root.querySelector<HTMLElement>(".st-kanji")!, stats.kanji);
  renderWords(root.querySelector<HTMLElement>(".st-words")!, stats);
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

/**
 * the cards left to start in the first deck that has any, and the month the last
 * one gets started at the pace of the last PACE_DAYS days, rest days included.
 * no month without a recent pace, or when it is too far off to mean much.
 */
function renderGoal(section: HTMLElement, decks: AnkiDeck[], pushedAt: number | null): void {
  const deck = decks.find((d) => d.started < d.total);
  if (!deck) {
    section.remove();
    return;
  }
  const left = deck.total - deck.started;
  section.querySelector("h2")!.replaceChildren(
    `${numFmt.format(left)} ${left === 1 ? "card" : "cards"} to go until I've started all of `,
    japanese("st-goal-deck", leafName(deck))
  );

  const recent = deck.recent ?? 0;
  const days = Math.ceil((left * PACE_DAYS) / recent);
  if (!pushedAt || recent === 0 || days > MAX_GOAL_DAYS) return;
  const pace = section.querySelector<HTMLElement>(".st-goal-pace")!;
  const daily = Math.round(recent / PACE_DAYS);
  const month = goalFmt.format(pushedAt + days * DAY_MS);
  pace.textContent = `${daily < 1 ? "At less than one new card" : `At about ${numFmt.format(daily)} new ${daily === 1 ? "card" : "cards"}`} a day, that's around ${month}.`;
  pace.hidden = false;
}

/** a square per kanji, shaded by how far apart its reviews are, and a key that counts each shade. */
function renderKanji(card: HTMLElement, kanji: AnkiKanji | undefined): void {
  if (!kanji?.chars) {
    card.remove();
    return;
  }
  const counts = KANJI_LEVELS.map(() => 0);
  const squares = [...kanji.chars].map((char, i) => {
    const level = Number(kanji.levels[i]);
    counts[level]++;
    // one not started stays blank until it is.
    const square = el("span", "st-square", level > 0 ? char : "");
    square.dataset.level = String(level);
    return square;
  });
  const wall = card.querySelector<HTMLElement>(".st-wall")!;
  wall.replaceChildren(...squares);

  const total = squares.length;
  card.querySelector(".ms-sub")!.textContent =
    `I've started ${numFmt.format(total - counts[0])} of ${numFmt.format(total)}. The darker the square, the longer I can go between reviews.`;
  // best known first, like the deck bars.
  const key = counts.map((n, level) => {
    const entry = el("span", "st-key", `${numFmt.format(n)} ${KANJI_LEVELS[level]}`);
    entry.dataset.level = String(level);
    return entry;
  });
  card.querySelector(".st-wall-key")!.replaceChildren(...key.reverse().flatMap((entry) => [entry, " "]));

  // narrow screens show the squares too small to read, until asked (src/styles/study.css).
  const zoom = card.querySelector<HTMLButtonElement>(".st-wall-zoom")!;
  zoom.addEventListener("click", () => {
    zoom.setAttribute("aria-pressed", String(wall.toggleAttribute("data-close")));
  });
}

/** "Parent::Child" reads as the child alone. */
function leafName({ name }: AnkiDeck): string {
  return name.split("::").at(-1)!;
}

/** the deck's name and share known well, a bar split by how well its cards are known, and the split in numbers. */
function deckRow(deck: AnkiDeck): HTMLElement {
  const { name, total, started, mature } = deck;
  const li = el("li", "st-deck");
  const label = japanese("st-deck-name", leafName(deck));
  label.title = name.replaceAll("::", " › ");
  // rounded down, so 100% means every card is mature.
  const share = total > 0 ? Math.floor((mature / total) * 100) : 0;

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
  li.append(label, el("span", "st-deck-share", `${share}% mature`), bar, key);
  return li;
}

/** midnight utc of a YYYY-MM-DD date. */
function day(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}
