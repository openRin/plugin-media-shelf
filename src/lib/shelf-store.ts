import type { RinD1Database, RinD1PreparedStatement } from "@openrin/contracts";
import { buildShelfFilterWhere, mapShelfRow, type RawMediaShelfRow } from "./shelf-query.ts";
import {
  type CreateShelfItemInput,
  clampInt,
  type MediaShelfItem,
  SHELF_MAX_NOTE_LENGTH,
  SHELF_MAX_TITLE_LENGTH,
  type ShelfCategory,
  type ShelfSource,
  type ShelfStatus,
  sanitizeHttpUrl,
  type UpdateShelfItemInput,
} from "./types.ts";

export { readMediaShelfConfig, writeMediaShelfConfig } from "./shelf-config.ts";
export { buildShelfFilterWhere, mapShelfRow, type RawMediaShelfRow } from "./shelf-query.ts";

export interface ListShelfItemsOptions {
  readonly category?: ShelfCategory;
  readonly status?: ShelfStatus;
  readonly q?: string;
  readonly limit: number;
  readonly offset: number;
}

export interface ListShelfItemsResult {
  readonly items: MediaShelfItem[];
  readonly total: number;
}

export interface UpsertExternalShelfItemInput {
  readonly category: ShelfCategory;
  readonly status: ShelfStatus;
  readonly title: string;
  readonly originalTitle: string;
  readonly coverUrl: string;
  readonly externalUrl: string;
  readonly source: ShelfSource;
  readonly sourceId: string;
  readonly progress: number;
  readonly totalProgress: number;
  readonly rating: number;
  readonly note: string;
  readonly updatedAt?: string;
}

