/** @jsxImportSource @openrin/jsx */
import type { RinD1Database } from "@openrin/contracts";
import type { SupportedLocale } from "@openrin/contracts/lite";
import { buildLocalizedPath, normalizeLocaleTag } from "@openrin/i18n/routing";
import {
  defineSsrPlugin,
  type SsrPageDefinition,
  type SsrRegistryService,
} from "@openrin/plugin-kernel/ssr";
import type { RinTheme, ThemeSiteViewModel } from "@openrin/theme-sdk";
import { Container, Text } from "@openrin/ui/ssr";
import { registerMediaShelfPublicI18n } from "./i18n/public.ts";
import type { MediaShelfIslandLabels } from "./island.ts";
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
  SHELF_MAX_MIRROR_PAGES,
  SHELF_PUBLIC_PAGE_SIZE,
  SHELF_STATUSES,
  type ShelfCategory,
  type ShelfStatus,
} from "./lib/types.ts";
import { isMissingMediaShelfSchemaError } from "./migrations.ts";
import { CATEGORY_LABEL_KEY, ShelfPosterCard, STATUS_LABEL_KEY } from "./shelf-card.tsx";

registerMediaShelfPublicI18n();

export const SHELF_PAGE_RE = /^\/shelf\/page\/(\d+)\/?$/;

export interface ShelfPageData {
  readonly items: readonly MediaShelfItem[];
  readonly total: number;
  readonly page: number;
  readonly pageSize: number;
  readonly category: ShelfCategory | "";
  readonly status: ShelfStatus | "";
  readonly config: MediaShelfConfig;
}

export interface ShelfMirrorPathsContext {
  readonly db: RinD1Database;
  readonly locales: readonly string[];
  readonly defaultLocale: string;
}

type SsrPageWithMirror<TData> = SsrPageDefinition<TData> & {
  readonly pluginId?: string;
  readonly mirrorPaths?: (ctx: ShelfMirrorPathsContext) => Promise<string[]>;
};

function resolveLocalizedShelfPath(path: string, locale?: string, defaultLocale?: string): string {
  if (!locale || !defaultLocale) return path;
  const normLoc = normalizeLocaleTag(locale);
  const normDef = normalizeLocaleTag(defaultLocale);
  if (!normLoc || !normDef) return path;
  return buildLocalizedPath(path, normLoc, normDef);
}

export function buildShelfHref(params: {
  category?: string;
  status?: string;
  page?: number;
  locale?: string;
  defaultLocale?: string;
}): string {
  const safePage =
    typeof params.page === "number" && Number.isFinite(params.page) && params.page > 1
      ? Math.trunc(params.page)
      : 1;
  const hasFilter = Boolean(params.category || params.status);
  if (!hasFilter) {
    const rawPath = safePage > 1 ? `/shelf/page/${safePage}` : "/shelf";
    return resolveLocalizedShelfPath(rawPath, params.locale, params.defaultLocale);
  }
  const sp = new URLSearchParams();
  if (params.category) sp.set("category", params.category);
  if (params.status) sp.set("status", params.status);
  if (safePage > 1) sp.set("page", String(safePage));
  const basePath = resolveLocalizedShelfPath("/shelf", params.locale, params.defaultLocale);
  const qs = sp.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

export async function loadShelfPageData(
  db: RinD1Database,
  url: URL,
  routePage?: string,
): Promise<ShelfPageData> {
  const rawCategory = url.searchParams.get("category");
  const rawStatus = url.searchParams.get("status");
  const category: ShelfCategory | "" =
    rawCategory && isShelfCategory(rawCategory) ? rawCategory : "";
  const status: ShelfStatus | "" = rawStatus && isShelfStatus(rawStatus) ? rawStatus : "";
  const page = clampInt(routePage ?? url.searchParams.get("page"), 1, 10_000, 1);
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
  } catch (err) {
    if (isMissingMediaShelfSchemaError(err)) {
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
    throw err;
  }
}

export async function resolveShelfMirrorPaths(ctx: ShelfMirrorPathsContext): Promise<string[]> {
  let total = 0;
  try {
    const row = await ctx.db
      .prepare("SELECT COUNT(*) AS total FROM media_shelf_items")
      .first<{ total?: number }>();
    total = Number(row?.total ?? 0);
  } catch (err) {
    if (!isMissingMediaShelfSchemaError(err)) throw err;
    total = 0;
  }

  const totalPages = Math.min(
    SHELF_MAX_MIRROR_PAGES,
    Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, SHELF_PUBLIC_PAGE_SIZE))),
  );
  const activeLocales = ctx.locales.length > 0 ? ctx.locales : [ctx.defaultLocale || "en"];
  const fallbackDefault = ctx.defaultLocale || activeLocales[0] || "en";
  const normDefault = normalizeLocaleTag(fallbackDefault) ?? (fallbackDefault as SupportedLocale);
  const paths = new Set<string>();

  for (const loc of activeLocales) {
    const normLoc = normalizeLocaleTag(loc) ?? (loc as SupportedLocale);
    paths.add(buildLocalizedPath("/shelf", normLoc, normDefault));
    for (let p = 2; p <= totalPages; p += 1) {
      paths.add(buildLocalizedPath(`/shelf/page/${p}`, normLoc, normDefault));
    }
  }
  return [...paths];
}

