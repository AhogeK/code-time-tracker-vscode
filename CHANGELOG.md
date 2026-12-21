# Changelog

All notable changes to the Code Time Tracker VS Code extension are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.16.1] - 2026-12-21

- **Activity sources**: opening or switching to an editor is no longer coding activity, so viewing a
  file starts no session; only edits, saves and cursor changes driven by keyboard, mouse or a
  command count, matching the JetBrains plugin's action hooks.
- **Shared database across windows**: regaining focus reloads the statistics, and a new session
  reloads them again, so sessions persisted by another window show up as soon as you return or
  start typing there, with the new session starting at that moment.

## [0.16.0] - 2026-12-21

- **Live status bar**: the running session now ticks once a second on top of the stored summary.
  The live seconds are clipped to the current period window (a session opened before midnight only
  counts after midnight for "Today") and stop accruing at the idle threshold, mirroring the
  JetBrains widget.
- **Statistics panel refresh**: the open panel now refreshes with the status bar's 30 s timer and at
  period boundaries, so a new day/week/month/year appears without another event to trigger it.
- **Persist on write and on project close**: the status bar and panel refresh right after a session
  checkpoint or final write lands, and removing a workspace folder finalizes the session that
  belongs to it — the same as closing a project in the JetBrains IDE.

## [0.15.8] - 2026-12-20

- **Marketplace README**: replaced the `<picture>`/`<source>` block with a single `<img>` — the
  Marketplace rendered those tags as literal text. The Install section now points at the live
  Marketplace listing; the status line keeps only the facts readers need.

## [0.15.7] - 2026-12-20

The VS Code Marketplace requires a globally unique extension display name, and "Code Time Tracker" is
already taken on the Marketplace. The display name is now "Code Time Tracker for VS Code" (matching the
README and contributing guide); the extension id `AhogeK.code-time-tracker-vscode` and all command
titles are unchanged.

### Changed

- **Display name** is now "Code Time Tracker for VS Code" so the Marketplace listing can be published.

## [0.15.6] - 2026-12-20

First public release of the VS Code extension, published as a pre-release: macOS arm64 is verified,
Windows and Linux are not, and the VSIX is unsigned. `1.0.0` is reserved for the first stable release
— a Marketplace or Open VSX listing, Windows and Linux verification, a signed VSIX, a verified sync
round-trip and final user documentation. The work below was developed on `develop` as a series of
internal versions; every entry is attributed to the internal version that introduced it.

### Added

- **[0.15.3]** **Unified extension icon.** The Code Time Tracker brand icon (shared with the JetBrains plugin and
  ctt-web) is now declared in `package.json` as `images/icon.png` (128×128 PNG), shipped in the
  VSIX and enforced by `verify:vsix`.
- **[0.14.0]** **Animated statistic charts.** The yearly heatmap, weekday × hour heatmap, 30-day bar chart and
  hourly bar chart are rendered with Apache ECharts 6.1.0 (tree-shaken into the offline webview
  bundle, Apache-2.0 notices shipped in `THIRD-PARTY-NOTICES.txt`): hover tooltips with exact
  values, rounded gradient bars that grow on first paint, a continuous colour ramp scaled to the
  series peak, hover lift on heat cells, and a short card entrance fade. Reduced motion is honoured.
- **[0.14.0]** Charts repaint when the VS Code colour theme changes (including switching between two themes of
  the same kind).
- **[0.14.0]** Screen-reader alternatives for the canvas charts: visually hidden data tables for every chart and
  a per-cell `role="img"` label grid for the weekday × hour heatmap.
- **[0.13.0]** **Dedicated Settings panel** mirroring the JetBrains plugin's settings page:
  - **Sync** — server address with **Test connection** (probes the public config endpoint of the
    edited URL without saving), **Enable synchronization**, API key status with device pill,
    **Get an API key** (opens the ctt-web API keys page), paste + **Bind pasted API key** /
    **Unbind API key**, sync interval + **Sync now**, and a status row
    (`Last sync: ... / Pending: N / Last error: ...`).
  - **Tracking** — idle threshold.
  - **Status bar** — period and current-project-only.
  - **Save / Reset** apply or discard the form draft; **Open VS Code Settings** opens the native
    settings list. Drafts survive background state refreshes while the Enable synchronization
    checkbox reconciles with bind/unbind.
