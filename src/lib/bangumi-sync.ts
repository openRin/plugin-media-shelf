import type { RinD1Database } from "@openrin/contracts";
import { prepareCacheEpochBumpStatement } from "@openrin/core";
import { isMissingMediaShelfSchemaError } from "../migrations.ts";
import {
  isExternalShelfItemUnchanged,
  listExistingExternalItems,
  normalizeExternalShelfItem,
  prepareUpsertExternalItem,
  readMediaShelfConfig,
  type UpsertExternalShelfItemInput,
} from "./shelf-store.ts";
import {
  clampInt,
  isValidBangumiUsername,
  SHELF_MAX_NOTE_LENGTH,
  SHELF_MAX_TITLE_LENGTH,
  type ShelfCategory,
  type ShelfStatus,
  sanitizeHttpUrl,
} from "./types.ts";

export const BANGUMI_USER_AGENT =
  "openrin-media-shelf/1.0 (https://github.com/openRin/plugin-media-shelf)";
export const BANGUMI_API_BASE = "https://api.bgm.tv";
export const BANGUMI_PAGE_LIMIT = 30;
export const BANGUMI_MAX_ITEMS_PER_CATEGORY = 60;
export const BANGUMI_TIMEOUT_MS = 10_000;
export const BANGUMI_MAX_RESPONSE_BYTES = 1024 * 1024;

async function readBoundedJson<T>(response: Response, maxBytes: number): Promise<T> {
  const reader = response.body?.getReader();
  if (!reader) return (await response.json()) as T;
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {
        // Best-effort cancellation when response exceeds byte cap.
      });
      throw new Error(`Bangumi API response exceeded ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(merged)) as T;
}

export const BANGUMI_SUBJECT_TYPE_MAP: Readonly<Record<ShelfCategory, number>> = {
  book: 1,
  anime: 2,
  game: 4,
  movie: 6,
};

export const BANGUMI_COLLECTION_STATUS_MAP: Readonly<Record<number, ShelfStatus>> = {
  1: "wishlist",
  2: "completed",
  3: "watching",
  4: "watching",
  5: "dropped",
};

export interface BangumiSubjectPayload {
  readonly id?: number;
  readonly name?: string;
  readonly name_cn?: string;
  readonly images?: {
    readonly large?: string;
    readonly common?: string;
    readonly medium?: string;
    readonly small?: string;
  };
  readonly eps?: number;
  readonly total_episodes?: number;
  readonly volumes?: number;
}

export interface BangumiCollectionItemPayload {
  readonly subject_id?: number;
  readonly type?: number;
  readonly rate?: number;
  readonly ep_status?: number;
  readonly vol_status?: number;
  readonly comment?: string | null;
  readonly updated_at?: string;
  readonly subject?: BangumiSubjectPayload;
}

export interface BangumiCollectionsResponse {
  readonly data?: readonly BangumiCollectionItemPayload[];
  readonly total?: number;
  readonly limit?: number;
  readonly offset?: number;
}

export interface BangumiSyncResult {
  readonly username: string;
  readonly categories: readonly ShelfCategory[];
  readonly synced: number;
  readonly errors: readonly string[];
}

export function mapBangumiStatus(type: unknown): ShelfStatus {
  const numeric = typeof type === "number" ? Math.trunc(type) : Number(type);
  return BANGUMI_COLLECTION_STATUS_MAP[numeric] ?? "wishlist";
}

export function mapBangumiRating(rate: unknown): number {
  const numeric = typeof rate === "number" ? rate : Number(rate);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return clampInt(Math.round(numeric / 2), 0, 5, 0);
}

export function mapBangumiCollectionItem(
  category: ShelfCategory,
  item: BangumiCollectionItemPayload,
): UpsertExternalShelfItemInput | null {
  const subjectId = Number(item.subject_id ?? item.subject?.id);
  if (!Number.isInteger(subjectId) || subjectId <= 0) return null;

  const subject = item.subject ?? {};
  const nameCn = typeof subject.name_cn === "string" ? subject.name_cn.trim() : "";
  const nameOrig = typeof subject.name === "string" ? subject.name.trim() : "";
  const title = (nameCn || nameOrig || `Bangumi #${subjectId}`).slice(0, SHELF_MAX_TITLE_LENGTH);
  const originalTitle =
    nameOrig && nameOrig !== title ? nameOrig.slice(0, SHELF_MAX_TITLE_LENGTH) : "";

  const images = subject.images;
  const coverUrl = sanitizeHttpUrl(
    images?.large ?? images?.common ?? images?.medium ?? images?.small ?? "",
  );
  const externalUrl = sanitizeHttpUrl(`https://bgm.tv/subject/${subjectId}`);

  const rawProgress =
    category === "book" ? item.vol_status || item.ep_status || 0 : item.ep_status || 0;
  const rawTotal =
    category === "book"
      ? subject.volumes || subject.eps || 0
      : subject.total_episodes || subject.eps || 0;

  const note =
    typeof item.comment === "string" ? item.comment.trim().slice(0, SHELF_MAX_NOTE_LENGTH) : "";
  const updatedAt =
    typeof item.updated_at === "string" && !Number.isNaN(Date.parse(item.updated_at))
      ? new Date(item.updated_at).toISOString()
      : undefined;

  return {
    category,
    status: mapBangumiStatus(item.type),
    title,
    originalTitle,
    coverUrl,
    externalUrl,
    source: "bangumi",
    sourceId: String(subjectId),
    progress: clampInt(rawProgress, 0, 100_000, 0),
    totalProgress: clampInt(rawTotal, 0, 100_000, 0),
    rating: mapBangumiRating(item.rate),
    note,
    updatedAt,
  };
}

