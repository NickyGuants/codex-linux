import { useEffect, useMemo, useState } from "react";
import {
  Archive,
  Check,
  FolderOpen,
  GitBranch,
  LogIn,
  LogOut,
  Play,
  RefreshCcw,
  Shield,
  Square,
  Terminal,
  Undo2,
  X
} from "lucide-react";
import type { AppSnapshot, ClientEvent, PendingApproval, ProjectRecord, ThreadSummary, TranscriptItem } from "../shared/ipc.js";

type ViewState = {
  snapshot: AppSnapshot | null;
  threads: ThreadSummary[];
  selectedThreadId: string | null;
  transcript: TranscriptItem[];
  approvals: PendingApproval[];
  archived: boolean;
  error: string | null;
};

export function App() {
  const [state, setState] = useState<ViewState>({
    snapshot: null,
    threads: [],
    selectedThreadId: null,
    transcript: [],
    approvals: [],
    archived: false,
    error: null
  });
  const [composer, setComposer] = useState("");
  const [busy, setBusy] = useState(false);
  const [runtimeOpen, setRuntimeOpen] = useState(false);

  useEffect(() => {
    void window.codexLinux.getSnapshot().then((snapshot) => setState((prior) => ({ ...prior, snapshot })));
    const unsubscribe = window.codexLinux.onEvents((events) => {
      setState((prior) => reduceEvents(prior, events));
    });
    return unsubscribe;
  }, []);

  const activeProject = state.snapshot?.activeProject ?? null;
  const selectedThread = state.threads.find((thread) => thread.id === state.selectedThreadId) ?? null;
  const filteredTranscript = useMemo(
    () => state.transcript.filter((item) => !state.selectedThreadId || item.threadId === state.selectedThreadId || item.threadId === "system"),
    [state.transcript, state.selectedThreadId]
  );

  async function openProject() {
    setBusy(true);
    try {
      const result = await window.codexLinux.openProject();
      if (result.project) {
        const threads = await window.codexLinux.listThreads(result.project.id, state.archived);
        setState((prior) => ({
          ...prior,
          threads,
          selectedThreadId: threads[0]?.id ?? null
        }));
      }
    } catch (error) {
      setState((prior) => ({ ...prior, error: (error as Error).message }));
    } finally {
      setBusy(false);
    }
  }

  async function trustProject(project: ProjectRecord, trusted: boolean) {
    const updated = await window.codexLinux.trustProject(project.id, trusted ? "trusted" : "untrusted");
    setState((prior) =>
      prior.snapshot
        ? {
            ...prior,
            snapshot: {
              ...prior.snapshot,
              activeProject: updated,
              projects: prior.snapshot.projects.map((item) => (item.id === updated.id ? updated : item))
            }
          }
        : prior
    );
  }

  async function refreshThreads() {
    if (!activeProject) return;
    const threads = await window.codexLinux.listThreads(activeProject.id, state.archived);
    setState((prior) => ({ ...prior, threads, selectedThreadId: prior.selectedThreadId ?? threads[0]?.id ?? null }));
  }

  async function newThread() {
    if (!activeProject) return;
    setBusy(true);
    try {
      const response = await window.codexLinux.startThread(activeProject.id);
      setState((prior) => ({ ...prior, selectedThreadId: response.threadId }));
      await refreshThreads();
    } finally {
      setBusy(false);
    }
  }

  async function sendTurn() {
    if (!activeProject || !composer.trim()) return;
    setBusy(true);
    const text = composer.trim();
    setComposer("");
    try {
      const response = await window.codexLinux.startTurn({
        projectId: activeProject.id,
        threadId: state.selectedThreadId ?? undefined,
        text
      });
      setState((prior) => ({ ...prior, selectedThreadId: response.threadId }));
    } catch (error) {
      setState((prior) => ({ ...prior, error: (error as Error).message }));
    } finally {
      setBusy(false);
    }
  }

  async function archiveSelected() {
    if (!selectedThread) return;
    if (state.archived) {
      await window.codexLinux.unarchiveThread(selectedThread.id);
    } else {
      await window.codexLinux.archiveThread(selectedThread.id);
    }
    await refreshThreads();
  }

  const approval = state.approvals[0] ?? null;

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <Terminal size={18} />
          <div>
            <strong>Codex Linux Desktop</strong>
            <span>Community client</span>
          </div>
        </div>

        <button className="primary-action" onClick={openProject} disabled={busy}>
          <FolderOpen size={16} />
          Open project
        </button>

        <section className="panel">
          <div className="panel-title">Projects</div>
          <div className="project-list">
            {(state.snapshot?.projects ?? []).map((project) => (
              <button
                key={project.id}
                className={project.id === activeProject?.id ? "project active" : "project"}
                onClick={() => {
                  void window.codexLinux.listThreads(project.id, state.archived).then((threads) => {
                    setState((prior) => ({
                      ...prior,
                      threads,
                      selectedThreadId: threads[0]?.id ?? null,
                      snapshot: prior.snapshot
                        ? {
                            ...prior.snapshot,
                            activeProject: project
                          }
                        : prior.snapshot
                    }));
                  });
                }}
              >
                <span>{project.name}</span>
                <small>{project.trust}</small>
              </button>
            ))}
          </div>
        </section>

        <section className="panel">
          <div className="panel-title">Account</div>
          <div className="account-row">
            <span>{state.snapshot?.account?.label ?? "Not checked"}</span>
            {state.snapshot?.account?.authenticated ? (
              <button className="icon-button" title="Sign out" onClick={() => void window.codexLinux.logout()}>
                <LogOut size={15} />
              </button>
            ) : (
              <button className="icon-button" title="Sign in" onClick={() => void window.codexLinux.loginChatGpt()}>
                <LogIn size={15} />
              </button>
            )}
          </div>
        </section>

        <section className="panel">
          <div className="panel-title">Runtime</div>
          <button className="secondary-action" onClick={() => setRuntimeOpen((open) => !open)}>
            <Shield size={15} />
            Details
          </button>
          <div className="runtime-summary">
            <span>{state.snapshot?.binary?.source ?? "missing"}</span>
            <span>{state.snapshot?.sandbox.status ?? "unknown"}</span>
          </div>
          <div className="runtime-actions">
            <button
              className="icon-button"
              title="Read config"
              onClick={() =>
                void window.codexLinux.readConfig().then((config) =>
                  setState((prior) => ({
                    ...prior,
                    transcript: [
                      ...prior.transcript,
                      {
                        id: `config-${Date.now()}`,
                        threadId: "system",
                        kind: "event",
                        title: "Config",
                        text: JSON.stringify(config, null, 2),
                        createdAt: Date.now()
                      }
                    ]
                  }))
                )
              }
            >
              <Terminal size={15} />
            </button>
            <button
              className="icon-button"
              title="List MCP servers"
              onClick={() =>
                void window.codexLinux.listMcpServers().then((servers) =>
                  setState((prior) => ({
                    ...prior,
                    transcript: [
                      ...prior.transcript,
                      {
                        id: `mcp-${Date.now()}`,
                        threadId: "system",
                        kind: "event",
                        title: "MCP servers",
                        text: JSON.stringify(servers, null, 2),
                        createdAt: Date.now()
                      }
                    ]
                  }))
                )
              }
            >
              <RefreshCcw size={15} />
            </button>
          </div>
        </section>
      </aside>

      <section className="thread-pane">
        <div className="pane-toolbar">
          <button className="icon-button" title="Refresh threads" onClick={refreshThreads} disabled={!activeProject}>
            <RefreshCcw size={15} />
          </button>
          <button className="icon-button" title="New thread" onClick={newThread} disabled={!activeProject || busy}>
            <GitBranch size={15} />
          </button>
          <button className={state.archived ? "toggle active" : "toggle"} onClick={() => setState((prior) => ({ ...prior, archived: !prior.archived }))}>
            Archived
          </button>
        </div>
        <div className="thread-list">
          {state.threads.map((thread) => (
            <button key={thread.id} className={thread.id === state.selectedThreadId ? "thread active" : "thread"} onClick={() => setState((prior) => ({ ...prior, selectedThreadId: thread.id }))}>
              <strong>{thread.name || thread.preview || "Untitled thread"}</strong>
              <span>{new Date(thread.updatedAt * 1000).toLocaleString()}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="work-pane">
        <header className="status-strip">
          <StatusPill label="Project" value={activeProject?.name ?? "None"} />
          <StatusPill label="Mode" value="Local" />
          <StatusPill label="Permissions" value={permissionLabel(activeProject)} icon={<Shield size={14} />} />
          <StatusPill label="Server" value={state.snapshot?.server.state ?? "unknown"} />
          <StatusPill label="Codex" value={state.snapshot?.binary?.version ?? "missing"} />
        </header>

        {activeProject && activeProject.trust === "untrusted" && (
          <div className="trust-banner">
            <span>{activeProject.path}</span>
            <button onClick={() => void trustProject(activeProject, true)}>
              <Check size={15} />
              Trust
            </button>
          </div>
        )}

        {state.error && (
          <div className="error-banner">
            <span>{state.error}</span>
            <button onClick={() => setState((prior) => ({ ...prior, error: null }))}>
              <X size={15} />
            </button>
          </div>
        )}

        <div className="transcript">
          {filteredTranscript.length === 0 ? (
            <div className="empty-state">
              <Terminal size={24} />
              <span>{activeProject ? "Start a thread or send a turn." : "Open a project to begin."}</span>
            </div>
          ) : (
            filteredTranscript.map((item, index) => <TranscriptRow key={`${item.id}-${index}`} item={item} />)
          )}
        </div>

        <footer className="composer">
          <textarea
            value={composer}
            onChange={(event) => setComposer(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                void sendTurn();
              }
            }}
            disabled={!activeProject || busy}
          />
          <div className="composer-actions">
            <button className="icon-button" title="Interrupt" disabled={!state.selectedThreadId} onClick={() => state.selectedThreadId && void window.codexLinux.interruptTurn(state.selectedThreadId)}>
              <Square size={16} />
            </button>
            <button className="icon-button" title={state.archived ? "Unarchive" : "Archive"} disabled={!selectedThread} onClick={archiveSelected}>
              {state.archived ? <Undo2 size={16} /> : <Archive size={16} />}
            </button>
            <button className="send-button" onClick={sendTurn} disabled={!activeProject || !composer.trim() || busy}>
              <Play size={16} />
              Send
            </button>
          </div>
        </footer>
      </section>

      {approval && <ApprovalModal approval={approval} />}
      {runtimeOpen && state.snapshot && <RuntimeDrawer snapshot={state.snapshot} onClose={() => setRuntimeOpen(false)} />}
    </main>
  );
}

function StatusPill({ label, value, icon }: { label: string; value: string; icon?: React.ReactNode }) {
  return (
    <div className="status-pill">
      {icon}
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function TranscriptRow({ item }: { item: TranscriptItem }) {
  return (
    <article className={`transcript-row ${item.kind}`}>
      <div className="row-meta">
        <span>{item.title ?? item.kind}</span>
        {item.status && <small>{item.status}</small>}
      </div>
      <pre>{item.text}</pre>
    </article>
  );
}

function ApprovalModal({ approval }: { approval: PendingApproval }) {
  const [busy, setBusy] = useState(false);
  async function decide(decision: "accept" | "acceptForSession" | "decline" | "cancel") {
    setBusy(true);
    try {
      await window.codexLinux.approveRequest(approval.requestId, decision);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <section className="approval-modal">
        <header>
          <strong>{approval.title}</strong>
          <span>{approval.cwd ?? approval.grantRoot ?? approval.threadId}</span>
        </header>
        {approval.reason && <p>{approval.reason}</p>}
        {approval.command && <pre className="approval-command">{approval.command}</pre>}
        {!approval.command && <pre className="approval-command">{JSON.stringify(approval.params, null, 2)}</pre>}
        <div className="approval-actions">
          <button onClick={() => void decide("decline")} disabled={busy}>
            Decline
          </button>
          <button onClick={() => void decide("cancel")} disabled={busy}>
            Cancel turn
          </button>
          <button onClick={() => void decide("acceptForSession")} disabled={busy}>
            Allow session
          </button>
          <button className="send-button" onClick={() => void decide("accept")} disabled={busy}>
            Approve once
          </button>
        </div>
      </section>
    </div>
  );
}

function RuntimeDrawer({ snapshot, onClose }: { snapshot: AppSnapshot; onClose: () => void }) {
  return (
    <aside className="runtime-drawer">
      <header>
        <strong>Runtime</strong>
        <button className="icon-button" title="Close" onClick={onClose}>
          <X size={15} />
        </button>
      </header>
      <dl>
        <dt>Server</dt>
        <dd>{snapshot.server.state}</dd>
        <dt>Binary</dt>
        <dd>{snapshot.binary ? `${snapshot.binary.version} (${snapshot.binary.source})` : "missing"}</dd>
        <dt>Path</dt>
        <dd>{snapshot.binary?.path ?? "none"}</dd>
        <dt>Sandbox</dt>
        <dd>{snapshot.sandbox.status}</dd>
        <dt>Checked</dt>
        <dd>{snapshot.sandbox.checkedAt ? new Date(snapshot.sandbox.checkedAt).toLocaleString() : "not checked"}</dd>
      </dl>
      <div className="drawer-log">
        {snapshot.sandbox.details.map((detail, index) => (
          <pre key={index}>{detail}</pre>
        ))}
        {snapshot.binary?.warnings.map((warning, index) => (
          <pre key={`warning-${index}`}>{warning}</pre>
        ))}
      </div>
    </aside>
  );
}

function reduceEvents(prior: ViewState, events: ClientEvent[]): ViewState {
  let next = prior;
  for (const event of events) {
    if (event.type === "server-status" && next.snapshot) {
      next = { ...next, snapshot: { ...next.snapshot, server: event.status } };
    } else if (event.type === "binary" && next.snapshot) {
      next = { ...next, snapshot: { ...next.snapshot, binary: event.binary } };
    } else if (event.type === "sandbox" && next.snapshot) {
      next = { ...next, snapshot: { ...next.snapshot, sandbox: event.sandbox } };
    } else if (event.type === "project-list" && next.snapshot) {
      next = { ...next, snapshot: { ...next.snapshot, projects: event.projects, activeProject: event.activeProject } };
    } else if (event.type === "thread-list") {
      next = { ...next, threads: event.threads, selectedThreadId: next.selectedThreadId ?? event.threads[0]?.id ?? null };
    } else if (event.type === "transcript") {
      next = { ...next, transcript: appendTranscript(next.transcript, event.item) };
    } else if (event.type === "approval") {
      next = { ...next, approvals: [event.approval, ...next.approvals.filter((item) => item.requestId !== event.approval.requestId)] };
    } else if (event.type === "approval-resolved") {
      next = { ...next, approvals: next.approvals.filter((item) => item.requestId !== event.requestId) };
    } else if (event.type === "account" && next.snapshot) {
      next = { ...next, snapshot: { ...next.snapshot, account: event.account } };
    } else if (event.type === "error") {
      next = { ...next, error: event.message };
    }
  }
  return next;
}

function appendTranscript(items: TranscriptItem[], item: TranscriptItem): TranscriptItem[] {
  const index = items.findIndex((candidate) => candidate.id === item.id && candidate.kind === item.kind);
  if (index === -1 || item.kind === "event" || item.kind === "user" || item.kind === "error") {
    return [...items, item].slice(-500);
  }
  const copy = [...items];
  copy[index] = {
    ...copy[index],
    text: `${copy[index].text}${item.text}`,
    status: item.status,
    createdAt: item.createdAt
  };
  return copy.slice(-500);
}

function permissionLabel(project: ProjectRecord | null): string {
  if (!project) return "Default";
  if (project.permissionMode === "read-only") return "Read-only";
  if (project.permissionMode === "full-access") return "Full access";
  if (project.permissionMode === "custom") return "Custom";
  return "Default";
}
