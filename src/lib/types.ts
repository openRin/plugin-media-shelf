import * as v from "@openrin/contracts/validate";

export const MEDIA_SHELF_SETTING_KEY = "mediaShelf.config";
export const MEDIA_SHELF_CACHE_SCOPE = "plugin:media-shelf";
export const MEDIA_SHELF_SYNC_TASK = "media-shelf:sync-bangumi";
export const MEDIA_SHELF_CRON_ID = "media-shelf:bangumi-sync";

export const SHELF_CATEGORIES = ["anime", "book", "movie", "game"] as const;
export type ShelfCategory = (typeof SHELF_CATEGORIES)[number];

export const SHELF_STATUSES = ["watching", "completed", "wishlist", "dropped"] as const;
export type ShelfStatus = (typeof SHELF_STATUSES)[number];

export const SHELF_SOURCES = ["manual", "bangumi"] as const;
export type ShelfSource = (typeof SHELF_SOURCES)[number];

export const SHELF_PUBLIC_PAGE_SIZE = 24;
export const SHELF_PUBLIC_MAX_PAGE_SIZE = 60;
export const SHELF_MAX_MIRROR_PAGES = 20;
export const SHELF_ADMIN_PAGE_SIZE = 20;
export const SHELF_MAX_TITLE_LENGTH = 200;
export const SHELF_MAX_URL_LENGTH = 1000;
export const SHELF_MAX_NOTE_LENGTH = 500;
export const SHELF_MAX_PAGE_TITLE_LENGTH = 80;
export const SHELF_MAX_USERNAME_LENGTH = 64;

export interface MediaShelfItem {
  readonly id: number;
  readonly category: ShelfCategory;
  readonly status: ShelfStatus;
  readonly title: string;
  readonly originalTitle: string;
  readonly coverUrl: string;
  readonly externalUrl: string;
  readonly source: ShelfSource;
  readonly sourceId: string | null;
  readonly progress: number;
  readonly totalProgress: number;
  readonly rating: number;
  readonly note: string;
  readonly updatedAt: string;
  readonly createdAt: string;
}

export interface MediaShelfConfig {
  readonly bangumiUsername: string;
  readonly syncTypes: readonly ShelfCategory[];
  readonly autoSync: boolean;
  readonly pageTitle?: string;
}

export const DEFAULT_MEDIA_SHELF_CONFIG: MediaShelfConfig = {
  bangumiUsername: "",
  syncTypes: ["anime", "book"],
  autoSync: false,
  pageTitle: "",
};

export function isShelfCategory(value: unknown): value is ShelfCategory {
  return typeof value === "string" && (SHELF_CATEGORIES as readonly string[]).includes(value);
}

export function isShelfStatus(value: unknown): value is ShelfStatus {
  return typeof value === "string" && (SHELF_STATUSES as readonly string[]).includes(value);
}

export function isShelfSource(value: unknown): value is ShelfSource {
  return typeof value === "string" && (SHELF_SOURCES as readonly string[]).includes(value);
}

export function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.length > SHELF_MAX_URL_LENGTH) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

export function sanitizeHttpUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > SHELF_MAX_URL_LENGTH) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (parsed.username || parsed.password) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

export function isValidBangumiUsername(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return trimmed.length <= SHELF_MAX_USERNAME_LENGTH && /^[a-zA-Z0-9._-]+$/.test(trimmed);
}

const HttpUrlSchema = v.pipe(
  v.string(),
  v.maxLength(SHELF_MAX_URL_LENGTH),
  v.check(isSafeHttpUrl, "URL must use http:// or https://"),
);

const NonNegativeIntSchema = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100_000));

const RatingSchema = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(5));

export const ShelfCategorySchema = v.picklist(SHELF_CATEGORIES);
export const ShelfStatusSchema = v.picklist(SHELF_STATUSES);

