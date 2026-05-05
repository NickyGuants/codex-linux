const { contextBridge, ipcRenderer } = require("electron");

const api = {
  getSnapshot: () => ipcRenderer.invoke("codex:getSnapshot"),
  openProject: () => ipcRenderer.invoke("codex:openProject"),
  trustProject: (projectId, trust) => ipcRenderer.invoke("codex:trustProject", projectId, trust),
  activateProject: (projectId) => ipcRenderer.invoke("codex:activateProject", projectId),
  listThreads: (projectId, archived) => ipcRenderer.invoke("codex:listThreads", projectId, archived),
  startThread: (projectId) => ipcRenderer.invoke("codex:startThread", projectId),
  resumeThread: (threadId, projectId) => ipcRenderer.invoke("codex:resumeThread", threadId, projectId),
  startTurn: (input) => ipcRenderer.invoke("codex:startTurn", input),
  interruptTurn: (threadId, turnId) => ipcRenderer.invoke("codex:interruptTurn", threadId, turnId),
  approveRequest: (requestId, decision) => ipcRenderer.invoke("codex:approveRequest", requestId, decision),
  archiveThread: (threadId) => ipcRenderer.invoke("codex:archiveThread", threadId),
  unarchiveThread: (threadId) => ipcRenderer.invoke("codex:unarchiveThread", threadId),
  renameThread: (input) => ipcRenderer.invoke("codex:renameThread", input),
  readAccount: () => ipcRenderer.invoke("codex:readAccount"),
  loginChatGpt: () => ipcRenderer.invoke("codex:loginChatGpt"),
  logout: () => ipcRenderer.invoke("codex:logout"),
  readConfig: () => ipcRenderer.invoke("codex:readConfig"),
  listMcpServers: () => ipcRenderer.invoke("codex:listMcpServers"),
  onEvents: (handler) => {
    const listener = (_event, events) => handler(events);
    ipcRenderer.on("codex:events", listener);
    return () => ipcRenderer.removeListener("codex:events", listener);
  }
};

contextBridge.exposeInMainWorld("codexLinux", api);
