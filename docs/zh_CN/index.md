# 书影音与追番墙

`@openrin/plugin-media-shelf` 是 OpenRin 官方独立插件，在 `/shelf` 提供响应式书影音与追番海报墙，支持手动管理、可选 Bangumi 公开收藏同步以及 MCP 工具调用。

- **四大分类与状态筛选**：支持追番、书籍、电影、游戏分类，以及在看、已看、想看、搁置状态筛选与分页。
- **可选 Bangumi 自动同步**：填入公开 `bgm.tv` 用户名即可按需拉取收藏并自动去重，支持 Queue 与定时任务。
- **完整管理端与 MCP 工具**：提供独立后台管理页（`/shelf`）及 `list_shelf_items`、`upsert_shelf_item`、`delete_shelf_item` 三个 MCP 工具。
- **四语言支持**：内置简体中文、繁体中文、English 与日本語界面及错误提示。
- **R2 静态镜像与交互增强**：支持 `/shelf` 与 `/shelf/page/:page` 静态路径分页、`mirrorPaths` 多语言预渲染（上限 20 页）、`plugin:media-shelf` 增量缓存失效，以及零 Vue 的客户端筛选与翻页 Island。

## 界面预览

![书影音与追番墙 /shelf 公开海报墙，支持分类与状态筛选](/screenshots/plugin-media-shelf-public.webp)

![书影音墙管理后台条目卡片与进度评分编辑视图](/screenshots/plugin-media-shelf-admin.webp)

## 安装与快速上手

1. 在站点部署环境变量 `RIN_PLUGINS` 中添加本仓库：

```bash
RIN_PLUGINS="openRin/plugin-media-shelf#main"
```

2. 重新部署站点并完成数据库迁移（插件会自动创建 `media_shelf_items` 表）。
3. 进入管理后台 **书影音墙**（`/shelf`）：
   - 点击 **添加条目** 手动录入番剧、书籍、电影或游戏；
   - 访问公开页面 `/shelf` 查看响应式海报墙效果。

## Bangumi 自动同步

1. 在后台 **书影音墙** 顶部工具栏点击 **Bangumi 同步设置**。
2. 填写公开的 Bangumi 用户名（`bgm.tv`），并勾选需要同步的分类（追番 / 书籍 / 电影 / 游戏）。
3. 按需开启 **开启定时自动同步**，或点击 **立即同步** 手动触发同步。

> 插件通过 `https://api.bgm.tv/v0/users/{username}/collections` 读取公开收藏，单次同步每类最多拉取 60 条，并基于 `(source, source_id)` 唯一索引自动去重更新。仅接受 `http:` 与 `https:` 协议的封面和外部链接，评分按 `Math.round(rate / 2)` 映射为 0–5 星。

<details>
<summary>开发者参考</summary>

### 清单与入口

- 插件 ID：`media-shelf`（`manifestVersion: 2`，`kind: "plugin"`，`defaultEnabled: true`）
- 入口：`./src/server.ts`、`./src/ssr.tsx`、`./src/admin.ts`、`./src/island.ts`（Island 键 `media-shelf:shelf`）、`./src/migrations.ts`、`./src/styles.less`
- 静态镜像：`/shelf` 页面声明 `pluginId: "media-shelf"` 与 `mirrorPaths`（支持多语言与 `/shelf/page/:page`，上限 20 页）；管理端写操作返回 `X-Rin-Cache-Scope: plugin:media-shelf` 触发增量刷新。
- 持久化：表 `media_shelf_items`（`ownedTables`），配置保存在 `site_settings` 键 `mediaShelf.config`

### 公开只读 HTTP API（`/api/v1/media-shelf`）

| 方法与路径 | 说明 |
| --- | --- |
| `GET /items` | 匿名分页读取条目，支持 `category`、`status`（均支持 `all`）、`page`（默认 `1`）、`pageSize`（默认 `24`，上限 `60`），返回 `{ items, total, page, pageSize, counts }`，响应头 `Cache-Control: public, max-age=60, s-maxage=120`。 |

### 管理端 HTTP API（`/api/v1/admin/media-shelf`，需 `site:manage` 权限）

| 方法与路径 | 说明 |
| --- | --- |
| `GET /items` | 分页查询条目，支持 `category`、`status`、`q`、`page`、`limit`、`offset`。 |
| `POST /items` | 新增手动条目（校验分类、状态、协议白名单、进度与 0–5 评分）。 |
| `PUT /items/:id` | 更新指定条目。 |
| `DELETE /items/:id` | 删除指定条目。 |
| `GET /config` / `PUT /config` | 读取或更新 Bangumi 同步与公开页标题配置。 |
| `POST /sync-bangumi` | 触发 Bangumi 同步（优先投递 Queue 任务 `media-shelf:sync-bangumi`，否则执行有界同步）。 |

### MCP 工具

- `list_shelf_items`：分页列出书影音条目，支持按 `category`、`status`、`q` 过滤。
- `upsert_shelf_item`：传入 `id` 时更新对应条目，否则创建新条目。
- `delete_shelf_item`：按 `id` 删除条目。

### Bangumi 字段映射

- `subject_type`：`1` → `book`，`2` → `anime`，`4` → `game`，`6` → `movie`
- `type`：`1` → `wishlist`，`2` → `completed`，`3` → `watching`，`4` → `watching`，`5` → `dropped`
- `rate`：0–10 分映射为 0–5 星（`Math.round(rate / 2)`）

</details>
