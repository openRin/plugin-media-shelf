# AGENTS.md — `@openrin/plugin-media-shelf`

Official standalone media shelf plugin (`rin.plugin.json`, `manifestVersion: 2`, id `media-shelf`) for OpenRin apps: responsive `/shelf` SSR poster wall with category/status filters and pagination, `media_shelf_items` D1 table with deduplicated Bangumi (`api.bgm.tv`) sync, Admin console CRUD page with progressive-disclosure dialogs, MCP tools, and 4-locale i18n.

## Commands

- `bun run check` (`tsc --noEmit`)
- `bun run test` (`bun test`)

## Rules

- Keep non-test source files under 300 lines; no `.mjs`, no `any`, no `waitUntil`, no Node-only APIs in `src/` runtime code.
- Pure `.less` consuming `var(--rin-*)` directly — never import `@openrin/ui/styles/*.less`, no Tailwind, no left accent borders.
- Validate all external and manual URLs to `http:` / `https:` only.
- Use typed `@openrin/server/cache-scope` helpers (`setCacheScope(c, "full")`) and `prepareCacheEpochBumpStatement` / `upsertSiteSettingsWithEpochBump`.
- Keep bilingual docs synced: `docs/zh_CN/index.md` (`# 书影音与追番墙`) and `docs/en_US/index.md` (`# Media Shelf`).
