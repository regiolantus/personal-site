// the hover tooltip shared by the heatmap, punchcard and music cards (.hm-tip in src/styles/heatmap.css).

/** px between the cell and its tip (.hm-tip's transform). */
const GAP = 6;

/** shows `tip` with `text`, by default `cell`'s data-tip, and `extra` under it. sits above `cell`, or below
    when the window has no room above, centered on it but kept inside `root`. */
export function showTip(root: HTMLElement, tip: HTMLElement, cell: HTMLElement, text = cell.dataset.tip!, extra?: Node | null): void {
  tip.textContent = text;
  if (extra) tip.append(extra);
  tip.hidden = false;
  const box = root.getBoundingClientRect();
  const at = cell.getBoundingClientRect();
  const half = tip.offsetWidth / 2;
  const x = Math.min(Math.max(at.left + at.width / 2 - box.left, half + 4), box.width - half - 4);
  tip.style.left = `${x}px`;
  const below = at.top < tip.offsetHeight + GAP;
  tip.toggleAttribute("data-below", below);
  tip.style.top = `${(below ? at.bottom : at.top) - box.top}px`;
}

/** shows the tip for whichever cell inside `area` the pointer is over, with `extra(cell)` under its text.
    returns a function that draws the open tip again, for when `extra` has more to say. */
export function bindTips(root: HTMLElement, tip: HTMLElement, area: HTMLElement, extra?: (cell: HTMLElement) => Node | null): () => void {
  let over: HTMLElement | null = null;
  area.addEventListener("pointerover", (e) => {
    over = (e.target as Element).closest<HTMLElement>(".hm-cell[data-tip]");
    if (over) showTip(root, tip, over, undefined, extra?.(over));
    else tip.hidden = true;
  });
  area.addEventListener("pointerleave", () => (tip.hidden = true));
  return () => {
    if (over && !tip.hidden) showTip(root, tip, over, undefined, extra?.(over));
  };
}
