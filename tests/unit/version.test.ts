import { describe, expect, it } from "vitest";
import { parseCodexVersion } from "../../src/shared/version.js";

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
});
