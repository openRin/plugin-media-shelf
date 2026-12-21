import type { SupportedLocale } from "@openrin/contracts/lite";
import type { AssertExactFlatKeys } from "@openrin/i18n";
import { registerServerErrors } from "@openrin/i18n/errors";

const MEDIA_SHELF_ERRORS_EN = {
  "mediaShelf.invalidPayload": "Invalid media shelf payload",
  "mediaShelf.invalidId": "Invalid media shelf item ID",
  "mediaShelf.notFound": "Media shelf item not found",
  "mediaShelf.invalidConfig": "Invalid Bangumi sync configuration",
  "mediaShelf.bangumiUsernameRequired": "Bangumi username is required before syncing",
  "mediaShelf.syncFailed": "Bangumi sync failed",
} as const;

export type MediaShelfServerErrorKey = keyof typeof MEDIA_SHELF_ERRORS_EN;

const MEDIA_SHELF_ERRORS_ZH_CN = {
  "mediaShelf.invalidPayload": "书影音条目参数无效",
  "mediaShelf.invalidId": "书影音条目 ID 无效",
  "mediaShelf.notFound": "未找到对应的书影音条目",
  "mediaShelf.invalidConfig": "Bangumi 同步配置无效",
  "mediaShelf.bangumiUsernameRequired": "请先配置 Bangumi 用户名后再同步",
  "mediaShelf.syncFailed": "Bangumi 同步失败",
} as const;

const MEDIA_SHELF_ERRORS_ZH_TW = {
  "mediaShelf.invalidPayload": "書影音條目參數無效",
  "mediaShelf.invalidId": "書影音條目 ID 無效",
  "mediaShelf.notFound": "找不到對應的書影音條目",
  "mediaShelf.invalidConfig": "Bangumi 同步設定無效",
  "mediaShelf.bangumiUsernameRequired": "請先設定 Bangumi 使用者名稱後再同步",
  "mediaShelf.syncFailed": "Bangumi 同步失敗",
} as const;

const MEDIA_SHELF_ERRORS_JA = {
  "mediaShelf.invalidPayload": "メディア棚のパラメータが無効です",
  "mediaShelf.invalidId": "メディア棚の項目 ID が無効です",
  "mediaShelf.notFound": "該当する項目が見つかりません",
  "mediaShelf.invalidConfig": "Bangumi 同期設定が無効です",
  "mediaShelf.bangumiUsernameRequired": "同期前に Bangumi ユーザー名を設定してください",
  "mediaShelf.syncFailed": "Bangumi 同期に失敗しました",
} as const;

type _AssertZhCn = AssertExactFlatKeys<
  typeof MEDIA_SHELF_ERRORS_EN,
  typeof MEDIA_SHELF_ERRORS_ZH_CN
>;
type _AssertZhTw = AssertExactFlatKeys<
  typeof MEDIA_SHELF_ERRORS_EN,
  typeof MEDIA_SHELF_ERRORS_ZH_TW
>;
type _AssertJa = AssertExactFlatKeys<typeof MEDIA_SHELF_ERRORS_EN, typeof MEDIA_SHELF_ERRORS_JA>;
export type _MediaShelfErrorParity = [_AssertZhCn, _AssertZhTw, _AssertJa];

declare module "@openrin/i18n" {
  interface ServerErrorKeyRegistry extends Record<MediaShelfServerErrorKey, true> {}
}

export const MEDIA_SHELF_SERVER_ERRORS: Record<
  SupportedLocale,
  Record<MediaShelfServerErrorKey, string>
> = {
  en: MEDIA_SHELF_ERRORS_EN,
  "zh-CN": MEDIA_SHELF_ERRORS_ZH_CN,
  "zh-TW": MEDIA_SHELF_ERRORS_ZH_TW,
  ja: MEDIA_SHELF_ERRORS_JA,
};

let registered = false;

export function registerMediaShelfServerErrors(): void {
  if (registered) return;
  registered = true;
  registerServerErrors("en", MEDIA_SHELF_ERRORS_EN);
  registerServerErrors("zh-CN", MEDIA_SHELF_ERRORS_ZH_CN);
  registerServerErrors("zh-TW", MEDIA_SHELF_ERRORS_ZH_TW);
  registerServerErrors("ja", MEDIA_SHELF_ERRORS_JA);
}
