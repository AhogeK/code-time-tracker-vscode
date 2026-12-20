# Code Time Tracker for VS Code

Automatic coding-time tracking and local analytics for Visual Studio Code. Part of the
**Code Time Tracker** family, sharing the self-hosted
[ctt-server](https://github.com/AhogeK/ctt-server) backend, the
[ctt-web](https://github.com/AhogeK/ctt-web) dashboard, and the data format of the
[JetBrains plugin](https://github.com/AhogeK/code-time-tracker).

**Status: v0.15.0.** Automatic tracking with idle detection, a shared local SQLite database,
a status bar timer, a statistics panel with a project filter, and a dedicated settings panel
aligned with the JetBrains plugin, JetBrains-compatible JSON import/export, optional cloud sync
with a self-hosted ctt-server, and redacted logs and diagnostics. This release adds an
installable VSIX distribution (GitHub Release only; not published to the VS Code Marketplace).
See the
[CHANGELOG](https://github.com/AhogeK/code-time-tracker-vscode/blob/master/CHANGELOG.md)
for release history.

## Install

Requires **VS Code `^1.137.0`** (currently tested on 1.137.0 and 1.151.0, macOS arm64).

1. Download `code-time-tracker-vscode-<version>.vsix` from the
   [GitHub Releases](https://github.com/AhogeK/code-time-tracker-vscode/releases) page.
2. Install it either way:
   - In VS Code, open the **Extensions** view, choose `...` → **Install from VSIX...**, and
     select the downloaded file; or
   - From a terminal:

     ```bash
     code --install-extension code-time-tracker-vscode-<version>.vsix
     ```

The VSIX is unsigned and is not published on the VS Code Marketplace yet; install it only
from this repository's Releases page.

## Features and commands

Open the status bar item's menu for quick actions, or run commands from the Command Palette
(each is prefixed **Code Time Tracker:**).

| Feature / command | What it does |
| --- | --- |
| Status bar timer | Shows Total, Today, This Week, This Month, or This Year coding time, optionally limited to the current project. Hover for sync status; click for the status bar menu. |
| **Show Statistics** | Opens the statistics panel: summary cards, yearly heatmap, 30-day bars, hourly views, and language, project and time-of-day distributions with data tables. A project filter above the tiles recomputes every view for one project and can be cleared again. |
| **Refresh Statistics** | Recomputes the open statistics panel. |
| **Export Data** | Writes active sessions (all, or an inclusive local date range) as JetBrains-compatible JSON v1. Only session fields are written. Caps: 20 MiB / 50,000 sessions. |
| **Import Data** | Validates the whole file before writing, skips existing session UUIDs (case-insensitively), and keeps imported data as local changes for later sync. Same 20 MiB / 50,000-session caps. |
| **Bind API Key** | Stores an API key from ctt-web in VS Code SecretStorage, binds it to the configured server URL, and registers this device. |
| **Test Sync Connection** | Verifies the bound key against the server. |
| **Unbind API Key** | Removes the stored key after confirmation and disables sync. |
| **Sync Now** | Runs a sync round immediately. |
| **Show Sync Status** | Displays the current sync state, last sync time and last error. |
| **Copy Diagnostics** | Copies a local, redacted diagnostics report (versions, storage status, sync state, last error with trace ID, recent logs) to the clipboard. |
| **Show Log** | Focuses the redacted **Code Time Tracker** output channel. |
| **Open Settings** | Opens the Code Time Tracker Settings panel (sync setup, API key binding, sync interval and status, tracking and status bar). The panel links to the native VS Code settings. |
| **Open Status Bar Menu** | Opens the status bar quick menu. |

## Privacy and data

- **Local-first.** Session data lives in the shared SQLite database also used by the
  JetBrains plugin. The schema is owned by the JetBrains plugin; the extension opens an
  existing database read/write but never creates or migrates the schema. If the database is
  missing or its schema is unsupported, commands fail with a fixed message instead of
  modifying it.
- **No telemetry.** The extension sends no analytics.
- **No network without sync.** While cloud sync is disabled or no API key is bound, no
  background or automatic network requests are made. The explicit **Test Sync Connection**
  command can still probe a bound key while sync is off, and **Bind API Key** contacts the
  server you configured. When a proxy (`http.proxy` or `HTTP_PROXY`-style environment
  variables) is configured, sync fails closed instead of bypassing it.
- **API key handling.** The key is stored only in VS Code SecretStorage. Only a
  12-character display prefix is kept for identification; keys never appear in settings,
  exports, logs or diagnostics.
- **Redaction.** Logs and diagnostics mask credentials, full URLs, identifiers (account,
  device, session) and file paths, and never include session content. Server `traceId`
  values are kept so support can correlate failures.
- **Exports contain session fields only** — no API keys, owner IDs, logs or sync state.

## Cloud sync setup

Cloud sync is optional; tracking works without it.

1. The default `codeTimeTracker.sync.serverUrl` is the public ctt-server
   (`https://ctt.ahogek.com/ctt-server`); override it with your self-hosted base URL,
   **including the `/ctt-server` context path**.
2. Run **Code Time Tracker: Bind API Key** and paste a key created in ctt-web. Binding
   stores the key, registers the device and enables sync; unbinding disables it.
3. Keep or adjust `codeTimeTracker.sync.enabled` and `codeTimeTracker.sync.intervalMinutes`
   (default 5 minutes; `0` disables periodic sync). Use **Sync Now** for a manual round.
4. Check **Show Sync Status** or the status bar tooltip for the current state:
   - **up to date** — the last sync round completed successfully.
   - **retrying after an error** — a temporary failure occurred; the scheduler retries with
     backoff.
   - **action required** — sync cannot proceed until you act (for example, rebind the key).

Device registration runs when you bind the API key. During sync rounds, the extension
re-registers the same device once automatically if the server reports it as unknown
(`404 COMMON_002`); a revoked or conflicting device requires rebinding (see
Troubleshooting).

## Settings

**Open Settings** opens the settings panel, where all six settings below (plus sync setup, API
key binding and sync status) can be edited together. The panel's **Open VS Code Settings**
button opens the native settings list for the same extension.

| Setting | Default | Scope | Description |
| --- | --- | --- | --- |
| `codeTimeTracker.tracking.idleThresholdSeconds` | `60` | window | Seconds without editor activity before the current session stops extending (10–3600). |
| `codeTimeTracker.sync.enabled` | `false` | application | Enable optional cloud sync. No automatic network requests while off; explicit Test Sync Connection can still probe a bound key. |
| `codeTimeTracker.sync.serverUrl` | `https://ctt.ahogek.com/ctt-server` | application | Base URL of the ctt-server, including the `/ctt-server` context path; pre-filled with the public ctt-server and overridable for a self-hosted server. |
| `codeTimeTracker.sync.intervalMinutes` | `5` | application | Scheduled sync interval in minutes (`0`–`1440`; `0` disables periodic sync). |
| `codeTimeTracker.statusBar.period` | `today` | window | Period shown in the status bar: `total`, `today`, `thisWeek`, `thisMonth`, or `thisYear`. |
| `codeTimeTracker.statusBar.currentProjectOnly` | `false` | window | Show only the current project's time in the status bar. |

## Troubleshooting

Failures shown to you use fixed, path-free messages. Use **Show Log** for the redacted log
and **Copy Diagnostics** for a redacted report that includes the last error and its
`traceId` (include that report when asking for help).

| Error / message | Next action |
| --- | --- |
| Shared database not found or schema unsupported (`DATABASE_NOT_FOUND`, `DATABASE_SCHEMA_UNSUPPORTED`) | Open the JetBrains plugin once so it creates the shared database, and keep the extension and plugin versions compatible. Do not delete or rewrite the database manually. |
| `SYNC_NOT_CONFIGURED` | Set `codeTimeTracker.sync.serverUrl` (with `/ctt-server`) and bind an API key. |
| `SYNC_INVALID_KEY` | The key format is invalid. Create a new key in ctt-server/ctt-web and bind the copied value. |
| `SYNC_NOT_BOUND` | The bound key belongs to a different server URL. Bind the API key again for this server URL. |
| `SYNC_AUTH_FAILED` | The key is invalid, expired, revoked or lacks the required scope. Create a new key and bind it. |
| `SYNC_DEVICE_REVOKED` | This device is no longer registered. Bind the API key again to re-register it. |
| `SYNC_DEVICE_CONFLICT` | This device is registered to another ctt-server account and cannot be moved. Use the account's key or a fresh device. |
| `SYNC_RATE_LIMITED` | Wait for the server's retry period and try again; background sync backs off automatically. |
| `SYNC_NETWORK` | Check the server URL and network connection, then retry. |
| `SYNC_PROXY_UNSUPPORTED` | Clear the VS Code or environment proxy settings; sync fails closed while a proxy is configured. |
| `SYNC_REQUEST_REJECTED` | The server rejected the sync request. Update the extension if this persists, and share the diagnostics `traceId`. |

## Compatibility

- **VS Code `^1.137.0`**. The host test suite was verified on VS Code 1.137.0 (minimum) and
  1.151.0 (latest tested) on macOS arm64; the packaged VSIX was installed and exercised
  end-to-end on VS Code 1.151.0.
- **No native modules or runtime dependencies**: storage uses the host's built-in SQLite.
- The shared SQLite schema matches the JetBrains plugin. ctt-server 0.125.11 (6dcf30e3),
  ctt-web 0.80.10 (c597fd8) and the JetBrains plugin 0.22.2 (4239009) were checked on
  2026-12-19; details of changes are in the
  [CHANGELOG](https://github.com/AhogeK/code-time-tracker-vscode/blob/master/CHANGELOG.md).
- **Not verified in this release:** Linux and Windows were not tested; the VSIX is not
  code-signed; not published to the Marketplace or Open VSX.

## Development

```bash
pnpm install
pnpm run compile        # type check + lint + bundle (esbuild)
pnpm run test           # real VS Code host test suite
pnpm run preflight      # worktree guard + compile + privacy scan
pnpm run package:vsix   # build and package code-time-tracker-vscode-<version>.vsix
pnpm run verify:vsix    # check VSIX contents and privacy scan
```

`pnpm run package` builds only the production `dist/` bundle; it does **not** create a VSIX.
Press F5 in VS Code to launch an Extension Development Host.

```
src/
├── extension.ts          # activate / deactivate entry point
├── common/               # settings, errors, redaction, logging, diagnostics, secrets
├── storage/              # shared SQLite worker, repositories, RPC client
├── language/             # server-matching language vocabulary and VS Code language map
├── stats/                # local statistics computation
├── tracking/             # activity session state machine and VS Code adapter
├── import-export/        # JetBrains-compatible JSON, worker and transfer service
├── sync/                 # ctt-server sync client, binding, scheduler
├── ui/                   # status bar, commands, statistics panel host
├── webview/              # statistics webview UI (protocol, render, styles)
└── test/                 # Mocha tests run inside a real VS Code host
dist/                     # bundled output (generated)
```

## Links

- [Contributing](https://github.com/AhogeK/code-time-tracker-vscode/blob/master/CONTRIBUTING.md)
  (includes the Code of Conduct reference and PR process)
- [Security policy](https://github.com/AhogeK/code-time-tracker-vscode/blob/master/SECURITY.md)
  — report vulnerabilities privately
- [Code of Conduct](https://github.com/AhogeK/code-time-tracker-vscode/blob/master/CODE_OF_CONDUCT.md)
- [License (MIT)](https://github.com/AhogeK/code-time-tracker-vscode/blob/master/LICENSE)
- [Changelog](https://github.com/AhogeK/code-time-tracker-vscode/blob/master/CHANGELOG.md)
- [Related repositories](https://github.com/AhogeK): ctt-server (backend), ctt-web
  (dashboard), code-time-tracker (JetBrains plugin)
