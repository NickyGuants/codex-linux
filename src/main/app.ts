import { BrowserWindow, dialog, shell } from "electron";
import path from "node:path";
import os from "node:os";
import { AppServerJsonlClient } from "./app-server/jsonlClient.js";
import { ProjectStore } from "./state/projectStore.js";
import { OutputLogStore } from "./state/outputLogs.js";
import { resolveCodexBinary } from "./security/binaryResolver.js";
import { checkSandboxHealth } from "./security/sandboxDiagnostics.js";
import { isAllowedAuthUrl } from "./security/urlAllowlist.js";
import type {
  AccountState,
  AppServerStatus,
  AppSnapshot,
  ApprovalDecision,
  BinaryInfo,
  ClientEvent,
  PendingApproval,
  ProjectRecord,
  ProjectTrust,
  SandboxHealth,
  ThreadSummary,
  TranscriptItem
} from "../shared/ipc.js";
import type { ServerNotification, ServerRequest } from "../protocol/generated/index.js";
import type { Thread } from "../protocol/generated/v2/Thread.js";
import type { ThreadStartResponse } from "../protocol/generated/v2/ThreadStartResponse.js";
import type { ThreadListResponse } from "../protocol/generated/v2/ThreadListResponse.js";
import type { ThreadResumeResponse } from "../protocol/generated/v2/ThreadResumeResponse.js";
import type { TurnStartResponse } from "../protocol/generated/v2/TurnStartResponse.js";
import type { GetAccountResponse } from "../protocol/generated/v2/GetAccountResponse.js";
import type { AskForApproval } from "../protocol/generated/v2/AskForApproval.js";
import type { SandboxMode } from "../protocol/generated/v2/SandboxMode.js";

export class CodexDesktopApp {
  private readonly projects = new ProjectStore();
  private readonly outputLogs = new OutputLogStore();
  private windows = new Set<BrowserWindow>();
  private client: AppServerJsonlClient | null = null;
  private binary: BinaryInfo | null = null;
  private sandbox: SandboxHealth = {
    platform: process.platform,
    status: "unknown",
    checkedAt: 0,
    details: ["Not checked yet."]
  };
  private server: AppServerStatus = { state: "stopped" };
  private account: AccountState | null = null;
  private threads: ThreadSummary[] = [];
  private pendingApprovals = new Map<string | number, PendingApproval>();
  private activeTurns = new Map<string, string>();
  private filePatches = new Map<string, string>();
  private eventQueue: ClientEvent[] = [];
  private flushTimer: NodeJS.Timeout | null = null;
  private restartAttempts = 0;
  private stableTimer: NodeJS.Timeout | null = null;
  private shuttingDown = false;

  async init(): Promise<void> {
    await this.projects.load();
    await this.startServer();
  }

  registerWindow(window: BrowserWindow): void {
    this.windows.add(window);
    window.on("closed", () => this.windows.delete(window));
  }

  async snapshot(): Promise<AppSnapshot> {
    return {
      version: "1.0.0",
      projects: this.projects.list(),
      activeProject: this.projects.active(),
      binary: this.binary,
      sandbox: this.sandbox,
      server: this.server,
      account: this.account,
      activeTurns: Object.fromEntries(this.activeTurns)
    };
  }

