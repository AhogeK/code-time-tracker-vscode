# Active Context

> 本文件只记「现在与最近」。**跨轮次可复用的判断在 [`domains/`](./domains/README.md)**（AGENTS.md §1）。
> 超 30 天或超 200 行的条目按 §1 归档至 `memory-bank/archives/`。旧 R1–R32 编号已退役，历史条目中的
> R 编号仅作回溯，不再作为现行规则引用。

## Current Status

- **阶段**：P0–P9 完成并交付；P10.3a 项目筛选（v0.12.0）、P10.4 设置面板（v0.13.0）、热力图相对色阶（v0.13.1）、**小时热力图并入两列图表行**（v0.13.2）、**小时标签按卡片宽度分级**（v0.13.3）、**ECharts 图表动效与交互**（v0.14.0）已交付；P10 其他候选见主计划
- **版本**：`0.16.1`（`package.json`；`CHANGELOG`、`README` Status、hero 徽标已同步；develop PR #61、master 交付 PR #62 / merge `34ccd16`；tag `v0.16.1` + GitHub Release 含 VSIX；Marketplace 已上传 0.16.1）
- **分支**：`develop`（AI 工作分支；`master` 为发布分支，保持无 AI 文件）
- **验证**：远端 Mac 真实宿主套件 **611 passing**（VS Code 1.151.1；热力图修复新增 5 项）；`preflight.sh`、`verify:vsix` 通过；P10.4 验收见 `.omp/acceptance/p10-settings-panel/`；P10.3a 见 `.omp/acceptance/p10-stats-filters/`；P9 见 `.omp/acceptance/p9-release/`。
- **最近合并**：ECharts 图表动效 → `develop`（PR #33，merge `56c4476`）；小时标签宽度分级 → `develop`（PR #31，merge `2c34314`）、master（PR #32，rebase `f5f9744`）；小时热力图两列行 → `develop`（PR #29，merge `517cdb2`）、master（PR #30，rebase `88fb181`）；热力图相对色阶 → `develop`（PR #27，merge `df0e0ee`）、master（PR #28，rebase `1a84be3`）；P10.4 设置面板 → `develop`（PR #25，merge `1c93316`）、master（PR #26，rebase `d901c58`）。**早期为这些阶段创建的 tag/Release 已撤销（见下方纠正条目）。**

## 领域索引

| 领域 | 何时读 |
|---|---|
| [`ai-workflow`](./domains/ai-workflow/meta.md) | 关于「AI 在本仓库怎么工作」：记忆维护、版本、提交、验证、资源归属 |
| [`sync-client`](./domains/sync-client/meta.md) | 实现/调试同步引擎：pull/push、游标、LWW、设备注册、账号隔离（**写路径**） |
| [`server-api`](./domains/server-api/meta.md) | 调用服务端：认证、信封、错误码、分页/重试、统计读接口 |
| [`local-storage`](./domains/local-storage/meta.md) | 共享 SQLite：worker RPC、仓储/事务/锁、owner 隔离、游标、导入导出原语 |
| [`tracking`](./domains/tracking/meta.md) | VS Code 活动采集：事件门控、空闲/切换收口、checkpoint、测试隔离 |
| [`stats`](./domains/stats/meta.md) | 本地统计聚合：墙钟 ms、merge/accumulate/average 口径、语言展示归一、快照 RPC |
| [`ui`](./domains/ui/meta.md) | 状态栏/命令/统计 Webview：CSP/nonce、消息协议、有界快照、公开错误、a11y 与宿主验收 |
| [`import-export`](./domains/import-export/meta.md) | 兼容 JSON 导入导出：格式校验、worker 边界、原子导出、受保护目标、导入去重与命令流程 |

## 已决的架构基线

### 后端方向（2026-09-15，ctt-server 转达）

| # | 方向 | 对本仓库的直接约束 |
|---|---|---|
| 1 | **语言字段发原生值**：发 VS Code `document.languageId`（`typescript`），**不做大小写转换、不做命名美化**；跨端归一化由 ctt-server 统一承担（GitHub Linguist 规范名） | **本地不得自建映射表**。**已由服务端源码核实**：`ignore` 与 `GitIgnore file` 都归一为 `Ignore List`；本地统计展示期可用内置词表合桶 |
| 2 | **共用 SQLite 时 schema 由 JetBrains 插件统一管理** | 本插件**不得迁移、不得新增列、不得改约束**；需要新列走需求报告给插件端。本地库**只存原生值** |
| 3 | **词表是各客户端内置的逐字节副本**，非 HTTP 接口。**本仓库已接入** `src/language/vocabulary.json`（v2：842 / 489 / 76，sha256 `be7de602…a8ea04`） | 用途**只有本地统计查询期合桶**，**不用于上报**。哈希由 `src/test/vocabulary.test.ts` 钉住 |
| 4 | **本次无 schema 变更**，语言列继续存原样值 | 归一化在**读取时**发生 |

### 早先决策（2026-09-14，用户确认）

