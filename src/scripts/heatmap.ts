// fills every Heatmap card (src/components/Heatmap.astro) from its endpoint:
// a week-per-column heatmap of the last year, with a tooltip per day.
import type { HeatmapDay, HeatmapResponse } from "../types/heatmap";
import { loadJapanese } from "./japanese-fonts";
import { bindTips } from "./tip";
import { armReveal, playRevealOnView } from "./reveal";

/** columns a month label needs before the next one may start. */
const MIN_LABEL_GAP = 3;
/** columns a month label may run across. */
const MONTH_SPAN = 4;
/** items a day's tooltip shows before it only counts the rest. */
const MAX_ITEMS = 3;

// calendar dates carry no time; read and print them in utc so no zone shifts the day.
const monthFmt = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const dayFmt = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const shortDayFmt = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** cards the browser fills from a source of its own, by their data-heatmap name, instead of a route. */
const SOURCES: Record<string, () => Promise<HeatmapResponse>> = {
  // anilist blocks cloudflare's workers, so the browser asks it (src/scripts/anilist-year.ts).
  anilist: () => import("./anilist-year").then((m) => m.anilistYear()).then((year) => year.heatmap),
};

/** what a card's tooltips say beyond the counts, by day, when it takes a source of its own: asked for
    only once a visitor points at the card. */
const DETAILS: Record<string, () => Promise<Map<string, Partial<HeatmapDay>>>> = {
  "/api/github-activity": () => import("./github-commits").then((m) => m.projectsByDay()),
};

for (const root of document.querySelectorAll<HTMLElement>("[data-heatmap]")) {
  mount(root, root.dataset.heatmap!, root.dataset.unit ?? "event");
}

function mount(root: HTMLElement, endpoint: string, unit: string): void {
  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const total = $<HTMLElement>(".hm-total");
  const body = $<HTMLElement>(".hm-body");
  const scroll = $<HTMLElement>(".hm-scroll");
  const grid = $<HTMLElement>(".hm-grid");
  const summary = $<HTMLElement>(".hm-summary");
  const tip = $<HTMLElement>(".hm-tip");
  /** the day behind each cell, for its tooltip. */
  const dayOf = new WeakMap<Element, HeatmapDay>();
  /** days whose japanese words still wait for their font. */
  const waiting = new Set<HeatmapDay>();
  /** the day last pointed at. */
  let pointed: HeatmapDay | undefined;
  const units = (n: number) => `${n.toLocaleString("en-US")} ${unit}${n === 1 ? "" : "s"}`;

  function render(data: HeatmapResponse): void {
    const days = data.days;
    // the grid starts on a sunday, like github's.
    const lead = toDate(days[0].date).getUTCDay();
    const weeks = Math.ceil((lead + days.length) / 7);
    // sizes the cells, and the weekday labels beside them (src/styles/heatmap.css).
    body.style.setProperty("--weeks", String(weeks));

    // grid row 1 holds month labels; rows 2–8 are sunday to saturday.
    const frag = document.createDocumentFragment();
    for (const { col, label } of monthLabels(days, lead)) {
      const month = el("span", "hm-month", label, col + 1, 1);
      if (weeks - col >= MONTH_SPAN) {
        month.style.gridColumnEnd = `span ${MONTH_SPAN}`;
      } else {
        // too near the end to run on: end it at the last week instead, so the
        // text neither widens the grid nor spills into the scroll.
        month.style.gridColumn = `${Math.max(1, weeks - MONTH_SPAN + 1)} / ${weeks + 1}`;
        month.style.justifySelf = "end";
      }
      frag.append(month);
    }
    days.forEach((day, i) => {
      const at = lead + i;
      const week = Math.floor(at / 7);
      const cell = el("span", "hm-cell", "", week + 1, (at % 7) + 2);
      cell.style.setProperty("--c", String(week));
      cell.dataset.level = String(day.level);
      cell.dataset.tip = describe(day);
      dayOf.set(cell, day);
      frag.append(cell);
    });
    armReveal(root);
    grid.replaceChildren(frag);

    total.textContent = `${units(data.total)} in the last year`;
    summary.textContent = [summarize(days), ...(data.highlights ?? [])].join(" · ");
    root.removeAttribute("aria-busy");

    // newest days sit at the right; show them first when the grid must scroll.
    scroll.scrollLeft = scroll.scrollWidth;
    playRevealOnView(root);
    loadWords(days);
  }

  /** loads the font for every tooltip's japanese words now, so pointing at a day loads none. until a
      day's words can be drawn for good, its tooltip has only its first line. */
  function loadWords(days: HeatmapDay[]): void {
    for (const day of days) {
      const words = (day.items ?? []).slice(0, MAX_ITEMS).filter((item) => item.lang === "ja");
      if (words.length === 0) continue;
      waiting.add(day);
      // lemi xiaoyu has what oyatsupokke lacks, as in --font-body (src/styles/style.css).
      void loadJapanese(words.map((item) => item.title).join(""), "Lemi XiaoYu").then(() => {
        waiting.delete(day);
        if (pointed === day) redrawTip();
      });
    }
  }

  function describe(day: HeatmapDay): string {
    const when = dayFmt.format(toDate(day.date));
    // a day can have an item and no count: a movie, say. the item tells it.
    if (day.count === 0) return day.items?.length ? when : `No ${unit}s on ${when}`;
    const time = day.minutes ? ` · ${formatMinutes(day.minutes)}` : "";
    const note = day.note ? ` · ${day.note}` : "";
    return `${units(day.count)}${time}${note} on ${when}`;
  }

  /** "Active on 20 days · Busiest: 5 on Mar 3". */
  function summarize(days: HeatmapDay[]): string {
    const active = days.filter((d) => d.count > 0);
    if (active.length === 0) return "Nothing yet this year";
    const best = active.reduce((a, b) => (b.count > a.count ? b : a));
    const bestDay = shortDayFmt.format(toDate(best.date));
    return `Active on ${active.length} day${active.length === 1 ? "" : "s"} · Busiest: ${best.count.toLocaleString("en-US")} on ${bestDay}`;
  }

  const redrawTip = bindTips(root, tip, grid, (cell) => {
    const day = (pointed = dayOf.get(cell));
    return day?.items?.length && !waiting.has(day) ? drawItems(day) : null;
  });
  scroll.addEventListener("scroll", () => (tip.hidden = true), { passive: true });

  function addDetails(days: HeatmapDay[], load: () => Promise<Map<string, Partial<HeatmapDay>>>): void {
    load()
      .then((details) => {
        // a day the counts don't have yet still reads "No contributions": say nothing more there.
        for (const day of days) if (day.count > 0) Object.assign(day, details.get(day.date));
        redrawTip();
      })
      // the counts are still true without them.
      .catch(() => {});
  }

  (SOURCES[endpoint] ?? (() => fromRoute(endpoint)))()
    .then((data) => {
      if (!data.days?.length) throw new Error(data.error ?? "no days");
      render(data);
      const details = DETAILS[endpoint];
      if (details) root.addEventListener("pointerover", () => addDetails(data.days, details), { once: true });
    })
    .catch(() => root.remove());
}

