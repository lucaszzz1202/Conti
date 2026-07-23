# PIL V0.2 技术架构与数据模型

> 在 Daily Intelligence Brief 用户价值已经验证的基础上，将 PIL 从人工或半自动服务升级为可持续运行、可解释、可扩展的个人智能系统。

**文档类型：** 技术方案 / 数据模型 / 工程启动文档
**版本：** V0.2
**状态：** 准备开发
**日期：** 2026-07-23
**上游文档：** Personal Intelligence Layer、PIL MVP V0.1 项目启动与验证方案

---

## 1. 阶段结论

Daily Intelligence Brief 的核心用户价值已由项目发起人确认完成验证。本阶段不再重复验证“用户是否需要个性化情报”，而是解决以下工程问题：

1. 如何稳定维护用户的目标、项目、偏好和状态
2. 如何接入并标准化多个外部信息源
3. 如何判断一条信息为什么与某位用户有关
4. 如何生成可追溯、可解释、可反馈的 Brief
5. 如何从反馈中形成候选 Memory，并避免错误记忆污染
6. 如何在保护用户数据的前提下，为未来的 MCP、Skill 和 API 接入打基础

V0.2 的核心交付不是“更多内容”，而是一条能够稳定运行的闭环：

```text
User Context
    + External Information
    ↓
Relevance Evaluation
    ↓
Insight and Action
    ↓
Daily Brief
    ↓
User Feedback
    ↓
Context Update / Candidate Memory
```

---

## 2. V0.2 产品范围

### 2.1 必须交付

| 模块 | V0.2 目标 |
|---|---|
| User Context | 可维护用户 Profile、Goal、Project、Interest、Preference 和 Constraint |
| Source Ingestion | 接入至少两类真实信息源，并保留原始来源 |
| Relevance Engine | 输出相关性分数、关联对象和判断理由 |
| Brief Engine | 自动生成每日 Brief，支持去重、排序和数量控制 |
| Feedback | 记录有用、无用、已行动、不再推荐及补充说明 |
| Memory Candidate | 从用户表达和反馈中产生候选记忆 |
| Memory Approval | 用户可批准、拒绝、修改和撤销记忆 |
| Delivery | 通过一个稳定渠道发送或展示 Brief |
| Observability | 能够定位采集、评分、生成和发送失败 |
| Privacy | 支持查看、导出和删除用户数据 |

### 2.2 暂不交付

- 企业组织架构和复杂 RBAC
- 完整通用 Knowledge Graph 平台
- 任意第三方 Agent 的开放市场
- 自动执行高风险外部操作
- 将用户反馈直接用于自动训练基础模型
- 大规模公开互联网爬虫
- 多区域部署和复杂计费系统

### 2.3 首个运行边界

V0.2 先服务一个真实用户，但所有核心表必须包含 `user_id`，服务边界必须支持后续扩展到多用户，避免把个人数据写死在 Prompt、代码或配置文件中。

---

## 3. 架构原则

### 3.1 来源与推断分离

系统必须区分三类数据：

| 类型 | 含义 | 示例 |
|---|---|---|
| Source Fact | 可追溯的外部事实或用户原话 | 用户明确说“我正在做 PIL” |
| Derived Observation | 模型基于证据生成的判断 | PIL 当前处于产品化阶段 |
| Approved Memory | 经用户确认、允许长期使用的信息 | 用户批准“PIL 是当前优先项目” |

Derived Observation 不能在没有确认的情况下伪装成用户事实或长期 Memory。

### 3.2 Context 不是一个大文本

User Context 应由带类型、来源、时间和状态的结构化记录组成。Prompt 中使用的 Context 是按任务动态组装的结果，不是数据库里唯一的一段用户简介。

### 3.3 Memory 不是模型训练

反馈、候选记忆和长期记忆用于检索、排序、Prompt 构建和个性化判断，不等同于自动训练或微调模型。

### 3.4 所有结论可追溯

Brief 中的每一条内容至少能够追溯到：