1. **本地存储与插件端同一个 SQLite 库** —— `~/.config/code-time-tracker/coding_data.db`
   （macOS/Linux；Windows `%APPDATA%\code-time-tracker\`）；schema 变更权归插件端独占
2. **统计语义照 JetBrains 插件对齐** —— 服务端为裁决者（plugin parity）
3. **插件端做独立的 IDE 端统计** —— 本地视图不依赖服务端可用性

### P0 工程底座决策（2026-12-18）

细节与证据见 `techContext.md`「P0 已决」与本地 `.omp/design/p0-foundation/decisions.md`
（`.omp/` 不提交）。要点：内置 `node:sqlite`（不切 WAL，busy_timeout + 锁错误分类，P1 需 worker 线程）；
零新增运行时依赖（host `fetch`/undici、无图表库、无 JSON schema 库）；配置命名空间 `codeTimeTracker`
（同步设置 `application` 作用域，服务端地址无 localhost 默认，密钥只存 `context.secrets`）；
`deviceId` = 共享 `app_user.user_id`，跨账号绑定受服务端 `DEVICE_001` 限制（撤销不等于删除，
已写需求报告 `.omp/requirements/device-account-transfer/requirement.md`）；v1 不做本地删除（push 恒
`deleted=false`，pull DELETE 仅软删干净行）；账号隔离按 `owner_user_id` 谓词与事务化切换方案（受服务端能力限制，
切换逻辑为未来能力预留并由 mock 测试覆盖）。

---

## [2026-12-21] 活动来源修正 + 多窗口共享库刷新（v0.16.1）

- **打开/切换编辑器不再算活动**：移除 `onDidChangeActiveTextEditor` 活动源，选区变化只在 `kind !== undefined`（键盘/鼠标/命令）时计入，对齐 JetBrains 只在真实动作（GlobalActionListener / 键入）上报活动；只看文件不再起会话。
- **多窗口共享库**：窗口重新获得焦点时刷新状态栏/统计面板；新会话开始（`onSessionStarted`）时再刷新一次，所以另一窗口已入库的时间回到本窗口即显示，新会话从本窗口第一次操作起算。
- **证据**：远端 Mac 宿主套件 626 passing；远程双窗口 EDH（同一 `CTT_DATABASE_PATH`）实测打开文件 `00:00:00` 且 0 行、输入逐秒跳、B 输入后回 A 立即显示合计并从当下起算；评审 1 轮（2 条 P3 测试覆盖已修）；验收记录 `.omp/acceptance/p16-time-display/`。
- **未做**：Windows/Linux 未验证；焦点刷新与另一窗口失焦写库存在毫秒级竞态，下一次刷新（会话开始/30 s 定时）自动收敛。

## [2026-12-21] 状态栏实时秒数 + 周期/写入刷新（v0.16.0）

- **用户原问题**：JetBrains 端把「跨天时底部 today 自动归零」作为一组定时任务处理；要求对 VS Code 扩展做同一维度的全局检查并补齐与 `../code-time-tracker` 的遗漏。
- **VS Code 端审计结论**：跨天边界定时器、30 s 周期刷新、空闲超时落盘、语言/项目切分、窗口失焦/退出落盘、周期同步调度、时钟注入与 DST 测试**均已存在**；缺失项是：
  1. 状态栏只看数据库值（30 s 刷新 + 30 s checkpoint）→ 无逐秒实时显示，空闲期间会继续累加；
  2. 统计面板 webview 没有周期边界/周期刷新（只在显式事件时刷新）；
  3. 会话写入后不主动刷新状态栏/面板；
  4. 移除工作区文件夹时不落盘该项目的会话（JetBrains：关闭项目即落盘）。
- **修复**：状态栏每秒用缓存 summary + 实时秒数重绘（不读库）；实时秒数从「上次 checkpoint 之后」起算（避免重复计数）、按当前周期窗口裁剪（`periodRange().startMs`）、在真实时间轴加空闲阈值后再转墙钟（跨 DST 与入库行一致）、当前项目模式下忽略其他项目的会话；面板在 30 s 与周期边界随状态栏一起刷新；会话 checkpoint/终写后立即刷新两个表面；`onDidChangeWorkspaceFolders` 移除项目时终结该会话。
- **评审**：独立 reviewer 三轮（P1 重复计数、P2 项目范围、P2 墙钟/DST、P2 空闲封顶 DST、P3 午夜 DST 窗口起点）→ APPROVE（`42ec0ab`）。
- **验证**：远端 Mac 真实 EDH（VS Code 1.151.1，隔离 profile + 临时库 + 10 s 空闲阈值）：状态栏 00:00:03 → 00:00:09 逐秒跳动，空闲后冻结在 00:00:10，入库行 `start 10:43:12 / end 10:43:22`（= 最后活动 + 阈值）；远端 `vscode-test --code-version 1.151.0` 623 passing；`preflight.sh` 通过。证据 `.omp/acceptance/p16-time-display/`。
- **交付**：develop PR #59（rebase `27d65cb`、`174a667`）；master PR #60（rebase `3bd5654`、`b4d1256`）；tag `v0.16.0` → `b4d1256`；GitHub Release + VSIX（16 项，299,906 bytes，sha256 `ca5fa44d…fd7e`）；Marketplace 通过管理页 More Actions → Update 上传（VSIX 用 computer use 在原生文件框选 `/tmp/ctt-0.16.0.vsix`）。
- **未做/边界**：Windows/Linux 未验证；面板边界刷新与工作区移除仅单测覆盖；设置变更不 flush（VS Code 配置逐键触发，idle 阈值已动态读取）。

## [2026-12-21] 家族第三个客户端：code-time-tracker-nvim 已初始化

- **新仓库**：`~/ghq/github.com/AhogeK/code-time-tracker-nvim`（GitHub 公开仓库，默认分支 master）——
  Neovim 客户端，只做初始化：骨架、`AGENTS.md`、`SKILL_GRAPH.md`、`memory-bank/`、`.omp/` 下的开发计划；
  `master` 只收产品文件，`develop` 另带 AI 内容，与本仓库同构。功能实现由用户自己推进。
- **家族契约实测**：共享库 `~/.config/code-time-tracker/coding_data.db`（本机 3,933 条会话），
  schema 归 JetBrains 插件所有；词表在服务端与插件端逐字节相同（39,845 bytes，
  sha256 `be7de602…8ea04`）；同步走 `/api/v1/sync/{pull,push}` + `/api/v1/devices`，
  API key 形如 `cttak_<8 位前缀>_<32 位密钥>`，需 `SYNC` 作用域。
- **技能库迁移**：本机技能已迁到 `~/.config/magpie/library/skills/`（实测 633 个 SKILL.md），
  旧的 `~/.agents/skills`（368）与 `~/.config/opencode/skills`（64）已不存在。
  本仓库与新仓库的 `SKILL_GRAPH.md` 均按实测重建（`e92df36`）。

## [2026-12-20] Marketplace 说明页文本修复（v0.15.8）

- **用户发现**：Marketplace 条目把 README 里的 `<picture>` / `<source>` 当字面文本渲染出来；我此前只验证了条目可访问、版本正确、能安装，没有看渲染后的正文，属于漏检。
- **改动**：统计面板改为单个 `<img>`（与 Hero 一致）；Install 段改成指向已上架条目；Status 行删掉「1.0.0 is reserved for the first stable release」这类对用户无意义的表述，只留预发布/平台/签名事实。
- **交付**：develop `95f6c96`（README 修复）+ `e7f3961`（bump）；master PR #58 / merge `9b8b495`；tag `v0.15.8` + GitHub Release（VSIX SHA-256 `0d05e7d2…`）；`preflight` 与 `verify:vsix` 通过。
- **上架**：已有扩展更新版本要走上架页的 **More Actions → Update**（`New extension` 会报 “extension already exists”）；0.15.8 已于 07:07 UTC 上传并验证通过；条目页显示 `Version 0.15.8`，正文无任何字面标签，状态行只剩事实，统计截图正常加载；本机 VS Code 已从 Marketplace 更新到 0.15.8。
- **资源**：本次打开的浏览器窗口已关闭、会话解绑、daemon 停止，用户窗口未动；worktree 与临时分支已清理。

## [2026-12-20] Marketplace 上架修复（v0.15.7）

- **事实**：向 VS Code Marketplace 上传 `code-time-tracker-vscode-0.15.6.vsix` 被拒，提示
  `This extension display name is taken`——`JehanKandy.codetimetracker` 已占用显示名 "Code Time Tracker"。
- **改动**：`package.json` 的 `displayName` 改为 **"Code Time Tracker for VS Code"**（与 README、CONTRIBUTING 用语一致）；
  扩展 id `AhogeK.code-time-tracker-vscode` 与所有命令标题不变。版本、CHANGELOG、README Status、hero 徽标一并到 0.15.7。
- **交付**：develop `798aded`（fix）+ `ea74ab3`（bump）；master PR #57 / merge `d29b197`；annotated tag `v0.15.7` +
  GitHub Release（预发布，附 `code-time-tracker-vscode-0.15.7.vsix`，SHA-256 `9969f79a…`）。
- **发布渠道现状**：VS Code Marketplace publisher `AhogeK`（`publisher` id 与 package.json 一致）已创建，
  Marketplace 发布者协议已签，0.15.7 经管理页 “New extension → Visual Studio Code” 上传，等待自动验证；
  这是 VS Code 本体搜索/安装所用的注册表。Open VSX（VSCodium/Cursor 等分支使用的注册表）已签 Publisher Agreement
  并建好 namespace `AhogeK`，尚未发布（生成 access token 后 `npx ovsx publish <vsix> --pat <token>`）。
- **工具教训**：`CONTRIBUTING.md` 写的 `pnpm run package:vsix -- --githubBranch master` 在 pnpm 10+ 会把 `--`
  传给 vsce（报 `Invalid version --githubBranch`），正确写法是 `pnpm run package:vsix --githubBranch master`；
  该行文档待修正。`opencli browser upload` 对 `display:none` 的 file input 报 CDP `Not allowed`，改用点击上传区域 +
  原生 Open 对话框（computer AX，Cmd+Shift+G 输入路径）成功。

## [2026-12-20] 版本显示落地与门禁固化（v0.15.4 / v0.15.5）

- **交付**：README hero 徽标改为 `v0.15.5 | Unreleased | Local-first SQLite | Optional sync | MIT`（去掉会被读成
  产品版本的宿主要求）；README 增加 Status 行；CHANGELOG 全部归入 `## [Unreleased]`，去掉从未存在的 release
  链接，1.0.0 条件改用英文写明。develop PR #51 / #52，master PR #52 / #54。
