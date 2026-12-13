// logError (src/server/log.ts): one plain line per error, so the workers logs keep
// the message and the upstream status code inside it.
import { describe, expect, it } from "vitest";
import { describeError, logError } from "../../src/server/log";
import { quietErrors } from "../helpers/api";

describe("logError", () => {
  it("logs where it happened and the error's message as one string", () => {
    const errors = quietErrors();
    logError("now-playing", new Error("listenbrainz /listens?count=1 error 429"));
    expect(errors).toHaveBeenCalledExactlyOnceWith("now-playing: Error: listenbrainz /listens?count=1 error 429");
  });
});

describe("describeError", () => {
  it("names the error type", () => {
    expect(describeError(new TypeError("fetch failed"))).toBe("TypeError: fetch failed");
  });

  it("follows the cause chain", () => {
    const err = new Error("load failed", { cause: new TypeError("fetch failed", { cause: "ECONNRESET" }) });
    expect(describeError(err)).toBe(
      "Error: load failed <- caused by TypeError: fetch failed <- caused by ECONNRESET"
    );
  });

  it("stops following a cause chain that loops", () => {
    const err = new Error("a");
    err.cause = err;
    expect(describeError(err).split(" <- caused by ")).toHaveLength(5);
  });

  it.each([
    ["a string", "boom", "boom"],
    ["a number", 42, "42"],
    ["null", null, "null"],
    ["an object", { status: 500 }, "[object Object]"],
  ])("describes %s that is not an Error", (_, value, expected) => {
    expect(describeError(value)).toBe(expected);
  });
});
