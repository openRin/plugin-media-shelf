# Media Shelf

`@openrin/plugin-media-shelf` is an official standalone OpenRin plugin that adds a responsive `/shelf` poster wall for anime, books, movies, and games, with manual curation, optional Bangumi collection sync, and MCP tools.

- **Category & Status Filters**: Browse anime, books, movies, and games across in-progress, completed, wishlist, and on-hold/dropped statuses with pagination.
- **Optional Bangumi Auto-Sync**: Configure a public `bgm.tv` username to sync collections with automatic deduplication via Queue or scheduled cron.
- **Admin Console & MCP Tools**: Manage entries from the `/shelf` Admin page or through `list_shelf_items`, `upsert_shelf_item`, and `delete_shelf_item` MCP tools.
- **Four-Locale Support**: Full English, Simplified Chinese, Traditional Chinese, and Japanese UI and server error translations.
- **R2 Static Mirror & Progressive Enhancement**: Supports `/shelf` and `/shelf/page/:page` static pagination, multi-locale `mirrorPaths` pre-rendering (capped at 20 pages), incremental `plugin:media-shelf` cache invalidation, and a zero-Vue interactive filter/pagination Island.

## Preview

![Media Shelf /shelf public poster wall with category and status filters](/screenshots/plugin-media-shelf-public.webp)

![Media Shelf admin item cards with progress and rating controls](/screenshots/plugin-media-shelf-admin.webp)

## Install & Quick Start

1. Add the repository to `RIN_PLUGINS` in your OpenRin deployment environment:

```bash
RIN_PLUGINS="openRin/plugin-media-shelf#main"
```

2. Redeploy and let migrations run (`media_shelf_items` is created automatically).
3. Open **Media Shelf** (`/shelf`) in the Admin console:
   - Click **Add item** to create your first entry;
   - Visit `/shelf` on your public site to view the responsive poster wall.

## Bangumi Auto-Sync

1. Open **Bangumi sync** from the top toolbar in Admin **Media Shelf**.
2. Enter your public `bgm.tv` username and pick which categories to sync (anime, books, movies, games).
3. Optionally enable **Enable automatic scheduled sync**, or click **Sync now** to run a manual sync.

> Sync fetches public collections from `https://api.bgm.tv/v0/users/{username}/collections` with a cap of 60 items per category per run and upserts idempotently on `(source, source_id)`. Cover and external URLs are restricted to `http:`/`https:`, and ratings map from 0–10 to 0–5 stars via `Math.round(rate / 2)`.

<details>
<summary>Developer Reference</summary>

### Manifest & Entry Points

- Plugin ID: `media-shelf` (`manifestVersion: 2`, `kind: "plugin"`, `defaultEnabled: true`)
- Entries: `./src/server.ts`, `./src/ssr.tsx`, `./src/admin.ts`, `./src/island.ts` (island key `media-shelf:shelf`), `./src/migrations.ts`, `./src/styles.less`
- Static Mirror: `/shelf` declares `pluginId: "media-shelf"` and `mirrorPaths` (multi-locale `/shelf` and `/shelf/page/:page`, capped at 20 pages); admin mutations emit `X-Rin-Cache-Scope: plugin:media-shelf` for incremental refresh.
- Storage: `media_shelf_items` table (`ownedTables`) and `site_settings` key `mediaShelf.config`

### Public Read HTTP API (`/api/v1/media-shelf`)

| Method & Path | Description |
| --- | --- |
| `GET /items` | Anonymous paginated listing with optional `category`, `status` (accepting `all`), `page` (default `1`), and `pageSize` (default `24`, max `60`). Returns `{ items, total, page, pageSize, counts }` with `Cache-Control: public, max-age=60, s-maxage=120`. |

### Admin HTTP API (`/api/v1/admin/media-shelf`, requires `site:manage`)

| Method & Path | Description |
| --- | --- |
| `GET /items` | Paginated listing with optional `category`, `status`, `q`, `page`, `limit`, `offset`. |
| `POST /items` | Create a manual entry (validates category, status, URL scheme, progress, and rating). |
| `PUT /items/:id` | Update an existing entry. |
| `DELETE /items/:id` | Delete an entry. |
| `GET /config` / `PUT /config` | Read or update Bangumi sync and public page title settings. |
| `POST /sync-bangumi` | Trigger Bangumi sync (enqueues `media-shelf:sync-bangumi` when Queue is available, otherwise runs bounded inline sync). |

### MCP Tools

- `list_shelf_items`: Paginated listing with optional `category`, `status`, and `q` filters.
- `upsert_shelf_item`: Updates an existing entry when `id` is provided, or creates a new one otherwise.
- `delete_shelf_item`: Deletes an entry by `id`.

### Bangumi Field Mapping

- `subject_type`: `1` → `book`, `2` → `anime`, `4` → `game`, `6` → `movie`
- `type`: `1` → `wishlist`, `2` → `completed`, `3` → `watching`, `4` → `watching`, `5` → `dropped`
- `rate`: 0–10 mapped to 0–5 stars (`Math.round(rate / 2)`)

</details>
