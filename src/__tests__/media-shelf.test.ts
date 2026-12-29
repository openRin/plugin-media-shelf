import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { RinD1Database, RinD1PreparedStatement, RinD1Result } from "@openrin/contracts";
import { Router } from "@openrin/contracts/router";
import * as v from "@openrin/contracts/validate";
import { SETTING_KEYS } from "@openrin/core";
import { renderNode, type SsrNode } from "@openrin/jsx";
import type { SsrPageDefinition, SsrRegistryService } from "@openrin/plugin-kernel/ssr";
import type { ServerEnv } from "@openrin/server";
import type { McpToolContext } from "@openrin/server/mcp-helpers";
import {
  BANGUMI_MAX_ITEMS_PER_CATEGORY,
  BANGUMI_USER_AGENT,
  mapBangumiCollectionItem,
  mapBangumiRating,
  mapBangumiStatus,
  syncBangumiCollections,
} from "../lib/bangumi-sync.ts";
import {
  createManualShelfItem,
  deleteShelfItemById,
  listShelfItems,
  readMediaShelfConfig,
  updateShelfItemById,
  writeMediaShelfConfig,
} from "../lib/shelf-store.ts";
import {
  CreateShelfItemSchema,
  clampInt,
  DEFAULT_MEDIA_SHELF_CONFIG,
  parseMediaShelfConfigJson,
  sanitizeHttpUrl,
} from "../lib/types.ts";
import {
  ensureMediaShelfTables,
  isMissingMediaShelfSchemaError,
  MEDIA_SHELF_MIGRATIONS,
  withMediaShelfSchema,
} from "../migrations.ts";
import { MEDIA_SHELF_MCP_TOOLS } from "../server/mcp-tools.ts";
import { createMediaShelfPublicRoutes } from "../server/public-routes.ts";
import { createMediaShelfRoutes } from "../server/routes.ts";
import {
  buildShelfHref,
  loadShelfPageData,
  mediaShelfSsrPlugin,
  resolveShelfMirrorPaths,
  type ShelfPageData,
} from "../ssr.tsx";

