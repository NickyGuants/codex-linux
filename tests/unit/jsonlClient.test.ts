import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppServerJsonlClient } from "../../src/main/app-server/jsonlClient.js";

let tempDir: string;
let fakeBinary: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-jsonl-test-"));
  fakeBinary = path.join(tempDir, "fake-codex.js");
  await fs.writeFile(
    fakeBinary,
    `#!/usr/bin/env node
const readline = require("node:readline");
const mode = process.env.FAKE_CODEX_MODE;
const rl = readline.createInterface({ input: process.stdin });
let count = 0;
rl.on("line", (line) => {
  const message = JSON.parse(line);
  if (mode === "timeout") return;
  if (mode === "exit") process.exit(12);
  count += 1;
  if (mode === "retry" && count === 1) {
    process.stdout.write(JSON.stringify({ id: message.id, error: { code: -32001, message: "busy" } }) + "\\n");
    return;
  }
  process.stdout.write(JSON.stringify({ id: message.id, result: { ok: true, id: message.id, count } }) + "\\n");
});
`,
    "utf8"
  );
  await fs.chmod(fakeBinary, 0o755);
});

afterEach(async () => {
  delete process.env.FAKE_CODEX_MODE;
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe("AppServerJsonlClient", () => {
  it("rejects timed-out requests and cleans pending state", async () => {
    const client = new AppServerJsonlClient(fakeBinary, tempDir, { defaultMs: 30 });
    process.env.FAKE_CODEX_MODE = "timeout";
    client.start();

    await expect(client.request("thread/loaded/list", {}, false)).rejects.toThrow("timed out");
    await client.stop();
  });

  it("retries -32001 responses with a fresh request id", async () => {
    const client = new AppServerJsonlClient(fakeBinary, tempDir, { defaultMs: 1000 });
    process.env.FAKE_CODEX_MODE = "retry";
    client.start();

    await expect(client.request("thread/loaded/list", {}, false)).resolves.toEqual({ ok: true, id: 2, count: 2 });
    await client.stop();
  });

  it("rejects pending requests when the child exits", async () => {
    const client = new AppServerJsonlClient(fakeBinary, tempDir, { defaultMs: 1000 });
    process.env.FAKE_CODEX_MODE = "exit";
    client.start();

    await expect(client.request("thread/loaded/list", {}, false)).rejects.toThrow("App Server exited");
  });
});