async function fromRoute(endpoint: string): Promise<HeatmapResponse> {
  const res = await fetch(endpoint);
  const data = (await res.json()) as HeatmapResponse;
  if (!res.ok) throw new Error(data.error ?? `status ${res.status}`);
  return data;
}

function el(tag: string, className: string, text: string, col: number, row: number): HTMLElement {
  const node = make(tag, className, text);
  node.style.gridArea = `${row} / ${col}`;
  return node;
}

/** a day's items for its tooltip, a row each: title and notes, beside a cover for items that can have one. */
function drawItems({ items = [], about, inline = false, more = 0 }: HeatmapDay): HTMLElement {
  const list = make("div", "hm-items");
  list.toggleAttribute("data-inline", inline);
  if (about) list.append(make("div", "hm-item-note", about));
  for (const { title, image, note, lang } of items.slice(0, MAX_ITEMS)) {
    const row = make("div", "hm-item");
    if (image !== undefined) {
      const cover = make(image ? "img" : "span", "hm-item-cover");
      if (image) {
        (cover as HTMLImageElement).alt = "";
        (cover as HTMLImageElement).src = image;
      }
      row.append(cover);
    }
    const words = make("div", "hm-item-words");
    const name = make("div", "hm-item-title", title);
    if (lang) name.lang = lang;
    words.append(name);
    for (const line of [note ?? []].flat()) words.append(make("div", "hm-item-note", line));
    row.append(words);
    list.append(row);
  }
  const rest = Math.max(0, items.length - MAX_ITEMS) + more;
  if (rest > 0) list.append(make("div", "hm-item-note", `and ${rest} more`));
  return list;
}

function make(tag: string, className: string, text = ""): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

/** one label per month, over the first week that starts in it, skipping any too crowded to read. */
function monthLabels(days: HeatmapDay[], lead: number): { col: number; label: string }[] {
  const labels: { col: number; label: string }[] = [];
  let lastMonth = -1;
  days.forEach((day, i) => {
    const at = lead + i;
    // only the first day in each column decides that column's month.
    if (at % 7 !== 0 && i !== 0) return;
    const date = toDate(day.date);
    if (date.getUTCMonth() === lastMonth) return;
    lastMonth = date.getUTCMonth();
    labels.push({ col: Math.floor(at / 7), label: monthFmt.format(date) });
  });
  // a partial first month gives way to the full month right after it.
  return labels.filter((l, i) => !labels[i + 1] || labels[i + 1].col - l.col >= MIN_LABEL_GAP);
}

/** "45 min", "1 h 20 min". */
function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}
