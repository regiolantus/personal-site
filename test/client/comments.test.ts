// the comments widget (src/scripts/comments.ts) on the rendered Comments component.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SiteComment } from "../../src/types/comments";
import { json, mockFetch, type FetchMock } from "../helpers/fetch";
import { $, flush, mountFixture, runScript } from "./dom";

const load = () => import("../../src/scripts/comments");

const existing: SiteComment[] = [
  { id: 1, name: "Ada", body: "First!", created_at: "2026-01-01T10:00:00.000Z", owner: false },
  { id: 2, name: "Anon", body: "Second", created_at: "2026-01-02T10:00:00.000Z", owner: false },
];

let net: FetchMock;
let turnstileReset: ReturnType<typeof vi.fn<(widget?: string | HTMLElement) => void>>;

beforeEach(() => {
  mountFixture("comments");
  net = mockFetch();
  turnstileReset = vi.fn<(widget?: string | HTMLElement) => void>();
  window.turnstile = { reset: turnstileReset };
});

function listed(): { name: string; body: string; time: string | null }[] {
  return [...document.querySelectorAll(".comments-list .comment")].map((li) => ({
    name: $(".comment-meta strong", li).textContent!,
    body: $(".comment-body", li).textContent!,
    time: $("time", li).getAttribute("datetime"),
  }));
}

/** what the turnstile widget adds to the form once the captcha is solved. */
function solveCaptcha(token = "tok-abc") {
  const input = document.createElement("input");
  input.type = "hidden";
  input.name = "cf-turnstile-response";
  input.value = token;
  $(".cf-turnstile").append(input);
}

function fill(name: string, body: string) {
  $<HTMLInputElement>("input[name=name]").value = name;
  $<HTMLTextAreaElement>("textarea[name=body]").value = body;
}

function submit() {
  $<HTMLFormElement>(".comments-form").dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
}

const status = () => $(".comments-status").textContent;

describe("loading", () => {
  it("lists the page's comments", async () => {
    net.on((u) => u.pathname === "/api/comments", { comments: existing });
    await runScript(load);
    expect(new URL(net.requests[0].url).searchParams.get("page")).toBe("/about");
    expect(listed()).toEqual([
      { name: "Ada", body: "First!", time: "2026-01-01T10:00:00.000Z" },
      { name: "Anon", body: "Second", time: "2026-01-02T10:00:00.000Z" },
    ]);
    expect($(".comments-empty").hidden).toBe(true);
  });

  it("shows the empty note when there are none", async () => {
    net.on((u) => u.pathname === "/api/comments", { comments: [] });
    await runScript(load);
    expect(listed()).toEqual([]);
    expect($(".comments-empty").hidden).toBe(false);
  });

  it("encodes the page in the query", async () => {
    $("#comments").dataset.page = "/a page?&x=1";
    net.on((u) => u.pathname === "/api/comments", { comments: [] });
    await runScript(load);
    expect(new URL(net.requests[0].url).searchParams.get("page")).toBe("/a page?&x=1");
  });

  it("falls back to the current path without data-page", async () => {
    delete $("#comments").dataset.page;
    history.replaceState(null, "", "/photos");
    net.on((u) => u.pathname === "/api/comments", { comments: [] });
    await runScript(load);
    expect(new URL(net.requests[0].url).searchParams.get("page")).toBe("/photos");
  });

  it("renders comment text as text, never as markup", async () => {
    const evil = `<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>`;
    net.on((u) => u.pathname === "/api/comments", {
      comments: [{ id: 3, name: "<b>bold</b>", body: evil, created_at: "2026-01-01T00:00:00Z" }],
    });
    await runScript(load);
    expect(listed()[0]).toMatchObject({ name: "<b>bold</b>", body: evil });
    expect(document.querySelector(".comments-list img, .comments-list script, .comments-list b")).toBeNull();
    expect((window as any).__pwned).toBeUndefined();
  });

  it.each([
    ["a server error", () => json({ error: "Internal error" }, 500)],
    ["a network failure", () => { throw new TypeError("Failed to fetch"); }],
    ["a non-JSON answer", () => new Response("<html>oops</html>")],
  ])("says so on %s", async (_, handler) => {
    net.on((u) => u.pathname === "/api/comments", handler);
    await runScript(load);
    expect(status()).toBe("Comments could not be loaded.");
  });

  it("does nothing on a page without the comments section", async () => {
    document.body.innerHTML = "<main>no comments here</main>";
    await runScript(load);
    expect(net.requests).toHaveLength(0);
  });
});

