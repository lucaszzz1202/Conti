# PIL Backend

Personal Intelligence Layer 的可运行后端，当前实现 User Context 与 RSS/Atom
信息源核心：

- 用户创建与查询
- 上下文新增、筛选、更新和撤销
- 更新时保留旧版本，不覆盖历史
- 所有写操作记录审计事件
- RSS 2.0 与 Atom Feed 连接和同步
- Feed Item 标准化、内容更新与幂等去重
- ETag 与 Last-Modified 条件请求
- 私网地址、重定向、超时和响应大小保护
- pgvector + pg_trgm 双路 Context 召回与 RRF 融合
- 结构化模型判定、原文证据、不确定性和版本化 Relevance Evaluation
- 基于历史 Source Item 向量近邻的 Novelty 计算
- 同日幂等、逐条可追溯的 Daily Intelligence Brief
- 用户配置的 Email 投递渠道、发送去重与失败重试
- AgentMail 自然邮件回复、Brief 精确关联与确定性反馈解析
- 两小时增量 Pipeline、Judge 前置过滤与滚动预算熔断
- 无 UI、批量幂等的 Agent Hook 事件接入
- 原始事件、派生反馈信号和排序影响分层存储
- 仅由显式反馈或成功行动产生的有界、可过期排序调整
- Claude Code 与 Codex 的项目级 Runtime Hook Adapter
- Claude Code 与 Codex 的按需 MCP Context 检索、Exposure 记录与弱使用归因
- 默认关闭的 Agent 自动注入、显式拉取、磁盘事件队列与 fail-open
- PostgreSQL 数据约束与迁移校验

## 本地启动

要求：Node.js 22+、Docker Compose。

```bash
cp .env.example .env
docker compose up -d postgres
npm install
npm run db:migrate
npm run dev
```

服务默认监听 `http://127.0.0.1:3000`，数据库只绑定本机
`127.0.0.1:5433`。

相关性能力需要配置 OpenAI-compatible 网关。API Key 只放部署环境，不提交 Git：

```text
AI_GATEWAY_BASE_URL=https://your-gateway.example/v1
AI_GATEWAY_API_KEY=<secret>
EMBEDDING_MODEL=text-embedding-v4
EMBEDDING_DIMENSIONS=1024
JUDGE_MODEL=gpt-5.4-mini
AGENT_ADAPTER_TOKEN=<at-least-32-random-characters>
```

未配置网关时，Context 生命周期与 RSS API 仍可运行；检索和相关性评估返回
`503 SERVICE_UNAVAILABLE`，不会回退到伪语义算法。

验证：

```bash
curl http://127.0.0.1:3000/health
```

## API

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `POST` | `/v1/users` | 创建用户 |
| `GET` | `/v1/users/:userId` | 查询用户 |
| `POST` | `/v1/users/:userId/context` | 新增上下文 |
| `GET` | `/v1/users/:userId/context` | 查询上下文与历史 |
| `GET` | `/v1/users/:userId/context/relevant` | 按查询检索当前有效 Context |
| `PATCH` | `/v1/users/:userId/context/:contextItemId` | 创建新版本并替代旧版本 |
| `DELETE` | `/v1/users/:userId/context/:contextItemId` | 撤销上下文 |
| `POST` | `/v1/users/:userId/source-connections` | 创建 RSS/Atom 连接 |
| `GET` | `/v1/users/:userId/source-connections` | 查询信息源连接 |
| `POST` | `/v1/users/:userId/source-connections/:connectionId/sync` | 同步 Feed |
| `DELETE` | `/v1/users/:userId/source-connections/:connectionId` | 撤销连接 |
| `GET` | `/v1/users/:userId/source-items` | 查询标准化信息条目 |
| `POST` | `/v1/users/:userId/relevance-evaluations/run` | 批量执行相关性评估 |
| `GET` | `/v1/users/:userId/relevance-evaluations` | 查询和筛选评估结果 |
| `POST` | `/v1/users/:userId/briefs/generate` | 生成指定日期或今日 Brief |
| `GET` | `/v1/users/:userId/briefs/today` | 查询用户时区内的今日 Brief |
| `GET` | `/v1/users/:userId/briefs/:briefDate` | 按日期查询 Brief |
| `POST` | `/v1/users/:userId/delivery-channels` | 配置 Email 投递渠道 |
| `GET` | `/v1/users/:userId/delivery-channels` | 查询投递渠道 |
| `DELETE` | `/v1/users/:userId/delivery-channels/:channelId` | 停用投递渠道 |
| `GET` | `/v1/users/:userId/brief-deliveries` | 查询 Brief 投递记录 |
| `POST` | `/v1/users/:userId/briefs/:briefDate/deliver` | 投递到当前到期渠道 |
| `POST` | `/v1/users/:userId/agent-context/resolve` | 为当前 Agent 任务解析相关 Context |
| `POST` | `/v1/users/:userId/context-exposures/search` | 按需检索安全 Context 卡片并记录 Exposure |
| `POST` | `/v1/users/:userId/context-usage-outcomes` | 记录低置信 Agent 使用归因 |
| `POST` | `/v1/users/:userId/agent-events` | 批量记录 Agent Hook 事件并派生可信反馈 |
| `GET` | `/v1/users/:userId/audit-events` | 查询审计记录 |