  async openProject(): Promise<{ project: ProjectRecord | null; cancelled: boolean }> {
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory"],
      title: "Open project"
    });
    if (result.canceled || !result.filePaths[0]) {
      return { project: null, cancelled: true };
    }
    const project = await this.projects.addOrActivate(result.filePaths[0]);
    this.emit({ type: "project-list", projects: this.projects.list(), activeProject: project });
    await this.listThreads(project.id);
    return { project, cancelled: false };
  }

  async trustProject(projectId: string, trust: ProjectTrust): Promise<ProjectRecord> {
    const project = await this.projects.setTrust(projectId, trust);
    this.emit({ type: "project-list", projects: this.projects.list(), activeProject: this.projects.active() });
    return project;
  }

  async activateProject(projectId: string): Promise<ProjectRecord> {
    const project = await this.projects.activate(projectId);
    this.emit({ type: "project-list", projects: this.projects.list(), activeProject: project });
    return project;
  }

  async listThreads(projectId: string, archived = false): Promise<ThreadSummary[]> {
    const project = this.projects.get(projectId);
    const response = (await this.request("thread/list", {
      cwd: project.path,
      sourceKinds: ["appServer", "cli", "vscode"],
      archived,
      limit: 100
    })) as ThreadListResponse;
    this.threads = response.data.map(toThreadSummary);
    this.emit({ type: "thread-list", threads: this.threads });
    return this.threads;
  }

  async startThread(projectId: string): Promise<{ threadId: string; thread: unknown }> {
    const project = this.projects.get(projectId);
    const policy = this.policyForProject(project);
    const response = (await this.request(
      "thread/start",
      {
        cwd: project.path,
        approvalPolicy: policy.approvalPolicy,
        sandbox: policy.sandbox,
        sessionStartSource: "startup"
      },
      true
    )) as ThreadStartResponse;
    const thread = toThreadSummary(response.thread);
    this.upsertThread(thread);
    return { threadId: response.thread.id, thread: response.thread };
  }

  async resumeThread(threadId: string, projectId: string): Promise<unknown> {
    const project = this.projects.get(projectId);
    const policy = this.policyForProject(project);
    const response = (await this.request("thread/resume", {
      threadId,
      cwd: project.path,
      approvalPolicy: policy.approvalPolicy,
      sandbox: policy.sandbox,
      excludeTurns: false
    })) as ThreadResumeResponse;
    const maybeThread = response as unknown as { thread?: Thread };
    if (maybeThread.thread) {
      this.upsertThread(toThreadSummary(maybeThread.thread));
    }
    return response;
  }

  async startTurn(input: { projectId: string; threadId?: string; text: string; model?: string }): Promise<{ threadId: string; turn: unknown }> {
    const threadId = input.threadId ?? (await this.startThread(input.projectId)).threadId;
    this.emitTranscript({
      id: `user-${Date.now()}`,
      threadId,
      kind: "user",
      text: input.text,
      createdAt: Date.now()
    });
    const response = (await this.request(
      "turn/start",
      {
        threadId,
        input: [{ type: "text", text: input.text, text_elements: [] }],
        model: input.model ?? null
      },
      true
    )) as TurnStartResponse;
    this.setActiveTurn(threadId, response.turn.id);
    return { threadId, turn: response.turn };
  }

  async interruptTurn(threadId: string): Promise<void> {
    const turnId = this.activeTurns.get(threadId);
    if (!turnId) {
      throw new Error("No active turn to interrupt");
    }
    await this.request("turn/interrupt", { threadId, turnId }, true);
  }

  async approveRequest(requestId: string | number, decision: ApprovalDecision): Promise<void> {
    const approval = this.pendingApprovals.get(requestId);
    if (!approval || !this.client) {
      throw new Error("Unknown approval request");
    }
    if (approval.diffMissing && (decision === "accept" || decision === "acceptForSession")) {
      throw new Error("Refusing to approve file changes before the diff is available");
    }
    this.client.respond(requestId, responseForApproval(approval.method, decision));
    this.pendingApprovals.delete(requestId);
    this.emit({ type: "approval-resolved", requestId });
  }

  async archiveThread(threadId: string): Promise<void> {
    await this.request("thread/archive", { threadId }, true);
  }

  async unarchiveThread(threadId: string): Promise<void> {
    await this.request("thread/unarchive", { threadId }, true);
  }

  async renameThread(input: { threadId: string; name: string }): Promise<void> {
    await this.request("thread/name/set", { threadId: input.threadId, name: input.name }, true);
  }

  async readAccount(): Promise<AccountState | null> {
    try {
      const raw = (await this.request("account/read", {})) as Partial<GetAccountResponse> | null;
      const account = raw && typeof raw === "object" ? (raw.account ?? null) : null;
      const requiresOpenaiAuth = Boolean(raw && typeof raw === "object" && raw.requiresOpenaiAuth);
      this.account = {
        authenticated: account !== null,
        label: account ? accountLabel(account) : requiresOpenaiAuth ? "Sign in required" : "Not signed in",
        requiresOpenaiAuth,
        raw
      };
    } catch (error) {
      this.account = {
        authenticated: false,
        label: (error as Error).message
      };
    }
    this.emit({ type: "account", account: this.account });
    return this.account;
  }

  async loginChatGpt(): Promise<unknown> {
    const result = await this.request("account/login/start", { type: "chatgpt" }, true);
    const url = extractUrl(result);
    if (url && isAllowedAuthUrl(url)) {
      await shell.openExternal(url);
    }
    return result;
  }

  async logout(): Promise<void> {
    await this.request("account/logout", undefined, true);
    this.account = { authenticated: false, label: "Signed out" };
    this.emit({ type: "account", account: this.account });
  }

  async readConfig(): Promise<unknown> {
    return this.request("config/read", {});
  }

  async listMcpServers(): Promise<unknown> {
    return this.request("mcpServerStatus/list", {});
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    if (this.stableTimer) {
      clearTimeout(this.stableTimer);
      this.stableTimer = null;
    }
    await this.client?.stop();
  }

  private async startServer(): Promise<void> {
    this.setServer({ state: "starting", message: "Resolving Codex binary" });
    let client: AppServerJsonlClient | null = null;
    try {
      this.binary = await resolveCodexBinary(this.projects.active()?.path);
      this.emit({ type: "binary", binary: this.binary });
      this.sandbox = await checkSandboxHealth(this.binary.path);
      this.emit({ type: "sandbox", sandbox: this.sandbox });
      client = new AppServerJsonlClient(this.binary.path, os.homedir());
      this.client = client;
      this.attachClient(client);
      client.start();
      this.setServer({ state: "starting", message: "Initializing App Server" });
      await client.initialize();
      this.setServer(this.sandbox.status === "degraded" ? { state: "degraded", message: "Sandbox degraded" } : { state: "ready" });
      if (this.stableTimer) {
        clearTimeout(this.stableTimer);
      }
      this.stableTimer = setTimeout(() => {
        this.restartAttempts = 0;
      }, 30_000);
      this.stableTimer.unref();
      await this.readAccount();
      const active = this.projects.active();
      if (active) {
        await this.listThreads(active.id).catch((error) => this.emitError((error as Error).message));
      }
    } catch (error) {
      if (client) {
        if (this.client === client) {
          this.client = null;
        }
        await client.stop().catch(() => {});
      }
      this.setServer({ state: "crashed", message: (error as Error).message });
    }
  }

  private attachClient(client: AppServerJsonlClient): void {
    client.on("notification", (notification) => this.handleNotification(notification));
    client.on("serverRequest", (request) => this.handleServerRequest(request));
    client.on("stderr", (line) => {
      if (line.trim()) {
        this.emitTranscript({
          id: `stderr-${Date.now()}-${Math.random()}`,
          threadId: "system",
          kind: "event",
          title: "App Server",
          text: redact(line),
          createdAt: Date.now()
        });
      }
    });
    client.on("error", (error) => {
      this.emitError(`App Server process error: ${error.message}`);
      if (this.client === client) {
        this.client = null;
        if (this.stableTimer) {
          clearTimeout(this.stableTimer);
          this.stableTimer = null;
        }
        if (this.activeTurns.size > 0) {
          this.activeTurns.clear();
          this.emit({ type: "active-turns", activeTurns: {} });
        }
        this.setServer({ state: "crashed", message: error.message });
        if (!this.shuttingDown && this.restartAttempts < 1) {
          this.restartAttempts += 1;
          setTimeout(() => void this.startServer(), 1000).unref();
        }
      }
    });
    client.on("exit", (code, signal) => {
      if (this.client !== client) {
        return;
      }
      this.client = null;
      if (this.stableTimer) {
        clearTimeout(this.stableTimer);
        this.stableTimer = null;
      }
      if (this.activeTurns.size > 0) {
        this.activeTurns.clear();
        this.emit({ type: "active-turns", activeTurns: {} });
      }
      this.setServer({ state: "crashed", message: `App Server exited ${code ?? signal ?? "unknown"}` });
      if (!this.shuttingDown && this.restartAttempts < 1) {
        this.restartAttempts += 1;
        setTimeout(() => void this.startServer(), 1000).unref();
      }
    });
  }

  private handleNotification(notification: ServerNotification | { method: string; params?: unknown }): void {
    const method = notification.method;
    const params = "params" in notification ? notification.params : undefined;
    this.emit({ type: "notification", method, params });

    if (method === "thread/started" && params && typeof params === "object" && "thread" in params) {
      this.upsertThread(toThreadSummary((params as { thread: Thread }).thread));
    }
    if (method === "turn/started") {
      const started = params as { threadId?: string; turn?: { id?: string } };
      if (started.threadId && started.turn?.id) {
        this.setActiveTurn(started.threadId, started.turn.id);
      }
    }
    if (method === "item/agentMessage/delta" || method === "item/reasoning/summaryTextDelta" || method === "item/reasoning/textDelta") {
      const item = params as { threadId: string; turnId: string; itemId: string; delta: string };
      this.emitTranscript({
        id: item.itemId,
        threadId: item.threadId,
        turnId: item.turnId,
        kind: method.includes("reasoning") ? "reasoning" : "agent",
        text: item.delta,
        status: "running",
        createdAt: Date.now()
      });
    }
    if (method === "item/commandExecution/outputDelta") {
      const item = params as { threadId: string; turnId: string; itemId: string; delta: string };
      void this.outputLogs.append(item.threadId, item.turnId, item.itemId, item.delta);
      this.emitTranscript({
        id: item.itemId,
        threadId: item.threadId,
        turnId: item.turnId,
        kind: "command",
        text: item.delta,
        status: "running",
        createdAt: Date.now()
      });
    }
    if (method === "item/fileChange/outputDelta" || method === "item/fileChange/patchUpdated") {
      const item = params as { threadId: string; turnId: string; itemId: string; delta?: string; patch?: string };
      const key = patchKey(item.threadId, item.turnId, item.itemId);
      if (item.patch !== undefined) {
        this.filePatches.set(key, item.patch.slice(-200_000));
      } else {
        this.filePatches.set(key, `${this.filePatches.get(key) ?? ""}${item.delta ?? ""}`.slice(-200_000));
      }
      this.updatePendingFileApproval(item.threadId, item.turnId, item.itemId);
      this.emitTranscript({
        id: item.itemId,
        threadId: item.threadId,
        turnId: item.turnId,
        kind: "file",
        title: "File change",
        text: item.delta ?? item.patch ?? JSON.stringify(params, null, 2),
        status: "running",
        createdAt: Date.now()
      });
    }
    if (method === "turn/completed") {
      const completed = params as { threadId?: string };
      if (completed.threadId) {
        this.clearActiveTurn(completed.threadId);
      }
      const turnId = (params as { turn?: { id?: string } }).turn?.id;
      if (completed.threadId && turnId) {
        this.clearFilePatches(completed.threadId, turnId);
      }
      this.emitTranscript({
        id: `turn-completed-${Date.now()}`,
        threadId: (params as { threadId?: string } | undefined)?.threadId ?? "unknown",
        kind: "event",
        text: "Turn completed.",
        status: "done",
        createdAt: Date.now()
      });
    }
    if (method === "serverRequest/resolved") {
      const resolved = params as { requestId?: string | number };
      if (resolved?.requestId !== undefined) {
        this.pendingApprovals.delete(resolved.requestId);
        this.emit({ type: "approval-resolved", requestId: resolved.requestId });
      }
    }
    if (method === "account/updated" || method === "account/login/completed") {
      const login = params as { success?: boolean; error?: string | null } | undefined;
      if (method === "account/login/completed" && login?.success === false && login.error) {
        this.emitError(login.error);
      }
      void this.readAccount().catch((error) => this.emitError((error as Error).message));
    }
  }

  private handleServerRequest(request: ServerRequest | { id: string | number; method: string; params?: unknown }): void {
    if (isApprovalRequest(request.method)) {
      const approval = this.approvalFromRequest(request);
      this.pendingApprovals.set(request.id, approval);
      this.emit({ type: "approval", approval });
      return;
    }
    this.client?.rejectUnsupported(request.id);
    this.emitError(`Unsupported server request method: ${request.method}`);
  }

  private request(method: string, params?: unknown, sideEffecting = false): Promise<unknown> {
    if (!this.client) {
      throw new Error("App Server is not ready");
    }
    return this.client.request(method as never, params, sideEffecting);
  }

  private setServer(status: AppServerStatus): void {
    this.server = status;
    this.emit({ type: "server-status", status });
  }

  private upsertThread(thread: ThreadSummary): void {
    this.threads = [thread, ...this.threads.filter((item) => item.id !== thread.id)].sort((a, b) => b.updatedAt - a.updatedAt);
    this.emit({ type: "thread-list", threads: this.threads });
  }

  private emitTranscript(item: TranscriptItem): void {
    this.emit({ type: "transcript", item });
  }

  private emitError(message: string): void {
    this.emit({ type: "error", message });
  }

  private emit(event: ClientEvent): void {
    this.eventQueue.push(event);
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flush(), 60);
    }
  }

  private flush(): void {
    const events = this.eventQueue.splice(0);
    this.flushTimer = null;
    for (const window of this.windows) {
      if (!window.isDestroyed()) {
        window.webContents.send("codex:events", events);
      }
    }
  }

  private policyForProject(project: ProjectRecord): { approvalPolicy: AskForApproval; sandbox: SandboxMode } {
    if (project.trust === "untrusted") {
      return { approvalPolicy: "untrusted", sandbox: "read-only" };
    }
    if (project.permissionMode === "read-only") {
      return { approvalPolicy: "on-request", sandbox: "read-only" };
    }
    if (project.permissionMode === "full-access") {
      if (this.sandbox.status !== "healthy") {
        throw new Error("Full access is disabled until sandbox health is confirmed.");
      }
      return { approvalPolicy: "never", sandbox: "danger-full-access" };
    }
    return { approvalPolicy: "on-request", sandbox: "workspace-write" };
  }

  private setActiveTurn(threadId: string, turnId: string): void {
    this.activeTurns.set(threadId, turnId);
    this.emit({ type: "active-turns", activeTurns: Object.fromEntries(this.activeTurns) });
  }

  private clearActiveTurn(threadId: string): void {
    if (this.activeTurns.delete(threadId)) {
      this.emit({ type: "active-turns", activeTurns: Object.fromEntries(this.activeTurns) });
    }
  }

  private approvalFromRequest(request: { id: string | number; method: string; params?: unknown }): PendingApproval {
    const params = (request.params ?? {}) as {
      threadId?: string;
      turnId?: string;
      itemId?: string;
      reason?: string | null;
      command?: string | string[] | null;
      cwd?: string | null;
      grantRoot?: string | null;
      networkApprovalContext?: { host?: string; protocol?: string } | null;
    };
    const command = Array.isArray(params.command) ? params.command.join(" ") : params.command ?? undefined;
    const network = params.networkApprovalContext ?? undefined;
    const diff = params.threadId && params.turnId && params.itemId ? this.filePatches.get(patchKey(params.threadId, params.turnId, params.itemId)) : undefined;
    const fileApproval = request.method === "item/fileChange/requestApproval" || request.method === "applyPatchApproval";
    return {
      requestId: request.id,
      method: request.method,
      threadId: params.threadId,
      turnId: params.turnId,
      itemId: params.itemId,
      title: approvalTitle(request.method, network),
      reason: params.reason ?? undefined,
      command,
      cwd: params.cwd ?? undefined,
      grantRoot: params.grantRoot ?? undefined,
      network,
      networkHost: network?.host,
      networkProtocol: network?.protocol,
      diff,
      diffMissing: fileApproval && !diff,
      params: request.params,
      receivedAt: Date.now()
    };
  }

  private clearFilePatches(threadId: string, turnId: string): void {
    const prefix = `${threadId}\u0000${turnId}\u0000`;
    for (const key of this.filePatches.keys()) {
      if (key.startsWith(prefix)) {
        this.filePatches.delete(key);
      }
    }
  }

  private updatePendingFileApproval(threadId: string, turnId: string, itemId: string): void {
    const diff = this.filePatches.get(patchKey(threadId, turnId, itemId));
    if (!diff) return;
    for (const [requestId, approval] of this.pendingApprovals) {
      if (approval.threadId === threadId && approval.turnId === turnId && approval.itemId === itemId && approval.diffMissing) {
        const updated = { ...approval, diff, diffMissing: false };
        this.pendingApprovals.set(requestId, updated);
        this.emit({ type: "approval", approval: updated });
      }
    }
  }
}

