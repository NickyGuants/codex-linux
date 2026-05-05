# Codex Linux Desktop: Technical Specification

**Version:** 0.1 (draft)
**Date:** May 2026
**Stack:** Electron + Node.js + TypeScript

---

## 1. Overview

### 1.1 Purpose

A standalone Linux desktop application for OpenAI Codex, the open-source coding agent. Codex currently ships an official desktop app for macOS and Windows, plus CLI and IDE integrations that run on Linux. There is currently no official standalone Linux desktop app, so this project targets that Linux gap.

This is a community desktop client for OpenAI Codex. It must not imply that it is created, supported, certified, or endorsed by OpenAI.

### 1.2 Why Linux

Linux is the dominant developer workstation for backend, DevOps, and infrastructure work. Many users run Codex via the CLI today but want a richer GUI experience for thread management, approval flows, and diff review without needing VS Code installed.

### 1.3 Why Electron

The Codex App Server protocol is JSON over stdio. The reference VS Code extension is TypeScript. Most existing tooling, type generation, and example code lives in the JavaScript ecosystem. Electron lets us reuse the official TypeScript types directly, ship a familiar developer-focused UI built with web technologies, and offer cross-platform expansion later (macOS, Windows) at low marginal cost.

The cost (around 150 MB binary, around 200 MB RAM at idle) is acceptable for a tool developers will keep open all day alongside an IDE, terminal, and browser.

### 1.4 Non-goals

- Cloud or hosted execution. This is a local client only.
- Replacing VS Code. This is a standalone agent UI, not an editor.
- Plugin system in v1.
- Multi-user or team features.

---

## 2. High-Level Architecture

### 2.1 Process model

Three logical processes:

1. **Electron main process** (Node.js). Owns the App Server child process, handles OS integration (windows, menus, notifications, file dialogs), and brokers IPC between renderer and the App Server.

2. **Electron renderer process** (Chromium). React-based UI. Talks only to the main process via Electron's `ipcRenderer` and `ipcMain`. Never spawns or talks to the App Server directly. Sandboxed with `nodeIntegration: false` and `contextIsolation: true`.

3. **Codex App Server child process**. The bundled `codex` binary running as `codex app-server`. Communicates with the main process over JSONL on stdin and stdout. The App Server process runs as the current user, but Codex command execution must use Codex sandbox policies by default. The desktop app must never bypass Codex sandbox or approval controls unless the user explicitly selects a dangerous profile for a trusted project.

### 2.2 IPC topology

```
+----------------------+           +----------------------+
|  Renderer (React)    |           |  Main (Node)         |
|                      |           |                      |
|  UI components       |           |  App Server adapter  |
|  Zustand stores      |  IPC      |  Protocol layer      |
|  Streaming view      | <-------> |  Process supervisor  |
|                      |  (typed)  |  Auth orchestrator   |
|                      |           |  OS integration      |
+----------------------+           +-----------+----------+
                                               |
                                               | stdio JSONL
                                               | JSON-RPC 2.0 (header omitted)
                                               v
                                  +----------------------+
                                  |  codex app-server    |
                                  |  (Rust binary)       |
                                  +-----------+----------+
                                              |
                                              | HTTPS
                                              v
                                  +----------------------+
                                  |  OpenAI API          |
                                  +----------------------+
```

### 2.3 Data flow

**Outbound (user action to agent):** Renderer dispatches an allowlisted high-level action, sends an IPC message to main, main validates and translates to JSON-RPC, writes a JSONL line to App Server stdin, then response or notifications stream back.

**Inbound (agent output to user):** App Server writes JSONL on stdout, main parses each line, routes to either a pending request resolver, a notification handler, or a server-initiated request handler, then forwards typed events over IPC, the renderer updates state, and React re-renders.

**Server-initiated requests (approvals):** App Server sends a request to the client, main forwards to renderer, renderer shows a blocking modal, user decides, renderer dispatches, main sends the response back to App Server, turn resumes.

### 2.4 Renderer IPC contract

Renderer IPC is capability-based and allowlisted. The renderer may call high-level commands such as:

- `startThread(projectId)`
- `startTurn(threadId, input)`
- `approveRequest(requestId, decision)`
- `interruptTurn(threadId, turnId)`
- `listThreads(projectId)`
- `openLoginUrl(loginId)`

The renderer must not send arbitrary App Server method names or params, for example `ipcRenderer.invoke("codex:request", { method, params })`. Only the main process may translate UI actions into App Server RPC calls. This is mandatory because App Server exposes sensitive APIs such as `fs/writeFile`, `fs/remove`, `fs/copy`, `command/exec`, and `thread/shellCommand`.

---

## 3. Codex App Server Integration

### 3.1 Binary resolution

The naive options (always bundle, or always use system binary) both fail. Bundling alone means users wait for app releases to get Codex updates. System-binary alone means new users have to install Codex separately before the app works, and the app has no idea what protocol version it's talking to. For a desktop app, predictability matters more than opportunistic PATH discovery.

Use a three-source resolution strategy, checked in priority order at startup:

1. **Bundled binary.** Default. This is the version shipped with the app, used in CI, and matched by committed generated protocol types. New users get a working experience out of the box with no extra install step.
2. **System binary.** Advanced opt-in setting. If the user chooses "Use system Codex", resolve `codex` through the validation rules below, run `codex --version`, and only use it if it meets the compatibility gates.
3. **User-specified path.** Explicit power-user override via `CODEX_BINARY_PATH` or a setting in the app. People running self-built binaries or testing pre-release versions pick this.

The bundled binary uses the `codex-x86_64-unknown-linux-musl` and `codex-aarch64-unknown-linux-musl` artifacts from the official GitHub releases. These are statically linked with musl libc, which means they run on glibc-based distros (Ubuntu, Fedora, etc.) without dependency issues.

Show the resolved binary path and version in the About dialog so users can verify which one is in use.

Do not auto-prefer a newer system binary over the bundled tested binary. System and explicit-path binaries live under Settings > Advanced, require a warning about protocol drift, and can be reset to bundled with one click.

System binary validation is operationally strict:

- Resolve from a sanitized `PATH` owned by the main process, not from the renderer environment and not from a shell initialized inside the active project.
- Reject relative paths.
- Reject binaries located inside the active project directory.
- Resolve symlinks before validation.
- Reject candidates whose file or parent directories are world-writable.
- Show the resolved absolute path and parsed version before enabling.
- Revalidate on every app restart.

