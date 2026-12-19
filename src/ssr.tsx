/** @jsxImportSource @openrin/jsx */
import type { RinD1Database } from "@openrin/contracts";
import { defineSsrPlugin, type SsrRegistryService } from "@openrin/plugin-kernel/ssr";
import type { RinTheme, ThemeSiteViewModel } from "@openrin/theme-sdk";
import { Column, Container, Row, Text } from "@openrin/ui/ssr";
import { registerMediaShelfPublicI18n } from "./i18n/public.ts";
import { buildShelfFilterWhere, mapShelfRow, type RawMediaShelfRow } from "./lib/shelf-store.ts";
import {
  clampInt,
  DEFAULT_MEDIA_SHELF_CONFIG,
  isShelfCategory,
  isShelfStatus,
  MEDIA_SHELF_SETTING_KEY,
  type MediaShelfConfig,
  type MediaShelfItem,
  parseMediaShelfConfigJson,
  SHELF_CATEGORIES,
  SHELF_PUBLIC_PAGE_SIZE,
  SHELF_STATUSES,
  type ShelfCategory,
  type ShelfStatus,
} from "./lib/types.ts";
import { CATEGORY_LABEL_KEY, ShelfPosterCard, STATUS_LABEL_KEY } from "./shelf-card.tsx";

registerMediaShelfPublicI18n();

