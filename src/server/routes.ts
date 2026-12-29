import type { RinD1Database } from "@openrin/contracts";
import { Router, type RouterContext } from "@openrin/contracts/router";
import { prepareCacheEpochBumpStatement } from "@openrin/core";
import type { QueueService } from "@openrin/plugin-kernel/server";
import type { ServerEnv } from "@openrin/server";
import { requirePermission } from "@openrin/server/auth";
import { skipD1Bookmark } from "@openrin/server/d1-session";
import {
  isD1ReadOnlyOrQuotaError,
  localizedErrorPayload,
  validateJson,
} from "@openrin/server/errors";
import { syncBangumiCollections } from "../lib/bangumi-sync.ts";
import {
  createManualShelfItem,
  deleteShelfItemById,
  listShelfItems,
  readMediaShelfConfig,
  updateShelfItemById,
  writeMediaShelfConfig,
} from "../lib/shelf-store.ts";
import {
  type CreateShelfItemInput,
  CreateShelfItemSchema,
  clampInt,
  isShelfCategory,
  isShelfStatus,
  MEDIA_SHELF_CACHE_SCOPE,
  MEDIA_SHELF_SYNC_TASK,
  type MediaShelfConfigInput,
  MediaShelfConfigSchema,
  SHELF_ADMIN_PAGE_SIZE,
  type UpdateShelfItemInput,
  UpdateShelfItemSchema,
} from "../lib/types.ts";
import { ensureMediaShelfTables, isMissingMediaShelfSchemaError } from "../migrations.ts";
import { registerMediaShelfServerErrors } from "./errors.ts";

export interface MediaShelfRouteDeps {
  readonly getQueue?: () => QueueService | undefined;
  readonly fetchImpl?: typeof fetch;
}

function parsePositiveId(raw: string): number | null {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
}

async function d1QuotaResponse(c: RouterContext<ServerEnv>, action: string, err: unknown) {
  console.warn(`[media-shelf] ${action} degraded due to D1 quota/read-only:`, err);
  skipD1Bookmark(c);
  return c.json(
    await localizedErrorPayload(c, "SERVICE_UNAVAILABLE", "common.d1QuotaExceeded"),
    503,
    { "X-Rin-Degraded": "d1-write-quota" },
  );
}

async function bumpCacheEpochSafe(db: RinD1Database): Promise<void> {
  try {
    await prepareCacheEpochBumpStatement(
      db as unknown as D1Database,
      new Date().toISOString(),
    ).run();
  } catch (err) {
    if (!isMissingMediaShelfSchemaError(err)) throw err;
  }
}

