// fills the /music stats (src/components/MusicStats.astro) from /api/music-stats:
// six headline numbers, the top artists as bars, and listens month by month.
import type { MusicStatsResponse } from "../types/music-stats";
import { showTip } from "./tip";

// every date here is a calendar date; print it in utc so no zone shifts the day.
const numFmt = new Intl.NumberFormat("en-US");
const dayFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const dayNoYearFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const monthYearFmt = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const monthShortFmt = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const monthLongFmt = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

for (const root of document.querySelectorAll<HTMLElement>("[data-music-stats]")) {
  mount(root, root.dataset.musicStats!);
}

function mount(root: HTMLElement, endpoint: string): void {
  fetch(endpoint)
    .then(async (res) => {
      const data = (await res.json()) as MusicStatsResponse;
      if (!res.ok || !data.since || data.total === 0) throw new Error(data.error ?? "no listens");
      render(root, data);
    })
    .catch(() => root.remove());
}

function render(root: HTMLElement, data: MusicStatsResponse): void {
  const span = data.fullYear ? "in the last year" : `since ${dayFmt.format(day(data.since!))}`;

  tile(root, "total", numFmt.format(data.total), `listens ${span}`);
  tile(root, "hours", data.hours === null ? null : `≈ ${numFmt.format(data.hours)}`, "hours of music");
  tile(root, "average", numFmt.format(data.dailyAverage), "listens a day, on average");
  const streak = data.longestStreak;
  tile(
    root,
    "streak",
    streak && `${numFmt.format(streak.days)} ${plural(streak.days, "day")}`,
    streak ? `longest streak, ${dateRange(streak.start, streak.end)}` : ""
  );
  const busiest = data.busiestDay;
  tile(root, "busiest", busiest && numFmt.format(busiest.listens), busiest ? `listens on my busiest day, ${dayFmt.format(day(busiest.date))}` : "");
  const allTime = data.allTime;
  tile(root, "all-time", allTime && numFmt.format(allTime.listens), allTime ? `listens since ${monthYearFmt.format(day(allTime.since))}` : "");

  const note = [`Music on ${numFmt.format(data.activeDays)} of ${numFmt.format(data.days)} days`];
  if (data.currentStreak > 1) note.push(`${numFmt.format(data.currentStreak)} days in a row so far`);
  root.querySelector(".ms-note")!.textContent = note.join(" · ");

  renderArtists(root.querySelector(".ms-artists")!, data, span);
  renderMonths(root.querySelector(".ms-months")!, data);
  root.removeAttribute("aria-busy");
}

/** sets a tile's number and words, or removes the tile when the number is unknown. */
function tile(root: HTMLElement, stat: string, value: string | null, label: string): void {
  const el = root.querySelector<HTMLElement>(`.ms-tile[data-stat="${stat}"]`)!;
  if (value === null) {
    el.remove();
    return;
  }
  el.querySelector(".ms-value")!.textContent = value;
  el.querySelector(".ms-label")!.textContent = label;
}

type ArtistList = { artists: number; top: MusicStatsResponse["topArtists"] };

/**
 * the top artists, with a menu of time periods when there are shorter ones
 * than the year: the year first shown, the bars redrawn on a change.
 */
function renderArtists(card: HTMLElement, data: MusicStatsResponse, span: string): void {
  if (data.topArtists.length === 0) {
    card.remove();
    return;
  }
  const choices: { label: string; span: string; list: ArtistList }[] = [
    ...data.artistPeriods.map((p) => ({ label: `Last ${periodWords(p.days)}`, span: `in the last ${periodWords(p.days)}`, list: p })),
    {
      label: data.fullYear ? "Last year" : `Since ${dayNoYearFmt.format(day(data.since!))}`,
      span,
      list: { artists: data.artists, top: data.topArtists },
    },
  ];
  const year = choices.length - 1;
  drawArtists(card, choices[year].list, choices[year].span);
  if (choices.length === 1) return;

  const select = card.querySelector<HTMLSelectElement>(".ms-period select")!;
  select.replaceChildren(
    ...choices.map(({ label }, i) => {
      const option = document.createElement("option");
      option.value = String(i);
      option.textContent = label;
      return option;
    })
  );
  select.value = String(year);
  select.addEventListener("change", () => {
    const choice = choices[Number(select.value)];
    drawArtists(card, choice.list, choice.span);
  });
  card.querySelector<HTMLElement>(".ms-period")!.hidden = false;
}

