import type { RinD1Database } from "@openrin/contracts";
import { Router } from "@openrin/contracts/router";
import type { ServerEnv } from "@openrin/server";
import { buildShelfFilterWhere, mapShelfRow, type RawMediaShelfRow } from "../lib/shelf-query.ts";
import {
  clampInt,
  isShelfCategory,
  isShelfStatus,
  SHELF_CATEGORIES,
  SHELF_PUBLIC_MAX_PAGE_SIZE,
  SHELF_PUBLIC_PAGE_SIZE,
  SHELF_STATUSES,
  type ShelfCategory,
  type ShelfStatus,
} from "../lib/types.ts";
import { isMissingMediaShelfSchemaError } from "../migrations.ts";

export interface ShelfCounts {
  readonly total: number;
  readonly categories: Record<ShelfCategory, number>;
  readonly statuses: Record<ShelfStatus, number>;
}

function emptyCounts(): ShelfCounts {
  return {
    total: 0,
    categories: { anime: 0, book: 0, movie: 0, game: 0 },
    statuses: { watching: 0, completed: 0, wishlist: 0, dropped: 0 },
  };
}

function parseFilterCategory(raw: string | null): ShelfCategory | undefined {
  if (!raw || raw === "all") return undefined;
  return isShelfCategory(raw) ? raw : undefined;
}

function parseFilterStatus(raw: string | null): ShelfStatus | undefined {
  if (!raw || raw === "all") return undefined;
  return isShelfStatus(raw) ? raw : undefined;
}

async function queryPublicShelfItems(
  db: RinD1Database,
  params: {
    category?: ShelfCategory;
    status?: ShelfStatus;
    page: number;
    pageSize: number;
  },
) {
  const offset = (params.page - 1) * params.pageSize;
  const { whereSql, args } = buildShelfFilterWhere({
    category: params.category,
    status: params.status,
  });

  try {
    const [listRes, countRes, catCountsRes, statusCountsRes] = await db.batch([
      db
        .prepare(
          `SELECT id, category, status, title, original_title, cover_url, external_url,
                  source, source_id, progress, total_progress, rating, note, updated_at, created_at
           FROM media_shelf_items
           ${whereSql}
           ORDER BY updated_at DESC, id DESC
           LIMIT ? OFFSET ?`,
        )
        .bind(...args, params.pageSize, offset),
      db.prepare(`SELECT COUNT(*) AS total FROM media_shelf_items ${whereSql}`).bind(...args),
      db.prepare(
        "SELECT category AS key, COUNT(*) AS total FROM media_shelf_items GROUP BY category",
      ),
      db.prepare("SELECT status AS key, COUNT(*) AS total FROM media_shelf_items GROUP BY status"),
    ]);

    const rows = (listRes?.results ?? []) as unknown as RawMediaShelfRow[];
    const countRow = countRes?.results?.[0] as { total?: number } | undefined;

    const categories: Record<ShelfCategory, number> = { anime: 0, book: 0, movie: 0, game: 0 };
    let totalAll = 0;
    for (const r of (catCountsRes?.results ?? []) as Array<{ key?: string; total?: number }>) {
      const n = Number(r.total ?? 0);
      totalAll += n;
      if (r.key && (SHELF_CATEGORIES as readonly string[]).includes(r.key)) {
        categories[r.key as ShelfCategory] = n;
      }
    }

    const statuses: Record<ShelfStatus, number> = {
      watching: 0,
      completed: 0,
      wishlist: 0,
      dropped: 0,
    };
    for (const r of (statusCountsRes?.results ?? []) as Array<{ key?: string; total?: number }>) {
      const n = Number(r.total ?? 0);
      if (r.key && (SHELF_STATUSES as readonly string[]).includes(r.key)) {
        statuses[r.key as ShelfStatus] = n;
      }
    }

    return {
      items: rows.map(mapShelfRow),
      total: Number(countRow?.total ?? rows.length),
      page: params.page,
      pageSize: params.pageSize,
      counts: {
        total: totalAll,
        categories,
        statuses,
      } satisfies ShelfCounts,
    };
  } catch (err) {
    if (isMissingMediaShelfSchemaError(err)) {
      return {
        items: [],
        total: 0,
        page: params.page,
        pageSize: params.pageSize,
        counts: emptyCounts(),
      };
    }
    throw err;
  }
}

export function createMediaShelfPublicRoutes() {
  const app = new Router<ServerEnv>();

  app.get("/items", async (c) => {
    const db = c.get("rawDb");
    const url = new URL(c.req.url);
    const category = parseFilterCategory(url.searchParams.get("category"));
    const status = parseFilterStatus(url.searchParams.get("status"));
    const page = clampInt(url.searchParams.get("page"), 1, 10_000, 1);
    const pageSize = clampInt(
      url.searchParams.get("pageSize"),
      1,
      SHELF_PUBLIC_MAX_PAGE_SIZE,
      SHELF_PUBLIC_PAGE_SIZE,
    );

    const payload = await queryPublicShelfItems(db, { category, status, page, pageSize });
    c.header("Cache-Control", "public, max-age=60, s-maxage=120");
    return c.json(payload);
  });

  return app;
}
