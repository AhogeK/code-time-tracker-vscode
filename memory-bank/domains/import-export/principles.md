# import-export — principles

> 来源：P5 设计与实现 + 三路两轮独立评审（逻辑/标准/安全）
> 最后确认：2026-12-19 ｜ 适用范围：导入导出格式、限制、路径安全、事务与 UI 行为 ｜ 状态：**已核实**

## X1. 兼容格式与严格校验

- 导出使用插件 `exportVersion: "1.0"`：根对象只允许 `exportVersion`、`exportTime`、`totalSessions`、
  `sessions`；会话只允许 `sessionUuid`/`userId`/`projectName`/`language`/`platform`/`ideName`/`ideVersion`/
  `startTime`/`endTime`/`lastModified`，拒绝原型键与未知字段。
- 所有时间按本地墙钟 `YYYY-MM-DDTHH:MM:SS` 解析与输出，4 位年份零填充；`endTime > startTime`、
  `totalSessions === sessions.length`、UUID 形状、文本长度上限和合法日历日期全部校验后才写库。
- 导入保持原生 `language` 与 `userId`（兼容 legacy 文本），不归一化语言；其他字段按插件语义写入，
  `owner_user_id` 置 `NULL`（未绑定）并保持 `is_synced = 0`，以便后续同步上传。
- 导出行只包含会话字段，绝不输出 API key、日志、owner/sync 内部状态或任意本机路径。

## X2. 上限、worker 与公开错误

- 双向统一默认上限：**20 MiB / 50,000 会话**（`MAX_TRANSFER_FILE_BYTES` / `MAX_TRANSFER_SESSIONS`）；
  导出查询先取 `maxSessions + 1`，超限即拒绝，保证生成的文件可被同上限导入。
- 大文件读取、UTF-8 解码、JSON 解析/序列化在独立的 `dist/data-transfer-worker.js` 中执行，设置
  worker 堆上限与超时；超时、异常退出、OOM、畸形响应全部 fail-closed。
- 主进程只接受白名单成功响应并重新校验导入载荷；worker 失败消息经过固定文案白名单，不把原始
  `error.message`、路径或文件内容带入 UI/日志。
- UI 错误只显示固定英文文案；导入/导出成功通知固定格式包含数量（导入含 imported/skipped/failed）。

## X3. 导出目标与原子性

- 导出目标必须是绝对路径且父目录存在、是目录；拒绝以 `/` 或 `\` 结尾的路径和非法 basename。
- 写入前解析父目录真实路径（内核语义 `realpathSync.native`，不提前折叠 symlink 后的 `..`），
  拒绝活动库、默认共享库及其 `-journal`/`-wal`/`-shm` 的等价比对（大小写不敏感于 macOS/Windows）
  和同 inode 的硬链接/符号链接目标。
- 先写同目录独占模式 `0o600` 的随机临时文件（`flag: 'wx'`），在创建临时文件前和 rename 前再次
  校验父目录 realpath/dev/ino 与保护目标未变；失败清理临时文件，不破坏已有目标文件。
- 导出不修改数据库；只读查询失败时保留原目标文件。

## X4. 导入事务与去重

- 导入在写入前完成整文件解析/校验/上限检查；任何无效记录整批拒绝，不部分写入。
- 数据库写入按 1,000 行事务分块；每块先查候选 UUID（`lower(session_uuid) IN (...)`）并以大小写
  不敏感比较去重，已存在行（含软删行）计入 `skipped`，绝不覆盖既有行/UUID 原文本。
- 导入前先 `client.initialize()`；块内插入使用唯一索引并保留原 UUID 字符串；返回总数/导入/跳过/失败。
- 命令入口导入/导出均为单飞；导入完成或部分导入失败后刷新状态栏与已打开统计面板。

## X5. 命令入口与可访问性

- 命令 ID `code-time-tracker-vscode.exportData` / `.importData` 与 `package.json` 顺序一致，
  同时出现在状态栏菜单的静态 action 中；未知菜单 id 忽略。
- 导出范围 QuickPick：`All sessions` 或 `Date range (inclusive)…`；日期输入固定提示
  `Start date (YYYY-MM-DD)` / `End date (YYYY-MM-DD, inclusive)`，结束日期默认预填开始日期，
  非法/逆序范围返回固定提示且不打开保存框。
- 取消对话框/输入不会产生导出文件、提示或数据库写入；真实宿主验收需按 yabai 规则确认窗口浮动/尺寸。
