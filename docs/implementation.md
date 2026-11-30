# V1.0 实施与验收记录

2026-11-26，版本 `1.0.0-dev.0`。来源：[技术方案](https://app.notion.com/p/4246531e06a281798caec1f314073ec9)。用户已确认：本次完成代码、验证和私有仓库推送；真实联调稍后进行。图标全部改用 Lucide；产品界面移除部署/注册策略等赘述。

| 阶段 | 已实现/验证                                                                               | 保留的真实验收                                                      |
| ---- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| M0   | Better Auth/D1、OAuth、Base UI、FIT 的本地 Workers 兼容验证；四种 Garmin 模式合成响应测试 | CN/GLOBAL × Personal API/账号密码真实登录、MFA、续期、指标覆盖、FIT |
| M1   | 根部署入口、workspace、Vue/Hono/Assets、迁移、原子初始化/登录/退出/改密、限速             | 独立 Cloudflare 账户安装                                            |
| M2   | 环境凭据、固定区域、Mobile SSO/DI/MFA、AES-GCM/AAD、DO 队列、凭据变更/解绑、密钥轮换      | 真实区服和账号身份边界                                              |
| M3   | 活动/健康/训练持久化、R2 FIT、增量/历史、Workflows/Cron、重试、游标、归档修复             | 长时间历史任务、真实大文件与平台额度                                |
| M4   | 总览、活动/详情、健康、训练、设置、ECharts、OSM、主题/移动布局、Lucide                    | 真实运动数据与地图、目标浏览器回归                                  |
| M5   | discovery、DCR、PKCE、授权页、scope/resource、只读工具、应用清单及即时撤销                | ChatGPT/Claude/OpenCode 至少两个实际客户端                          |
| M6   | MIT/第三方声明、CI、部署/恢复/升级文档、部署预检、备份/空目标恢复脚本                     | 新账户 Deploy 按钮、生产备份恢复、正式版本发布                      |

## 自动化证据

`pnpm check` 已通过 29 项集成测试，包括 ESLint、Vue/Worker/测试类型检查、生产前端构建、Worker dry-run 和 Workers 运行时测试。测试不使用真实 Garmin 凭据或真实健康/GPS 数据。

覆盖：匿名拒绝、Origin 校验、注册关闭、并发 bootstrap 唯一性、会话 Cookie、密码更新/旧会话失效、持久化限速；双模式/两区路由、MFA/CAPTCHA 停止、Retry-After、加密 AAD/轮换、并发续期一次、解绑拒绝；重复/迟到活动、字段缺失、FIT CRC/ZIP/单位/分段、R2 失败、D1 索引失败后孤儿恢复；真实 Workflow 防重和失败不推进游标；两个模拟 OAuth 客户端的完整注册/PKCE/consent/token/MCP、越权拒绝、错误 audience、过期和独立撤销。

认证表最初由锁定 Better Auth 官方 getMigrations API 生成，现已随其他数据库结构压缩到 `20261129-001.sql` 初始化基线；schema check 对当前完整迁移集检查漂移。

本地 D1 全量迁移、备份导出、空目标恢复已验证；本轮 CLI 备份包含 0 个 FIT。FIT/R2 内容验证和故障恢复由 Workers 测试中的合成文件覆盖，未声称远程全量恢复完成。

## 2026-11-27 部署与首次初始化调整

- 首次 Owner 创建改为无需 bootstrap key，首次访问填写名字、邮箱和密码；并发唯一性、永久初始化标志及单用户约束仍须成立，常规注册不开放。**未初始化实例存在首访抢占风险**，部署后立即创建 Owner，或在全部入口限制访问后初始化。
- Cloudflare 部署脚本按缺失生成并持久保存 `BETTER_AUTH_SECRET` / `PROVIDER_ENCRYPTION_KEY` 为 Worker Secret，重复部署应复用既有值，不自动轮换；模板 `.dev.vars.example` 只提示 Garmin API Key 或账号密码（模式二选一），后续仍需设置页连接/MFA。
- 文档部署入口统一为 `pnpm run deploy`，避免命中 pnpm 内置 workspace deploy；`pnpm deploy:prepare` 保留。
- 本次本地验证：ESLint、Web/Worker/测试类型检查、前端生产构建与 Worker dry-run、Better Auth schema drift check 均通过；资源/Secret 准备模拟测试 24/24、Workers 集成测试 46/46 通过（含无需初始化 Key 的并发唯一 Owner 创建、初始化后拒绝重复创建、登录/改密/退出）。Windows 默认临时目录曾拒绝创建运行时存储，改用项目内 `.wrangler/test-temp` 作为 TEMP/TMP 后完成全部集成测试，未修改系统权限。模拟测试覆盖内部密钥首次生成、重复部署保留及部分失败重试，但不替代独立账户的真实云端验收。

## 发布前清单

- [ ] 四个真实 Garmin 组合分别记录账号 profile、MFA、续期、字段与 FIT 结果，不能用 mock 替代。
- [ ] 至少两个实际 MCP 客户端独立授权；客户端 A 撤销后 B、Web 和真实同步持续可用。
- [ ] 全新 Cloudflare 账户验证 D1/R2/DO/Workflows/Secrets/多入口地址/迁移与所有入口；确认内部密钥首次自动生成、重复部署保留、失败重试不轮换，Garmin 模式只填一组；验证免密钥 Owner 创建、首访抢占边界及初始化后永久关闭入口。
- [ ] 检查 R2 公共访问关闭、日志不含秘密或健康数据、时区和历史范围正确。
- [ ] 生产备份恢复及加密密钥恢复，检查索引/对象与旧授权失效。
- [ ] 仓库保持私有直到用户另行决定；官方 Deploy 按钮仅在公开源仓库后验收，不自动公开。
- [ ] 完成平台条款/权限核对和正式版本发布。

当前没有部署到 Cloudflare、没有发布 V1.0 正式版，不能将代码完成、Git 推送或 dry-run 当作上述验收通过。

## 路线摘要接口

迁移 `20261130-002.sql` 新增 `activity_tracks` 与回填唯一锁，不修改历史迁移。核心模块为 `services/track-geometry.ts`（纯几何生成）、`services/tracks.ts`（D1 查询/提交、状态和回填）及 `packages/shared/src/track.ts`（类型、Polyline codec、跨日期线显示）。

以下 REST 接口沿用 Owner 会话、Origin/CSRF 校验和 `{ data, requestId }` 格式：

| 接口                                                | 行为                                                                                                     |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `POST /api/v1/activities/:id/track/load`            | 页面进入后自动加载：优先返回摘要，否则读取 FIT 并在一次解析中生成、保存摘要，直接返回可绘制路线          |
| `GET /api/v1/activities/:id/track-summary`          | 单活动摘要；状态为 ready/no_gps/pending/error/not_archived；越权或不存在返回 404                         |
| `GET /api/v1/activities/track-summaries`            | ready 摘要分页；start/end 为 local_date 闭区间，sportType 精确匹配，limit 默认 50、最大 100，支持 cursor |
| `GET /api/v1/tracks/status`                         | 日期范围覆盖统计、可重试/终止错误数及最近任务                                                            |
| `POST /api/v1/sync`，`stream=tracks, mode=backfill` | 触发一批本地回填；可选 start/end，不受 Garmin 历史天数限制                                               |
| `POST /api/v1/tracks/retry`                         | 以可选 start/end 重置失败摘要并启动回填，返回 reset/runId                                                |
| `POST /api/v1/sync/runs/:id/cancel`                 | 停止活跃 tracks 作业，已提交结果保留                                                                     |

摘要 GET 不读取 R2、不隐式启动任务，位置响应为 `private, no-store`。批量结果只含活动 ID、开始时间、本地日期、类型、距离及摘要，不含运动名称、文件地址或凭据。每页按开始时间/ID 降序，cursor 绑定 Owner、筛选条件和算法版本，序列化 data 上限 1 MiB，提前分页不会跳过未返回条目。

详情页进入后立即自动选择可用路线：有摘要直接显示；没有摘要则读取 FIT 并同步生成摘要。摘要生成或保存失败时仍显示可用的 FIT 路线；地图与详情曲线并行加载，无需点击“显示轨迹”；轨迹标题右侧显示 OSM 版权与 6px 来源圆点：DB 为 #71afdd，Fit 为 #3fa97a，悬浮提示来源。首次读取 FIT 并生成摘要仍标为 Fit，后续直接读取摘要标为 DB；页面只显示一个加载或空状态，不显示摘要维护提示或额外的原始轨迹按钮。总览没有 R2 fallback。地图使用 MultiLineString 保留断段，并在同一世界副本展开跨日期线经度。总览默认最近 30 天，最多同时展示 500 条/100000 点；达到限制提示缩小筛选范围。原有详情曲线、分圈、原始下载和 REST/MCP 路线接口保持兼容。