Do not resolve `codex` from `PATH` after changing the working directory to an untrusted project. Spawn App Server from a neutral cwd, then pass the project cwd through `thread/start` or `thread/resume` params.

### 3.2 Version compatibility

The client declares two version markers:

- `MIN_CODEX_VERSION`: the lowest version this client is known to work against. Below this, refuse to start and show an upgrade prompt.
- `TESTED_CODEX_VERSION`: the version shipped bundled and used in CI. Equal to this is the happy path.

Before spawning a candidate binary, run `<candidate> --version` and parse the reported Codex CLI version. Compare that version to the markers before the candidate is accepted. The `initialize` response is still required after spawn, but it is used for protocol startup and platform metadata (`userAgent`, `codexHome`, `platformFamily`, `platformOs`), not as the primary source of the binary version. If a future App Server exposes a structured version field, prefer that; until then, use `--version` and optionally cross-check `initialize.userAgent` for diagnostics.

Version parsing accepts:

- `codex 0.128.0`
- `codex-cli 0.128.0`
- `rust-v0.128.0`
- SemVer prerelease and build suffixes, such as `0.128.0-alpha.1` or `0.128.0+build.5`

Reject candidates when version output is missing, unparsable, times out, or only appears in suspicious stderr-only output. Use SemVer comparison, not ad hoc string comparison. Prerelease versions above `TESTED_CODEX_VERSION` are treated as unverified; prerelease versions below `MIN_CODEX_VERSION` are blocked.

- Below `MIN_CODEX_VERSION`: refuse to proceed. Surface a clear "Update Codex to vX.Y.Z or newer" message with instructions for npm, Homebrew, or in-app update.
- At or above `MIN_CODEX_VERSION`, below `TESTED_CODEX_VERSION`: proceed silently. This shouldn't happen normally (the bundled binary is always at `TESTED_CODEX_VERSION`) but covers the case where the user explicitly pointed at an older binary.
- Above `TESTED_CODEX_VERSION`: proceed with a one-time, dismissible status bar warning that says "Running unverified Codex version vX.Y.Z. Some features may behave unexpectedly." Don't block stable APIs, but disable experimental features unless the generated schema and runtime capability negotiation prove they are compatible.

In dev builds only, after init, run `codex app-server generate-json-schema` and diff against the committed schema. Surface schema drift as a developer warning. Never run this in production builds.

### 3.3 In-app binary updates

Add an "Update Codex" action in Settings that downloads a newer binary into the app's data directory and atomically swaps it. This is independent of app updates, so it must be treated as a security-sensitive protocol upgrade.

Mechanics:

- Source: only `https://github.com/openai/codex/releases`. Hardcoded. No user-supplied URLs.
- Verification: verify against a signed checksum, Sigstore/GPG signature, or pinned trusted release manifest distributed with the app. A checksum fetched from the same GitHub release is not enough by itself.
- Compatibility gate: after download, run `codex --version`, run `codex app-server generate-json-schema`, and compare against the accepted schema range. Required offline smoke: `initialize`, `thread/loaded/list`, and `config/read` when available in the generated schema. Conditional authenticated smoke, only when the user is already signed in and network/account state is available: `account/read` and `model/list`. Do not require a live OpenAI account or network call for base binary acceptance.
- Atomic swap: write to a temp path in the app data directory, fsync, rename over the managed binary path. If the App Server is running, gracefully stop it first, swap, restart.
- Rollback: keep the previous binary as `codex.previous` until the new one has handled at least one successful turn. Expose a "Roll back" action if the user hits problems.

This action manages only the app's own user-data binary. If the user is on a system binary or explicit path, surface a tooltip directing them to update through that source instead.

Automatic Codex binary updates are off in v0.1. The app may notify that a compatible update is available, but the user must explicitly start the update and see the compatibility result before the app switches binaries.

### 3.4 Protocol layer tolerance

Whether or not the binary is bundled, the protocol layer must tolerate version drift in both directions:

- **Unknown notification methods**: log at debug level, drop. Never throw, never crash.
- **Unknown server-initiated request methods**: log with redaction, respond with a structured unsupported-method error when possible, fail closed, and never auto-accept. Dropping these requests can hang a turn; approving them can create a privilege bug.
- **Unknown fields on known messages**: ignore silently. TypeScript strictness in code shouldn't make the runtime reject valid future payloads. Use `z.passthrough()` (Zod) or equivalent at validation boundaries.
- **Missing optional fields**: default sensibly. Don't assume optional means present.
- **Renamed methods**: maintain a small alias map for known renames (e.g. older MCP listing methods). Reference the upstream community SDKs (codex_sdk for Elixir, the official Python SDK) for what aliases they handle.

For an unknown server-initiated request with an id, respond with JSON-RPC `-32601`:

```json
{
  "id": 123,
  "error": {
    "code": -32601,
    "message": "Unsupported server request method"
  }
}
```

Do not send `{ "result": ... }` for unknown methods. Do not auto-approve unknown approval-like requests.

Defensive parsing at the boundary, not deep in the renderer. Once a message has been accepted into the app's internal types, downstream code can rely on it.

v1 uses stable App Server APIs only. Experimental APIs require all of:

- An app setting or build-time feature flag.
- Generated bindings from the tested binary, including experimental fields if the tested binary's generator supports them.
- Runtime `initialize.params.capabilities.experimentalApi = true`.
- A clear UI label that the feature is experimental.

### 3.5 Process lifecycle

**Spawn** on app launch with stdin and stdout piped. Pass `--listen stdio://` (the default but explicit). Set the child process working directory to a neutral, trusted path such as the user's home or app state directory. Do not spawn from an untrusted project directory; pass project cwd through thread requests instead.

**Initialize** by sending the `initialize` request, awaiting the response, then sending the `initialized` notification. No other method calls before this completes; they get rejected with "Not initialized".

**Health monitoring** tracks child process liveness, stdout/stderr read-loop health, and pending request timeouts. During active turns, absence of expected progress for N minutes surfaces a "No recent App Server activity" warning. During idle, do not rely on a protocol ping: current App Server stdio transport does not expose one. If a periodic probe is needed, use a real lightweight request such as `thread/loaded/list` with a long interval and a timeout.

**Crash handling**: if the child process exits unexpectedly, surface a non-blocking notification, attempt one automatic restart with exponential backoff, then prompt the user.

