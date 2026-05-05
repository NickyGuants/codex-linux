#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import readline from "node:readline";
import os from "node:os";
import path from "node:path";

const binary = process.env.CODEX_BINARY_PATH ?? path.resolve("resources", "codex");
const codexHome = await fs.mkdtemp(path.join(os.tmpdir(), "codex-linux-desktop-smoke-"));
const child = spawn(binary, ["app-server", "--listen", "stdio://"], {
  cwd: codexHome,
  stdio: ["pipe", "pipe", "inherit"],
  env: {
    ...process.env,
    CODEX_HOME: codexHome
  }
});

const pending = new Map();
let nextId = 1;
const lines = readline.createInterface({ input: child.stdout });
lines.on("line", (line) => {
  const payload = JSON.parse(line);
  if (payload.id !== undefined && pending.has(payload.id)) {
    const { resolve, reject } = pending.get(payload.id);
    pending.delete(payload.id);
    if (payload.error) reject(new Error(`${payload.error.code}: ${payload.error.message}`));
    else resolve(payload.result);
  } else if (payload.id !== undefined && payload.method) {
    child.stdin.write(`${JSON.stringify({ id: payload.id, error: { code: -32601, message: "Unsupported server request method" } })}\n`);
  }
});

try {
  await request("initialize", {
    clientInfo: {
      name: "codex-linux-desktop-smoke",
      title: "Codex Linux Desktop Smoke",
      version: "1.0.0"
    },
    capabilities: {
      experimentalApi: false,
      optOutNotificationMethods: []
    }
  });
  notify("initialized");
  await request("thread/loaded/list", {});
  await request("config/read", {});
  console.log("App Server smoke passed: initialize, thread/loaded/list, config/read");
} finally {
  child.stdin.end();
  setTimeout(() => child.kill("SIGTERM"), 1000).unref();
  await fs.rm(codexHome, { recursive: true, force: true });
}

function request(method, params) {
  const id = nextId++;
  child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`${method} timed out`));
    }, 10000);
    pending.set(id, {
      resolve: (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      reject: (error) => {
        clearTimeout(timeout);
        reject(error);
      }
    });
  });
}

function notify(method, params) {
  child.stdin.write(`${JSON.stringify(params === undefined ? { method } : { method, params })}\n`);
}
