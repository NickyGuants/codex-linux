import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { app } from "electron";
import type { BinaryInfo } from "../../shared/ipc.js";
import { compareSemver, isPrerelease, MIN_CODEX_VERSION, parseCodexVersion, TESTED_CODEX_VERSION } from "../../shared/version.js";

const execFileAsync = promisify(execFile);
const sanitizedPath = ["/usr/local/bin", "/usr/bin", "/bin", "/opt/homebrew/bin"].join(path.delimiter);

export type BinaryCandidateSource = BinaryInfo["source"];

export async function resolveCodexBinary(projectPath?: string): Promise<BinaryInfo> {
  const warnings: string[] = [];
  const explicit = process.env.CODEX_BINARY_PATH;
  if (explicit) {
    warnings.push("Using CODEX_BINARY_PATH explicit override. This is an advanced non-default mode.");
    return validateCandidate(explicit, "explicit", projectPath, warnings);
  }

  const bundled = app.isPackaged
    ? path.join(process.resourcesPath, "codex")
    : path.resolve("resources", "codex");
  if (await exists(bundled)) {
    return validateCandidate(bundled, "bundled", projectPath, warnings);
  }

  throw new Error("No bundled Codex binary found. Run pnpm fetch:codex:host for development or fetch the target Linux binary before packaging.");
}

async function validateCandidate(
  candidatePath: string,
  source: BinaryCandidateSource,
  projectPath: string | undefined,
  warnings: string[]
): Promise<BinaryInfo> {
  if (!path.isAbsolute(candidatePath)) {
    throw new Error(`Codex binary path must be absolute: ${candidatePath}`);
  }

  const resolved = await fs.realpath(candidatePath);
  if (projectPath) {
    const projectRoot = `${await fs.realpath(projectPath).catch(() => path.resolve(projectPath))}${path.sep}`;
    if (`${resolved}${path.sep}`.startsWith(projectRoot) || resolved.startsWith(projectRoot)) {
      throw new Error("Refusing to run a Codex binary inside the active project directory.");
    }
  }

  await rejectWorldWritable(resolved);
  const { stdout, stderr } = await execFileAsync(resolved, ["--version"], {
    timeout: 5000,
    env: { ...process.env, PATH: sanitizedPath }
  });
  const stdoutVersion = parseCodexVersion(stdout);
  const stderrVersion = parseCodexVersion(stderr);
  if (!stdoutVersion) {
    if (stderrVersion) {
      throw new Error("Refusing Codex binary with version reported only on stderr.");
    }
    throw new Error(`Unable to parse Codex version from ${resolved}`);
  }
  applyCompatibilityGate(stdoutVersion, warnings);

  return {
    path: resolved,
    version: stdoutVersion,
    source,
    warnings,
    compatible: true,
    unverified: compareSemver(stdoutVersion, TESTED_CODEX_VERSION) > 0 || isPrerelease(stdoutVersion)
  };
}

function applyCompatibilityGate(version: string, warnings: string[]): void {
  if (compareSemver(version, MIN_CODEX_VERSION) < 0) {
    throw new Error(`Codex ${version} is below the minimum supported version ${MIN_CODEX_VERSION}.`);
  }
  if (compareSemver(version, TESTED_CODEX_VERSION) > 0 || isPrerelease(version)) {
    warnings.push(
      `Running unverified Codex version ${version}. Tested version is ${TESTED_CODEX_VERSION}; experimental features remain disabled.`
    );
  }
}

async function rejectWorldWritable(file: string): Promise<void> {
  let current = file;
  for (;;) {
    const stat = await fs.stat(current);
    if ((stat.mode & 0o002) !== 0) {
      throw new Error(`Refusing world-writable Codex path component: ${current}`);
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return;
    }
    current = parent;
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}
