export type PermissionMode = "default" | "read-only" | "full-access" | "custom";

export type ProjectTrust = "trusted" | "untrusted";

export type ProjectRecord = {
  id: string;
  name: string;
  path: string;
  lastOpenedAt: number;
  trust: ProjectTrust;
  permissionMode: PermissionMode;
  model?: string;
};

export type BinaryInfo = {
  path: string;
  version: string;
  source: "bundled" | "system" | "explicit";
  warnings: string[];
  compatible: boolean;
  unverified: boolean;
};

export type SandboxHealth = {
  platform: string;
  status: "healthy" | "degraded" | "unsupported" | "unknown";
  checkedAt: number;
  details: string[];
  installHint?: string;
};

export type AppServerStatus =
  | { state: "stopped"; message?: string }
  | { state: "starting"; message?: string }
  | { state: "ready"; message?: string }
  | { state: "degraded"; message?: string }
  | { state: "crashed"; message: string };

export type ThreadSummary = {
  id: string;
  name: string | null;
  preview: string;
  cwd: string;
  updatedAt: number;
  status: string;
  archived?: boolean;
};

export type TranscriptItem = {
  id: string;
  threadId: string;
  turnId?: string;
  kind: "user" | "agent" | "reasoning" | "command" | "file" | "event" | "error";
  title?: string;
  text: string;
  status?: "running" | "done" | "error";
  createdAt: number;
  truncated?: boolean;
};

export type PendingApproval = {
  requestId: number | string;
  method: string;
  threadId?: string;
  turnId?: string;
  itemId?: string;
  title: string;
  reason?: string;
  command?: string;
  cwd?: string;
  grantRoot?: string;
  network?: unknown;
  networkHost?: string;
  networkProtocol?: string;
  diff?: string;
  diffMissing?: boolean;
  params: unknown;
  receivedAt: number;
};

export type ApprovalDecision = "accept" | "acceptForSession" | "decline" | "cancel";

export type AccountState = {
  authenticated: boolean;
  label: string;
  requiresOpenaiAuth?: boolean;
  raw?: unknown;
};

export type AppSnapshot = {
  version: string;
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  binary: BinaryInfo | null;
  sandbox: SandboxHealth;
  server: AppServerStatus;
  account: AccountState | null;
  activeTurns: Record<string, string>;
};

export type ClientEvent =
  | { type: "server-status"; status: AppServerStatus }
  | { type: "binary"; binary: BinaryInfo }
  | { type: "sandbox"; sandbox: SandboxHealth }
  | { type: "project-list"; projects: ProjectRecord[]; activeProject: ProjectRecord | null }
  | { type: "thread-list"; threads: ThreadSummary[] }
  | { type: "transcript"; item: TranscriptItem }
  | { type: "approval"; approval: PendingApproval }
  | { type: "approval-resolved"; requestId: number | string }
  | { type: "notification"; method: string; params: unknown }
  | { type: "account"; account: AccountState | null }
  | { type: "active-turns"; activeTurns: Record<string, string> }
  | { type: "error"; message: string };

export type OpenProjectResult = {
  project: ProjectRecord | null;
  cancelled: boolean;
};

export type StartTurnInput = {
  threadId?: string;
  projectId: string;
  text: string;
  model?: string;
};

export type RenameThreadInput = {
  threadId: string;
  name: string;
};

export type CodexDesktopApi = {
  getSnapshot(): Promise<AppSnapshot>;
  openProject(): Promise<OpenProjectResult>;
  trustProject(projectId: string, trust: ProjectTrust): Promise<ProjectRecord>;
  activateProject(projectId: string): Promise<ProjectRecord>;
  listThreads(projectId: string, archived?: boolean): Promise<ThreadSummary[]>;
  startThread(projectId: string): Promise<{ threadId: string; thread: unknown }>;
  resumeThread(threadId: string, projectId: string): Promise<unknown>;
  startTurn(input: StartTurnInput): Promise<{ threadId: string; turn: unknown }>;
  interruptTurn(threadId: string, turnId?: string): Promise<void>;
  approveRequest(requestId: number | string, decision: ApprovalDecision): Promise<void>;
  archiveThread(threadId: string): Promise<void>;
  unarchiveThread(threadId: string): Promise<void>;
  renameThread(input: RenameThreadInput): Promise<void>;
  readAccount(): Promise<AccountState | null>;
  loginChatGpt(): Promise<unknown>;
  logout(): Promise<void>;
  readConfig(): Promise<unknown>;
  listMcpServers(): Promise<unknown>;
  onEvents(handler: (events: ClientEvent[]) => void): () => void;
};

declare global {
  interface Window {
    codexLinux: CodexDesktopApi;
  }
}
