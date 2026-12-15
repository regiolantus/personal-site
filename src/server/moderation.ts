// automod: asks llama guard 3 (workers ai, the AI binding in cloudflare.config.ts)
// whether a visitor's comment or message is harmful.
//
// a comment it flags is held for the owner to review at /inbox instead of going
// live. it fails closed: if the model can't be reached or answers in a way this
// can't read, the comment is held too, so nothing unchecked reaches the site.
import { env } from "cloudflare:workers";
import { logError } from "./log";

export const MODEL = "@cf/meta/llama-guard-3-8b";

/**
 * the llama guard 3 hazard categories that hold a comment, with the reason shown
 * in the inbox. the rest (non-violent crimes, defamation, specialized advice,
 * privacy, intellectual property, elections, code interpreter abuse) misfire on
 * ordinary chat, so they pass.
 */
export const HELD_CATEGORIES: Record<string, string> = {
  S1: "violent crimes",
  S3: "sex-related crimes",
  S4: "child sexual exploitation",
  S9: "indiscriminate weapons",
  S10: "hate",
  S11: "suicide and self-harm",
  S12: "sexual content",
};

/** the reason recorded when the check itself failed. */
export const UNCHECKED = "automod unavailable";

export type Verdict = { safe: true } | { safe: false; reason: string };

/** what llama guard answers: an object, or its raw text ("safe" / "unsafe\nS10,S1"). */
type GuardResponse = { safe?: unknown; categories?: unknown } | string;

export async function moderate(text: string): Promise<Verdict> {
  if (!env.AI) {
    logError("moderation", new Error("no AI binding"));
    return { safe: false, reason: UNCHECKED };
  }
  try {
    const out = (await env.AI.run(MODEL, {
      messages: [{ role: "user", content: text }],
      temperature: 0,
    })) as { response?: GuardResponse };
    return verdict(out?.response);
  } catch (err) {
    logError("moderation", err);
    return { safe: false, reason: UNCHECKED };
  }
}

function verdict(response: GuardResponse | undefined): Verdict {
  let safe: boolean;
  let categories: string[];

  if (typeof response === "string") {
    const [first = "", second = ""] = response.trim().split(/\s*\n\s*/);
    if (first !== "safe" && first !== "unsafe") return unreadable(response);
    safe = first === "safe";
    categories = second.split(",").map((c) => c.trim()).filter(Boolean);
  } else if (response && typeof response.safe === "boolean") {
    safe = response.safe;
    categories = Array.isArray(response.categories) ? response.categories.map(String) : [];
  } else {
    return unreadable(response);
  }

  if (safe) return { safe: true };
  // unsafe without a category: hold it rather than guess.
  if (categories.length === 0) return { safe: false, reason: "flagged" };
  const held = categories.map((c) => c.toUpperCase()).filter((c) => c in HELD_CATEGORIES);
  if (held.length === 0) return { safe: true };
  return { safe: false, reason: held.map((c) => HELD_CATEGORIES[c]).join(", ") };
}

function unreadable(response: unknown): Verdict {
  logError("moderation", new Error(`unreadable response: ${JSON.stringify(response)}`));
  return { safe: false, reason: UNCHECKED };
}