- 原始信息来源
- 使用了哪些 User Context
- 相关性判断结果
- 生成时间和模型版本
- 用户后续反馈

### 3.5 默认最小权限

数据源、用户上下文、Memory 和外部操作分别授权。读取某个来源不等于允许长期保存，也不等于允许对外执行操作。

---

## 4. 总体技术架构

```text
┌──────────────────────────── Experience Layer ────────────────────────────┐
│ Daily Brief UI │ Delivery Channel │ Feedback UI │ Context Management UI │
└───────────────────────────────────┬───────────────────────────────────────┘
                                    │
┌──────────────────────────── Application Layer ───────────────────────────┐
│ Brief Orchestrator │ Context Service │ Memory Service │ Feedback Service │
└───────────────────────────────────┬───────────────────────────────────────┘
                                    │
┌──────────────────────────── Intelligence Layer ──────────────────────────┐
│ Relevance Engine │ Insight Engine │ Action Generator │ Deduplication     │
└───────────────────────────────────┬───────────────────────────────────────┘
                                    │
┌────────────────────────────── Data Layer ─────────────────────────────────┐
│ PostgreSQL │ pgvector │ Object Storage │ Job Queue │ Audit Log           │
└───────────────────────────────────┬───────────────────────────────────────┘
                                    │
┌──────────────────────────── Integration Layer ───────────────────────────┐
│ RSS │ GitHub │ Calendar │ Manual Input │ Future MCP / API Connectors     │
└───────────────────────────────────────────────────────────────────────────┘
```

### 4.1 服务划分

V0.2 不需要立即拆成多个独立微服务。建议先采用模块化单体加异步 Worker：

```text
PIL API
├── auth
├── context
├── sources
├── relevance
├── briefs
├── feedback
├── memory
└── audit

PIL Worker
├── source_sync
├── content_normalization
├── relevance_scoring
├── brief_generation
├── delivery
└── memory_consolidation
```

当某个模块出现独立扩缩容、权限隔离或稳定性需求时，再拆成服务。

---

## 5. 核心数据流

### 5.1 信息采集

```text
Connector
    ↓
Raw Source Item
    ↓
Normalize
    ↓
Canonical Source Item
    ↓
Deduplicate
    ↓
Candidate Pool
```

每条 Source Item 必须保留 `source_url`、`source_type`、`published_at`、`fetched_at` 和内容指纹。

### 5.2 相关性判断

```text
Candidate Source Item
    + Active Goals
    + Active Projects
    + Interests
    + Constraints
    + Recent Feedback
    ↓
Relevance Evaluation
    ↓
score + reasons + related_context_ids + actionability
```

### 5.3 Brief 生成

```text
High-Relevance Items
    ↓
Cluster and Deduplicate
    ↓
Rank
    ↓
Generate Explanation and Action
    ↓
Safety and Source Check
    ↓
Daily Brief
```

### 5.4 反馈闭环

```text
User Feedback
    ├── useful → reinforce ranking preference
    ├── not_useful → record negative signal
    ├── acted → record action conversion
    ├── mute_topic → update explicit preference
    └── correction → create context correction
```

反馈首先改变召回与排序参数。只有当反馈包含稳定事实、目标或明确偏好时，才生成 Candidate Memory。

---

## 6. 核心领域模型

```text
User
├── Profile
├── Goal
├── Project
├── Interest
├── Preference
├── Constraint
├── Memory
└── Source Connection

Source Connection
└── Source Item
    └── Relevance Evaluation
        └── Brief Item
            └── Feedback Event

Candidate Memory
└── Approved Memory
```

### 6.1 Context 类型

| Context Type | 说明 | 是否默认长期保存 |
|---|---|---|
| Identity | 用户角色和稳定身份 | 需要确认 |
| Goal | 有目标状态和时间范围的目标 | 需要确认 |
| Project | 正在推进的项目及阶段 | 需要确认 |
| Interest | 长期或阶段性兴趣 | 候选后确认 |
| Preference | 内容、表达和交互偏好 | 明确表达后可保存 |
| Constraint | 时间、预算、权限等约束 | 需要确认 |
| Decision | 已作出的重要决策 | 需要确认 |
| Recent State | 短期状态 | 默认设置有效期 |