export async function listShelfItems(
  db: RinD1Database,
  options: ListShelfItemsOptions,
): Promise<ListShelfItemsResult> {
  const limit = clampInt(options.limit, 1, 100, 20);
  const offset = clampInt(options.offset, 0, 1_000_000, 0);
  const { whereSql, args } = buildShelfFilterWhere(options);

  const listStmt = db
    .prepare(
      `SELECT id, category, status, title, original_title, cover_url, external_url,
              source, source_id, progress, total_progress, rating, note, updated_at, created_at
       FROM media_shelf_items
       ${whereSql}
       ORDER BY updated_at DESC, id DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(...args, limit, offset);
  const countStmt = db
    .prepare(`SELECT COUNT(*) AS total FROM media_shelf_items ${whereSql}`)
    .bind(...args);

  const [listRes, countRes] = await db.batch([listStmt, countStmt]);
  const rows = (listRes?.results ?? []) as unknown as RawMediaShelfRow[];
  const countRow = countRes?.results?.[0] as { total?: number } | undefined;

  return {
    items: rows.map(mapShelfRow),
    total: Number(countRow?.total ?? rows.length),
  };
}

export async function getShelfItemById(
  db: RinD1Database,
  id: number,
): Promise<MediaShelfItem | null> {
  const row = await db
    .prepare(
      `SELECT id, category, status, title, original_title, cover_url, external_url,
              source, source_id, progress, total_progress, rating, note, updated_at, created_at
       FROM media_shelf_items
       WHERE id = ? LIMIT 1`,
    )
    .bind(id)
    .first<RawMediaShelfRow>();
  return row ? mapShelfRow(row) : null;
}

export async function createManualShelfItem(
  db: RinD1Database,
  input: CreateShelfItemInput,
  nowIso = new Date().toISOString(),
): Promise<MediaShelfItem> {
  const row = await db
    .prepare(
      `INSERT INTO media_shelf_items (
        category, status, title, original_title, cover_url, external_url,
        source, source_id, progress, total_progress, rating, note, updated_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'manual', NULL, ?, ?, ?, ?, ?, ?)
      RETURNING id, category, status, title, original_title, cover_url, external_url,
                source, source_id, progress, total_progress, rating, note, updated_at, created_at`,
    )
    .bind(
      input.category,
      input.status,
      input.title.trim().slice(0, SHELF_MAX_TITLE_LENGTH),
      (input.originalTitle ?? "").trim().slice(0, SHELF_MAX_TITLE_LENGTH),
      sanitizeHttpUrl(input.coverUrl ?? ""),
      sanitizeHttpUrl(input.externalUrl ?? ""),
      clampInt(input.progress ?? 0, 0, 100_000, 0),
      clampInt(input.totalProgress ?? 0, 0, 100_000, 0),
      clampInt(input.rating ?? 0, 0, 5, 0),
      (input.note ?? "").trim().slice(0, SHELF_MAX_NOTE_LENGTH),
      nowIso,
      nowIso,
    )
    .first<RawMediaShelfRow>();

  if (!row) {
    throw new Error("Failed to insert media shelf item");
  }
  return mapShelfRow(row);
}

export async function updateShelfItemById(
  db: RinD1Database,
  id: number,
  input: UpdateShelfItemInput,
  nowIso = new Date().toISOString(),
): Promise<MediaShelfItem | null> {
  const existing = await getShelfItemById(db, id);
  if (!existing) return null;

  const nextCategory = input.category ?? existing.category;
  const nextStatus = input.status ?? existing.status;
  const nextTitle =
    input.title !== undefined
      ? input.title.trim().slice(0, SHELF_MAX_TITLE_LENGTH)
      : existing.title;
  const nextOriginalTitle =
    input.originalTitle !== undefined
      ? input.originalTitle.trim().slice(0, SHELF_MAX_TITLE_LENGTH)
      : existing.originalTitle;
  const nextCoverUrl =
    input.coverUrl !== undefined ? sanitizeHttpUrl(input.coverUrl) : existing.coverUrl;
  const nextExternalUrl =
    input.externalUrl !== undefined ? sanitizeHttpUrl(input.externalUrl) : existing.externalUrl;
  const nextProgress =
    input.progress !== undefined ? clampInt(input.progress, 0, 100_000, 0) : existing.progress;
  const nextTotalProgress =
    input.totalProgress !== undefined
      ? clampInt(input.totalProgress, 0, 100_000, 0)
      : existing.totalProgress;
  const nextRating = input.rating !== undefined ? clampInt(input.rating, 0, 5, 0) : existing.rating;
  const nextNote =
    input.note !== undefined ? input.note.trim().slice(0, SHELF_MAX_NOTE_LENGTH) : existing.note;

  const row = await db
    .prepare(
      `UPDATE media_shelf_items
       SET category = ?, status = ?, title = ?, original_title = ?, cover_url = ?,
           external_url = ?, progress = ?, total_progress = ?, rating = ?, note = ?, updated_at = ?
       WHERE id = ?
       RETURNING id, category, status, title, original_title, cover_url, external_url,
                 source, source_id, progress, total_progress, rating, note, updated_at, created_at`,
    )
    .bind(
      nextCategory,
      nextStatus,
      nextTitle,
      nextOriginalTitle,
      nextCoverUrl,
      nextExternalUrl,
      nextProgress,
      nextTotalProgress,
      nextRating,
      nextNote,
      nowIso,
      id,
    )
    .first<RawMediaShelfRow>();

  return row ? mapShelfRow(row) : null;
}

export async function deleteShelfItemById(db: RinD1Database, id: number): Promise<boolean> {
  const row = await db
    .prepare("DELETE FROM media_shelf_items WHERE id = ? RETURNING id")
    .bind(id)
    .first<{ id: number }>();
  return Boolean(row?.id);
}

export function normalizeExternalShelfItem(item: UpsertExternalShelfItemInput) {
  const updatedAt = item.updatedAt?.trim() || undefined;
  return {
    category: item.category,
    status: item.status,
    title: item.title.trim().slice(0, SHELF_MAX_TITLE_LENGTH),
    originalTitle: item.originalTitle.trim().slice(0, SHELF_MAX_TITLE_LENGTH),
    coverUrl: sanitizeHttpUrl(item.coverUrl),
    externalUrl: sanitizeHttpUrl(item.externalUrl),
    source: item.source,
    sourceId: item.sourceId,
    progress: clampInt(item.progress, 0, 100_000, 0),
    totalProgress: clampInt(item.totalProgress, 0, 100_000, 0),
    rating: clampInt(item.rating, 0, 5, 0),
    note: item.note.trim().slice(0, SHELF_MAX_NOTE_LENGTH),
    updatedAt,
  };
}

export async function listExistingExternalItems(
  db: RinD1Database,
  source: ShelfSource,
  sourceIds: readonly string[],
): Promise<Map<string, RawMediaShelfRow>> {
  const uniqueIds = Array.from(new Set(sourceIds.filter(Boolean)));
  const existing = new Map<string, RawMediaShelfRow>();
  if (uniqueIds.length === 0) return existing;

  const chunkSize = 50;
  const stmts: RinD1PreparedStatement[] = [];
  for (let i = 0; i < uniqueIds.length; i += chunkSize) {
    const slice = uniqueIds.slice(i, i + chunkSize);
    const placeholders = slice.map(() => "?").join(", ");
    stmts.push(
      db
        .prepare(
          `SELECT id, category, status, title, original_title, cover_url, external_url,
                  source, source_id, progress, total_progress, rating, note, updated_at, created_at
           FROM media_shelf_items
           WHERE source = ? AND source_id IN (${placeholders})`,
        )
        .bind(source, ...slice),
    );
  }

  const results = await db.batch<RawMediaShelfRow>(stmts);
  for (const res of results) {
    for (const row of (res?.results ?? []) as unknown as RawMediaShelfRow[]) {
      if (row.source_id) {
        existing.set(String(row.source_id), row);
      }
    }
  }
  return existing;
}

export function isExternalShelfItemUnchanged(
  existing: RawMediaShelfRow | undefined,
  item: UpsertExternalShelfItemInput,
): boolean {
  if (!existing) return false;
  const next = normalizeExternalShelfItem(item);
  if (
    existing.category !== next.category ||
    existing.status !== next.status ||
    String(existing.title ?? "") !== next.title ||
    String(existing.original_title ?? "") !== next.originalTitle ||
    sanitizeHttpUrl(existing.cover_url) !== next.coverUrl ||
    sanitizeHttpUrl(existing.external_url) !== next.externalUrl ||
    clampInt(existing.progress, 0, 100_000, 0) !== next.progress ||
    clampInt(existing.total_progress, 0, 100_000, 0) !== next.totalProgress ||
    clampInt(existing.rating, 0, 5, 0) !== next.rating ||
    String(existing.note ?? "") !== next.note
  ) {
    return false;
  }
  if (next.updatedAt && String(existing.updated_at ?? "") !== next.updatedAt) {
    return false;
  }
  return true;
}

export function prepareUpsertExternalItem(
  db: RinD1Database,
  item: UpsertExternalShelfItemInput,
  nowIso = new Date().toISOString(),
): RinD1PreparedStatement {
  const normalized = normalizeExternalShelfItem(item);
  const hasExplicitUpdatedAt = Boolean(normalized.updatedAt);
  const updatedAt = normalized.updatedAt ?? nowIso;
  const updatedAtDiffClause = hasExplicitUpdatedAt
    ? "\n        OR media_shelf_items.updated_at IS NOT excluded.updated_at"
    : "";
  return db
    .prepare(
      `INSERT INTO media_shelf_items (
        category, status, title, original_title, cover_url, external_url,
        source, source_id, progress, total_progress, rating, note, updated_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source, source_id) WHERE source_id IS NOT NULL
      DO UPDATE SET
        category = excluded.category,
        status = excluded.status,
        title = excluded.title,
        original_title = excluded.original_title,
        cover_url = excluded.cover_url,
        external_url = excluded.external_url,
        progress = excluded.progress,
        total_progress = excluded.total_progress,
        rating = excluded.rating,
        note = excluded.note,
        updated_at = excluded.updated_at
      WHERE
        media_shelf_items.category IS NOT excluded.category
        OR media_shelf_items.status IS NOT excluded.status
        OR media_shelf_items.title IS NOT excluded.title
        OR media_shelf_items.original_title IS NOT excluded.original_title
        OR media_shelf_items.cover_url IS NOT excluded.cover_url
        OR media_shelf_items.external_url IS NOT excluded.external_url
        OR media_shelf_items.progress IS NOT excluded.progress
        OR media_shelf_items.total_progress IS NOT excluded.total_progress
        OR media_shelf_items.rating IS NOT excluded.rating
        OR media_shelf_items.note IS NOT excluded.note${updatedAtDiffClause}`,
    )
    .bind(
      normalized.category,
      normalized.status,
      normalized.title,
      normalized.originalTitle,
      normalized.coverUrl,
      normalized.externalUrl,
      normalized.source,
      normalized.sourceId,
      normalized.progress,
      normalized.totalProgress,
      normalized.rating,
      normalized.note,
      updatedAt,
      nowIso,
    );
}