- **门禁**：`scripts/preflight.sh` 新增版本门禁——README Status 段、hero 徽标、CHANGELOG 条目必须与
  `package.json` 同版，且不允许出现第二个版本号或宿主版本；`assets/readme/hero.lock` 把 hero 源文件与渲染图
  绑定（`pnpm run render:hero` 重新生成并刷新锁），锁不一致即失败。
- **扫描基线**：隐私扫描按分支类型选基线——`release/*` 交付分支对比 `master`，其他分支对比 `develop`；
  旧逻辑用分支自身 upstream，已推送分支的 upstream 与 HEAD 相同，等于什么都没扫（0 行 / 0 条提交信息）。
- **评审**：两名独立 reviewer 跑了三轮（#49 → #50 → #51 → #53 → #54），发现的门禁漏洞、CHANGELOG 日期、
  徽标丢失、提交顺序与规则矛盾都已修复并复验。

## [2026-12-20] 规则一致性修订（评审驱动）

- **触发**：PR #50/#51 的两轮独立评审指出规则文件之间互相矛盾，本轮统一。
- `AGENTS.md` §2 不再说「纯 AI/文档轮不 bump」，改为只有 AI 记忆/规则文件豁免，其余进入发布产物的改动
  都要带一次版本更新（与 §6 一致）。
- `AGENTS.md` §6 的「版本显示必须无歧义」收敛为：README/CHANGELOG/hero 徽标标明版本与发布状态，
  **扩展内只展示 `package.json` 的版本号**——把「unreleased」写进产物会在首个公开版之后变成假话。
- master 同步口径统一为「每个可独立验收阶段立即开交付 PR，tag/Release 只在里程碑产出」
  （`AGENTS.md` §6 与 `memory-bank/domains/ai-workflow/practices.md` 同步改写）。

## [2026-12-20] 版本显示与版本策略（v0.15.4）

- **事实**：扩展当前版本 `0.15.4`（`package.json`），**从未发布**——仓库无 tag、无 GitHub Release，也未上架
  Marketplace/Open VSX。此前 CHANGELOG 把每个内部版本写成带日期的「已发布」条目并链接到不存在的 release，
  属于失真，本轮已修正。
- **本轮改动**：README hero 徽标改为 `v0.15.4` + `Unreleased` + `VS Code 1.137+`（此前只显示宿主要求
  `VS Code ^1.137.0`，会被读成本扩展的 1.x 版本）；README 增加 Status 行；CHANGELOG 改为 `## [Unreleased]`
  统辖全部条目并删除失效发布链接。
- **版本策略（用户 2026-12-20 定）**：每次进入发布产物的交付都要有版本更新，更新哪一位由内容决定
  （修复/文案/资产/文档 → PATCH；新功能 → MINOR；破坏性 → MAJOR）；发布前只走 0.x，`1.0.0` 保留给首个
  公开正式版；未发布不得伪装成已发布；版本显示必须无歧义。
- **门禁**：`scripts/preflight.sh` 新增版本一致性校验（README、hero、CHANGELOG 必须与 `package.json` 同版本）。

## [2026-12-20] README 主题化重设计

- **用户反馈**：README 丑、不专业、不标准、难读、主题不明显；要求必须自己看过渲染版。
- **实现**：新增 `assets/readme/hero.svg`（可编辑源）+ 2x `hero.png`（品牌深色 Hero：共享图标、
  产品名、价值主张、能力 chips、年度热力图卡片）；用脱敏样例数据（无真实私有项目名）生成当前
  0.15.3 统计面板浅/深色截图 `stats-light.png` / `stats-dark.png`，README 用 `<picture>` 跟随主题。
  README 结构：Hero → 简介 → 真实界面证明 → Highlights → 准确安装步骤（尚无 Marketplace/Release，
  源码构建 VSIX）→ Use it → Cloud sync → Privacy → `<details>` 设置/命令/排障参考 → Compatibility →
  Contributing/Related/License；删除开发命令长清单，指到 CONTRIBUTING。`.vscodeignore` 排除 `assets/**`。
- **验证**：本地 `/tmp` 用 marked + GitHub 风格 CSS 渲染 README，检查 1280 宽（顶部/中段/底部）与
  500px 窄宽截图；`audit_readme.py` 通过；`vsce package` + `verify:vsix` 通过（16 files，未打包
  assets）；vsce 拒绝 README 引用 SVG 后改用 PNG Hero（SVG 仍保留为源）。
