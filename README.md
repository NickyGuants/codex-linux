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

## Verification

```bash
pnpm typecheck
pnpm test
pnpm build
```
