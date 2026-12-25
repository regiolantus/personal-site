// photos page: a notebook. the contents page lists every post; the facing page
// shows the one turned to, picked by the URL hash (/photos#japan-2023). on
// phones the two pages take turns: the contents, then a post on its own. a
// viewer opens any photo with its caption panel (title, story, map pin):
// inside the notebook on desktop, as a full-screen modal dialog on phones.
import type { PhotoMap } from "./photo-map";

interface PhotoData {
  src: string;
  alt: string;
  title?: string;
  titleLang?: string;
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

  constructor(private readonly notebook: HTMLElement) {
    const $ = <T extends Element>(sel: string) => notebook.querySelector<T>(sel)!;
    this.grid = $(".notebook-pages");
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
    // modal dialogs fire "cancel" on Esc; the in-notebook one needs its own key handler.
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
      // a tall notebook can push the spread past the viewport; bring it fully into view.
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
    this.notebook.classList.remove("viewing");
    tile?.focus({ preventScroll: true });
    this.tile = null;
    this.closing = false;
  }

  /**
   * Runs on the live elements, not view-transition snapshots: the photo flies
   * between its tile and the spread, the paper page fades in over the
   * notebook, and the panel slides beside or below.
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

    // the title's own-language words are marked as such; its english stays english.
    this.title.replaceChildren(
      ...(data.title ?? "")
        .split(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+)/u)
        .map((text, i) =>
          i % 2 && data.titleLang
            ? Object.assign(document.createElement("span"), { lang: data.titleLang, textContent: text })
            : text,
        ),
    );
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
    this.notebook.classList.add("viewing");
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


// --- notebook ------------------------------------------------------------------

const notebook = document.querySelector<HTMLElement>(".notebook");
if (notebook) setUpNotebook(notebook);

function setUpNotebook(notebook: HTMLElement): void {
  const viewer = new Viewer(notebook);
  const pages = notebook.querySelector<HTMLElement>(".pages-post")!;
  const posts = new Map([...notebook.querySelectorAll<HTMLElement>(".post")].map((p) => [p.id, p]));
  const rows = new Map([...notebook.querySelectorAll<HTMLAnchorElement>(".row")].map((r) => [r.dataset.slug!, r]));
  const newest = notebook.dataset.newest!;
  // the inline script in photos.astro already turned to the linked post.
  let current = [...posts.values()].find((p) => !p.hidden)?.id ?? "";
  // a page turn still waiting on its view transition; a newer turn wins over it.
  let pending: ViewTransition | null = null;
  let turnId = 0;
  const cancelPending = () => {
    turnId++;
    pending?.skipTransition();
    pending = null;
  };

  const linked = (): string => {
    const slug = decodeURIComponent(location.hash.slice(1));
    return posts.has(slug) ? slug : "";
  };

  function markRow(): void {
    for (const [slug, row] of rows) {
      const on = slug === current;
      row.classList.toggle("sketch-lite", on);
      if (on) row.setAttribute("aria-current", "true");
      else row.removeAttribute("aria-current");
    }
  }

  /** turns to a post, or on phones with no post to the contents. */
  function turnTo(slug: string): void {
    const open = slug || (phone.matches ? "" : newest);
    current = open;
    notebook.dataset.view = open ? "post" : "contents";
    for (const [id, post] of posts) post.hidden = id !== open;
    markRow();
  }