function toThreadSummary(thread: Thread): ThreadSummary {
  return {
    id: thread.id,
    name: thread.name,
    preview: thread.preview,
    cwd: String(thread.cwd),
    updatedAt: thread.updatedAt,
    status: String(thread.status)
  };
}

function isApprovalRequest(method: string): boolean {
  return (
    method === "item/commandExecution/requestApproval" ||
    method === "item/fileChange/requestApproval" ||
    method === "applyPatchApproval" ||
    method === "execCommandApproval"
  );
}

function approvalTitle(method: string, network?: unknown): string {
  if (network) return "Network access request";
  if (method.includes("command") || method === "execCommandApproval") return "Command approval";
  if (method.includes("file") || method === "applyPatchApproval") return "File change approval";
  return "Approval request";
}

function patchKey(threadId: string, turnId: string, itemId: string): string {
  return `${threadId}\u0000${turnId}\u0000${itemId}`;
}

function responseForApproval(method: string, decision: ApprovalDecision): unknown {
  if (method === "execCommandApproval" || method === "applyPatchApproval") {
    const legacy = {
      accept: "approved",
      acceptForSession: "approved_for_session",
      decline: "denied",
      cancel: "abort"
    } as const;
    return { decision: legacy[decision] };
  }
  return { decision };
}

function accountLabel(raw: unknown): string {
  if (raw && typeof raw === "object") {
    const object = raw as Record<string, unknown>;
    const email = object.email ?? object.accountEmail ?? object.login;
    if (typeof email === "string") {
      return email;
    }
  }
  return "Signed in";
}

function extractUrl(raw: unknown): string | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const object = raw as Record<string, unknown>;
  for (const key of ["url", "authUrl", "loginUrl", "verificationUri"]) {
    if (typeof object[key] === "string") {
      return object[key] as string;
    }
  }
  return null;
}

function redact(value: string): string {
  return value
    .replace(/Bearer\s+[A-Za-z0-9._-]+/g, "Bearer [REDACTED]")
    .replace(/sk-[A-Za-z0-9_-]+/g, "sk-[REDACTED]")
    .replace(/(access_token|refresh_token|api_key)=([^&\s]+)/gi, "$1=[REDACTED]");
}
