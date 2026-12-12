// fills every Heatmap card (src/components/Heatmap.astro) from its endpoint:
// a week-per-column heatmap of the last year, with a tooltip per day.
import type { HeatmapDay, HeatmapResponse } from "../types/heatmap";

/** columns a month label needs before the next one may start. */
const MIN_LABEL_GAP = 3;
/** columns a month label may run across. */
const MONTH_SPAN = 4;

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
      const cell = el("span", "hm-cell", "", Math.floor(at / 7) + 1, (at % 7) + 2);
      cell.dataset.level = String(day.level);
      cell.dataset.tip = describe(day);
      frag.append(cell);
    });
    grid.replaceChildren(frag);

    total.textContent = `${units(data.total)} in the last year`;
    summary.textContent = [summarize(days), ...(data.highlights ?? [])].join(" · ");
    root.removeAttribute("aria-busy");

    // newest days sit at the right; show them first when the grid must scroll.
    scroll.scrollLeft = scroll.scrollWidth;
  }

  function describe(day: HeatmapDay): string {
    const when = dayFmt.format(toDate(day.date));
    if (day.count === 0) return `No ${unit}s on ${when}`;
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

  function showTip(cell: HTMLElement): void {
    tip.textContent = cell.dataset.tip!;
    tip.hidden = false;
    const box = root.getBoundingClientRect();
    const at = cell.getBoundingClientRect();
    const half = tip.offsetWidth / 2;
    // centered over the cell, kept inside the card.
    const x = Math.min(Math.max(at.left + at.width / 2 - box.left, half + 4), box.width - half - 4);
    tip.style.left = `${x}px`;
    tip.style.top = `${at.top - box.top}px`;
  }

  grid.addEventListener("pointerover", (e) => {
    const cell = (e.target as Element).closest<HTMLElement>(".hm-cell");
    if (cell) showTip(cell);
    else tip.hidden = true;
  });
  grid.addEventListener("pointerleave", () => (tip.hidden = true));
  scroll.addEventListener("scroll", () => (tip.hidden = true), { passive: true });

  fetch(endpoint)
    .then(async (res) => {
      const data = (await res.json()) as HeatmapResponse;
      if (!res.ok || !data.days?.length) throw new Error(data.error ?? "no days");
      render(data);
    })
    .catch(() => root.remove());
}

function el(tag: string, className: string, text: string, col: number, row: number): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  node.style.gridArea = `${row} / ${col}`;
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