- **交付**：PR #47 → develop `ae20981`；PR #48 → master `abf9b0d`；无版本 bump（纯文档轮）。

## [2026-12-20] 扩展统一图标（v0.15.3）

- **用户要求**：把 Code Time Tracker 插件族的统一图标做进 VS Code 扩展。
- **来源**：`../code-time-tracker/src/main/resources/META-INF/pluginIcon.svg`（与 ctt-web favicon 同一图标）。
  该 SVG 的线性渐变原为 objectBoundingBox，纯水平线 stroke 在 Chromium 下不显示；副本改为
  `gradientUnits="userSpaceOnUse"`（0..40）后代码行可见。
- **实现**：`images/icon.svg` + 128×128 透明 PNG `images/icon.png`（Chrome headless 渲染）；
  `package.json` 增加 `"icon": "images/icon.png"`；`verify-vsix.sh` 允许 `extension/images/*`、要求
  icon.png、断言 `pkg.icon` 与 PNG 签名/128×128 尺寸。
- **验证**：图标 128px/384px 自审；`tsc`、ESLint、esbuild 通过；master 构建 VSIX 0.15.3（16 files）
  `verify:vsix` 通过并列出 `extension/images/icon.png` / `icon.svg`；本机已安装 0.15.3。
- **交付**：PR #45 → develop `7654389`；PR #46 → master `38afb62`；无 tag/Release。

## [2026-12-20] 分布行组成修复：两列排名列表 + 整日时段胶囊（v0.15.2）

- **用户指出**：核心问题不是百分比/观感，而是这一行（三个分布卡）的组成；Language/Project 无上限而
  Time of Day 是固定四段整日占比，三者并排成三列本身不对；另进度条白色刻度分隔难看，应为实心整条。
- **参考**：`../ctt-web` `TimeOfDayPanel.vue`（一条按占比分段的堆叠胶囊 + legend）与 `DashboardHome`
  的成对排布；`RankedDistributionList` 宽卡单行 name/track/percent/duration。
- **实现**：`.distributions-grid` 仅放 Language/Project 两列（`@container ≥26rem` 切单行）；
  Time of Day 独立整行：`.time-strip` 按精确 `percent` 分段（flex-grow 秒数）+ `.time-legend` 四列；
  删除 `.bar-tick` 刻度与旧 time bar-fill 颜色规则；进度条为整条实心渐变。
- **验证**：`tsc`（扩展 + webview）、ESLint、esbuild 通过；Mocha 25 passing；无头预览两列卡片等高 412px、
  时段卡 157px、页面滚动末端匹配 footer；本机 0.15.2 重载真实宿主截图确认。
- **交付**：PR #43 → develop `b254ff3`；PR #44 → master `daf5aa0`；无 tag/Release。

## [2026-12-20] 排名分布列表重设计（v0.15.1）

- **用户反馈**：百分比不该固定一位小数（会出现 `0.0%`），当前分布列表设计不够好，应参考其他端。
- **参考**：`../ctt-web` 的 `RankedDistributionList.vue` / `useRankedDistribution.ts` / `percent.ts`：
  精度自适应（≥2 位，小正数扩展，尾零裁剪，正值永不 `0.0%`）、条长按最长行缩放、共享渐变与 25/50/75%
  刻度、name/percent/duration 分列、<0.1% 尾部折叠为 `Others` 并在 hover/aria-label 列出全部折叠项、
  有界 viewport + 边缘淡出 + scroll hint + 计数 footer。
- **实现**：`formatPercent` 自适应精度；`buildDistributionBars` 产 `barPercent`/`folded`；`render.ts`
  新行 DOM、`Others` 行 tabindex/title/aria-label、`setupDistributionScrolling` 驱动 mask 与
  `Scroll for more`；CSS 梯度/刻度/固定数值列宽/滚动条；时段柱同样按最长项缩放。
- **验证**：`tsc`（扩展 + webview）、ESLint、esbuild 通过；Mocha `duration`+`render-model`+`view-snapshot`
  25 passing；无头预览（21 语言/16 项目）顶部与滚到底部两态检查；本机安装 0.15.1 重载真实宿主截图确认
  浅色主题下百分比、缩放条、`29 languages · Scroll for more` 与布局。
- **交付**：PR #41 → develop `74a59df`；PR #42 → master `1468a59`；无 tag/Release。

## [2026-12-20] 语言/项目分布取消固定上限（v0.15.0）

- **用户指出**：语言和项目数量没有上限，不能按固定行数/固定卡片设计（截图里尾部被聚合进 `Other`）。
- **改造**：移除 `toViewSnapshot` 的 12 项裁剪与合成 `Other` 聚合；解析器允许语言/项目任意长度并完整
  往返；项目筛选建议不再限 11 项；三个分布卡片改为有界高度（`max-height: 26rem`）内部滚动列表并显示
  可见滚动条，Time of Day 卡片按内容高度。
- **验证**：`tsc`（扩展 + webview）、ESLint、esbuild 通过；Mocha `view-snapshot` + `render-model` 20 passing；
  无头预览 30 语言/40 项目：页面 `scrollHeight` 与 footer 一致，列表内部可滚、卡片高度 389/389/184px；
  本机安装 0.15.0 重载后真实宿主显示完整列表（截图为浅色主题）。
- **交付**：PR #39 → develop `dd83872`；PR #40 → master `32f8163`；无 tag/Release。

## [2026-12-20] 分布卡片被拉伸到最高列表（v0.14.2）

- **用户截图指出**：底部三个分布卡片中，Time of Day 只有 4 行却被拉伸到与 12 行的 Language / Project
  等高，卡片下方出现大片空白。
- **修复**：`.distributions-grid` 加 `align-items: start`，三张卡片按自身内容高度排布。
- **验证**：`tsc`（扩展 + webview）、ESLint、esbuild 通过；无头全页预览（12 行语言/项目 + 4 行时段）
  宽/窄两档确认无拉伸空白、窄宽无横向溢出；VSIX 0.14.2 已本机构建（`verify:vsix` 通过）并安装。
- **交付**：PR #37 → develop `656eb8e`；PR #38 → master `d54775b`；无 tag/Release。

## [2026-12-20] 统计面板隐藏数据表导致底部大段空白滚动（v0.14.1）

- **用户反馈**：统计面板滚到底后还能继续向下滚出整屏空白。
- **根因**：给 screen-reader 数据表直接加 `.visually-hidden`（1px、overflow:hidden）无效——`<table>`
  无视自身固定高度与裁剪，仍按全部行高展开（366 行 ≈ 9900px），撑大文档 scrollHeight。
- **修复**：`render.ts` 的 `appendVisuallyHiddenTable` 改为把 `<table>` 放进 `.visually-hidden` 的
  `<div>` 包装层，由块级容器裁剪；无障碍树内容不变。
