// the hover tooltip shared by the heatmap, punchcard and music cards (.hm-tip in src/styles/heatmap.css).

/** shows `tip` with `text`, by default `cell`'s data-tip, above `cell`, centered on it but kept inside `root`. */
export function showTip(root: HTMLElement, tip: HTMLElement, cell: HTMLElement, text = cell.dataset.tip!): void {
  tip.textContent = text;
  tip.hidden = false;
  const box = root.getBoundingClientRect();
  const at = cell.getBoundingClientRect();
  const half = tip.offsetWidth / 2;
  const x = Math.min(Math.max(at.left + at.width / 2 - box.left, half + 4), box.width - half - 4);
  tip.style.left = `${x}px`;
  tip.style.top = `${at.top - box.top}px`;
}

/** shows the tip for whichever cell inside `area` the pointer is over. */
export function bindTips(root: HTMLElement, tip: HTMLElement, area: HTMLElement): void {
  area.addEventListener("pointerover", (e) => {
    const cell = (e.target as Element).closest<HTMLElement>(".hm-cell[data-tip]");
    if (cell) showTip(root, tip, cell);
    else tip.hidden = true;
  });
  area.addEventListener("pointerleave", () => (tip.hidden = true));
}