function buildIslandLabels(s: ThemeSiteViewModel): MediaShelfIslandLabels {
  return {
    categories: {
      anime: s.t(CATEGORY_LABEL_KEY.anime),
      book: s.t(CATEGORY_LABEL_KEY.book),
      movie: s.t(CATEGORY_LABEL_KEY.movie),
      game: s.t(CATEGORY_LABEL_KEY.game),
    },
    statuses: {
      watching: s.t(STATUS_LABEL_KEY.watching),
      completed: s.t(STATUS_LABEL_KEY.completed),
      wishlist: s.t(STATUS_LABEL_KEY.wishlist),
      dropped: s.t(STATUS_LABEL_KEY.dropped),
    },
    emptyPublic: s.t("mediaShelf.emptyPublic"),
    prevPage: s.t("mediaShelf.prevPage"),
    nextPage: s.t("mediaShelf.nextPage"),
    pageInfoTemplate: s.t("mediaShelf.pageInfo", { page: "{page}", totalPages: "{totalPages}" }),
    progressFmtTemplate: s.t("mediaShelf.progressFmt", {
      progress: "{progress}",
      total: "{total}",
    }),
    progressOnlyTemplate: s.t("mediaShelf.progressOnly", { progress: "{progress}" }),
    ratingStarsTemplate: s.t("mediaShelf.ratingStars", { count: "{count}" }),
    externalLinkLabel: s.t("mediaShelf.externalLinkLabel"),
  };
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
            activePatterns: [/^\/shelf(?:\/page\/\d+)?\/?$/],
          };
        },
        { order: 45 },
      ),
    );

    const pageDef: SsrPageWithMirror<ShelfPageData> = {
      id: "media-shelf",
      pluginId: "media-shelf",
      match: (path): Record<string, string> | null => {
        if (path === "/shelf" || path === "/shelf/") return {};
        const m = path.match(SHELF_PAGE_RE);
        if (!m) return null;
        const n = Number(m[1]);
        return Number.isSafeInteger(n) && n >= 1 ? { page: m[1]! } : null;
      },
      mirrorPaths: resolveShelfMirrorPaths,
      async load({ db, preloadedSite, url }, params) {
        const data = await loadShelfPageData(db, url, params.page);
        return { data, ...(preloadedSite ? { site: preloadedSite } : {}) };
      },
      render({ data, theme, site, render, slots, renderIsland }) {
        const t = theme as unknown as RinTheme;
        const s = site as unknown as ThemeSiteViewModel;
        const pageTitle = data.config.pageTitle?.trim() || s.t("mediaShelf.pageTitle");
        const totalPages = Math.max(1, Math.ceil(data.total / Math.max(1, data.pageSize)));
        const Layout = t.Layout;
        const basePath = resolveLocalizedShelfPath("/shelf", s.locale, s.defaultLocale);

        const shelfIsland = renderIsland({
          name: "media-shelf:shelf",
          hydrate: "idle",
          props: {
            category: data.category,
            status: data.status,
            page: data.page,
            pageSize: data.pageSize,
            basePath,
            labels: buildIslandLabels(s),
          },
        });

        return (
          <Layout
            site={s}
            render={render as never}
            headerActions={slots.headerActions as never}
            title={pageTitle}
            description={s.t("mediaShelf.pageSubtitle")}
          >
            <Container>
              <div class="rin-shelf-page" data-shelf-page="">
                <header class="rin-shelf-header">
                  <Text as="h1" size="xl" weight="bold">
                    {pageTitle}
                  </Text>

                  <div class="rin-shelf-filters">
                    <nav
                      class="rin-shelf-pills"
                      aria-label={s.t("mediaShelf.categoryLabel")}
                      data-shelf-categories=""
                    >
                      <a
                        href={buildShelfHref({
                          status: data.status || undefined,
                          locale: s.locale,
                          defaultLocale: s.defaultLocale,
                        })}
                        data-shelf-category=""
                        aria-current={data.category === "" ? "page" : undefined}
                        class={`rin-shelf-pill${data.category === "" ? " is-active" : ""}`}
                      >
                        {s.t("mediaShelf.allCategories")}
                      </a>
                      {SHELF_CATEGORIES.map((cat) => (
                        <a
                          key={cat}
                          href={buildShelfHref({
                            category: cat,
                            status: data.status || undefined,
                            locale: s.locale,
                            defaultLocale: s.defaultLocale,
                          })}
                          data-shelf-category={cat}
                          aria-current={data.category === cat ? "page" : undefined}
                          class={`rin-shelf-pill${data.category === cat ? " is-active" : ""}`}
                        >
                          {s.t(CATEGORY_LABEL_KEY[cat])}
                        </a>
                      ))}
                    </nav>

                    <nav
                      class="rin-shelf-pills"
                      aria-label={s.t("mediaShelf.statusLabel")}
                      data-shelf-statuses=""
                    >
                      <a
                        href={buildShelfHref({
                          category: data.category || undefined,
                          locale: s.locale,
                          defaultLocale: s.defaultLocale,
                        })}
                        data-shelf-status=""
                        aria-current={data.status === "" ? "page" : undefined}
                        class={`rin-shelf-pill is-subtle${data.status === "" ? " is-active" : ""}`}
                      >
                        {s.t("mediaShelf.allStatuses")}
                      </a>
                      {SHELF_STATUSES.map((st) => (
                        <a
                          key={st}
                          href={buildShelfHref({
                            category: data.category || undefined,
                            status: st,
                            locale: s.locale,
                            defaultLocale: s.defaultLocale,
                          })}
                          data-shelf-status={st}
                          aria-current={data.status === st ? "page" : undefined}
                          class={`rin-shelf-pill is-subtle${data.status === st ? " is-active" : ""}`}
                        >
                          {s.t(STATUS_LABEL_KEY[st])}
                        </a>
                      ))}
                    </nav>
                  </div>
                </header>

                <div class="rin-shelf-results" data-shelf-results="">
                  {data.items.length === 0 ? (
                    <div class="rin-shelf-empty" data-shelf-empty="">
                      <Text size="sm" tone="muted">
                        {s.t("mediaShelf.emptyPublic")}
                      </Text>
                    </div>
                  ) : (
                    <div class="rin-shelf-grid" data-shelf-grid="">
                      {data.items.map((item) => (
                        <ShelfPosterCard key={item.id} item={item} site={s} />
                      ))}
                    </div>
                  )}
                </div>

                <nav
                  class="rin-shelf-pagination"
                  aria-label="Pagination"
                  data-shelf-pagination=""
                  hidden={totalPages <= 1}
                >
                  {totalPages > 1 ? (
                    <div class="rin-shelf-pagination-bar">
                      {data.page > 1 ? (
                        <a
                          href={buildShelfHref({
                            category: data.category || undefined,
                            status: data.status || undefined,
                            page: data.page - 1,
                            locale: s.locale,
                            defaultLocale: s.defaultLocale,
                          })}
                          rel="prev"
                          data-shelf-page-link={String(data.page - 1)}
                          class="rin-shelf-pill rin-shelf-page-prev"
                        >
                          {s.t("mediaShelf.prevPage")}
                        </a>
                      ) : null}
                      <Text size="xs" tone="muted" class="rin-shelf-page-info">
                        {s.t("mediaShelf.pageInfo", { page: data.page, totalPages })}
                      </Text>
                      {data.page < totalPages ? (
                        <a
                          href={buildShelfHref({
                            category: data.category || undefined,
                            status: data.status || undefined,
                            page: data.page + 1,
                            locale: s.locale,
                            defaultLocale: s.defaultLocale,
                          })}
                          rel="next"
                          data-shelf-page-link={String(data.page + 1)}
                          class="rin-shelf-pill rin-shelf-page-next"
                        >
                          {s.t("mediaShelf.nextPage")}
                        </a>
                      ) : null}
                    </div>
                  ) : null}
                </nav>

                {shelfIsland as never}
              </div>
            </Container>
          </Layout>
        );
      },
    };

    ctx.onDispose(ssr.addPage<ShelfPageData>(pageDef));
  },
});

export default mediaShelfSsrPlugin;