function createSqliteD1(): { d1: RinD1Database; sqlite: Database } {
  const sqlite = new Database(":memory:");
  sqlite.exec(`CREATE TABLE IF NOT EXISTS site_settings (
    key TEXT PRIMARY KEY NOT NULL,
    value_json TEXT NOT NULL,
    is_public INTEGER DEFAULT 0 NOT NULL,
    updated_at TEXT DEFAULT '' NOT NULL
  )`);

  for (const mig of MEDIA_SHELF_MIGRATIONS) {
    sqlite.exec(mig.sql);
  }

  const makeStmt = (sql: string, args: unknown[] = []): RinD1PreparedStatement => ({
    bind: (...nextArgs: unknown[]) => makeStmt(sql, nextArgs),
    async all<T = Record<string, unknown>>(): Promise<RinD1Result<T>> {
      const results = sqlite.prepare(sql).all(...(args as never[])) as T[];
      return { results, success: true };
    },
    async first<T = Record<string, unknown>>(): Promise<T | null> {
      const row = sqlite.prepare(sql).get(...(args as never[])) as T | null;
      return row ?? null;
    },
    async run(): Promise<RinD1Result> {
      sqlite.prepare(sql).run(...(args as never[]));
      return {
        results: [],
        success: true,
      };
    },
  });

  const d1: RinD1Database = {
    prepare: (sql: string) => makeStmt(sql),
    async batch<T = unknown>(statements: RinD1PreparedStatement[]): Promise<RinD1Result<T>[]> {
      const out: RinD1Result<T>[] = [];
      sqlite.exec("BEGIN");
      try {
        for (const stmt of statements) {
          out.push((await stmt.all<T>()) as RinD1Result<T>);
        }
        sqlite.exec("COMMIT");
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
      return out;
    },
  };

  return { d1, sqlite };
}

function createFakeTranslator() {
  return (key: string, params?: Record<string, string | number>) => {
    let out = key;
    if (params) {
      for (const [k, val] of Object.entries(params)) {
        out += `:${k}=${val}`;
      }
    }
    return out;
  };
}

describe("media-shelf migrations & CRUD", () => {
  it("runs migration idempotently and creates partial unique index", () => {
    const { sqlite } = createSqliteD1();
    for (const mig of MEDIA_SHELF_MIGRATIONS) {
      sqlite.exec(mig.sql);
    }
    const indexes = sqlite
      .prepare(
        "SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='media_shelf_items'",
      )
      .all() as Array<{ name: string; sql: string }>;
    const names = indexes.map((i) => i.name);
    expect(names).toContain("media_shelf_items_source_uidx");
    expect(names).toContain("media_shelf_items_cat_status_updated_idx");
  });

  it("supports manual CRUD, filtering, LIKE-safe search, and pagination", async () => {
    const { d1 } = createSqliteD1();

    const a = await createManualShelfItem(
      d1,
      {
        category: "anime",
        status: "watching",
        title: "Frieren: Beyond Journey's End",
        originalTitle: "葬送のフリーレン",
        coverUrl: "https://example.com/frieren.jpg",
        externalUrl: "https://bgm.tv/subject/400602",
        progress: 12,
        totalProgress: 28,
        rating: 5,
        note: "100% cozy fantasy",
      },
      "2026-01-01T00:00:00.000Z",
    );
    const b = await createManualShelfItem(
      d1,
      {
        category: "book",
        status: "completed",
        title: "Three-Body Problem",
        originalTitle: "三体",
        progress: 3,
        totalProgress: 3,
        rating: 4,
        note: "Classic sci-fi",
      },
      "2026-01-02T00:00:00.000Z",
    );
    await createManualShelfItem(
      d1,
      {
        category: "movie",
        status: "wishlist",
        title: "Spirited Away",
        rating: 5,
      },
      "2026-01-03T00:00:00.000Z",
    );

    const allPage1 = await listShelfItems(d1, { limit: 2, offset: 0 });
    expect(allPage1.total).toBe(3);
    expect(allPage1.items.map((i) => i.title)).toEqual(["Spirited Away", "Three-Body Problem"]);

    const allPage2 = await listShelfItems(d1, { limit: 2, offset: 2 });
    expect(allPage2.items.map((i) => i.title)).toEqual(["Frieren: Beyond Journey's End"]);

    const filtered = await listShelfItems(d1, {
      category: "anime",
      status: "watching",
      limit: 10,
      offset: 0,
    });
    expect(filtered.total).toBe(1);
    expect(filtered.items[0]?.id).toBe(a.id);

    const percentSearch = await listShelfItems(d1, { q: "100%", limit: 10, offset: 0 });
    expect(percentSearch.total).toBe(1);
    expect(percentSearch.items[0]?.id).toBe(a.id);

    const updated = await updateShelfItemById(d1, b.id, { status: "watching", progress: 2 });
    expect(updated?.status).toBe("watching");
    expect(updated?.progress).toBe(2);

    const deleted = await deleteShelfItemById(d1, b.id);
    expect(deleted).toBe(true);
    expect(await deleteShelfItemById(d1, 9999)).toBe(false);
  });

  it("rejects non-http(s) URLs in schema and sanitizer", () => {
    expect(sanitizeHttpUrl("javascript:alert(1)")).toBe("");
    expect(sanitizeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe("");
    expect(sanitizeHttpUrl("https://bgm.tv/subject/1")).toBe("https://bgm.tv/subject/1");

    const badCover = v.safeParse(CreateShelfItemSchema, {
      category: "anime",
      status: "watching",
      title: "Bad Cover",
      coverUrl: "javascript:alert(1)",
    });
    expect(badCover.success).toBe(false);

    const badExt = v.safeParse(CreateShelfItemSchema, {
      category: "book",
      status: "wishlist",
      title: "Bad Link",
      externalUrl: "vbscript:msgbox(1)",
    });
    expect(badExt.success).toBe(false);
  });
});

describe("Bangumi sync & deduplication", () => {
  it("maps statuses, ratings, and rejects unsafe cover URLs", () => {
    expect(mapBangumiStatus(1)).toBe("wishlist");
    expect(mapBangumiStatus(2)).toBe("completed");
    expect(mapBangumiStatus(3)).toBe("watching");
    expect(mapBangumiStatus(4)).toBe("watching");
    expect(mapBangumiStatus(5)).toBe("dropped");

    expect(mapBangumiRating(0)).toBe(0);
    expect(mapBangumiRating(9)).toBe(5);
    expect(mapBangumiRating(7)).toBe(4);
    expect(mapBangumiRating(1)).toBe(1);

    const mapped = mapBangumiCollectionItem("anime", {
      subject_id: 400602,
      type: 3,
      rate: 9,
      ep_status: 16,
      comment: "Masterpiece",
      subject: {
        id: 400602,
        name: "葬送のフリーレン",
        name_cn: "葬送的芙莉莲",
        total_episodes: 28,
        images: { large: "javascript:alert(1)" },
      },
    });
    expect(mapped).not.toBeNull();
    expect(mapped?.coverUrl).toBe("");
    expect(mapped?.externalUrl).toBe("https://bgm.tv/subject/400602");
    expect(mapped?.rating).toBe(5);
    expect(mapped?.status).toBe("watching");
    expect(mapped?.progress).toBe(16);
    expect(mapped?.totalProgress).toBe(28);
  });

  it("syncs with compliant User-Agent, caps at 60/category, and deduplicates on re-sync", async () => {
    const { d1 } = createSqliteD1();
    const seenUrls: string[] = [];
    const seenUserAgents: string[] = [];
    let callCount = 0;

    const mockFetch = Object.assign(
      async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        seenUrls.push(url);
        const headers = new Headers(init?.headers);
        seenUserAgents.push(headers.get("User-Agent") ?? "");
        callCount++;

        const offset = Number(new URL(url).searchParams.get("offset") ?? 0);
        if (url.includes("subject_type=2")) {
          const batch = Array.from({ length: 30 }, (_, idx) => {
            const id = 1000 + offset + idx;
            return {
              subject_id: id,
              type: offset === 0 && idx === 0 ? 3 : 2,
              rate: 8,
              ep_status: callCount > 3 && id === 1000 ? 24 : 12,
              subject: {
                id,
                name: `Anime ${id}`,
                name_cn: `番剧 ${id}`,
                total_episodes: 24,
                images: { common: `https://lain.bgm.tv/pic/cover/c/${id}.jpg` },
              },
            };
          });
          return new Response(JSON.stringify({ data: batch, total: 120, limit: 30, offset }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ data: [], total: 0, limit: 30, offset: 0 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
      { preconnect: () => {} },
    ) as typeof fetch;

    const first = await syncBangumiCollections(d1, {
      username: "openrin_user",
      syncTypes: ["anime"],
      fetchImpl: mockFetch,
    });
    expect(first.synced).toBe(BANGUMI_MAX_ITEMS_PER_CATEGORY);
    expect(first.errors).toEqual([]);
    expect(seenUrls.length).toBe(2);
    expect(seenUserAgents.every((ua) => ua === BANGUMI_USER_AGENT)).toBe(true);

    const second = await syncBangumiCollections(d1, {
      username: "openrin_user",
      syncTypes: ["anime"],
      fetchImpl: mockFetch,
    });
    expect(second.synced).toBe(BANGUMI_MAX_ITEMS_PER_CATEGORY);

    const stored = await listShelfItems(d1, { limit: 100, offset: 0 });
    expect(stored.total).toBe(BANGUMI_MAX_ITEMS_PER_CATEGORY);
  });
});

describe("SSR /shelf page", () => {
  it("registers nav item and renders poster cards, filters, path pagination, and island", async () => {
    const { d1 } = createSqliteD1();
    for (let i = 1; i <= 26; i++) {
      await createManualShelfItem(
        d1,
        {
          category: i % 2 === 0 ? "anime" : "book",
          status: "watching",
          title: `Shelf Item ${i}`,
          progress: 3,
          totalProgress: 12,
          rating: 4,
          coverUrl: i === 26 ? "https://example.com/26.jpg" : "",
          externalUrl: i === 26 ? "https://bgm.tv/subject/26" : "",
          note: i === 26 ? "Great pacing" : "",
        },
        new Date(Date.UTC(2026, 0, i)).toISOString(),
      );
    }

    let registeredPage:
      | (SsrPageDefinition<ShelfPageData> & {
          pluginId?: string;
          mirrorPaths?: (ctx: {
            db: RinD1Database;
            locales: readonly string[];
            defaultLocale: string;
          }) => Promise<string[]>;
        })
      | null = null;
    let navCount = 0;
    const islandCalls: Array<{ name: string; hydrate?: string; props: Record<string, unknown> }> =
      [];

    const fakeSsr: SsrRegistryService = {
      addPage<TData>(def: SsrPageDefinition<TData>) {
        registeredPage = def as unknown as typeof registeredPage;
        return () => {};
      },
      addSlot: () => () => {},
      addNavItem: () => {
        navCount++;
        return () => {};
      },
      addLiveFragment: () => () => {},
      addProseEmbed: () => () => {},
      registerEnhancerTrigger: () => () => {},
      extendPageBatch: () => () => {},
    };

    mediaShelfSsrPlugin.apply(
      {
        id: "media-shelf",
        config: {},
        require: (name: string) => {
          if (name === "ssr") return fakeSsr;
          throw new Error(`Unexpected service ${name}`);
        },
        service: () => undefined,
        inject: () => {},
        on: () => () => {},
        emit: async () => {},
        onDispose: () => {},
      } as never,
      {},
    );

    expect(navCount).toBe(1);
    expect(registeredPage).not.toBeNull();
    expect(registeredPage!.pluginId).toBe("media-shelf");
    expect(typeof registeredPage!.mirrorPaths).toBe("function");
    expect(registeredPage!.match("/shelf")).toEqual({});
    expect(registeredPage!.match("/shelf/")).toEqual({});
    expect(registeredPage!.match("/shelf/page/2")).toEqual({ page: "2" });
    expect(registeredPage!.match("/shelf/page/2/")).toEqual({ page: "2" });
    expect(registeredPage!.match("/shelf/page/0")).toBeNull();
    expect(registeredPage!.match("/other")).toBeNull();

    const url = new URL("https://example.com/shelf?category=anime&page=1");
    const loaded = await registeredPage!.load(
      { path: "/shelf", url, db: d1, site: {}, preloadedSite: {} },
      {},
    );
    expect(loaded).not.toBeNull();
    expect(loaded!.data.total).toBe(13);
    expect(loaded!.data.items[0]?.title).toBe("Shelf Item 26");

    const page2Loaded = await registeredPage!.load(
      {
        path: "/shelf/page/2",
        url: new URL("https://example.com/shelf/page/2"),
        db: d1,
        site: {},
        preloadedSite: {},
      },
      { page: "2" },
    );
    expect(page2Loaded!.data.page).toBe(2);
    expect(page2Loaded!.data.items.length).toBe(2);
    expect(page2Loaded!.data.items.map((i) => i.title)).toEqual(["Shelf Item 2", "Shelf Item 1"]);

    const allLoaded = await registeredPage!.load(
      {
        path: "/shelf",
        url: new URL("https://example.com/shelf?page=1"),
        db: d1,
        site: {},
        preloadedSite: {},
      },
      {},
    );

    const rendered = registeredPage!.render({
      data: allLoaded!.data,
      theme: {
        Layout: ({ children }: { children?: SsrNode }) => children ?? null,
      },
      site: {
        siteName: "Test Blog",
        locale: "en",
        defaultLocale: "en",
        t: createFakeTranslator(),
      },
      render: { origin: "https://example.com", pathname: "/shelf" },
      slots: {},
      renderIsland: (call) => {
        islandCalls.push(call);
        return null;
      },
      url: new URL("https://example.com/shelf?page=1"),
    }) as SsrNode;

    const html = renderNode(rendered);
    expect(html).not.toContain("mediaShelf.pageSubtitle");
    expect(html).toContain("Shelf Item 26");
    expect(html).toContain("Great pacing");
    expect(html).toContain("https://example.com/26.jpg");
    expect(html).toContain("?category=anime");
    expect(html).toContain('href="/shelf/page/2"');
    expect(html).toContain("data-shelf-page");
    expect(html).toContain("data-shelf-categories");
    expect(html).toContain("data-shelf-statuses");
    expect(html).toContain("data-shelf-grid");
    expect(html).toContain("data-shelf-pagination");
    expect(html).toContain('class="rin-shelf-pagination-bar"');
    expect(html).toContain("rin-shelf-page-info");
    expect(html).toContain("rin-shelf-page-next");
    expect(html).toContain('data-shelf-page-link="2"');
    const css = await Bun.file(new URL("../styles.less", import.meta.url)).text();
    expect(css).toContain("grid-template-columns: 1fr auto 1fr;");
    expect(css).toContain("grid-template-columns: repeat(2, minmax(0, 1fr));");
    expect(css).not.toContain("rin-shelf-cover-badges");
    expect(css).not.toContain("rin-shelf-card-foot");
    expect(css).not.toContain("rin-shelf-ext-link");
    expect(css).not.toMatch(/border-left|border-inline-start/);
    expect(html).not.toContain("rin-shelf-cover-badges");
    expect(html).not.toContain("rin-shelf-card-foot");
    expect(html).not.toContain("rin-shelf-ext-link");
    expect(html).toContain('class="rin-shelf-head"');
    expect(html).toContain('class="rin-shelf-title-link"');
    expect(html).toContain('class="rin-shelf-title-icon"');
    expect(html).toContain('class="rin-shelf-meta-pill"');
    expect(html).toContain('class="rin-shelf-status is-watching"');
    expect(html).toContain('class="rin-shelf-metrics"');
    expect(html).toContain('class="rin-shelf-stars-filled"');
    expect(html).toContain("★★★★");
    expect(html).toContain('class="rin-shelf-stars-empty"');
    expect(html).toContain("☆");
    expect(html).toContain("rin-shelf-progress-bar");

    const islandSource = await Bun.file(new URL("../island.ts", import.meta.url)).text();
    expect(islandSource).not.toContain("rin-shelf-cover-badges");
    expect(islandSource).not.toContain("rin-shelf-card-foot");
    expect(islandSource).not.toContain("rin-shelf-ext-link");
    expect(islandSource).toContain("rin-shelf-meta-pill");
    expect(islandSource).toContain("rin-shelf-title-link");
    expect(islandSource).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);

    const adminCardSource = await Bun.file(
      new URL("../admin/ShelfAdminCard.vue", import.meta.url),
    ).text();
    expect(adminCardSource).not.toContain('tone="info"');
    expect(adminCardSource).toContain("statusTone(props.item.status)");

    expect(islandCalls.length).toBe(1);
    expect(islandCalls[0]!.name).toBe("media-shelf:shelf");
    expect(islandCalls[0]!.hydrate).toBe("idle");
    expect(islandCalls[0]!.props.pageSize).toBe(24);
    expect(islandCalls[0]!.props.basePath).toBe("/shelf");
    expect(islandCalls[0]!.props.labels).toBeTruthy();

    expect(buildShelfHref({ page: 2, locale: "zh-CN", defaultLocale: "en" })).toBe(
      "/zh-cn/shelf/page/2",
    );
    expect(
      buildShelfHref({ category: "anime", page: 2, locale: "zh-CN", defaultLocale: "en" }),
    ).toBe("/zh-cn/shelf?category=anime&page=2");
  });

  it("computes localized mirrorPaths capped at 20 pages", async () => {
    const { d1 } = createSqliteD1();
    const stmt = d1.prepare(
      `INSERT INTO media_shelf_items (
        category, status, title, original_title, cover_url, external_url,
        source, source_id, progress, total_progress, rating, note, updated_at, created_at
      ) VALUES ('anime', 'watching', ?, '', '', '', 'manual', NULL, 0, 0, 0, '', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    );
    await d1.batch(Array.from({ length: 520 }, (_, idx) => stmt.bind(`Item ${idx + 1}`)));

    const paths = await resolveShelfMirrorPaths({
      db: d1,
      locales: ["en", "zh-CN"],
      defaultLocale: "en",
    });
    expect(paths).toContain("/shelf");
    expect(paths).toContain("/shelf/page/20");
    expect(paths).not.toContain("/shelf/page/21");
    expect(paths).toContain("/zh-cn/shelf");
    expect(paths).toContain("/zh-cn/shelf/page/20");
    expect(paths.length).toBe(40);
  });
});

describe("Public API, cache scopes & manifest", () => {
  it("serves GET /v1/media-shelf/items with filtering, pagination, counts, and cache headers", async () => {
    const { d1 } = createSqliteD1();
    await createManualShelfItem(
      d1,
      { category: "anime", status: "watching", title: "A1" },
      "2026-01-01T00:00:00.000Z",
    );
    await createManualShelfItem(
      d1,
      { category: "anime", status: "completed", title: "A2" },
      "2026-01-02T00:00:00.000Z",
    );
    await createManualShelfItem(
      d1,
      { category: "book", status: "watching", title: "B1" },
      "2026-01-03T00:00:00.000Z",
    );

    const { Router } = await import("@openrin/contracts/router");
    const outer = new Router();
    outer.use("*", async (c, next) => {
      c.set("rawDb" as never, d1 as never);
      await next();
    });
    outer.route("/v1/media-shelf", createMediaShelfPublicRoutes());

    const res = await outer.fetch(
      new Request(
        "https://example.com/v1/media-shelf/items?category=anime&status=all&page=1&pageSize=120",
      ),
      { DB: d1 } as never,
      {} as never,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60, s-maxage=120");
    const body = (await res.json()) as {
      items: Array<{ title: string }>;
      total: number;
      page: number;
      pageSize: number;
      counts: {
        total: number;
        categories: Record<string, number>;
        statuses: Record<string, number>;
      };
    };
    expect(body.items.map((i) => i.title)).toEqual(["A2", "A1"]);
    expect(body.total).toBe(2);
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(60);
    expect(body.counts.total).toBe(3);
    expect(body.counts.categories).toEqual({ anime: 2, book: 1, movie: 0, game: 0 });
    expect(body.counts.statuses).toEqual({ watching: 2, completed: 1, wishlist: 0, dropped: 0 });

    const pagedRes = await outer.fetch(
      new Request("https://example.com/v1/media-shelf/items?category=all&page=2&pageSize=2"),
      { DB: d1 } as never,
      {} as never,
    );
    const pagedBody = (await pagedRes.json()) as {
      items: Array<{ title: string }>;
      total: number;
      page: number;
    };
    expect(pagedBody.total).toBe(3);
    expect(pagedBody.page).toBe(2);
    expect(pagedBody.items.map((i) => i.title)).toEqual(["A1"]);
  });

  it("emits plugin:media-shelf cache scope on admin mutations and exposes island in manifest", async () => {
    const { d1 } = createSqliteD1();
    const { Router } = await import("@openrin/contracts/router");
    const outer = new Router();
    outer.use("*", async (c, next) => {
      c.set("rawDb" as never, d1 as never);
      c.set(
        "user" as never,
        {
          id: 1,
          username: "admin",
          displayName: "Admin",
          role: "admin",
          avatarUrl: null,
          email: "admin@example.com",
        } as never,
      );
      await next();
    });
    outer.route("/v1/admin/media-shelf", createMediaShelfRoutes());

    const createRes = await outer.fetch(
      new Request("https://example.com/v1/admin/media-shelf/items", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category: "movie", status: "completed", title: "Arrival" }),
      }),
      { DB: d1 } as never,
      {} as never,
    );
    expect(createRes.status).toBe(201);

    const manifest = (await import("../../rin.plugin.json")) as {
      default: {
        islands?: Record<string, string>;
        serverCapabilities?: { routes?: string[]; publicReadRoutes?: string[] };
      };
    };
    expect(manifest.default.islands?.shelf).toBe("./src/island.ts");
    expect(manifest.default.serverCapabilities?.routes).toEqual([
      "/v1/admin/media-shelf",
      "/v1/media-shelf",
    ]);
    expect(manifest.default.serverCapabilities?.publicReadRoutes).toEqual(["/v1/media-shelf"]);

    const pkg = (await import("../../package.json")) as {
      default: { exports?: Record<string, string> };
    };
    expect(pkg.default.exports?.["./island"]).toBe("./src/island.ts");
  });
});

describe("Admin routes & MCP tools", () => {
  it("supports list_shelf_items, upsert_shelf_item (create/update), and delete_shelf_item", async () => {
    const { d1 } = createSqliteD1();

    const adminUser = {
      id: 1,
      username: "admin",
      displayName: "Admin",
      role: "admin" as const,
      avatarUrl: null,
      email: "admin@example.com",
    };

    const wrappedFetch = async (req: Request): Promise<Response> => {
      const wrapperRouter = createMediaShelfRoutes();
      const { Router } = await import("@openrin/contracts/router");
      const outer = new Router();
      outer.use("*", async (c, next) => {
        c.set("rawDb" as never, d1 as never);
        c.set("user" as never, adminUser as never);
        await next();
      });
      outer.route("/v1/admin/media-shelf", wrapperRouter);
      return outer.fetch(req, { DB: d1 } as never, {} as never);
    };

    const ctx: McpToolContext = {
      origin: "https://example.com",
      headers: new Headers(),
      user: adminUser as never,
      authMode: "pat",
      sessionId: null,
      db: d1 as never,
      rawDb: d1 as unknown as D1Database,
      internalFetch: wrappedFetch,
    };

    const upsertTool = MEDIA_SHELF_MCP_TOOLS.find((t) => t.name === "upsert_shelf_item")!;
    const listTool = MEDIA_SHELF_MCP_TOOLS.find((t) => t.name === "list_shelf_items")!;
    const deleteTool = MEDIA_SHELF_MCP_TOOLS.find((t) => t.name === "delete_shelf_item")!;

    const created = await upsertTool.execute(
      {
        category: "game",
        status: "watching",
        title: "Hollow Knight",
        progress: 40,
        totalProgress: 100,
        rating: 5,
      },
      ctx,
    );
    expect(created.isError).toBeFalsy();
    const createdId = (created.data as { id: number }).id;
    expect(createdId).toBeGreaterThan(0);

    const updated = await upsertTool.execute(
      { id: createdId, status: "completed", progress: 100 },
      ctx,
    );
    expect(updated.isError).toBeFalsy();
    expect((updated.data as { status: string }).status).toBe("completed");

    const listed = await listTool.execute({ category: "game", status: "completed" }, ctx);
    expect(listed.isError).toBeFalsy();
    expect((listed.data as { total: number }).total).toBe(1);

    const removed = await deleteTool.execute({ id: createdId }, ctx);
    expect(removed.isError).toBeFalsy();

    const afterDelete = await listTool.execute({}, ctx);
    expect((afterDelete.data as { total: number }).total).toBe(0);
  });
});

describe("media-shelf security regressions", () => {
  it("rejects credentialed URLs, blocks Bangumi 3xx redirects, and enforces byte cap", async () => {
    const { isSafeHttpUrl, sanitizeHttpUrl } = await import("../lib/types.ts");
    const { BANGUMI_MAX_RESPONSE_BYTES, fetchBangumiCategoryCollections } = await import(
      "../lib/bangumi-sync.ts"
    );

    expect(isSafeHttpUrl("https://user:pass@example.com/cover.jpg")).toBe(false);
    expect(sanitizeHttpUrl("https://user:pass@example.com/cover.jpg")).toBe("");

    let seenRedirect: RequestRedirect | undefined;
    let cancelled = false;
    const redirectFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seenRedirect = init?.redirect;
      return new Response(
        new ReadableStream({
          cancel() {
            cancelled = true;
          },
        }),
        { status: 302, headers: { Location: "https://internal.invalid/" } },
      );
    }) as unknown as typeof fetch;

    await expect(fetchBangumiCategoryCollections("tester", "anime", redirectFetch)).rejects.toThrow(
      /unexpected redirect/,
    );
    expect(seenRedirect).toBe("manual");
    expect(cancelled).toBe(true);

    let bigCancelled = false;
    const bigBytes = new Uint8Array(BANGUMI_MAX_RESPONSE_BYTES + 1024);
    const bigFetch = (async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(ctrl) {
            ctrl.enqueue(bigBytes);
          },
          cancel() {
            bigCancelled = true;
          },
        }),
        { status: 200 },
      )) as unknown as typeof fetch;

    await expect(fetchBangumiCategoryCollections("tester", "anime", bigFetch)).rejects.toThrow(
      /exceeded/,
    );
    expect(bigCancelled).toBe(true);
  });

  it("registers unified task metadata, creates managed job on sync-bangumi, and honors cancellation", async () => {
    const { mediaShelfServerPlugin } = await import("../server.ts");
    const { d1: db, sqlite } = createSqliteD1();
    await ensureMediaShelfTables(db);
    await writeMediaShelfConfig(db, {
      bangumiUsername: "rinuser",
      syncTypes: ["anime"],
      autoSync: false,
      pageTitle: "",
    });

    let registeredMeta: Record<string, unknown> | undefined;
    let registeredHandler:
      | ((data: Record<string, unknown>, ctx: Record<string, unknown>) => Promise<void>)
      | undefined;
    const startJobSpecs: Record<string, unknown>[] = [];
    const enqueueCalls: Array<{ task: unknown; options?: unknown }> = [];

    const mockQueue = {
      register: (
        _type: string,
        handler: (data: Record<string, unknown>, ctx: Record<string, unknown>) => Promise<void>,
        meta?: Record<string, unknown>,
      ) => {
        registeredHandler = handler;
        registeredMeta = meta;
        return () => {};
      },
      enqueue: async (
        _env: Record<string, unknown>,
        _execCtx: unknown,
        task: unknown,
        options?: unknown,
      ) => {
        enqueueCalls.push({ task, options });
        return "queue" as const;
      },
      enqueueBatch: async () => "queue" as const,
      startJob: async (spec: Record<string, unknown>) => {
        startJobSpecs.push(spec);
        return { id: "ms-job-1", generation: 1 };
      },
    };

    mediaShelfServerPlugin.apply(
      {
        require: (name: string) => {
          if (name === "router") return { lazy: () => () => {} };
          return undefined;
        },
        service: (name: string) => (name === "queue" ? mockQueue : undefined),
        inject: (deps: readonly string[], fn: (sub: unknown) => void) => {
          if (deps.includes("queue")) {
            fn({
              require: () => mockQueue,
              onDispose: () => {},
            });
          }
        },
        on: () => {},
        onDispose: () => {},
      } as never,
      {},
    );

    expect(registeredMeta).toEqual({
      pluginId: "media-shelf",
      title: "mediaShelf.taskSyncBangumi",
      permission: "site:manage",
      cacheScope: "plugin:media-shelf",
      retryable: true,
    });

    // Cancelled job exits before syncing Bangumi
    const advances: unknown[] = [];
    await registeredHandler!(
      { username: "rinuser", syncTypes: ["anime"] },
      {
        db,
        env: {},
        attempts: 1,
        isFinalAttempt: true,
        job: {
          isCancelled: async () => true,
          advance: async (outcome: string, detail?: unknown) => {
            advances.push({ outcome, detail });
          },
        },
      },
    );
    expect(advances).toHaveLength(0);

    // POST /sync-bangumi starts a managed job and passes jobId/generation to queue.enqueue
    const app = new Router<ServerEnv>();
    app.use("*", async (c, next) => {
      c.set("rawDb", db as unknown as D1Database);
      c.set("user", { id: 3, role: "admin" } as never);
      await next();
    });
    app.route("/", createMediaShelfRoutes({ getQueue: () => mockQueue as never }));

    const res = await app.fetch(new Request("http://localhost/sync-bangumi", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ queued: true, mode: "queue", username: "rinuser" });
    expect(startJobSpecs[0]).toMatchObject({
      type: "media-shelf:sync-bangumi",
      pluginId: "media-shelf",
      dedupeKey: "media-shelf:sync-bangumi",
      total: 1,
      cacheScope: "plugin:media-shelf",
      createdBy: 3,
    });
    expect(enqueueCalls[0]?.options).toEqual({
      jobId: "ms-job-1",
      generation: 1,
      managed: true,
    });
    sqlite.close();
  });

  it("GET /items performs zero DDL on both warm DB and cold read-only DB with missing table", async () => {
    const createSpyD1 = (withMediaShelfTable: boolean) => {
      const sqlite = new Database(":memory:");
      sqlite.exec(`CREATE TABLE IF NOT EXISTS site_settings (
        key TEXT PRIMARY KEY NOT NULL,
        value_json TEXT NOT NULL,
        is_public INTEGER DEFAULT 0 NOT NULL,
        updated_at TEXT DEFAULT '' NOT NULL
      )`);
      if (withMediaShelfTable) {
        for (const mig of MEDIA_SHELF_MIGRATIONS) {
          sqlite.exec(mig.sql);
        }
      }

      const preparedSqls: string[] = [];
      const makeStmt = (sql: string, args: unknown[] = []): RinD1PreparedStatement => ({
        bind: (...nextArgs: unknown[]) => makeStmt(sql, nextArgs),
        async all<T = Record<string, unknown>>(): Promise<RinD1Result<T>> {
          const results = sqlite.prepare(sql).all(...(args as never[])) as T[];
          return { results, success: true };
        },
        async first<T = Record<string, unknown>>(): Promise<T | null> {
          const row = sqlite.prepare(sql).get(...(args as never[])) as T | null;
          return row ?? null;
        },
        async run(): Promise<RinD1Result> {
          sqlite.prepare(sql).run(...(args as never[]));
          return { results: [], success: true };
        },
      });

      const d1: RinD1Database = {
        prepare: (sql: string) => {
          preparedSqls.push(sql);
          return makeStmt(sql);
        },
        async batch<T = unknown>(statements: RinD1PreparedStatement[]): Promise<RinD1Result<T>[]> {
          const out: RinD1Result<T>[] = [];
          sqlite.exec("BEGIN");
          try {
            for (const stmt of statements) {
              out.push((await stmt.all<T>()) as RinD1Result<T>);
            }
            sqlite.exec("COMMIT");
          } catch (err) {
            sqlite.exec("ROLLBACK");
            throw err;
          }
          return out;
        },
      };

      return { d1, sqlite, preparedSqls };
    };

    const mountAdmin = (d1: RinD1Database) => {
      const app = new Router<ServerEnv>();
      app.use("*", async (c, next) => {
        c.set("rawDb", d1 as unknown as D1Database);
        c.set("user", { id: 1, role: "admin" } as never);
        await next();
      });
      app.route("/v1/admin/media-shelf", createMediaShelfRoutes());
      return app;
    };

    // Warm DB: zero DDL statements on GET /items
    const warm = createSpyD1(true);
    await createManualShelfItem(warm.d1, {
      category: "anime",
      status: "watching",
      title: "Warm Item",
    });
    warm.preparedSqls.length = 0;

    const warmApp = mountAdmin(warm.d1);
    const warmRes = await warmApp.fetch(new Request("http://localhost/v1/admin/media-shelf/items"));
    expect(warmRes.status).toBe(200);
    const warmBody = (await warmRes.json()) as { items: Array<{ title: string }>; total: number };
    expect(warmBody.total).toBe(1);
    expect(warmBody.items[0]?.title).toBe("Warm Item");
    expect(warm.preparedSqls.some((sql) => /\bCREATE\s+(?:TABLE|INDEX)\b/i.test(sql))).toBe(false);
    warm.sqlite.close();

    // Cold DB: missing table returns empty 200 with zero DDL statements
    const cold = createSpyD1(false);
    const coldApp = mountAdmin(cold.d1);
    const coldRes1 = await coldApp.fetch(
      new Request("http://localhost/v1/admin/media-shelf/items?limit=20"),
    );
    expect(coldRes1.status).toBe(200);
    expect(await coldRes1.json()).toEqual({
      items: [],
      total: 0,
      limit: 20,
      offset: 0,
      page: 1,
    });
    expect(cold.preparedSqls.some((sql) => /\bCREATE\s+(?:TABLE|INDEX)\b/i.test(sql))).toBe(false);

    cold.preparedSqls.length = 0;
    const coldRes2 = await coldApp.fetch(
      new Request("http://localhost/v1/admin/media-shelf/items?limit=20"),
    );
    expect(coldRes2.status).toBe(200);
    expect(await coldRes2.json()).toEqual({
      items: [],
      total: 0,
      limit: 20,
      offset: 0,
      page: 1,
    });
    expect(cold.preparedSqls.some((sql) => /\bCREATE\s+(?:TABLE|INDEX)\b/i.test(sql))).toBe(false);

    // Non-schema errors are rethrown without running DDL
    await expect(
      withMediaShelfSchema(cold.d1, async () => {
        throw new Error("D1_ERROR: temporary overload");
      }),
    ).rejects.toThrow("temporary overload");
    expect(cold.preparedSqls.some((sql) => /\bCREATE\s+(?:TABLE|INDEX)\b/i.test(sql))).toBe(false);

    // Non-schema error on GET /items returns 500 without running DDL
    const failingAdmin = new Router<ServerEnv>();
    let capturedErr: unknown;
    failingAdmin.onError((err, c) => {
      capturedErr = err;
      return c.json({ error: "internal" }, 500);
    });
    const transientErr = new Error("D1_ERROR: temporary overload");
    const failingDb: RinD1Database = {
      prepare: (sql) => {
        cold.preparedSqls.push(sql);
        const failStmt = (): RinD1PreparedStatement => ({
          bind: () => failStmt(),
          all: async () => {
            throw transientErr;
          },
          first: async () => {
            throw transientErr;
          },
          run: async () => {
            throw transientErr;
          },
        });
        return failStmt();
      },
      batch: async () => {
        throw transientErr;
      },
    };
    failingAdmin.use("*", async (c, next) => {
      c.set("rawDb", failingDb as unknown as D1Database);
      c.set("user", { id: 1, role: "admin" } as never);
      await next();
    });
    failingAdmin.route("/v1/admin/media-shelf", createMediaShelfRoutes());
    cold.preparedSqls.length = 0;
    const failRes = await failingAdmin.fetch(
      new Request("http://localhost/v1/admin/media-shelf/items"),
    );
    expect(failRes.status).toBe(500);
    expect(capturedErr).toBe(transientErr);
    expect(cold.preparedSqls.some((sql) => /\bCREATE\s+(?:TABLE|INDEX)\b/i.test(sql))).toBe(false);
    cold.sqlite.close();
  });

  it("skips unchanged Bangumi rows and only bumps cache_epoch when at least one row changes", async () => {
    const { d1: baseDb, sqlite } = createSqliteD1();
    const writtenSqls: string[] = [];
    const spyingDb: RinD1Database = {
      prepare: (sql) => {
        const track = () => {
          if (/^\s*(?:INSERT|UPDATE|DELETE)\b/i.test(sql)) {
            writtenSqls.push(sql);
          }
        };
        const wrapStmt = (stmt: RinD1PreparedStatement): RinD1PreparedStatement => ({
          bind: (...args: unknown[]) => wrapStmt(stmt.bind(...args)),
          all: async <T = Record<string, unknown>>() => {
            track();
            return stmt.all<T>();
          },
          first: async <T = Record<string, unknown>>() => {
            track();
            return stmt.first<T>();
          },
          run: async () => {
            track();
            return stmt.run();
          },
        });
        return wrapStmt(baseDb.prepare(sql));
      },
      batch: (stmts) => baseDb.batch(stmts),
    };

    const getEpoch = () => {
      const row = sqlite
        .prepare("SELECT value_json FROM site_settings WHERE key = ?")
        .get(SETTING_KEYS.CACHE_EPOCH) as { value_json?: string } | null;
      return row?.value_json ?? null;
    };

    let epStatus = 10;
    const makeFetch = () =>
      (async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                subject_id: 101,
                type: 3,
                rate: 8,
                ep_status: epStatus,
                comment: "good",
                subject: { id: 101, name: "Show A", total_episodes: 12 },
              },
              {
                subject_id: 102,
                type: 2,
                rate: 10,
                ep_status: 24,
                comment: "great",
                updated_at: "2026-01-01T00:00:00.000Z",
                subject: { id: 102, name: "Show B", total_episodes: 24 },
              },
            ],
            total: 2,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as unknown as typeof fetch;

    try {
      // 1) First sync inserts 2 rows and bumps cache_epoch
      const first = await syncBangumiCollections(spyingDb, {
        username: "rinuser",
        syncTypes: ["anime"],
        fetchImpl: makeFetch(),
        nowIso: "2026-01-02T00:00:00.000Z",
      });
      expect(first.synced).toBe(2);
      expect(writtenSqls.filter((s) => s.includes("INSERT INTO media_shelf_items")).length).toBe(2);
      expect(writtenSqls.filter((s) => s.includes("site_settings")).length).toBe(1);
      expect(getEpoch()).toBe("2");

      // 2) Second identical sync (even with a newer nowIso and item 101 lacking updated_at):
      // 0 item writes and 0 cache_epoch bump
      writtenSqls.length = 0;
      const second = await syncBangumiCollections(spyingDb, {
        username: "rinuser",
        syncTypes: ["anime"],
        fetchImpl: makeFetch(),
        nowIso: "2026-01-03T00:00:00.000Z",
      });
      expect(second.synced).toBe(2);
      expect(writtenSqls.length).toBe(0);
      expect(getEpoch()).toBe("2");

      // 3) Third sync updates only item 101: 1 item write and 1 cache_epoch bump
      writtenSqls.length = 0;
      epStatus = 11;
      const third = await syncBangumiCollections(spyingDb, {
        username: "rinuser",
        syncTypes: ["anime"],
        fetchImpl: makeFetch(),
        nowIso: "2026-01-04T00:00:00.000Z",
      });
      expect(third.synced).toBe(2);
      expect(writtenSqls.filter((s) => s.includes("INSERT INTO media_shelf_items")).length).toBe(1);
      expect(writtenSqls.filter((s) => s.includes("site_settings")).length).toBe(1);
      expect(getEpoch()).toBe("3");
    } finally {
      sqlite.close();
    }
  });

  it("clampInt returns fallback for null, undefined, empty string, and booleans", () => {
    expect(clampInt(null, 1, 100, 20)).toBe(20);
    expect(clampInt(undefined, 1, 100, 20)).toBe(20);
    expect(clampInt("", 1, 100, 20)).toBe(20);
    expect(clampInt(false, 1, 100, 20)).toBe(20);
    expect(clampInt(true, 1, 100, 20)).toBe(20);
    expect(clampInt(0, 1, 100, 20)).toBe(1);
    expect(clampInt("15", 1, 100, 20)).toBe(15);
    expect(clampInt("not-a-number", 1, 100, 20)).toBe(20);
  });

  it("writeMediaShelfConfig skips unchanged writes and bumps cache_epoch when pageTitle changes", async () => {
    const { d1, sqlite } = createSqliteD1();
    let writeCalls = 0;
    const trackedDb: RinD1Database = {
      prepare: (sql) => {
        const isWrite = /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql);
        const wrapStmt = (stmt: RinD1PreparedStatement): RinD1PreparedStatement => ({
          bind: (...args) => wrapStmt(stmt.bind(...args)),
          all: async (...args) => {
            if (isWrite) writeCalls += 1;
            return stmt.all(...args);
          },
          first: async (...args) => {
            if (isWrite) writeCalls += 1;
            return stmt.first(...args);
          },
          run: async (...args) => {
            if (isWrite) writeCalls += 1;
            return stmt.run(...args);
          },
        });
        return wrapStmt(d1.prepare(sql));
      },
      batch: async (stmts) => d1.batch(stmts),
    };
    try {
      sqlite
        .prepare(
          "INSERT INTO site_settings (key, value_json, is_public, updated_at) VALUES (?, '5', 1, '2026-01-01T00:00:00.000Z')",
        )
        .run(SETTING_KEYS.CACHE_EPOCH);

      // 1) Initial write with non-empty pageTitle stores is_public=0 and bumps cache_epoch
      const saved = await writeMediaShelfConfig(trackedDb, {
        bangumiUsername: "rinuser",
        syncTypes: ["anime", "book"],
        autoSync: true,
        pageTitle: "My Shelf",
      });
      expect(saved.bangumiUsername).toBe("rinuser");
      expect(writeCalls).toBeGreaterThan(0);

      const configRow = sqlite
        .prepare("SELECT value_json, is_public FROM site_settings WHERE key = 'mediaShelf.config'")
        .get() as { value_json: string; is_public: number } | null;
      expect(configRow?.is_public).toBe(0);
      expect(JSON.parse(configRow?.value_json ?? "{}")).toMatchObject({
        bangumiUsername: "rinuser",
        autoSync: true,
        pageTitle: "My Shelf",
      });

      const epochRow1 = sqlite
        .prepare("SELECT value_json FROM site_settings WHERE key = ?")
        .get(SETTING_KEYS.CACHE_EPOCH) as { value_json: string } | null;
      expect(epochRow1?.value_json).toBe("6");

      // 2) Identical write is skipped completely (zero writes, no epoch bump)
      writeCalls = 0;
      await writeMediaShelfConfig(trackedDb, {
        bangumiUsername: "rinuser",
        syncTypes: ["anime", "book"],
        autoSync: true,
        pageTitle: "My Shelf",
      });
      expect(writeCalls).toBe(0);
      const epochRow2 = sqlite
        .prepare("SELECT value_json FROM site_settings WHERE key = ?")
        .get(SETTING_KEYS.CACHE_EPOCH) as { value_json: string } | null;
      expect(epochRow2?.value_json).toBe("6");

      // 3) Private-only change updates config without bumping cache_epoch
      writeCalls = 0;
      await writeMediaShelfConfig(trackedDb, {
        bangumiUsername: "otheruser",
        syncTypes: ["anime", "book"],
        autoSync: true,
        pageTitle: "My Shelf",
      });
      expect(writeCalls).toBeGreaterThan(0);
      const epochRow3 = sqlite
        .prepare("SELECT value_json FROM site_settings WHERE key = ?")
        .get(SETTING_KEYS.CACHE_EPOCH) as { value_json: string } | null;
      expect(epochRow3?.value_json).toBe("6");

      // 4) Changing pageTitle bumps cache_epoch again
      await writeMediaShelfConfig(trackedDb, {
        bangumiUsername: "otheruser",
        syncTypes: ["anime", "book"],
        autoSync: true,
        pageTitle: "Updated Shelf",
      });
      const epochRow4 = sqlite
        .prepare("SELECT value_json FROM site_settings WHERE key = ?")
        .get(SETTING_KEYS.CACHE_EPOCH) as { value_json: string } | null;
      expect(epochRow4?.value_json).toBe("7");
    } finally {
      sqlite.close();
    }
  });

  it("admin write routes return 503 with X-Rin-Degraded and skipD1Bookmark on D1 quota/read-only errors", async () => {
    const quotaErr = new Error("D1_ERROR: daily row write limit exceeded");
    const transientErr = new Error("D1_ERROR: temporary overload");
    const origWarn = console.warn;
    console.warn = () => {};

    const mountWithWriteErr = (writeErr: Error) => {
      const { d1: baseDb, sqlite } = createSqliteD1();
      const db: RinD1Database = {
        prepare: (sql) => {
          const isWrite = /^\s*(INSERT|UPDATE|DELETE|CREATE)\b/i.test(sql);
          if (isWrite) {
            const failStmt = (): RinD1PreparedStatement => ({
              bind: () => failStmt(),
              all: async () => {
                throw writeErr;
              },
              first: async () => {
                throw writeErr;
              },
              run: async () => {
                throw writeErr;
              },
            });
            return failStmt();
          }
          return baseDb.prepare(sql);
        },
        batch: async (stmts) => {
          for (const stmt of stmts) {
            await stmt.all();
          }
          return [];
        },
      };
      sqlite
        .prepare(
          "INSERT INTO site_settings (key, value_json, is_public, updated_at) VALUES (?, ?, 0, '2026-01-01T00:00:00.000Z')",
        )
        .run(
          "mediaShelf.config",
          JSON.stringify({
            bangumiUsername: "rinuser",
            syncTypes: ["anime"],
            autoSync: false,
            pageTitle: "",
          }),
        );
      const outer = new Router<ServerEnv>();
      let capturedError: unknown;
      outer.onError((err, c) => {
        capturedError = err;
        return c.json({ error: "internal" }, 500);
      });
      outer.use("*", async (c, next) => {
        c.set("rawDb", db as unknown as D1Database);
        c.set("user", { id: 1, role: "admin" } as never);
        await next();
      });
      outer.route("/v1/admin/media-shelf", createMediaShelfRoutes());
      return { outer, sqlite, getCapturedError: () => capturedError };
    };

    try {
      const quotaApp = mountWithWriteErr(quotaErr);
      try {
        const requests = [
          new Request("https://example.com/v1/admin/media-shelf/items", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ category: "anime", status: "watching", title: "Frieren" }),
          }),
          new Request("https://example.com/v1/admin/media-shelf/items/1", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: "Frieren S2" }),
          }),
          new Request("https://example.com/v1/admin/media-shelf/items/1", {
            method: "DELETE",
          }),
          new Request("https://example.com/v1/admin/media-shelf/config", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              bangumiUsername: "rinuser",
              syncTypes: ["anime"],
              autoSync: false,
              pageTitle: "New Title",
            }),
          }),
          new Request("https://example.com/v1/admin/media-shelf/sync-bangumi", {
            method: "POST",
          }),
        ];
        for (const req of requests) {
          const res = await quotaApp.outer.fetch(req);
          expect(res.status).toBe(503);
          expect(res.headers.get("X-Rin-Degraded")).toBe("d1-write-quota");
          expect(res.headers.get("X-Rin-Skip-D1-Bookmark")).toBe("1");
        }
        expect(quotaApp.getCapturedError()).toBeUndefined();
      } finally {
        quotaApp.sqlite.close();
      }

      const transientApp = mountWithWriteErr(transientErr);
      try {
        const res = await transientApp.outer.fetch(
          new Request("https://example.com/v1/admin/media-shelf/config", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              bangumiUsername: "rinuser",
              syncTypes: ["anime"],
              autoSync: false,
              pageTitle: "New Title",
            }),
          }),
        );
        expect(res.status).toBe(500);
        expect(res.headers.get("X-Rin-Degraded")).toBeNull();
        expect(transientApp.getCapturedError()).toBe(transientErr);
      } finally {
        transientApp.sqlite.close();
      }
    } finally {
      console.warn = origWarn;
    }
  });

  it("acks queue and cron sync cleanly on D1 write-quota/read-only errors and rethrows transient errors", async () => {
    const { isD1ReadOnlyOrQuotaError, mediaShelfServerPlugin } = await import("../server.ts");

    expect(
      isD1ReadOnlyOrQuotaError(
        new Error(
          "D1_ERROR: Your account has exceeded D1's free tier daily row write limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.",
        ),
      ),
    ).toBe(true);
    expect(
      isD1ReadOnlyOrQuotaError(new Error("SQLITE_READONLY: attempt to write a readonly database")),
    ).toBe(true);
    expect(isD1ReadOnlyOrQuotaError(new Error("database is read-only"))).toBe(true);
    expect(isD1ReadOnlyOrQuotaError(new Error("D1_ERROR: quota exceeded"))).toBe(true);
    expect(isD1ReadOnlyOrQuotaError(new Error("D1_ERROR: temporary overload"))).toBe(false);
    expect(isD1ReadOnlyOrQuotaError(new Error("D1_ERROR: no such table: media_shelf_items"))).toBe(
      false,
    );

    let queueHandler:
      | ((data: Record<string, unknown>, ctx: Record<string, unknown>) => Promise<void>)
      | undefined;
    let cronHandler: ((ctx: { db: RinD1Database }) => Promise<void>) | undefined;

    const mockQueue = {
      register: (
        _type: string,
        handler: (data: Record<string, unknown>, ctx: Record<string, unknown>) => Promise<void>,
      ) => {
        queueHandler = handler;
        return () => {};
      },
    };
    const mockCron = {
      register: (_id: string, handler: (ctx: { db: RinD1Database }) => Promise<void>) => {
        cronHandler = handler;
        return () => {};
      },
    };

    mediaShelfServerPlugin.apply(
      {
        require: (name: string) => {
          if (name === "router") return { lazy: () => () => {} };
          return undefined;
        },
        service: () => undefined,
        inject: (deps: readonly string[], fn: (sub: unknown) => void) => {
          if (deps.includes("queue")) {
            fn({ require: () => mockQueue, onDispose: () => {} });
          }
          if (deps.includes("cron")) {
            fn({ require: () => mockCron, onDispose: () => {} });
          }
        },
        on: () => {},
        onDispose: () => {},
      } as never,
      {},
    );

    expect(queueHandler).toBeDefined();
    expect(cronHandler).toBeDefined();

    const makeQuotaDdlDb = (errToThrow: Error): RinD1Database => {
      const makeStmt = (): RinD1PreparedStatement => ({
        bind: () => makeStmt(),
        all: async () => {
          throw errToThrow;
        },
        first: async <T = Record<string, unknown>>() =>
          ({
            value_json: JSON.stringify({
              bangumiUsername: "rinuser",
              syncTypes: ["anime"],
              autoSync: true,
            }),
          }) as unknown as T | null,
        run: async () => {
          throw errToThrow;
        },
      });
      return {
        prepare: () => makeStmt(),
        batch: async () => {
          throw errToThrow;
        },
      };
    };

    const origWarn = console.warn;
    const warnCalls: unknown[][] = [];
    console.warn = (...args: unknown[]) => {
      warnCalls.push(args);
    };

    try {
      // 1) Queue handler resolves cleanly (acks) on D1 quota error during ensureMediaShelfTables
      const advances: unknown[] = [];
      await expect(
        queueHandler!(
          { username: "rinuser", syncTypes: ["anime"] },
          {
            db: makeQuotaDdlDb(new Error("D1_ERROR: daily row write limit exceeded")),
            env: {},
            attempts: 1,
            isFinalAttempt: false,
            job: {
              isCancelled: async () => false,
              advance: async (outcome: string) => {
                advances.push(outcome);
              },
            },
          },
        ),
      ).resolves.toBeUndefined();
      expect(advances).toHaveLength(0);
      expect(warnCalls.length).toBe(1);

      // 2) Queue handler resolves cleanly when syncBangumiCollections write batch hits SQLITE_READONLY
      warnCalls.length = 0;
      const { d1: warmDb, sqlite } = createSqliteD1();
      await ensureMediaShelfTables(warmDb);
      const readonlyBatchDb: RinD1Database = {
        prepare: (sql) => warmDb.prepare(sql),
        batch: async () => {
          throw new Error("attempt to write a readonly database");
        },
      };
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                subject_id: 400602,
                type: 3,
                rate: 9,
                ep_status: 12,
                subject: { id: 400602, name: "Frieren", total_episodes: 28 },
              },
            ],
            total: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        )) as unknown as typeof fetch;

      try {
        await expect(
          queueHandler!(
            { username: "rinuser", syncTypes: ["anime"] },
            {
              db: readonlyBatchDb,
              env: {},
              attempts: 1,
              isFinalAttempt: false,
            },
          ),
        ).resolves.toBeUndefined();
        expect(warnCalls.length).toBe(1);
      } finally {
        globalThis.fetch = origFetch;
        sqlite.close();
      }

      // 3) Queue handler still throws on transient non-quota errors so queue can retry
      warnCalls.length = 0;
      await expect(
        queueHandler!(
          { username: "rinuser", syncTypes: ["anime"] },
          {
            db: makeQuotaDdlDb(new Error("D1_ERROR: temporary overload")),
            env: {},
            attempts: 1,
            isFinalAttempt: false,
          },
        ),
      ).rejects.toThrow("temporary overload");
      expect(warnCalls.length).toBe(0);

      // 4) Cron handler resolves cleanly on D1 quota/read-only error and logs once
      warnCalls.length = 0;
      await expect(
        cronHandler!({
          db: makeQuotaDdlDb(new Error("SQLITE_READONLY: database is read-only")),
        }),
      ).resolves.toBeUndefined();
      expect(warnCalls.length).toBe(1);

      // 5) Cron handler still throws on transient non-quota errors
      warnCalls.length = 0;
      await expect(
        cronHandler!({
          db: makeQuotaDdlDb(new Error("D1_ERROR: temporary overload")),
        }),
      ).rejects.toThrow("temporary overload");
      expect(warnCalls.length).toBe(0);
    } finally {
      console.warn = origWarn;
    }
  });

  it("only swallows missing-schema and JSON SyntaxError while rethrowing unexpected DB errors", async () => {
    const transientErr = new Error("D1_ERROR: temporary overload");
    const missingTableErr = new Error("D1_ERROR: no such table: media_shelf_items");
    const wrappedMissingErr = new Error("query failed", {
      cause: new Error("no such column: rating"),
    });

    expect(isMissingMediaShelfSchemaError(missingTableErr)).toBe(true);
    expect(isMissingMediaShelfSchemaError(wrappedMissingErr)).toBe(true);
    expect(isMissingMediaShelfSchemaError(transientErr)).toBe(false);

    // Corrupt JSON still falls back to default config
    expect(parseMediaShelfConfigJson("{broken json")).toEqual(DEFAULT_MEDIA_SHELF_CONFIG);

    const makeFailingDb = (errToThrow: Error): RinD1Database => {
      const makeStmt = (): RinD1PreparedStatement => ({
        bind: () => makeStmt(),
        all: async () => {
          throw errToThrow;
        },
        first: async () => {
          throw errToThrow;
        },
        run: async () => {
          throw errToThrow;
        },
      });
      return {
        prepare: () => makeStmt(),
        batch: async () => {
          throw errToThrow;
        },
      };
    };

    // shelf-config.ts: missing table falls back, unexpected DB error rethrows
    expect(await readMediaShelfConfig(makeFailingDb(missingTableErr))).toEqual(
      DEFAULT_MEDIA_SHELF_CONFIG,
    );
    expect(await readMediaShelfConfig(makeFailingDb(wrappedMissingErr))).toEqual(
      DEFAULT_MEDIA_SHELF_CONFIG,
    );
    await expect(readMediaShelfConfig(makeFailingDb(transientErr))).rejects.toThrow(
      "temporary overload",
    );

    // ssr.tsx: missing table falls back, unexpected DB error rethrows
    const shelfUrl = new URL("https://example.com/shelf");
    const missingPage = await loadShelfPageData(makeFailingDb(missingTableErr), shelfUrl);
    expect(missingPage.items).toEqual([]);
    expect(missingPage.total).toBe(0);
    await expect(loadShelfPageData(makeFailingDb(transientErr), shelfUrl)).rejects.toThrow(
      "temporary overload",
    );
    expect(
      await resolveShelfMirrorPaths({
        db: makeFailingDb(missingTableErr),
        locales: ["en"],
        defaultLocale: "en",
      }),
    ).toEqual(["/shelf"]);
    await expect(
      resolveShelfMirrorPaths({
        db: makeFailingDb(transientErr),
        locales: ["en"],
        defaultLocale: "en",
      }),
    ).rejects.toThrow("temporary overload");

    // public-routes.ts: missing table returns empty 200, unexpected DB error returns 500
    const mountPublic = (db: RinD1Database) => {
      const outer = new Router();
      let capturedError: unknown;
      outer.onError((err, c) => {
        capturedError = err;
        return c.json({ error: "internal" }, 500);
      });
      outer.use("*", async (c, next) => {
        c.set("rawDb" as never, db as never);
        await next();
      });
      outer.route("/v1/media-shelf", createMediaShelfPublicRoutes());
      return { outer, getCapturedError: () => capturedError };
    };

    const missingPublic = mountPublic(makeFailingDb(missingTableErr));
    const missingRes = await missingPublic.outer.fetch(
      new Request("https://example.com/v1/media-shelf/items"),
    );
    expect(missingRes.status).toBe(200);
    expect(await missingRes.json()).toMatchObject({ items: [], total: 0 });
    expect(missingPublic.getCapturedError()).toBeUndefined();

    const failingPublic = mountPublic(makeFailingDb(transientErr));
    const failingRes = await failingPublic.outer.fetch(
      new Request("https://example.com/v1/media-shelf/items"),
    );
    expect(failingRes.status).toBe(500);
    expect(failingPublic.getCapturedError()).toBe(transientErr);

    // routes.ts: cache epoch bump ignores missing site_settings, rethrows unexpected DB error
    const mountAdminWithEpochFail = (epochErr: Error) => {
      const { d1: baseDb, sqlite } = createSqliteD1();
      const wrappedDb: RinD1Database = {
        prepare: (sql) => {
          const stmt = baseDb.prepare(sql);
          if (sql.includes("site_settings")) {
            const failStmt = (): RinD1PreparedStatement => ({
              bind: () => failStmt(),
              all: async () => {
                throw epochErr;
              },
              first: async () => {
                throw epochErr;
              },
              run: async () => {
                throw epochErr;
              },
            });
            return failStmt();
          }
          return stmt;
        },
        batch: (stmts) => baseDb.batch(stmts),
      };
      const outer = new Router<ServerEnv>();
      let capturedError: unknown;
      outer.onError((err, c) => {
        capturedError = err;
        return c.json({ error: "internal" }, 500);
      });
      outer.use("*", async (c, next) => {
        c.set("rawDb", wrappedDb as unknown as D1Database);
        c.set("user", { id: 1, role: "admin" } as never);
        await next();
      });
      outer.route("/v1/admin/media-shelf", createMediaShelfRoutes());
      return { outer, sqlite, getCapturedError: () => capturedError };
    };

    const missingSettingsAdmin = mountAdminWithEpochFail(
      new Error("D1_ERROR: no such table: site_settings"),
    );
    try {
      const res = await missingSettingsAdmin.outer.fetch(
        new Request("https://example.com/v1/admin/media-shelf/items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category: "book", status: "wishlist", title: "Dune" }),
        }),
      );
      expect(res.status).toBe(201);
      expect(missingSettingsAdmin.getCapturedError()).toBeUndefined();
    } finally {
      missingSettingsAdmin.sqlite.close();
    }

    const failingSettingsAdmin = mountAdminWithEpochFail(transientErr);
    try {
      const res = await failingSettingsAdmin.outer.fetch(
        new Request("https://example.com/v1/admin/media-shelf/items", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category: "book", status: "wishlist", title: "Dune" }),
        }),
      );
      expect(res.status).toBe(500);
      expect(failingSettingsAdmin.getCapturedError()).toBe(transientErr);
    } finally {
      failingSettingsAdmin.sqlite.close();
    }

    // bangumi-sync.ts: cache epoch bump ignores missing site_settings, rethrows unexpected DB error
    const mockBangumiFetch = (async () =>
      new Response(
        JSON.stringify({
          data: [{ subject_id: 1, type: 2, subject: { id: 1, name: "Akira" } }],
          total: 1,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    const makeSyncDb = (epochErr: Error) => {
      const { d1: baseDb, sqlite } = createSqliteD1();
      const db: RinD1Database = {
        prepare: (sql) => {
          if (sql.includes("site_settings")) {
            const failStmt = (): RinD1PreparedStatement => ({
              bind: () => failStmt(),
              all: async () => {
                throw epochErr;
              },
              first: async () => {
                throw epochErr;
              },
              run: async () => {
                throw epochErr;
              },
            });
            return failStmt();
          }
          return baseDb.prepare(sql);
        },
        batch: (stmts) => baseDb.batch(stmts),
      };
      return { db, sqlite };
    };

    const missingSync = makeSyncDb(new Error("D1_ERROR: no such table: site_settings"));
    try {
      const res = await syncBangumiCollections(missingSync.db, {
        username: "rinuser",
        syncTypes: ["anime"],
        fetchImpl: mockBangumiFetch,
      });
      expect(res.synced).toBe(1);
    } finally {
      missingSync.sqlite.close();
    }

    const failingSync = makeSyncDb(transientErr);
    try {
      await expect(
        syncBangumiCollections(failingSync.db, {
          username: "rinuser",
          syncTypes: ["anime"],
          fetchImpl: mockBangumiFetch,
        }),
      ).rejects.toThrow("temporary overload");
    } finally {
      failingSync.sqlite.close();
    }
  });
});
