// Keep this reference aligned with worker/src/mcp/server.ts and services/queries.ts.
export type ToolParameter = {
  name: string;
  definition: string;
  required?: boolean;
};
const activityId: ToolParameter[] = [
  {
    name: "id",
    required: true,
    definition:
      "1–24 位十进制字符串，使用 query_activities 返回的 items[].id，即 Garmin 原始 activityId，无连接前缀。",
  },
];
const period: ToolParameter[] = [
  {
    name: "start / end",
    definition:
      "YYYY-MM-DD 日期，含首尾，最多 366 个日历日。默认最近 30 天（含今天）；两端分别使用默认值。",
  },
];

export const mcpTools = [
  {
    name: "get_profile",
    title: "基本资料",
    description: "读取 Garmin 显示名称、账户区域和连接状态。",
    scopes: ["profile:read"],
    parameters: [],
    result:
      "{ displayName, region, status }；无连接时为 null，不返回邮箱或凭据。",
  },
  {
    name: "query_activities",
    title: "活动查询",
    description:
      "按日期、运动类型、距离、时长与配速筛选活动摘要，并使用游标分页。",
    scopes: ["activities:read"],
    parameters: [
      {
        name: "startDate / endDate",
        definition:
          "YYYY-MM-DD 本地日期，含首尾，最多 366 个日历日。默认最近 7 天（含今天）；两端分别使用默认值。",
      },
      {
        name: "activitiesType",
        definition:
          "1–60 字符，精确匹配 sport_type，例如 running、cycling。tools/list 会动态列出本实例全部已同步活动的可用类型。",
      },
      {
        name: "minDistanceKm / maxDistanceKm",
        definition: "非负数，距离下限 / 上限，单位 km，含边界。",
      },
      {
        name: "minDurationMinutes / maxDurationMinutes",
        definition: "非负数，时长下限 / 上限，单位分钟，支持小数，含边界。",
      },
      {
        name: "maxAveragePace",
        definition:
          "正数，平均配速上限，单位分钟/km。5.5 表示 5′30″/km 或更快；按 1000 / avg_speed_mps / 60 计算。",
      },
      { name: "limit", definition: "整数 1–50，默认每页 20 条。" },
      {
        name: "cursor",
        definition:
          "最长 2048 字符，将上一页非空 nextCursor 原样传入，保持所有筛选条件一致。",
      },
    ],
    result:
      "{ items, nextCursor, connectionId }；按开始时间倒序，同一时间按 ID 倒序。nextCursor 为 null 表示结束。所有筛选条件取交集，先筛选再分页；上下限不能倒置，筛选字段缺失的活动不匹配。",
  },
  {
    name: "get_activity",
    title: "活动详情",
    description: "读取一条已同步的活动摘要。",
    scopes: ["activities:read"],
    parameters: activityId,
    result:
      "单条活动对象，包含类型、名称、时间、距离、时长、速度等，以及已保存的 weather（温度 °C、湿度 %、风向、风力、风速 km/h、天气和匹配时刻）。天气为开始时间附近的逐小时数据，不代表整场平均；未获取时检查 status。不含 GPS 坐标。",
  },
  {
    name: "get_activity_splits",
    title: "活动分段",
    description: "从已归档的 FIT 文件读取 laps 分段。",
    scopes: ["activities:read"],
    parameters: activityId,
    result:
      "分段数组，最多 1000 段。包含 index、duration_s、distance_m、avg_speed_mps、avg_power_w；拥有 health:read 时另含 avg_hr。依赖可用且校验通过的 FIT 文件。",
  },
  {
    name: "get_activity_track",
    title: "GPS 轨迹",
    description: "从已归档的 FIT 文件读取降采样轨迹。",
    scopes: ["activities:read", "location:read"],
    parameters: activityId,
    result:
      '{ type: "LineString", coordinates, originalSampleCount }；坐标顺序为 [经度, 纬度]，最多 2000 点。originalSampleCount 为 FIT 原始记录数；无 GPS 时坐标可为空数组。依赖可用且校验通过的 FIT 文件。',
  },
  {
    name: "get_daily_health",
    title: "每日健康",
    description: "读取指定日期的步数、静息心率、HRV、压力、身体电量和距离。",
    scopes: ["health:read"],
    parameters: [
      { name: "date", required: true, definition: "有效的 YYYY-MM-DD 日期。" },
    ],
    result:
      "{ items, connectionId, source, range }；不包含睡眠字段。各指标及范围的含义见下方「指标定义」。",
  },
  {
    name: "get_health_trends",
    title: "健康趋势",
    description: "按日期范围读取每日健康指标，按日期升序返回。",
    scopes: ["health:read"],
    parameters: period,
    result:
      "{ items, connectionId, source, range }；与每日健康工具使用相同指标，不包含睡眠字段。",
  },
  {
    name: "get_sleep",
    title: "睡眠",
    description: "按日期范围读取睡眠时长和睡眠评分。",
    scopes: ["sleep:read"],
    parameters: period,
    result:
      "{ items, connectionId, source, range }；每项包含 date、sleep_seconds（秒）、sleep_score、fetched_at、source。",
  },
  {
    name: "get_training_status",
    title: "训练状态",
    description: "读取设备支持的最大摄氧量、训练准备度、训练负荷和训练状态。",
    scopes: ["training:read"],
    parameters: period,
    result:
      "{ items, connectionId, source, range, latestVo2max, latestReadiness, latestTrainingLoad }；latest 字段为 { value, date } 或 null，表示截至 end 的最近有效值，允许早于 start。每日指标保留实际记录日期，不用历史值填充休息日。",
  },
  {
    name: "get_running_statistics",
    title: "跑步统计",
    description: "汇总日期范围内 sport_type 包含 running 的活动。",
    scopes: ["activities:read"],
    parameters: period,
    result:
      "{ activities, distance_m, duration_s }，分别为活动次数、总距离（米）和总时长（秒）。无连接时为 null；有连接但无匹配活动时次数为 0，两项合计为 null。",
  },
  {
    name: "get_personal_records",
    title: "个人纪录",
    description: "读取已同步的 Garmin 个人纪录。",
    scopes: ["activities:read"],
    parameters: [],
    result:
      "纪录数组，最多 200 条。每项包含 type、value、unit、recorded_at、fetched_at；value 需结合 unit 解读。无连接或无纪录时返回 []。",
  },
] satisfies {
  name: string;
  title: string;
  description: string;
  scopes: string[];
  parameters: ToolParameter[];
  result: string;
}[];

