# server-api — practices

> 来源：`../ctt-server` 源码 + `docs/time-strategy.md` + `docs/api-governance.md`
> 最后确认：2026-12-18 ｜ 适用范围：具体调用做法与参数易错点 ｜ 状态：**已核实**

## HTTP 客户端的形状（待实现时对齐）

唯一的 HTTP 边界集中在一个模块里，业务代码不直接 `fetch`：

- 一处注入 `Authorization: Bearer <rawKey>`
- 一处统一解析信封（`$.code` 与 `$.data.code` 双路径，P2）
- 一处把错误码映射为面向用户的消息
- 一处实现退避（读 `Retry-After` 头 → `retryAfter` 体）

分散的 `fetch` 会让「错误码映射」出现 N 份，很快就互相不一致。

## 错误信封与退避（P0 已决）

- 两种错误体形状都要解析：控制器/全局异常是**扁平** `$.code/.message/.traceId/.retryAfter`；
  认证过滤器与 JWT 入口是 `RestApiResponse.error(...)` 的 `$.data.*`。`traceId` 从两处读，
  过滤器 429 可能没有 traceId，只有 `Retry-After` 头。
- `429`：分类先看 HTTP 状态（code 可能是 `RATE_LIMIT_001` 或 `COMMON_002`）；等待顺序
  `Retry-After` 头（delta 秒）→ 体 `retryAfter`（ISO-8601）→ 有界指数退避；最多 2 次自动重试，
  requested delay > 60 s 直接失败。
- `401/403`：认证/权限终态不重试；例外 `403 AUTH_004`（账号锁定）带 `Retry-After`/`retryAfter`，按信号重试。
- `404 COMMON_002`：只有同步 pull/push 可视为设备吊销；重注册**同一 `deviceId`**、重试当前操作一次，
  再失败按配置错误处理。其他端点的 404 也可能是 `COMMON_002`（未知路由），不得进入注册循环。
- `fetch` 用 `redirect: 'error'` 避免 `Authorization` 跨重定向转发；`http.proxy` 未配置支持前必须显式报错，
  不能静默绕过（P6 决策点）。
- 服务器 `keyPrefix` 为 `cttak_` + 8 个 URL-safe Base64 字符（14 字符，可能含 `_`/`-`），
  与客户端展示前缀 12 字符不同，不要混用。

## 直接验证服务端行为（写 UI 之前）

```bash
# 统一入口：BASE 含 servlet context path
BASE=http://localhost:8080/ctt-server

# 账号信息（确认 Key 属于哪个账号）
curl -s "$BASE/api/v1/users/me" -H "Authorization: Bearer $KEY"

# 统计：注意时区参数是分钟数，不是时区名
curl -s "$BASE/api/v1/stats/summary?timezoneOffset=480" -H "Authorization: Bearer $KEY"

# 分布：type 必填，且**大写**
curl -s "$BASE/api/v1/stats/distribution?type=LANGUAGES&timezoneOffset=480" -H "Authorization: Bearer $KEY"

# 看完整错误形状
curl -s -i "$BASE/api/v1/stats/summary?timezoneOffset=9999" -H "Authorization: Bearer $KEY"
```

**先跑 curl 再写 UI 代码**：字段名、可空性、错误形状在真实响应里一眼可见，
比读文档靠谱（文档已多处漂移）。响应里**看不到**的字段就是 `null`（P3）。

## 参数易错点

| 参数 | 正确 | 错误 |
|---|---|---|
| 时区 | `timezoneOffset=480`（分钟，UTC 以东为正） | `zone=Asia/Shanghai`、`timezone=+08:00` |
| 分布类型 | `type=LANGUAGES`（大写） | `type=languages`（枚举绑定区分大小写） |
| 设备过滤 | `deviceId=<uuid>` **或** `ideName=VSCode` | 两个都传 → `400 COMMON_003` |
| 日期范围 | `start=2026-01-01&end=2026-12-31`（含两端） | 传时间戳 |
| 分页（recent） | `limit=20`（1..100） | 传 offset / page |

## 展示统计数字

- **不要**在本地重算服务端已给的聚合值 —— 两份实现必然漂移（P7）
- 需要本地即时反馈时，显式标注来源（「本地近似」vs「服务端」），必要时加刷新入口
- accumulate 维度的百分比要基于**该维度的总和**算，不是基于 `summary.total`；
  否则各项占比之和 ≠ 100% 会让用户以为数据坏了
- 时长单位统一：服务端返回**秒**（整数）。展示层负责格式化，不要在中间层换算

## 设备与 IDE 归因

- 注册设备时 `ideName` 填 `VSCode`（服务端 `ClientHeaderConstants` 的预期取值示例）；
  同一安装的多个 IDE 共享安装级 `deviceId`，不要每个 IDE 随机生成新 ID。
- 上报会话时填写可选的会话级 `ideName`/`ideVersion`；服务端优先使用会话值，旧记录/旧客户端
  缺失时回退设备注册信息（P8）。
- 展示 IDE 维度时，措辞用「设备」或加说明，不要把回退设备维度宣称为精确的每会话 IDE 归属

## 附：请求头（可选，非契约）

`X-Device-ID` / `X-Platform` / `X-IDE-Name` / `X-IDE-Version` / `X-App-Version` 会被服务端
解析进日志上下文（MDC），**不参与设备绑定或统计归因**。发送它们有利于排障关联，
但**不是**必需的，也不要期望它们影响任何业务结果。