describe("posting", () => {
  beforeEach(() => {
    net.onMethod("GET", (u) => u.pathname === "/api/comments", { comments: [] });
  });

  it("asks for the captcha first and sends nothing without it", async () => {
    await runScript(load);
    fill("Ada", "Hello");
    submit();
    await flush();
    expect(status()).toBe("Please complete the captcha.");
    expect(net.requests.filter((r) => r.method === "POST")).toHaveLength(0);
  });

  it("posts the page, name, body and captcha token as JSON", async () => {
    net.onMethod("POST", (u) => u.pathname === "/api/comments", (req) =>
      json({ comment: { id: 9, name: "Ada", body: "Hello", created_at: "2026-02-01T00:00:00Z" } }, 201)
    );
    await runScript(load);
    fill("Ada", "Hello");
    solveCaptcha("tok-xyz");
    submit();
    await flush();
    const post = net.requests.find((r) => r.method === "POST")!;
    expect(post.headers.get("Content-Type")).toBe("application/json");
    expect(await post.json()).toEqual({ page: "/about", name: "Ada", body: "Hello", token: "tok-xyz" });
  });

  it("shows the new comment, clears the form and resets the captcha", async () => {
    net.onMethod("POST", (u) => u.pathname === "/api/comments", json({
      comment: { id: 9, name: "Ada", body: "Hello", created_at: "2026-02-01T00:00:00.000Z" },
    }, 201));
    await runScript(load);
    fill("Ada", "Hello");
    solveCaptcha();
    submit();
    await flush();
    expect(listed()).toEqual([{ name: "Ada", body: "Hello", time: "2026-02-01T00:00:00.000Z" }]);
    expect($(".comments-empty").hidden).toBe(true);
    expect(status()).toBe("Comment posted");
    expect($<HTMLTextAreaElement>("textarea[name=body]").value).toBe("");
    expect($<HTMLInputElement>("input[name=name]").value).toBe("");
    expect($<HTMLButtonElement>("button[type=submit]").disabled).toBe(false);
    expect(turnstileReset).toHaveBeenCalledOnce();
  });

  it("appends after the existing comments", async () => {
    net.onMethod("GET", (u) => u.pathname === "/api/comments", { comments: existing });
    net.onMethod("POST", (u) => u.pathname === "/api/comments", json({
      comment: { id: 9, name: "Zed", body: "Third", created_at: "2026-02-01T00:00:00.000Z" },
    }, 201));
    await runScript(load);
    fill("Zed", "Third");
    solveCaptcha();
    submit();
    await flush();
    expect(listed().map((c) => c.body)).toEqual(["First!", "Second", "Third"]);
  });

  it("disables the button while posting", async () => {
    let answer!: (r: Response) => void;
    net.onMethod("POST", (u) => u.pathname === "/api/comments", () => new Promise<Response>((r) => (answer = r)));
    await runScript(load);
    fill("", "Hello");
    solveCaptcha();
    submit();
    await flush();
    expect($<HTMLButtonElement>("button[type=submit]").disabled).toBe(true);
    expect(status()).toBe("Posting…");
    answer(json({ comment: { id: 1, name: "Anon", body: "Hello", created_at: "2026-02-01T00:00:00Z" } }, 201));
    await flush();
    expect($<HTMLButtonElement>("button[type=submit]").disabled).toBe(false);
  });

  it("shows the server's reason and keeps the draft when refused", async () => {
    net.onMethod("POST", (u) => u.pathname === "/api/comments", json({ error: "Captcha check failed, please try again" }, 403));
    await runScript(load);
    fill("Ada", "Keep me");
    solveCaptcha();
    submit();
    await flush();
    expect(status()).toBe("Captcha check failed, please try again");
    expect($<HTMLTextAreaElement>("textarea[name=body]").value).toBe("Keep me");
    expect(listed()).toEqual([]);
    expect($<HTMLButtonElement>("button[type=submit]").disabled).toBe(false);
    // a turnstile token is single-use, so a retry needs a fresh one.
    expect(turnstileReset).toHaveBeenCalledOnce();
  });

  it("shows a generic message for an error without a reason", async () => {
    net.onMethod("POST", (u) => u.pathname === "/api/comments", json({}, 500));
    await runScript(load);
    fill("Ada", "Hi");
    solveCaptcha();
    submit();
    await flush();
    expect(status()).toBe("Could not post comment.");
  });

  it("recovers from a network failure", async () => {
    net.onMethod("POST", (u) => u.pathname === "/api/comments", () => {
      throw new TypeError("Failed to fetch");
    });
    await runScript(load);
    fill("Ada", "Hi");
    solveCaptcha();
    submit();
    await flush();
    expect(status()).toBe("Failed to fetch");
    expect($<HTMLButtonElement>("button[type=submit]").disabled).toBe(false);
    expect($<HTMLTextAreaElement>("textarea[name=body]").value).toBe("Hi");
  });

  it("recovers from a non-JSON error page", async () => {
    net.onMethod("POST", (u) => u.pathname === "/api/comments", new Response("<html>502</html>", { status: 502 }));
    await runScript(load);
    fill("Ada", "Hi");
    solveCaptcha();
    submit();
    await flush();
    expect(status()).not.toBe("Posting…");
    expect(status()).not.toBe("");
    expect($<HTMLButtonElement>("button[type=submit]").disabled).toBe(false);
  });

  it("works when the turnstile script has not loaded", async () => {
    delete window.turnstile;
    net.onMethod("POST", (u) => u.pathname === "/api/comments", json({
      comment: { id: 1, name: "Anon", body: "Hi", created_at: "2026-02-01T00:00:00Z" },
    }, 201));
    await runScript(load);
    fill("", "Hi");
    solveCaptcha();
    submit();
    await flush();
    expect(status()).toBe("Comment posted");
  });
});

