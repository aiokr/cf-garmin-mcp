# cf-garmin-mcp

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/aiokr/cf-garmin-mcp)

独立、单用户、自托管的 Garmin 运动健康平台，提供 Vue 仪表盘和 Remote MCP。

根路由 `/` 为公开运动日志，最大宽度 960px，标题默认为 `Activity Log`，可在后台自定义。热力图上方以一个统计卡片展示累计跑步、本月跑步和跑步纪录；累计和本月统计包含次数、整小时时长与距离，本月附带相较上月的变化率。公开首页固定文案使用英文。热力图底部在 Race 图例右侧显示当前连续运动周数，周一为一周起点；连续计数跨年份保留，未运动周中断后重新计数。年份选择器在卡片右侧竖排，超出高度可滚动且隐藏滚动条。右侧跑步纪录卡展示全部历史的 1K、5K、10K、半马、全马最快时长和最长跑步距离，缺失值显示空值，关闭配速公开时隐藏最快时长。个人纪录使用同步的 Garmin PR，最长距离缺失时取已同步跑步活动的最大距离。纪录类型映射参考 [python-garminconnect](https://github.com/cyberjunky/python-garminconnect/blob/0.3.13/garminconnect/__init__.py#L1652)。热力图可切换年份；活动列表按日期倒序、每页 16 条展示全部运动，不提供筛选或公开详情页。公开接口返回原始活动标题、日期、运动类型、比赛标记、距离、时长与配速所需数据，配速和平均心率是否公开由后台「公开主页与隐私」设置控制。默认公开配速、隐藏心率；GPS 和 FIT 文件暂不公开。原始标题可能包含地点。已同步运动摘要会对访客公开。

公开主页不显示登录或后台入口。管理者需手动访问 `/dashboard/login`，首次在此创建唯一 Owner；登录后进入 `/dashboard`，其他后台页面统一位于 `/dashboard/…`。Remote MCP 地址仍为 `/mcp`。

隐私位置支持地图选点、经纬度输入和半径（50–5000 米），最多保存 20 个位置。首页无论是否登录均遵循公开设置：轨迹公开开关默认关闭，开启后优先展示 FIT / GPX 轨迹 SVG 缩略图；无可公开轨迹且心率公开开启时展示心率圆环；两项都关闭时不展示运动缩略图。公开缩略图使用服务端起终点裁剪，只移除隐私区内的起终点连续路段，中途经过保留，原始数据不修改。

## 功能

- Better Auth + D1：首次访问以邮箱密码创建唯一 Owner，无需初始化密钥；支持登录、退出、改密、部署者 CLI 恢复。初始化完成后永久关闭创建入口及公开注册。
- Garmin：Personal API / 环境变量账号密码两种模式，CN/GLOBAL 路由，Mobile SSO → DI OAuth2、MFA、加密 token、每连接 DO 串行续期和解绑。
- 数据：活动、每日健康、睡眠、训练指标、设备、纪录；D1 幂等摘要、私有 R2 FIT / GPX、CRC/SHA-256 校验、按需曲线/分段/轨迹。
- 同步：Cron + Workflows，最近 7 天优先、历史补录、重叠窗口、分流游标、限流退避、失败任务重试及归档修复。
- Dashboard：Overview、活动筛选/详情、健康/训练图表、OSM 轨迹、设置及任务状态；Base UI Vue、Lucide、Tripper Press 品牌明暗主题。无数据时保留空值。
- MCP：Streamable HTTP、OAuth discovery、动态客户端注册、S256 PKCE、资源与 scope 校验；独立授权清单、最近访问、即时撤销。
- 运维：根目录单 Worker 部署、官方迁移生成、CI、备份/空目标恢复、默认关闭日志遥测。

功能证据和未验收项见 [验收记录](docs/implementation.md)。

运动列表支持 256×256 SVG 缩略图；详情页仅保留 SVG 下载，不展示预览。生成规则：有 GPS 时按运动类型配色，保持路线方向和比例，并保留轨迹断点；无 GPS 时绘制径向心率外环、内曲线及 70 bpm 参考圆；内外环使用同一时间轴，跳过暂停及无效心率，按有效采样顺序平均分配角度并铺满 360°，不受运动是否满一小时影响。外环采用绝对 BPM 分档（<100、100–119、120–139、140–159、≥160），不代表 Garmin 个人训练区间；GPS 与心率均缺失或原始文件未归档时显示占位图。首次查看从已归档 FIT / GPX 按需生成，以活动来源、原始文件散列和算法版本缓存在私有 R2 的 `thumbnails/` 前缀下；后续源数据变化自动重新生成，无需重新同步历史活动。接口 `/api/v1/activities/:id/thumbnail.svg` 仅限 Owner 会话访问；公开缩略图通过 `/api/public/activities/:id/thumbnail.svg` 提供，遵循轨迹、心率开关与隐私位置，使用独立 R2 缓存。已生成 SVG 使用 `Cache-Control: private, max-age=2419200` 在浏览器缓存 28 日，未归档占位图不缓存；图片 URL 随源数据或公开设置变化更新。首页 Activities 去除外边框，按年切换并一次显示全年记录；桌面每行 12 个、手机每行 4 个缩略图，下方以 12px 字号居中显示 `YY.MM.DD` 日期与公里数；备份仍以原始 FIT / GPX 为准，恢复后按需重建缩略图。

支持 Garmin 设备记录的 FIT，以及从其他平台导入 Garmin Connect 后返回的 GPX（原文件或 ZIP）。ZIP 同时包含两种格式时优先 FIT；GPX 保留轨迹分段，可读取时间、海拔及心率/踏频/功率扩展，缺失字段保持空值。GPX 原件按 `.gpx` 存入私有 R2，详情下载显示真实格式，地图、缩略图、归档修复及备份恢复均兼容。升级后在「设置 → 同步」选择「原始文件」重试即可补齐此前 `FIT_MISSING_FROM_ARCHIVE` 的活动，无需删除运动记录。现有 `archive_fit` 设置和 `FIT_BUCKET` / `MAX_FIT_BYTES` 配置名称保持兼容，现同时适用于 FIT / GPX。

活动摘要保留 Garmin 的 `eventType` 分类（如 `race` 比赛、`training` 训练，缺失时为 `null`）。首页热力图中，当天只要有一场比赛便标为橙色 `#e69d65`，普通运动日仍按时长显示深浅；悬停可查看比赛场数。升级时自动应用新增字段迁移，旧活动需重新同步相应历史日期才能补齐分类。

## 一键部署

点击顶部的 [Deploy to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/aiokr/cf-garmin-mcp)，在浏览器中完成配置即可，无需安装本地开发工具。按钮会复制公开源仓库、创建资源、构建并发布；本项目会在迁移前确认 D1/R2 已就绪，补建缺失资源并自动写入 D1 UUID。完整云端流程仍待独立账户验收。

### 1. 准备账户与权限

- 准备 GitHub 和 Cloudflare 账户。官方按钮要求源仓库公开；私有仓库可通过 Cloudflare Workers Builds 连接自己的仓库，使用相同的构建/部署命令。
- 在 Cloudflare 控制台启用 R2，完成账户要求的开通步骤。自动建 Bucket 不能代替开通 R2。
- 配置账户的 `workers.dev` 子域名，或准备已绑定到此 Worker 的 HTTPS 自定义域名。
- 确认部署 API Token 对目标账户有 **D1 Write、Workers R2 Storage Write、Workers Scripts Write** 权限（控制台通常显示为相应的「编辑」权限）。默认构建 Token 未必包含 D1 权限，可在「My Profile → API Tokens」补齐或选择有权限的用户 Token，见[构建 Token 说明](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/#api-token)。

### 2. 填写 D1、R2 和运行配置

选择目标账户、复制后的仓库名称和 Worker 名称。使用项目**根目录**作为构建目录，确认构建命令为 `pnpm build`、部署命令为 `pnpm run deploy`；不要使用跳过迁移的裸 `wrangler deploy`。

在部署配置页为当前实例创建或选择独立资源，保留绑定名：

| 绑定         | 需要配置的内容                                    | 部署脚本的处理                                                                         |
| ------------ | ------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `DB`         | 实例专用 D1 数据库名称，默认 `cf-garmin-mcp`      | 使用平台已分配的 UUID；尚未分配时按准确名称查找或创建，写入 UUID，再执行全部待应用迁移 |
| `FIT_BUCKET` | 实例专用 R2 Bucket 名称，默认 `cf-garmin-mcp-fit` | 检查已有 Bucket，不存在则创建；确认 r2.dev 和公共自定义域名均未开启                    |

同一账户部署多个实例时，为每个实例选择不同的 D1、R2 和 Workflow 名称。复用资源表示继续使用其中已有数据；脚本不会清库或删除对象。明确配置的 D1 UUID 不可用时会停止，不会替换成新的空数据库。

无需配置 `APP_URL`：应用按当前请求自动识别地址，本地、workers.dev 和已绑定的 HTTPS 自定义域名均可使用；旧的 `APP_URL` 不再生效，部署准备时会从实例配置中清理。`PROVIDER_KEY_VERSION` 保持默认值。`GARMIN_AUTH_MODE`、`GARMIN_REGION` 也可在「Settings → Build → Build variables and secrets」设置同名变量，脚本会将它们写入此次部署配置：

| 名称                   | 值                                                                                                 |
| ---------------------- | -------------------------------------------------------------------------------------------------- |
| `PROVIDER_KEY_VERSION` | 保持默认 `1`；这是 Garmin token 加密密钥版本号，仅按密钥轮换流程才递增，不是 Garmin API 或应用版本 |
| `GARMIN_AUTH_MODE`     | 默认 `credentials`，或改为 `personal_api`                                                          |
| `GARMIN_REGION`        | 默认 `CN`，国际区账户改为 `GLOBAL`                                                                 |

日期统计与展示的时区固定为内置 `Asia/Shanghai`，活动轨迹使用内置 OSM 默认底图 `https://tile.openstreetmap.org/{z}/{x}/{y}.png`；Cloudflare 部署页无需填写 `APP_TIMEZONE` 或 `OSM_TILE_URL`，也不通过环境变量覆盖它们。

资源准备使用部署环境中的 `CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_API_TOKEN`。如构建环境未提供，在 Build variables and secrets 中补充目标账户 ID 和有上述权限的 Token；Token 作为**构建 Secret**保存，不要填进应用普通 vars。它们用于部署，不会作为运行时变量传入 Worker。

### 和风天气绑定（可选）

部署并登录后，在「设置 → 和风天气」填写控制台的专属 API Host（仅主机名）与 API Key，保存后自动同步天气。账号需要 GeoAPI 城市搜索、城市实时天气和天气时光机的调用权限。日历预报还需要城市每日预报权限。[和风天气文档](https://dev.qweather.com/docs/)说明接口权限、费用和额度。API Key 使用实例的 `PROVIDER_ENCRYPTION_KEY` 加密存入 D1，不会回传前端。更换 Host 时必须重新填写 Key。解除绑定会删除凭据及缓存，保留已入库天气。

同步 Garmin 活动时，系统在任务完成前按活动起点查询并写入天气。缺少起点时，归档 FIT / GPX 会使用第一个有效轨迹点。GeoAPI 提供城市和时区。Cron 每小时 02 分检查最近 11 天的活动，每批最多 200 条，失败请求至少间隔 6 小时自动重试。

每小时 02 分按最近一次已定位的训练城市缓存实时天气。当日活动取开始时间相邻两个整点中最近的可用实况（`source=qweather_snapshot`），等距时取较早者，保留实际观测时间。首次使用或异地训练缺少相邻实况时等待历史数据。次日按训练地点当地时间，用[天气时光机](https://dev.qweather.com/docs/api/time-machine/time-machine-weather/)返回的开始所在小时数据（`source=qweather`）替换，并清理该城市当天的整点缓存。每日预报按城市和当地日期缓存，后台保留未来 10 天预报，日历显示今天及未来 7 天。天气服务失败不影响 Garmin 活动和文件保存。

新增迁移 `apps/worker/migrations/20261210-001.sql` 创建 `weather_settings`、`activity_weather` 和 `weather_cache`。训练天气记录温度（°C）、相对湿度（%）、风向/角度、风力等级、风速（km/h）、天气文字/代码、匹配时刻、来源及许可元数据。历史天气按城市/日期缓存 24 小时；GeoAPI 地理信息不缓存。补录历史可选择「训练天气」，主动补录/重试不受自动同步的 6 小时间隔限制。活动详情及 MCP `get_activity` 的 `weather` 字段可读取数据，只有 `status=ready` 时用于分析；公开主页不返回天气。此功能不要求将用户 Host、Key 或 Location ID 写入源码。

### 3. 填写 Garmin 凭据（模式二选一）

Cloudflare 模板从 `.dev.vars.example` 读取 Garmin Secret 提示。按 `GARMIN_AUTH_MODE` **只填写其中一组**；如果在控制台补充，使用 Worker 的「Variables & Secrets」，不要混入上一节的构建变量。

| 模式                  | 需要填写的 Secret                                       |
| --------------------- | ------------------------------------------------------- |
| `credentials`（默认） | `GARMIN_EMAIL` + `GARMIN_PASSWORD`，Garmin 原始账号密码 |
| `personal_api`        | `GARMIN_PERSONAL_API_KEY`，主账号邮箱和密码留空         |

**可选：单向同步到第二个 Garmin 账号**

保留现有主账号变量。将 `GARMIN_SECONDARY_REGION` 设为次账号所在区（`CN` 或 `GLOBAL`），在 Worker Secrets 或本地 `.dev.vars` 中成对填写 `GARMIN_SECONDARY_EMAIL` 和 `GARMIN_SECONDARY_PASSWORD`。三项留空即关闭。主账号使用 `personal_api` 时不会上传。

在「设置 → 数据同步 → 上传到次账号」分别开关运动记录和健康数据。默认上传运动文件（含轨迹），健康数据默认关闭。开关适用于自动同步、手动同步和历史补录。详见[自托管说明](docs/self-hosting.md#次账号同步)。

内部 `BETTER_AUTH_SECRET`（应用认证）和 `PROVIDER_ENCRYPTION_KEY`（Garmin token 加密）由 Cloudflare 部署脚本使用安全随机数自动生成，作为 Worker Secret 持久保存，不要求在模板中输入。后续部署保留已有值，不会每次构建重新生成或自动轮换；请勿删除它们。同一 Worker 的部署应串行执行，避免同时首次生成密钥。加密密钥应单独安全备份，丢失后已有 token 密文无法恢复。Secret 不写入普通 vars、Git、浏览器或构建日志。

### 4. 部署并初始化

云端流程包括：**安装依赖及构建 → 准备 D1/R2 → 验证配置、准备并保留内部 Secret → 对远程 DB 应用迁移并发布 Worker**。平台已创建资源时直接确认和复用，后续重建也使用相同资源。准备、权限检查或迁移失败会停止发布；修正控制台配置后重试。

部署日志出现 `Deployment resources ready.` 后，在 Cloudflare 控制台确认 Worker 的访问地址。手动打开该地址的 `/dashboard/login`，设置名字、邮箱和至少 8 个字符的密码创建唯一 Owner，**无需 bootstrap key 或其他初始化密钥**。登录后仍需在设置页连接 Garmin、完成 MFA（如有）并同步，再配置下方的 MCP 客户端。自定义域名需要另外完成 Worker 域名绑定，自动准备不会管理 DNS。

**首访抢占风险：未初始化实例没有部署者身份校验，任何能访问创建页面的人都可能先创建 Owner。** 部署完成后立即初始化，在此之前不要分享 URL；需要更强保证时，在外围限制访问并覆盖 workers.dev、自定义域名等全部入口。Origin 校验和限流不能消除抢占风险。Owner 创建成功后，永久初始化标志和单用户约束会关闭后续创建，恢复走部署者维护流程。

## 从零开始：本地运行

完整流程为：准备工具 → 获取源码 → 配置密钥和 Garmin → 初始化本地数据库 → 创建 Owner → 连接并同步。只做本地开发时无需创建远程 Cloudflare 资源；需要公网访问和远程 MCP 时，继续下方「从零开始：部署到 Cloudflare」。获取源码并进入项目目录后，其余命令均在项目根目录执行，适用于 PowerShell 和常见 Unix shell。

### 1. 准备工具并获取源码

先安装 Git 和 Node.js **24.12+**（包含 npm），再安装本项目锁定版本的 pnpm：

Windows 使用 nvm-windows 时，在 PowerShell 或 CMD 中运行 `nvm install 24`，再运行 `nvm use 24`。切换 Node.js 后，在该版本下安装 pnpm。如果 PowerShell 限制运行脚本，下文的 `npm` 和 `pnpm` 可分别写成 `npm.cmd` 和 `pnpm.cmd`。从其他系统迁移项目时，请在 Windows 上按锁文件重新安装依赖，避免复制 `node_modules`。

```sh
npm install --global pnpm@10.33.0
git --version
node --version
pnpm --version

git clone https://github.com/aiokr/cf-garmin-mcp.git
cd cf-garmin-mcp
pnpm install --frozen-lockfile
```

确认 Node.js 版本不低于 `24.12.0`、pnpm 为 `10.33.0`。当前仓库为私有，克隆前需让 Git 使用有仓库访问权限的 GitHub 账户；如果已经获取源码，直接进入项目目录安装依赖即可。Wrangler 随项目依赖安装，后续用 `pnpm exec wrangler` 调用，无需全局安装。

### 2. 生成本地密钥并配置 Garmin

```sh
pnpm secrets:local
```

此命令在根目录生成 `.dev.vars`，包含两个独立随机值：`BETTER_AUTH_SECRET`（应用认证）、`PROVIDER_ENCRYPTION_KEY`（Garmin token 加密）；首次创建 Owner 不需要初始化密钥。脚本请求设置文件权限 0600，不输出密钥；Windows 上还需依靠文件 ACL 控制访问。若文件已存在，脚本会拒绝覆盖，请直接编辑现有文件；不要复制空模板覆盖已生成的值，也不要提交或在聊天中发送 `.dev.vars`。

在已忽略的 `.dev.vars` 中按需追加以下本地变量，覆盖公共模板的默认值：

| 配置项             | 本地配置                                                                 |
| ------------------ | ------------------------------------------------------------------------ |
| `GARMIN_AUTH_MODE` | 二选一：`credentials`（当前默认）或 `personal_api`                       |
| `GARMIN_REGION`    | 按 Garmin 账户所属区域选择 `CN`（中国区，当前默认）或 `GLOBAL`（国际区） |

本地无需配置地址，开发时访问 `http://localhost:5173`。浏览器写操作的 Origin 必须与当前访问地址一致。本地也使用内置固定时区 `Asia/Shanghai` 和 OSM 默认底图，无需配置时区或瓦片地址；`PROVIDER_KEY_VERSION` 保持默认 `1`，仅密钥轮换时才修改。

然后在 `.dev.vars` 中追加所选模式的凭据。使用 `credentials` 时填写 Garmin 账号密码：

```dotenv
GARMIN_EMAIL=你的Garmin登录邮箱
GARMIN_PASSWORD=你的Garmin原始密码
```

使用 `personal_api` 时改填已有的 Garmin Personal API Key：

```dotenv
GARMIN_PERSONAL_API_KEY=你的GarminPersonalAPIKey
```

两种模式互斥，只填写其中一组；Personal API Key 需要自行准备，与本项目的 MCP PAT Key 无关。不填写 Garmin 凭据也可先初始化并登录 Web，连接和同步需配置正确凭据。密码保留原始字符串，不裁剪或转码；原始密码/API Key 不写入 D1、R2、浏览器或日志。

### 3. 初始化本地数据库并启动

```sh
pnpm db:migrate:local
pnpm dev
```

本地开发使用 Wrangler 模拟的 D1、R2 等资源，状态保存在 `.wrangler/state`；无需将配置中的全零 D1 UUID 替换为远程 UUID。迁移命令执行项目已有的建表迁移，不需要手动创建表。

已有开发数据库若仍使用 `0001_*` 等旧迁移记录，`pnpm db:migrate:local` 会先将完整 SQL 备份保存到 `.wrangler/migration-baselines/`，在副本中校验并补齐缺失字段、转换旧活动 ID，再应用当前迁移并对齐记录。同一 Garmin 活动跨连接的相同副本会合并，保留可用 FIT 引用和原 R2 路径；内容冲突或未知结构会停止。无需删除 `.wrangler/state` 或手动标记迁移成功。

`pnpm dev` 同时启动 Wrangler 后端和 Vite 前端，无需先构建前端。开发时访问 `http://localhost:5173`，Vue 和样式修改会热更新，页面中可打开 Vue DevTools 开发工具栏。Vite 将 `/api`、`/mcp` 和 `/.well-known` 代理到 `127.0.0.1:8787`，保留浏览器的 Host，让认证来源校验和 OAuth 地址与当前访问地址一致。前端端口被占用时会报错，不会自动切换端口。

保持终端运行，按 Ctrl+C 同时停止前后端；修改 `.dev.vars` 或 Wrangler 配置后重启此命令。也可在两个终端分别运行 `pnpm dev:worker` 和 `pnpm dev:web`。开发后端只使用 `apps/web/public` 作为静态资源目录；`pnpm dev:preview` 在 `http://localhost:8787` 提供构建后的页面和 API，用于预览静态产物，此模式没有前端热更新和开发工具栏，前端修改后需重新构建。

### 4. 创建 Owner 并完成首次同步

1. 手动打开 [本地管理登录页](http://localhost:5173/dashboard/login)，未初始化时显示「创建账户」。
2. 设置名字、登录邮箱和至少 8 个字符的密码，无需初始化密钥。此账户是本应用唯一 Owner，与 Garmin 登录凭据独立；任何能访问未初始化实例的人均可抢先创建，尤其不要在初始化前将本地服务暴露到公网。
3. 创建后使用刚设置的邮箱和密码登录。进入「设置 → Garmin 连接」连接账号；若提示 MFA，在页面提交本次验证码。
4. 在设置页发起同步，查看「同步记录」中的状态，再到总览和运动记录页检查数据。先验证最近数据，再按需补录历史；Personal API 模式不支持训练同步，相关指标可能为空，详见[同步与存储](docs/self-hosting.md#同步与存储)。

本地和生产使用独立数据库与密钥，部署后需要重新创建 Owner、连接 Garmin；上述步骤不会自动上传本地数据。

### 5. 开发检查

```sh
pnpm check                 # lint、Web/Worker/测试类型检查、完整构建、Workers 测试
pnpm build                 # Vue + Worker dry-run，不上传、不部署
node scripts/generate-auth-schema.mjs --check
```

## 连接 AI 客户端

当前提供 11 个 MCP 工具，完整名称、用途、参数、权限和返回格式见 [MCP 工具清单](docs/mcp.md)。

在支持远程 MCP 的客户端添加 `https://你的域名/mcp`，按 OAuth 登录并选择权限。应用名称是客户端自报信息；授权页同时显示 client ID 和回调目的地。也可在 Web 的「MCP 服务 → PAT Key」创建个人访问密钥，在客户端的 PAT_key / Bearer Token 配置中填写（请求头 `Authorization: Bearer <PAT_key>`）。密钥仅显示一次，可选择权限和有效期、随时撤销；与 OAuth 共用连接地址。

| Scope             | 数据                        |
| ----------------- | --------------------------- |
| `profile:read`    | 基本资料                    |
| `activities:read` | 活动摘要、分段、统计、纪录  |
| `health:read`     | 步数、心率、HRV 等日常健康  |
| `sleep:read`      | 睡眠时长和评分              |
| `training:read`   | VO₂ Max、准备度、负荷       |
| `location:read`   | 与活动权限共同读取 GPS 轨迹 |
| `offline_access`  | 允许受控刷新授权            |

没有位置权限时，活动名称替换为运动类型，避免地点型标题泄露位置；没有健康权限时裁剪心率和热量。FIT 原始文件当前仅通过 Web Owner 会话下载，`files:read` 为保留 scope，没有 MCP 文件工具。MCP 不触发同步，不写 Garmin，也不内置 AI 聊天。

撤销某应用会原子清除它的 access/refresh token、consent 和未消费授权码；不影响其他应用、Web 会话或 Garmin 连接。每次 MCP 请求读取 D1 权威状态，不使用离线 JWT 撤销缓存。已读取的数据无法收回。

## 从零开始：部署到 Cloudflare

先完成上方工具安装、获取源码和 `pnpm install --frozen-lockfile`。部署需要 Cloudflare 账户、可用的 Workers/D1/R2/Workflows 资源及相应额度；先在控制台启用 R2，并确认账户的 `workers.dev` 子域名。不承诺完全免费，完整维护说明见[自托管文档](docs/self-hosting.md)、[安全与恢复](docs/security.md)和[架构](docs/architecture.md)。

本节介绍 **CLI 手动部署**，与按钮的云端部署是两条路径。手动部署也无需先生成本地 `.dev.vars`、初始化本地数据库或启动 `pnpm dev`；直接完成以下生产配置即可。

### 1. 登录并创建实例配置

```sh
pnpm exec wrangler login
pnpm exec wrangler whoami
pnpm deploy:config
```

按浏览器提示授权，使用 `whoami` 确认当前 Cloudflare 账户。`deploy:config` 仅在文件缺失时从公共模板创建 `wrangler.local.jsonc`，不联网、不创建资源，也不覆盖已有实例配置。此文件已加入 `.gitignore`；账户 ID、域名和资源 ID 都放在这里，`wrangler.jsonc` 保持通用模板。D1/R2 会在部署时自动查找或创建；R2 保持私有，不启用公共访问。

### 2. 填写生产配置

编辑根目录 `wrangler.local.jsonc`，保留现有绑定和迁移配置，仅按部署目标调整：

| 配置位置                                       | 要填写的值                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------ |
| `name`                                         | Worker 名称，默认 `cf-garmin-mcp`                                  |
| `d1_databases[0].database_id`                  | 新实例保留全零占位值，由部署准备自动解析；已有实例填写真实 D1 UUID |
| `d1_databases[0].database_name`                | 此实例专用数据库名称                                               |
| `r2_buckets[0].bucket_name`                    | 此实例专用私有 Bucket 名称                                         |
| `vars.PROVIDER_KEY_VERSION`                    | 保留默认 `1`，仅轮换 Garmin token 加密密钥时按维护流程递增         |
| `vars.GARMIN_AUTH_MODE` / `vars.GARMIN_REGION` | 与所选凭据、Garmin 账户区域一致                                    |

默认配置已启用 `workers_dev`，可直接使用上述 Worker 名称与账户子域名组成的地址；若使用自定义域名，只需在 Cloudflare 配置对应 Worker 的域名绑定，应用自动识别访问地址。资源名称冲突时使用新名称，并同步更新配置；不要更改代码依赖的 `DB`、`FIT_BUCKET` 等 binding 名。

### 3. 配置部署凭据和 Garmin Secret

内部 `BETTER_AUTH_SECRET` 和 `PROVIDER_ENCRYPTION_KEY` 由 Cloudflare 部署脚本按缺失创建并作为 Worker Secret 持久保存，后续部署复用已有值；不需要手动生成或上传，也不需要 `BOOTSTRAP_SECRET`。本地 CLI 自动复用 `pnpm exec wrangler login` 的登录态；只有一个账户时自动识别账户 ID，无需额外创建 API Token。有多个账户时，通过 `CLOUDFLARE_ACCOUNT_ID` 或 `wrangler.local.jsonc` 的 `account_id` 指定目标。Workers Builds / CI 仍必须显式配置账户 ID 和具有上述权限的 `CLOUDFLARE_API_TOKEN`；不要将部署 Token 写入普通 vars 或提交到 Git。`.dev.vars` 只供本地使用，不会随部署自动上传。

再按 `GARMIN_AUTH_MODE` 上传**一组** Garmin 凭据。`credentials` 模式：

```sh
pnpm exec wrangler secret put GARMIN_EMAIL --config wrangler.local.jsonc
pnpm exec wrangler secret put GARMIN_PASSWORD --config wrangler.local.jsonc
```

或 `personal_api` 模式：

```sh
pnpm exec wrangler secret put GARMIN_PERSONAL_API_KEY --config wrangler.local.jsonc
```

如果以后切换模式，先用 `pnpm exec wrangler secret delete <旧Secret名称> --config wrangler.local.jsonc` 删除旧模式的 Garmin 凭据，再上传新模式凭据，避免两组同时存在。

### 4. 构建、迁移并发布

```sh
pnpm run deploy
```

`build` 构建 Vue 并执行 Worker dry-run，不上传。`pnpm run deploy` 会先重新构建 Vue，确保发布当前源码对应的页面；随后自动复用本地 Wrangler 登录态，准备或复用 D1/R2 和内部 Secret，再校验配置、对远程 **DB binding** 应用迁移并发布 Worker。也可先运行 `pnpm deploy:prepare`，只完成认证与资源准备；`pnpm validate:deploy` 可在准备后单独检查配置。无需另外手动执行远程迁移，也不要求 Git commit 或 push；部署使用当前本地文件，包括未提交的修改。日期口径固定为内置 `Asia/Shanghai`，地图使用内置 OSM 默认底图，无需配置时区或瓦片地址。当前独立 Cloudflare 账户部署和 Workflows 实际创建仍待验收，状态见[验收记录](docs/implementation.md)。

准备结果只写入 `wrangler.local.jsonc`，远程迁移和发布均显式使用 `--config wrangler.local.jsonc`；本地开发和测试仍使用公共模板及 `.dev.vars`。远程备份、恢复和 Owner 密码重置也使用实例配置，缺失时直接报错，不回退到模板。升级后若公共模板增加绑定或迁移配置，需同步到已有实例配置；部署不会覆盖你的完整本地配置。

部署准备会将旧版默认 Cron 自动迁移为一条 `2,5,15,30 * * * *`，保留自定义或已禁用的计划。Cloudflare 免费账户的 5 条 Cron 限额由整个账户共享；若其他 Worker 已占满，仍需为本实例腾出一个名额。

### 5. 初始化并验证线上实例

部署完成后立即打开 Worker 的访问地址，以名字、邮箱和至少 8 个字符的密码创建唯一 Owner，无需初始化密钥。初始化前不要分享地址，任何可访问者都可能抢占；必要时对全部入口加外围访问限制。重新登录后在设置页连接 Garmin、完成 MFA（如有）并发起同步。确认登录、退出和同步记录正常，再按上方「连接 AI 客户端」配置访问地址 + `/mcp` 并验证所授权的数据可读。

D1 初始化标志会永久阻止重复创建 Owner；后续账户恢复使用[安全与恢复](docs/security.md)中的维护流程。本地开发与远端部署切换时无需修改地址配置。

## 备份与维护

```sh
pnpm backup --local --output .wrangler/backups/manual
pnpm restore --local --persist-to .wrangler/restore-test --from .wrangler/backups/manual
```

备份包括一致的 D1 快照及其中引用的 FIT，逐文件校验散列；恢复仅允许空数据库，并清除旧会话和 OAuth token。独立备份 provider 加密密钥。远程操作必须显式传入 `--remote`，详见文档。

## 目录

```text
apps/web/                 Vue + Vite + Base UI Vue + Lucide + ECharts + MapLibre
apps/worker/src/          Hono / Better Auth / Garmin / DO / Workflows / MCP
apps/worker/migrations/   认证、业务、约束与维护表
packages/shared/         Zod 与 API 类型
scripts/                 Secret、迁移、部署校验、恢复、备份
tests/                  合成数据和 Workers 集成测试（无真实凭据）
 docs/                   架构、部署、安全与验收
wrangler.jsonc           公共模板及 D1/R2/DO/Workflow/Cron/Assets 绑定
wrangler.local.jsonc     实例配置，由脚本生成、已忽略；远程操作统一使用
```

## License

[MIT](LICENSE)。第三方许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。本项目不隶属于 Garmin；使用者应遵守 Garmin 的适用条款。无验证码绕过、TLS 指纹模拟或跨认证模式自动切换。
