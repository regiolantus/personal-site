// photos page: collapsible trips, and a viewer that opens a photo with its
// caption panel (title, story, map pin). desktop opens it inside the trip's
// gallery box; phones open it as a full-screen modal dialog.
import type { PhotoMap } from "./photo-map";

interface PhotoData {
  src: string;
  alt: string;
  title?: string;
  story?: string;
  place?: { name: string; lat: number; lng: number; zoom?: number };
}

const DEFAULT_ZOOM = 13;
const phone = matchMedia("(max-width: 700px)");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

const OPEN_MS = 520;
const CLOSE_MS = 420;
const EASE_OUT = "cubic-bezier(0.2, 0.8, 0.2, 1)";
const EASE_IN_OUT = "cubic-bezier(0.4, 0, 0.2, 1)";

/**
 * Keyframe for the viewer photo sitting exactly over its grid tile: scaled so the
 * whole photo covers the tile, then clipped to the tile's square, the same crop
 * the grid shows. Animating from/to this makes the photo grow out of its tile.
 */
function overTile(photo: DOMRect, tile: DOMRect): Keyframe {
  const s = Math.max(tile.width / photo.width, tile.height / photo.height);
  const dx = tile.left + tile.width / 2 - (photo.left + photo.width / 2);
  const dy = tile.top + tile.height / 2 - (photo.top + photo.height / 2);
  const ix = (photo.width - tile.width / s) / 2;
  const iy = (photo.height - tile.height / s) / 2;
  return { transform: `translate(${dx}px, ${dy}px) scale(${s})`, clipPath: `inset(${iy}px ${ix}px round 0px)` };
}

function settle(runs: Animation[]): Promise<unknown> {
  return Promise.all(runs.map((a) => a.finished.catch(() => {})));
}

// at rest the clip sits outside the photo so its rounded corners and shadow show.
const AT_REST: Keyframe = { transform: "none", clipPath: "inset(-60px round 12px)" };

// --- trips -----------------------------------------------------------------

for (const toggle of document.querySelectorAll<HTMLButtonElement>(".trip-toggle")) {
  const body = document.getElementById(toggle.getAttribute("aria-controls")!)!;
  toggle.addEventListener("click", () => {
    const open = toggle.getAttribute("aria-expanded") !== "true";
    if (!open) viewers.get(body.querySelector(".gallery")!)?.close(false);
    toggle.setAttribute("aria-expanded", String(open));
    body.classList.toggle("open", open);
  });
}

// --- tiles: fade in once loaded ----------------------------------------------

for (const img of document.querySelectorAll<HTMLImageElement>(".tile img")) {
  const reveal = () => img.closest(".tile")!.classList.add("loaded");
  if (img.complete) reveal();
  else {
    img.addEventListener("load", reveal, { once: true });
    img.addEventListener("error", reveal, { once: true });
  }
}

// --- viewer --------------------------------------------------------------------

let mapModule: Promise<typeof import("./photo-map")> | null = null;

class Viewer {
  private readonly grid: HTMLElement;
  private readonly dialog: HTMLDialogElement;
  private readonly spread: HTMLElement;
  private readonly photo: HTMLImageElement;
  private readonly panel: HTMLElement;
  private readonly title: HTMLElement;
  private readonly story: HTMLElement;
  private readonly place: HTMLElement;
  private readonly placeName: HTMLElement;
  private readonly placeCaption: HTMLElement;
  private readonly mapEl: HTMLElement;
  private map: Promise<PhotoMap> | null = null;
  private tile: HTMLButtonElement | null = null;
  private closing = false;
  private readonly closeBtn: HTMLElement;

