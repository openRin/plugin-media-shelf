import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { RinD1Database, RinD1PreparedStatement, RinD1Result } from "@openrin/contracts";
import * as v from "@openrin/contracts/validate";
import { renderNode, type SsrNode } from "@openrin/jsx";
import type { SsrPageDefinition, SsrRegistryService } from "@openrin/plugin-kernel/ssr";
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
  updateShelfItemById,
} from "../lib/shelf-store.ts";
import { CreateShelfItemSchema, sanitizeHttpUrl } from "../lib/types.ts";
import { MEDIA_SHELF_MIGRATIONS } from "../migrations.ts";
import { MEDIA_SHELF_MCP_TOOLS } from "../server/mcp-tools.ts";
import { createMediaShelfRoutes } from "../server/routes.ts";
import { mediaShelfSsrPlugin, type ShelfPageData } from "../ssr.tsx";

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
      .prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='media_shelf_items'")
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

    const filtered = await listShelfItems(d1, { category: "anime", status: "watching", limit: 10, offset: 0 });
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
  it("registers nav item and renders poster cards, filters, and pagination", async () => {
    const { d1 } = createSqliteD1();
    for (let i = 1; i <= 22; i++) {
      await createManualShelfItem(
        d1,
        {
          category: i % 2 === 0 ? "anime" : "book",
          status: "watching",
          title: `Shelf Item ${i}`,
          progress: 3,
          totalProgress: 12,
          rating: 4,
          coverUrl: i === 22 ? "https://example.com/22.jpg" : "",
          externalUrl: i === 22 ? "https://bgm.tv/subject/22" : "",
          note: i === 22 ? "Great pacing" : "",
        },
        new Date(Date.UTC(2026, 0, i)).toISOString(),
      );
    }

    let registeredPage: SsrPageDefinition<ShelfPageData> | null = null;
    let navCount = 0;

    const fakeSsr: SsrRegistryService = {
      addPage<TData>(def: SsrPageDefinition<TData>) {
        registeredPage = def as unknown as SsrPageDefinition<ShelfPageData>;
        return () => {};
      },
      addSlot: () => () => {},
      addNavItem: () => {
        navCount++;
        return () => {};
      },
      addLiveFragment: () => () => {},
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
    expect(registeredPage!.match("/shelf")).toEqual({});
    expect(registeredPage!.match("/other")).toBeNull();

    const url = new URL("https://example.com/shelf?category=anime&page=1");
    const loaded = await registeredPage!.load(
      { path: "/shelf", url, db: d1, site: {}, preloadedSite: {} },
      {},
    );
    expect(loaded).not.toBeNull();
    expect(loaded!.data.total).toBe(11);
    expect(loaded!.data.items[0]?.title).toBe("Shelf Item 22");

    const allLoaded = await registeredPage!.load(
      { path: "/shelf", url: new URL("https://example.com/shelf?page=1"), db: d1, site: {}, preloadedSite: {} },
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
      renderIsland: () => null,
      url: new URL("https://example.com/shelf?page=1"),
    }) as SsrNode;

    const html = renderNode(rendered);
    expect(html).toContain("Shelf Item 22");
    expect(html).toContain("Great pacing");
    expect(html).toContain("https://example.com/22.jpg");
    expect(html).toContain("?category=anime");
    expect(html).toContain("?page=2");
    expect(html).toContain("★★★★☆");
    expect(html).toContain("rin-shelf-progress-bar");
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
