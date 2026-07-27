# Conti — Personal Intelligence Layer

Conti 是 Personal Intelligence Layer（PIL）的工程仓库。项目目标是将用户的目标、
项目、兴趣和约束，与持续变化的外部信息建立可解释的关联，生成少而相关、可行动的
个人情报。

## 当前状态

Sprint 1 已完成 User Context 核心，Sprint 2 已开始真实信息源接入：

- 用户创建与查询
- Context 新增、筛选、更新和撤销
- 更新保留历史版本
- 写操作审计
- PostgreSQL 数据迁移与约束
- 自动化测试与开发机真实数据库验证
- RSS 2.0 / Atom Feed 连接、同步、标准化与去重
- pgvector + pg_trgm Hybrid Retrieval
- 结构化模型判定、可反查证据与历史 Novelty
- 同日幂等、来源可追溯的 Daily Intelligence Brief
- 无 UI 的 Agent Hook 反馈事件、可审计信号与有界排序调整
- Claude Code 与 Codex 的可选任务级 Context Adapter（默认关闭注入）
- dev-server 用户级常驻服务、本机自动 SSH Tunnel 与 Adapter Bearer 鉴权
- 用户配置的 Email Brief 渠道、两小时增量 Pipeline 与 Token 预算熔断
- AgentMail 邮件自然回复反馈、精确 Brief 关联与无模型规则解析
- Claude Code / Codex 最小化任务观察、每日聚合与 14 天短期 Context Candidate
- Candidate 续期/衰减、弱反馈证据账本与显式“记住/忘掉”生命周期
- Claude Code / Codex 按需 MCP Context 检索、Exposure 与低置信使用归因
- 本地 SSH Tunnel 内的 PIL Control Plane，可管理 Context、Candidate 与使用反馈

后端代码和启动说明位于 [`pil/`](./pil/)。

## 项目文档

- [PIL MVP V0.1 项目启动与验证方案](./PIL-MVP-V0.1-项目启动与验证方案.md)
- [PIL V0.2 技术架构与数据模型](./PIL-V0.2-技术架构与数据模型.md)

## 下一阶段

Sprint 2 当前链路：

```text
RSS / Atom Source Connection
→ Source Item 标准化与去重
→ pgvector / pg_trgm 双路召回与 RRF
→ 结构化 Judge 与证据校验
→ 版本化 Relevance Evaluation
→ Daily Brief 选材、生成与持久化
→ 用户配置渠道投递（首个渠道为 Email）
→ 用户自然回复邮件并形成显式反馈（无需 UI、无需模型）
→ 可选 Agent Hook 观察与显式/高置信反馈
→ Context + Source 范围内的可逆排序调整
→ Claude Code / Codex Runtime Adapter
→ 脱敏 Activity Observation（不保存完整对话、代码或工具参数）
→ 每日批量 Embedding + 重复证据聚合
→ 低置信、14 天过期的 Provisional Context
→ 按需 MCP Context Search + Exposure
→ Agent-reported Usage Outcome（弱信号、不可自动确认记忆）
```