export async function fetchBangumiCategoryCollections(
  username: string,
  category: ShelfCategory,
  fetchImpl: typeof fetch = fetch,
): Promise<UpsertExternalShelfItemInput[]> {
  const cleanUser = username.trim();
  if (!cleanUser || !isValidBangumiUsername(cleanUser)) {
    throw new Error("Invalid Bangumi username");
  }

  const subjectType = BANGUMI_SUBJECT_TYPE_MAP[category];
  const collected: UpsertExternalShelfItemInput[] = [];
  const maxPages = Math.ceil(BANGUMI_MAX_ITEMS_PER_CATEGORY / BANGUMI_PAGE_LIMIT);

  for (let page = 0; page < maxPages; page++) {
    const offset = page * BANGUMI_PAGE_LIMIT;
    const url = `${BANGUMI_API_BASE}/v0/users/${encodeURIComponent(cleanUser)}/collections?subject_type=${subjectType}&limit=${BANGUMI_PAGE_LIMIT}&offset=${offset}`;
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": BANGUMI_USER_AGENT,
      },
      redirect: "manual",
      signal: AbortSignal.timeout(BANGUMI_TIMEOUT_MS),
    });

    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {
        // Best-effort cleanup on disallowed redirect.
      });
      throw new Error(`Bangumi API unexpected redirect (${response.status}) for ${category}`);
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => {
        // Best-effort cleanup on non-OK HTTP response.
      });
      throw new Error(`Bangumi API HTTP ${response.status} for ${category}`);
    }

    const payload = await readBoundedJson<BangumiCollectionsResponse>(
      response,
      BANGUMI_MAX_RESPONSE_BYTES,
    );
    const rows = Array.isArray(payload?.data) ? payload.data : [];
    for (const row of rows) {
      const mapped = mapBangumiCollectionItem(category, row);
      if (mapped) collected.push(mapped);
      if (collected.length >= BANGUMI_MAX_ITEMS_PER_CATEGORY) break;
    }

    const total = typeof payload?.total === "number" ? payload.total : 0;
    if (
      rows.length < BANGUMI_PAGE_LIMIT ||
      collected.length >= BANGUMI_MAX_ITEMS_PER_CATEGORY ||
      (total > 0 && offset + rows.length >= total)
    ) {
      break;
    }
  }

  return collected;
}

export async function syncBangumiCollections(
  db: RinD1Database,
  options?: {
    username?: string;
    syncTypes?: readonly ShelfCategory[];
    fetchImpl?: typeof fetch;
    nowIso?: string;
  },
): Promise<BangumiSyncResult> {
  const config =
    options?.username !== undefined && options?.syncTypes !== undefined
      ? { bangumiUsername: options.username, syncTypes: options.syncTypes }
      : await readMediaShelfConfig(db);

  const username = (options?.username ?? config.bangumiUsername).trim();
  const categories = options?.syncTypes ?? config.syncTypes;
  if (!username || !isValidBangumiUsername(username)) {
    return {
      username,
      categories,
      synced: 0,
      errors: ["Bangumi username is not configured or invalid"],
    };
  }
  if (categories.length === 0) {
    return { username, categories, synced: 0, errors: [] };
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const errors: string[] = [];
  const allItems: UpsertExternalShelfItemInput[] = [];

  for (const category of categories) {
    try {
      const items = await fetchBangumiCategoryCollections(username, category, fetchImpl);
      allItems.push(...items);
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `Failed to sync ${category}`);
    }
  }

  if (allItems.length > 0) {
    const existingBySourceId = await listExistingExternalItems(
      db,
      "bangumi",
      allItems.map((item) => item.sourceId),
    );
    const changedItems: UpsertExternalShelfItemInput[] = [];
    for (const item of allItems) {
      const existing = existingBySourceId.get(item.sourceId);
      if (isExternalShelfItemUnchanged(existing, item)) continue;
      changedItems.push(item);
      const norm = normalizeExternalShelfItem(item);
      existingBySourceId.set(item.sourceId, {
        id: existing?.id ?? 0,
        category: norm.category,
        status: norm.status,
        title: norm.title,
        original_title: norm.originalTitle,
        cover_url: norm.coverUrl,
        external_url: norm.externalUrl,
        source: norm.source,
        source_id: norm.sourceId,
        progress: norm.progress,
        total_progress: norm.totalProgress,
        rating: norm.rating,
        note: norm.note,
        updated_at: norm.updatedAt ?? existing?.updated_at ?? nowIso,
        created_at: existing?.created_at ?? nowIso,
      });
    }

    if (changedItems.length > 0) {
      const chunkSize = 25;
      for (let i = 0; i < changedItems.length; i += chunkSize) {
        const slice = changedItems.slice(i, i + chunkSize);
        const stmts = slice.map((item) => prepareUpsertExternalItem(db, item, nowIso));
        await db.batch(stmts);
      }
      try {
        await prepareCacheEpochBumpStatement(db as unknown as D1Database, nowIso).run();
      } catch (err) {
        if (!isMissingMediaShelfSchemaError(err)) throw err;
      }
    }
  }

  return {
    username,
    categories,
    synced: allItems.length,
    errors,
  };
}