---

## 7. 数据库设计

建议使用 PostgreSQL 作为主数据存储，使用 pgvector 支持语义召回。原始大文本、附件和解析结果可放入对象存储。

### 7.1 users

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 用户主键 |
| status | VARCHAR | active / suspended / deleted |
| timezone | VARCHAR | Brief 生成与发送时区 |
| locale | VARCHAR | 语言和区域 |
| created_at | TIMESTAMPTZ | 创建时间 |
| updated_at | TIMESTAMPTZ | 更新时间 |

### 7.2 context_items

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | Context 记录主键 |
| user_id | UUID | 所属用户 |
| context_type | VARCHAR | identity / goal / project / interest / preference / constraint / decision / state |
| key | VARCHAR | 结构化字段名称 |
| value_json | JSONB | 结构化值 |
| summary | TEXT | 供展示和检索的摘要 |
| source_type | VARCHAR | user / connector / agent / system |
| source_ref | VARCHAR | 原话、页面、任务或事件引用 |
| confidence | NUMERIC | 可信度 |
| approval_status | VARCHAR | pending / approved / rejected |
| effective_from | TIMESTAMPTZ | 生效时间 |
| effective_to | TIMESTAMPTZ | 失效时间 |
| supersedes_id | UUID | 被替代的旧记录 |
| created_at | TIMESTAMPTZ | 创建时间 |
| updated_at | TIMESTAMPTZ | 更新时间 |

关键约束：

- 所有 Context 必须有来源
- 短期状态必须有有效期
- 修改长期事实时保留替代关系，不直接覆盖历史
- 未批准的记录不能作为确定事实展示

### 7.3 source_connections

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 连接主键 |
| user_id | UUID | 所属用户 |
| connector_type | VARCHAR | rss / github / calendar / manual |
| display_name | VARCHAR | 用户可识别的名称 |
| status | VARCHAR | active / error / revoked |
| scopes_json | JSONB | 已授权范围 |
| credential_ref | VARCHAR | 凭据引用，不存明文凭据 |
| last_synced_at | TIMESTAMPTZ | 最近同步时间 |
| created_at | TIMESTAMPTZ | 创建时间 |

### 7.4 source_items

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 信息主键 |
| connection_id | UUID | 来源连接 |
| external_id | VARCHAR | 来源侧唯一 ID |
| source_type | VARCHAR | 信息类型 |
| source_url | TEXT | 原始链接 |
| title | TEXT | 标题 |
| content_text | TEXT | 标准化文本 |
| metadata_json | JSONB | 来源元数据 |
| published_at | TIMESTAMPTZ | 发布时间 |
| fetched_at | TIMESTAMPTZ | 获取时间 |
| content_hash | VARCHAR | 去重指纹 |
| embedding | VECTOR | 语义向量 |

唯一约束建议：

```text
(connection_id, external_id)
或
(source_url, content_hash)
```

### 7.5 relevance_evaluations

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 评估主键 |
| user_id | UUID | 目标用户 |
| source_item_id | UUID | 被评估信息 |
| score | NUMERIC | 总相关性分数 |
| importance_score | NUMERIC | 信息本身重要性 |
| user_relevance_score | NUMERIC | 与用户目标的相关性 |
| time_sensitivity_score | NUMERIC | 时间敏感度 |
| action_value_score | NUMERIC | 行动价值 |
| novelty_score | NUMERIC | 新颖度与去重结果 |
| related_context_ids | UUID[] | 使用的 Context |
| reasons_json | JSONB | 可解释理由 |
| model_version | VARCHAR | 模型和 Prompt 版本 |
| created_at | TIMESTAMPTZ | 评估时间 |

