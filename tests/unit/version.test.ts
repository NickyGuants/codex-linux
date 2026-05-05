import { describe, expect, it } from "vitest";
import { compareSemver, isPrerelease, parseCodexVersion } from "../../src/shared/version.js";

describe("parseCodexVersion", () => {
  it("accepts known Codex version formats", () => {
    expect(parseCodexVersion("codex 0.128.0")).toBe("0.128.0");
    expect(parseCodexVersion("codex-cli 0.128.0")).toBe("0.128.0");
    expect(parseCodexVersion("rust-v0.128.0")).toBe("0.128.0");
    expect(parseCodexVersion("codex-cli 0.128.0-alpha.1+build.5")).toBe("0.128.0-alpha.1+build.5");
  });

  it("rejects missing or unparsable versions", () => {
    expect(parseCodexVersion("codex latest")).toBeNull();
    expect(parseCodexVersion("")).toBeNull();
  });

  it("compares semantic versions without string-order mistakes", () => {
    expect(compareSemver("0.128.0", "0.128.0")).toBe(0);
    expect(compareSemver("0.129.0", "0.128.9")).toBe(1);
    expect(compareSemver("0.128.10", "0.128.2")).toBe(1);
    expect(compareSemver("0.127.9", "0.128.0")).toBe(-1);
  });

  it("handles prerelease and build metadata semantics", () => {
    expect(compareSemver("0.128.0-alpha.1", "0.128.0")).toBe(-1);
    expect(compareSemver("0.129.0-alpha.1", "0.128.0")).toBe(1);
    expect(compareSemver("0.128.0+build.5", "0.128.0")).toBe(0);
    expect(isPrerelease("0.128.0-alpha.1")).toBe(true);
    expect(isPrerelease("0.128.0+build.5")).toBe(false);
  });
});
