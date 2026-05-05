# Codex Linux Desktop

Community Linux desktop client for OpenAI Codex App Server. Not affiliated with or endorsed by OpenAI.

The app is an Electron shell around `codex app-server`: the main process owns the child process and JSONL protocol, while the renderer only calls allowlisted high-level IPC methods.

## Development

```bash
pnpm install
pnpm fetch:codex:host
pnpm generate:types
pnpm dev
```

For production Linux builds, fetch the target OpenAI release artifact before packaging:

```bash
pnpm fetch:codex:linux:x64
pnpm package
```

The app does not resolve `codex` from `PATH` and does not use a local system install. `resources/codex` must be a managed binary fetched by `scripts/fetch-codex.mjs` from `openai/codex` release artifacts.

For development, the fetch script records the downloaded archive SHA-256. For pinned builds, set `CODEX_RELEASE_TAG` and `EXPECTED_CODEX_SHA256`; the fetch script fails closed when the downloaded archive hash does not match.

Release packaging must set `REQUIRE_CODEX_SHA256=1` and verify either a pinned SHA-256 or a signed release attestation before publishing `.deb`, `.rpm`, AppImage, or tarball artifacts.

## Verification

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm smoke:app-server
```

## Safety model

- New projects start untrusted.
- Untrusted projects run with `approvalPolicy: "untrusted"` and `sandbox: "read-only"`.
- Trusted projects use workspace write with on-request approvals by default.
- Full access is disabled unless the project is trusted and sandbox health is confirmed.
- Renderer IPC is allowlisted and runtime-validated in the main process.

## Protocol support status

Supported server-initiated requests:

- `item/commandExecution/requestApproval`
- `item/fileChange/requestApproval`
- `execCommandApproval`
- `applyPatchApproval`

Unsupported server-initiated requests fail closed with `-32601` until implemented:

- `item/permissions/requestApproval`
- `item/tool/requestUserInput`
- `mcpServer/elicitation/request`
- `item/tool/call`
- `account/chatgptAuthTokens/refresh`

Some Mac-style UI controls are intentionally disabled or read-only previews until their backing App Server capability and config write path are implemented.