### 7.6 briefs

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | Brief 主键 |
| user_id | UUID | 所属用户 |
| brief_date | DATE | Brief 日期 |
| status | VARCHAR | generating / ready / delivered / failed |
| summary | TEXT | Brief 总结 |
| generation_version | VARCHAR | 生成版本 |
| delivered_at | TIMESTAMPTZ | 发送时间 |
| created_at | TIMESTAMPTZ | 创建时间 |

唯一约束：

```text
(user_id, brief_date)
```

### 7.7 brief_items

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | Brief Item 主键 |
| brief_id | UUID | 所属 Brief |
| source_item_id | UUID | 原始信息 |
| relevance_evaluation_id | UUID | 相关性评估 |
| rank | INTEGER | 展示顺序 |
| what_happened | TEXT | 发生了什么 |
| why_it_matters | TEXT | 为什么与用户有关 |
| impact_type | VARCHAR | opportunity / risk / watch / no_action |
| suggested_action | TEXT | 建议行动 |
| citations_json | JSONB | 来源和时间 |
| created_at | TIMESTAMPTZ | 创建时间 |

### 7.8 feedback_events

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 反馈事件主键 |
| user_id | UUID | 用户 |
| brief_item_id | UUID | 对应 Brief Item |
| feedback_type | VARCHAR | useful / not_useful / acted / mute_topic / correction |
| comment | TEXT | 用户补充说明 |
| metadata_json | JSONB | 设备、渠道等信息 |
| created_at | TIMESTAMPTZ | 反馈时间 |

反馈事件采用追加写，不直接覆盖历史反馈。

### 7.9 memory_candidates

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 候选记忆主键 |
| user_id | UUID | 所属用户 |
| memory_type | VARCHAR | fact / goal / project / interest / preference / decision |
| proposed_value_json | JSONB | 候选内容 |
| evidence_json | JSONB | 证据列表 |
| importance | NUMERIC | 重要程度 |
| confidence | NUMERIC | 可信度 |
| status | VARCHAR | pending / approved / rejected / expired |
| expires_at | TIMESTAMPTZ | 候选过期时间 |
| created_at | TIMESTAMPTZ | 创建时间 |
| reviewed_at | TIMESTAMPTZ | 审核时间 |

### 7.10 audit_events

| 字段 | 类型 | 说明 |
|---|---|---|
| id | UUID | 审计事件主键 |
| user_id | UUID | 相关用户 |
| actor_type | VARCHAR | user / agent / system / admin |
| actor_id | VARCHAR | 操作者 |
| action | VARCHAR | read / create / update / delete / export / deliver |
| resource_type | VARCHAR | 数据对象类型 |
| resource_id | UUID | 数据对象 |
| detail_json | JSONB | 变更摘要 |
| created_at | TIMESTAMPTZ | 发生时间 |

---

## 8. Memory 状态机

```text
Observed
    ↓
Candidate
    ├── rejected
    ├── expired
    └── approved
            ↓
          active
            ├── superseded
            ├── revoked
            └── expired
```

### 8.1 候选记忆触发条件

- 用户明确表达稳定事实、目标、项目或偏好
- 用户纠正系统对自己的理解
- 同一主题跨时间重复出现
- 项目状态发生明确变化
- 用户对某类内容持续给出一致反馈

### 8.2 禁止自动转为长期记忆的情况

- 模型单次推断
- 无法追溯来源的信息
- 一次性的情绪或短期状态
- 涉及敏感信息但没有明确授权
- 与现有 Memory 冲突且未完成确认

### 8.3 Memory 合并规则

1. 查找相同类型和相似语义的现有 Memory
2. 判断是新增、更新、冲突还是重复
3. 冲突时保留两个版本并请求用户确认
4. 更新时创建 `supersedes_id`，不直接抹除历史
5. 周期性检查过期目标、项目阶段和短期状态

---

## 9. Relevance Engine

V0.2 建议使用可解释的分阶段评分，而不是只让模型返回一个总分。

```text
Final Score =
    Importance
  × User Relevance
  × Time Sensitivity
  × Action Value
  × Novelty
```