- **[0.12.0]** **Project filter in the statistics panel**: type a project name (or pick one from the
  suggestions) and apply it; the summary tiles, the yearly heatmap, the 30-day and hourly bar
  charts, the weekly heatmap and the distributions are recomputed for that project. The active
  filter is shown as a chip next to the input and **Clear** returns to every project. Invalid
  input is rejected with a short message next to the field.
- **[0.11.0]** Installable VSIX packaging: `pnpm run package:vsix` (via the official `@vscode/vsce` packager,
  pinned as a dev dependency) builds a self-contained extension package with no runtime
  dependencies, plus `pnpm run verify:vsix`, which enforces the VSIX content allowlist, required
  bundles (including the embedded language vocabulary), package metadata, and a privacy scan for
  home paths, credentials and non-allowlisted addresses.
- **[0.11.0]** Package metadata for distribution: publisher `AhogeK`, MIT license, public repository,
  homepage and issue tracker links.
- **[0.11.0]** Complete user documentation in `README.md`: installation from the GitHub Release VSIX, feature
  and command reference, privacy and data flow, cloud-sync setup, settings, troubleshooting
  mapped to the fixed public errors, compatibility notes and development commands.
- **[0.10.0]** Structured observability logs for session start/flush, sync round lifecycle (pages, push batches,
  completion), retries and failures; errors log only a validated error code and safe server `traceId`.
- **[0.10.0]** A bounded in-memory log ring buffer (200 redacted records, 600 characters each) feeding the
  diagnostics report.
- **[0.10.0]** **Code Time Tracker: Show Sync Status** and **Code Time Tracker: Copy Diagnostics** commands, also
  in the status bar menu; diagnostics copy a local, allowlisted report (versions, storage status,
  sync state, last error with trace ID, recent redacted logs) with no API key, key prefix, server
  URL, account/device/session IDs, session content or file paths.
- **[0.10.0]** Sync status line in the status-bar tooltip: disabled / not configured / up to date / retrying after
  an error / action required, with the last sync time and device state; the tooltip refreshes after
  manual and background sync rounds.
- **[0.10.0]** Stronger log redaction: full http(s) URLs, labeled identifiers, and bare UUIDs are masked (a
  standalone `traceId=<uuid>` stays readable), while project names were removed from tracking logs.
- **[0.9.0]** Cloud-sync main loop: a single-flight sync round pulls all pages of server changes (`hasMore`),
  applies the five pull outcomes (create, overwrite clean, skip dirty, soft-delete clean, keep
  dirty), pushes dirty sessions in 500-row batches, and runs a converging pull from the pull
  cursor so the server's last-write-wins verdict is applied locally.
- **[0.9.0]** Pull cursor persistence keyed by the bound account (persisted per page, monotonic, reset with an
  overwrite write after an account switch and cleared `cursorResetPending` marker), a
  `replayFromChangeId` request with an automatic plain-request downgrade for older servers, and a
  persisted pending-replay marker that reconciles a dirty local row whose push lost the server's
  conflict decision.
- **[0.9.0]** Periodic sync scheduler (default every 5 minutes, `0` disables) with exponential backoff and
  `Retry-After` handling for network, 5xx and 429 failures, a terminal stop for authentication
  and configuration errors, manual reset, and generation-guarded timer disposal that never awaits
  network on deactivate.
- **[0.9.0]** **Code Time Tracker: Sync Now** command and a **Sync Now** entry in the status bar menu;
  automatic triggers after binding, on sync setting changes, and when the active project changes.
- **[0.9.0]** Strict sync wire parsing and validation: pull/push response shapes, raw server length bounds for
  push payloads, strict UTC ISO-8601 instant parsing, and a new terminal `SYNC_REQUEST_REJECTED`
  error with a fixed public message.
- **[0.9.0]** Storage primitives: `markSyncedIfUnchanged` (version + last-modified guard so concurrent local
  edits are not cleared by an in-flight push), owner-filtered `getPullCursor`, and session-level
  `ide_name`/`ide_version` updates on server-authoritative upserts.