  /**
   * desktop: the chosen row's cover print travels into the big print on the
   * facing page while the old page gives way. a view transition, since the two
   * prints are different elements in different columns.
   */
  function turnWithMotion(slug: string): Promise<unknown> {
    cancelPending();
    const cover = rows.get(slug)?.querySelector<HTMLElement>(".row-cover");
    const lead = posts.get(slug)?.querySelector<HTMLElement>(".lead img");
    const pageTop = pages.getBoundingClientRect().top;
    // a turn that needs a scroll, or one nobody should see move, just swaps.
    if (phone.matches || reduceMotion.matches || !document.startViewTransition || !cover || !lead || pageTop < 0) {
      turnTo(slug);
      if (phone.matches || pageTop < 0) scrollToNotebook();
      return Promise.resolve();
    }
    const id = turnId;
    cover.style.viewTransitionName = "post-cover";
    const turn = document.startViewTransition(() => {
      cover.style.viewTransitionName = "";
      if (id !== turnId) return;
      lead.style.viewTransitionName = "post-cover";
      turnTo(slug);
    });
    pending = turn;
    turn.finished.finally(() => {
      cover.style.viewTransitionName = "";
      lead.style.viewTransitionName = "";
      if (pending === turn) pending = null;
    });
    return turn.updateCallbackDone.catch(() => {});
  }

  function scrollToNotebook(): void {
    // the phone top bar is sticky; the notebook's scroll-margin keeps it clear.
    notebook.scrollIntoView({ block: "start" });
  }

  async function go(link: HTMLAnchorElement): Promise<void> {
    const slug = link.dataset.slug!;
    if (slug === current) return;
    const fromContents = link.classList.contains("row");
    await viewer.close(false);
    history.pushState({ fromContents }, "", `#${slug}`);
    await turnWithMotion(slug);
    if (current !== slug) return;
    // keep the keyboard where it was: a desktop row stays focused beside the
    // page it opened; a turn button hands over to the same button on the new
    // page, so it can be pressed again; on phones the contents are gone, so
    // focus lands on the post's title.
    if (fromContents && !phone.matches) return;
    const post = posts.get(slug)!;
    const turns = [...link.parentElement!.children];
    const twin = !fromContents && post.querySelectorAll<HTMLElement>(".post-turn .turn")[turns.indexOf(link)];
    (twin instanceof HTMLAnchorElement ? twin : post.querySelector<HTMLElement>(".post-title"))?.focus({ preventScroll: true });
  }

  // rows and prev/next are plain links; with js they turn the page in place.
  notebook.addEventListener("click", (e) => {
    const me = e as MouseEvent;
    if (me.defaultPrevented || me.button !== 0 || me.metaKey || me.ctrlKey || me.shiftKey || me.altKey) return;
    const link = (e.target as Element).closest<HTMLAnchorElement>("a.row, a.turn, a.post-back");
    if (!link) return;
    e.preventDefault();
    if (link.classList.contains("post-back")) {
      // back the way they came when they came from the contents; otherwise
      // (a shared link) swap the post for the contents without a new entry.
      if ((history.state as { fromContents?: boolean } | null)?.fromContents) history.back();
      else {
        history.replaceState(null, "", location.pathname + location.search);
        cancelPending();
        turnTo("");
        scrollToNotebook();
      }
      return;
    }
    go(link);
  });

  // the browser's back and forward, and a hash typed or linked on the page.
  const follow = async () => {
    const slug = linked();
    if (slug === current && (slug || !phone.matches)) return;
    cancelPending();
    await viewer.close(false);
    turnTo(slug);
    if (phone.matches) scrollToNotebook();
  };
  addEventListener("popstate", follow);
  addEventListener("hashchange", follow);

  // phone and desktop disagree on what "no post" shows; a stranded dialog can't survive the switch either.
  phone.addEventListener("change", () => {
    cancelPending();
    viewer.close(false);
    turnTo(linked() || (phone.matches ? "" : current));
  });

  // the kind tabs narrow the contents to one kind.
  const tabs = [...notebook.querySelectorAll<HTMLButtonElement>(".kind-tab")];
  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      const kind = tab.dataset.kind!;
      for (const t of tabs) t.setAttribute("aria-pressed", String(t === tab));
      for (const group of notebook.querySelectorAll<HTMLElement>(".kind-group")) {
        group.hidden = kind !== "all" && group.dataset.kind !== kind;
      }
    });
  }

  markRow();
}
