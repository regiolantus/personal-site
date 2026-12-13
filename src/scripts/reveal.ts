// plays a heatmap's year back once: its filled cells grow in column by column,
// oldest first, the first time the card is on screen (src/styles/heatmap.css).
// each cell carries its column as --c. skipped for reduced motion, and where
// IntersectionObserver is missing, so the cells simply show.

/** how long the slowest cell takes to land, with its stagger; then the delays are dropped. */
const SETTLE_MS = 1400;

/** call before the cells are drawn, so they never flash in at full strength. */
export function armReveal(root: HTMLElement): void {
  if (!("IntersectionObserver" in window)) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  root.dataset.reveal = "armed";
}

/** call once the cells are drawn. */
export function playRevealOnView(root: HTMLElement): void {
  if (root.dataset.reveal !== "armed") return;
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      // one frame at the armed state first, so the transition has a start.
      requestAnimationFrame(() => {
        root.dataset.reveal = "play";
        setTimeout(() => delete root.dataset.reveal, SETTLE_MS);
      });
    },
    { threshold: 0.3 }
  );
  io.observe(root);
}