- **验证**：无头 Chrome 用 366 天完整快照测得 `scrollHeight` 从 10457px 降到 1374px（footer 底部
  1342px + 32px 内边距）；`tsc`（扩展 + webview）、ESLint、esbuild 通过；本机 VS Code 安装 0.14.1 重载后
  滚到底，footer 即文档末尾、无空白。
- **交付**：fix PR #35 → develop `017b624`；master PR #36 → `7fa865a`；VSIX `0.14.1` 仅本地验收，无 tag/Release。
- **规则修订**：用户指出不能把教训写成单点检查。`AGENTS.md` §5 与 `ui` practices 改为通用纪律——交付前按
  完整用户表面与生命周期列全维度清单（布局/溢出/滚动/控件/窗口/主题/状态/键盘/a11y/刷新持久化/副作用），
  逐项实操留证；发现缺陷先回补清单缺口并审计同类风险，再逐项重验，禁止只修当前症状。

## [2026-12-20] 纠正：开发期不创建 tag / GitHub Release

- **用户指出**：里程碑才 release；开发尚未完成、没有正式发布，不应已经有一堆 release。
- **处置**：删除 GitHub 上提前创建的 5 个 Release 与对应 tag（`v0.11.0`、`v0.12.0`、`v0.13.0`、
  `v0.13.1`、`v0.13.2`）；master 上的产品提交与版本号提交保留；本地 `.omp/release/*/*.vsix`
  仅作本机安装/验收产物，不代表发布。
- **规则**：`AGENTS.md` §6 改为「tag 与 GitHub Release 只在正式发布（计划或用户明确宣布的里程碑）时创建；
  开发期每阶段只做 master 交付 PR + 版本号提交」。后续阶段合并 master 后**不打 tag、不建 Release**。
- **补充（同日用户再述）**：即使将来正式发布，也**不随小修小补立刻发版**——修复/小改动先并入 master 与
  CHANGELOG 累积，到计划/用户宣布的里程碑或发布窗口再统一打 tag、写 Release 说明与产物。已写入 §6。

## [2026-12-20] 小时标签按卡片宽度分级（v0.13.3）

- **用户反馈**：需要考虑不同窗口宽兼容。半宽卡在中等宽度（如编辑器区 ~980px → 卡片容器 ~425px）时 24 个小时标签拥挤。
- **修复**：容器查询分三级——容器 ≥480px 显示全部 24 个；<480px 隔列（00/02/…）；<300px 每隔 4 个（00/04/…）；
  `.week-grid` 保留 `min-width: 22rem` 防止极窄时格子缩成点（触发横向滚动）。
- **验证**：真实本地库数据浅色 420/600/700/800/900/1000/1240 预览逐张看；远端真实 VS Code 1.151.1 安装 0.13.2
  + 新 CSS 实机截图（暗色，容器 ~425px 显示 00/02/…）确认；远端宿主套件 611 passing。
- **交付**：PR #31 → develop `2c34314`；PR #32 → master `f5f9744`（无 tag/Release，按 §6 只随里程碑发布）。

## [2026-12-20] ECharts 图表动效与交互（v0.14.0）

- **用户要求**：统计面板图表静态、只有 “Show data table” 下拉看数据，low；要达到 JetBrains 插件/ctt-web 那种动效与交互。
- **决策**：新增 `echarts@^6.1.0`（仅 webview，按需注册后 esbuild 内联进 `dist/webview/main.js`；生产 547 KB / gzip 186 KB；
  Apache-2.0 + 内含 d3 BSD-3-Clause 许可全文随 `THIRD-PARTY-NOTICES.txt` 入 VSIX 并在 `verify:vsix` 断言）。
  旧 P0 “ECharts 被否决/零运行时依赖”记录在 `techContext.md` 已更新为本次决定及理由。
- **实现**：`chart-model.ts`（纯：颜色解析/混合、连续色阶 0.45 次幂、方形几何、`expandWeekHourCells` 168 格零填充、
  tooltip 文本共享 `escapeHtml`）+ `charts.ts`（4 图 ECharts：年热力/周热力/custom series、30 天/小时柱、tooltip 主题表面、
  悬停阴影、首帧动画、reduced-motion、ResizeObserver 重建）+ `render.ts` 图表宿主与无障碍层 + `theme` 消息
  （`window.onDidChangeActiveColorTheme`）重绘。可见 “Show data table” 删除，换 `.visually-hidden` 完整数据表（含零值）
  与周热力图 168 格 `role=img aria-label`。
- **评审**：logic + standards 两路首轮 CHANGES REQUESTED（零格未展开、空快照未 dispose、同类主题不重绘、许可缺 NOTICE/d3、
  canvas 无障碍回退、依赖决策缺失、死代码）→ 修复后均 APPROVE。
- **验证**：远端真实 VS Code 1.151.1 套件 614 passing；真实数据 420/900/1240 浅/深色静态预览 + 悬停 tooltip 模拟 +
  稀疏种子零格检查 + 远端宿主截图；`package:vsix` + `verify:vsix` 通过（14 entries ≈278 KB）。
- **教训**：稀疏快照先零填充再渲染；canvas 必须有隐藏文本替代；主题切换靠扩展事件而非 body class；第三方许可需含
  间接条目（d3）。

## [2026-12-20] 小时热力图并入两列图表行（v0.13.2）

- **用户反馈**：v0.13.1 把小时热力图拉成满宽后，44px 大方格「这么大也不好看，跟别的图表格格不入」。
- **修复**：`render.ts` 布局改为 Summary → Yearly（通栏）→ Coding Activity (Last 30 Days)（通栏）→
  `charts-grid` 两列 [Weekly Coding Activity by Hour | Average Hourly Coding Duration] → 分布三列。
  小时热力图在半宽卡片里自然落到 ~21px 方格（与年热力图 ~17px 同量级）；小时标签改用容器查询
  `@container (max-width: 420px)`（`.heatmap-scroll` 已是 `container-type: inline-size`）隐藏隔列，
  不再依赖视口宽度（半宽卡在中等窗口就会变窄）。
- **验证**：真实本地库数据浅色 900/1240 预览自审；远端真实 VS Code 1.151.1 宿主套件 **611 passing**；
  master `88fb181` 构建 VSIX（97.21 KB，SHA-256 `7d64ac54…`）并装进本机 VS Code。
- **教训**：图表不是越宽越好；先看它与相邻图表的体量感（JetBrains 插件同类图也是 ~840px 宽卡片、~24px 格）。

## [2026-12-20] 热力图修复：相对色阶 + 小时热力图满宽（v0.13.1）

