// loads and posts comments for current page via /api/comments, and, where the
// Comments component offers it, sends private messages via /api/messages.
// bundled by astro into pages using the Comments component
import type {
  CommentPostResponse,
  CommentsListResponse,
  MessagePostResponse,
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
  const ownerName = section.dataset.ownerName ?? "the owner";
  const maxComment = Number(section.dataset.maxComment) || 2000;
  const maxMessage = Number(section.dataset.maxMessage) || maxComment;
  const list = section.querySelector<HTMLUListElement>(".comments-list");
  const empty = section.querySelector<HTMLElement>(".comments-empty");
  const form = section.querySelector<HTMLFormElement>(".comments-form");
  const status = section.querySelector<HTMLElement>(".comments-status");
  const button = form?.querySelector<HTMLButtonElement>("button[type=submit]");
  if (!list || !empty || !form || !status || !button) return;

  // optional parts: the public / private choice, and the owner's view
  const visibility = form.querySelector<HTMLFieldSetElement>(".comments-visibility");
  const contact = form.querySelector<HTMLElement>(".comments-contact");
  const bodyLabel = form.querySelector<HTMLElement>(".comments-body-label");
  const bodyField = form.querySelector<HTMLTextAreaElement>("textarea[name=body]");
  const ownerNote = form.querySelector<HTMLElement>(".comments-owner-note");
  const captcha = form.querySelector<HTMLElement>(".cf-turnstile");

  let viewerIsOwner = false;

  function isPrivate(): boolean {
    // reads .checked rather than querying :checked, which happy-dom (the tests)
    // answers from a cache that a click doesn't clear.
    return form!.querySelector<HTMLInputElement>("input[name=visibility][value=private]")?.checked === true;
  }

  /** labels and limits follow the public / private choice. */
  function syncMode(): void {
    const priv = isPrivate();
    if (contact) contact.hidden = !priv;
    if (bodyLabel) bodyLabel.textContent = priv ? "Message" : "Comment";
    if (bodyField) bodyField.maxLength = priv ? maxMessage : maxComment;
    button!.textContent = priv ? `Send to ${ownerName}` : "Post comment";
  }

  /** the owner skips the captcha, and has no one to send private messages to. */
  function enterOwnerMode(): void {
    viewerIsOwner = true;
    section!.classList.add("is-owner-view");
    if (ownerNote) ownerNote.hidden = false;
    if (captcha) captcha.hidden = true;
    if (visibility) {
      visibility.hidden = true;
      const pub = visibility.querySelector<HTMLInputElement>("input[value=public]");
      if (pub) pub.checked = true;
    }
    form!.querySelector<HTMLInputElement>("input[name=name]")?.setAttribute("placeholder", ownerName);
    syncMode();
  }

  function renderComment(c: SiteComment): void {
    const li = document.createElement("li");
    // a small drawn note (.sketch-lite, src/styles/sketch.css)
    li.className = "comment sketch-lite";
    if (c.owner) li.classList.add("comment-owner");

    const meta = document.createElement("div");
    meta.className = "comment-meta";
    const name = document.createElement("strong");
    name.textContent = c.name;
    meta.append(name);
    if (c.owner) {
      const badge = document.createElement("span");
      badge.className = "comment-badge";
      badge.textContent = "owner";
      badge.title = `${ownerName}, who runs this site`;
      meta.append(" ", badge);
    }
    const time = document.createElement("time");
    time.dateTime = c.created_at;
    time.textContent = new Date(c.created_at).toLocaleString();
    meta.append(" · ", time);
    if (c.discord) meta.append(" · via Discord");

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
      if (data.viewerIsOwner) enterOwnerMode();
    } catch {
      status!.textContent = "Comments could not be loaded.";
    }
  }

  async function postJson<T>(url: string, payload: unknown): Promise<{ res: Response; data: T }> {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return { res, data: (await res.json()) as T };
  }

  /** clears the fields but keeps the public / private choice for the next one. */
  function clearForm(priv: boolean): void {
    form!.reset();
    const choice = form!.querySelector<HTMLInputElement>(`input[name=visibility][value=${priv ? "private" : "public"}]`);
    if (choice) choice.checked = true;
    syncMode();
  }

  // on each radio, not the fieldset: not every dom bubbles a radio's change event.
  visibility?.querySelectorAll("input[name=visibility]").forEach((radio) => radio.addEventListener("change", syncMode));
  if (visibility) syncMode();

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const fd = new FormData(form);
    const token = fd.get("cf-turnstile-response");
    if (!token && !viewerIsOwner) {
      status.textContent = "Please complete the captcha.";
      return;
    }

    button.disabled = true;
    const priv = isPrivate();
    const fallback = priv ? "Could not send message." : "Could not post comment.";

    try {
      if (priv) {
        status.textContent = "Sending…";
        const { res, data } = await postJson<MessagePostResponse>("/api/messages", {
          name: fd.get("name"),
          contact: fd.get("contact"),
          body: fd.get("body"),
          token,
        });
        if (!res.ok || !data.sent) throw new Error(data.error || fallback);
        clearForm(true);
        status.textContent = `Sent! Only ${ownerName} can read it.`;
      } else {
        status.textContent = "Posting…";
        const { res, data } = await postJson<CommentPostResponse>("/api/comments", {
          page,
          name: fd.get("name"),
          body: fd.get("body"),
          token,
        });
        if (res.ok && data.held) {
          clearForm(false);
          status.textContent = `Thanks! Your comment is waiting for ${ownerName} to review it.`;
        } else if (res.ok && data.comment) {
          renderComment(data.comment);
          clearForm(false);
          status.textContent = "Comment posted";
        } else {
          throw new Error(data.error || fallback);
        }
      }
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : fallback;
    } finally {
      button.disabled = false;
      // a turnstile token is single-use, so the next post needs a fresh one.
      if (!viewerIsOwner) window.turnstile?.reset(captcha ?? undefined);
    }
  });

  load();
})();
