const versionPattern = /\b(?:codex|codex-cli|rust-v)?\s*v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\b/;

export function parseCodexVersion(output: string): string | null {
  const match = output.trim().match(versionPattern);
  return match?.[1] ?? null;
}
