import {
  clampInt,
  isShelfCategory,
  isShelfSource,
  isShelfStatus,
  type MediaShelfItem,
  type ShelfCategory,
  type ShelfStatus,
  sanitizeHttpUrl,
} from "./types.ts";

export interface RawMediaShelfRow {
  readonly id: number;
  readonly category: string;
  readonly status: string;
  readonly title: string;
  readonly original_title: string;
  readonly cover_url: string;
  readonly external_url: string;
  readonly source: string;
  readonly source_id: string | null;
  readonly progress: number;
  readonly total_progress: number;
  readonly rating: number;
  readonly note: string;
  readonly updated_at: string;
  readonly created_at: string;
}

export function mapShelfRow(row: RawMediaShelfRow): MediaShelfItem {
  return {
    id: Number(row.id),
    category: isShelfCategory(row.category) ? row.category : "anime",
    status: isShelfStatus(row.status) ? row.status : "wishlist",
    title: String(row.title ?? ""),
    originalTitle: String(row.original_title ?? ""),
    coverUrl: sanitizeHttpUrl(row.cover_url),
    externalUrl: sanitizeHttpUrl(row.external_url),
    source: isShelfSource(row.source) ? row.source : "manual",
    sourceId: row.source_id ? String(row.source_id) : null,
    progress: clampInt(row.progress, 0, 100_000, 0),
    totalProgress: clampInt(row.total_progress, 0, 100_000, 0),
    rating: clampInt(row.rating, 0, 5, 0),
    note: String(row.note ?? ""),
    updatedAt: String(row.updated_at ?? ""),
    createdAt: String(row.created_at ?? ""),
  };
}

function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export function buildShelfFilterWhere(options: {
  category?: ShelfCategory;
  status?: ShelfStatus;
  q?: string;
}): { whereSql: string; args: Array<string | number> } {
  const clauses: string[] = [];
  const args: Array<string | number> = [];

  if (options.category) {
    clauses.push("category = ?");
    args.push(options.category);
  }
  if (options.status) {
    clauses.push("status = ?");
    args.push(options.status);
  }
  const search = options.q?.trim();
  if (search) {
    const pattern = `%${escapeLikePattern(search)}%`;
    clauses.push(
      "(title LIKE ? ESCAPE '\\' OR original_title LIKE ? ESCAPE '\\' OR note LIKE ? ESCAPE '\\')",
    );
    args.push(pattern, pattern, pattern);
  }

  return {
    whereSql: clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "",
    args,
  };
}