export interface ShelfPageData {
  readonly items: readonly MediaShelfItem[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly category: ShelfCategory | "";
  readonly status: ShelfStatus | "";
  readonly config: MediaShelfConfig;
}

export function buildShelfHref(params: {
  category?: string;
  status?: string;
  page?: number;
}): string {
  const sp = new URLSearchParams();
  if (params.category) sp.set("category", params.category);
  if (params.status) sp.set("status", params.status);
  if (params.page && params.page > 1) sp.set("page", String(params.page));
  const qs = sp.toString();
  return qs ? `/shelf?${qs}` : "/shelf";
}

export async function loadShelfPageData(db: RinD1Database, url: URL): Promise<ShelfPageData> {
  const rawCategory = url.searchParams.get("category");
  const rawStatus = url.searchParams.get("status");
  const category: ShelfCategory | "" =
    rawCategory && isShelfCategory(rawCategory) ? rawCategory : "";
  const status: ShelfStatus | "" = rawStatus && isShelfStatus(rawStatus) ? rawStatus : "";
  const page = clampInt(url.searchParams.get("page"), 1, 10_000, 1);
  const offset = (page - 1) * SHELF_PUBLIC_PAGE_SIZE;

  const { whereSql, args } = buildShelfFilterWhere({
    category: category || undefined,
    status: status || undefined,
  });

  try {
    const results = await db.batch([
      db
        .prepare("SELECT value_json FROM site_settings WHERE key = ? LIMIT 1")
        .bind(MEDIA_SHELF_SETTING_KEY),
      db
        .prepare(
          `SELECT id, category, status, title, original_title, cover_url, external_url,
                  source, source_id, progress, total_progress, rating, note, updated_at, created_at
           FROM media_shelf_items
           ${whereSql}
           ORDER BY updated_at DESC, id DESC
           LIMIT ? OFFSET ?`,
        )
        .bind(...args, SHELF_PUBLIC_PAGE_SIZE, offset),
      db.prepare(`SELECT COUNT(*) AS total FROM media_shelf_items ${whereSql}`).bind(...args),
    ]);

    const configRow = results[0]?.results?.[0] as { value_json?: string } | undefined;
    const rows = (results[1]?.results ?? []) as unknown as RawMediaShelfRow[];
    const countRow = results[2]?.results?.[0] as { total?: number } | undefined;

    return {
      items: rows.map(mapShelfRow),
      total: Number(countRow?.total ?? rows.length),
      page,
      pageSize: SHELF_PUBLIC_PAGE_SIZE,
      category,
      status,
      config: parseMediaShelfConfigJson(configRow?.value_json),
    };
  } catch {
    return {
      items: [],
      total: 0,
      page,
      pageSize: SHELF_PUBLIC_PAGE_SIZE,
      category,
      status,
      config: DEFAULT_MEDIA_SHELF_CONFIG,
    };
  }
}

export const mediaShelfSsrPlugin = defineSsrPlugin({
  id: "media-shelf",
  inject: ["ssr"],
  apply(ctx) {
    const ssr = ctx.require("ssr") as SsrRegistryService;

    ctx.onDispose(
      ssr.addNavItem(
        (site) => {
          const s = site as unknown as ThemeSiteViewModel;
          return {
            id: "media-shelf",
            label: s.t("mediaShelf.nav"),
            path: "/shelf",
            activePatterns: [/^\/shelf\/?$/],
          };
        },
        { order: 45 },
      ),
    );

    ctx.onDispose(
      ssr.addPage<ShelfPageData>({
        id: "media-shelf",
        match: (path) => (path === "/shelf" || path === "/shelf/" ? {} : null),
        async load({ db, preloadedSite, url }) {
          const data = await loadShelfPageData(db, url);
          return { data, ...(preloadedSite ? { site: preloadedSite } : {}) };
        },
        render({ data, theme, site, render, slots }) {
          const t = theme as unknown as RinTheme;
          const s = site as unknown as ThemeSiteViewModel;
          const pageTitle = data.config.pageTitle?.trim() || s.t("mediaShelf.pageTitle");
          const totalPages = Math.max(1, Math.ceil(data.total / Math.max(1, data.pageSize)));
          const Layout = t.Layout;

          return (
            <Layout
              site={s}
              render={render as never}
              headerActions={slots.headerActions as never}
              title={pageTitle}
              description={s.t("mediaShelf.pageSubtitle")}
            >
              <Container>
                <div class="rin-shelf-page">
                  <header class="rin-shelf-header">
                    <Column gap={2}>
                      <Text as="h1" size="xl" weight="bold">
                        {pageTitle}
                      </Text>
                      <Text size="sm" tone="muted">
                        {s.t("mediaShelf.pageSubtitle")}
                      </Text>
                    </Column>

                    <div class="rin-shelf-filters">
                      <nav class="rin-shelf-pills" aria-label={s.t("mediaShelf.categoryLabel")}>
                        <a
                          href={buildShelfHref({ status: data.status || undefined })}
                          class={`rin-shelf-pill${data.category === "" ? " is-active" : ""}`}
                        >
                          {s.t("mediaShelf.allCategories")}
                        </a>
                        {SHELF_CATEGORIES.map((cat) => (
                          <a
                            key={cat}
                            href={buildShelfHref({ category: cat, status: data.status || undefined })}
                            class={`rin-shelf-pill${data.category === cat ? " is-active" : ""}`}
                          >
                            {s.t(CATEGORY_LABEL_KEY[cat])}
                          </a>
                        ))}
                      </nav>

                      <nav class="rin-shelf-pills" aria-label={s.t("mediaShelf.statusLabel")}>
                        <a
                          href={buildShelfHref({ category: data.category || undefined })}
                          class={`rin-shelf-pill is-subtle${data.status === "" ? " is-active" : ""}`}
                        >
                          {s.t("mediaShelf.allStatuses")}
                        </a>
                        {SHELF_STATUSES.map((st) => (
                          <a
                            key={st}
                            href={buildShelfHref({ category: data.category || undefined, status: st })}
                            class={`rin-shelf-pill is-subtle${data.status === st ? " is-active" : ""}`}
                          >
                            {s.t(STATUS_LABEL_KEY[st])}
                          </a>
                        ))}
                      </nav>
                    </div>
                  </header>

                  {data.items.length === 0 ? (
                    <div class="rin-shelf-empty">
                      <Text size="sm" tone="muted">
                        {s.t("mediaShelf.emptyPublic")}
                      </Text>
                    </div>
                  ) : (
                    <div class="rin-shelf-grid">
                      {data.items.map((item) => (
                        <ShelfPosterCard key={item.id} item={item} site={s} />
                      ))}
                    </div>
                  )}

                  {totalPages > 1 ? (
                    <nav class="rin-shelf-pagination" aria-label="Pagination">
                      <Row gap={3} align="center" justify="center">
                        {data.page > 1 ? (
                          <a
                            href={buildShelfHref({
                              category: data.category || undefined,
                              status: data.status || undefined,
                              page: data.page - 1,
                            })}
                            rel="prev"
                            class="rin-shelf-pill"
                          >
                            {s.t("mediaShelf.prevPage")}
                          </a>
                        ) : null}
                        <Text size="xs" tone="muted">
                          {s.t("mediaShelf.pageInfo", { page: data.page, totalPages })}
                        </Text>
                        {data.page < totalPages ? (
                          <a
                            href={buildShelfHref({
                              category: data.category || undefined,
                              status: data.status || undefined,
                              page: data.page + 1,
                            })}
                            rel="next"
                            class="rin-shelf-pill"
                          >
                            {s.t("mediaShelf.nextPage")}
                          </a>
                        ) : null}
                      </Row>
                    </nav>
                  ) : null}
                </div>
              </Container>
            </Layout>
          );
        },
      }),
    );
  },
});

export default mediaShelfSsrPlugin;
