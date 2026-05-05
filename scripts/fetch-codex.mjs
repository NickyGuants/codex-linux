#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repo = "openai/codex";

const args = parseArgs(process.argv.slice(2));
const target = args.target ?? "host";
const out = path.resolve(args.out ?? "resources/codex");
const releaseTag = args.tag ?? process.env.CODEX_RELEASE_TAG ?? "latest";
const expectedSha256 = args.sha256 ?? process.env.EXPECTED_CODEX_SHA256 ?? null;
const requireSha256 = process.env.REQUIRE_CODEX_SHA256 === "1";
if (!expectedSha256 && requireSha256) {
  throw new Error("EXPECTED_CODEX_SHA256 is required when REQUIRE_CODEX_SHA256=1");
}

const targets = {
  "linux-x64": "codex-x86_64-unknown-linux-musl.tar.gz",
  "linux-arm64": "codex-aarch64-unknown-linux-musl.tar.gz",
  "darwin-arm64": "codex-aarch64-apple-darwin.tar.gz",
  "darwin-x64": "codex-x86_64-apple-darwin.tar.gz"
};

const effectiveTarget = target === "host" ? hostTarget() : target;
const assetName = targets[effectiveTarget];
if (!assetName) {
  throw new Error(`Unsupported target ${target}. Supported: host, ${Object.keys(targets).join(", ")}`);
}

const release = await fetchRelease(releaseTag);
const asset = release.assets.find((candidate) => candidate.name === assetName);
if (!asset) {
  throw new Error(`Release ${release.tag_name} does not contain ${assetName}`);
}

await fs.mkdir(path.dirname(out), { recursive: true });
const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-download-"));
const archive = path.join(tempDir, assetName);
await download(asset.browser_download_url, archive);
const sha256 = await hashFile(archive);
if (expectedSha256 && sha256.toLowerCase() !== expectedSha256.toLowerCase().replace(/^sha256:/i, "")) {
  throw new Error(`SHA-256 mismatch for ${assetName}: expected ${expectedSha256}, got ${sha256}`);
}

const sigstoreAsset = release.assets.find((candidate) => candidate.name === assetName.replace(/\.tar\.gz$/, ".sigstore"));
if (sigstoreAsset) {
  const sigstoreOut = `${out}.sigstore`;
  await download(sigstoreAsset.browser_download_url, sigstoreOut);
}

await execFileAsync("tar", ["-xzf", archive, "-C", tempDir]);
const extracted = (await fs.readdir(tempDir))
  .map((entry) => path.join(tempDir, entry))
  .filter((entry) => entry !== archive);
const binary = extracted.find((entry) => path.basename(entry).startsWith("codex"));
if (!binary) {
  throw new Error(`Archive ${assetName} did not contain a codex binary`);
}

const tmpOut = `${out}.${process.pid}.tmp`;
await fs.copyFile(binary, tmpOut);
await fs.chmod(tmpOut, 0o755);
await fs.rename(tmpOut, out);

const metadata = {
  repo,
  tag: release.tag_name,
  target: effectiveTarget,
  asset: assetName,
  url: asset.browser_download_url,
  sha256,
  fetchedAt: new Date().toISOString(),
  sigstoreAsset: sigstoreAsset?.name ?? null
};
await fs.writeFile(`${out}.release.json`, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
await fs.rm(tempDir, { recursive: true, force: true });

console.log(`Fetched ${assetName} from ${release.tag_name}`);
console.log(`Installed ${out}`);
console.log(`sha256 ${sha256}`);

function parseArgs(argv) {
  const parsed = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (item.startsWith("--")) {
      parsed[item.slice(2)] = argv[i + 1];
      i += 1;
    }
  }
  return parsed;
}

function hostTarget() {
  if (process.platform === "darwin" && process.arch === "arm64") return "darwin-arm64";
  if (process.platform === "darwin" && process.arch === "x64") return "darwin-x64";
  if (process.platform === "linux" && process.arch === "x64") return "linux-x64";
  if (process.platform === "linux" && process.arch === "arm64") return "linux-arm64";
  throw new Error(`Unsupported host ${process.platform}/${process.arch}`);
}

async function fetchRelease(tag) {
  const url =
    tag === "latest"
      ? `https://api.github.com/repos/${repo}/releases/latest`
      : `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`;
  const response = await fetch(url, {
    headers: {
      "Accept": "application/vnd.github+json",
      "User-Agent": "codex-linux-desktop-fetcher"
    }
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch release metadata: ${response.status} ${response.statusText}`);
  }
  return response.json();
}

async function download(url, file) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "codex-linux-desktop-fetcher"
    }
  });
  if (!response.ok || !response.body) {
    throw new Error(`Failed to download ${url}: ${response.status} ${response.statusText}`);
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(file));
}

async function hashFile(file) {
  const hash = crypto.createHash("sha256");
  const data = await fs.readFile(file);
  hash.update(data);
  return hash.digest("hex");
}