describe("the owner", () => {
  const ownerComment: SiteComment = {
    id: 3, name: "Regi", body: "Thanks!", created_at: "2026-01-03T10:00:00.000Z", owner: true,
  };

  it("marks the owner's comments with a badge, and only theirs", async () => {
    net.on((u) => u.pathname === "/api/comments", { comments: [...existing, ownerComment], viewerIsOwner: false });
    await runScript(load);
    const items = [...document.querySelectorAll(".comments-list .comment")];
    expect(items.map((li) => li.classList.contains("comment-owner"))).toEqual([false, false, true]);
    expect(items.map((li) => li.querySelector(".comment-badge")?.textContent ?? null)).toEqual([null, null, "owner"]);
    expect(listed()[2]).toMatchObject({ name: "Regi", body: "Thanks!" });
  });

  it("says which comments came from discord", async () => {
    net.on((u) => u.pathname === "/api/comments", { comments: [existing[0], { ...existing[1], discord: true }], viewerIsOwner: false });
    await runScript(load);
    const metas = [...document.querySelectorAll(".comment-meta")].map((m) => m.textContent!.includes("via Discord"));
    expect(metas).toEqual([false, true]);
  });

  it("shows visitors the captcha and no owner note", async () => {
    net.on((u) => u.pathname === "/api/comments", { comments: [], viewerIsOwner: false });
    await runScript(load);
    expect($(".cf-turnstile").hidden).toBe(false);
    expect($(".comments-owner-note").hidden).toBe(true);
  });

  describe("signed in", () => {
    beforeEach(() => {
      net.onMethod("GET", (u) => u.pathname === "/api/comments", { comments: [], viewerIsOwner: true });
    });

    it("hides the captcha, shows the owner note and suggests the owner's name", async () => {
      await runScript(load);
      expect($(".cf-turnstile").hidden).toBe(true);
      expect($(".comments-owner-note").hidden).toBe(false);
      expect($<HTMLInputElement>("input[name=name]").placeholder).toBe("Regi");
    });

    it("posts without a captcha token, and leaves the captcha alone", async () => {
      net.onMethod("POST", (u) => u.pathname === "/api/comments", json({ comment: ownerComment }, 201));
      await runScript(load);
      fill("", "Thanks!");
      submit();
      await flush();
      const post = net.requests.find((r) => r.method === "POST")!;
      expect(await post.json()).toEqual({ page: "/about", name: "", body: "Thanks!", token: null });
      expect(status()).toBe("Comment posted");
      expect($(".comment-owner .comment-badge").textContent).toBe("owner");
      expect(turnstileReset).not.toHaveBeenCalled();
    });
  });
});

