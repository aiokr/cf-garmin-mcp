# 自托管、备份与升级

当前为待真实联调的开发版；生产上线前完成 implementation.md 中的发布验收。根目录是唯一部署入口，不复用其他项目的身份、D1 或 Bucket。

## 本地

Node.js 24.12+，pnpm 10.33.0。运行 `pnpm install --frozen-lockfile` → `pnpm secrets:local` → `pnpm db:migrate:local` → `pnpm dev`。地址按当前请求自动识别，支持 localhost、127.0.0.1、IPv6 回环地址及不同开发端口；浏览器写操作的 Origin 必须与当前访问地址一致。生产 HTTPS Cookie 启用 Secure/HttpOnly/SameSite=Lax；仅回环地址允许开发用 HTTP 并关闭 Secure。

`pnpm dev` 同时启动 Vite（`http://localhost:5173`）和 Wrangler（`127.0.0.1:8787`）。开发请访问 Vite 地址，支持 Vue/样式热更新和 Vue DevTools 工具栏；API、MCP 和 OAuth discovery 通过保留 Host 的代理访问后端。Ctrl+C 同时停止两个进程。`pnpm dev:preview` 则在 `http://localhost:8787` 预览构建产物，不提供前端热更新或开发工具栏。

## 按钮部署与资源自动准备

