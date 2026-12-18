# Code Time Tracker for VS Code

[![License](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![VS Code](https://img.shields.io/badge/VS%20Code-1.137.0%2B-blue.svg)](https://code.visualstudio.com/)

Automatic coding-time tracking and analytics for Visual Studio Code.

Part of the **Code Time Tracker** family — a VS Code extension sharing the
[ctt-server](https://github.com/AhogeK/ctt-server) backend and the
[ctt-web](https://github.com/AhogeK/ctt-web) dashboard with the
[JetBrains plugin](https://github.com/AhogeK/code-time-tracker).

> **Status: early development.** At `v0.10.0` the extension has its engineering foundation
> (configuration, logging, redaction, shared-database contract, local gates), a
> worker-thread-owned storage layer for the shared SQLite database, automatic activity tracking,
> local statistics computation, the VS Code status bar and statistics webview (summary,
> heatmaps, distributions and accessible data tables for the activity charts),
> JetBrains-plugin-compatible JSON import/export, cloud sync (API key binding, connection
> test, device registration, pull/push convergence with a converged server verdict, a scheduled
> 5-minute sync with backoff, and manual **Sync Now** from the command palette or status bar
> menu), and observability (redacted output-channel logs with trace IDs, sync status in the
> status-bar tooltip, **Show Sync Status**, and **Copy Diagnostics** for a local, redacted
> diagnostics report). Follow the milestones below, or watch the repository for the first
> functional release.

## Why this exists

The JetBrains plugin tracks coding time where JetBrains IDEs run. This project brings the same idea
to VS Code, and reports into the same account so a developer who uses both IDEs sees one unified
picture in the web dashboard.

## Planned features

- **Automatic tracking** — records coding activity without manual input, with idle detection so
  time away from the keyboard is not counted
- **Local-first storage** — session data lives on your machine
- **Status bar timer** — today / this week / this month / this year, updated live
- **Statistics view** — project, language, and time-of-day breakdowns inside the editor
- **Import and export** — move coding sessions between VS Code and the JetBrains plugin with
  compatible JSON files
- **Optional cloud sync** — connect a self-hosted ctt-server to sync sessions across devices, so
  VS Code and JetBrains data land in the same account

## Requirements

- **VS Code** 1.137.0 or later
- **ctt-server** *(optional)* — only needed for cloud sync. Local tracking does not require it.

 ## Import and export

Run **Code Time Tracker: Export Data** or **Code Time Tracker: Import Data** from the Command
Palette, or choose Export Data / Import Data from the status bar menu.

- Exports can cover all active sessions or an inclusive local date range and use the JetBrains
  plugin's JSON v1 format (`exportVersion: "1.0"`). Only session fields are written — no API
  keys, logs, owner ids or sync state. Export targets atomically replace the selected file and
  refuse the active or shared database and its SQLite sidecar files.
- Imports validate the whole file before writing anything, skip existing session UUIDs
  (case-insensitively) without overwriting existing rows, preserve native `language` values and
  imported user ids, and store new rows as local changes for later sync. Imported timestamps are
  stored at the shared database's seconds precision; fractional plugin timestamps are truncated
  and sub-second intervals that collapse are rejected.
- Both directions are capped at 20 MiB and 50,000 sessions per file so an export stays within the
  matching import limits. Large parsing, validation and serialization run in a bounded worker
  thread, not on the extension host UI thread.
- Errors use fixed, actionable text and never include file paths, secrets or file content.

## Cloud sync foundation

Set `codeTimeTracker.sync.serverUrl` to your ctt-server base URL (including the `/ctt-server`
context path), then run **Code Time Tracker: Bind API Key** from the Command Palette and paste a
key created in ctt-web. **Test Sync Connection** verifies the stored key against `/api/v1/users/me`;
**Unbind API Key** removes the stored key after a confirmation dialog.

- The API key lives only in VS Code `context.secrets`; displayed/bound metadata keeps just a
  12-character prefix for identification.
- Nothing is sent while `codeTimeTracker.sync.enabled` is disabled; binding enables sync, unbinding
  disables it. An explicit Test Sync Connection can still probe a bound key while sync is off.
- Requests fail closed when a proxy (`http.proxy` or `HTTP_PROXY`-style variables) is configured,
  when the server URL origin does not match the bound origin, or when the server URL is not https
  (plain http is accepted only for loopback).
- Pull/push synchronization, conflict handling and scheduling are not implemented yet.

## Development

```bash
pnpm install
pnpm run compile   # type check + lint + bundle

# press F5 in VS Code to launch an Extension Development Host
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the full setup, conventions, and PR process.

## Project layout

```
src/
├── extension.ts          # activate / deactivate entry point
├── import-export/        # plugin-compatible JSON format, worker and transfer service
├── storage/              # shared SQLite worker, repositories and RPC client
└── test/                 # Mocha tests, run inside a real VS Code host
dist/                     # bundled output (generated)
```

## Related repositories

| Repository                                                            | Role                                          |
| --------------------------------------------------------------------- | --------------------------------------------- |
| [ctt-server](https://github.com/AhogeK/ctt-server)                    | Backend — sync, statistics, leaderboard       |
| [ctt-web](https://github.com/AhogeK/ctt-web)                          | Web dashboard                                 |
| [code-time-tracker](https://github.com/AhogeK/code-time-tracker)      | JetBrains plugin                              |
| **code-time-tracker-vscode**                                          | VS Code extension (this repository)           |

## Milestones

- [x] Repository initialized
- [x] Local tracking core — activity capture, idle detection, session splitting
- [x] Statistics and status bar
- [x] Local storage layer
- [x] Import and export (JetBrains-compatible JSON)
- [ ] Cloud sync with ctt-server

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first, and note that this
project is released with a [Code of Conduct](CODE_OF_CONDUCT.md) — by participating you agree to
abide by its terms.

## Security

Please report vulnerabilities privately — see [SECURITY.md](SECURITY.md).

## License

Licensed under the MIT License. See [LICENSE](LICENSE) for details.

## Contact

**Maintainer**: AhogeK · **GitHub**: [@AhogeK](https://github.com/AhogeK) ·
**Website**: [ahogek.com](https://www.ahogek.com)

<div align="center">

## 💖 Support This Project

[![Ko-fi](https://img.shields.io/badge/Ko--fi-FF5E5B?style=plastic&logo=ko-fi&logoColor=white)](https://ko-fi.com/ahogek)
&nbsp;&nbsp;
[![Afdian](https://img.shields.io/badge/爱发电-946ce6?style=plastic&logo=github-sponsors&logoColor=white)](https://afdian.net/a/AhogeK)
&nbsp;&nbsp;
[![Solana](https://img.shields.io/badge/Solana-14F195?style=plastic&logo=solana&logoColor=white)](https://solscan.io/account/55XnqvGKwH6LamJB7tSwUbrmJikEU2zwP3k1FjsdyEys)

<p align="center">
Made with ❤️ for developers who value your time
</p>

</div>