**Shutdown**: current stdio App Server does not expose a `shutdown` request. Close stdin, wait up to 5 seconds for graceful exit, then SIGTERM, then SIGKILL. If a future protocol version adds `shutdown`, gate it behind generated-type support and feature detection.

### 3.6 Linux sandbox diagnostics

Before starting the first trusted project, run a sandbox health check from the main process:

- `command -v bwrap`
- `codex sandbox linux true`, if available in the selected binary
- Detection of known stderr patterns for AppArmor restrictions, missing user namespaces, or bubblewrap startup failures

If sandbox health is bad:

- Show install guidance: Ubuntu/Debian `sudo apt install bubblewrap`; Fedora `sudo dnf install bubblewrap`.
- Mark the current App Server session as `sandbox degraded`.
- Default new projects to conservative permissions.
- Disallow dangerous profiles until the user explicitly overrides from Settings > Advanced for a trusted project.

This diagnostic does not replace Codex's own sandbox. It gives the desktop UI a reliable place to explain when Linux containment is degraded before the user starts work.

### 3.7 Protocol layer

Implement a thin TypeScript wrapper around the App Server. Generate the types from `codex app-server generate-ts --out ./schemas` against the binary at `TESTED_CODEX_VERSION`. Commit the generated output to the repo. Regenerate when `TESTED_CODEX_VERSION` changes.

The wrapper provides:

- `request<T, R>(method, params): Promise<R>`. Sends a request, awaits the response by id correlation.
- `notify<T>(method, params): void`. Fire-and-forget notifications.
- `onNotification(method, handler)`. Registers handlers for incoming notifications.
- `onServerRequest(method, handler)`. Registers handlers for server-initiated requests, where `handler` returns a `Promise` that resolves to the response payload.

Quirks to handle:

- The `"jsonrpc": "2.0"` header is omitted on the wire, both directions.
- Newline-delimited JSON: split on `\n`, parse each line. Handle partial lines across read events.
- Backpressure: error code -32001 means "Server overloaded; retry later". Retry only when the server explicitly returns this response. Use exponential backoff with jitter, and classify methods before retrying:
  - Safe to retry: `model/list`, `account/read`, `thread/list`, `config/read`.
  - Retry carefully: `turn/start`, `account/login/start`.
  - Do not auto-retry: `fs/writeFile`, `fs/remove`, `command/exec`, approval responses, or any other side-effecting call after process crash or transport loss.

### 3.8 Type generation pipeline

```bash
# Run against the binary at TESTED_CODEX_VERSION, in CI or on a dev machine:
./resources/codex app-server generate-ts --out ./src/protocol/generated
```

This produces TypeScript definitions matching that exact protocol version. For runtime validation, also generate the JSON Schema bundle and use Ajv to validate incoming messages in dev builds. Disable in production for performance. The runtime tolerance rules in 3.4 still apply: schemas describe the expected shape, the protocol layer accepts deviations gracefully.

---

## 4. Functional Requirements

### 4.1 Authentication

Supported modes, chosen at first launch or Settings:

**ChatGPT account (recommended).** Codex handles the OAuth flow with PKCE. The App Server starts a local callback server. The client calls `account/login/start` with `type: "chatgpt"`, receives an auth URL, and opens it through the main process. The UI must show the URL with a copy button as fallback.

**ChatGPT device code.** The client calls `account/login/start` with `type: "chatgptDeviceCode"` and shows the verification URL plus user code. Use this when browser callbacks are brittle or the user requests a copy/paste login flow.

**API key.** User pastes an OpenAI API key. Useful for users without a ChatGPT subscription or who want to use the key for billing reasons.

Login cancellation via `account/login/cancel`. Logout via `account/logout`. Account info refresh via `account/read`.

Codex owns credential storage. The desktop app calls `account/login/start`, `account/login/cancel`, `account/read`, and `account/logout`; it must not read or write `auth.json` directly. Credential caching may use the OS credential store or `auth.json` under `CODEX_HOME`, depending on `cli_auth_credentials_store = "file" | "keyring" | "auto"`. If file storage is active or detected, show a security note that credentials are stored under `CODEX_HOME` and should be treated like a password.

### 4.2 Project management

Codex operates on a working directory. The app needs the concept of "projects": named entries that map to directories on disk.

Project list lives in the app config directory at `$XDG_CONFIG_HOME/codex-linux-desktop/projects.json` (fallback `~/.config/codex-linux-desktop/projects.json`). Each entry has a name, path, last-opened timestamp, trust state, and optionally default permission settings.

The project picker is a dropdown in the title bar. "Open project..." opens a portal-mediated directory picker on Wayland (Electron handles this natively via `dialog.showOpenDialog`).

Per-project settings can override defaults for model, sandbox mode, approval policy, writable roots, network permissions, and MCP server enablement.

First time opening a directory, show a Trust Project flow:

- **Trusted**: allow project `.codex/config.toml`, hooks, rules, and project-local Codex configuration.
- **Untrusted**: ignore project-local Codex configuration and use conservative app/user defaults.

### 4.3 Thread management

Threads are the durable conversation primitive in Codex. Each project can have many threads.

Operations: list, create, read without resuming, resume, fork (branch from a specific point), archive, unarchive, rename, and unsubscribe from loaded threads.

Thread metadata is held by Codex itself. The app's job is to display and manage user-facing operations on top of those primitives.

There is no hard-delete operation in the current App Server protocol. v1 must not delete rollout files directly. The UI can offer Archive and Unarchive; a permanent Delete action requires a new upstream `thread/delete` method or an explicitly documented App Server API.

### 4.4 Turn execution

A turn starts with a user message and ends with either a completion or interruption.

`turn/start` with the user's prompt and any context. The server immediately begins streaming notifications.

The renderer receives `item/started`, `item/*/delta`, `item/completed` notifications and updates the UI live. Items include user messages, agent reasoning, agent text responses, tool calls, command executions, and file changes.

`turn/interrupt` cancels in-flight work. Useful when the agent is going down the wrong path.

`turn/completed` arrives with final state and token usage. The UI marks the turn done and re-enables input.

### 4.5 Approvals

Two main types of server-initiated approval requests, plus a network variant.