- **问题（用户验收发现）**：统计面板每周-小时热力图所有格子一个浅色、右侧大块空白。根因：色阶用绝对阈值
  `[300,1800,3600]` 秒，但该图是「每 weekday-hour 平均值」，真实数据峰值仅 ~93 秒 → 全部落在 level 1；
  网格固定 `2rem` 单元格宽导致右侧留白。年热力图也用绝对阈值 `[900,3600,7200]`。
- **修复**：`render-model.ts` 新增 `buildHeatThresholds`（按可见序列最大值四分位）+ `heatLevel`（`!(x>0)`→0，
  覆盖 NaN）；两张热力图都改用相对色阶；小时网格 `repeat(24, minmax(0,1fr))` + `aspect-ratio:1` 满宽方形、
  `<540px` 隔列隐藏小时标签、小时标签行 `aria-hidden`；年热力图 `--year-cell: clamp(0.62rem, calc((100cqw - 14.5rem)/53), 1.16rem)`
  （`.heatmap-scroll` 设 `container-type: inline-size`）在 1240 满宽、900 不溢出。
- **验证**：两路独立评审 APPROVE（可选项已并入：aria、NaN/边界测试、年格子防溢出）；远程已装 VS Code 1.151.1
  跑宿主套件 **611 passing**（5 项新测试）；自审：合成 + 真实本地库数据 420/600/900/1240 浅/深色预览 + 本机 VS Code 实机截图。
- **交付**：`fix/stats-heatmap-scale` → PR #27 → develop `df0e0ee`；master PR #28 → `1a84be3`；tag `v0.13.1` + Release（VSIX 97.05 KB，SHA-256 `b3623090…`）。
- **教训（已写入 `domains/ui/practices.md`）**：数据可视化色阶必须相对数据分布（或按真实量级校准），并拿真实数据量级自审；网格容器必须随卡片宽度铺满。

## [2026-12-20] P10.4 设置面板（对齐 JetBrains 设置页）完成（v0.13.0）

- **产品**：`Open Settings` 改为打开专用设置面板（新 `codeTimeTracker.settings` webview），照搬
  JetBrains `SyncSettingsConfigurable`：Sync（服务器地址 + Test connection、Enable synchronization、
  API key 状态 + 设备 pill + Get an API key、粘贴/Bind/Unbind、Sync interval + Sync now、
  `Last sync / Pending / Last error` 状态行）、Tracking（空闲阈值）、Status bar（周期 + 当前项目）；
  Save/Reset 草稿语义 + Open VS Code Settings 入口。默认服务器 `https://ctt.ahogek.com/ctt-server`、
  API keys 页 `https://ctt.ahogek.com/settings/api-keys`（取自插件生成常量 `SyncWebConfig`）。
- **实现要点**：严格双向协议（state/result/busy；`formRevision` 只在首次 state/成功保存/Reset 递增；
  state 方向不做输入文本限制）；单飞动作 + busy，打开外链/原生设置不受 busy 限制；`probePublicConfig`
  走无 Authorization 的 `GET /api/v1/config/public`；通用 `PanelSurface` 抽到 `webview-surface.ts`；
  bind/unbind 后只对账未脏的 Enable synchronization 复选框；checkbox 用 `color-scheme` 跟随主题。
- **评审**：设计评审 3 轮 + 一致性复审；实现评审两路（逻辑 approve，规范/安全 3 轮：拦下
  `prefers-reduced-motion` 缺失与 bind/unbind 递增 `formRevision` 清空草稿的回归）后全部 APPROVE。
- **验证**：`pnpm run compile`/`compile-tests`/`preflight`/`verify:vsix` 通过；远端宿主套件 **607 passing**
  （558 基线 + 49 新增）；agent 本人远端实机自用验收（隔离 profile/DB + loopback stub）：Test connection
  （生产默认 URL/stub/非法输入）、Save 回读 settings.json、Bind（输入清空 + stub users/me/devices/pull/push）、
  Sync now、Unbind 确认（`sync.enabled:false` + 复选框对账）、Reset 还原、Open VS Code Settings、
  Get an API key 外链确认框显示确切 URL、~430px 窄宽堆叠；宿主日志 `grep -c cttak` = 0。验收记录与截图
  见 `.omp/acceptance/p10-settings-panel/`。
- **交付**：PR #25（→ develop，merge `1c93316`）；PR #26（→ master，rebase `51c602d`/`5b49330`/`78ee9d7`/`d901c58`，
  无 AI 文件）；annotated tag `v0.13.0` + GitHub Release（VSIX 98,946 B，SHA-256 `095dc3a5…`）。worktree/分支已清理。
- **规则沉淀**：`AGENTS.md` §5 新增「UI/交互必须交付前自用」（真实宿主逐个控件实操 + 多宽度截图亲自审阅）；
  ui/practices 增补设置面板条目（formRevision/解析方向/无头预览 500px 钳制与 iframe 方案/原生控件主题）。

## [2026-12-20] P10.3a 统计面板项目筛选完成（v0.12.0）

- **产品**：统计面板顶部新增持久化项目筛选栏（label + 输入框 + 建议列表 + Apply/Clear + 生效标签），
  筛选后所有视图按项目重算；空输入或 Clear 回到全部项目；无效输入在字段旁提示。数据路径复用既有
  `computeStatsViewSnapshot(owner, nowMs, projectName?)`，**不改存储、不改 schema、无新依赖**。
- **实现要点**：协议新增 `filter` 请求与 `snapshot.projectName`（按变体精确键集、三态校验器
  `normalizeProjectFilter` = 字符串/null/undefined）；控制器沿用单飞 + 一次排队重跑与 generation
  丢弃，调用 provider 用 `projectFilter ?? undefined`（未筛选时 RPC 载荷与旧版逐字节一致）；筛选在
  面板关闭时重置、在 webview 重载时保留；DOM 无关的决策（标签文案、建议列表排除 `Other` 聚合且上限
  11、空状态文案）落在 `render-model.ts`；筛选栏挂在持久 chrome（`#data` 之外），刷新不丢未应用的输入。
- **共享常量**：`MAX_PROJECT_NAME_LENGTH` → `src/common/project-name.ts`（webview 与 storage 共用）；
  `OTHER_AGGREGATE_LABEL` 由 `src/stats/view-snapshot.ts` 导出。
- **评审**：设计评审两轮（round 1 提出 4 项阻断：协议键集顺序、render 不可测边界、`Other` 聚合进入
  建议列表、筛选栏在会被替换的 `#data` 内；round 2 APPROVE）；实现评审两路（逻辑 + 标准/可访问性/
  安全）均 APPROVE，修复轮 7 项后复审均 APPROVE；共 18 个变异测试，行为破坏型全部被测试杀死。