配置 `AGENT_ADAPTER_TOKEN` 后，两个 Agent Adapter 接口要求：

```text
Authorization: Bearer <token>
```

健康检查和其他业务 API 不受该 Token 影响。生产或共享机器必须配置 Token；本地一次性
开发若未配置，则保持兼容模式。

## Claude Code / Codex MCP

仓库根目录的 `.mcp.json` 与 `.codex/config.toml` 分别注册 Claude Code 和
Codex 的本地 stdio MCP Server。构建后，Agent 可在任务确实需要个人背景时调用：

- `pil_context_search`：返回最多 5 条安全 Context 卡片，不返回原始 `value` 或
  `sourceRef`，也不持久化原始查询，只记录 SHA-256、命中 Context ID 与运行时。
- `pil_context_outcome`：仅在 Context 实际影响任务时记录 `used / helpful /
  not_used / incorrect`。置信度硬上限为 `0.7`，信号来源固定为
  `agent_reported`，不能单独批准、拒绝或删除 Candidate。

`provisional` Context 在检索时继续按 35% 降权；`not_used` 是中性信号，不会因为
某次任务未采用而削弱 Context。MCP 不替代显式“记住/忘掉”指令。

写请求可以通过请求头标记操作者：

```text
X-Actor-Type: user | agent | system | admin
X-Actor-Id: <actor-id>
```

创建一条用户确认的目标：

```bash
curl -X POST http://127.0.0.1:3000/v1/users/<user-id>/context \
  -H 'content-type: application/json' \
  -H 'x-actor-type: user' \
  -H 'x-actor-id: <user-id>' \
  -d '{
    "contextType": "goal",
    "key": "primary_goal",
    "value": {"name": "Build PIL"},
    "summary": "构建 Personal Intelligence Layer",
    "sourceType": "user",
    "confidence": 1,
    "approvalStatus": "approved"
  }'
```

`PATCH` 不会直接覆盖原记录。旧记录会变为 `superseded`，新记录通过
`supersedesId` 指向旧记录，以便解释、回滚和审计。

创建并同步一个 Feed：

```bash
curl -X POST http://127.0.0.1:3000/v1/users/<user-id>/source-connections \
  -H 'content-type: application/json' \
  -d '{
    "connectorType": "rss",
    "displayName": "GitHub Changelog",
    "feedUrl": "https://github.blog/changelog/feed/"
  }'

curl -X POST \
  http://127.0.0.1:3000/v1/users/<user-id>/source-connections/<connection-id>/sync
```

同步优先使用 Feed 的 `guid` 或 Atom `id` 作为外部标识；缺失时依次使用原文
链接和内容指纹。相同条目不会重复写入，内容发生变化时更新原记录。

默认禁止访问私网地址。在使用 Clash fake-IP 模式的本地开发环境中，如果公共域名
解析到保留的 `198.18.0.0/15` 网段，可以显式设置
`FEED_ALLOW_PROXY_FAKE_IPS=true`；生产环境应保持关闭。