**Command execution.** `item/commandExecution/requestApproval`. Payload includes the command, working directory, optional reason, optional proposed exec policy amendment, optional network policy amendments, optional network approval context, and optionally `availableDecisions`. UI shows a modal with the command (monospace), the working directory, the reason the agent gave, and buttons that correspond exactly to the allowed decisions: Approve once (`accept`), Approve for session (`acceptForSession`), approve with an exec-policy or network-policy amendment when offered, Decline, and Cancel turn. Do not offer arbitrary command editing unless the protocol adds a decision type that carries the replacement command.

**File change.** `item/fileChange/requestApproval`. The approval request payload identifies the `threadId`, `turnId`, and `itemId`, plus optional `reason` and `grantRoot`; it does not carry the diff. The main process and renderer must cache file-change state from `item/started`, `item/fileChange/outputDelta`, `item/fileChange/patchUpdated`, `turn/diff/updated`, and `item/completed`. When the approval request arrives, resolve `itemId` against that cached state and show the diff viewer with file path, syntax-highlighted diff, reason, and the same decision set (`accept`, `acceptForSession`, `decline`, `cancel`). If the diff has not arrived yet, keep the approval modal in a loading state and time out to a diagnostic error rather than approving blind.

**Network access.** `networkApprovalContext` field on command approvals indicates the request is for managed network access. Render differently: emphasize the destination host and protocol, not the command. Codex groups concurrent network requests to the same host:port, so one approval may unblock several queued requests.

When `serverRequest/resolved` arrives, clear the matching local pending-approval state and close or disable any stale modal for that request, even if the renderer missed the original response path.

Approval defaults are configurable per project and must map to Codex config keys. The friendly UI modes should resolve to explicit `sandbox_mode`, `approval_policy`, writable roots, network permissions, permission profiles, and rules. Use "Full access" only for `danger-full-access` plus `never`, with a warning.

### 4.6 Diff viewer

Use Monaco's diff editor embedded in the renderer. Monaco is MIT-licensed, battle-tested in VS Code, and worth the bundle cost for v1 because diff review is a core desktop value proposition. Load it lazily only when a diff is opened. Side-by-side or inline modes, syntax highlighting via Monaco's language detection, word-level intra-line diffs, read-only. Keep CodeMirror 6 as a future fallback only if Monaco materially harms startup or package size.

### 4.7 MCP server configuration

Codex supports MCP (Model Context Protocol) servers as tool extensions. The app exposes a list of configured MCP servers, an add/remove/edit dialog, OAuth login actions, and a per-server enable toggle for the active project.

Use App Server APIs first:

- `config/read`
- `configRequirements/read`
- `config/value/write`
- `config/batchWrite`
- `config/mcpServer/reload`
- `mcpServerStatus/list`
- `mcpServer/oauth/login`

Direct TOML edits are a fallback only when App Server lacks the needed write operation, and must preserve comments and unrelated config.

### 4.8 Settings

Two layers:

**App settings.** Theme, font size, keyboard shortcuts, default approval mode. Live in `$XDG_CONFIG_HOME/codex-linux-desktop/settings.json` with `~/.config/codex-linux-desktop/settings.json` fallback.

**Codex settings.** Model selection, sandbox mode, approval policy, permission profiles, rules, environment variables passed to the agent, MCP servers. Read and write through App Server config APIs so they respect Codex config layering, managed requirements, and future schema changes.

Codex configuration precedence is, highest first: CLI flags and `--config` overrides, selected profile values, trusted project `.codex/config.toml` files, user `~/.codex/config.toml`, system `/etc/codex/config.toml`, then built-in defaults.

---

## 5. UI/UX Specification

### 5.1 Window layout

Single main window, three-pane:

```
+------------------+--------------------------------+
|                  |  Project: my-project ▾         |
|   Threads        +--------------------------------+
|                  |                                |
|  + New thread    |   Turn timeline                |
|                  |   (streaming items)            |
|  • Refactor X    |                                |
|  • Debug Y       |                                |
|  • Setup Z       |                                |
|                  |                                |
|                  +--------------------------------+
|                  |   Project • Local • Permissions |
|                  |   Input box                    |
|                  |   [Send] [Stop] [/]            |
+------------------+--------------------------------+
|  Status bar: Connected • model • token usage      |
+---------------------------------------------------+
```

Sidebar collapsible. Status bar shows connection state, current model, session token usage.

The area above the input box always shows the active execution context:

- Project path/name
- Mode: Local
- Permissions: Default, Read-only, Full access, or Custom
- Network: ask/allowed/blocked summary
- Model

The primary UI should mirror Codex's user-facing permissions language rather than exposing raw implementation keys. Raw values such as `sandbox_mode`, `approval_policy`, writable roots, network rules, and permission profiles belong in Settings > Advanced or a permissions detail popover.

Dangerous full-access/no-approval state must be visually persistent, not just shown once in Settings.

### 5.2 Thread list

Each entry shows: title (auto-generated from first message, editable), last-active timestamp, item count, status icon (active turn, idle, archived).

Right-click context menu: Rename, Fork, Archive or Unarchive, Export to Markdown. Do not show permanent Delete until App Server exposes a supported delete primitive.

### 5.3 Turn timeline

Vertical scrolling list of items, newest at bottom. Item types:

- **User message.** Right-aligned, distinct background.
- **Agent message.** Left-aligned, markdown rendered, code blocks with copy buttons and language-specific syntax highlighting.
- **Reasoning block.** Collapsed by default, italic style, "Show reasoning" toggle.
- **Tool call.** Card with tool name, input summary, output (collapsible).
- **Command execution.** Card with command, status (running, done, failed), output stream with ANSI color support, exit code.
- **File change.** Card with file path, change type (create, modify, delete), inline diff preview (click to expand to full diff viewer).

Auto-scroll to bottom while a turn is active, unless the user has scrolled up. If they scroll up, show a "Jump to latest" button.

### 5.4 Input box

Multi-line textarea with:

- Markdown preview toggle
- File attachment button (attach files as context)
- Slash command menu (`/help`, `/clear`, `/model`, etc.)
- Send button (Cmd or Ctrl+Enter to send)
- Stop button (visible only during active turn)

### 5.5 Approval modal

The modal blocks the turn. Cannot be dismissed without a decision.

Layout:

- Header: type ("Approve command", "Approve file change", "Approve network access")
- Body: command, diff, or destination, plus the agent's reason and working directory
- Footer: Approve once, Approve for session, Allow similar commands this session or Approve with rule amendment when the protocol offers an amendment, Decline, Cancel

