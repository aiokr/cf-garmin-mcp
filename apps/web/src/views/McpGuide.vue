<script setup lang="ts">
import {
  mcpTools,
  scopeDefinitions,
  metricDefinitions,
  errorDefinitions,
} from "../lib/mcp-guide";

const sections = [
  ["tools", "工具清单"],
  ["rules", "参数规则"],
  ["scopes", "访问权限"],
  ["metrics", "指标定义"],
  ["response", "返回格式"],
  ["errors", "常见错误"],
];
const queryExample = JSON.stringify(
  {
    name: "query_activities",
    arguments: {
      activitiesType: "running",
      minDistanceKm: 5,
      maxAveragePace: 6,
      limit: 20,
    },
  },
  null,
  2,
);
const responseExample = JSON.stringify(
  {
    source: "garmin",
    units: {
      distance: "m",
      duration: "s",
      speed: "m/s",
      power: "W",
      heartRate: "bpm",
    },
    freshness: { lastSuccessfulSync: null },
    data: {},
  },
  null,
  2,
);
</script>

<template>
  <div class="mcp-guide">
    <div class="page-heading">
      <div>
        <span class="eyebrow">MCP REFERENCE</span>
        <h1>MCP 说明</h1>
        <p>让 AI 客户端在授权范围内，读取本实例已同步的 Garmin 数据。</p>
      </div>
      <RouterLink class="button secondary" to="/dashboard/mcp-service"
        >连接与授权</RouterLink
      >
    </div>

    <div class="guide-intro">
      <strong>{{ mcpTools.length }} 个只读工具</strong>
      <p>
        MCP（Model Context Protocol，模型上下文协议）让 AI
        通过统一的工具接口访问数据。本服务只读取已同步的数据，不触发同步，也不写入
        Garmin。
      </p>
      <p>
        客户端连接当前实例的 <code>/mcp</code> 地址，使用 Streamable HTTP，支持
        OAuth 或 PAT Key。连接地址、授权应用与密钥可在「MCP 服务」中管理。
      </p>
    </div>
    <nav class="guide-toc" aria-label="MCP 说明目录">
      <a v-for="[id, label] in sections" :key="id" :href="`#${id}`">{{
        label
      }}</a>
    </nav>

    <section id="tools" aria-labelledby="tools-heading">
      <h2 id="tools-heading">工具清单</h2>
      <p class="section-help">
        这里列出全部工具；客户端的 tools/list
        仅返回当前授权已具备全部必要权限的工具。展开查看输入参数与返回定义。
      </p>
      <details v-for="tool in mcpTools" :key="tool.name" class="tool-card">
        <summary>
          <span class="tool-summary"
            ><strong>{{ tool.title }}</strong
            ><code>{{ tool.name }}</code
            ><span>{{ tool.description }}</span></span
          >
        </summary>
        <div class="tool-body">
          <div class="required-scopes">
            <span>必要权限</span
            ><code v-for="scope in tool.scopes" :key="scope">{{ scope }}</code>
          </div>
          <h3>输入参数</h3>
          <dl v-if="tool.parameters.length" class="definition-list">
            <div v-for="parameter in tool.parameters" :key="parameter.name">
              <dt>
                <code>{{ parameter.name }}</code><span
                  class="parameter-status"
                  >{{
                    "required" in parameter && parameter.required
                      ? "必填"
                      : "可选"
                  }}</span
                >
              </dt>
              <dd>{{ parameter.definition }}</dd>
            </div>
          </dl>
          <p v-else>无参数，传入 <code>{}</code>。</p>
          <h3>返回 data</h3>
          <p>{{ tool.result }}</p>
        </div>
      </details>
    </section>

    <section id="rules" aria-labelledby="rules-heading">
      <h2 id="rules-heading">参数规则与调用示例</h2>
      <ul>
        <li>
          所有输入均为 JSON 对象，不接受定义之外的字段。日期格式为
          YYYY-MM-DD，以 Asia/Shanghai
          的当天计算默认范围，按数据保存的本地日期筛选。
        </li>
        <li>
          活动查询默认最近 7
          个日历日；健康趋势、睡眠、训练状态和跑步统计默认最近 30
          个日历日，均含今天。开始与结束日期分别应用默认值，范围必须有序且最多
          366 天。
        </li>
        <li>
          分页时保持全部筛选条件不变，将 nextCursor 原样作为 cursor
          传入。跨天分页建议显式填写
          startDate、endDate，避免默认日期变化使游标失效。
        </li>
        <li>
          活动查询输入距离为
          km、时长为分钟、配速为分钟/km；返回距离为米、时长为秒、速度为米/秒。
        </li>
      </ul>
      <p>
        以下是 tools/call 的 params 示例：查询最近 7 天内至少 5 km、平均配速
        6′00″/km 或更快的跑步活动。
      </p>
      <pre><code>{{ queryExample }}</code></pre>
    </section>

    <section id="scopes" aria-labelledby="scopes-heading">
      <h2 id="scopes-heading">访问权限</h2>
      <dl class="definition-list">
        <div v-for="[scope, definition] in scopeDefinitions" :key="scope">
          <dt>
            <code>{{ scope }}</code>
          </dt>
          <dd>{{ definition }}</dd>
        </div>
      </dl>
      <ul>
        <li>
          活动查询和详情：没有 location:read 时，name 替换为 sport_type；没有
          health:read 时，省略 avg_hr、max_hr、calories_kcal。
        </li>
        <li>
          活动分段：没有 health:read 时省略
          avg_hr。日常健康工具始终排除睡眠时长、睡眠评分及
          availability，睡眠需单独授权读取。
        </li>
      </ul>
    </section>

    <section id="metrics" aria-labelledby="metrics-heading">
      <h2 id="metrics-heading">指标定义与缺失数据</h2>
      <dl class="definition-list">
        <div v-for="[field, definition] in metricDefinitions" :key="field">
          <dt>
            <code>{{ field }}</code>
          </dt>
          <dd>{{ definition }}</dd>
        </div>
      </dl>
      <p>
        每日实际最低 /
        最高值与个人最佳范围含义不同。设备不支持、尚未同步或历史记录未补录的指标及范围为
        null，不根据已有曲线推算；真实的 0 不视为缺失。
      </p>
      <p>
        健康、睡眠和训练范围查询在已有连接时保留缺失日期；健康与训练的缺失日期行另带
        missing: true。无连接时返回空 items 和 connectionId: null。
      </p>
    </section>

    <section id="response" aria-labelledby="response-heading">
      <h2 id="response-heading">返回格式与数据时效</h2>
      <p>
        成功调用同时返回 content 文本（JSON 字符串）和
        structuredContent，承载相同对象。以下是公共结构，data 的内容随工具变化。
      </p>
      <pre><code>{{ responseExample }}</code></pre>
      <p>
        freshness.lastSuccessfulSync
        是所选连接最近成功同步时间，尚未成功同步时为 null。fetched_at
        是具体数据的采集时间；个人纪录的值需结合该条 unit 解读。
      </p>
    </section>

    <section id="errors" aria-labelledby="errors-heading">
      <h2 id="errors-heading">常见错误</h2>
      <p>
        工具执行失败时返回 isError: true，content 文本为
        <code>{"code":"错误码"}</code>。请求中的 token 无效、过期或已撤销时返回
        HTTP 401，需重新授权或配置有效密钥。
      </p>
      <dl class="definition-list">
        <div v-for="[code, definition] in errorDefinitions" :key="code">
          <dt>
            <code>{{ code }}</code>
          </dt>
          <dd>{{ definition }}</dd>
        </div>
      </dl>
    </section>
  </div>
