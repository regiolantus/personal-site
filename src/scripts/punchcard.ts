// fills the listening hours card (src/components/ListeningHours.astro): a
// weekday-by-hour grid of a year of listens, with a tooltip per hour.
import type { PunchcardResponse } from "../types/punchcard";
import { bindTips } from "./tip";
import { armReveal, playRevealOnView } from "./reveal";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

// `since` is a calendar date; print it in utc so no zone shifts the day.
const sinceFmt = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

for (const root of document.querySelectorAll<HTMLElement>("[data-punchcard]")) {
  mount(root, root.dataset.punchcard!);
}

function mount(root: HTMLElement, endpoint: string): void {
  const $ = <T extends Element>(sel: string) => root.querySelector<T>(sel)!;
  const total = $<HTMLElement>(".hm-total");
  const grid = $<HTMLElement>(".pc-grid");
  const summary = $<HTMLElement>(".hm-summary");
  const tip = $<HTMLElement>(".hm-tip");
  // row-major: monday's 24 hours, then tuesday's.
  const cells = grid.querySelectorAll<HTMLElement>(".hm-cell");

  function render(data: PunchcardResponse): void {
    armReveal(root);
    data.counts.forEach((row, day) =>
      row.forEach((count, hour) => {
        const cell = cells[day * 24 + hour];
        cell.dataset.level = String(data.levels[day][hour]);
        cell.style.setProperty("--c", String(hour));
        cell.dataset.tip = `${count ? listens(count) : "No listens"} on ${DAYS[day]}s, ${hourRange(hour)}`;
      })
    );

    const since = sinceFmt.format(new Date(`${data.since}T00:00:00Z`));
    total.textContent = `${listens(data.total)} ${data.fullYear ? "in the last year" : `since ${since}`}`;
    summary.textContent = summarize(data);
    root.removeAttribute("aria-busy");
    playRevealOnView(root);
  }

  bindTips(root, tip, grid);

  fetch(endpoint)
    .then(async (res) => {
      const data = (await res.json()) as PunchcardResponse;
      if (!res.ok || !data.since || data.total === 0) throw new Error(data.error ?? "no listens");
      render(data);
    })
    .catch(() => root.remove());
}

/** "Busiest hour: Fridays, 10–11 PM · Busiest day: Saturday · Eastern Time". */
function summarize(data: PunchcardResponse): string {
  let best = { day: 0, hour: 0, count: -1 };
  data.counts.forEach((row, day) =>
    row.forEach((count, hour) => {
      if (count > best.count) best = { day, hour, count };
    })
  );
  const perDay = data.counts.map((row) => row.reduce((a, b) => a + b, 0));
  const busiestDay = perDay.indexOf(Math.max(...perDay));
  return [
    `Busiest hour: ${DAYS[best.day]}s, ${hourRange(best.hour)}`,
    `Busiest day: ${DAYS[busiestDay]}`,
    zoneName(data.timeZone),
  ].join(" · ");
}

function listens(n: number): string {
  return `${n.toLocaleString("en-US")} listen${n === 1 ? "" : "s"}`;
}

/** "10–11 PM", "11 AM–12 PM". */
function hourRange(hour: number): string {
  const [from, fromHalf] = clock(hour);
  const [to, toHalf] = clock((hour + 1) % 24);
  return fromHalf === toHalf ? `${from}–${to} ${toHalf}` : `${from} ${fromHalf}–${to} ${toHalf}`;
}

function clock(hour: number): [number, string] {
  return [hour % 12 || 12, hour < 12 ? "AM" : "PM"];
}

/** "Eastern Time", for "America/New_York". */
function zoneName(timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longGeneric" }).formatToParts();
  return parts.find((p) => p.type === "timeZoneName")?.value ?? timeZone;
}
