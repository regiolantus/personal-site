// loads and posts comments for current page via /api/comments
// bundled by astro into pages using the Comments component
import type {
  CommentPostResponse,
  CommentsListResponse,
  SiteComment,
} from "../types/comments";

declare global {
  interface Window {
    // added by turnstile script (challenges.cloudflare.com/turnstile/v0/api.js)
    turnstile?: { reset(widget?: string | HTMLElement): void };
  }
}

(function () {
  const section = document.getElementById("comments");
  if (!section) return;

  const page = section.dataset.page ?? location.pathname;
  const list = section.querySelector<HTMLUListElement>(".comments-list");
  const empty = section.querySelector<HTMLElement>(".comments-empty");
  const form = section.querySelector<HTMLFormElement>(".comments-form");
  const status = section.querySelector<HTMLElement>(".comments-status");
  const button = form?.querySelector<HTMLButtonElement>("button[type=submit]");
  if (!list || !empty || !form || !status || !button) return;

  function renderComment(c: SiteComment): void {
    const li = document.createElement("li");
    // a small drawn note (.sketch-lite, src/styles/sketch.css)
    li.className = "comment sketch-lite";

    const meta = document.createElement("div");
    meta.className = "comment-meta";
    const name = document.createElement("strong");
    name.textContent = c.name;
    const time = document.createElement("time");
    time.dateTime = c.created_at;
    time.textContent = new Date(c.created_at).toLocaleString();
    meta.append(name, " · ", time);

    const body = document.createElement("p");
    body.className = "comment-body";
    body.textContent = c.body;

    li.append(meta, body);
    list!.append(li);
    empty!.hidden = true;
  }

  async function load(): Promise<void> {
    try {
      const res = await fetch("/api/comments?page=" + encodeURIComponent(page));
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as CommentsListResponse;
      list!.replaceChildren();
      data.comments.forEach(renderComment);
      empty!.hidden = data.comments.length > 0;
    } catch {
      status!.textContent = "Comments could not be loaded.";
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const fd = new FormData(form);
    const token = fd.get("cf-turnstile-response");
    if (!token) {
      status.textContent = "Please complete the captcha.";
      return;
    }

    button.disabled = true;

    // post comment
    status.textContent = "Posting…";
    try {
      const res = await fetch("/api/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          page,
          name: fd.get("name"),
          body: fd.get("body"),
          token,
        }),
      });
      const data = (await res.json()) as CommentPostResponse;
      if (!res.ok || !data.comment) {
        throw new Error(data.error || "Could not post comment.");
      }
      renderComment(data.comment);
      form.reset();
      status.textContent = "Comment posted";
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : "Could not post comment.";
    } finally {
      button.disabled = false;
      window.turnstile?.reset();
    }
  });

  load();
})();
