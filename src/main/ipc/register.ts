import { ipcMain } from "electron";
import type { CodexDesktopApp } from "../app.js";
import type { ApprovalDecision, ProjectTrust, RenameThreadInput, StartTurnInput } from "../../shared/ipc.js";

export function registerIpc(app: CodexDesktopApp): void {
  ipcMain.handle("codex:getSnapshot", () => app.snapshot());
  ipcMain.handle("codex:openProject", () => app.openProject());
  ipcMain.handle("codex:trustProject", (_event, projectId: unknown, trust: unknown) => app.trustProject(assertString(projectId, "projectId"), assertTrust(trust)));
  ipcMain.handle("codex:activateProject", (_event, projectId: unknown) => app.activateProject(assertString(projectId, "projectId")));
  ipcMain.handle("codex:listThreads", (_event, projectId: unknown, archived?: unknown) => app.listThreads(assertString(projectId, "projectId"), assertOptionalBoolean(archived, "archived")));
  ipcMain.handle("codex:startThread", (_event, projectId: unknown) => app.startThread(assertString(projectId, "projectId")));
  ipcMain.handle("codex:resumeThread", (_event, threadId: unknown, projectId: unknown) => app.resumeThread(assertString(threadId, "threadId"), assertString(projectId, "projectId")));
  ipcMain.handle("codex:startTurn", (_event, input: unknown) => app.startTurn(assertStartTurn(input)));
  ipcMain.handle("codex:interruptTurn", (_event, threadId: unknown) => app.interruptTurn(assertString(threadId, "threadId")));
  ipcMain.handle("codex:approveRequest", (_event, requestId: unknown, decision: unknown) => app.approveRequest(assertRequestId(requestId), assertApprovalDecision(decision)));
  ipcMain.handle("codex:archiveThread", (_event, threadId: unknown) => app.archiveThread(assertString(threadId, "threadId")));
  ipcMain.handle("codex:unarchiveThread", (_event, threadId: unknown) => app.unarchiveThread(assertString(threadId, "threadId")));
  ipcMain.handle("codex:renameThread", (_event, input: unknown) => app.renameThread(assertRenameThread(input)));
  ipcMain.handle("codex:readAccount", () => app.readAccount());
  ipcMain.handle("codex:loginChatGpt", () => app.loginChatGpt());
  ipcMain.handle("codex:logout", () => app.logout());
  ipcMain.handle("codex:readConfig", () => app.readConfig());
  ipcMain.handle("codex:listMcpServers", () => app.listMcpServers());
}

function assertString(value: unknown, name: string, maxLength = 4096): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maxLength) {
    throw new Error(`Invalid ${name}`);
  }
  return value;
}

function assertOptionalBoolean(value: unknown, name: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw new Error(`Invalid ${name}`);
  }
  return value;
}

function assertTrust(value: unknown): ProjectTrust {
  if (value !== "trusted" && value !== "untrusted") {
    throw new Error("Invalid project trust value");
  }
  return value;
}

function assertRequestId(value: unknown): string | number {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "string" && value.length > 0 && value.length <= 256) return value;
  throw new Error("Invalid request id");
}

function assertApprovalDecision(value: unknown): ApprovalDecision {
  if (value === "accept" || value === "acceptForSession" || value === "decline" || value === "cancel") {
    return value;
  }
  throw new Error("Invalid approval decision");
}

function assertStartTurn(value: unknown): StartTurnInput {
  const input = assertPlainObject(value, "startTurn input");
  return {
    projectId: assertString(input.projectId, "projectId"),
    threadId: input.threadId === undefined ? undefined : assertString(input.threadId, "threadId"),
    text: assertString(input.text, "text", 200_000),
    model: input.model === undefined ? undefined : assertString(input.model, "model", 256)
  };
}

function assertRenameThread(value: unknown): RenameThreadInput {
  const input = assertPlainObject(value, "renameThread input");
  return {
    threadId: assertString(input.threadId, "threadId"),
    name: assertString(input.name, "name", 200)
  };
}

function assertPlainObject(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new Error(`Invalid ${name}`);
  }
  return value as Record<string, unknown>;
}