- **[0.8.0]** Cloud-sync foundation commands: **Code Time Tracker: Bind API Key**, **Test Sync Connection**
  and **Unbind API Key**, with the API key stored only in VS Code `context.secrets` and only a
  12-character display prefix persisted for identification.
- **[0.8.0]** A unified sync HTTP boundary: canonical server URL and bound-origin checks, fail-closed proxy
  detection, per-attempt timeout, retry rules for `429`, `403 AUTH_004` and `5xx` responses with
  `Retry-After`/`retryAfter` delay handling, dual flat/wrapped error envelopes with safe `traceId`
  retention, transparent gzip, and a 1 MiB response body cap.
- **[0.8.0]** Device registration against `/api/v1/devices` with bounded metadata and a single automatic
  re-registration when the server reports `404 COMMON_002`.
- **[0.8.0]** A crash-safe, non-secret binding journal: bind stages the new key/config/state behind an
  exclusive gate, same-origin account changes switch data before the candidate owner is
  persisted, and startup recovery resolves interrupted binds (including the `cursorResetPending`
  marker).
- **[0.8.0]** Actionable fixed sync error messages for invalid key format, unbound origin, unsupported proxy,
  device conflict/revocation, rate limiting and unreadable binding state.
- **[0.7.0]** JetBrains-plugin-compatible JSON export and import commands (`Export Data`, `Import Data`),
  also exposed through the status bar menu: export all active sessions or an inclusive local
  date range, import with duplicate UUID skipping, fixed actionable errors and result counts.
- **[0.7.0]** A bounded data-transfer worker thread for UTF-8 validation, JSON parsing and serialization
  (20 MiB and 50,000-session caps, worker heap limits, timeout, fail-closed response and error
  message checks); no large parsing runs on the extension host UI thread.
- **[0.7.0]** Atomic export via a same-directory exclusive temp file and rename, with active/shared
  database and `-journal`/`-wal`/`-shm` sidecar protection (canonical paths, case-insensitive
  comparison on macOS/Windows, and file-identity checks against symlink/hardlink aliases).
- **[0.7.0]** Import validation before any database write, 1,000-row transactional chunks, owner scope
  stamping and dirty-state preservation; imported rows keep their original UUID text, native
  language, user id and plugin fields while existing rows are never overwritten.
- **[0.7.0]** Case-insensitive UUID collision dedupe in the import transaction across pre-existing,
  mixed-case and soft-deleted rows; `listSessionsForExport` now supports a bounded optional
  `limit` for the export query cap.
- **[0.6.0]** Local statistics status bar item for Total / Today / This Week / This Month / This Year with a
  Current Project Only scope, click menu for period, scope, refresh, statistics, settings and log,
  real-epoch period boundary timers, debounced active-editor updates and coalesced refreshes that
  drop stale results.
- **[0.6.0]** Contributed commands: Show Statistics, Refresh Statistics, Open Settings and Open Status Bar
  Menu; storage-backed failures show fixed public text without raw errors.
- **[0.6.0]** Statistics webview panel with strict CSP and per-panel nonce, typed fail-closed message
  validation, summary cards, yearly activity heatmap, 30-day bars, hourly views, language/project/
  time-of-day distributions, data tables and theme/responsive styling.
- **[0.6.0]** Filtered local summary and view-snapshot RPCs, bounded strict snapshot validators, a shared
  stats-provider gateway with initialization recovery, Markdown-escaped tooltips and public error
  projection.
- **[0.6.0]** Unit and host coverage for protocol validation, panel lifecycle, status-bar timers/races,
  command/menu wiring, snapshot bounds and round trips.
- **[0.5.0]** Local statistics domain (pure TypeScript, no `vscode` import): naive local wall-clock time ranges
  (ISO Monday weeks, half-open bounds, 1–9 digit fractional timestamps, `toWallClockMs`), interval
  merge/clip/split helpers, and eight views — summary (today/week/month/year/total/daily average),
  yearly activity with streaks, recent 30 days, week-hour heatmap, overall hourly averages, and
  language/project/time-of-day distributions — following the server merge/accumulate/average split
  with largest-remainder apportionment and bounded input hardening.
- **[0.5.0]** Language vocabulary mirror matching ctt-server token rules (Java `isWhitespace` strip), lookup
  kinds, dangling-alias reporting, and an isolated display-only VS Code language map with a fixed
  78-ID audit matrix (63 hit / 12 non-language / 3 unmapped).