Keyboard shortcuts: `A` for approve, `S` for approve for session, `D` for decline, `Esc` for cancel turn (with confirm).

Multiple queued approvals show as a stack with a counter.

Do not implement direct edited-command execution unless the generated protocol contains a decision type that carries the replacement command. If the user wants to change the command, decline the request and insert a steering message into the composer.

### 5.6 Settings dialog

Tabbed dialog: General, Codex, MCP, Keyboard, About. Auto-save on field blur. No "Save" button; changes apply immediately.

### 5.7 Auth flow

First launch:

1. Welcome screen with two options: "Sign in with ChatGPT" and "Use API key".
2. If ChatGPT: call `account/login/start`, show "Opening browser..." spinner, surface the URL with a copy button as fallback. Provide device-code login as a secondary option.
3. After success: prompt to open or create the first project.

### 5.8 Onboarding

After auth, a 3-step tour:

1. "Create or open a project"
2. "Start a thread and send a message"
3. "Review approvals when the agent wants to run commands"

Skippable. Don't repeat.

### 5.9 Notifications

Use Electron's `Notification` API (which on Linux uses libnotify):

- Turn completed (when window not focused)
- Approval needed (when window not focused)
- App Server crash

Respect Linux's "Do Not Disturb" via the standard notification protocol.

### 5.10 Keyboard shortcuts

- `Ctrl+N`: New thread
- `Ctrl+K`: Quick switcher (jump to thread)
- `Ctrl+,`: Settings
- `Ctrl+Enter`: Send message
- `Ctrl+.`: Toggle sidebar
- `Esc`: Stop active turn (with confirm if not at safe point)

All configurable via Settings.

---

## 6. Data Model

### 6.1 Codex-managed (lives in `CODEX_HOME`, default `~/.codex/`)

- Account and auth state
- Thread history (persisted by Codex itself)
- Codex configuration (`config.toml`)
- App Server logs

We do not touch these files directly. Use App Server APIs for auth, config, thread, MCP, model, and filesystem operations. In particular, never read or write `auth.json` directly.

### 6.2 App-managed

Use XDG directories:

- Config: `$XDG_CONFIG_HOME/codex-linux-desktop` (fallback `~/.config/codex-linux-desktop`)
- State: `$XDG_STATE_HOME/codex-linux-desktop` (fallback `~/.local/state/codex-linux-desktop`)
- Cache: `$XDG_CACHE_HOME/codex-linux-desktop` (fallback `~/.cache/codex-linux-desktop`)
- Data: `$XDG_DATA_HOME/codex-linux-desktop` (fallback `~/.local/share/codex-linux-desktop`)

Files:

- `settings.json`: app preferences, in config.
- `projects.json`: project list (name, path, trust state, settings overrides), in config.
- `ui-state.json`: window size, sidebar state, last open project, in state.
- Managed Codex binary overrides, if any, in data.
- Render/cache artifacts in cache.
- Logs in state.

### 6.3 Renderer state (in-memory, ephemeral)

- Active project
- Active thread
- Items in current turn (streamed in)
- Pending approvals (queue)
- Connection state
- Auth state

Threads list is fetched fresh from the App Server on project change. `thread/list` is global, so project views must pass `cwd` for the active project path. The client must also choose `sourceKinds` intentionally: include `appServer` for threads created by this desktop app, and decide whether to include `cli` and `vscode` so users can see prior Codex work in the same directory. Do not rely on the server default, because omitted `sourceKinds` currently defaults to interactive CLI and VS Code sources rather than this client's own app-server source.

We don't cache full thread history client-side; we use `thread/read` or `thread/turns/list` for previews and always re-fetch on resume.

---

## 7. State Management

Use Zustand in the renderer (lighter than Redux, sufficient for this scope).

Stores:

- `connectionStore`: App Server status, auth state.
- `projectStore`: project list, active project.
- `threadStore`: thread list for active project, active thread.
- `turnStore`: items in current turn, streaming state, pending approvals.
- `settingsStore`: app and Codex settings.

The main process holds a parallel copy of the connection and approval state for IPC reliability. On renderer reload, the renderer re-syncs from main.

State updates flow: protocol event, then main, then IPC, then renderer store action, then React re-render.

---

## 8. Security Considerations

This section deserves careful thought because the agent executes commands and modifies files.

### 8.1 Threat model

The App Server process runs under the user's account, so the integration must assume the underlying process can reach anything the user can reach. Spawned commands and file operations must still be governed by Codex sandbox and approval settings. A malicious or compromised model output could try to:

- Run destructive commands (`rm -rf`, `dd`).
- Exfiltrate secrets from the environment or filesystem.
- Modify shell config to persist.
- Make network requests to attacker-controlled hosts.

The mitigation is **sandboxing plus approvals**. The sandbox is the technical boundary for filesystem, command, and network access; approvals are the user decision point when Codex wants to cross that boundary or when policy requires confirmation. The app must never bypass approvals silently or default to dangerous modes.

Do not expose generic App Server RPC from the renderer. The main process must gate dangerous APIs such as `thread/shellCommand`, `command/exec`, and `fs/*` behind specific UI capabilities and Codex permission checks. `thread/shellCommand` is especially sensitive because it can run outside the thread sandbox; v1 should avoid exposing it unless there is a documented, reviewed use case.

### 8.2 Approval defaults

Ship with a conservative default equivalent to `sandbox_mode = "workspace-write"` and `approval_policy = "on-request"` for new projects. This lets Codex work inside the selected project boundary while still asking before sandbox escapes or policy-controlled operations.

Never offer an "auto-approve everything" mode without a prominent warning and confirmation. Full access means `sandbox_mode = "danger-full-access"` together with `approval_policy = "never"` and must require explicit per-project enablement.

### 8.3 Sandbox and approval settings

Expose Codex's actual config model directly instead of inventing app-only permission profiles:

- `sandbox_mode = "read-only"`: Codex can inspect files, but edits and commands require approval.
- `sandbox_mode = "workspace-write"`: Codex can read files, edit within configured writable roots, and run routine local commands inside the sandbox boundary.
- `sandbox_mode = "danger-full-access"`: Codex runs without sandbox restrictions. Label this as Full access and require explicit confirmation.

Approval policy is separate:

- `approval_policy = "untrusted"`: ask before running commands outside the trusted set.
- `approval_policy = "on-request"`: work inside the sandbox by default and ask when additional permission is needed.
- `approval_policy = { granular = { ... } }`: allow or auto-reject prompt categories such as sandbox escalation, rules, MCP elicitations, request-permissions prompts, and skill approvals.
- `approval_policy = "never"`: do not stop for approval prompts. Only allow this with Full access after a warning.

The UI may present these as friendly modes, but the persisted values must round-trip exactly through Codex config keys. Reusable permission sets should map to Codex permission profiles and rules, not to app-specific semantics. Built-in profile labels should align with Codex terminology such as `:read-only`, `:workspace`, and `:danger-no-sandbox` when surfaced.

### 8.4 Linux sandbox health

On Linux, check sandbox readiness at startup and when a project is opened. The implementation details are defined in section 3.6; the security policy is:

- Check whether `bwrap` is available on `PATH`.
- Run `codex sandbox linux true`, if supported by the selected binary.
- If unavailable or failing, warn that sandbox reliability may be degraded and show install guidance: Ubuntu/Debian `sudo apt install bubblewrap`; Fedora `sudo dnf install bubblewrap`.
- Detect common user-namespace/AppArmor failures where possible and link to remediation guidance.
- Default to conservative permissions until sandbox health is confirmed.

This diagnostic does not replace Codex's own sandbox checks; it makes the desktop app's trust state visible before work starts.

### 8.5 Renderer compromise model

Minimum renderer hardening:

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- No Electron remote module.
- Strict preload API with narrow, typed functions.
- No arbitrary App Server RPC from renderer.
- No arbitrary shell execution or `openExternal` from renderer.
- Markdown sanitized; raw HTML disabled by default.
- Remote images disabled by default or proxied through main.
- Untrusted links require confirmation.

Renderer compromise must not become full App Server compromise. The main process treats every IPC call as untrusted input and performs authorization, schema validation, path checks, and redaction.

### 8.6 Credential storage

Codex owns credential storage. Don't reimplement this and don't write credentials to plain files from the app. Credential storage may be OS keyring or `auth.json` depending on `cli_auth_credentials_store`. If file storage is active, treat `CODEX_HOME/auth.json` like a password because it contains access tokens.

For the app's own settings (no credentials), plain JSON in `~/.config` is fine.

### 8.7 Network allowlist

The Codex sandbox supports network approval contexts. Surface these clearly: tell the user which host:port the agent wants to reach. Allow per-host approval that lasts for the session.

Only open external URLs automatically when they come from App Server auth flows and match expected OpenAI/Auth domains. All other links require user confirmation.

### 8.8 Secrets in environment

When the app spawns the App Server child, be careful about what env vars are inherited. Strip anything unnecessary. Document which env vars Codex itself reads (`OPENAI_API_KEY`, `CODEX_API_KEY`, `CODEX_HOME`, etc.).

### 8.9 Update integrity

Verify checksums on the bundled `codex` binary at build time. Sign the AppImage, tarball, .deb, and .rpm with a key the user can verify. Use Sigstore or GPG consistently and publish verification instructions.

### 8.10 Content Security Policy

Renderer CSP locked down: no remote scripts, no inline scripts (use nonces if needed), no remote stylesheets. All resources from the bundled app.

```
default-src 'self';
script-src 'self';
style-src 'self' 'unsafe-inline';
img-src 'self' data:;
connect-src 'self';
```

Remote markdown images are disabled by default because they can leak information through URL fetches. If needed, show a per-message "Load remote images" affordance and proxy remote image fetches through the main process with user confirmation and domain checks.

---

## 9. Linux Desktop Integration

### 9.1 Display server support

Test on both X11 and Wayland. Electron handles both via its Chromium build. The Ozone backend is now default in current Electron versions, which means Wayland support out of the box.

For best Wayland experience, set `--ozone-platform-hint=auto` in the launcher script. This picks Wayland if available, falls back to X11.

### 9.2 Portals

Electron uses xdg-desktop-portal automatically for file pickers on Wayland. Don't bypass this. The `dialog.showOpenDialog` API does the right thing.

For "Open in file manager" actions, use `shell.openPath`. For URLs, `shell.openExternal` (which calls `xdg-open` on Linux).

Wayland portal support is a v1 requirement, not an optional polish item. The app relies on Electron and xdg-desktop-portal rather than custom file-picker fallbacks. If the portal is missing, misconfigured, or times out, show a diagnostic with the detected desktop environment, portal backend, and package hints. Test GNOME, KDE Plasma, Sway, and Hyprland. Minimal compositors are supported on a best-effort basis when a working portal backend and notification daemon are installed.

### 9.3 .desktop file

```ini
[Desktop Entry]
Name=Codex Linux Desktop
Comment=Community desktop client for OpenAI Codex app-server
Exec=codex-linux-desktop %U
Icon=dev.guantai.CodexLinux
Type=Application
Categories=Development;IDE;
StartupWMClass=codex-linux-desktop
MimeType=x-scheme-handler/codex-linux-desktop;
Terminal=false
```

The app name, icon, desktop ID, and scheme must make clear this is a community Linux client, not the official Codex app. The `x-scheme-handler/codex-linux-desktop` scheme lets external tools open this app with deep links without claiming the official `codex://` namespace.

### 9.4 Icons

Standard hicolor sizes: 16, 32, 48, 64, 128, 256, 512 PNG plus an SVG. Install to `/usr/share/icons/hicolor/SIZE/apps/dev.guantai.CodexLinux.png`.

### 9.5 Notifications

Electron's `Notification` API. On Linux this uses libnotify, which talks to whatever notification daemon the user runs (mako, dunst, GNOME Shell, KDE).

### 9.6 System tray

Optional. Some users want it, some don't. Make it a setting. Use Electron's `Tray` API. On modern Linux this requires the SNI (StatusNotifierItem) protocol; some DEs need `appindicator` or `libayatana-appindicator` installed.

### 9.7 Single instance

Use `app.requestSingleInstanceLock()` so opening the app twice focuses the existing window.

v1 is single-window only. Parallel work happens through the thread/project switcher inside one main window. Multi-window support is deferred until the App Server subscription model, approval routing, and per-window state restoration are proven under load.

### 9.8 File associations

If the user opens a directory with "Open with Codex", we receive the path as an argv. Open as a project.

---

## 10. Build, Development, Release

### 10.1 Repository layout

