import type { RinD1Database } from "@openrin/contracts";
import { upsertSiteSettingsWithEpochBump } from "@openrin/core";
import { isMissingMediaShelfSchemaError } from "../migrations.ts";
import {
  DEFAULT_MEDIA_SHELF_CONFIG,
  MEDIA_SHELF_SETTING_KEY,
  type MediaShelfConfig,
  normalizeMediaShelfConfig,
  parseMediaShelfConfigJson,
} from "./types.ts";

export async function readMediaShelfConfig(db: RinD1Database): Promise<MediaShelfConfig> {
  let row: { value_json?: string } | null;
  try {
    row = await db
      .prepare("SELECT value_json FROM site_settings WHERE key = ? LIMIT 1")
      .bind(MEDIA_SHELF_SETTING_KEY)
      .first<{ value_json?: string }>();
  } catch (err) {
    if (isMissingMediaShelfSchemaError(err)) {
      return DEFAULT_MEDIA_SHELF_CONFIG;
    }
    throw err;
  }
  return parseMediaShelfConfigJson(row?.value_json);
}

export async function writeMediaShelfConfig(
  db: RinD1Database,
  input: MediaShelfConfig,
): Promise<MediaShelfConfig> {
  const normalized = normalizeMediaShelfConfig(input);
  await upsertSiteSettingsWithEpochBump(db as unknown as D1Database, [
    {
      key: MEDIA_SHELF_SETTING_KEY,
      value: normalized,
      isPublic: false,
    },
  ]);
  return normalized;
}
