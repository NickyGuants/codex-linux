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

For development, the fetch script records the downloaded archive SHA-256. Release CI must pin `CODEX_RELEASE_TAG` and verify the expected SHA-256 or a signed release attestation before publishing packages.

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
