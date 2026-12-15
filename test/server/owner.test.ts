// the owner's sign-in (src/server/owner.ts) and the password gate under it
// (src/server/session.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OWNER_COOKIE, OWNER_MAX_AGE_S as MAX_AGE_S, isOwner, isReservedName, ownerGate } from "../../src/server/owner";
import { passwordGate, readCookie } from "../../src/server/session";
import { freshEnv } from "../helpers/api";
import { env } from "../helpers/cloudflare-workers";

const { passwordMatches, newSession, validSession } = ownerGate;

const NOW = Date.parse("2026-06-15T12:00:00Z");

beforeEach(() => {
  freshEnv({ OWNER_PASSWORD: "open sesame" });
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
    delete env.OWNER_PASSWORD;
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
    env.OWNER_PASSWORD = "new password";
    expect(await validSession(cookie!)).toBe(false);
  });

  it("issues nothing and accepts nothing without a password", async () => {
    const cookie = await newSession();
    delete env.OWNER_PASSWORD;
    expect(await newSession()).toBeNull();
    expect(await validSession(cookie!)).toBe(false);
  });
});

describe("isOwner", () => {
  const request = (cookie?: string) =>
    new Request("https://site.test/api/comments", cookie === undefined ? {} : { headers: { Cookie: cookie } });

  it("trusts a valid session cookie among others", async () => {
    expect(await isOwner(request(`a=1; ${OWNER_COOKIE}=${await newSession()}; b=2`))).toBe(true);
  });

  it.each([
    ["no cookie header", undefined],
    ["other cookies only", "a=1; b=2"],
    ["a forged session", `${OWNER_COOKIE}=9999999999.forged`],
    ["a lookalike cookie name", `x${OWNER_COOKIE}=whatever`],
  ])("refuses %s", async (_, cookie) => {
    expect(await isOwner(request(cookie))).toBe(false);
  });

  it("refuses a session from a gate with another domain, even with the same password", async () => {
    const other = passwordGate("some-other-gate", () => "open sesame", MAX_AGE_S);
    expect(await isOwner(request(`${OWNER_COOKIE}=${await other.newSession()}`))).toBe(false);
  });
});

describe("readCookie", () => {
  it("finds a cookie by exact name, keeping = in its value", () => {
    const req = new Request("https://site.test/", { headers: { Cookie: "ab=1; a=x=y; b=2" } });
    expect(readCookie(req, "a")).toBe("x=y");
    expect(readCookie(req, "c")).toBeUndefined();
  });
});

describe("isReservedName", () => {
  it.each(["Regi", "regi", "REGI!", "R e g i", "Regiolantus", "regi.olantus"])("reserves %j", (name) => {
    expect(isReservedName(name)).toBe(true);
  });

  it.each(["Regina", "Reginald", "not regi", "Anon"])("allows %j", (name) => {
    expect(isReservedName(name)).toBe(false);
  });
});
