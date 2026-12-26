// fills every Heatmap card (src/components/Heatmap.astro) from its endpoint:
// a week-per-column heatmap of the last year, with a tooltip per day.
import type { HeatmapDay, HeatmapItem, HeatmapResponse } from "../types/heatmap";
import { bindTips } from "./tip";
import { armReveal, playRevealOnView } from "./reveal";

/** columns a month label needs before the next one may start. */
const MIN_LABEL_GAP = 3;
/** columns a month label may run across. */
const MONTH_SPAN = 4;
/** covers a day's tooltip shows before it only counts the rest. */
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
  /** what each day with items was spent on, for its tooltip. */
  const itemsOf = new WeakMap<HTMLElement, HeatmapItem[]>();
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
      if (day.items?.length) itemsOf.set(cell, day.items);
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
  }

  function describe(day: HeatmapDay): string {
    const when = dayFmt.format(toDate(day.date));
    // a day can have an item and no count: a movie, say. the item tells it.
    if (day.count === 0) return day.items?.length ? when : `No ${unit}s on ${when}`;
    const time = day.minutes ? ` · ${formatMinutes(day.minutes)}` : "";
    return `${units(day.count)}${time} on ${when}`;
  }

  /** "Active on 20 days · Busiest: 5 on Mar 3". */
  function summarize(days: HeatmapDay[]): string {
    const active = days.filter((d) => d.count > 0);
    if (active.length === 0) return "Nothing yet this year";
    const best = active.reduce((a, b) => (b.count > a.count ? b : a));
    const bestDay = shortDayFmt.format(toDate(best.date));
    return `Active on ${active.length} day${active.length === 1 ? "" : "s"} · Busiest: ${best.count.toLocaleString("en-US")} on ${bestDay}`;
  }

  bindTips(root, tip, grid, (cell) => {
    const items = itemsOf.get(cell);
    return items ? drawItems(items) : null;
  });
  scroll.addEventListener("scroll", () => (tip.hidden = true), { passive: true });

  (SOURCES[endpoint] ?? (() => fromRoute(endpoint)))()
    .then((data) => {
      if (!data.days?.length) throw new Error(data.error ?? "no days");
      render(data);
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

/** a day's items for its tooltip: cover, title and note, a row each. */
function drawItems(items: HeatmapItem[]): HTMLElement {
  const list = make("div", "hm-items");
  for (const { title, image, note } of items.slice(0, MAX_ITEMS)) {
    const row = make("div", "hm-item");
    const cover = make(image ? "img" : "span", "hm-item-cover");
    if (image) {
      (cover as HTMLImageElement).alt = "";
      (cover as HTMLImageElement).src = image;
    }
    const words = make("div", "hm-item-words");
    words.append(make("div", "hm-item-title", title));
    if (note) words.append(make("div", "hm-item-note", note));
    row.append(cover, words);
    list.append(row);
  }
  if (items.length > MAX_ITEMS) list.append(make("div", "hm-item-note", `and ${items.length - MAX_ITEMS} more`));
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
