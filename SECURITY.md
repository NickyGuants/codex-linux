# Security Policy

Codex Linux Desktop is a community Electron client for OpenAI Codex App Server. It can start a local coding agent that reads files, edits workspaces, and requests command execution approvals, so security reports should be treated as high priority.

## Supported Versions

Only the `main` branch is supported before the first tagged release. After releases start, security fixes will target the latest minor release.

## Reporting

Do not open public issues for vulnerabilities that could expose credentials, bypass approvals, bypass project trust, run arbitrary commands, or write outside the selected workspace.

Report privately through GitHub's private vulnerability reporting for this repository. If that is unavailable, contact the repository owner directly and include:

- affected commit or release
- operating system and package format
- exact reproduction steps
- expected and actual permission/sandbox behavior
- whether credentials, filesystem writes, command execution, or external URLs are involved

## Security Invariants

- The renderer must never send arbitrary App Server RPC method names.
- Main-process IPC must validate all renderer arguments at runtime.
- Untrusted projects must use conservative Codex policy.
- Full access must require an explicitly trusted project and healthy sandbox diagnostics.
- Approval responses must never be auto-accepted for unknown request types.
- Authentication data under `CODEX_HOME` must not be read or written by this app directly.
- External URLs opened automatically by the app must be allowlisted auth/help destinations.
