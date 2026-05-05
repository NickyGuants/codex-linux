#!/usr/bin/env node
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const versionPattern = /\b(?:codex|codex-cli|rust-v)?\s*v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\b/;

const binary = process.argv[2] ?? "resources/codex";
const expected = process.argv[3] ?? process.env.EXPECTED_CODEX_VERSION;

if (!expected) {
  throw new Error("Expected version is required as argv[3] or EXPECTED_CODEX_VERSION");
}

const { stdout } = await execFileAsync(binary, ["--version"], { timeout: 5000 });
const actual = stdout.trim().match(versionPattern)?.[1] ?? null;
if (actual !== expected) {
  throw new Error(`Codex version mismatch: expected ${expected}, got ${actual ?? "unparsable"} from ${stdout.trim()}`);
}

console.log(`Codex version ${actual} matches expected ${expected}`);
