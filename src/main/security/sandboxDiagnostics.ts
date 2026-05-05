import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { SandboxHealth } from "../../shared/ipc.js";

const execFileAsync = promisify(execFile);

export async function checkSandboxHealth(codexPath?: string): Promise<SandboxHealth> {
  const details: string[] = [];
  if (process.platform !== "linux") {
    return {
      platform: process.platform,
      status: "unsupported",
      checkedAt: Date.now(),
      details: ["Linux sandbox diagnostics are only applicable on Linux."]
    };
  }

  let hasBwrap = false;
  try {
    await execFileAsync("command", ["-v", "bwrap"], { shell: true, timeout: 3000 });
    hasBwrap = true;
    details.push("bubblewrap found on PATH.");
  } catch {
    details.push("bubblewrap was not found on PATH.");
  }

  if (codexPath) {
    try {
      await execFileAsync(codexPath, ["sandbox", "linux", "true"], { timeout: 7000 });
      details.push("codex sandbox linux true completed successfully.");
    } catch (error) {
      const text = `${(error as Error).message}`;
      details.push(`codex sandbox linux true failed: ${text}`);
      return degraded(details);
    }
  }

  if (!hasBwrap) {
    return degraded(details);
  }

  return {
    platform: process.platform,
    status: "healthy",
    checkedAt: Date.now(),
    details
  };
}

function degraded(details: string[]): SandboxHealth {
  return {
    platform: process.platform,
    status: "degraded",
    checkedAt: Date.now(),
    details,
    installHint: "Ubuntu/Debian: sudo apt install bubblewrap. Fedora: sudo dnf install bubblewrap."
  };
}
