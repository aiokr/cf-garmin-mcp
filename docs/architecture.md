# 架构

需求来源：[V1.0 技术方案](https://app.notion.com/p/4246531e06a281798caec1f314073ec9)，2026-11-26 读取。当前 `1.0.0-dev.0` 为待真实联调的实现版本。

## 部署边界

pnpm workspace 中保留 Web、Worker、shared 边界，根配置部署一个 Cloudflare Worker。Vue 使用 Workers Static Assets；所有请求先经过安全头中间件，API/MCP/discovery 优先处理，其他路径 SPA fallback。未知 API 返回 JSON 404，协议路由不会退回 HTML。

D1 保存身份、衍生 token 密文、摘要、游标和授权；R2 私有归档 FIT；Durable Objects 管理实例限速、每连接认证队列和 OAuth 变更队列；Cron 只安排任务，Workflows 执行持久化步骤。

## 三层身份

应用身份由 Better Auth 1.7.28 原生 D1 adapter 维护。关闭注册配置并使用 HTTP 路由白名单，D1 触发器进一步拒绝第二个用户。未初始化实例的 bootstrap 无需初始化密钥，用户首次访问以名字、邮箱和密码创建 Owner；经 Origin、输入校验和限速后，以 D1 batch 原子插入 user/account/永久初始化状态，创建后永久关闭入口。该流程不认证部署者，任何可访问者都可能抢先创建，需立即初始化或在外围限制全部入口。保留内部 UUID 和 role 扩展字段，未开放多用户接口。

Cloudflare 部署脚本为缺失的内部认证密钥 `BETTER_AUTH_SECRET` 和 token 加密密钥 `PROVIDER_ENCRYPTION_KEY` 安全随机生成值，持久保存为 Worker Secret，重复部署复用、不自动轮换，不写入普通 vars 或源码。Garmin 原始凭据由模板 `.dev.vars.example` 提示输入，只来自环境，选择 API Key 或账号密码其中一组；应用登录后仍由 Owner 在设置页显式连接并完成 MFA。配置严格互斥；域名按 CN/GLOBAL 固定。密码模式独立移植 python-garminconnect 0.3.20 的 Mobile SSO/DI 协议；不引入 Python、TLS impersonation 或验证码绕过。上游阻止时停止。

GarminAuth DO 对网络 await 使用显式 Promise 队列。每次读取 D1 状态和 token，不保留脱离数据库的明文缓存；到期续期后验证稳定账号 ID 再持久化，401 只刷新重试一次。环境指纹变更要求 Owner 显式验证；身份变更要求新 connection id。解绑与读取排队，解绑完成后即使环境 Secret 仍存在也不能自动重绑。

MFA challenge 随机 ID 绑定 Owner session、连接、区服和凭据指纹，10 分钟 TTL、最多 5 次；临时 Cookie 加密保存在 DO，仅向 Web 返回非敏感 challenge 元数据，成功/到期清理。

## MCP 授权

只使用 Better Auth OAuth Provider，启用动态注册、S256 PKCE、authorization_code/refresh_token 两种 grant 和 `/mcp` resource。使用不透明 access token，数据库仅存散列；每请求检查 token、有效期、原会话、Owner、客户端状态、consent、scopes 和 resource。没有 JWT 离线撤销延迟，不支持未验证的 DPoP token。

OAuthCoordinator 将授权码、token 交换/刷新、consent 与应用撤销串行化。撤销使用 D1 batch 清除该 user/client 的 access token、refresh token、consent 和未消费授权码，避免并发 refresh 在撤销之后重新提交。不会全局注销 Owner 或其他客户端。

MCP SDK 使用 Web-standard Streamable HTTP、无服务器端传输 session、JSON 响应。每个工具调用重新验证授权，读取完数据再校验一次，只记录最近成功工具访问时间。tools/list 按 scope 过滤，直接调用仍校验权限。业务服务和 REST 共用查询/单位口径。

## 数据一致性

每个实例对应一个 Garmin 账号。活动直接以 Garmin 原始 `activityId` 的字符串形式作为 `activities.id`，同步按此主键幂等更新，不拼接 connection ID；`external_activity_id` 保留为同值兼容字段。`connection_id` 仅记录最近一次同步来源并供认证追踪，重建连接不改变活动 ID，也不会新增同一活动的副本。活动列表、运动类型说明、跑步统计和文件补录覆盖该 Owner 的所有历史连接；Web 活动列表不再按连接筛选。所有读取仍校验认证 Owner，不接受用户自报 user id。健康/训练仍按 connection/calendar date 唯一。

当前数据库迁移已压缩为 `20261129-001.sql`，直接创建最终表结构、索引、单 Owner 触发器及初始实例状态，不再执行开发阶段的逐步加列和活动 ID 转换。新数据库执行此文件初始化；结构已经一致的已有数据库运行 `pnpm db:baseline --remote`，在核对全部表、索引和触发器并保存记录快照后，把旧迁移记录统一成同一个 `20261129-001.sql`，业务表和数据保持完整。随后普通迁移命令会识别该文件已应用。结构不一致时对齐命令停止，不会直接标记成功。后续迁移按 `YYYYMMDD-NNN.sql` 命名。

FIT 新归档使用 `health/<user_id>/activities/<activityId>/<sha256>.fit`，修复扫描仍兼容带连接前缀的旧 R2 路径。

UTC 保存发生时间，保留 Garmin local date；日健康使用 Garmin calendar date。标准单位为米、秒、m/s、W、bpm；缺失为 NULL，真实零值保留，负数缺失哨兵归空。时间区间缺失日期显式返回空指标，不压缩时间轴。部分接口临时不可用时保留先前有效值并记录原采集时间及可用性。

日健康同时保存压力最低/最高值、身体电量最低/最高值，以及 HRV 当天值、Garmin 的 `weeklyAvg` 和个人基准 `balancedLow`/`balancedUpper`。压力范围来自 `dailyStress` 的有效采样（排除负数哨兵），压力平均值仍来自日摘要；身体电量范围来自日摘要。HRV 的 7 天平均与最佳范围直接采用 Garmin 返回值，不根据当前查询窗口重算。REST 与 MCP 健康查询均返回这些新增字段。

健康范围和 HRV 字段已直接包含在初始化基线中；未同步的历史范围保持 NULL，需在设置中对所需日期进行健康数据历史补录。新增压力来源不可用时保留已有范围，其他健康来源继续独立更新。

训练负荷最佳范围上下限字段已包含在初始化基线中。急性负荷采用同一设备 `acuteTrainingLoadDTO` 的 `minTrainingLoadChronic`/`maxTrainingLoadChronic`；仅在采用旧 `weeklyTrainingLoad` 时配合 `loadTunnelMin`/`loadTunnelMax`，不混用两种口径。字段形状参考[上游协议观察记录](https://github.com/awronski/gconnect/blob/main/GARMIN_CONNECT_PROTOCOL.md#510-training-status)。同步后在曲线下绘制最佳范围带，缺失日期断开；旧记录需训练数据历史补录后补齐，部署流程自动应用数据库迁移。

先写 R2、验证对象，再提交 ready 文件索引；不可假设 D1/R2 之间存在事务。FIT 使用 MIT 许可 fit-file-parser，启用严格结构与 CRC 校验；ZIP 限制体积、压缩比例和选中文件数。不可变键包含 SHA-256，下载/解析时重新校验内容；曲线、分段和 GPS 按需从原始 FIT 解析，逐秒数据不入 D1。

增量使用重叠窗口，游标只在完成窗口后提交，历史补录不使游标倒退。近期数据优先，随后按设置补录历史。每 stream 的活动任务由 D1 唯一索引防重。429 通过 Workflow sleep 尊重 Retry-After，网络/5xx 有限重试；长期认证失效暂停后续读取。文件失败单独重试；周度扫描恢复可验证的孤儿文件索引、标记缺失对象，旧文件版本默认保留。

## Web

Vue Router 按页面加载，地图再按交互加载。Base UI Vue 提供控件基础，全部图标来自 Lucide（含 favicon）；ECharts 使用品牌语义色，MapLibre 加载可配置 OSM raster tiles。轨迹本地渲染，不上传 GPS 给瓦片服务；显示 OpenStreetMap 版权。主题和样式 token 集中定义，系统字体，无外部字体/分析请求。产品界面只保留必要表单、状态与错误文案。

## 路线摘要派生层

`activity_tracks` 是可重建的私有 D1 数据：一条活动对应一份分段 Polyline5，使用现有 `activities.id`，外键级联删除。原始 FIT 仍保存在私有 R2，摘要以 `activity_files.sha256` 和 `generator_version` 标识来源，不使用活动元数据的 `source_hash` 代替文件哈希。

归档先严格解析一次 FIT，图表抽样和路线生成使用不同的处理逻辑。路线遍历全部有效 WGS84 GPS 记录，按无效位置、session、暂停、时间倒退、超过 120 秒间隔和异常跳点断段，再以米制球面距离进行 Douglas–Peucker 简化。每段首尾保留，默认容差 5 米，超过体积限制时逐步提高到 50 米；算法版本为 1。限制为 4096 点、256 段、64 KiB JSON、200 万次距离评估；超过预算明确失败，原始 FIT 不受影响。Polyline5 量化和简化都用于地图展示，不代表测量精度。

新归档在 R2 PUT/HEAD 验证后提交文件索引与摘要；摘要提交失败时仍尝试保存有效文件索引。保存时核对 Owner、活动源快照及当前 FIT 哈希，读取时只接受当前 ready FIT 的相同哈希和算法版本。未知的旧孤儿对象不会任意重新挂载到当前活动；新对象携带活动源快照，已知遗失对象可按原索引修复。

`SyncWorkflow` 的 `tracks` 分支只访问 D1/R2，不读取 Garmin 凭据、不写 Garmin 同步游标，也不要求历史连接仍 connected。每批最多 20 条，通过现有每半小时调度续跑；自动执行尊重 `auto_sync`。失败按同哈希/版本最多自动尝试 3 次，延后 5/30 分钟；永久错误停止自动重试。作业支持停止本批与手动重试，已完成摘要保留。

Web 的单活动地图和路线总览优先读 D1。进入单活动详情页后自动加载轨迹，若没有可用摘要，自动从 R2 FIT 解析并显示路线，同时尝试生成、保存摘要；持久化失败不阻止此次地图显示。位置数据不加入普通运动列表；MCP 原有 `get_activity_track` 仍按原始 FIT 和既有双 scope 工作，保持 LineString/2000 点契约。路线总览是路线叠加图，不是地理密度热力图。
