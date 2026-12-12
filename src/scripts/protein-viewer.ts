// Mounts the 3Dmol.js viewer for the About page protein. Imported lazily by
// ProteinViewer.astro so the ~570 KB library only loads when it's needed.
import { createViewer } from "3dmol";

export async function mountProteinViewer(stage: HTMLElement): Promise<void> {
  const status = stage.querySelector<HTMLElement>(".protein-status");
  const fail = (message: string) => {
    if (status) status.textContent = message;
    stage.style.cursor = "default";
  };

  const src = stage.dataset.src;
  if (!src) return fail("Structure unavailable.");

  let pdb: string;
  try {
    const res = await fetch(src);
    if (!res.ok) throw new Error(String(res.status));
    pdb = await res.text();
  } catch {
    return fail("Couldn't load the structure.");
  }

  let viewer;
  try {
    viewer = createViewer(stage, { backgroundAlpha: 0, antialias: true });
  } catch {
    return fail("Your browser can't show 3D graphics here (WebGL is off).");
  }
  if (!viewer) return fail("Your browser can't show 3D graphics here (WebGL is off).");

  status?.remove();

  viewer.addModel(pdb, "pdb");
  // protein as a rainbow cartoon, N-terminus blue to C-terminus red
  viewer.setStyle({}, { cartoon: { color: "spectrum" } });
  // bound ions and sugars as sticks; waters hidden
  viewer.setStyle({ hetflag: true, not: { resn: "HOH" } }, { stick: { radius: 0.2 } });
  viewer.zoomTo();
  viewer.render();

  // let the mouse wheel scroll the page instead of zooming the model;
  // capture on the stage runs before 3Dmol's own listener on the canvas
  stage.addEventListener("wheel", (e) => e.stopPropagation(), { capture: true });

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const applyMotion = () => viewer.spin(reduceMotion.matches ? false : "y", 0.5, true);
  applyMotion();
  reduceMotion.addEventListener("change", applyMotion);

  // keep the canvas sized to the stage
  new ResizeObserver(() => viewer.resize()).observe(stage);
}