完整的浏览器操作步骤见 [README 一键部署](../README.md#一键部署)。源仓库公开后可使用官方 Deploy 按钮；私有仓库通过 Workers Builds 连接自己的仓库。构建目录为根目录，构建命令 `pnpm build`，部署命令 `pnpm run deploy`。

Workers Builds 中 `pnpm run deploy` 首先运行 `scripts/prepare-deploy.mjs`，使用构建环境的 `CLOUDFLARE_ACCOUNT_ID` / `CLOUDFLARE_API_TOKEN`（D1 Write、Workers R2 Storage Write、Workers Scripts Write）。平台已预建的资源直接复用；D1 UUID 尚未分配时按配置的准确名称查找或创建数据库，再写入实际 UUID；R2 不存在时自动创建私有 Bucket，已有 Bucket 必须关闭 r2.dev 和公共自定义域名。脚本不删除数据库/对象，不会替换明确配置但已失效的 D1 UUID，权限不足会停止部署。

无需配置 `APP_URL`：认证、Cookie、OAuth discovery 和 MCP 地址均按当前请求 URL 自动生成，支持 workers.dev 和已绑定的 HTTPS 自定义域名。旧 `APP_URL` 构建/运行变量不再生效，prepare 会清理实例配置中的旧值，也不再查询 workers.dev 子域名。构建变量 `GARMIN_AUTH_MODE`、`GARMIN_REGION` 可覆盖本次运行配置。`PROVIDER_KEY_VERSION` 保留默认 `1`，仅轮换 Garmin token 加密密钥时按维护流程递增。日期统计与展示固定使用内置 `Asia/Shanghai`，地图固定使用内置 OSM 默认底图 `https://tile.openstreetmap.org/{z}/{x}/{y}.png`；Cloudflare 配置无需填写 `APP_TIMEZONE` 或 `OSM_TILE_URL`，也不通过环境变量覆盖它们。实例非敏感配置仅写入已忽略的 `wrangler.local.jsonc`，不修改公共 `wrangler.jsonc`；不写入 API Token、Garmin Secret 或自动生成的内部 Secret。内部认证/加密密钥按缺失创建到 Worker Secret，已有值保留。配置准备成功后才进行校验、远程迁移和发布；构建工作区的修改不会自动提交到 Git。

账户需先启用 R2；自动建 Bucket 不能代替服务开通。同一账户多个实例必须使用不同的 D1/R2/Workflow 名称。资源自动准备已有模拟测试覆盖资源创建、重复复用、平台预建、权限错误、私有访问及配置隔离；这些证据不等于免密钥初始化或内部 Secret 持久化已通过真实云端验收。完整按钮、Secret 首次生成/重复部署保留和 Workflows 创建仍需独立账户真实验收。

## 手动部署

```sh
pnpm exec wrangler login
pnpm deploy:config
```

`pnpm deploy:config` 离线从公共模板创建 `wrangler.local.jsonc`，已有文件保持不变。修改这份实例配置：按账号选择 Garmin 模式和区域；新实例的 D1 UUID 保留占位值，prepare 自动查找或创建资源并写入真实 ID；已有实例可填写其真实 UUID。访问地址自动识别，无需填写。`PROVIDER_KEY_VERSION` 默认 `1` 不必修改，只有密钥轮换时才递增。时区与地图底图使用内置固定默认值，无需填写。资源名称冲突时同时调整 Worker、Bucket 和 Workflow 名称。R2 保持私有，不启用 r2.dev 或公共域名。预览 URL 默认关闭；检查自定义域名和 workers.dev 两个入口。

```sh
# 本地部署复用 wrangler login；单账户时无需额外配置账户 ID 或 API Token。
# 内部认证/加密密钥由脚本按缺失创建并持久复用，无需手动填写。
# personal_api 模式：
pnpm exec wrangler secret put GARMIN_PERSONAL_API_KEY --config wrangler.local.jsonc
# 或 credentials 模式：
# pnpm exec wrangler secret put GARMIN_EMAIL --config wrangler.local.jsonc
# pnpm exec wrangler secret put GARMIN_PASSWORD --config wrangler.local.jsonc
pnpm run deploy
```

Cloudflare 部署脚本安全随机生成缺失的 `BETTER_AUTH_SECRET` 和独立 32 字节 base64 `PROVIDER_ENCRYPTION_KEY`，持久保存为 Worker Secret；重建和重复部署保留已有值，不自动轮换。请勿删除，provider 加密密钥应单独备份。模板通过 `.dev.vars.example` 提示 Garmin API Key 或账号密码，只填写 `GARMIN_AUTH_MODE` 所选模式的一组，两种模式不能共存。首次 Owner 创建无需 `BOOTSTRAP_SECRET`。密码按原始字符串提供；不要写入普通 vars、Git、命令参数或日志。生产部署脚本拒绝全零 D1 UUID 和错误模式/区域。

本地 CLI 的 `pnpm run deploy` 先重新构建 Vue，再强制准备资源与内部 Secret，避免直接发布旧的 `dist/web`。它自动通过 Wrangler 官方 `whoami --json` 和 `auth token --json` 复用现有登录态（含 OAuth 续期），无需另建 API Token。令牌只在子进程管道和当前进程内存中传递，不写入项目配置或输出到部署日志；认证查询禁用 Wrangler 磁盘日志。单账户时自动识别目标；零个或多个账户时停止，要求用 `CLOUDFLARE_ACCOUNT_ID` 或 `account_id` 明确指定，显式配置与环境账户冲突时拒绝部署。Workers Builds / CI 仍须提供账户 ID 与 API Token，不读取本机 OAuth 登录态。如只需提前准备资源，可执行 `pnpm deploy:prepare`。部署脚本在配置校验通过后对 **DB binding** 应用迁移，再发布单 Worker；无需 Git commit/push，使用当前本地文件。根配置包含 Static Assets、D1、R2、三类 DO、SyncWorkflow 和 Cron。Workflows 的实际创建及官方自动资源配置兼容性仍需在独立账户验证。

本地和 CI 均把准备结果保存到 `wrangler.local.jsonc`，校验、远程迁移和发布统一读取它。远程备份/恢复及 Owner 恢复也显式选择该文件，缺失时拒绝回退到公共模板。本地开发、测试、`--local` 维护继续使用 `wrangler.jsonc` 和 `.dev.vars`。不要把实例配置提交到 Git；升级时对照公共模板，将新增绑定、DO 迁移等同步到已有实例配置，脚本不会用模板覆盖它。

旧实例配置中的旧版默认 Cron 会在 prepare 阶段自动合并为 `2,5,15,30 * * * *`，自定义或禁用的计划保持不变。部署实际读取 `wrangler.local.jsonc`，只更新公共模板不足以更新已有实例。Cron 配额为账户共享，合并后本实例占一个名额；其他 Worker 占满配额时仍须释放一个名额。

部署后立即打开 Worker 的访问地址，以名字、邮箱和至少 8 个字符的密码创建唯一 Owner，无需初始化密钥。**任何能访问未初始化实例的人都可能抢先成为 Owner**；初始化前不要分享地址，必要时在全部入口（包括 workers.dev 和自定义域名）限制访问。Origin 校验和限流不证明部署者身份。创建后登录，在设置页连接 Garmin、完成 MFA（如有）并同步。D1 永久初始化标志和单用户约束禁止再次创建；恢复使用维护脚本。

## 轨迹底图

默认 OSM 底图无需 API Key 或额外部署变量。瓦片出现 `403 Access blocked` 时，检查是否发送了有效的 Referer；OSM 的[瓦片使用政策](https://operations.osmfoundation.org/policies/tiles/)要求网页请求携带来源。地图请求已单独配置 `strict-origin`，仅发送站点域名，不发送活动路径。反向代理或浏览器扩展若移除了来源，仍可能被拦截。底图网络错误不会阻止轨迹线的加载。MapLibre 的 Worker 脚本随前端构建产物一起发布，不依赖外部 CDN 或额外配置。

## 同步与存储

设置页连接 Garmin，按提示完成 MFA；先同步最近 7 天，再按设置补录历史。健康默认 90 天（可选 1–365），活动默认 365 天（可选 1–7300）；更长健康历史可分窗实施，单次健康/训练查询及补录窗口最多 366 天。手动活动补录支持更长范围，分页预算最多 200000 条。不要把 API/设备不支持的指标当作真实零。

本项目仅注册 1 条 Cron：`2,5,15,30 * * * *`，按事件的计划 UTC 时间在代码内分派任务：活动、FIT/GPX、轨迹及天气每小时第 2 分钟，健康每小时第 5 分钟，训练每日 02:15，设备/归档维护每周日 02:30；其余小时的第 15 和 30 分钟直接跳过。日期口径和 Web 展示固定使用内置时区 `Asia/Shanghai`，不改变上述 UTC Cron 时间表。可关闭自动同步及 FIT 归档；大文件默认 16 MiB，上限 32 MiB，超限保留错误状态。受设备与账号能力影响，私有接口可能失败；不要尝试规避验证码或风控。

文件以 SHA-256 不可变键保存。索引失败可重试或由周度扫描重建；缺失对象标记错误。历史数据和旧对象默认保留，不因上游暂时缺失自动删除。管理者自行决定外部保留/清理策略。

### Personal API 联调与部分数据诊断

- 运动历史按最多 30 天日期窗口分页，避免一次查询近一年时上游返回 500。最近 7 天成功不代表历史补录完成；在设置页选择“运动记录”和完整起止日期重试历史任务。已验证 2025-11-28 至 2026-11-20 的 12 个窗口全部返回 200，共 65 条运动（2026-11-27 联调，具体数量仅对应当时账户）。
- Personal API 日汇总使用 `/usersummary-service/usersummary/daily?calendarDate=...`，不拼 displayName；睡眠使用 `/sleep-service/sleep/dailySleepSummariesByDate?startDate=...&endDate=...`。不能套用移动端的用户名路径。
- `PARTIAL_DATA` 表示健康/训练某来源不可用或文件仍未就绪，不是活动只同步两天。同步诊断显示当前具体缺失来源；404 不能证明账户没有该指标，也不能当作成功。用户提供的参考项目 `Likenttt/garmin-connect-plugin-for-dsh` 的 `src/personal-capabilities.ts` 与 `src/personal-client.ts` 明确将训练状态、VO2max、训练准备度排除在 Personal API 能力之外（对应方法直接 unsupported）。因此 Personal API 模式不再自动排队训练任务，手动训练同步返回 `PROVIDER_OPERATION_UNSUPPORTED`，而不是反复请求移动端路径产生 404/PARTIAL_DATA。不要跨区域、改用未授权认证或伪造指标来掩盖缺失。
- 200 响应中的 `null`、空对象或空数组会标为不可用，并保留已有数值。任务历史每页 10 条，自动保留最新 96 条；活动中的任务暂不清理，已同步数据与 FIT 不随任务历史删除。

## MCP

客户端连接实际访问地址 + `/mcp`，也可从设置页复制当前入口的 MCP 地址。外部客户端通过 Bearer token 访问，不能读取 Garmin token。HTTP 应用写入仍检查 Origin；OAuth token/register/introspect/revoke 协议端点不依赖 Cookie。浏览器直接调用 MCP 时，可在 `MCP_ALLOWED_ORIGINS` 中配置精确的额外 Origin（逗号分隔），默认只允许当前请求的同源调用；无 Origin 的服务端客户端不受该列表影响。OAuth 与 PAT 仍绑定签发时的 MCP resource 地址，切换域名时应在目标地址重新授权或创建 PAT；原地址保持可用时已有 token 继续有效。

OAuth access token 15 分钟，refresh token 最长 30 天，仍受原授权会话、consent 和撤销状态约束。退出或过期的原会话会使相关授权不可用，客户端需重新登录授权。动态注册名称不表示真实身份；核对 client ID、回调地址和 scope。

也支持 PAT Key：登录 Web → MCP 服务 → PAT Key，填写名称、选择只读权限与有效期（30 / 90 / 365 天）后创建。完整密钥只在创建后显示一次，数据库仅保存 SHA-256 哈希。客户端仍连接同一个 `/mcp` 地址，将密钥填入 PAT_key / Bearer Token 配置，或发送 `Authorization: Bearer <PAT_key>`；不要放入 URL。PAT 独立于 Web 登录会话，退出登录不会撤销它；在 MCP 服务页单独撤销或到期后立即失效。列表显示密钥尾号、权限、到期时间和最近使用时间（最多每分钟更新）。PAT 不能用于 Web 管理接口，也不是 Garmin 账号的 API Key。

PAT 表已包含在初始化基线 `20261129-001.sql` 中（空数据库可运行 `pnpm db:migrate:local`，新部署流程自动执行远程迁移）。管理接口为 Owner 会话保护的 `GET/POST /api/v1/mcp/pats` 与 `POST /api/v1/mcp/pats/:id/revoke`；OAuth 授权清单与 PAT 独立撤销，互不影响。

## 密钥轮换

保留当前 key 备份。将旧 provider key 设置为 Secret `PROVIDER_ENCRYPTION_KEY_PREVIOUS`，更新 `PROVIDER_ENCRYPTION_KEY`，将 `PROVIDER_KEY_VERSION` 加一后部署。Owner 会话 POST `/api/v1/connections/:id/rotate`（携带正确 Origin）重新加密该连接 token；若绑定了和风天气，在设置页重新保存天气绑定（Key 留空即可用当前密钥重新加密）。验证所有连接、天气凭据及备份可读后再删除 previous key。版本解析只支持当前和前一版本，不要跳级或过早丢弃旧 key。应用认证 Secret 与 provider 加密 key 独立；应用 Secret 轮换会要求重新验证 Garmin 配置指纹。

## 备份和恢复

```sh
pnpm backup --local --output .wrangler/backups/manual
pnpm restore --local --persist-to .wrangler/restore-test --from .wrangler/backups/manual
# 远程目标必须显式使用 --remote，先在独立账户与新资源演练。
```

备份脚本导出一致 D1 SQL 快照，从该快照解析 ready 文件索引、下载相应 FIT、验证大小及 SHA-256，生成受保护 manifest。目录 0700、文件 0600；包含账户散列、会话和健康数据，必须私有保存。Wrangler 的本地 D1 export 使用标准 `.wrangler/state`，备份不支持自定义 persist-to；恢复可以选择独立本地目录。

恢复验证 manifest/所有文件后，只允许空目标数据库，先恢复 R2，再导入 D1，并清除 Web session、OAuth token 和 verification，避免旧备份恢复旧访问权限。旧 consent 保留，客户端须重新认证。加密 key 单独恢复，绝不包含在备份文件中。导入中断时使用新的空目标重试；不要盲目覆盖部分恢复的数据。

本轮本地 CLI 验证了完整数据库的 0-FIT 备份恢复；合成 FIT 的内容、R2/D1 故障与修复由 Workers 测试验证。生产全量备份/恢复尚待真实验收。

## 发布、升级与回滚

当前 GitHub 仓库按用户要求保持私有、只推送 dev，不合并 main。官方 Deploy 按钮需要公开源仓库；用户决定公开后再在未预建资源的独立账户验收克隆、Secrets、多入口地址、资源绑定、迁移、构建、初始化、MCP 和真实同步。按钮存在不代表一键部署已成功。

数据库迁移以 `apps/worker/migrations/20261129-001.sql` 为初始化基线，后续按日期追加增量迁移，禁止修改已部署的基线文件：

- 新数据库：运行普通迁移命令，按顺序应用基线和全部增量迁移。
- 本地旧开发数据库：直接运行 `pnpm db:migrate:local`。命令先导出完整 SQL 到 `.wrangler/migration-baselines/`，在副本中验证已知旧结构、补齐健康及训练范围字段、转换活动 ID，并应用现有增量迁移后对齐记录。同一原始活动 ID 的相同副本会合并并保留可用 FIT 引用，R2 对象不删除；摘要或 FIT 内容冲突、未知结构及旧活动 ID 与轨迹摘要混用时停止。该自动兼容流程仅用于本地，远程仍按下项处理。
- 已经应用旧迁移、结构与当前基线一致的数据库：先运行 `pnpm db:baseline --remote`（本地使用 `pnpm db:baseline --local`），核对完整 schema 后统一迁移记录；后续普通迁移会识别 `20261129-001.sql` 已应用。

对齐命令先比较所有业务表、索引和触发器，并将原迁移记录与结构保存到 Git 忽略的 `.wrangler/migration-baselines/`（目录 0700、文件 0600），然后只更新 `d1_migrations`，将已知的旧记录合并为一条新基线记录，不重建业务表或清空数据。结构不一致或存在未知迁移记录时停止，不能跳过校验直接标记成功。远端操作只使用 `wrangler.local.jsonc` 中的 DB；命令不发布 Worker。

后续迁移使用 `YYYYMMDD-NNN.sql` 命名，例如 `20261129-002.sql`；同日序号递增。普通备份恢复仍按前文流程进行。

`20261130-001.sql` 新增可空的活动 `eventType` 字段，普通部署会自动应用；本地执行 `pnpm db:migrate:local`。已有数据、活动 ID 和 FIT 索引均保留。字段保存 Garmin 返回的分类 key，例如 `race` 和 `training`；历史记录初始为空，需在设置页选择“运动记录”及对应历史范围重新同步。没有分类的活动不会根据名称猜测为比赛；某天任一活动为 `race` 时，首页热力图显示橙色 `#e69d65`。仅更新分类不会让已归档的 FIT 重新下载。`db:baseline` 仅用于旧迁移历史对齐，应在应用增量迁移前完成，已升级的数据库无需再次运行。

升级前备份 D1/R2 和独立 key，恢复到隔离目标测试。认证迁移由 Better Auth 官方 getMigrations 生成；运行 `node scripts/generate-auth-schema.mjs --check` 检查漂移，新变更按上述日期编号生成新迁移，禁止覆写已部署迁移。迁移必须向后兼容；Worker rollback 不会回滚数据库。数据回滚在维护状态下完成，验证后再开放流量。

Cloudflare 账户权限、免费/付费额度及使用条款以部署时官方文档为准；不承诺完全免费。首次大范围历史同步和 FIT 归档可能产生请求、CPU 和存储费用。

## 路线摘要升级与补全

1. 按现有流程备份 D1/R2，再执行增量迁移（新增 `20261130-002.sql`），然后部署 Worker/Web。不要重新执行历史 baseline 来替代增量迁移；baseline 工具只用于旧库初始化迁移记录的对齐，会拒绝包含后续 schema 的数据库。
2. 在“设置 → 数据同步”展开“补录历史”，点击“生成路线摘要”。此按钮同时补齐缺失摘要并重试失败项。每批最多处理 20 条已归档 FIT；开启自动同步后，既有每小时调度会继续处理历史。关闭自动同步时可手动继续下一批。无需重新向 Garmin 下载已有 FIT，也可处理已断开的历史连接。
3. 检查可用/无 GPS/等待/失败/未归档统计；失败可以再次点击“生成路线摘要”重试。通过任务取消接口停止本批会保留已生成数据；自动同步开启时，下一调度仍可能启动新批次，持续停止自动处理需关闭自动同步。未归档活动需先同步原始文件。
4. 原始 FIT 不会因摘要生成失败失效。过长/过复杂路线会明确报错，避免耗尽计算资源；容差和算法规则变更需升级生成器版本并重新回填。

现有备份导出整个 D1，自动包含新增表；R2 文件清单仍来自 ready 文件索引。摘要可从原始 FIT 重建。回滚时先停止路线作业及自动同步，再回退应用；保留新增表和原始文件，不执行 DROP TABLE。旧应用会忽略路线表。

上线前应在所用 Cloudflare 计划下用代表性 FIT 验证 CPU、响应延迟与路线误差；本地验证不能代替线上性能测量。首版没有公开路线分享功能，不应公开 D1 导出、R2 文件或摘要接口。

## 次账号同步

主账号沿用 `GARMIN_AUTH_MODE=credentials`、`GARMIN_REGION`、`GARMIN_EMAIL` 和 `GARMIN_PASSWORD`。次账号仅支持账号密码。即使配置了次账号，主账号使用 Personal API 时也不会向次账号写入。

- 将 `GARMIN_SECONDARY_REGION`（`CN` 或 `GLOBAL`）保存在 Worker Secrets、`wrangler.local.jsonc` 的 `vars` 或同名构建变量中，三选一。允许跨区使用相同邮箱，同区会校验并拒绝相同的 Garmin 用户。
- 将 `GARMIN_SECONDARY_EMAIL`、`GARMIN_SECONDARY_PASSWORD` 保存为 Worker Secrets，首次部署也可由构建 Secrets 提供。本地开发将这两个值和区域写入 `.dev.vars`。停用时清空区域并移除两处次账号 Secrets。已有 Worker Secrets 优先于构建值。
- 「设置 → 数据同步 → 上传到次账号」的两个开关分别保存。运动记录默认开启，上传的 FIT 或 GPX 可能包含位置和心率。无需开启 R2 归档。要复制更早的活动，手动补录对应日期。按主次账号和活动 ID 去重，已上传活动的后续编辑和删除不会同步。健康汇总、设备和训练指标不单独复制。
- 次账号会话单独加密保存。次账号要求 MFA 时无法后台登录。上传失败时查看活动任务的 `SECONDARY_*` 错误，修复后重新同步对应日期。主账号本地同步仍会继续。

### 可选的健康同步

次账号先配对支持健康数据的 Garmin 设备，否则上传可能返回 419。在「上传到次账号」开启「健康数据」。首次操作前默认值由 `GARMIN_SYNC_WELLNESS` 决定（默认 `false`），保存后以页面开关为准。「同步记录」按任务统计成功、跳过和失败数，旧记录未统计时显示「—」。

开启后，健康任务（含自动同步、初次同步和历史补录）按日期下载主账号的 Wellness ZIP，将其中全部 FIT 文件单向上传至次账号。无法只选择某一项指标。按账号和文件内容去重，当天新增文件会在下次覆盖该日期的任务中上传。关闭开关不会删除已上传的数据。

心率、静息心率、HRV、睡眠和压力等取决于源设备记录及 Garmin 的导入和计算，不能保证两端数值或历史趋势一致。健康汇总 JSON 不会写回。建议先补录一天，在次账号确认结果后再补录更长范围。
