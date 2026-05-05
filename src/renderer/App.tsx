import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderPlus,
  ListFilter,
  MessageSquare,
  Monitor,
  MoreHorizontal,
  Package,
  PanelRight,
  Play,
  Settings,
  Shield,
  Square,
  X
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { AppSnapshot, ClientEvent, PendingApproval, ProjectRecord, ThreadSummary, TranscriptItem } from "../shared/ipc.js";

type ViewState = {
  snapshot: AppSnapshot | null;
  threads: ThreadSummary[];
  selectedThreadId: string | null;
  transcript: TranscriptItem[];
  approvals: PendingApproval[];
  activeTurns: Record<string, string>;
  archived: boolean;
  error: string | null;
};

type SettingsSection =
  | "Configuration"
  | "MCP servers"
  | "Environments";

const settingsSections: Array<{ name: SettingsSection; icon: LucideIcon }> = [
  { name: "Configuration", icon: Shield },
  { name: "MCP servers", icon: Package },
  { name: "Environments", icon: Monitor }
];

export function App() {
  const [state, setState] = useState<ViewState>({
    snapshot: null,
    threads: [],
    selectedThreadId: null,
    transcript: [],
    approvals: [],
    activeTurns: {},
    archived: false,
    error: null
  });
  const [composer, setComposer] = useState("");
  const [busy, setBusy] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("Configuration");
  const [settingsOutput, setSettingsOutput] = useState<{ title: string; text: string } | null>(null);
  const [rightPaneOpen, setRightPaneOpen] = useState(true);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);

  useEffect(() => {
    void window.codexLinux.getSnapshot().then((snapshot) => setState((prior) => ({ ...prior, snapshot, activeTurns: snapshot.activeTurns })));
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
  const hasConversation = filteredTranscript.length > 0;
  const currentTitle = selectedThread?.name || selectedThread?.preview || "What should we work on?";
  const turnRunning = state.selectedThreadId ? Boolean(state.activeTurns[state.selectedThreadId]) : false;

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

  async function activateProject(project: ProjectRecord) {
    const activated = await window.codexLinux.activateProject(project.id);
    const threads = await window.codexLinux.listThreads(project.id, state.archived);
    setState((prior) => ({
      ...prior,
      threads,
      selectedThreadId: threads[0]?.id ?? null,
      snapshot: prior.snapshot ? { ...prior.snapshot, activeProject: activated } : prior.snapshot
    }));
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
    if (!activeProject) {
      setState((prior) => ({ ...prior, selectedThreadId: null, transcript: [] }));
      return;
    }
    setBusy(true);
    try {
      const response = await window.codexLinux.startThread(activeProject.id);
      setState((prior) => ({ ...prior, selectedThreadId: response.threadId, transcript: [] }));
      await refreshThreads();
    } finally {
      setBusy(false);
    }
  }

  async function sendTurn() {
    if (!composer.trim()) return;
    if (!activeProject) {
      setProjectMenuOpen(true);
      setState((prior) => ({ ...prior, error: "Choose a project before sending." }));
      return;
    }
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

  if (settingsOpen) {
    return (
      <SettingsShell
        active={settingsSection}
        setActive={setSettingsSection}
        snapshot={state.snapshot}
        projects={state.snapshot?.projects ?? []}
        output={settingsOutput}
        onBack={() => setSettingsOpen(false)}
        onOpenProject={openProject}
        onReadConfig={() =>
          void window.codexLinux
            .readConfig()
            .then((config) => setSettingsOutput({ title: "Effective config", text: stringify(config) }))
            .catch((error) => setSettingsOutput({ title: "Effective config error", text: (error as Error).message }))
        }
        onListMcp={() =>
          void window.codexLinux
            .listMcpServers()
            .then((servers) => setSettingsOutput({ title: "MCP server status", text: stringify(servers) }))
            .catch((error) => setSettingsOutput({ title: "MCP server error", text: (error as Error).message }))
        }
      />
    );
  }

  return (
    <main className={rightPaneOpen ? "mac-shell inspector-open" : "mac-shell"}>
      <Sidebar
        projects={state.snapshot?.projects ?? []}
        threads={state.threads}
        activeProject={activeProject}
        selectedThreadId={state.selectedThreadId}
        archived={state.archived}
        onNewThread={() => void newThread()}
        onOpenProject={() => void openProject()}
        onActivateProject={(project) => void activateProject(project)}
        onSelectThread={(threadId) => setState((prior) => ({ ...prior, selectedThreadId: threadId }))}
        onToggleArchived={() => setState((prior) => ({ ...prior, archived: !prior.archived }))}
        onSettings={() => setSettingsOpen(true)}
      />

      <section className={rightPaneOpen ? "conversation-shell with-inspector" : "conversation-shell"}>
        <header className="chat-titlebar">
          <div className="chat-title">
            {hasConversation ? currentTitle : ""}
            {hasConversation && (
              <button className="title-more" aria-label="Conversation options">
                <MoreHorizontal size={16} />
              </button>
            )}
          </div>
          <div className="titlebar-actions">
            <button className="ghost-icon" title="Toggle inspector" onClick={() => setRightPaneOpen((open) => !open)}>
              <PanelRight size={16} />
            </button>
          </div>
        </header>

        <section className="conversation-main">
          {state.error && (
            <div className="mac-error">
              <span>{state.error}</span>
              <button onClick={() => setState((prior) => ({ ...prior, error: null }))}>
                <X size={14} />
              </button>
            </div>
          )}

          {activeProject && activeProject.trust === "untrusted" && (
            <div className="trust-inline">
              <span>{activeProject.name} is untrusted</span>
              <button onClick={() => void trustProject(activeProject, true)}>
                <Check size={14} />
                Trust
              </button>
            </div>
          )}

          {hasConversation ? (
            <div className="message-scroll">
              {filteredTranscript.map((item, index) => (
                <TranscriptRow key={`${item.id}-${index}`} item={item} />
              ))}
            </div>
          ) : (
            <div className="start-state">
              <h1>What should we work on?</h1>
            </div>
          )}

          <Composer
            value={composer}
            setValue={setComposer}
            busy={busy}
            running={turnRunning}
            activeProject={activeProject}
            projectMenuOpen={projectMenuOpen}
            projects={state.snapshot?.projects ?? []}
            onToggleProjectMenu={() => setProjectMenuOpen((open) => !open)}
            onProjectSelect={(project) => {
              setProjectMenuOpen(false);
              void activateProject(project);
            }}
            onOpenProject={() => {
              setProjectMenuOpen(false);
              void openProject();
            }}
            onSend={() => void sendTurn()}
            onInterrupt={() => state.selectedThreadId && void window.codexLinux.interruptTurn(state.selectedThreadId)}
          />
        </section>
      </section>

      {rightPaneOpen && <Inspector selectedThread={selectedThread} transcript={filteredTranscript} activeProject={activeProject} snapshot={state.snapshot} onArchive={archiveSelected} />}
      {approval && <ApprovalModal approval={approval} />}
    </main>
  );
}

function Sidebar({
  projects,
  threads,
  activeProject,
  selectedThreadId,
  archived,
  onNewThread,
  onOpenProject,
  onActivateProject,
  onSelectThread,
  onToggleArchived,
  onSettings
}: {
  projects: ProjectRecord[];
  threads: ThreadSummary[];
  activeProject: ProjectRecord | null;
  selectedThreadId: string | null;
  archived: boolean;
  onNewThread(): void;
  onOpenProject(): void;
  onActivateProject(project: ProjectRecord): void;
  onSelectThread(threadId: string): void;
  onToggleArchived(): void;
  onSettings(): void;
}) {
  return (
    <aside className="mac-sidebar">
      <div className="traffic-lights">
        <span className="close" />
        <span className="minimize" />
        <span className="maximize" />
        <button className="window-tool" aria-label="Toggle sidebar">
          <PanelRight size={13} />
        </button>
        <button className="window-tool" aria-label="Back">
          <ArrowLeft size={14} />
        </button>
        <button className="window-tool" aria-label="Forward">
          <ChevronRight size={14} />
        </button>
      </div>

      <nav className="sidebar-nav">
        <button onClick={onNewThread}>
          <MessageSquare size={16} />
          New chat
        </button>
      </nav>

      <section className="sidebar-section">
        <div className="sidebar-heading">
          <span>Projects</span>
          <div>
            <button className="mini-icon" title="Filter" onClick={onToggleArchived}>
              <ListFilter size={13} className={archived ? "active-mini" : ""} />
            </button>
            <button className="mini-icon" title="Open project" onClick={onOpenProject}>
              <FolderPlus size={13} />
            </button>
          </div>
        </div>
        <div className="project-groups">
          {projects.map((project) => {
            const projectThreads = project.id === activeProject?.id ? threads : [];
            return (
              <div className="project-group" key={project.id}>
                <button className="project-name" onClick={() => onActivateProject(project)}>
                  <Folder size={15} />
                  <span>{project.name}</span>
                </button>
                {projectThreads.length === 0 ? (
                  <div className="empty-project">No chats</div>
                ) : (
                  projectThreads.slice(0, 4).map((thread) => (
                    <button key={thread.id} className={thread.id === selectedThreadId ? "chat-row active" : "chat-row"} onClick={() => onSelectThread(thread.id)}>
                      <span>{thread.name || thread.preview || "Untitled chat"}</span>
                      <time>{relativeAge(thread.updatedAt)}</time>
                    </button>
                  ))
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="sidebar-section chat-section">
        <div className="sidebar-heading">
          <span>Chats</span>
          <button className="mini-icon" onClick={onNewThread}>
            <MessageSquare size={13} />
          </button>
        </div>
        {threads.slice(0, 5).map((thread) => (
          <button key={thread.id} className={thread.id === selectedThreadId ? "chat-row active" : "chat-row"} onClick={() => onSelectThread(thread.id)}>
            <span>{thread.name || thread.preview || "Untitled chat"}</span>
            <time>{relativeAge(thread.updatedAt)}</time>
          </button>
        ))}
      </section>

      <button className="settings-link" onClick={onSettings}>
        <Settings size={16} />
        Settings
      </button>
    </aside>
  );
}

function Composer({
  value,
  setValue,
  busy,
  running,
  activeProject,
  projectMenuOpen,
  projects,
  onToggleProjectMenu,
  onProjectSelect,
  onOpenProject,
  onSend,
  onInterrupt
}: {
  value: string;
  setValue(value: string): void;
  busy: boolean;
  running: boolean;
  activeProject: ProjectRecord | null;
  projectMenuOpen: boolean;
  projects: ProjectRecord[];
  onToggleProjectMenu(): void;
  onProjectSelect(project: ProjectRecord): void;
  onOpenProject(): void;
  onSend(): void;
  onInterrupt(): void;
}) {
  return (
    <div className="composer-wrap">
      <div className="mac-composer">
        <textarea
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
              event.preventDefault();
              onSend();
            }
          }}
          placeholder="Ask Codex anything"
        />
        <div className="composer-toolbar">
          <div className="toolbar-left">
            <span className="auto-review">
              <Shield size={14} />
              Auto-review
            </span>
          </div>
          <div className="toolbar-right">
            <button className="send-round" onClick={running ? onInterrupt : onSend} disabled={!running && (busy || !value.trim())}>
              {running ? <Square size={15} /> : <Play size={17} />}
            </button>
          </div>
        </div>
      </div>
      <div className="project-picker">
        <div className="menu-anchor">
          <button onClick={onToggleProjectMenu}>
            <FolderPlus size={14} />
            {activeProject ? activeProject.name : "Work in a project"}
            <ChevronDown size={13} />
          </button>
          {projectMenuOpen && (
            <div className="floating-menu project-menu">
              {projects.map((project) => (
                <button key={project.id} onClick={() => onProjectSelect(project)}>
                  <Folder size={15} />
                  {project.name}
                </button>
              ))}
              <div className="menu-separator" />
              <button onClick={onOpenProject}>
                <FolderPlus size={15} />
                Add new project
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function TranscriptRow({ item }: { item: TranscriptItem }) {
  const text = item.text.trimEnd();
  if (item.kind === "user") {
    return <div className="user-bubble">{text}</div>;
  }
  return (
    <article className={`message-card ${item.kind}`}>
      <div className="message-meta">
        <span>{item.title ?? labelForKind(item.kind)}</span>
        {(item.status || item.truncated) && <small>{item.truncated ? "visible output truncated" : item.status}</small>}
      </div>
      <div className="message-body">{looksLikeCode(text) ? <pre>{text}</pre> : <p>{text}</p>}</div>
    </article>
  );
}

function Inspector({
  selectedThread,
  transcript,
  activeProject,
  snapshot,
  onArchive
}: {
  selectedThread: ThreadSummary | null;
  transcript: TranscriptItem[];
  activeProject: ProjectRecord | null;
  snapshot: AppSnapshot | null;
  onArchive(): void;
}) {
  const artifacts = transcript.filter((item) => item.kind === "file").slice(-4);
  return (
    <aside className="inspector">
      <div className="inspector-tabs">
        <button className="active">
          <ListFilter size={15} />
          Summary
        </button>
      </div>
      <section>
        <h3>Artifacts</h3>
        {artifacts.length === 0 ? (
          <p>No artifacts yet</p>
        ) : (
          artifacts.map((item) => (
            <div className="artifact-row" key={item.id}>
              <FileText size={15} />
              {item.title ?? "Changed file"}
            </div>
          ))
        )}
      </section>
      <section>
        <h3>Runtime</h3>
        <div className="runtime-line">
          <span>Server</span>
          <strong>{snapshot?.server.state ?? "unknown"}</strong>
        </div>
        <div className="runtime-line">
          <span>Project</span>
          <strong>{activeProject?.name ?? "None"}</strong>
        </div>
        <div className="runtime-line">
          <span>Permissions</span>
          <strong>{permissionLabel(activeProject)}</strong>
        </div>
      </section>
      <section>
        <h3>Thread</h3>
        <button className="subtle-button" disabled={!selectedThread} onClick={onArchive}>
          {selectedThread ? "Archive thread" : "No thread selected"}
        </button>
      </section>
    </aside>
  );
}

function SettingsShell({
  active,
  setActive,
  snapshot,
  projects,
  output,
  onBack,
  onOpenProject,
  onReadConfig,
  onListMcp
}: {
  active: SettingsSection;
  setActive(section: SettingsSection): void;
  snapshot: AppSnapshot | null;
  projects: ProjectRecord[];
  output: { title: string; text: string } | null;
  onBack(): void;
  onOpenProject(): void;
  onReadConfig(): void;
  onListMcp(): void;
}) {
  return (
    <main className="settings-shell">
      <aside className="settings-sidebar">
        <div className="traffic-lights">
          <span className="close" />
          <span className="minimize" />
          <span className="maximize" />
        </div>
        <button className="back-button" onClick={onBack}>
          <ArrowLeft size={15} />
          Back to app
        </button>
        <nav>
          {settingsSections.map(({ name, icon: Icon }) => (
            <button key={name} className={active === name ? "active" : ""} onClick={() => setActive(name)}>
              <Icon size={16} />
              {name}
            </button>
          ))}
        </nav>
      </aside>
      <section className="settings-content">
        <SettingsContent active={active} snapshot={snapshot} projects={projects} output={output} onOpenProject={onOpenProject} onReadConfig={onReadConfig} onListMcp={onListMcp} />
      </section>
    </main>
  );
}

function SettingsContent({
  active,
  snapshot,
  projects,
  output,
  onOpenProject,
  onReadConfig,
  onListMcp
}: {
  active: SettingsSection;
  snapshot: AppSnapshot | null;
  projects: ProjectRecord[];
  output: { title: string; text: string } | null;
  onOpenProject(): void;
  onReadConfig(): void;
  onListMcp(): void;
}) {
  const configOutput = output && output.title.toLowerCase().includes("config") ? output : null;
  const mcpOutput = output && output.title.toLowerCase().includes("mcp") ? output : null;

  if (active === "Configuration") {
    return (
      <SettingsPage title="Configuration" subtitle="Current Codex runtime state and App Server-backed configuration.">
        <SettingGroup title="Runtime">
          <SettingRow title="Server" text={snapshot?.server.message} control={<Pill>{snapshot?.server.state ?? "Unknown"}</Pill>} />
          <SettingRow title="Codex version" text={snapshot?.binary?.path ?? "No managed binary resolved yet"} control={<Pill>{snapshot?.binary?.version ?? "Missing"}</Pill>} />
          <SettingRow title="Binary source" text={snapshot?.binary?.compatible === false ? "Version is blocked by compatibility policy" : undefined} control={<Pill>{snapshot?.binary?.source ?? "Unknown"}</Pill>} />
          <SettingRow title="Sandbox health" text={snapshot?.sandbox.details.join(" ") || snapshot?.sandbox.installHint} control={<Pill>{snapshot?.sandbox.status ?? "Unknown"}</Pill>} />
          <SettingRow title="Account" text={snapshot?.account?.requiresOpenaiAuth ? "OpenAI authentication required" : undefined} control={<Pill>{snapshot?.account?.label ?? "Unknown"}</Pill>} />
        </SettingGroup>
        <SettingGroup title="Config">
          <SettingRow title="Effective config" text="Read current configuration through App Server" control={<button onClick={onReadConfig}>Read config</button>} />
          {configOutput && <OutputBlock output={configOutput} />}
        </SettingGroup>
      </SettingsPage>
    );
  }

  if (active === "MCP servers") {
    return (
      <SettingsPage title="MCP servers" subtitle="Current MCP server status from App Server.">
        <SettingGroup title="Servers">
          <SettingRow title="Configured servers" text="Read current MCP status through App Server" control={<button onClick={onListMcp}>Refresh</button>} />
          {mcpOutput && <OutputBlock output={mcpOutput} />}
        </SettingGroup>
      </SettingsPage>
    );
  }

  if (active === "Environments") {
    return (
      <SettingsPage title="Environments" subtitle="Projects known to this desktop client.">
        <SettingGroup title="Projects">
          {projects.length === 0 ? <SettingRow title="No projects" text="Open a project to start a Codex workspace." /> : projects.map((project) => <SettingRow key={project.id} title={project.name} text={project.path} control={<Pill>{project.trust}</Pill>} />)}
          <button onClick={onOpenProject}>Add project</button>
        </SettingGroup>
      </SettingsPage>
    );
  }

  return null;
}

function SettingsPage({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="settings-page">
      <header>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </header>
      {children}
    </div>
  );
}

function SettingGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="setting-group">
      {title && <h2>{title}</h2>}
      <div className="setting-card">{children}</div>
    </section>
  );
}

function SettingRow({ title, text, control }: { title: string; text?: string; control?: ReactNode }) {
  return (
    <div className="setting-row">
      <div>
        <strong>{title}</strong>
        {text && <span>{text}</span>}
      </div>
      {control && <div className="setting-control">{control}</div>}
    </div>
  );
}

function Pill({ children }: { children: ReactNode }) {
  return <span className="settings-pill">{children}</span>;
}

function OutputBlock({ output }: { output: { title: string; text: string } }) {
  return (
    <div className="settings-output">
      <strong>{output.title}</strong>
      <pre>{output.text}</pre>
    </div>
  );
}

function ApprovalModal({ approval }: { approval: PendingApproval }) {
  const [busy, setBusy] = useState(false);
  const waitingForDiff = Boolean(approval.diffMissing);
  const networkLabel = approval.networkHost ? `${approval.networkProtocol ?? "network"}://${approval.networkHost}` : null;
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
        {networkLabel && (
          <div className="network-approval">
            <strong>{networkLabel}</strong>
            <span>Codex is requesting managed network access for this destination.</span>
          </div>
        )}
        {approval.reason && <p>{approval.reason}</p>}
        {approval.command && <pre className="approval-command">{approval.command}</pre>}
        {approval.diff && <pre className="approval-command">{approval.diff}</pre>}
        {waitingForDiff && <p className="approval-warning">Waiting for the file diff before approval is allowed.</p>}
        {!approval.command && !approval.diff && !waitingForDiff && <pre className="approval-command">{JSON.stringify(approval.params, null, 2)}</pre>}
        <div className="approval-actions">
          <button onClick={() => void decide("decline")} disabled={busy}>
            Decline
          </button>
          <button onClick={() => void decide("cancel")} disabled={busy}>
            Cancel turn
          </button>
          <button onClick={() => void decide("acceptForSession")} disabled={busy || waitingForDiff}>
            Allow session
          </button>
          <button className="approve-button" onClick={() => void decide("accept")} disabled={busy || waitingForDiff}>
            Approve once
          </button>
        </div>
      </section>
    </div>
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
    } else if (event.type === "active-turns") {
      next = { ...next, activeTurns: event.activeTurns, snapshot: next.snapshot ? { ...next.snapshot, activeTurns: event.activeTurns } : next.snapshot };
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
  const combined = `${copy[index].text}${item.text}`;
  const limit = item.kind === "command" ? 24_000 : 120_000;
  const truncated = combined.length > limit || copy[index].truncated || item.truncated;
  copy[index] = {
    ...copy[index],
    text: truncated ? combined.slice(-limit) : combined,
    status: item.status,
    createdAt: item.createdAt,
    truncated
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

function labelForKind(kind: TranscriptItem["kind"]): string {
  if (kind === "agent") return "Codex";
  if (kind === "command") return "Command";
  if (kind === "file") return "File change";
  if (kind === "reasoning") return "Reasoning";
  if (kind === "error") return "Error";
  return "Event";
}

function looksLikeCode(value: string): boolean {
  return value.includes("\n") || value.startsWith("{") || value.startsWith("$") || value.includes("pnpm ") || value.includes("git ");
}

function relativeAge(timestamp: number): string {
  if (!timestamp) return "";
  const diff = Math.max(1, Date.now() / 1000 - timestamp);
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d`;
  return `${Math.floor(diff / 604800)}w`;
}

function stringify(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}
