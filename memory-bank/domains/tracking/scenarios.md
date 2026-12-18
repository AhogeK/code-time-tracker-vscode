# tracking — scenarios

> 来源：P2 实现与两轮评审修复（`src/tracking/**`、`src/test/{tracker,controller}.test.ts`）
> 最后确认：2026-12-18 ｜ 适用范围：追踪层故障诊断 ｜ 状态：**已核实**

触发 → 判断 → 动作。

## 没记录 / 少记录

| 触发 | 判断 | 动作 |
|---|---|---|
| 编辑后数据库没有行 | 窗口不聚焦，或编辑的不是活动编辑器文档（后台改动/自动保存） | 确认门控；这是设计行为，不是 bug |
| 文档是 untitled / 虚拟 / 只读 | `scheme !== 'file'`、`isUntitled`、或 `fs.access(W_OK)` 失败 | 预期忽略；只读文件需放开权限后重新编辑 |
| 会话只持续不到 1 秒 | 秒精度下 start/end 同秒 → 退化被丢弃 | 预期；存储层同样拒绝 `end <= start` |
| 远端/虚拟工作区完全没有行 | `scheme !== 'file'`；启动时 debug 日志会记一次 scheme | 预期不追踪；不打印路径 |
| 刚改的文件被当成只读（2 s 内） | 旧版本把 `ENOENT` 负缓存 | 已修复：`ENOENT` 不写缓存；其余仍缓存 2 s |
| 日志出现 "Dropped a coding session ... permanent storage error" | 该会话行被 `SESSION_CONFLICT`/`CONFIG_INVALID` 拒绝（如他人账号、墓碑行、异安装 id） | 会话已丢弃不重试；排查 owner/安装 id 与账号绑定状态 |
| 日志出现 "Could not persist ... retrying later" | 瞬时失败（`DATABASE_LOCKED`/`DATABASE_ERROR`/`UNKNOWN`） | 恢复后会重试；锁库时长以 checkpoint 间隔为界 |

## 多记录 / 重复行

| 触发 | 判断 | 动作 |
|---|---|---|
| 同一会话出现两行 | 不应发生：checkpoint 与最终写入共用 `sessionUuid`，存储层按 UUID 更新 | 检查调用方是否生成了新 UUID 而非复用会话 UUID |
| 语言或项目切换产生两条会话 | 设计行为：旧会话收口于 `min(at, lastActivity+threshold)`，新会话从 `at` 开始 | 预期；若 gap 大则旧会话止于阈值且空档不计 |
| 空闲后回来出现空档被计入 | 检查是否走了 `recordActivity` 的空档分支（`at - lastActivity >= threshold`） | 该分支以 `lastActivity+threshold` 收口；不应把 `at` 当旧会话结束 |
| 失焦后又被计入时间 | 失焦收口于 `min(now, lastActivity+threshold)`；重新活动开新会话 | 若失焦事件未处理，检查 `onDidChangeWindowState` 监听是否注册 |

## 生命周期与测试

| 触发 | 判断 | 动作 |
|---|---|---|
| 停用/窗口关闭后仍有写入 | `dispose()` 已幂等并清空监听/定时器；`deactivate()` 四秒预算内收口 | 若仍有写，检查是否绕开 controller 直接调 tracker/storage |
| 自动化测试写到真实共享库 | `ExtensionMode.Test` 且无 `CTT_TEST_DATABASE_PATH` 或路径规范化后等于当前共享库 | 预期不创建 client；必须由 `isTrackingActive() === false` 与 `selectedDatabasePath() === undefined` 断言 |
| 锁库时一整轮重试很久 | 旧行为逐条尝试全部队列 | 已修复：遇 `DATABASE_LOCKED` 提前结束本轮并保持队列顺序；空闲 tick 合并 |
| 硬崩溃丢了最长 30 s 尾部 | checkpoint 间隔 30 s；崩溃只丢最后一个 checkpoint 之后的尾部 | 文档化上界，不声称"零丢失" |

## 与插件的口径差

- VS Code 没有窗口级鼠标事件；选区变化（光标移动/滚动）作为鼠标/滚轮活动的近似。
- 插件在空闲时以 `lastActivity + threshold` 收口；本实现失焦/flush 用 `min(now, lastActivity+threshold)`，
  不会比插件多计空闲（不给出全阈值宽限）。
- 插件按真实输入计数；本实现按"聚焦窗口内的活动编辑器文档"近似，后台自动变化不计。
