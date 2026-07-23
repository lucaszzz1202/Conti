# PIL Backend

Personal Intelligence Layer 的首个可运行后端切片，当前实现 User Context 核心：

- 用户创建与查询
- 上下文新增、筛选、更新和撤销
- 更新时保留旧版本，不覆盖历史
- 所有写操作记录审计事件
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
| `PATCH` | `/v1/users/:userId/context/:contextItemId` | 创建新版本并替代旧版本 |
| `DELETE` | `/v1/users/:userId/context/:contextItemId` | 撤销上下文 |
| `GET` | `/v1/users/:userId/audit-events` | 查询审计记录 |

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

## 质量检查

```bash
npm run typecheck
npm test
npm run build
```

测试包含 API 生命周期、用户数据隔离、时间范围校验，以及真实 PostgreSQL
语法兼容的数据迁移测试。
