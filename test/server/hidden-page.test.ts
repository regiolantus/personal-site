// password gate for the unlisted page (src/server/hidden-page.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_AGE_S, newSession, passwordMatches, validSession } from "../../src/server/hidden-page";
import { freshEnv } from "../helpers/api";
import { env } from "../helpers/cloudflare-workers";

const NOW = Date.parse("2026-06-15T12:00:00Z");

beforeEach(() => {
  freshEnv({ HIDDEN_PAGE_PASSWORD: "open sesame" });
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => vi.useRealTimers());

describe("passwordMatches", () => {
  it("accepts the configured password", async () => {
    expect(await passwordMatches("open sesame")).toBe(true);
  });

  it.each(["", "open", "open sesame ", "Open Sesame", "open sesame!"])("refuses %j", async (given) => {
    expect(await passwordMatches(given)).toBe(false);
  });

  it("refuses everything when no password is configured", async () => {
    delete env.HIDDEN_PAGE_PASSWORD;
    expect(await passwordMatches("")).toBe(false);
    expect(await passwordMatches("undefined")).toBe(false);
  });
});

describe("sessions", () => {
  it("issues a cookie that is valid now", async () => {
    const cookie = await newSession();
    expect(cookie).toMatch(/^\d+\.[A-Za-z0-9_-]+$/);
    expect(await validSession(cookie!)).toBe(true);
  });

  it("expires after MAX_AGE_S", async () => {
    const cookie = await newSession();
    expect(Number(cookie!.split(".")[0])).toBe(NOW / 1000 + MAX_AGE_S);
    vi.setSystemTime(NOW + (MAX_AGE_S - 1) * 1000);
    expect(await validSession(cookie!)).toBe(true);
    vi.setSystemTime(NOW + MAX_AGE_S * 1000);
    expect(await validSession(cookie!)).toBe(false);
  });

  it("refuses a cookie whose expiry was pushed later", async () => {
    const [expires, mac] = (await newSession())!.split(".");
    expect(await validSession(`${Number(expires) + 86_400}.${mac}`)).toBe(false);
  });

  it("refuses a cookie with a tampered signature", async () => {
    const [expires, mac] = (await newSession())!.split(".");
    const flipped = mac.slice(0, -1) + (mac.at(-1) === "A" ? "B" : "A");
    expect(await validSession(`${expires}.${flipped}`)).toBe(false);
  });

  it.each([undefined, "", "garbage", "123", ".abc", "abc.def", "9999999999."])("refuses %j", async (value) => {
    expect(await validSession(value)).toBe(false);
  });

  it("signs everyone out when the password changes", async () => {
    const cookie = await newSession();
    env.HIDDEN_PAGE_PASSWORD = "new password";
    expect(await validSession(cookie!)).toBe(false);
  });

  it("issues nothing and accepts nothing without a password", async () => {
    const cookie = await newSession();
    delete env.HIDDEN_PAGE_PASSWORD;
    expect(await newSession()).toBeNull();
    expect(await validSession(cookie!)).toBe(false);
  });
});
