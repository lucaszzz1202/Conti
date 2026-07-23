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
| `POST` | `/v1/users/:userId/source-connections` | 创建 RSS/Atom 连接 |
| `GET` | `/v1/users/:userId/source-connections` | 查询信息源连接 |
| `POST` | `/v1/users/:userId/source-connections/:connectionId/sync` | 同步 Feed |
| `DELETE` | `/v1/users/:userId/source-connections/:connectionId` | 撤销连接 |
| `GET` | `/v1/users/:userId/source-items` | 查询标准化信息条目 |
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

## 质量检查

```bash
npm run typecheck
npm test
npm run build
```

测试包含 API 生命周期、用户数据隔离、时间范围校验、RSS/Atom 解析、重复同步、
私网地址保护，以及真实 PostgreSQL 语法兼容的数据迁移测试。
