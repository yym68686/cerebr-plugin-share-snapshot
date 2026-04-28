# Cerebr Snapshot Share

这个仓库是从 `cerebr-plugin-template` 复制出来的独立插件副本，根插件已经改造成可直接侧载的 **shell 快照导出插件**，并已适配 Cerebr 最新统一插件运行时上下文和插件私有 i18n 架构。

它的目标很直接：把当前 Cerebr 对话保存成一个 **可转发的独立 HTML 文件**。导出文件内联样式、保留聊天内容和图片，并且同时支持 **Cerebr Web** 与 **扩展版**。

## 现在能做什么

- 读取当前 Cerebr 对话标题、消息列表、当前主题
- 可选导出 `reasoning_content`
- 可选导出当前未发送 draft
- 可选导出来源元数据：导出时间、运行形态、当前 tab 标题 / URL
- 生成一个不依赖 Cerebr 运行时的独立 HTML 文件
- 上传生成好的 HTML 快照到短链服务，换回一个可分享 URL
- 在插件页里保留最近导出历史，并支持查找、分页、跳页、打开、复制和删除

当前服务默认生成的短链 id 为 **5 位随机字符**，字符集是 `0-9` 和 `a-z`。

## 根插件入口

- manifest: [plugin.json](./plugin.json)
- runtime: [shell.js](./shell.js)

## 使用方式

1. 在 Cerebr 里开启开发者模式。
2. 打开 `Settings -> Plugins -> Developer`。
3. 选择这个文件夹进行侧载。
4. 在插件一级菜单里打开 `Share Snapshot`。
5. 在插件页面里填写分享服务信息，然后执行 `Upload & Copy Link`。

默认已经预填线上服务地址：

- `https://snap.fugue.pro`

## 导出结果

导出的 HTML 文件具备这些性质：

- 单文件，自包含
- 内联 CSS，不依赖外链资源
- 内联图片数据，可离线打开
- 自带明暗主题切换按钮
- 可以直接把 HTML 文件发给别人
- 也可以上传到服务器，直接拿一个短链接分享

## i18n

- 插件文案现在通过 `plugin.json -> i18n.messages` 提供。
- 宿主会用 `nameKey` / `descriptionKey` 解析插件名称与描述。
- 运行时代码通过 `context.api.i18n.getMessage(...)` 和 `context.api.i18n.onLocaleChanged(...)` 获取与刷新文案。

## 当前边界

- 这个插件会优先复用 **Cerebr 当前聊天区的已渲染 DOM 与样式** 来生成快照，但它导出的仍然是一个独立 HTML 文件，不是整个 Cerebr 应用壳的完整镜像。
- 当前线上服务部署在 Fugue 上，服务端已经支持使用 Postgres 持久化快照，不再依赖 pod 本地临时盘。
- 如果还要继续提高可靠性，下一步可以在现有数据库持久化的基础上补对象存储备份、访问控制和加密上传。

## 已部署服务

- 运行中的默认服务：`https://snap.fugue.pro`
- 健康检查：`https://snap.fugue.pro/healthz`
- 上传接口：`POST https://snap.fugue.pro/api/snapshots`

## 仓库结构

```text
cerebr-plugin-share-snapshot/
  plugin.json
  shell.js
  docs/
  examples/
  schemas/
  scripts/
```

`docs/`、`examples/`、`schemas/` 仍然保留了模板仓里的通用参考资料，方便继续扩展或二次开发。

## 服务端

配套分享服务位于 [server/README.md](./server/README.md)。

本地开发推荐直接在 `server/` 目录里运行：

```bash
docker compose up --build
```

## 校验

```bash
npm run check
```

## 兼容基线

- tested against Cerebr `2.4.100`
- compatibility range: `>=2.4.100 <3.0.0`