- **验证**：`pnpm run compile` / `compile-tests` / `preflight.sh` 通过；远端宿主套件 **558 passing**
  （develop 基线 542 + 16）；真实宿主验收（隔离双项目库）截图见 `.omp/acceptance/p10-stats-filters/`
  （筛选后今日/总计 2h05m/3h15m → 1h15m，Clear 恢复；窄栏排版打磨后 Apply/Clear 同排）。
- **边界**：仍不做设备/IDE 维度筛选与服务端统计读路径（服务端已支持 `DEVICES`/`IDES`，需新增读
  API）；失败筛选加载后标签为空，下一次成功快照自愈；带筛选重载后建议列表为空（可自由输入）。

## [2026-12-20] API Key 跨重启持久化复验通过（解除 P9 唯一产品侧遗留限制）

- **结论**：在 macOS 真实 GUI 会话（登录钥匙串可达）上，绑定后的 API Key **跨 VS Code 重启保留**：重启后扩展自行
  `GET /users/me` → `POST /devices` → `POST /sync/pull` 重新鉴权，状态提示 `Sync status: up to date.`。
  P9 记录里的「隔离 HOME 导致钥匙串不可用」是**验收沙箱限制，不是产品缺陷**。
- **关键环境事实**（复用价值高）：SSH 会话启动的 VS Code 无法访问登录钥匙串
  （`errSecInteractionNotAllowed -25308`）；`launchctl asuser` / `launchctl setenv` 在该机需要 root，
  因此无法给 `open` 启动的实例注入数据库覆盖变量；可行解是**从 GUI 会话内的终端启动宿主**。
- **证据**：`.omp/acceptance/p9-release/keychain-persistence/`（截图 + stub 日志 + 扩展日志）。
- **清理**：桩进程按 PID 停止、`/tmp/ctt-persist` 删除、真实共享库 mtime 未变、密钥经产品 Unbind 命令删除。

## [2026-12-19] P9 打包发布与统计面板体验修复完成（v0.11.0，PR #21 / master PR #22 / tag v0.11.0）

- 用户验收反馈图表拥挤难读：`c6e911d` 重构统计面板（年热力图 7 行周一-first 对齐 + 周/月标签、HTML 柱图固定高度/网格线/不碰撞刻度、周热力图响应式单元、图表与分布分区网格）；`53c56b0` 视觉打磨（主题表面卡片、摘要高亮、月份刻度、渐变柱、药丸分布条、标题网格）；`render-model` 新增 `buildYearCalendar`/`buildDailyAxisLabels`/`buildHourlyAxisLabels` 与 9 项模型测试。
- 打包/发布：`@vscode/vsce` 4.1.1、`package:vsix`/`verify:vsix`、紧凑 `.vscodeignore`、README/CHANGELOG、版本 0.11.0；VSIX 11 entries / 85,659 bytes / release SHA-256 `a65ad9d0f1d7d0698dd57fb365dddb684e961ce354b44dd8c74a5958afb3e437`（由 master `96420c1` 构建）。
- 验证：`preflight.sh`、`pnpm run compile`、渲染模型 9 passing；远端宿主 542 passing × VS Code 1.137.0/1.151.0；安装 VSIX 全链路（编辑会话/状态栏/统计面板/导出/重复导入跳过/绑定同步收敛/Show Sync Status/Copy Diagnostics 无密钥/解绑/关闭落盘）记录在 `.omp/acceptance/p9-release/`。隔离 HOME 下 macOS Keychain 不可用，API Key 不跨重启持久化（环境限制，已记录；SecretStorage 单测覆盖）。
- 评审：布局修复逻辑/UX APPROVE + 标准/安全 APPROVE（视觉打磨复审 APPROVE）；无 blocker。
- 交付：PR #21（develop，merge `0ed67db`）；PR #22（master，rebase `9b28be7`/`811ff14`/`2f339ac`/`96420c1`，无 AI 文件）；annotated tag `v0.11.0` + GitHub Release（附 VSIX）。worktree/branch 已清理。

## [2026-12-19] P8 可观测性、隐私与诊断完成（v0.10.0，PR #19 / master PR #20）

- 落地 `src/common/{logger,diagnostics,redact}.ts`、`src/sync/error-classification.ts`、
  `src/ui/{sync-status-model,observability-commands}.ts`、状态栏 `syncLine`、追踪/同步日志与
  `showSyncStatus`/`copyDiagnostics` 命令 + 菜单项；`public-errors.ts` 新增 `publicMessageForCode`。
- 语义：`createLogger(channel,{buffer,now})` 全部脱敏并写入有界环形缓冲（200×600）；
  `errorLogTag` 仅 code + 安全 traceId；`redactSecrets` 新增完整 URL/标签 ID/裸 UUID 遮蔽并保留独立
  `traceId=<uuid>`；`buildDiagnosticsReport` 允许列表 + 派生公开文案 + 校验时间戳 + 日志尾部 100 行
  + 16k 上限在最终脱敏后执行；`describeSyncStatus` 五态（disabled/unbound/ok/retrying/failed，
  终态共用 `isTerminalSyncError`）与 deviceState；状态栏 `getSyncStatus` 与统计并行、异常降级；
  extension 的 `syncOnce` 包装是手动/后台轮次完成后的唯一刷新点；项目名从追踪日志移除；
  诊断不含 key/prefix/origin/账号/设备/会话 ID 或会话内容。
- 评审：设计（逻辑 + 安全）与实现（逻辑 + 安全）各两轮；发现全部修复并复审 APPROVE。
- 验证：`preflight.sh`、`pnpm run compile/compile-tests` 通过；非宿主 249 passing；远端 Mac 隔离
  profile 真实宿主 **538 passing**；远端 EDH + loopback stub（ok/auth 模式）完成绑定→Show Sync
  Status→Copy Diagnostics（剪贴板核对、无 key/家目录）→状态栏菜单→Show Log→401 失败（日志/诊断含
  `traceId=trace-p8-401`、`SYNC_AUTH_FAILED`）→恢复真实交互验收（`.omp/acceptance/p8-observability/`，
  11 张截图 + 剪贴板报告 + `privacy-audit.md`）。
- 交付：PR #19（→ develop，`f311b10` + `941d745`，merge `4821a1d`）；PR #20（→ master，rebase
  `529cb03` + `40e382f`）。worktree/branch 已清理。

## [2026-12-19] P7 云同步引擎完成（v0.9.0，PR #17 / master PR #18）

- 落地 `src/sync/{types,api,mapper,applier,coordinator,scheduler,wiring}.ts` 与存储扩展
  （`markSyncedIfUnchanged`、`getPullCursor(deviceId, userId?)`、`upsertSyncedSessions` 更新
  `ide_name`/`ide_version`）；新增错误码 `SYNC_REQUEST_REJECTED`（400 归类，终态、固定公开文案）；
  `SyncStateStore.pendingReplay`（user+device 作用域，独占下界）。
