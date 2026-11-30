# MCP 工具清单

当前项目共提供 **11 个只读 MCP 工具**，以 [工具注册代码](../apps/worker/src/mcp/server.ts) 为准。工具读取本实例已同步的数据，不触发同步，也不写入 Garmin。

## 连接与权限

客户端连接实际访问地址 + `/mcp`，使用 Streamable HTTP；支持 OAuth 授权或 PAT Key（`Authorization: Bearer <PAT_key>`）。无需配置 `APP_URL`，discovery 自动使用当前请求地址；token 仍绑定签发时的 resource 地址，切换域名需重新授权或创建 PAT。配置步骤见 [README](../README.md#连接-ai-客户端) 和 [自托管文档](self-hosting.md#mcp)。

`tools/list` 只返回当前 token 已具备全部必要 scope 的工具；直接调用工具也会校验权限。下表中的 scope 为必要权限，额外字段权限见后文。

## 全部工具

| 工具                     | 用途                                           | 输入参数                                                                                             | 必要 scope                          | `data` 返回内容                                                                                                                             |
| ------------------------ | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_profile`            | 获取 Garmin 基本资料与连接状态                 | 无，传 `{}`                                                                                          | `profile:read`                      | `{ displayName, region, status }`；无连接时为 `null`，不返回邮箱或凭据                                                                      |
| `query_activities`       | 按日期、类型、距离、时长及配速分页查询活动摘要 | 可选：`startDate`、`endDate`、`activitiesType`、距离/时长上下限、`maxAveragePace`、`limit`、`cursor` | `activities:read`                   | `{ items, nextCursor, connectionId }`，活动按开始时间倒序，同一时间按 ID 倒序                                                               |
| `get_activity`           | 获取单条活动摘要                               | 必填：`id`                                                                                           | `activities:read`                   | 单条活动对象，包括类型、名称、时间、距离、时长、速度等；不含坐标                                                                            |
| `get_activity_splits`    | 从归档 FIT 读取活动分段（laps）                | 必填：`id`                                                                                           | `activities:read`                   | 分段数组，最多 1000 段；包含 `index`、`duration_s`、`distance_m`、`avg_speed_mps`、`avg_power_w`，有健康权限时另含 `avg_hr`                 |
| `get_activity_track`     | 从归档 FIT 读取降采样 GPS 轨迹                 | 必填：`id`                                                                                           | `activities:read` + `location:read` | `{ type: "LineString", coordinates, originalSampleCount }`；坐标为 `[经度, 纬度]`，最多 2000 点；`originalSampleCount` 为 FIT 原始记录数    |
| `get_daily_health`       | 查询某一天的日常健康数据                       | 必填：`date`                                                                                         | `health:read`                       | `{ items, connectionId, source, range }`；指标包括步数、静息心率、HRV、压力、身体电量和距离，不含睡眠字段                                   |
| `get_health_trends`      | 按日期范围查询每日健康指标                     | 可选：`start`、`end`                                                                                 | `health:read`                       | 与 `get_daily_health` 相同的结构，按日期升序返回每日数据，不含睡眠字段                                                                      |
| `get_sleep`              | 按日期范围查询睡眠                             | 可选：`start`、`end`                                                                                 | `sleep:read`                        | `{ items, connectionId, source, range }`；每项含 `date`、`sleep_seconds`、`sleep_score`、`fetched_at`、`source`                             |
| `get_training_status`    | 查询设备支持的训练指标                         | 可选：`start`、`end`                                                                                 | `training:read`                     | `{ items, connectionId, source, range, latestVo2max }`；每日指标包含最大摄氧量、准备度、训练负荷、负荷最佳范围和训练状态，详见下方字段说明  |
| `get_running_statistics` | 汇总日期范围内的跑步活动                       | 可选：`start`、`end`                                                                                 | `activities:read`                   | `{ activities, distance_m, duration_s }`；按运动类型包含 `running` 筛选；无连接时为 `null`，有连接但无匹配活动时计数为 0、两项合计为 `null` |
| `get_personal_records`   | 查询已同步的 Garmin 个人纪录                   | 无，传 `{}`                                                                                          | `activities:read`                   | 纪录数组，最多 200 条；每项含 `type`、`value`、`unit`、`recorded_at`、`fetched_at`；无连接或无纪录时为 `[]`                                 |

## 健康与训练范围字段

`get_daily_health` 和 `get_health_trends` 的每条 `data.items[]` 均提供以下字段，文本 `content` 与 `structuredContent` 中一致：

| 指标             | 字段                                    | 含义与单位                                       |
| ---------------- | --------------------------------------- | ------------------------------------------------ |
| HRV 当天值       | `hrv`                                   | 当晚平均，ms                                     |
| HRV 7 天平均     | `hrv_weekly_avg`                        | Garmin 返回的 7 天平均，ms；不按当前查询窗口重算 |
| HRV 最佳范围     | `hrv_baseline_low`、`hrv_baseline_high` | Garmin 个人平衡基准的下限、上限，ms              |
| 压力平均值       | `stress`                                | 当日平均，0–100                                  |
| 压力每日范围     | `stress_min`、`stress_max`              | 当日有效采样的最低值、最高值，0–100              |
| 身体电量每日范围 | `body_battery_min`、`body_battery_max`  | 当日最低值、最高值，0–100                        |
| 身体电量兼容字段 | `body_battery`                          | 旧字段，含义为当日最高值                         |

`get_training_status` 的每条 `data.items[]` 包含 `vo2max`（ml/kg/min）、`readiness`、`training_load`、`training_status`，以及 `training_load_optimal_low` / `training_load_optimal_high`（Garmin 个人最佳负荷范围，与该条 `training_load` 使用同一数值口径）。

训练结果另含 `data.latestVo2max`，取值为 `{ "value": 53.2, "date": "2026-11-27" }` 或 `null`。它表示截至查询 `end` 的最近一次有效最大摄氧量，允许早于 `start`；每日 `items[].vo2max` 保留实际记录日期，休息日不填充历史值。

每日实际最低/最高值与个人最佳范围含义不同。未同步、不支持、旧记录尚未补录的范围字段为 `null`，缺失日期保留空值，不根据已有曲线推算最佳范围；真实 `0` 不视为缺失。初始化基线 `20261129-001.sql` 已包含全部范围字段；数据完整性仍取决于设备支持和相应历史数据的同步。

## 参数规则

所有输入均为 JSON 对象，不接受工具 schema 之外的字段。

### 活动查询 `query_activities`

原 `get_activities` 已改名为 `query_activities`；日期参数改为 `startDate`、`endDate`，运动类型参数改为 `activitiesType`，不再接受旧名称。

| 参数                                       | 类型与限制                                                                                                                                  |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `startDate`、`endDate`                     | 可选字符串，有效的 `YYYY-MM-DD` 本地日期；含首尾，开始日期不能晚于结束日期，最多覆盖 366 个日历日                                           |
| `activitiesType`                           | 可选字符串，长度 1–60；按 `sport_type` 精确匹配，例如 `running`、`cycling`                                                                  |
| `minDistanceKm`、`maxDistanceKm`           | 可选非负数，距离下限/上限，单位 km，含边界                                                                                                  |
| `minDurationMinutes`、`maxDurationMinutes` | 可选非负数，运动时长下限/上限，单位分钟，含边界；使用 `duration_s`，支持小数                                                                |
| `maxAveragePace`                           | 可选正数，平均配速上限，单位分钟/km；例如 `5.5` 表示 5′30″/km 或更快；按 `1000 / avg_speed_mps / 60` 计算，速度缺失、为零或负数的活动不匹配 |
| `limit`                                    | 可选整数，1–50，默认 20；超过 50 会返回 `INVALID_TOOL_ARGUMENTS`                                                                            |
| `cursor`                                   | 可选字符串，最长 2048 字符；使用上一次返回的非空 `nextCursor`                                                                               |

默认查询项目内置时区 `Asia/Shanghai` 的最近 **7 个日历日（含今天）**：`endDate` 默认今天，`startDate` 默认今天前 6 天。两端分别应用默认值，只传一端时另一端仍使用上述默认值。

`tools/list` 返回的 `query_activities` 说明会动态列出本实例全部已同步活动的 `activitiesType`，去重并排序，包含默认查询窗口之外的历史类型；无活动时明确说明可用类型列表为空。列表包含重新连接前的历史活动类型，但不包含其他用户的数据，且只有具备 `activities:read` 的客户端可以看到此工具及其类型列表。

所有条件取交集，并在数据库分页前筛选。距离、时长上下限不能倒置；指定某项数值筛选时，该项缺失的活动不匹配。返回字段仍使用米、秒和米/秒。

分页时保持全部筛选条件不变，将 `nextCursor` 原样传入；`nextCursor: null` 表示结束。更改筛选条件后使用旧游标会返回 `INVALID_CURSOR`。跨天连续分页建议显式传入 `startDate`、`endDate`，避免默认日期变化使游标失效。

### 其他工具

| 参数           | 类型与限制                                                                                             | 适用工具                           |
| -------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| `start`、`end` | 可选字符串，有效的 `YYYY-MM-DD` 日期；含首尾，`start <= end`，最多覆盖 366 个日历日                    | 健康趋势、睡眠、训练状态、跑步统计 |
| `date`         | 必填字符串，有效的 `YYYY-MM-DD` 日期                                                                   | `get_daily_health`                 |
| `id`           | 必填 1–24 位十进制字符串；直接使用 Garmin 原始 `activityId`，即活动查询返回的 `items[].id`，无连接前缀 | 活动摘要、分段、轨迹               |

活动的 `id` 与 `external_activity_id` 均为 Garmin 原始 `activityId` 的字符串形式；同一活动跨连接同步仍使用同一个 ID。`connection_id` 仅记录同步来源，不参与活动身份或查询范围。初始化基线 `20261129-001.sql` 直接创建此主键约束。新数据库执行该文件，已有同结构数据库通过迁移记录对齐采用同一个文件，操作见[自托管文档](self-hosting.md#发布升级与回滚)。

这些日期范围默认以 `Asia/Shanghai` 的当天为 `end`，以当天前 29 天为 `start`，共 30 个日历日。两端分别应用默认值，查询按数据保存的本地日期筛选。

## 字段权限与数据可用性

- `query_activities` 和 `get_activity`：没有 `location:read` 时，活动 `name` 替换为 `sport_type`；没有 `health:read` 时，省略 `avg_hr`、`max_hr`、`calories_kcal`。
- `get_activity_splits`：没有 `health:read` 时，省略每段的 `avg_hr`。
- `get_daily_health` 和 `get_health_trends` 始终排除睡眠时长、睡眠评分及 `availability` 字段；睡眠需通过 `get_sleep` 单独授权读取。
- `get_activity_splits` 和 `get_activity_track` 依赖已归档且校验通过的 FIT 文件；仅有活动摘要时，这两个工具可能返回文件不可用错误。没有 GPS 记录时，轨迹坐标可为空数组。
- 健康、睡眠、训练范围查询在已有连接时保留缺失日期，缺失指标为 `null`；健康和训练缺失日期行另带 `missing: true`。没有连接时返回空 `items` 和 `connectionId: null`。设备不支持或尚未同步的数据不保证存在。
- `files:read` 是保留 scope，当前没有 MCP 文件下载工具；原始 FIT 仅通过 Web Owner 会话下载。`offline_access` 用于 OAuth 刷新授权，不对应数据工具。

## 返回格式

成功调用同时返回 MCP `content` 文本（JSON 字符串）和 `structuredContent`，两者承载同一对象；上表描述的是其中的 `data`。

```json
{
  "source": "garmin",
  "units": {
    "distance": "m",
    "duration": "s",
    "speed": "m/s",
    "power": "W",
    "heartRate": "bpm"
  },
  "freshness": {
    "lastSuccessfulSync": "2026-11-27T02:00:00.000Z"
  },
  "data": {}
}
```

以上为结构示例；`data` 随工具变化。`lastSuccessfulSync` 是所选连接最近成功同步时间，尚未成功同步时为 `null`；健康、睡眠、训练和个人纪录中的 `fetched_at` 表示具体数据的采集时间。个人纪录的值应结合该条纪录的 `unit` 解读。

工具执行失败时返回 `isError: true`，`content` 文本为 `{"code":"错误码"}`。常见错误包括 `INVALID_TOOL_ARGUMENTS`、`INVALID_DATE_RANGE`、`INVALID_CURSOR`、`INSUFFICIENT_SCOPE`、`ACTIVITY_NOT_FOUND`、`ACTIVITY_FILE_UNAVAILABLE` 和 `FIT_INTEGRITY_FAILED`。请求阶段 token 无效或已撤销时，返回 HTTP 401。

## 调用示例

以下为 MCP `tools/call` 的 `params`，由客户端封装为协议请求并发送至 `/mcp`。

```json
{
  "name": "query_activities",
  "arguments": {
    "startDate": "2026-11-01",
    "endDate": "2026-11-27",
    "activitiesType": "running",
    "minDistanceKm": 5,
    "maxDistanceKm": 15,
    "minDurationMinutes": 20,
    "maxDurationMinutes": 90,
    "maxAveragePace": 6,
    "limit": 20
  }
}
```

```json
{
  "name": "get_daily_health",
  "arguments": {
    "date": "2026-11-27"
  }
}
```

实现与约束来源：[工具注册及字段裁剪](../apps/worker/src/mcp/server.ts)、[查询、日期及分页](../apps/worker/src/services/queries.ts)、[FIT 解析](../apps/worker/src/services/fit.ts)、[scope 定义](../packages/shared/src/index.ts)。
