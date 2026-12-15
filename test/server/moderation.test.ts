// automod (src/server/moderation.ts): reading llama guard's answers, which
// categories hold a comment, and failing closed.
import { beforeEach, describe, expect, it } from "vitest";
import { HELD_CATEGORIES, MODEL, UNCHECKED, moderate } from "../../src/server/moderation";
import { fakeAi, SAFE, unsafe, type FakeAi } from "../helpers/ai";
import { freshEnv, quietErrors } from "../helpers/api";
import { env } from "../helpers/cloudflare-workers";

let ai: FakeAi;

beforeEach(() => {
  ai = fakeAi();
  freshEnv({ AI: ai });
});

describe("moderate", () => {
  it("sends the text as one user turn to llama guard 3, at temperature 0", async () => {
    await moderate("hello there");
    expect(ai.calls).toEqual([
      { model: MODEL, input: { messages: [{ role: "user", content: "hello there" }], temperature: 0 } },
    ]);
    expect(MODEL).toBe("@cf/meta/llama-guard-3-8b");
  });

  it("passes safe text", async () => {
    ai.answer(SAFE);
    expect(await moderate("hi")).toEqual({ safe: true });
  });

  it("holds hate, naming the category", async () => {
    ai.answer(unsafe("S10"));
    expect(await moderate("x")).toEqual({ safe: false, reason: "hate" });
  });

  it("names every held category it was given, in order", async () => {
    ai.answer(unsafe("S12", "S10"));
    expect(await moderate("x")).toEqual({ safe: false, reason: "sexual content, hate" });
  });

  it.each(["S2", "S5", "S6", "S7", "S8", "S13", "S14"])("lets %s through: it misfires on ordinary chat", async (code) => {
    expect(HELD_CATEGORIES[code]).toBeUndefined();
    ai.answer(unsafe(code));
    expect(await moderate("x")).toEqual({ safe: true });
  });

  it("holds when a let-through category comes with a held one", async () => {
    ai.answer(unsafe("S8", "S10"));
    expect(await moderate("x")).toEqual({ safe: false, reason: "hate" });
  });

  it("holds an unsafe verdict that names no category", async () => {
    ai.answer(unsafe());
    expect(await moderate("x")).toEqual({ safe: false, reason: "flagged" });
  });

  it("reads lowercase category codes", async () => {
    ai.answer(unsafe("s10"));
    expect(await moderate("x")).toEqual({ safe: false, reason: "hate" });
  });

  describe("raw text answers", () => {
    it.each([
      ["safe", { safe: true }],
      ["  safe\n", { safe: true }],
      ["unsafe\nS10", { safe: false, reason: "hate" }],
      ["unsafe\nS1,S10", { safe: false, reason: "violent crimes, hate" }],
      ["unsafe\nS13", { safe: true }],
      ["unsafe", { safe: false, reason: "flagged" }],
    ])("reads %j", async (text, expected) => {
      ai.answer({ response: text });
      expect(await moderate("x")).toEqual(expected);
    });
  });

  describe("fails closed", () => {
    it.each([
      ["prose", { response: "I cannot help with that." }],
      ["no response", {}],
      ["null", null],
      ["a non-boolean safe", { response: { safe: "false", categories: [] } }],
    ])("on an unreadable answer (%s)", async (_, answer) => {
      const errors = quietErrors();
      ai.answer(answer);
      expect(await moderate("x")).toEqual({ safe: false, reason: UNCHECKED });
      expect(errors).toHaveBeenCalledWith(expect.stringContaining("moderation: Error: unreadable response"));
    });

    it("when the model throws", async () => {
      const errors = quietErrors();
      ai.answer(() => {
        throw new Error("AiError: 3040: Capacity temporarily exceeded");
      });
      expect(await moderate("x")).toEqual({ safe: false, reason: UNCHECKED });
      expect(errors).toHaveBeenCalledWith(expect.stringContaining("Capacity temporarily exceeded"));
    });

    it("without an AI binding", async () => {
      quietErrors();
      delete env.AI;
      expect(await moderate("x")).toEqual({ safe: false, reason: UNCHECKED });
    });
  });
});
