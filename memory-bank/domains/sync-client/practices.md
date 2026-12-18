# sync-client — practices

> 来源：`../ctt-server` 源码 + `../code-time-tracker` 的 `SyncCoordinator` / `SyncSessionApplier` / `SYNC-CORE-DESIGN.md`
> 最后确认：2026-12-18 ｜ 适用范围：同步循环与状态机的具体做法 ｜ 状态：**已核实**

## 同步循环（一轮）

```
1. pull  ← 用本地持久化的游标
   └─ 按 changeId 升序应用 changes[]
   └─ 持久化响应里的 nextCursor
   └─ hasMore === true 时重复步骤 1
   └─ 记录本步结束时的游标 C（步骤 3 要从它开始）
2. push  ← 本地所有 dirty 会话（分批）
   └─ 成功则清除这些会话的 dirty 标记
   └─ **不推进 pull 游标**（push 响应的 nextCursor 只记日志，不进游标）
3. pull  ← 用**步骤 1 结束时的游标 C** 再拉一次，收敛到服务端权威状态
```

**步骤 3 不能省**：它让本设备看到服务端对自己推送的**裁决结果** —— 尤其是竞争失败时服务端
采纳的版本。`KEEP_EXISTING` 不写 change-log，所以服务端对这个会话的裁决**只能**从这条
change 里读到。

**步骤 3 必须用 C，不能用 push 响应的 nextCursor**（红线）：

- 服务端 push 响应返回的是「该用户当前的**最大** changeId」（`SyncPushService` →
  `findMaxChangeIdForUser`），也就是**本次 push 产生的 change 之后**的位置
- 从它开始拉，会**恰好跳过**本次 push 写下的那些 change 行 —— 包括服务端否决你推送时写下的
  裁决结果。客户端于是保留陈旧本地状态，**永不收敛**
- 参考实现正是为此拒绝使用 push 游标（`SYNC-CORE-DESIGN.md` 决策 #1：
  「pull 游标只由 pull 响应推进，push 不推进 …… 若用作 pull 起点会跳过本机自己的 change」）

**游标推进的唯一来源是 pull 响应**。push 响应里的 `nextCursor` 只值得记进日志。

**重入保护**：手动触发与定时触发可能重叠。用原子标志防重入（参考实现用 CAS 锁），
两个同步循环并发会互相覆盖游标。

## 应用拉取结果（五种结局）

参考实现 `SyncSessionApplier` 的分支，本仓库应保持等价语义：

| 本地状态 | 服务端变更 | 动作 |
|---|---|---|
| 无该 `sessionUuid` | `UPSERT` | 创建 |
| 有、本地**干净** | `UPSERT` | 覆盖 |
| 有、本地 **dirty** | `UPSERT` | **跳过**（本地未推送的编辑优先，下次 push 由 LWW 裁决） |
| 有、本地干净 | `DELETE` | 软删除（保留行作为墓碑） |
| 有、本地 dirty | `DELETE` | **保留本地**（同上理由） |
| 任意 | `sessionUuid` 为 null | 跳过（服务端物理删除的降级路径） |

**墓碑**：不要物理删除行 —— 删掉后服务端再次投递该 `sessionUuid` 会重新创建，
出现「删了又回来」的循环。

## 推送载荷（8 个基础字段 + 2 个可选会话级 IDE 字段）

```
sessionUuid      string(uuid)  客户端生成，每用户唯一
projectName      string        非空
language         string        非空 —— 原样发送，禁止本地归一化
startTime        string(ISO)   UTC，带 Z
endTime          string(ISO)   UTC，带 Z
clientModifiedAt string(ISO)   LWW 输入
clientVersion    number        ≥0，每次本地修改递增
deleted          boolean       软删除标记
ideName          string?       可选，会话级 IDE 名（≤100；缺失时服务端回退设备注册信息）
ideVersion       string?       可选，会话级 IDE 版本（≤50）
```

**`language` 的客户端义务（红线）**：发送 `document.languageId` 的**原始值**（如 `typescript`）。