describe("held for review", () => {
  it("says the comment awaits review, clears the form and shows nothing", async () => {
    net.onMethod("GET", (u) => u.pathname === "/api/comments", { comments: [] });
    net.onMethod("POST", (u) => u.pathname === "/api/comments", json({ held: true }, 202));
    await runScript(load);
    fill("Troll", "something nasty");
    solveCaptcha();
    submit();
    await flush();
    expect(status()).toBe("Thanks! Your comment is waiting for Regi to review it.");
    expect(listed()).toEqual([]);
    expect($(".comments-empty").hidden).toBe(false);
    expect($<HTMLTextAreaElement>("textarea[name=body]").value).toBe("");
    expect(turnstileReset).toHaveBeenCalledOnce();
  });
});

describe("private messages", () => {
  beforeEach(() => {
    mountFixture("comments-private");
    net.onMethod("GET", (u) => u.pathname === "/api/comments", { comments: [] });
  });

  function choose(value: "public" | "private") {
    // a click, as a person would: it unchecks the other radio and fires change.
    $<HTMLInputElement>(`input[name=visibility][value=${value}]`).click();
  }

  const contactLabel = () => $(".comments-contact");
  const button = () => $<HTMLButtonElement>("button[type=submit]");

  it("starts public: no reply-to field, comment limits", async () => {
    await runScript(load);
    expect(contactLabel().hidden).toBe(true);
    expect(button().textContent).toBe("Post comment");
    expect($(".comments-body-label").textContent).toBe("Comment");
    expect($<HTMLTextAreaElement>("textarea[name=body]").maxLength).toBe(2000);
  });

  it("switching to private asks how to reply and allows a longer message", async () => {
    await runScript(load);
    choose("private");
    expect(contactLabel().hidden).toBe(false);
    expect(button().textContent).toBe("Send to Regi");
    expect($(".comments-body-label").textContent).toBe("Message");
    expect($<HTMLTextAreaElement>("textarea[name=body]").maxLength).toBe(5000);
    choose("public");
    expect(contactLabel().hidden).toBe(true);
    expect(button().textContent).toBe("Post comment");
  });

  it("sends a private message to /api/messages, never to the comments", async () => {
    net.onMethod("POST", (u) => u.pathname === "/api/messages", json({ sent: true }, 201));
    await runScript(load);
    choose("private");
    fill("Ada", "Just for you");
    $<HTMLInputElement>("input[name=contact]").value = "ada@example.test";
    solveCaptcha("tok-priv");
    submit();
    await flush();
    const posts = net.requests.filter((r) => r.method === "POST");
    expect(posts.map((r) => new URL(r.url).pathname)).toEqual(["/api/messages"]);
    expect(await posts[0].json()).toEqual({
      name: "Ada",
      contact: "ada@example.test",
      body: "Just for you",
      token: "tok-priv",
    });
    expect(status()).toBe("Sent! Only Regi can read it.");
    expect(listed()).toEqual([]);
    expect($<HTMLTextAreaElement>("textarea[name=body]").value).toBe("");
    // stays private for a follow-up
    expect($<HTMLInputElement>("input[value=private]").checked).toBe(true);
    expect(contactLabel().hidden).toBe(false);
    expect(turnstileReset).toHaveBeenCalledOnce();
  });

  it("shows the server's reason and keeps the draft when refused", async () => {
    net.onMethod("POST", (u) => u.pathname === "/api/messages", json({ error: "Captcha check failed, please try again" }, 403));
    await runScript(load);
    choose("private");
    fill("", "Keep me");
    solveCaptcha();
    submit();
    await flush();
    expect(status()).toBe("Captcha check failed, please try again");
    expect($<HTMLTextAreaElement>("textarea[name=body]").value).toBe("Keep me");
  });

  it("falls back to a generic message", async () => {
    net.onMethod("POST", (u) => u.pathname === "/api/messages", json({}, 500));
    await runScript(load);
    choose("private");
    fill("", "Hi");
    solveCaptcha();
    submit();
    await flush();
    expect(status()).toBe("Could not send message.");
  });

  it("hides the private choice from the owner, who posts in public", async () => {
    net.onMethod("GET", (u) => u.pathname === "/api/comments", { comments: [], viewerIsOwner: true });
    await runScript(load);
    expect($(".comments-visibility").hidden).toBe(true);
    expect($<HTMLInputElement>("input[value=public]").checked).toBe(true);
  });
});