</template>

<style scoped>
.mcp-guide {
  max-width: 1040px;
  padding-bottom: 24px;
  overflow-wrap: anywhere;
}
.guide-intro {
  padding: 20px 24px;
  background: var(--input);
  border: 1px solid var(--border-1);
  border-radius: var(--radius);
}
p,
li,
dd {
  color: var(--text-2);
  font-size: 13px;
  line-height: 1.85;
}
p + p,
.guide-intro p {
  margin-top: 8px;
}
.guide-toc {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 24px;
  padding: 20px 0;
  border-bottom: 1px solid var(--border-1);
  font-size: 13px;
}
.guide-toc a:hover {
  text-decoration: underline;
}
section {
  margin-top: 32px;
  scroll-margin-top: 88px;
}
h2 {
  margin-bottom: 12px;
  font-size: 18px;
  font-weight: 600;
}
h3 {
  margin: 20px 0 8px;
  font-size: 13px;
  font-weight: 600;
}
.section-help {
  margin-bottom: 16px;
}
.tool-card {
  border-bottom: 1px solid var(--border-1);
}
summary {
  padding: 18px 4px;
  cursor: pointer;
}
summary::marker {
  color: var(--text-2);
}
.tool-summary {
  display: inline-grid;
  gap: 5px;
  width: calc(100% - 28px);
  vertical-align: top;
}
.tool-summary strong {
  font-size: 14px;
  font-weight: 550;
}
.tool-summary > span {
  color: var(--text-2);
  font-size: 12px;
  line-height: 1.7;
}
code {
  font-family: var(--font-mono, monospace);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.tool-summary code {
  color: var(--text-2);
}
.tool-body {
  padding: 0 24px 22px;
}
.required-scopes {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.required-scopes code {
  padding: 3px 8px;
  border-radius: var(--radius);
  background: var(--list-hover);
}
.definition-list > div {
  padding: 12px 0;
  border-bottom: 1px solid var(--border-1);
}
.definition-list dt {
  margin-bottom: 4px;
}
.definition-list dd {
  margin: 0;
}
.parameter-status {
  margin-left: 10px;
  font-size: 11px;
  color: var(--text-2);
}
ul {
  padding-left: 20px;
  margin: 12px 0;
}
li + li {
  margin-top: 8px;
}
pre {
  max-width: 100%;
  overflow-x: auto;
  margin: 16px 0;
  padding: 20px;
  border: 1px solid var(--border-1);
  border-radius: var(--radius);
  background: var(--input);
  line-height: 1.8;
}
@media (max-width: 600px) {
  .page-heading {
    align-items: flex-start;
    flex-direction: column;
  }
  .guide-intro,
  pre {
    padding: 16px;
  }
  .tool-body {
    padding-inline: 4px;
  }
}
</style>