- ❌ **不做大小写转换、不做命名美化**（不要发 `TypeScript`）
- ❌ **不自建映射表**，不查本地词表
- ✅ 归一化**由服务端承担**（`LanguageVocabulary`，GitHub Linguist 规范名）

**服务端真实算法的对照**（已跑通源码验证，v0.74.2）——看清楚为什么本地什么都不用做：

| 送进去 | 服务端归一为 |
|---|---|
| `typescript` / `TypeScript` / `TYPESCRIPT` | `TypeScript` |
| `java` / `JAVA` | `Java` |
| `kotlin` / `Kotlin` / `KOTLIN` | `Kotlin` |
| **`ignore`（VS Code 语言）与 `GitIgnore file`（JetBrains 文件类型）** | 都 → `Ignore List` |
| `shellscript` | `Shell` |
| `textmate` / `ARCHIVE` | `Other`（已知非语言） |

大小写与首尾空白**都不敏感**（`strip().toLowerCase()`）。**这就是 JetBrains 与 VS Code
两套命名被合并的方式**——若本地也做一遍，只会与服务端的结果打架。

**未识别的值不会被丢弃**：服务端**原样保留**并标 `recognized=false` + 记 WARN 日志等待分类，
不会并进 `Other`。所以本地送出不认识的 `languageId` 是**安全的**——那正是新语言被发现的途径。

**归一化发生在读取时**，不是写入时（`StatsCalculator.languageDistribution` 查询期调用）——
这正是历史数据无需回填的原因。

**不要发送**：时长/秒数、设备名、时区、偏移 —— 服务端自行推导或从注册信息取。
**会话级 `ideName`/`ideVersion` 是可选字段**：当前服务端已支持（`SyncSessionDto` / `SyncChangeDto`），
由产生该会话的 IDE 填写；旧客户端不发送时服务端回退 `origin_device_id` 的设备注册信息。

**时间格式**：UTC ISO-8601 带 `Z`（服务端 `docs/time-strategy.md` 的强制约定）。
本地时间字符串会被解析成错误时刻，进而毒化 LWW 与统计分桶。

## 游标持久化

- 键：`(installationId, deviceId)`，与插件的 `(UserManager.getUserId(), deviceId)` 一致；
  **读取/清理按 `device_id`**（与 `SyncCursorRepository` 一致），避免同设备多行导致读错
- 值：`lastPulledChangeId`，**单调递增**（`MAX` upsert）
- 写入时机：**每次成功应用一页之后**（不是整轮结束后）—— 中断时才能从断点续拉
- 账号切换：事务内清空该 `device_id` 的游标行 + `globalState` 记 `cursorResetPending`；
  首次 pull 从 0 开始并**覆盖**写入（不能 `MAX` 合并，防插件并发复活旧游标）
- 附带记录（便于排障）：`lastPushAt`、`lastSyncAt`、`lastError`

## 设备注册

```
POST /api/v1/devices
{
  deviceId:   <app_user.user_id，安装级 UUID；同一安装的多个 IDE 共享>
  deviceName: <os.hostname()，≤255；只发给用户配置的服务器，不写日志/记忆>
  platform:   "macOS" | "Windows" | "Linux"      (≤50 字符；由 process.platform 映射)
  ideName:    "VSCode"                            (≤100 字符)
  ideVersion: <VS Code 版本，来自 vscode.version> (≤50)
  appVersion: <本扩展版本，来自 packageJSON.version> (≤50)
}
```

- 服务端 upsert；**同一用户重注册同一 `deviceId` 会清除 `revokedAt`**（P7 自愈路径）
- **`409 DEVICE_001` 不是可恢复的吊销**：设备已归他人时，`DELETE /devices/{id}` 也只撤销不删除，
  重新注册仍返回 409；终止并提示用户，不做本地状态重置、不重试