每个维度先标准化到 `0～1`。具体权重通过线上反馈调整，但所有版本必须记录在 `model_version` 或 `scoring_version` 中。

### 9.1 输出结构

```json
{
  "score": 0.86,
  "importance": 0.78,
  "user_relevance": 0.94,
  "time_sensitivity": 0.72,
  "action_value": 0.88,
  "novelty": 0.91,
  "related_context_ids": [
    "goal_001",
    "project_003"
  ],
  "reasons": [
    "与用户当前优先项目直接相关",
    "可能影响本周技术方案"
  ],
  "suggested_action_type": "test"
}
```

### 9.2 排序保护

- 同一事件的重复来源只保留一个主条目
- 同一主题每日设置数量上限
- 已标记“不再推荐”的主题默认排除
- 没有可靠来源的内容不得进入正式 Brief
- 无法解释与用户关系的内容不得进入前 5 条

---

## 10. API 设计

### 10.1 Context

```http
GET    /v1/context
POST   /v1/context/items
PATCH  /v1/context/items/{id}
DELETE /v1/context/items/{id}
GET    /v1/context/relevant?q={query}
```

### 10.2 Sources

```http
GET    /v1/source-connections
POST   /v1/source-connections
POST   /v1/source-connections/{id}/sync
DELETE /v1/source-connections/{id}
```

### 10.3 Brief

```http
POST /v1/briefs/generate
GET  /v1/briefs/today
GET  /v1/briefs/{date}
POST /v1/brief-items/{id}/feedback
```

### 10.4 Memory

```http
GET  /v1/memory-candidates
POST /v1/memory-candidates/{id}/approve
POST /v1/memory-candidates/{id}/reject
GET  /v1/memories
PATCH /v1/memories/{id}
DELETE /v1/memories/{id}
```

### 10.5 数据权利

```http
POST /v1/user-data/export
POST /v1/user-data/delete
GET  /v1/audit-events
```

---

## 11. Job 与调度

| Job | 触发方式 | 失败策略 |
|---|---|---|
| source_sync | 定时或手动 | 指数退避、记录来源错误 |
| normalize_item | 新 Source Item | 幂等重试 |
| evaluate_relevance | 标准化完成 | 按模型错误重试 |
| generate_brief | 用户本地时间 | 保证同日幂等 |
| deliver_brief | Brief ready | 渠道重试并防止重复发送 |
| process_feedback | 新反馈 | 事件追加、异步处理 |
| memory_consolidation | 每日或每周 | 只生成候选，不自动批准 |
| retention_cleanup | 每日 | 按保留策略清理 |

所有 Job 必须包含：

- `job_id`
- `user_id`
- `idempotency_key`
- `attempt`
- `status`
- `error_code`
- `started_at`
- `finished_at`

---

## 12. 安全与隐私边界

### 12.1 凭据

- OAuth Token 和 API Key 不进入业务表
- 只保存 Secret Manager 中的凭据引用
- Connector 使用最小授权 Scope
- 用户撤销连接后停止同步并清理相关凭据

### 12.2 数据隔离

- 所有查询必须带 `user_id`
- 服务层禁止跨用户查询
- 日志中不输出原始敏感内容
- 对导出、删除、Memory 修改和外部发送写入审计日志

### 12.3 数据生命周期

| 数据 | 默认策略 |
|---|---|
| Raw Source Content | 可配置保留时间 |
| Derived Observation | 随来源失效或重新计算 |
| Candidate Memory | 超时未确认则过期 |
| Approved Memory | 用户可随时修改或删除 |
| Audit Event | 按安全策略保留 |

### 12.4 外部行动

V0.2 的建议行动只生成建议，不自动执行。未来加入自动执行时，读取权限、写入权限和高风险确认必须独立设计。

---

## 13. 可观测性与质量指标

### 13.1 系统指标

- Source 同步成功率
- Source Item 去重率
- Relevance 评估耗时与失败率
- Brief 按时生成率
- Brief 发送成功率
- 单用户单日模型成本
- Job 重试和死信数量