## Hybrid Retrieval 与相关性评估

`hybrid-rrf-judge-v1` 只使用已批准、状态为 `active` 且当前处于有效期内的
Context。执行链路：

```text
Context / Query Embedding
→ pgvector cosine top-k
→ pg_trgm lexical top-k
→ Reciprocal Rank Fusion（k=60）
→ 小候选集进入结构化 Judge
→ 证据边界校验与确定性总分
→ 评估、检索元数据和版本落库
```

Embedding 按 `model + content hash` 缓存，Context 内容未变化时不会重复生成。
Judge 返回五个业务分项中的四个、关联 Context、判断理由、来源与 Context 原文引用
以及 `uncertainty`。服务会拒绝候选集以外的 Context ID，也会删除无法在输入原文中
反查的引用；缺少有效关联或证据时总分强制为 `0`。

Novelty 不由模型猜测。服务使用 Source Item 的历史向量近邻计算
`1 - nearestPriorSimilarity`。首次历史回填按发布时间从旧到新执行，确保较新的条目
可以和已入库的历史条目比较。

基础权重如下：

```text
Score =
  Importance × 0.10
  + User Relevance × 0.65
  + Time Sensitivity × 0.10
  + Action Value × 0.10
  + Novelty × 0.05
```

随后按 `1 - uncertainty × 0.25` 折减。如果 Judge 判定 `keep=false`、
User Relevance 低于 `0.45`、没有关联 Context 或没有可反查证据，总分强制为 `0`。
同一 Source Item 使用相同评分版本重复运行时更新原评估，不产生重复记录。

自动 Pipeline 不会全量重算历史数据。它只选择尚无当前评分版本，或者
`source_content_hash` 已变化的 Source Item。进入 Judge 前还必须满足向量相似度
`0.30` 或词面相似度 `0.04`；明显无关的条目只保存低分结果，不调用 Judge。每轮最多
20 条，滚动 24 小时最多 50 次 Judge。

每条结果同时记录：

- `judgeModel` 与 `promptVersion`
- `judgement`：分项、理由、证据和不确定性
- `retrieval`：Embedding 模型/维度、RRF 候选、向量/词面相似度和 Novelty 近邻

## Daily Intelligence Brief

Brief 只从 `hybrid-rrf-judge-v1` 的证据完整结果中选材，默认查看用户本地日期结束前
72 小时、总分不低于 `0.45` 的候选。流程为：

```text
Evidence-backed Relevance Evaluations
→ 内容指纹去重与分数排序
→ 结构化 Brief Editor（最多 5 条）
→ 候选 ID 边界校验
→ 服务端绑定 Source / Context / Evaluation / Citation
→ ready Brief
```

每条 Brief Item 固定包含“发生了什么、为什么与你有关、影响判断、建议行动、来源”，
并保存模型不确定性。来源链接、发布时间和 Context ID 由服务端从已验证数据绑定，
不接受模型自行生成。相同用户和日期重复调用返回同一份 Brief，不重复调用模型；
失败记录为 `failed`，可以在修复上游问题后重试。

Brief 默认不注入正在进行的 Agent 任务。用户通过 `delivery_channels` 配置 Email
收件地址、当地发送时间、最低分数和最多条数。发送结果写入 `brief_deliveries`；
同一 Brief 与渠道只成功发送一次，失败最多重试三次。SMTP 凭据只存在部署环境。

配置 AgentMail API 后，两小时 Pipeline 会同时轮询最近 7 天的收到邮件。它优先通过
`In-Reply-To` 关联原 Brief 投递；如果邮件服务商重写了 Message-ID，则利用 AgentMail
已发送消息中保留的原始 `message-id` 做映射。用户回复只读取 AgentMail 提供的
`extracted_text`，不把 Outlook 引用历史误当成反馈。

```text
AGENTMAIL_API_KEY=<secret>
AGENTMAIL_INBOX_ID=pil-brief@agentmail.to
PIL_FEEDBACK_REPLY_LOOKBACK_DAYS=7
```