- 触发时机：首次绑定、启动时若本地无注册记录、收到 `404 COMMON_002` 后
- `deviceId` 是**安装级**标识（当前服务端 `SyncSessionDto` 注释：同机多个 IDE 共享同一个 device id；
  参考插件的 `app_user.user_id` 也是共享安装身份）；不要为每个 IDE 随机生成不同 ID。
  会话级 IDE 归因由可选 `ideName`/`ideVersion` 表达；设备注册的 `ideName`/`ideVersion` 是旧会话
  与设备列表的回退信息，详见 `../server-api` P8。

## 账号隔离与本地删除（P0.7 已决）

- 绑定后的统计/会话查询统一使用 `(owner_user_id = ? OR owner_user_id IS NULL)`；未绑定不过滤。
  本地写入（新会话、push 成功标记、pull upsert）都盖当前 `serverUserId`；未绑定插入留 NULL。
- dirty/push 查询附加 `(owner_user_id IS NULL OR owner_user_id = ?)`，绝不把盖了其他账号的行推给新账号。
- 账号切换（仅在服务端未来支持转移时启用）：一个 `BEGIN IMMEDIATE` 事务内
  ① 把 NULL owner 行归给旧账号；② 把该账号 dirty 行标记已同步并盖章旧 owner；
  ③ 按 `device_id` 删除游标行；提交后再持久化新 `serverUserId` 与统计 owner。
- 解绑：清除 `context.secrets` 的 Key 与 `keyPrefix`、停止同步、统计回到全量；保留 `serverUserId`
  供下次判断是否切换；不清游标/数据。
- **v1 不做本地删除**：push 恒 `deleted=false`；pull `DELETE` 只软删本地干净行，dirty 行保留。
  未来若支持本地墓碑需单独评审。

## P6 同步基础设施已落地（2026-12-19，v0.8.0）

- 模块边界（`src/sync/`）：`http.ts`（唯一网络边界，`SyncFetchResponse.readText(maxBytes)` 有界读）、
  `api.ts`（`/api/v1/users/me`、`/api/v1/devices`）、`device.ts`（元数据 + `withDeviceRecovery`）、
  `state.ts`（非秘密全局状态 + `pendingBinding` 日志）、`binding.ts`（绑定/解绑/状态/门控）。
- 一次尝试 = 请求 + 正文读取：共用同一 10s 超时与 `AbortController`；正文硬上限 1 MiB；
  `retryAfter` 正文只接受 ISO-8601；`Retry-After` 头（整数秒）优先，超 60s 立即 `SYNC_RATE_LIMITED`。
- 错误码细化：`SYNC_INVALID_KEY` / `SYNC_NOT_BOUND` / `SYNC_PROXY_UNSUPPORTED` /
  `SYNC_RECOVERY_REQUIRED` / `SYNC_DEVICE_CONFLICT`；公开文案在 `src/ui/public-errors.ts` 固定表。
- 绑定门控：独占 gate 防止并发；`pendingBinding` 日志先写于任何变更；候选 owner
  （`serverUserId`/`serverUserIdOrigin`）在 `switchAccount` 提交**之后**才写；回滚失败保留日志并
  上报原始错误；解绑遇到损坏日志时先完成清理再清日志（唯一逃生通道，自动路径仍 fail-closed）。
- 设备自愈：只有 `withDeviceRecovery` 识别 `404 COMMON_002` 并重注册同一 `deviceId` 后重试一次。
- P7 直接复用 `createSyncApi` / `withDeviceRecovery` / state 的 `cursorResetPending` 与 owner 回调。

## P7 云同步引擎已落地（2026-12-19，v0.9.0）

- 模块边界（`src/sync/`）：`types.ts`（线协议类型）、`api.ts`（pull/push + 严格解析）、
  `mapper.ts`（本地墙钟 ↔ UTC instant 严格映射 + 推送载荷全字段原始长度边界校验）、`applier.ts`
  （五种结局 + 页内 view/flush 顺序 + `dirtySkippedChangeIds`）、`coordinator.ts`（单飞一轮）、
  `scheduler.ts`（定时/退避/终态停止/generation）、`wiring.ts`（绑定/配置/项目触发，无 vscode 依赖）。