- **[0.5.0]** Storage `listSessionFactsForStats` compact projection and worker-side `computeStatsSnapshot` RPC,
  so the extension host receives only the computed snapshot; owner scoping reuses the shared owner
  predicate and deleted rows are excluded.
- **[0.5.0]** 100k-row synthetic statistics benchmark in the host test suite (snapshot worker RPC).
- **[0.4.0]** Activity tracking: a pure session state machine (idle threshold from settings, language and
  project splits, periodic checkpoints, degenerate-session drop) and a VS Code host adapter that
  observes document edits, saves, active-editor and selection changes and window blur, gated on a
  focused window, the active editor document, a local `file` scheme and writability.
- **[0.4.0]** `saveSessionCheckpoint` storage primitive across the worker RPC boundary: caller-owned session
  UUID, epoch-millisecond input converted to local-time text by the storage layer, fail-closed
  owner/installation/tombstone guards, monotonic end time and version bumps only on real change.
- **[0.4.0]** Startup activation (`onStartupFinished`) and bounded deactivation flush; the automated test
  mode never opens the shared database without a dedicated test database path.
- **[0.3.0]** Worker-thread-owned shared SQLite storage layer (`dist/storage-worker.js`) with a typed RPC
  client (`StorageClient`): state machine with bounded shutdown, validated request parameters,
  redacted/validated error serialization, and pending-request cleanup on dispose, crash or exit.
- **[0.3.0]** Repositories for the shared JetBrains-plugin schema: race-free `app_user` installation id,
  owner-scoped session insert/lookup/range/dirty queries, clean+owner-guarded sync mutations,
  server-authoritative upsert with per-record skip counts, atomic import/export primitives, and
  an atomic account-switch transaction.
- **[0.3.0]** Cursor repository with monotonic MAX updates, post-switch overwrite cleanup, push/last-sync
  timestamps, and plugin-parity fallback to `last_push_at`.
- **[0.3.0]** Transactions with begun-flag rollback, bounded busy retry (0/50/100 ms in the worker) mapping
  exhaustion to `DATABASE_LOCKED`, and seconds-normalized overlap queries using existing indexes.
- **[0.3.0]** 100k-row performance baseline and cross-process concurrency tests; `preflight --test` from a
  linked worktree now runs host tests from the primary worktree path (macOS socket limit).
- **[0.2.0]** Extension foundation: contributed `codeTimeTracker` settings (idle threshold, sync toggle,
  server URL, sync interval, status bar period/scope), with sync settings application-scoped
  and no localhost server default in the package.
- **[0.2.0]** `ApiKeyStore` backed by VS Code `SecretStorage`; API keys never enter settings, global state,
  logs, or exports.
- **[0.2.0]** Redacting `LogOutputChannel` logger (`Code Time Tracker`) and structured `AppError` model with
  actionable user hints and server `traceId` preservation.
- **[0.2.0]** Shared SQLite contract helpers: cross-platform database path resolution mirroring the
  JetBrains plugin, read-only schema verification, and an existing-file-only `node:sqlite`
  open helper with busy timeout and lock-error classification.
- **[0.2.0]** Server URL canonicalization (HTTPS required except loopback; credentials/query/fragment
  rejected) and local gate scripts (`scripts/check-worktree.sh`, `scripts/preflight.sh` with
  a privacy scan over repository files, changed lines, commit messages, and PR text).
- **[0.1.1]** Vendored the ctt-server language vocabulary (`src/language/vocabulary.json`, v2:
  842 canonical languages / 489 aliases / 76 non-language values) so local statistics can
  merge languages the same way the server does. The file is kept byte-identical to the
  server's copy; its sha256 is pinned by `src/test/vocabulary.test.ts`.
- **[0.1.1]** `resolveJsonModule` in `tsconfig.json`, so the vocabulary can be imported and esbuild
  inlines it into the bundle.
- **[0.1.0]** Extension scaffold targeting VS Code `^1.137.0`, with the
  `code-time-tracker-vscode.helloWorld` command as an activation smoke test
- **[0.1.0]** Toolchain: TypeScript strict mode, esbuild bundling, ESLint flat config, and
  Mocha via `@vscode/test-cli`
