export const MIN_CODEX_VERSION = "0.128.0";
export const TESTED_CODEX_VERSION = "0.128.0";

const versionPattern = /\b(?:codex|codex-cli|rust-v)?\s*v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\b/;

type ParsedSemver = {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
};

export function parseCodexVersion(output: string): string | null {
  const match = output.trim().match(versionPattern);
  return match?.[1] ?? null;
}

export function compareSemver(left: string, right: string): number {
  const a = parseSemver(left);
  const b = parseSemver(right);
  for (const key of ["major", "minor", "patch"] as const) {
    if (a[key] !== b[key]) {
      return Math.sign(a[key] - b[key]);
    }
  }
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const partA = a.prerelease[index];
    const partB = b.prerelease[index];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    if (partA === partB) continue;
    const numericA = /^\d+$/.test(partA);
    const numericB = /^\d+$/.test(partB);
    if (numericA && numericB) {
      return Math.sign(Number(partA) - Number(partB));
    }
    if (numericA) return -1;
    if (numericB) return 1;
    return partA < partB ? -1 : 1;
  }
  return 0;
}

export function isPrerelease(version: string): boolean {
  return parseSemver(version).prerelease.length > 0;
}

function parseSemver(version: string): ParsedSemver {
  const [withoutBuild] = version.split("+", 1);
  const [core, prerelease = ""] = withoutBuild.split("-", 2);
  const parts = core.split(".").map((part) => Number(part));
  if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part) || part < 0)) {
    throw new Error(`Invalid semantic version: ${version}`);
  }
  return {
    major: parts[0],
    minor: parts[1],
    patch: parts[2],
    prerelease: prerelease ? prerelease.split(".") : []
  };
}