  constructor(private readonly gallery: HTMLElement) {
    const $ = <T extends Element>(sel: string) => gallery.querySelector<T>(sel)!;
    this.grid = $(".gallery-grid");
    this.dialog = $("dialog.viewer");
    this.spread = $(".viewer-spread");
    this.photo = $(".viewer-photo img");
    this.panel = $(".viewer-panel");
    this.title = $(".viewer-title");
    this.story = $(".viewer-story");
    this.place = $(".viewer-place");
    this.placeName = $(".viewer-place-name");
    this.placeCaption = $(".viewer-place figcaption");
    this.mapEl = $(".viewer-map");
    this.closeBtn = $(".viewer-close");

    this.grid.addEventListener("click", (e) => {
      const tile = (e.target as Element).closest<HTMLButtonElement>(".tile");
      if (tile) this.open(tile);
    });
    this.closeBtn.addEventListener("click", () => this.close());
    this.photo.addEventListener("click", () => this.close());
    // modal dialogs fire "cancel" on Esc; the in-gallery one needs its own key handler.
    this.dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      this.close();
    });
    this.dialog.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !this.dialog.matches(":modal")) this.close();
    });
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  async open(tile: HTMLButtonElement): Promise<void> {
    if (this.isOpen) return;
    // only one viewer open at a time.
    for (const v of viewers.values()) if (v !== this && v.isOpen) await v.close(false);

    const data = JSON.parse(tile.dataset.photo!) as PhotoData;
    this.tile = tile;
    this.fill(data);
    // laid out but unseen until the photo can fly in from its tile.
    this.dialog.style.visibility = "hidden";
    this.show();

    // give the photo a moment to decode, but never wait on a slow download.
    await Promise.race([this.photo.decode().catch(() => {}), new Promise((r) => setTimeout(r, 600))]);
    const runs = reduceMotion.matches ? [] : this.animate("in", tile.querySelector("img")!);
    this.dialog.style.visibility = "";
    this.closeBtn.focus({ preventScroll: true });
    await settle(runs);
    // the end state is the resting layout, so releasing the animations is seamless.
    for (const a of runs) a.cancel();

    if (!this.dialog.matches(":modal")) {
      // a tall gallery can push the spread past the viewport; bring it fully into view.
      const r = this.spread.getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight) {
        this.spread.scrollIntoView({ block: "nearest", behavior: reduceMotion.matches ? "auto" : "smooth" });
      }
    }
    if (data.place) this.showMap(data.place);
  }

  async close(animate = true): Promise<void> {
    if (!this.isOpen || this.closing) return;
    this.closing = true;
    const tile = this.tile;
    const tileImg = tile?.querySelector("img");

    const runs =
      animate && !reduceMotion.matches && tileImg && tileImg.getBoundingClientRect().height > 0
        ? this.animate("out", tileImg)
        : [];
    await settle(runs);
    this.dialog.close();
    // released only after closing, so the open viewer never flashes back for a frame.
    for (const a of runs) a.cancel();
    this.grid.inert = false;
    this.gallery.classList.remove("viewing");
    tile?.focus({ preventScroll: true });
    this.tile = null;
    this.closing = false;
  }

  /**
   * Runs on the live elements (not view-transition snapshots, which drop
   * backdrop-filter and make the frosted glass pop): the photo flies between its
   * tile and the spread, the glass layer fades with its blur intact, and the
   * panel slides beside or below.
   */
  private animate(dir: "in" | "out", tileImg: HTMLImageElement): Animation[] {
    const photoRect = this.photo.getBoundingClientRect();
    if (!photoRect.width || !photoRect.height) return [];
    const tileFrame = overTile(photoRect, tileImg.getBoundingClientRect());
    const opening = dir === "in";
    const order = <T>(a: T, b: T): T[] => (opening ? [a, b] : [b, a]);
    const slide = phone.matches ? "translateY(32px)" : "translateX(28px)";

    const runs = [
      this.photo.animate(order(tileFrame, AT_REST), {
        duration: opening ? OPEN_MS : CLOSE_MS,
        easing: opening ? EASE_OUT : EASE_IN_OUT,
        fill: "both",
      }),
      this.dialog.animate(order({ opacity: 0 }, { opacity: 1 }), {
        pseudoElement: "::before",
        duration: opening ? 380 : 360,
        easing: opening ? EASE_OUT : "ease-in",
        fill: "both",
      }),
      this.closeBtn.animate(order({ opacity: 0 }, { opacity: 1 }), {
        duration: 240,
        delay: opening ? 200 : 0,
        easing: "ease-out",
        fill: "both",
      }),
    ];
    if (!this.panel.hidden) {
      runs.push(
        this.panel.animate(order({ opacity: 0, transform: slide }, { opacity: 1, transform: "none" }), {
          duration: opening ? 460 : 260,
          delay: opening ? 90 : 0,
          easing: opening ? "cubic-bezier(0.16, 1, 0.3, 1)" : "ease-in",
          fill: "both",
        }),
      );
    }
    return runs;
  }

  private fill(data: PhotoData): void {
    this.photo.src = data.src;
    this.photo.alt = data.alt;

    this.title.textContent = data.title ?? "";
    this.title.hidden = !data.title;

    this.story.replaceChildren(
      ...(data.story ?? "")
        .split(/\n\s*\n/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((text) => Object.assign(document.createElement("p"), { textContent: text })),
    );
    this.story.hidden = !data.story;

    this.place.hidden = !data.place;
    this.placeName.textContent = data.place?.name ?? "";
    // "Mt Fuji" under a "Mt Fuji" title says nothing new; the map failing brings it back.
    this.placeCaption.hidden = !!data.place && data.place.name === data.title;

    const hasPanel = !!(data.title || data.story || data.place);
    this.panel.hidden = !hasPanel;
    this.spread.classList.toggle("no-panel", !hasPanel);
    this.spread.classList.toggle("title-only", !!data.title && !data.story && !data.place);
    this.dialog.setAttribute("aria-label", data.title || data.alt || "Photo");
  }

  private show(): void {
    if (phone.matches) {
      this.dialog.showModal();
    } else {
      this.dialog.show();
      this.grid.inert = true;
    }
    this.gallery.classList.add("viewing");
  }

  private showMap(place: NonNullable<PhotoData["place"]>): void {
    mapModule ??= import("./photo-map");
    this.map ??= mapModule.then((m) => m.createPhotoMap(this.mapEl));
    this.map
      .then((map) => map.show(place.lat, place.lng, place.zoom ?? DEFAULT_ZOOM, place.name))
      .catch(() => {
        // no map (offline, blocked): the place name still says where.
        this.mapEl.hidden = true;
        this.placeCaption.hidden = false;
      });
  }
}

const viewers = new Map<Element, Viewer>();
for (const gallery of document.querySelectorAll<HTMLElement>(".gallery")) {
  viewers.set(gallery, new Viewer(gallery));
}

// switching between the phone and desktop layouts while open would strand the dialog.
phone.addEventListener("change", () => {
  for (const v of viewers.values()) v.close(false);
});

// --- deep links --------------------------------------------------------------

// a link like /photos#japan-2023 (from the About page) arrives with that trip open
function openLinkedTrip(): void {
  const linked = location.hash ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
  if (!linked?.classList.contains("trip")) return;
  const toggle = linked.querySelector<HTMLButtonElement>(".trip-toggle");
  if (toggle?.getAttribute("aria-expanded") !== "true") toggle?.click();
}
openLinkedTrip();
addEventListener("hashchange", openLinkedTrip);