- **[0.1.0]** Editor and commit conventions: `.editorconfig`, `.gitmessage`, `.gitignore`
- **[0.1.0]** Community files: MIT `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`,
  and `SECURITY.md`
- **[0.1.0]** Project `README.md` describing scope, requirements, and milestones

### Changed

- **[0.15.4]** **The extension version is visible and unambiguous.** The README hero shows `v0.15.4` with an
  `Unreleased` marker instead of a host requirement that reads like a product version, and the README
  carries an explicit status line.
- **[0.15.4]** **Changelog restructured.** All work sits under `Unreleased` until the first public release, and the
  links to releases that never existed were removed.
- **[0.15.2]** **Distribution row composition fixed.** Language and Project (two unbounded ranked lists) now
  share a two-column row, while Time of Day Distribution becomes a full-width single stacked day
  strip with a four-column legend instead of a fourth bar list. Progress tracks are solid gradient
  bars without quarter-tick seams.
- **[0.15.1]** **Distribution lists follow the ctt-web ranked-list design.** Percentages use adaptive precision
  (two decimals by default, extended for small positive shares) so a real duration never renders
  as `0.0%`. Bar lengths scale to the longest row with a shared gradient ramp and quarter ticks,
  and each row separates percent and duration into aligned lanes. The share below 0.1% folds into
  one `Others` row whose hover text and accessible label list every folded entry.
- **[0.15.1]** The list keeps a bounded viewport with edge fades, a `Scroll for more` hint while rows remain
  below, a visible scrollbar, and an entry-count footer.
- **[0.15.0]** **Language and Project distributions show every entry.** They have no fixed cardinality, so the
  view snapshot no longer caps them at 12 entries or merges the tail into a synthetic `Other`
  bucket. Each distribution card keeps a bounded height with an internal scrollbar (with a visible
  scrollbar), and the project filter suggestions now include every project name.
- **[0.14.0]** The visible **Show data table** disclosures are gone; the numbers are reachable through hover
  tooltips (and remain in the accessibility tree as hidden tables).
- **[0.14.0]** The webview bundle now includes one runtime dependency (`echarts`), inlined into
  `dist/webview/main.js` (production build 546 KB minified, 186 KB gzip).
- **[0.13.2]** **Weekly Coding Activity by Hour** moved into a two-column row beside **Average Hourly Coding
  Duration** (and **Coding Activity (Last 30 Days)** now spans the full row). The hour heatmap keeps
  compact cells on the same scale as the yearly heatmap instead of stretching giant squares across
  the whole panel; hour labels drop to every second hour when the card is narrow, sized by the
  heatmap container rather than the viewport.
- **[0.13.0]** Default sync server URL is now the public ctt-server `https://ctt.ahogek.com/ctt-server`
  (overridable for self-hosted servers); the API keys page is
  `https://ctt.ahogek.com/settings/api-keys`.
- **[0.13.0]** `Code Time Tracker: Open Settings` now opens the dedicated Settings panel.
- **[0.13.0]** Test connection is backed by an unauthenticated reachability probe (`GET /api/v1/config/public`).
- **[0.12.0]** The statistics webview message contract carries the active project filter in the snapshot
  message and accepts a `filter` request; the shared maximum project-name length now has a single
  definition (`src/common/project-name.ts`) and the distribution aggregate label has a single
  source (`src/stats/view-snapshot.ts`).
- **[0.11.0]** Hardened `.vscodeignore` so development-only files (sources, tests, build output metadata,
  lockfiles, environment/log files, AI workspaces and previously built VSIX files) never enter
  the package.
- **[0.11.0]** The host test suite passes on VS Code 1.137.0 (minimum supported) and 1.151.0 on macOS arm64;
  Linux and Windows are documented as not yet tested for this release.
- **[0.10.0]** Sync status and diagnostic error messages are always derived from the fixed public message table
  (`publicMessageForCode`) instead of persisted text.
- **[0.10.0]** Manual `Sync Now` no longer triggers a second status-bar refresh; the sync round completion is the
  single refresh point for manual and background rounds.
- **[0.8.0]** `codeTimeTracker.sync.enabled` description now documents that no background or automatic
  network request is made while disabled, while an explicit Test Sync Connection can still probe
  a bound key.
