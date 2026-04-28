# Cerebr Snapshot Share Service

这个目录是给 `cerebr-plugin-share-snapshot` 配套的托管服务。

它负责：

- 接收插件上传的 HTML 快照
- 持久化到 Postgres
- 返回一个短链接给插件
- 返回一个只保存在插件本地历史里的 delete token
- 接受带 delete token 的远端删除请求
- 公开访问 `GET /s/:id`

默认短链 id 格式是 5 位随机字符，字符集为 `0-9` 和 `a-z`。

当前已经部署在：

- `https://snap.fugue.pro`

## 本地运行

推荐直接用 Docker Compose：

```bash
cd server
docker compose up --build
```

默认会同时启动：

- `app`: `http://localhost:3000`
- `postgres`: `localhost:5432`

如果你想直接跑 Node 进程，也可以：

```bash
cd server
cp .env.example .env
npm install
source .env
npm start
```

前提是 `DATABASE_URL` 或 `DB_*` 环境变量已经可用。

## 环境变量

- `PORT`
- `HOST`
- `PUBLIC_BASE_URL`
- `ALLOW_ANON_UPLOADS`
- `UPLOAD_TOKEN`
- `MAX_BODY_BYTES`
- `DATABASE_URL`
- `DB_HOST`
- `DB_PORT`
- `DB_NAME`
- `DB_USER`
- `DB_PASSWORD`
- `DB_POOL_MAX`
- `DB_SSL`

服务会优先使用 `DATABASE_URL`。如果没有配置，则会尝试从 `DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASSWORD` 组装连接串，这样可以直接兼容 Fugue 的 Postgres 绑定环境变量。

## HTTP 接口

- `POST /api/snapshots`
  - 返回：`id`、`shareUrl`、`createdAt`、`deleteToken`
- `GET /api/snapshots/:id`
  - 返回脱敏后的 metadata，不包含 `deleteToken`
- `DELETE /api/snapshots/:id`
  - 默认需要 `X-Delete-Token: <deleteToken>`，或配置了 `UPLOAD_TOKEN` 时可用 `Authorization: Bearer <UPLOAD_TOKEN>`
  - 对于 delete token 上线前生成、metadata 里没有 `deleteTokenHash` 的旧快照，如果服务端允许匿名上传，则会自动走 legacy 匿名删除兜底，方便清理历史链接

## 部署到 Fugue

推荐流程：

1. 先部署应用镜像。
2. 给应用开托管 Postgres。
3. 再次部署最新代码，确认健康检查通过。

首次部署或更新镜像：

```bash
fugue deploy /Users/yanyuming/Downloads/GitHub/cerebr-plugin-share-snapshot/server \
  --name cerebr-snapshot-share \
  --build dockerfile \
  --dockerfile Dockerfile \
  --port 3000 \
  --command "npm start" \
  --env-file /Users/yanyuming/Downloads/GitHub/cerebr-plugin-share-snapshot/server/fugue.ephemeral.env
```

给现有 app 开启托管 Postgres：

```bash
fugue app db configure cerebr-snapshot-share \
  --database cerebr_snapshot_share \
  --user cerebr_snapshot_share \
  --storage-size 1Gi
```

如果需要强制带 token 才能上传，再补一个 app env：

```bash
fugue app env set cerebr-snapshot-share UPLOAD_TOKEN=your-secret-token
```

查看健康检查：

```bash
fugue app request cerebr-snapshot-share GET /healthz
```