- 游标：`setPullCursor(ownerUserId, deviceId, ...)` 写入**绑定账号**（与插件参考一致）；读取用
  `getPullCursor(deviceId, userId)` 过滤；账号切换首轮从 0 开始并 `overwrite=true`（按 device_id 删除
  行后插入），成功后才清 `cursorResetPending`。共享库里其他客户端 `clearCursor` 仍可能删行，依赖
  replay 重新投递；旧无 replay 服务端受其 watermark 限制。
- **replayFromChangeId 是独占下界**（`changeId > min(replay, watermark)`）：普通 pull 传已最后应用的
  `position`；`pendingReplay` 记录 `max(0, minSkipped - 1)`；重放某条变更 N 必须传 N-1。
- **push-loses 收敛**：`KEEP_EXISTING` 不写 change log，故 apply 因本地 dirty 跳过变更时写入
  `pendingReplay {userId, deviceId, fromChangeId}`（`SyncStateStore`，按 user+device 作用域），后续
  pull pass 从该下界重读并在无 dirty skip 的 pass 结束后清除；`markSyncedIfUnchanged`（sync_version +
  last_modified 守卫）防止在途本地编辑被误清新。
- `SyncChangeDto.deleted` 是**当前快照**软删标志（`SyncPullService.toChangeDtos`），applier 按它路由；
  clean 墓碑再次收到 DELETE 计 applied 不写 marker；`op` 仅历史操作。
- 400（pull/push）→ `SYNC_REQUEST_REJECTED`（终态、固定公开文案）；401/403 终态；`403 AUTH_004` 与
  429 由 HTTP 层退避。scheduler 终态：`SYNC_REQUEST_REJECTED`/`SYNC_AUTH_FAILED`/`SYNC_DEVICE_CONFLICT`/
  `SYNC_DEVICE_REVOKED`/`SYNC_NOT_BOUND`/`SYNC_INVALID_KEY`/`SYNC_PROXY_UNSUPPORTED`/
  `SYNC_RECOVERY_REQUIRED`/`SYNC_NOT_CONFIGURED`。
- 调度：默认 5 分钟（0 关闭）、`retryAfterMs` 优先否则指数退避（cap = max(interval, 60min)）、
  generation 防重入、manual 重置终态并重排、`dispose()` 不等待网络；`deactivate` 只 dispose。
- 命令：`code-time-tracker-vscode.syncNow` + 状态栏菜单 `Sync Now`（Import Data 之后）；绑定成功触发
  `reschedule()+triggerNow('bind')`；配置变化触发 settings；活动项目变化触发 project。
- 验证（2026-12-19）：非宿主 188 passing；远端 Mac 真实宿主 469 passing；真机验收
  `.omp/acceptance/p7-sync-engine/acceptance.md`；ctt-server 源码按 2026-12-19 核对。

## 定时与手动同步

- 定时：`setInterval` 并保存 handle，随扩展停用 `clearInterval`（`systemPatterns.md`）
- 手动：命令面板命令 + 状态栏/通知反馈
- **关窗时**：VS Code 的停用是「快速返回」语义 —— 落盘本地状态后立即返回，网络同步不可依赖
- 间隔可配置（`contributes.configuration`），`0` = 关闭

## 测试配方

1. push → pull 增量 → 再 pull 返回空且游标不变（幂等）
2. 同一会话推两次不同版本 → 只有一行，且是胜者的字段
3. 推一个服务端从未有过的删除 → 无操作，无 change log 条目
4. 分页：把小批量值调下，推超过一页的数据，按 `hasMore` 拉干；断言无重复、`changeId` 升序、
   最终游标等于 push 游标
5. 设备边界：他人/已吊销设备 → 两个端点都 `404 COMMON_002`
6. 本地 dirty 不被拉取覆盖（P3）
7. 账号切换后游标被清空、不跨账号串数据

参考实现在 `../code-time-tracker` 有 4 个双设备收敛场景测试（创建/编辑/删除/并发 LWW），
可作用例设计的参照。
