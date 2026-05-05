import fs from "node:fs/promises";
import path from "node:path";
import { getAppDirs } from "./xdg.js";

const maxLogBytes = 50 * 1024 * 1024;

export class OutputLogStore {
  private readonly root = path.join(getAppDirs().state, "turn-output");
  private sizes = new Map<string, number>();

  async append(threadId: string, turnId: string, itemId: string, chunk: string): Promise<void> {
    const safeName = `${sanitize(threadId)}-${sanitize(turnId)}-${sanitize(itemId)}.log`;
    const file = path.join(this.root, safeName);
    const prior = this.sizes.get(file) ?? 0;
    if (prior > maxLogBytes) {
      return;
    }
    const next = Buffer.byteLength(chunk);
    await fs.mkdir(this.root, { recursive: true });
    await fs.appendFile(file, chunk, "utf8");
    this.sizes.set(file, prior + next);
  }
}

function sanitize(value: string): string {
  return value.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120);
}
