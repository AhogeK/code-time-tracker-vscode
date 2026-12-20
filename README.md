<p align="center">
  <img src="./assets/readme/hero.png" width="100%" alt="Code Time Tracker for Visual Studio Code — automatic coding-time tracking and local analytics">
</p>

Code Time Tracker for VS Code tracks your coding time automatically and turns it into private,
local analytics. It shares its session database, export format and sync protocol with the
**Code Time Tracker** family — the [JetBrains plugin](https://github.com/AhogeK/code-time-tracker),
the [ctt-web dashboard](https://github.com/AhogeK/ctt-web) and the self-hosted
[ctt-server](https://github.com/AhogeK/ctt-server) — so one coding history carries across IDEs.

**Status:** `v0.15.7` — released 2026-12-20 as a pre-release. Verified on macOS arm64 only; Windows
and Linux are unverified, and the VSIX is unsigned. `1.0.0` is reserved for the first stable release.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/stats-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="./assets/readme/stats-light.png">
    <img src="./assets/readme/stats-light.png" width="100%" alt="Code Time Tracker statistics panel with summary cards, a yearly activity heatmap, 30-day activity, weekly and hourly charts, ranked language and project distributions, and a time-of-day split">
  </picture>
</p>
<p align="center"><sub>Statistics panel — every view is computed locally from your session database.</sub></p>

## Highlights

- **Automatic tracking, no timers to start.** Sessions follow your editor activity with a
  configurable idle threshold, so tracking runs in the background.
- **Statistics that read at a glance.** A yearly heatmap, 30-day activity, weekday × hour grid,
  hourly duration chart, and ranked language, project and time-of-day distributions — with a
  project filter that recomputes every view.
- **Status bar at a glance.** Show Total, Today, This Week, This Month or This Year coding time,
  optionally scoped to the current project; click for quick actions or hover for sync state.
- **One local history with the JetBrains plugin.** Uses the same shared SQLite database and
  JetBrains-compatible JSON export/import, without ever creating or migrating the schema.
- **Local-first and private.** No telemetry; no network traffic while sync is off; API keys live
  only in VS Code SecretStorage.
- **Optional cloud sync.** Connect a self-hosted ctt-server to sync across devices, with redacted
  logs and diagnostics for support.

## Install

**Requirements:** VS Code `^1.137.0` (tested on 1.137.0 and 1.151.0, macOS arm64). The VSIX is
unsigned.

Install the released build:

```bash
# from the GitHub Release assets of this version
code --install-extension code-time-tracker-vscode-0.15.7.vsix
```

Alternatively, in VS Code open **Extensions** → `...` → **Install from VSIX...** and pick the
downloaded `.vsix`. The same build is submitted to the Open VSX and VS Code Marketplace registries
under `AhogeK.code-time-tracker-vscode`; until a listing for your platform is available, the release
asset above is the source of truth.

To build from source instead:

```bash
git clone https://github.com/AhogeK/code-time-tracker-vscode.git
cd code-time-tracker-vscode
pnpm install
pnpm run package:vsix
code --install-extension code-time-tracker-vscode-*.vsix
```

Requirements for building: Node.js 20+ and pnpm 10+.

## Use it

Open the status bar item's menu for quick actions, or run commands from the Command Palette
(prefix: **Code Time Tracker:**).

- **Statistics** — run **Show Statistics** to open the panel, then use the **Project** field at
  the top to filter every view to one project. Hover chart bars and cells for exact values.
- **Settings** — run **Open Settings** for the dedicated settings panel (sync setup, API key
  binding, sync interval, tracking idle threshold, status bar options); it links to the native
  VS Code settings too.
- **Export / Import** — **Export Data** writes active sessions as JetBrains-compatible JSON v1
  (all sessions or an inclusive local date range). **Import Data** validates the whole file first,
  skips existing session UUIDs (case-insensitively), and keeps imported sessions as local changes.
  Both are capped at 20 MiB / 50,000 sessions.
- **Sync** — **Bind API Key**, **Test Sync Connection**, **Sync Now**, **Show Sync Status** and
  **Unbind API Key** manage optional cloud sync (see [Cloud sync setup](#cloud-sync-setup)).
- **Support** — **Show Log** opens the redacted output channel; **Copy Diagnostics** copies a
  redacted report (versions, storage/sync state, last error with trace ID, recent logs).

## Cloud sync setup

Cloud sync is optional; tracking and statistics work fully offline.

1. Set `codeTimeTracker.sync.serverUrl` to your ctt-server base URL, including the
   `/ctt-server` context path. The default is `https://ctt.ahogek.com/ctt-server`.
2. Run **Code Time Tracker: Bind API Key** and paste a key created in ctt-web. Binding stores the
   key in SecretStorage, registers this device and enables sync; unbinding disables it.
3. Adjust `codeTimeTracker.sync.enabled` and `codeTimeTracker.sync.intervalMinutes` (default `5`;
   `0` disables periodic sync), or run **Sync Now** for a manual round.
4. Check **Show Sync Status** or the status bar tooltip: **up to date**, **retrying after an
   error** (automatic backoff), or **action required** (for example, rebind the key).

During a sync round, an unknown device reported as `404 COMMON_002` is re-registered once
automatically. A revoked or conflicting device requires rebinding.

## Privacy and data

- **Local-first.** Session data lives in the shared SQLite database also used by the JetBrains
  plugin. The extension opens an existing schema read/write but never creates or migrates it; if
  the database is missing or its schema is unsupported, commands fail with a fixed message.
- **No telemetry.** The extension sends no analytics.
- **No network without sync.** While sync is disabled or no API key is bound, no background or
  automatic network requests are made. Explicit **Test Sync Connection** can probe a bound key
  while sync is off, and **Bind API Key** contacts the configured server. With a proxy configured
  (`http.proxy` or `HTTP_PROXY`-style variables), sync fails closed instead of bypassing it.
- **API key handling.** Keys are stored only in VS Code SecretStorage; a 12-character display
  prefix is kept for identification. Keys never appear in settings, exports, logs or diagnostics.
- **Redaction.** Logs and diagnostics mask credentials, full URLs, account/device/session
  identifiers and file paths, and never include session content.
- **Exports contain session fields only** — no API keys, owner IDs, logs or sync state.

<details>
<summary><strong>Settings reference</strong></summary>

| Setting | Default | Scope | Description |
| --- | --- | --- | --- |
| `codeTimeTracker.tracking.idleThresholdSeconds` | `60` | window | Seconds without editor activity before the current session stops extending (10–3600). |
| `codeTimeTracker.sync.enabled` | `false` | application | Enable optional cloud sync. No automatic network requests while off. |
| `codeTimeTracker.sync.serverUrl` | `https://ctt.ahogek.com/ctt-server` | application | Base URL of ctt-server, including the `/ctt-server` context path. |
| `codeTimeTracker.sync.intervalMinutes` | `5` | application | Scheduled sync interval in minutes (`0`–`1440`; `0` disables periodic sync). |
| `codeTimeTracker.statusBar.period` | `today` | window | Status bar period: `total`, `today`, `thisWeek`, `thisMonth`, or `thisYear`. |
| `codeTimeTracker.statusBar.currentProjectOnly` | `false` | window | Show only the current project's time in the status bar. |

</details>

<details>
<summary><strong>Command reference</strong></summary>

| Command | What it does |
| --- | --- |
| **Show Statistics** | Opens the statistics panel (filterable by project). |
| **Refresh Statistics** | Recomputes the open statistics panel. |
| **Open Settings** | Opens the Code Time Tracker settings panel. |
| **Open Status Bar Menu** | Opens the status bar quick menu. |
| **Export Data** | Writes active sessions as JetBrains-compatible JSON v1. |
| **Import Data** | Validates and imports a JetBrains-compatible JSON file, skipping existing UUIDs. |
| **Bind API Key** | Stores a ctt-web API key in SecretStorage, binds it to the server URL and registers this device. |
| **Test Sync Connection** | Verifies the bound key against the server. |
| **Unbind API Key** | Removes the stored key after confirmation and disables sync. |
| **Sync Now** | Runs a sync round immediately. |
| **Show Sync Status** | Shows sync state, last sync time and last error. |
| **Show Log** | Focuses the redacted Code Time Tracker output channel. |
| **Copy Diagnostics** | Copies a redacted diagnostics report to the clipboard. |

</details>

<details>
<summary><strong>Troubleshooting</strong></summary>

Failures use fixed, path-free messages. Use **Show Log** or **Copy Diagnostics** for details;
include the diagnostics `traceId` when asking for help.

| Error / message | Next action |
| --- | --- |
| Shared database not found or schema unsupported (`DATABASE_NOT_FOUND`, `DATABASE_SCHEMA_UNSUPPORTED`) | Open the JetBrains plugin once so it creates the shared database, and keep extension and plugin versions compatible. Do not delete or rewrite the database manually. |
| `SYNC_NOT_CONFIGURED` | Set `codeTimeTracker.sync.serverUrl` (with `/ctt-server`) and bind an API key. |
| `SYNC_INVALID_KEY` | Create a new key in ctt-server/ctt-web and bind the copied value. |
| `SYNC_NOT_BOUND` | The bound key belongs to a different server URL; bind the key again for this server. |
| `SYNC_AUTH_FAILED` | The key is invalid, expired, revoked or lacks the required scope; create and bind a new key. |
| `SYNC_DEVICE_REVOKED` | Bind the API key again to re-register this device. |
| `SYNC_DEVICE_CONFLICT` | This device belongs to another ctt-server account; use that account's key or a fresh device. |
| `SYNC_RATE_LIMITED` | Wait for the retry period; background sync backs off automatically. |
| `SYNC_NETWORK` | Check the server URL and network connection, then retry. |
| `SYNC_PROXY_UNSUPPORTED` | Clear VS Code/environment proxy settings; sync fails closed while a proxy is configured. |
| `SYNC_REQUEST_REJECTED` | Update the extension; if it persists, share the diagnostics `traceId`. |

</details>

## Compatibility

- **VS Code `^1.137.0`**. Verified on VS Code 1.137.0 (minimum) and 1.151.0 (latest tested) on
  macOS arm64.
- **No native modules and no installed runtime dependencies**: storage uses the host's built-in
  SQLite, and the statistics charts are bundled into the webview (Apache ECharts, Apache-2.0;
  notices ship in `THIRD-PARTY-NOTICES.txt`).
- **Shared schema** matches the JetBrains plugin; checked against ctt-server 0.125.11,
  ctt-web 0.80.10 and the JetBrains plugin 0.22.2 on 2026-12-19. See the
  [CHANGELOG](https://github.com/AhogeK/code-time-tracker-vscode/blob/master/CHANGELOG.md) for
  version history.
- **Not verified in this release:** Linux and Windows were not tested; the VSIX is not
  code-signed. The registry listings, once published, carry the same unsigned build as the GitHub
  Release asset.

## Contributing

Development setup, commands, code style and the PR process are documented in
[CONTRIBUTING.md](https://github.com/AhogeK/code-time-tracker-vscode/blob/master/CONTRIBUTING.md).
Please report vulnerabilities privately via [SECURITY.md](https://github.com/AhogeK/code-time-tracker-vscode/blob/master/SECURITY.md);
participation follows the [Code of Conduct](https://github.com/AhogeK/code-time-tracker-vscode/blob/master/CODE_OF_CONDUCT.md).

## Related

- [code-time-tracker](https://github.com/AhogeK/code-time-tracker) — JetBrains plugin
- [ctt-web](https://github.com/AhogeK/ctt-web) — web dashboard
- [ctt-server](https://github.com/AhogeK/ctt-server) — self-hosted sync backend

Licensed under [MIT](https://github.com/AhogeK/code-time-tracker-vscode/blob/master/LICENSE).