function drawArtists(card: HTMLElement, { artists, top }: ArtistList, span: string): void {
  card.querySelector(".ms-sub")!.textContent =
    top.length === 0 ? `No listens ${span}` : `Out of ${numFmt.format(artists)} ${plural(artists, "artist")} ${span}`;
  const max = top[0]?.listens ?? 1;
  card.querySelector(".ms-bars")!.replaceChildren(
    ...top.map(({ name, listens }) => {
      const li = el("li", "ms-bar-row");
      const label = el("span", "ms-name", name);
      label.title = name;
      const track = el("span", "ms-track");
      track.setAttribute("aria-hidden", "true");
      const bar = el("span", "ms-bar");
      bar.style.setProperty("--w", `${(listens / max) * 100}%`);
      track.append(bar);
      li.append(label, track, el("span", "ms-count", `${numFmt.format(listens)} ${plural(listens, "listen")}`));
      return li;
    })
  );
}

/** "7 days", "30 days", "6 months": days a whole number of 30-day months past 90 read as months. */
function periodWords(days: number): string {
  if (days > 90 && days % 30 === 0) return `${days / 30} months`;
  return `${numFmt.format(days)} ${plural(days, "day")}`;
}

function renderMonths(card: HTMLElement, data: MusicStatsResponse): void {
  if (data.months.length === 0) {
    card.remove();
    return;
  }
  const best = data.months.reduce((a, b) => (b.listens > a.listens ? b : a));
  card.querySelector(".ms-sub")!.textContent = `Busiest month: ${monthLongFmt.format(day(`${best.month}-01`))}, ${numFmt.format(best.listens)} ${plural(best.listens, "listen")}`;

  const max = Math.max(best.listens, 1);
  const last = data.months.length - 1;
  const cols = card.querySelector<HTMLElement>(".ms-cols")!;
  cols.replaceChildren(
    ...data.months.map(({ month, listens }, i) => {
      const first = day(`${month}-01`);
      const words = `${monthLongFmt.format(first)}${i === last ? " so far" : ""}: ${numFmt.format(listens)} ${plural(listens, "listen")}`;
      const li = el("li", "ms-col");
      li.dataset.tip = words;
      // the newest month sits in the last of the twelve slots.
      if (i === 0) li.style.gridColumnStart = String(13 - data.months.length);
      const bar = el("span", "ms-col-bar");
      bar.style.setProperty("--h", `${(listens / max) * 100}%`);
      bar.setAttribute("aria-hidden", "true");
      const label = el("span", "ms-col-label", monthShortFmt.format(first));
      label.setAttribute("aria-hidden", "true");
      li.append(bar, label, el("span", "visually-hidden", words));
      return li;
    })
  );

  const tip = card.querySelector<HTMLElement>(".hm-tip")!;
  cols.addEventListener("pointerover", (e) => {
    const col = (e.target as Element).closest<HTMLElement>(".ms-col");
    if (col) showTip(card, tip, col.querySelector<HTMLElement>(".ms-col-bar")!, col.dataset.tip!);
    else tip.hidden = true;
  });
  cols.addEventListener("pointerleave", () => (tip.hidden = true));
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

/** "Mar 3 – Jun 22, 2026", or with both years when they differ. */
function dateRange(start: string, end: string): string {
  if (start === end) return dayFmt.format(day(start));
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return `${(sameYear ? dayNoYearFmt : dayFmt).format(day(start))} – ${dayFmt.format(day(end))}`;
}

function plural(n: number, word: string): string {
  return n === 1 ? word : `${word}s`;
}