```
codex-linux-desktop/
├── src/
│   ├── main/                  # Main process (Node)
│   │   ├── index.ts           # Entry point
│   │   ├── app-server/        # App Server adapter
│   │   ├── ipc/               # IPC handlers
│   │   └── auth/              # Auth orchestration
│   ├── renderer/              # Renderer (React)
│   │   ├── index.tsx
│   │   ├── stores/            # Zustand stores
│   │   ├── components/
│   │   └── pages/
│   ├── shared/                # Types shared between main/renderer
│   └── protocol/
│       └── generated/         # codex app-server generate-ts output
├── resources/
│   └── codex                  # Bundled binary (per platform)
├── build/                     # electron-builder configs
├── scripts/
│   ├── download-codex.ts      # Fetch binary in CI
│   └── generate-types.ts      # Run generate-ts
├── tests/
├── package.json
└── electron-builder.yml
```

### 10.2 Toolchain

- Node.js active LTS, currently Node 24 as of May 2026
- TypeScript 5+
- Electron pinned supported major, currently Electron 41 as of May 2026
- Security upgrade policy: track supported Electron majors and apply security patch releases within 14 days
- electron-builder for packaging
- Vite for renderer bundling
- pnpm for dependency management

### 10.3 Dev workflow

```bash
pnpm install
pnpm download:codex          # fetches codex at TESTED_CODEX_VERSION
pnpm generate:types          # generates TypeScript from that binary
pnpm dev                     # starts vite + electron in dev mode
```

Hot reload for renderer via vite. Main process restart on change via electron-reload.

### 10.4 CI

GitHub Actions matrix:

- Lint plus typecheck on every PR
- Unit tests on every PR
- Integration tests against `TESTED_CODEX_VERSION` on every PR
- E2E (Playwright plus Electron) on main only
- Release builds on tag push
- **Scheduled job** (daily): integration tests against the latest upstream codex release. Surfaces compatibility issues early, before users hit them. Failures don't block PRs but open an issue.

### 10.5 Release artifacts

For each tag:

- `codex-linux-desktop-X.Y.Z-x86_64.AppImage`
- `codex-linux-desktop-X.Y.Z-aarch64.AppImage`
- `codex-linux-desktop-X.Y.Z-x86_64.tar.gz`
- `codex-linux-desktop-X.Y.Z-aarch64.tar.gz`
- `codex-linux-desktop-X.Y.Z-amd64.deb`
- `codex-linux-desktop-X.Y.Z-arm64.deb`
- `codex-linux-desktop-X.Y.Z-x86_64.rpm`
- `codex-linux-desktop-X.Y.Z-aarch64.rpm`
- Flatpak manifest published to Flathub (or self-hosted repo initially)
- SHA256 checksums file
- Sigstore signature for each

Package size decision: accept Electron plus the bundled Codex binary for v1. Do not strip Chromium features or carry a custom Electron/Chromium fork; that creates security-update drag for marginal size savings. Optimize only with ordinary release hygiene: production builds, dependency pruning, asset compression, sourcemap exclusion from release artifacts, lazy-loaded Monaco, and separate architecture-specific Codex binaries. Target compressed artifacts under 250 MB and installed size under 450 MB.

### 10.6 Code signing

- AppImage/tarball: GPG or Sigstore.
- .deb: dpkg-sig with a maintainer key. Distribute the public key via the project website.
- .rpm: rpmsign with a maintainer key. Distribute the public key via the project website.
- Flatpak: signed by Flathub's infrastructure if accepted, otherwise self-hosted with `flatpak-builder --gpg-sign`.

### 10.7 Auto-update

Use electron-updater only for channels where it is reliable and signed. It supports AppImage updates natively. .deb users update via apt if the project hosts a repo, .rpm users update via a hosted rpm repo if available, otherwise prompt to download a new release. Flatpak handles its own updates.

Always check signatures before applying updates.

### 10.8 Packaging roadmap

Prioritize packaging by host-tool access risk:

- v0.1: AppImage plus tarball.
- v0.2: .deb plus .rpm.
- v0.3: Flatpak only after the sandbox, host-tool, compiler, shell, Git, browser-auth, local-socket, and project-directory story is proven.

Flatpak is an explicit design problem, not only a release artifact. A local coding agent needs access to user projects and host developer tools; broad Flatpak permissions reduce the security value, while narrow permissions may make the app frustrating.

---

## 11. Performance and Resource Use

### 11.1 Targets

- App start to ready: under 2s on a modern laptop
- App Server spawn to initialized: under 1s
- First token latency: limited by the model and network, not the app
- Idle memory: under 300 MB total (Electron plus Codex)
- Active memory: under 600 MB during a typical turn

### 11.2 Streaming markdown

The naive approach (re-parse entire message on every delta) is O(n²) for long messages. Use an incremental markdown parser (e.g. micromark with persistent state) or render in chunks.

For code blocks especially, re-running syntax highlighting on every delta is expensive. Debounce highlighting to roughly 100ms intervals; render plain monospace in between.

Batch high-volume App Server notifications in the main process before forwarding to the renderer:

`app-server stdout -> main-process parser -> event coalescer -> renderer IPC every 50-100ms`

Do not send every output delta to React.

### 11.3 Large outputs

Command execution can produce hundreds of megabytes of output. Virtualize the output viewer (react-window) so we only render visible rows. Keep only a bounded ring buffer in renderer memory. Preserve full command output, when enabled, by streaming to an on-disk per-turn log file with rotation and size caps. Offer "Save full output" when the full output is available.

### 11.4 Backpressure

When the App Server returns -32001, the protocol layer queues retryable requests and retries with exponential backoff (start 100ms, max 5s, jitter ±25%). Surface a status bar indicator if more than 3 retries pile up. Do not retry after connection loss unless the method is classified as idempotent and the prior write is known not to have reached the server.

### 11.5 Notification opt-out

Batch high-volume notifications in main. Use `optOutNotificationMethods` only for exact notification methods the client truly does not need. Do not opt out of command/file output deltas or other data required for the UI merely to reduce renderer traffic.

---

## 12. Error Handling and Observability

### 12.1 Error taxonomy

