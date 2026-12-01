# 安全边界与恢复

## 应用与授权

`/` 和 `/api/public/*` 为匿名可读的运动展示入口，仅开放原始活动标题、日期、运动类型、比赛标记、距离、时长、平均速度以及按日汇总的热力图。原始活动标题可能包含地点；不返回 Owner 身份、具体开始时间、连接信息、轨迹或文件；配速和平均心率由 Owner 独立开关控制，关闭后服务端省略对应字段；分页游标不包含 Owner ID。查询的 Owner 始终由实例状态确定，访客不能指定用户。已同步运动摘要默认公开，页面没有登录入口不构成访问控制。

管理者手动访问 `/dashboard/login`；`/dashboard` 及其他后台页面需要 Owner 会话，`/api/v1/*` 私人数据接口继续认证。OAuth 登录和授权页分别为 `/dashboard/login`、`/dashboard/consent`，MCP 协议地址仍为 `/mcp`。

常规公开注册在 Better Auth 配置和 HTTP handler 中关闭，D1 单用户约束阻止第二个用户。仅未初始化实例开放首次 Owner 创建：无需 bootstrap key，以名字、邮箱和密码创建；请求仍须通过规范 Origin、输入校验与限流。D1 batch 保证 user/account/永久初始化标志一起提交，并发时只能有一个请求成功；初始化后永久关闭创建入口。任何请求不能自报 user id、role 或加密上下文。

**首访抢占是明确的安全取舍：未初始化时，任何能访问该实例的人都可能先成为 Owner；规范 Origin 和限流并不能认证部署者。** 部署后应立即完成初始化，在此之前不要公开或分享 URL；需要保障时在外围限制所有入口，包括 workers.dev 和自定义域名。若已被抢占，不要通过删除用户或初始化标志重新开放创建，应由有 Cloudflare/数据库权限的部署者按维护恢复流程处置。

Cloudflare 部署脚本为缺失的 `BETTER_AUTH_SECRET` 和 `PROVIDER_ENCRYPTION_KEY` 生成独立安全随机值，并持久保存为 Worker Secret；已有 Secret 在重建/部署中保留，不因部署自动轮换。密钥不进入普通 vars、Git 或日志；provider key 必须安全备份，丢失后无法解密已有 Garmin token。不要将内部密钥作为首次创建 Owner 的人工输入，也不要保留对 `BOOTSTRAP_SECRET` 的依赖。

InstanceGuard 持久化限制初始化每分钟 5 次、登录 10 次、OAuth 协议 30 次，Better Auth 额外启用数据库限流。全实例限速可能暂时影响 Owner，可在外围再配置精确限流。

生产使用 HTTPS、Secure/HttpOnly/SameSite=Lax Cookie、Origin 校验、no-store、CSP 和请求体/区间/分页上限。公网应用密码重置和注册端点均不开放。业务错误仅含稳定 code/requestId，不返回上游响应和内部栈；应用 logger 和 Cloudflare observability 默认关闭，无内置遥测。启用平台日志前自行检查采集字段。

应用以 Worker 收到的请求 URL 为当前 origin，不读取固定 `APP_URL`，也不信任 Origin、Forwarded 或 X-Forwarded-* 来生成地址。Cloudflare 负责将已绑定域名的请求路由到 Worker；仅 localhost、127.0.0.1 和 IPv6 回环地址允许开发用 HTTP。浏览器写操作仍要求 Origin 与当前请求地址相同，MCP 仍校验 Origin 和 token 的 resource，允许多个入口不代表允许任意跨站调用。

## Garmin

原始密码/API Key 只来自 Cloudflare Secret bindings（模板由 `.dev.vars.example` 提示，只填所选模式的一组；本地为 gitignore 的 .dev.vars），Owner 登录后仍须在设置页连接和完成 MFA；数据库仅存 AES-256-GCM 衍生 token，随机 96-bit IV、版本化 key，AAD 绑定 Owner/connection/provider/region/purpose。原始凭据和 MFA code 不记录日志或写入浏览器存储。

MFA pending Cookie 加密保存在 DO，随机 challenge 绑定原会话，TTL 10 分钟、最多 5 次。配置或区服变更须重新验证，不同账号不能沿用旧连接。断开后清除密文和临时状态，暂停同步；环境凭据存在也不能自动重绑。

FIT 为私有 R2 对象，所有读取经 Owner 或 scope/归属校验。解析验证结构、CRC、大小、压缩比例和 SHA-256，轨迹从 Web 单独请求。OSM 瓦片请求会暴露浏览区域给瓦片提供方，GPS 轨迹本身在本应用渲染，不上传。底图请求单独使用 `strict-origin` 来源策略以满足 OSM 的识别要求，只发送站点 origin，不发送活动路径、编号或查询参数；其他请求保留页面的 `no-referrer` 策略。

## MCP

只读 OAuth 2.1 授权，S256 PKCE、精确 redirect URI 与 signed consent query、resource/scopes。动态客户端名称不可信，授权页显示 ID 和回调目的地，不加载第三方 logo。

每次 MCP 请求查询 D1 的 token hash、有效期、客户端、会话、Owner、consent 与 resource；所有工具再次检查所需 scope。普通活动裁剪 GPS、地点型标题和未授权心率/热量，睡眠单独授权。原始 FIT 仅 Web 下载，避免在当前 MCP 暴露复合敏感文件。

OAuth token 交换/刷新与撤销串行化，撤销只清除指定 Owner/client 的 token、consent 和未消费代码。不会注销其他客户端或 Garmin。已经读取的数据无法收回。

## 部署者恢复 Owner

仅有 Cloudflare 部署/数据库权限的人可操作。先进入维护状态阻止新登录，并备份数据库；脚本先清除现有 Owner 会话，再更新密码，维护期间不要允许并发登录。它不重新开放 bootstrap 或注册。

在权限 0600 的本地临时 JSON 文件写入 `{ "password": "至少8字符的新密码" }`，不要在命令参数、聊天或 shell 历史中写密码：

```sh
pnpm owner:recover --local < /private/tmp/protected-password.json
# 生产维护状态下显式使用 --remote。
```

脚本读取 stdin、用 Better Auth hashPassword 在本机散列，仅散列进入 0600 临时 SQL，执行后删除临时 SQL。操作后删除输入 JSON；验证旧会话、旧密码失败，新密码成功，再恢复流量。不要删除用户或 instance_state 来重置账户。

## 验收边界

本地测试使用合成健康、GPS 和凭据，不能证明 Garmin 服务当前可用。实际四组合认证、真实 MFA/续期、两个实际 AI 客户端的授权撤销、生产资源权限和空账户部署，均需在正式发布前另行验证。详见 implementation.md。

隐私位置和公开偏好保存在独立 `public_settings` 表，仅 Owner 会话可读取或修改；公开响应不返回隐私位置名称、坐标或半径。心率和轨迹默认关闭，配速默认开启以兼容原有展示。轨迹开关当前仅保存偏好，无公开轨迹接口。起终点裁剪函数保留中途经过和 GPS 分段；后续轨迹发布必须在服务端裁剪后重新计算边界等衍生数据，不能附带原始 bbox 或 FIT。隐私区不处理原始活动标题中可能包含的地点文字。