export function createMediaShelfRoutes(deps: MediaShelfRouteDeps = {}) {
  registerMediaShelfServerErrors();
  const app = new Router<ServerEnv>();
  app.use("*", requirePermission("site:manage"));

  app.get("/items", async (c) => {
    const db = c.get("rawDb");
    const url = new URL(c.req.url);
    const rawCat = url.searchParams.get("category");
    const rawStatus = url.searchParams.get("status");
    const q = url.searchParams.get("q") ?? undefined;
    const limit = clampInt(url.searchParams.get("limit"), 1, 100, SHELF_ADMIN_PAGE_SIZE);
    const rawPage = url.searchParams.get("page");
    const offset =
      rawPage !== null
        ? (clampInt(rawPage, 1, 10_000, 1) - 1) * limit
        : clampInt(url.searchParams.get("offset"), 0, 1_000_000, 0);

    let result: Awaited<ReturnType<typeof listShelfItems>>;
    try {
      result = await listShelfItems(db, {
        category: rawCat && isShelfCategory(rawCat) ? rawCat : undefined,
        status: rawStatus && isShelfStatus(rawStatus) ? rawStatus : undefined,
        q,
        limit,
        offset,
      });
    } catch (err) {
      if (isMissingMediaShelfSchemaError(err)) {
        result = { items: [], total: 0 };
      } else {
        throw err;
      }
    }
    const page = Math.floor(offset / limit) + 1;
    return c.json({
      items: result.items,
      total: result.total,
      limit,
      offset,
      page,
    });
  });

  app.post(
    "/items",
    validateJson(CreateShelfItemSchema, "mediaShelf.invalidPayload"),
    async (c) => {
      const db = c.get("rawDb");
      const input = c.req.valid<CreateShelfItemInput>("json");
      try {
        await ensureMediaShelfTables(db);
        const item = await createManualShelfItem(db, input);
        await bumpCacheEpochSafe(db);
        return c.json(item, 201);
      } catch (err) {
        if (isD1ReadOnlyOrQuotaError(err)) {
          return d1QuotaResponse(c, "POST /items", err);
        }
        throw err;
      }
    },
  );

  app.put(
    "/items/:id",
    validateJson(UpdateShelfItemSchema, "mediaShelf.invalidPayload"),
    async (c) => {
      const id = parsePositiveId(c.req.param("id"));
      if (!id) {
        return c.json(
          await localizedErrorPayload(c, "VALIDATION_ERROR", "mediaShelf.invalidId"),
          400,
        );
      }
      const db = c.get("rawDb");
      const input = c.req.valid<UpdateShelfItemInput>("json");
      try {
        await ensureMediaShelfTables(db);
        const updated = await updateShelfItemById(db, id, input);
        if (!updated) {
          return c.json(await localizedErrorPayload(c, "NOT_FOUND", "mediaShelf.notFound"), 404);
        }
        await bumpCacheEpochSafe(db);
        return c.json(updated);
      } catch (err) {
        if (isD1ReadOnlyOrQuotaError(err)) {
          return d1QuotaResponse(c, "PUT /items/:id", err);
        }
        throw err;
      }
    },
  );

  app.delete("/items/:id", async (c) => {
    const id = parsePositiveId(c.req.param("id"));
    if (!id) {
      return c.json(
        await localizedErrorPayload(c, "VALIDATION_ERROR", "mediaShelf.invalidId"),
        400,
      );
    }
    const db = c.get("rawDb");
    try {
      await ensureMediaShelfTables(db);
      const deleted = await deleteShelfItemById(db, id);
      if (!deleted) {
        return c.json(await localizedErrorPayload(c, "NOT_FOUND", "mediaShelf.notFound"), 404);
      }
      await bumpCacheEpochSafe(db);
      return c.json({ ok: true, id });
    } catch (err) {
      if (isD1ReadOnlyOrQuotaError(err)) {
        return d1QuotaResponse(c, "DELETE /items/:id", err);
      }
      throw err;
    }
  });

  app.get("/config", async (c) => {
    const config = await readMediaShelfConfig(c.get("rawDb"));
    return c.json(config);
  });

  app.put(
    "/config",
    validateJson(MediaShelfConfigSchema, "mediaShelf.invalidConfig"),
    async (c) => {
      const input = c.req.valid<MediaShelfConfigInput>("json");
      try {
        const saved = await writeMediaShelfConfig(c.get("rawDb"), input);
        return c.json(saved);
      } catch (err) {
        if (isD1ReadOnlyOrQuotaError(err)) {
          return d1QuotaResponse(c, "PUT /config", err);
        }
        throw err;
      }
    },
  );

  app.post("/sync-bangumi", async (c) => {
    const db = c.get("rawDb");
    try {
      await ensureMediaShelfTables(db);
      const config = await readMediaShelfConfig(db);
      if (!config.bangumiUsername) {
        return c.json(
          await localizedErrorPayload(c, "VALIDATION_ERROR", "mediaShelf.bangumiUsernameRequired"),
          400,
        );
      }

      const queue = deps.getQueue?.();
      if (queue) {
        type TaskCapableQueue = QueueService & {
          startJob?: (
            spec: Record<string, unknown>,
          ) => Promise<{ id: string; generation: number } | null>;
          cancelJob?: (jobId: string) => Promise<unknown>;
          enqueue(
            env: Record<string, unknown>,
            execCtx: unknown,
            task: { type: string; data: Record<string, unknown> },
            options?: { jobId?: string; generation?: number; managed?: boolean },
          ): Promise<"queue" | "async">;
        };
        const taskQueue = queue as TaskCapableQueue;
        const job =
          typeof taskQueue.startJob === "function"
            ? await taskQueue
                .startJob({
                  type: MEDIA_SHELF_SYNC_TASK,
                  pluginId: "media-shelf",
                  title: "mediaShelf.taskSyncBangumi",
                  permission: "site:manage",
                  createdBy: c.get("user")?.id ?? null,
                  dedupeKey: "media-shelf:sync-bangumi",
                  total: 1,
                  status: "queued",
                  cacheScope: MEDIA_SHELF_CACHE_SCOPE,
                  supersedeActive: true,
                })
                .catch((err) => {
                  console.warn("[media-shelf] Failed to start background job:", err);
                  return null;
                })
            : null;
        const taskPayload = {
          type: MEDIA_SHELF_SYNC_TASK,
          data: {
            username: config.bangumiUsername,
            syncTypes: [...config.syncTypes],
          },
        };
        try {
          const mode = job
            ? await taskQueue.enqueue(
                (c.env ?? {}) as unknown as Record<string, unknown>,
                c.executionCtx,
                taskPayload,
                { jobId: job.id, generation: job.generation, managed: true },
              )
            : await queue.enqueue(
                (c.env ?? {}) as unknown as Record<string, unknown>,
                c.executionCtx,
                taskPayload,
              );
          return c.json({ queued: true, mode, username: config.bangumiUsername });
        } catch (err) {
          if (job && typeof taskQueue.cancelJob === "function") {
            await taskQueue.cancelJob(job.id).catch((cancelErr) => {
              console.warn("[media-shelf] Failed to cancel background job:", cancelErr);
            });
          }
          throw err;
        }
      }

      const result = await syncBangumiCollections(db, {
        username: config.bangumiUsername,
        syncTypes: config.syncTypes,
        fetchImpl: deps.fetchImpl,
      });
      return c.json({
        queued: false,
        mode: "inline",
        ...result,
      });
    } catch (err) {
      if (isD1ReadOnlyOrQuotaError(err)) {
        return d1QuotaResponse(c, "POST /sync-bangumi", err);
      }
      throw err;
    }
  });

  return app;
}
