import { EventEmitter } from "node:events";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import readline from "node:readline";
import os from "node:os";
import type { ClientNotification, ClientRequest, ServerNotification, ServerRequest } from "../../protocol/generated/index.js";

type PendingRequest = {
  resolve(value: unknown): void;
  reject(error: Error): void;
  method: string;
  payload: unknown;
  sideEffecting: boolean;
  attempts: number;
  timeout: NodeJS.Timeout;
};

type ServerResponse = {
  id: string | number;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
};

export type JsonlClientEvents = {
  notification: [ServerNotification | { method: string; params?: unknown }];
  serverRequest: [ServerRequest | { id: string | number; method: string; params?: unknown }];
  stderr: [string];
  error: [Error];
  exit: [number | null, NodeJS.Signals | null];
};

export class AppServerJsonlClient extends EventEmitter<JsonlClientEvents> {
  private child: ChildProcessWithoutNullStreams | null = null;
  private nextId = 1;
  private pending = new Map<string | number, PendingRequest>();

  constructor(
    private readonly binaryPath: string,
    private readonly cwd: string = os.homedir()
  ) {
    super();
  }

  get running(): boolean {
    return this.child !== null && !this.child.killed;
  }

  start(): void {
    if (this.child) {
      return;
    }
    const child = spawn(this.binaryPath, ["app-server", "--listen", "stdio://"], {
      cwd: this.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env
    });
    this.child = child;

    const lines = readline.createInterface({ input: child.stdout });
    lines.on("line", (line) => this.handleLine(line));
    child.stderr.on("data", (chunk: Buffer) => this.emit("stderr", chunk.toString("utf8")));
    child.on("error", (error) => {
      this.emit("error", error);
      this.rejectAll(new Error(`App Server process error: ${error.message}`));
      this.child = null;
    });
    child.on("exit", (code, signal) => {
      this.emit("exit", code, signal);
      this.child = null;
      this.rejectAll(new Error("App Server exited before request completed"));
    });
  }

  async initialize(): Promise<unknown> {
    const result = await this.request("initialize", {
      clientInfo: {
        name: "codex-linux-desktop",
        title: "Codex Linux Desktop",
        version: "1.0.0"
      },
      capabilities: {
        experimentalApi: false,
        optOutNotificationMethods: []
      }
    });
    this.notify("initialized");
    return result;
  }

  request(method: ClientRequest["method"], params: unknown, sideEffecting = false): Promise<unknown> {
    if (!this.child) {
      throw new Error("App Server is not running");
    }
    const id = this.nextId++;
    const payload = params === undefined ? { id, method } : { id, method, params };
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeoutFor(method, sideEffecting));
      timeout.unref();
      this.pending.set(id, { resolve, reject, method, payload, sideEffecting, attempts: 0, timeout });
      this.write(payload);
    });
  }

  notify(method: ClientNotification["method"], params?: unknown): void {
    if (!this.child) {
      throw new Error("App Server is not running");
    }
    this.write(params === undefined ? { method } : { method, params });
  }

  respond(id: string | number, result: unknown): void {
    this.write({ id, result });
  }

  rejectUnsupported(id: string | number): void {
    this.write({
      id,
      error: {
        code: -32601,
        message: "Unsupported server request method"
      }
    });
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child) {
      return;
    }
    child.stdin.end();
    await new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        child.kill("SIGTERM");
        setTimeout(() => child.kill("SIGKILL"), 1500).unref();
        resolve();
      }, 5000);
      child.once("exit", () => {
        clearTimeout(timeout);
        resolve();
      });
    });
  }

  private write(payload: unknown): void {
    if (!this.child) {
      throw new Error("App Server is not running");
    }
    this.child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private handleLine(line: string): void {
    if (!line.trim()) {
      return;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(line);
    } catch {
      this.emit("stderr", `Malformed App Server JSONL line: ${line.slice(0, 500)}`);
      return;
    }

    const message = payload as Partial<ServerResponse> & { method?: string; params?: unknown };
    if (message.id !== undefined && message.method) {
      this.emit("serverRequest", message as ServerRequest);
      return;
    }
    if (message.id !== undefined) {
      this.handleResponse(message as ServerResponse);
      return;
    }
    if (message.method) {
      this.emit("notification", message as ServerNotification);
    }
  }

  private handleResponse(response: ServerResponse): void {
    const pending = this.pending.get(response.id);
    if (!pending) {
      return;
    }
    if (response.error) {
      if (response.error.code === -32001 && !pending.sideEffecting && pending.attempts < 3) {
        pending.attempts += 1;
        const retryMs = 100 * 2 ** pending.attempts + Math.floor(Math.random() * 100);
        setTimeout(() => {
          if (this.child) {
            this.write(pending.payload);
          }
        }, retryMs);
        return;
      }
      this.pending.delete(response.id);
      clearTimeout(pending.timeout);
      pending.reject(new Error(`${response.error.code}: ${response.error.message}`));
      return;
    }
    this.pending.delete(response.id);
    clearTimeout(pending.timeout);
    pending.resolve(response.result);
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error(`${error.message}: ${pending.method}`));
    }
    this.pending.clear();
  }
}

function timeoutFor(method: string, sideEffecting: boolean): number {
  if (method === "initialize") return 15_000;
  if (method.startsWith("account/login")) return 120_000;
  if (sideEffecting) return 60_000;
  return 30_000;
}
