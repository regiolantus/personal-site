// Mounts the 3Dmol.js viewer for the About page protein. Imported lazily by
// ProteinViewer.astro so the ~570 KB library only loads when it's needed.
import { createViewer } from "3dmol";

export async function mountProteinViewer(stage: HTMLElement): Promise<void> {
  const figure = stage.closest("figure");
  const status = figure?.querySelector<HTMLElement>(".protein-status");
  const toggle = figure?.querySelector<HTMLButtonElement>(".protein-toggle");
  const hint = figure?.querySelector<HTMLElement>(".protein-hint");

  const fail = (message: string) => {
    // role="status" announces the new text; the stage has no model to describe
    if (status) status.textContent = message;
    stage.removeAttribute("role");
    stage.removeAttribute("aria-label");
    stage.style.cursor = "default";
    hint?.remove();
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
    // clear to black, not 3Dmol's default white: where OffscreenCanvas exists
    // (desktop Chrome) frames reach the page through an ImageBitmap that reads
    // the unpremultiplied clear color as premultiplied, so white at alpha 0
    // shows as solid white. black at alpha 0 is transparent either way, and the
    // matching black fog suits the dark panel.
    viewer = createViewer(stage, { backgroundColor: "black", backgroundAlpha: 0, antialias: true });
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

  // Spin state. `wantSpin` is what the visitor asked for (or their motion
  // preference); `onScreen` stops the per-frame rotation while scrolled away.
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let wantSpin = !reduceMotion.matches;
  let onScreen = true;

  const toggleIcon = toggle?.querySelector("i");
  const toggleLabel = toggle?.querySelector(".protein-toggle-label");

  const update = () => {
    viewer.spin(wantSpin && onScreen ? "y" : false, 0.5, true);
    if (toggleIcon) toggleIcon.className = wantSpin ? "fa-solid fa-pause" : "fa-solid fa-play";
    if (toggleLabel) toggleLabel.textContent = wantSpin ? "Pause" : "Spin";
  };

  if (toggle) {
    toggle.hidden = false;
    toggle.addEventListener("click", () => {
      wantSpin = !wantSpin;
      update();
    });
  }

  // picking the model up to rotate it stops the automatic spin
  stage.addEventListener("pointerdown", () => {
    if (!wantSpin) return;
    wantSpin = false;
    update();
  });

  reduceMotion.addEventListener("change", () => {
    wantSpin = !reduceMotion.matches;
    update();
  });

  if ("IntersectionObserver" in window) {
    new IntersectionObserver((entries) => {
      onScreen = entries.some((e) => e.isIntersecting);
      update();
    }).observe(stage);
  }

  update();

  // keep the canvas sized to the stage
  new ResizeObserver(() => viewer.resize()).observe(stage);
}