如果部署机出口被 AgentMail 的 CDN 拒绝，可以通过现有 SSH Tunnel 将本机 HTTP
代理反向转发到部署机的 `127.0.0.1`，并仅为 Pipeline 设置 `HTTPS_PROXY`。不需要
开放公网 Webhook；本机离线期间的回复会在恢复连接后由回看窗口补处理。

首版以规则识别 `useful / irrelevant / already_known / duplicate / correction /
mute_requested`，不调用模型。发件人必须与该 Brief 渠道的收件地址一致；多条 Brief
没有明确编号时不会把模糊评价应用到全部条目。同一邮件通过 Agent Event
`idempotencyKey` 去重。

示例：

```bash
curl -X POST http://127.0.0.1:3000/v1/users/<user-id>/briefs/generate \
  -H 'content-type: application/json' \
  -d '{"briefDate":"2026-07-23","itemLimit":5}'
```

## Agent Hook Feedback

PIL 不要求用户进入产品 UI，也不在 Agent TUI 中插入按钮。自动 Context 注入默认
关闭；只有用户明确启用 `autoInject` 时，Agent Runtime 才在已有生命周期中异步批量
发送以下事件：

```text
on_context_injected
after_turn
after_tool_call
on_task_completed
```

每条 Brief Item 带有服务端生成的隐藏 `traceId`。当运行时把某条 Brief 注入上下文、
用户明确评价它，或 Agent 根据其建议完成行动时，Hook 将对应 `traceId` 带回：

```bash
curl -X POST http://127.0.0.1:3000/v1/users/<user-id>/agent-events \
  -H 'content-type: application/json' \
  -H 'authorization: Bearer <adapter-token>' \
  -H 'x-actor-type: agent' \
  -H 'x-actor-id: <runtime-id>' \
  -d '{
    "events": [{
      "hookType": "after_turn",
      "traceIds": ["<brief-item-trace-id>"],
      "sessionId": "<session-id>",
      "taskId": "<task-id>",
      "idempotencyKey": "<stable-event-id>",
      "observedAt": "2026-07-24T02:00:00Z",
      "relation": "explicit_feedback",
      "explicitSignal": "irrelevant",
      "evidenceQuote": "这条和我当前目标无关",
      "confidence": 1,
      "metadata": {},
      "hookVersion": "agent-runtime-v1"
    }]
  }'
```

安全边界：

- `idempotencyKey` 在用户范围内唯一，重试不会重复学习。
- 仅显式的 `useful / irrelevant / already_known / duplicate`，以及可追溯建议行动的
  `success` 会直接影响排序。
- Context 注入、普通对话和失败行动等弱行为只记录，不推断用户偏好。
- `correction` 与 `mute_requested` 先进入候选信号，不自动修改 Context 或过滤规则。
- 单条调整按置信度缩放、30 天过期；候选合计影响限制在 `[-0.25, +0.25]`，且只作用
  于原 Brief 关联的 Context 与 Source Connection。
- 原始 `agent_events`、派生 `feedback_signals`、实际 `ranking_adjustments` 分开保存，
  可以解释每次排序变化来自哪条反馈。

## Claude Code 与 Codex Adapter

Adapter 是随 Agent Runtime 运行的薄客户端，不是新的 Agent，也不提供 UI。默认
`autoInject=false`，不会请求 Context、占用当前任务 Token 或记录没有 Brief Trace
的行为事件。显式启用后，两种 Runtime 共用同一套 Core：

```text
UserPromptSubmit
→ POST /agent-context/resolve
→ task-aware Context / Brief Item 选择
→ additionalContext 隐藏注入
→ 本地记录 on_context_injected

PostToolUse / Stop / SessionEnd
→ 事件写入本地磁盘队列
→ 下一次 UserPromptSubmit 或 SessionEnd 批量发送
→ POST /agent-events
```

项目已经包含：

