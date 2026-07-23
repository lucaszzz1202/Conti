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
- 当前有效 Context 检索与可解释相关性评估

后端代码和启动说明位于 [`pil/`](./pil/)。

## 项目文档

- [PIL MVP V0.1 项目启动与验证方案](./PIL-MVP-V0.1-项目启动与验证方案.md)
- [PIL V0.2 技术架构与数据模型](./PIL-V0.2-技术架构与数据模型.md)

## 下一阶段

Sprint 2 当前链路：

```text
RSS / Atom Source Connection
→ Source Item 标准化与去重
→ User Context 检索
→ 可解释的 Relevance Evaluation
→ Daily Brief
```