- 语义：单飞一轮 = pull-all → push 500/批 → 收敛 pull；游标按**绑定账号**写入 `sync_cursor.user_id`
  并过滤读取，逐页持久化，账号切换后首轮从 0 + `overwrite=true` 后清 `cursorResetPending`；
  每次 pull 带 `replayFromChangeId=position`（独占下界），旧服务端 400 降级 plain 并按 URL 暂停
  60 分钟；`pendingReplay` 解决 push 输掉（`KEEP_EXISTING` 不写 change log）后的收敛；applier 按
  `change.deleted` 路由（快照权威）、页内 view/flush 顺序、clean 墓碑重复 DELETE 计 applied 不写
  marker、upsert 冲突 skipped 重读归因；`markSyncedIfUnchanged` 守卫并发本地编辑；scheduler 5 分钟
  默认/0 关闭、`retryAfterMs`/指数退避、终态停止、generation 防重入、dispose 不等待网络；手动
  Sync Now 命令 + 状态栏菜单项；`wiring.ts` 绑定/配置/项目变化触发。
- 评审：设计 + 实现各两轮逻辑/安全独立评审；blocker（pendingReplay off-by-one 独占下界）、
  major（push 并发编辑被清 dirty、push-loses 不收敛、400 毒化批次、applier UPSERT→DELETE 顺序、
  gate-busy 误判、scheduler 竞态等）全部修复并复审 APPROVE。
- 验证：`pnpm run compile`、`scripts/preflight.sh` 通过；非宿主单测 188 passing；远端 Mac 隔离
  profile 真实宿主 **469 passing**；远端 Extension Development Host + loopback 桩 ctt-server 完成
  绑定→自动同步（pull/push/converge）→Sync Now 命令→状态栏菜单 Sync Now 真实交互验收
  （`.omp/acceptance/p7-sync-engine/`，6 张截图 + stub 日志 + DB 状态）。
- 交付：PR #17（→ develop，`9932d11` + `b799d46`，merge `0554d8d`）；PR #18（→ master，rebase
  `d706746` + `54a1279`）。worktree/branch 已清理。

## [2026-12-19] P6 同步基础设施完成（v0.8.0，PR #15 / #16）

- 落地 `src/sync/{http,api,device,state,binding}.ts`、`src/ui/sync-commands.ts`；命令 `Bind API Key`、
  `Test Sync Connection`、`Unbind API Key`；新增错误码 `SYNC_INVALID_KEY` / `SYNC_DEVICE_CONFLICT` /
  `SYNC_NOT_BOUND` / `SYNC_PROXY_UNSUPPORTED` / `SYNC_RECOVERY_REQUIRED` 与固定公开文案。
- 语义：API key 只进 `context.secrets`，全局状态仅存非秘密元数据与绑定日志；一次尝试包含请求与正文
  读取（10s 超时 + AbortController、1 MiB 上限、`readText(maxBytes)` 契约）；`retryAfter` 只接受严格
  ISO-8601 且校验日历字段；origin/proxy 每次请求前 fail-closed；`pendingBinding` 崩溃恢复覆盖三阶段；
  同源账号切换在 `switchAccount` 前暂存、后仅清日志；损坏日志时的 unbind 清候选 owner 并强制
  `cursorResetPending`（唯一逃生通道，自动路径仍 fail-closed）；启动恢复后刷新状态栏并给
  `TrackingController` 传 ownerProvider。
- 评审：两轮逻辑 + 安全独立评审；round-1 的 8 项 + round-2 的 3 项（major/minor）均修复并复审。
- 验证：`pnpm run compile`、`scripts/preflight.sh` 通过；P6 单测 47 passing；远端 Mac 隔离 profile
  真实宿主套件 **387 passing**；远端 Extension Development Host + loopback 桩 ctt-server 完成
  绑定/测试连接/解绑真实交互验收（`.omp/acceptance/p6-sync-infrastructure/`，5 张截图）。
- 交付：PR #15（→ develop，`80c2edb`…`9797f15` + merge `802a5b3`）；PR #16（→ master，`9eda075`）。

## 归档

- 2026-09-14 至 2026-09-21 条目 → [`archives/2026-12-18-active-context-2026-09.md`](archives/2026-12-18-active-context-2026-09.md)
- 2026-12-19 P3–P5 与早期条目 → [`archives/2026-12-19-active-context-p3-p5.md`](archives/2026-12-19-active-context-p3-p5.md)
- 2026-12-18 P0–P2 已完成条目 → [`archives/2026-12-19-active-context-p0-p2.md`](archives/2026-12-19-active-context-p0-p2.md)
- 2026-09-15 知识库升级 → [`archives/2026-09-15-knowledge-base-upgrade.md`](archives/2026-09-15-knowledge-base-upgrade.md)
- 第一至五轮进度 → [`archives/2026-09-17-progress-rounds-1-5.md`](archives/2026-09-17-progress-rounds-1-5.md)

---

## 待办线索

- **下一步**：P10.3a 已交付；P10 其他候选见主计划（Remote 归属需等 `../code-time-tracker` 的数据库引导契约、词表自动更新需等 ctt-server 公告端点、备份增强、国际化均待评估）；两份需求报告在 `.omp/requirements/` 待用户转达。
- **P8 边界**：同步状态未进统计 Webview 面板（tooltip/菜单/命令/诊断覆盖）；日志缓冲仅在内存；
  后台同步失败按设计不弹 toast；状态栏 tooltip 悬停未做交互式验收（由单测覆盖）。
- **P0/P1 遗留观察项**：代理支持在 P6 决策（明确支持或报错，不静默绕过）；`DEVICE_001` 需求待服务端能力；
  共享 SQLite 下其他客户端 `clearCursor` 会删掉本端游标行，依赖 replay 重新投递（旧无 replay 服务端受
  服务端 watermark 限制，已记录在 `sync-client` practices 与设计 risk）。
- **P7 残留观察**：多页 `hasMore`/replay 400/设备自愈/429/账号切换/push-loses 由单测与 loopback 覆盖，
  未做交互式真机；scheduler 退避在内存中（重启重置）；`pendingReplay` 在 VS Code globalState（无 schema 变更）。
- **P9 观察项**：macOS Keychain 持久化已于 2026-12-20 在真实 GUI 会话复验通过（`.omp/acceptance/p9-release/keychain-persistence/`）；仍未实机验证的是 Linux/Windows；VSIX 未签名；Marketplace/Open VSX 发布需用户发布凭据（均已在兼容性记录声明）。
- **技能索引**：任何时候新增/删除技能后，按 §7 重跑校验命令。
