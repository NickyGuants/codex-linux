import { ipcMain } from "electron";
import type { CodexDesktopApp } from "../app.js";
import type { ApprovalDecision, ProjectTrust, RenameThreadInput, StartTurnInput } from "../../shared/ipc.js";

export function registerIpc(app: CodexDesktopApp): void {
  ipcMain.handle("codex:getSnapshot", () => app.snapshot());
  ipcMain.handle("codex:openProject", () => app.openProject());
  ipcMain.handle("codex:trustProject", (_event, projectId: string, trust: ProjectTrust) => app.trustProject(projectId, trust));
  ipcMain.handle("codex:listThreads", (_event, projectId: string, archived?: boolean) => app.listThreads(projectId, archived));
  ipcMain.handle("codex:startThread", (_event, projectId: string) => app.startThread(projectId));
  ipcMain.handle("codex:resumeThread", (_event, threadId: string, projectId: string) => app.resumeThread(threadId, projectId));
  ipcMain.handle("codex:startTurn", (_event, input: StartTurnInput) => app.startTurn(input));
  ipcMain.handle("codex:interruptTurn", (_event, threadId: string, turnId?: string) => app.interruptTurn(threadId, turnId));
  ipcMain.handle("codex:approveRequest", (_event, requestId: string | number, decision: ApprovalDecision) => app.approveRequest(requestId, decision));
  ipcMain.handle("codex:archiveThread", (_event, threadId: string) => app.archiveThread(threadId));
  ipcMain.handle("codex:unarchiveThread", (_event, threadId: string) => app.unarchiveThread(threadId));
  ipcMain.handle("codex:renameThread", (_event, input: RenameThreadInput) => app.renameThread(input));
  ipcMain.handle("codex:readAccount", () => app.readAccount());
  ipcMain.handle("codex:loginChatGpt", () => app.loginChatGpt());
  ipcMain.handle("codex:logout", () => app.logout());
  ipcMain.handle("codex:readConfig", () => app.readConfig());
  ipcMain.handle("codex:listMcpServers", () => app.listMcpServers());
}