- **[0.7.0]** Export/import progress runs non-cancellably with single-flight protection against overlapping
  transfers; importing refreshes the status bar and any open statistics panel.
- **[0.7.0]** README documents the transfer file format, caps, privacy behavior and seconds-precision
  timestamp handling.
- **[0.6.0]** The statistics UI and status bar are now available in VS Code; import/export and sync commands
  remain deferred to their milestones.
- **[0.4.0]** Error descriptions no longer include stack traces, and the `SESSION_CONFLICT` code marks
  permanent per-row conflicts.
- **[0.3.0]** Shared database open errors no longer embed absolute paths.
- **[0.2.0]** Replaced the scaffold `code-time-tracker-vscode.helloWorld` command with
  `code-time-tracker-vscode.showLog`.

### Fixed

- **[0.15.5]** **Privacy scan base.** A `release/*` master-delivery branch is compared against `master`, and every
  other branch against the integration branch `develop`. The base used to be the branch's own
  upstream, which for a pushed branch is the same commit as `HEAD` — the changed-line and
  commit-message passes then compared the branch with itself and covered nothing.
- **[0.14.2]** **Distribution cards no longer stretch to the tallest sibling.** The Languages and Projects lists
  have up to twelve rows while Time of Day has four, so the equal-height grid left a large empty
  block under Time of Day. Each card now fits its own content height.
- **[0.14.1]** The statistics panel no longer scrolls far past the footer: the screen-reader data tables were
  clipped on the `<table>` element itself, which still expanded to its full row height and added
  thousands of pixels of empty scrollable space. They now sit inside a clipped wrapper.
- **[0.13.3]** Hour labels in **Weekly Coding Activity by Hour** now thin out by the card's own width: all 24
  above 480 px, every second hour down to 300 px, every fourth hour below that; the grid keeps a
  22 rem minimum so very narrow panels scroll instead of collapsing into dots.
- **[0.13.1]** **Heatmaps use the full colour ramp and card width.** The yearly and weekly heatmaps derived
  their colour levels from fixed absolute cut-offs (hours per day, minutes per weekday-hour) while
  the weekly heatmap plots an *average* per cell (seconds), so real data rendered as one flat
  colour. Levels are now derived from the maximum of the visible series.
- **[0.13.1]** The **Weekly Coding Activity by Hour** grid now fills its card instead of leaving the right side
  blank, keeps square cells across widths, and shows every second hour label on narrow panels.
- **[0.13.1]** The yearly heatmap sizes its cells from the available width so it fills the card without a
  horizontal scrollbar on typical editor widths.
- **[0.7.0]** Storage and statistics local date-time formatters now zero-pad four-digit years (e.g. `0100`),
  so accepted civil dates and imported/exported timestamps round-trip consistently.
- **[0.7.0]** Path comparison now preserves kernel symlink-plus-`..` semantics and handles case-insensitive
  macOS/Windows filesystems, tightening the shared-database isolation guard.
- **[0.5.1]** Review round: snapshot streaks cover all sessions instead of the 366-day yearly window; daily
  series clip intervals to the exact half-open range (today's zero-filled point is kept at midnight);
  week-hour joins adjacent intervals, no longer caps default or explicit windows at 366 days, and
  accumulates full weeks arithmetically; time-of-day adds whole days in one step; the wall-clock
  grammar is shared between storage and statistics; `nowMs` is bounded to the supported
  1970–9999 calendar range.
- **[0.4.1]** Second review round: plain-error messages are redacted and carry no stack; overlapping idle
  ticks coalesce; a retry pass stops on a locked database; the test-mode path guard rejects
  symlinks that resolve to the shared database; the selected database path is exposed for the
  isolation assertion.

[Unreleased]: https://github.com/AhogeK/code-time-tracker-vscode/compare/v0.15.8...HEAD
[0.15.8]: https://github.com/AhogeK/code-time-tracker-vscode/releases/tag/v0.15.8
[0.15.7]: https://github.com/AhogeK/code-time-tracker-vscode/releases/tag/v0.15.7
[0.15.6]: https://github.com/AhogeK/code-time-tracker-vscode/releases/tag/v0.15.6