### 13.2 产品质量指标

- Brief 打开率
- 有用率
- 无用率
- 行动转化率
- 不再推荐率
- 来源点击率
- 用户纠正次数
- Candidate Memory 批准率
- 错误 Memory 撤销率

### 13.3 质量追踪

每个 Brief Item 必须保存生成版本、评分版本、来源、使用的 Context 和反馈，以支持离线回放和问题定位。

---

## 14. 推荐参考技术栈

| 层级 | 建议 |
|---|---|
| API | TypeScript + Fastify/NestJS，或复用团队现有后端栈 |
| Worker | 与 API 同语言，减少早期维护成本 |
| Database | PostgreSQL |
| Semantic Retrieval | pgvector |
| Queue | Redis Queue 或云队列 |
| Object Storage | S3 兼容对象存储 |
| Auth | 标准 OIDC/OAuth |
| Secret | Secret Manager |
| LLM | 统一 Model Gateway，隔离供应商差异 |
| Observability | OpenTelemetry + 结构化日志 |

技术选型优先服从现有团队能力和部署环境。V0.2 不为了“架构先进”引入不必要的基础设施。

---

## 15. 首个工程迭代

### Sprint 1：Context 与数据骨架

- 建立项目仓库和环境
- 创建 PostgreSQL Schema
- 完成 User、Context Item CRUD
- 完成 Goal、Project、Preference 的录入
- 实现审计事件基础能力

**完成标准：** 可以通过 API 创建一个用户，并完整维护其目标、项目和偏好。

### Sprint 2：Source 与 Relevance

- 接入第一个真实信息源
- 完成标准化与去重
- 实现 Context 检索
- 实现可解释的 Relevance Evaluation
- 保存评分版本和关联 Context

**完成标准：** 可以从真实来源中筛选出与当前用户目标相关的候选信息。

### Sprint 3：Brief 与 Feedback

- 实现每日 Brief 生成
- 完成 3～5 条数量和主题控制
- 接入一个稳定展示或发送渠道
- 实现五类反馈事件
- 建立产品质量看板

**完成标准：** 系统能够连续 7 天自动生成并交付 Brief，且反馈可追溯。

### Sprint 4：Memory Candidate

- 实现候选记忆提取
- 实现批准、拒绝、修改和撤销
- 实现冲突与替代关系
- 实现周期性 Memory Consolidation
- 完成导出与删除流程

**完成标准：** 用户可以控制哪些信息进入长期 Memory，系统不会把模型推断直接写成用户事实。

---

## 16. V0.2 Definition of Done

V0.2 完成必须同时满足：

1. 一个真实用户可以维护自己的 Context
2. 至少两个真实信息源能够稳定同步
3. 系统可以自动生成每日 Brief
4. 每条 Brief Item 有来源、相关理由和建议行动
5. 用户反馈可以影响后续召回或排序
6. 候选 Memory 必须经用户确认后才能长期生效
7. 用户可以查看、修改、导出和删除自己的数据
8. 关键链路有日志、指标和失败重试
9. 连续运行 7 天无数据串用户和重复发送
10. 架构能够通过 MCP、Skill 或 API 向外提供 Context 和 Insight

---

## 17. 立即开始的任务

### P0：今天

1. 确定代码仓库和现有可复用技术栈
2. 建立 PostgreSQL Schema Migration
3. 创建 `users`、`context_items`、`source_connections` 和 `audit_events`
4. 实现 Context Item 的创建、查询、修改和删除
5. 录入第一个真实用户的 Goal、Project、Interest 和 Preference

### P1：本周

1. 接入第一个真实信息源
2. 建立 Source Item 标准结构
3. 实现去重和 Relevance Evaluation
4. 使用真实 User Context 生成第一份系统化 Brief
5. 保存每条 Brief 的来源、理由和评分

### 当前第一项工程决策

> 确认代码仓库位置、后端技术栈、部署环境，以及第一个要接入的真实信息源。