- **Connection errors.** App Server crashed or won't start. Surface in status bar, attempt restart.
- **Auth errors.** Token expired, login failed. Prompt re-auth.
- **Protocol errors.** Malformed message, version mismatch. Log, show diagnostic dialog.
- **Approval errors.** Timeout, user cancel. Mark turn cancelled, return to input.
- **Model errors.** API errors from OpenAI. Display reason, offer retry.
- **Tool errors.** Command failed, file write failed. Display in turn timeline as failed item.

### 12.2 Logs

Three log streams:

- App Server stderr: capture, persist to `$XDG_STATE_HOME/codex-linux-desktop/codex-app-server.log` with rotation.
- Main process: pino or winston, JSON format, persist to `$XDG_STATE_HOME/codex-linux-desktop/main.log`.
- Renderer: console, plus errors forwarded to main via IPC.

Settings dialog has an "Open log directory" button.

Redact before persistence and before crash-report upload:

- Authorization headers
- API keys
- Access tokens
- Refresh tokens
- Cookies
- `auth.json` contents
- `.env` contents
- Command output lines that match high-confidence secret patterns, where practical

### 12.3 Crash reports

Use Electron's `crashReporter`. Default: opt-in only, posted to a self-hosted Sentry instance (or none). Never default to sending data without explicit consent.

### 12.4 Telemetry

None in v1. If added later, opt-in only, with full disclosure of what's collected and why. No telemetry until product hypotheses are clear enough to know what to measure.

---

## 13. Testing

### 13.1 Protocol layer (unit)

Mock the App Server with a JSONL writer/reader. Test:

- Initialize handshake
- Request and response correlation
- Notification dispatch
- Server-initiated request handling
- Unknown notification handling
- Unknown server-initiated request fail-closed handling
- Error code -32001 backoff
- Method-aware retry classification
- Partial line handling
- Malformed JSON handling
- Attempted renderer IPC method injection

### 13.2 Integration

Spawn the real `codex app-server` binary in tests. Use a fake OpenAI API mock (vcr-style or mocked HTTP). Test:

- Full thread create plus turn lifecycle
- Approval flows (command, file change, network)
- Auth flow (mock OAuth callback)
- Crash recovery
- Sandbox health: bubblewrap installed, bubblewrap missing, unprivileged user namespaces disabled, AppArmor profile issues.
- Protocol compatibility: bundled tested version, older supported version, newer unverified version, experimental method without `experimentalApi`.
- Output stress: command emits 10 MB, command emits 100 MB, long-running no-output command, binary output / invalid UTF-8.

### 13.3 End-to-end

Playwright drives Electron. Critical paths:

- First launch plus auth
- Open project plus send first message
- Approve a command
- Approve a file change
- Resume an existing thread
- Trust and untrust a project
- Confirm dangerous full access is persistent and visible
- Reject malicious markdown links and images
- Fuzz preload API with invalid payloads

### 13.4 Manual test matrix

Verify on:

- Ubuntu 22.04, 24.04, 26.04 (X11 plus Wayland)
- Fedora latest (Wayland)
- Arch with KDE Plasma
- Pop!_OS (X11)

For each: install via AppImage, tarball, .deb, and .rpm where supported. Flatpak smoke tests start only after the Flatpak host-tool access design is ready.

---

## 14. Roadmap

### 14.1 v0.0 (protocol harness)

- CLI-only harness
- Spawn App Server over stdio
- `initialize`
- `account/read`
- `thread/start`
- `turn/start`
- Print events
- Manual approval response
- Method-aware retry and unknown-request fail-closed tests

### 14.2 v0.1 (minimal desktop)

- Electron shell
- Project picker
- Trust Project flow
- Auth status and login
- Single project, single thread
- Streaming agent text
- Command output
- Interrupt turn
- AppImage plus tarball packaging

### 14.3 v0.2 (safe agent UI)

- Command approvals
- File change approvals with diff viewer
- Network approvals
- Permissions status display
- Bubblewrap diagnostics
- Bounded output storage
- .deb plus .rpm packaging

### 14.4 v0.3 (project and thread management)

- Multiple threads per project
- Thread resume, fork, archive, unarchive, rename
- Recent projects
- Settings dialog
- MCP server config
- Auto-updates

### 14.5 v0.4

- Onboarding flow polish
- Keyboard shortcuts
- System tray (optional)
- Flatpak release if host-tool access design is solved
- Notifications

### 14.6 v1.0

- Stability, polish, documentation
- Plugin and extension API exploration

---

## 15. Risks

1. **App Server protocol churn.** Documented as backward compatible but still marked experimental in places. Mitigation: declare `MIN_CODEX_VERSION` and `TESTED_CODEX_VERSION` per release, validate the resolved binary version on startup (section 3.2), and write the protocol layer to tolerate unknown methods and fields (section 3.4). Track upstream releases and run CI against new Codex versions on a schedule, not just on app changes.
2. **Linux fragmentation.** Distros, init systems, display servers, notification daemons. Mitigation: test matrix as listed; AppImage as primary for max compatibility.
3. **Flatpak host-tool tension.** Flatpak users will demand a Flatpak; the agent's nature makes Flatpak's value proposition weak because it needs compilers, shells, package managers, Git, project directories, local sockets, and browser auth. Mitigation: defer Flatpak until the host-tool access design is proven, and ship with explicit, prominent permission disclosure.
4. **Maintenance burden.** Solo maintainer or small team vs an actively evolving upstream. Mitigation: keep the client thin, lean on protocol stability, automate type generation.
5. **Competing official client and brand clarity.** OpenAI may eventually ship a Linux desktop app. Mitigation: build as a community project, use distinct naming and app IDs, include a clear non-affiliation disclaimer, and focus on Linux-specific niceties (Wayland portal integration, distro packaging, customizability) that the official client may not prioritize.

---

## References

- Codex CLI source: https://github.com/openai/codex
- App Server README: https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md
- App Server developer docs: https://developers.openai.com/codex/app-server
- Codex app docs: https://developers.openai.com/codex/app
- Codex sandbox docs: https://developers.openai.com/codex/concepts/sandboxing
- Codex config basics: https://developers.openai.com/codex/config-basic
- Codex config reference: https://developers.openai.com/codex/config-reference
- Codex authentication docs: https://developers.openai.com/codex/auth
- Architecture deep dive: https://openai.com/index/unlocking-the-codex-harness/
- Open source Codex landing page: https://developers.openai.com/codex/open-source
- Node.js release schedule: https://nodejs.org/en/about/previous-releases
- Electron releases: https://releases.electronjs.org/

---

*End of specification.*