export const CreateShelfItemSchema = v.object({
  category: ShelfCategorySchema,
  status: ShelfStatusSchema,
  title: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(SHELF_MAX_TITLE_LENGTH)),
  originalTitle: v.optional(v.pipe(v.string(), v.maxLength(SHELF_MAX_TITLE_LENGTH))),
  coverUrl: v.optional(HttpUrlSchema),
  externalUrl: v.optional(HttpUrlSchema),
  progress: v.optional(NonNegativeIntSchema),
  totalProgress: v.optional(NonNegativeIntSchema),
  rating: v.optional(RatingSchema),
  note: v.optional(v.pipe(v.string(), v.maxLength(SHELF_MAX_NOTE_LENGTH))),
});

export const UpdateShelfItemSchema = v.object({
  category: v.optional(ShelfCategorySchema),
  status: v.optional(ShelfStatusSchema),
  title: v.optional(
    v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(SHELF_MAX_TITLE_LENGTH)),
  ),
  originalTitle: v.optional(v.pipe(v.string(), v.maxLength(SHELF_MAX_TITLE_LENGTH))),
  coverUrl: v.optional(HttpUrlSchema),
  externalUrl: v.optional(HttpUrlSchema),
  progress: v.optional(NonNegativeIntSchema),
  totalProgress: v.optional(NonNegativeIntSchema),
  rating: v.optional(RatingSchema),
  note: v.optional(v.pipe(v.string(), v.maxLength(SHELF_MAX_NOTE_LENGTH))),
});

export const MediaShelfConfigSchema = v.object({
  bangumiUsername: v.pipe(
    v.string(),
    v.trim(),
    v.maxLength(SHELF_MAX_USERNAME_LENGTH),
    v.check(isValidBangumiUsername, "Invalid Bangumi username"),
  ),
  syncTypes: v.pipe(v.array(ShelfCategorySchema), v.maxLength(SHELF_CATEGORIES.length)),
  autoSync: v.boolean(),
  pageTitle: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(SHELF_MAX_PAGE_TITLE_LENGTH))),
});

export type CreateShelfItemInput = v.InferOutput<typeof CreateShelfItemSchema>;
export type UpdateShelfItemInput = v.InferOutput<typeof UpdateShelfItemSchema>;
export type MediaShelfConfigInput = v.InferOutput<typeof MediaShelfConfigSchema>;

export function normalizeMediaShelfConfig(raw: unknown): MediaShelfConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return DEFAULT_MEDIA_SHELF_CONFIG;
  }
  const record = raw as Record<string, unknown>;
  const rawUsername =
    typeof record.bangumiUsername === "string" ? record.bangumiUsername.trim() : "";
  const bangumiUsername = isValidBangumiUsername(rawUsername)
    ? rawUsername.slice(0, SHELF_MAX_USERNAME_LENGTH)
    : "";

  const seenTypes = new Set<ShelfCategory>();
  if (Array.isArray(record.syncTypes)) {
    for (const item of record.syncTypes) {
      if (isShelfCategory(item)) seenTypes.add(item);
    }
  }
  const syncTypes =
    seenTypes.size > 0 ? Array.from(seenTypes) : [...DEFAULT_MEDIA_SHELF_CONFIG.syncTypes];

  const pageTitle =
    typeof record.pageTitle === "string"
      ? record.pageTitle.trim().slice(0, SHELF_MAX_PAGE_TITLE_LENGTH)
      : "";

  return {
    bangumiUsername,
    syncTypes,
    autoSync: Boolean(record.autoSync),
    pageTitle,
  };
}

export function parseMediaShelfConfigJson(rawJson: string | null | undefined): MediaShelfConfig {
  if (!rawJson) return DEFAULT_MEDIA_SHELF_CONFIG;
  try {
    return normalizeMediaShelfConfig(JSON.parse(rawJson));
  } catch (err) {
    if (err instanceof SyntaxError) return DEFAULT_MEDIA_SHELF_CONFIG;
    throw err;
  }
}

export function clampInt(value: unknown, min: number, max: number, fallback = 0): number {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") {
    return fallback;
  }
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}
