import type { RinD1Database } from "@openrin/contracts";
import type { PluginMigration } from "@openrin/plugin-kernel/server";

const MEDIA_SHELF_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS media_shelf_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  original_title TEXT DEFAULT '' NOT NULL,
  cover_url TEXT DEFAULT '' NOT NULL,
  external_url TEXT DEFAULT '' NOT NULL,
  source TEXT DEFAULT 'manual' NOT NULL,
  source_id TEXT,
  progress INTEGER DEFAULT 0 NOT NULL,
  total_progress INTEGER DEFAULT 0 NOT NULL,
  rating INTEGER DEFAULT 0 NOT NULL,
  note TEXT DEFAULT '' NOT NULL,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS media_shelf_items_source_uidx
  ON media_shelf_items (source, source_id)
  WHERE source_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS media_shelf_items_cat_status_updated_idx
  ON media_shelf_items (category, status, updated_at DESC)`,
] as const;

export const MEDIA_SHELF_MIGRATIONS: readonly PluginMigration[] = [
  {
    name: "0001_init_media_shelf.sql",
    ownedTables: ["media_shelf_items"],
    sql: `${MEDIA_SHELF_SCHEMA_STATEMENTS.join(";\n")};`,
  },
];

const ensuredDbs = new WeakSet<object>();
const inFlightEnsures = new WeakMap<object, Promise<void>>();

async function runEnsureMediaShelfTables(db: RinD1Database): Promise<void> {
  if (typeof db.batch === "function") {
    await db.batch(MEDIA_SHELF_SCHEMA_STATEMENTS.map((statement) => db.prepare(statement)));
  } else {
    for (const statement of MEDIA_SHELF_SCHEMA_STATEMENTS) {
      await db.prepare(statement).run();
    }
  }
  ensuredDbs.add(db);
}

export async function ensureMediaShelfTables(db: RinD1Database): Promise<void> {
  if (ensuredDbs.has(db)) return;
  const existing = inFlightEnsures.get(db);
  if (existing) return existing;

  const task = runEnsureMediaShelfTables(db).finally(() => {
    inFlightEnsures.delete(db);
  });
  inFlightEnsures.set(db, task);
  return task;
}

export function isMissingMediaShelfSchemaError(err: unknown): boolean {
  let current: unknown = err;
  for (let depth = 0; depth <= 3 && current != null; depth += 1) {
    const msg =
      current instanceof Error
        ? current.message
        : typeof current === "object" && "message" in current
          ? String((current as { message?: unknown }).message ?? "")
          : String(current);
    if (/no such (?:table|column)/i.test(msg)) return true;
    current =
      current instanceof Error
        ? current.cause
        : typeof current === "object" && "cause" in current
          ? (current as { cause?: unknown }).cause
          : undefined;
  }
  return false;
}

/**
 * Run a database operation lazily, initializing media-shelf tables once if the schema is missing.
 */
export async function withMediaShelfSchema<T>(db: RinD1Database, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!isMissingMediaShelfSchemaError(err)) throw err;
    await ensureMediaShelfTables(db);
    return fn();
  }
}

export default MEDIA_SHELF_MIGRATIONS;