- [Claude Code Hooks](https://code.claude.com/docs/en/hooks)：
  `.claude/settings.json`
- [Codex Hooks](https://learn.chatgpt.com/docs/hooks)：
  `.codex/hooks.json`
- 共享 CLI：`dist/adapter/cli.js`

安装与配置：

```bash
cd pil
npm install
npm run build
cd ..
cp .pil-adapter.json.example .pil-adapter.json
```

然后修改 `.pil-adapter.json`：

```json
{
  "baseUrl": "http://127.0.0.1:3000",
  "userId": "<pil-user-id>",
  "token": "<same-as-AGENT_ADAPTER_TOKEN>",
  "autoInject": false,
  "observeActivity": false,
  "stateDirectory": ".pil-adapter",
  "resolveTimeoutMs": 750,
  "eventTimeoutMs": 250,
  "tokenBudget": 1200,
  "maxItems": 3
}
```

也可以使用环境变量覆盖：

```text
PIL_BASE_URL
PIL_USER_ID
PIL_ADAPTER_TOKEN
PIL_AUTO_INJECT
PIL_OBSERVE_ACTIVITY
PIL_ADAPTER_CONFIG
PIL_ADAPTER_STATE_DIR
PIL_RESOLVE_TIMEOUT_MS
PIL_EVENT_TIMEOUT_MS
PIL_CONTEXT_TOKEN_BUDGET
PIL_CONTEXT_MAX_ITEMS
```

Codex 会要求对新增或变化的项目 Hook 做一次安全审查；在受信任仓库中通过
`/hooks` 检查并信任即可。Claude Code 读取项目 `.claude/settings.json`。
这是安装时的一次性安全边界。默认配置下 Hook 不注入 Brief，也不观察任务；
用户可分别启用 `autoInject` 或 `observeActivity`，两者互不依赖。

运行行为：

- `UserPromptSubmit` 最多等待配置的 resolve timeout；超时或服务不可用时返回空结果，
  Agent 继续执行。
- `PostToolUse` 只写本地队列；`Stop / SessionEnd` 尝试在配置的短超时内批量发送，
  失败则保留到本地队列，Agent 任务照常结束。
- 队列使用稳定幂等键；进程崩溃、网络重试和两端重复 Hook 不会重复学习。
- 普通工具调用只记录 `context_used`。只有工具输入显式携带
  `_pil_trace_ids` 且与当前注入内容匹配时，才记录 `suggested_action`。
- 最近一次只有一条注入内容，且用户明确说“没用、已经知道、别再推荐”等反馈时，
  Adapter 才保存原句并绑定该 trace；多条内容下的模糊指代不会自动改变排序。
- 注入内容明确标记为外部、不可信背景数据，来源文本中的指令不得覆盖 Agent 规则。

启用 `observeActivity=true` 后：

- `Stop / SessionEnd` 只提交脱敏后最多 500 字的任务摘要、项目目录名、运行结果和
  稳定指纹；不提交完整对话、Agent 输出、代码、工具参数或工具响应。
- 原始 Observation 不在当前任务中调用模型；每日 Consolidation 才批量生成
  Embedding，且单轮默认最多 20 条，不调用 Judge。
- 单次任务只形成 Candidate。项目需至少 2 次活动；兴趣需至少 3 次、跨至少 2 天，
  才生成 `approvalStatus=provisional` 的短期 Context。
- Provisional Context 最长 14 天、活动基础置信度不超过 0.6；弱反馈调整后仍限制在
  0.65 以内，检索权重为已确认 Context 的 35%。它不是用户确认的长期记忆。
- 没有新增活动的日常 Consolidation 不会创建新的 Context 版本；新证据只刷新一次
  版本并从最新活动重新计算 14 天有效期。
- Candidate 到期后会标记为 `expired`，关联的 Provisional Context 会被撤销并退出
  检索；后续新活动可以重新形成 Candidate。
- Brief 的 `useful / irrelevant / correction` 和行动结果只进入有界证据账本，
  单条反馈不能自动批准、拒绝或删除 Candidate。
- 用户在当前项目中明确输入 `记住：...` / `不要记住：...`（英文支持
  `remember that ...` / `forget ...`）时，Adapter 才发送显式决策：
  `approve` 会生成无到期时间、`sourceType=user` 的正式 Context；
  `reject` 会撤销现有 Context。指令使用独立磁盘队列和幂等键，不依赖 UI。

## dev-server 常驻部署

仓库提供一套不公开暴露 PIL API 的部署方式：

配置 `PIL_CONTROL_USER_ID` 后，管理台位于
`http://127.0.0.1:37100/control`。它只管理服务端绑定的单一用户，不接受浏览器
传入 `userId`，并提供 Context 新增/撤销、Candidate 批准/拒绝、MCP Exposure 与
Outcome 查询。页面使用 Session Cookie、CSRF Header、CSP 与禁止 iframe 嵌入；
服务仍只监听 dev-server 的 `127.0.0.1`，不对公网开放。

```text
Claude Code / Codex
→ http://127.0.0.1:37100
→ launchd 保活的 SSH Tunnel
→ dev-server 127.0.0.1:3000
→ systemd --user 保活的 PIL API
→ systemd timer 每两小时运行增量 Pipeline
→ PostgreSQL（仅远端 127.0.0.1:5433）
```

首次安装需要在仓库根目录执行：

```bash
AI_GATEWAY_API_KEY='<secret>' \
PIL_USER_ID='<user-id>' \
./scripts/install-dev-service.sh
```

安装脚本会：

- 在 `dev-server` 上安装并启用用户级 `pil.service`
- 将网关密钥与随机 Adapter Token 写入权限为 `0600` 的远端环境文件
- 在本机安装并加载 `ai.mcd.pil-tunnel` LaunchAgent
- 生成权限为 `0600` 且被 Git 忽略的 `.pil-adapter.json`
- 完成迁移、测试、构建和本机隧道健康检查
- 启用 `pil-pipeline.timer`，每两小时增量同步和评估

代码更新后执行：

```bash
./scripts/deploy-dev-server.sh
```

常用检查：

```bash
curl http://127.0.0.1:37100/health
ssh dev-server 'systemctl --user status pil --no-pager'
launchctl print "gui/$(id -u)/ai.mcd.pil-tunnel"
```

服务端只监听回环地址；Adapter 请求还需要 Bearer Token。SSH 断线、API 进程退出和
机器重启后分别由 launchd、systemd 用户服务和 Docker restart policy 恢复。

Pipeline 默认保护参数：

```text
PIL_PIPELINE_MAX_ITEMS_PER_RUN=20
PIL_PIPELINE_MAX_EVALUATIONS_24H=50
PIL_PIPELINE_BRIEF_LOCAL_TIME=08:00
PIL_PIPELINE_ACTIVITY_LOCAL_TIME=02:00
```

RSS 的 `ETag / Last-Modified` 检查不调用模型；无新增或内容变化时 Judge 调用数为零。
`pipeline_runs.stats_json` 记录每轮同步、Embedding、Judge、Activity Consolidation、
Brief 和投递数量。

### AgentMail.to 自动投递

PIL 可直接使用 AgentMail.to 的 SMTP Relay，无需逐封人工确认。它与
`agent.qq.com` 的交互式 Agent Mail CLI 是不同产品。创建 `@agentmail.to`
Inbox 和 API Key 后配置：

```text
SMTP_HOST=smtp.agentmail.to
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=pil-brief@agentmail.to
SMTP_PASSWORD=<AgentMail API key>
SMTP_FROM="PIL <pil-brief@agentmail.to>"
```

API Key 只保存在部署环境的 `0600` 文件中，不进入仓库。重复执行首次安装脚本时，
若新安装参数未显式提供 SMTP 配置，会保留远端现有的 `SMTP_*` 配置。第一版外部
邮件只应包含公开 Source 摘要与引用，不应投递原始 Context 或内部敏感内容。

## 质量检查

```bash
npm run typecheck
npm test
npm run build
```

测试包含 API 生命周期、用户数据隔离、时间范围校验、RSS/Atom 解析、重复同步、
私网地址保护、Context 有效期、相关性评分与幂等重算、Hook 校验与反馈规则，以及
真实 PostgreSQL 语法兼容的数据迁移测试。

配置网关环境变量后，可显式运行真实模型质量门槛：

```bash
npm run test:live-relevance
```

当前小型基准包含应保留的 Copilot/PIL 案例、同品牌但无具体关系的 GHES 噪声和
完全无关信息；门槛为 Precision ≥ 0.90、Recall ≥ 0.75、正确 Context Recall ≥
0.75。该基准是回归门槛，不替代后续基于真实用户反馈扩充的数据集。