export const scopeDefinitions = [
  ["profile:read", "基本资料与连接状态"],
  ["activities:read", "活动摘要、分段、跑步统计和个人纪录"],
  ["health:read", "日常健康指标，以及活动中的心率和热量字段"],
  ["sleep:read", "睡眠时长与评分，需单独授权"],
  ["training:read", "最大摄氧量、训练准备度、负荷与状态"],
  ["location:read", "活动名称与 GPS 轨迹；轨迹同时需要 activities:read"],
  [
    "files:read",
    "保留权限，当前没有 MCP 文件下载工具；原始 FIT 仅通过 Web 登录会话下载",
  ],
  ["offline_access", "OAuth 刷新授权，不对应数据工具"],
];

export const metricDefinitions = [
  ["steps / resting_hr / distance_m", "每日步数 / 静息心率（bpm）/ 距离（米）"],
  [
    "hrv / hrv_weekly_avg",
    "当晚平均 HRV / Garmin 返回的 7 天平均，单位 ms；7 天平均不按查询窗口重算",
  ],
  [
    "hrv_baseline_low / hrv_baseline_high",
    "Garmin 个人 HRV 平衡基准下限 / 上限，单位 ms",
  ],
  [
    "stress / stress_min / stress_max",
    "当日平均 / 有效采样最低 / 最高压力，范围 0–100",
  ],
  [
    "body_battery_min / body_battery_max",
    "当日身体电量最低 / 最高值，范围 0–100；兼容字段 body_battery 表示当日最高值",
  ],
  ["vo2max / readiness", "最大摄氧量（ml/kg/min）/ 训练准备度"],
  ["training_load / training_status", "训练负荷 / Garmin 训练状态"],
  [
    "training_load_optimal_low / training_load_optimal_high",
    "Garmin 个人最佳负荷下限 / 上限，与 training_load 使用同一数值口径",
  ],
];

export const errorDefinitions = [
  [
    "INVALID_TOOL_ARGUMENTS",
    "参数类型、格式或取值不符合工具定义，或传入了未知字段。",
  ],
  [
    "INVALID_DATE_RANGE",
    "日期范围倒置或超过 366 个日历日；仅传一端时也需检查另一端的默认值。",
  ],
  ["INVALID_CURSOR", "游标无效，或当前筛选条件与上一页不一致；重新开始查询。"],
  ["INSUFFICIENT_SCOPE", "缺少工具要求的权限；在 MCP 服务中检查授权。"],
  ["ACTIVITY_NOT_FOUND", "找不到指定活动；使用活动查询返回的 id。"],
  ["ACTIVITY_FILE_UNAVAILABLE", "活动的 FIT 文件尚未归档或不可读取。"],
  ["FIT_INTEGRITY_FAILED", "FIT 文件完整性校验失败。"],
];
