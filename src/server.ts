import { defineServerPlugin, type QueueService } from "@openrin/plugin-kernel/server";
import { registerMcpToolList } from "@openrin/server/mcp-helpers";
import { syncBangumiCollections } from "./lib/bangumi-sync.ts";
import { readMediaShelfConfig } from "./lib/shelf-store.ts";
import {
  isShelfCategory,
  MEDIA_SHELF_CACHE_SCOPE,
  MEDIA_SHELF_CRON_ID,
  MEDIA_SHELF_SYNC_TASK,
  type ShelfCategory,
} from "./lib/types.ts";
import { ensureMediaShelfTables, MEDIA_SHELF_MIGRATIONS } from "./migrations.ts";
import { registerMediaShelfServerErrors } from "./server/errors.ts";
import { MEDIA_SHELF_MCP_TOOLS } from "./server/mcp-tools.ts";

registerMediaShelfServerErrors();

export { MEDIA_SHELF_MIGRATIONS };

const D1_READONLY_OR_QUOTA_RE =
  /D1_ERROR.*(?:exceeded|limit|quota)|attempt to write a readonly database|SQLITE_READONLY|database is read-only|daily row/i;

function extractErrorText(err: unknown, depth = 0): string {
  if (depth > 3 || err == null) return "";
  if (err instanceof Error) {
    const causeText = err.cause !== undefined ? ` ${extractErrorText(err.cause, depth + 1)}` : "";
    return `${err.message}${causeText}`;
  }
  if (typeof err === "object" && "message" in err) {
    const msg = String((err as { message?: unknown }).message ?? "");
    const cause =
      "cause" in err ? ` ${extractErrorText((err as { cause?: unknown }).cause, depth + 1)}` : "";
    return `${msg}${cause}`;
  }
  return String(err);
}

/**
 * Detect D1 read-only or write-quota exhaustion errors that should not be retried by queues/cron.
 */
export function isD1ReadOnlyOrQuotaError(err: unknown): boolean {
  if (!err) return false;
  return D1_READONLY_OR_QUOTA_RE.test(extractErrorText(err));
}

function parseSyncTypesFromTask(raw: unknown): ShelfCategory[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const filtered = raw.filter((item): item is ShelfCategory => isShelfCategory(item));
  return filtered.length > 0 ? filtered : undefined;
}

export const mediaShelfServerPlugin = defineServerPlugin({
  id: "media-shelf",
  name: "Media Shelf",
  description:
    "Anime, books, movies, and games shelf (/shelf) with optional Bangumi sync and MCP tools",
  version: "1.0.0",
  defaultEnabled: true,
  ownedTables: ["media_shelf_items"],
  migrations: MEDIA_SHELF_MIGRATIONS,
  inject: { required: ["router"], optional: ["queue", "cron", "mcp"] },
  apply(ctx) {
    registerMediaShelfServerErrors();
    const router = ctx.require("router");

    let queueService: QueueService | undefined =
      typeof ctx.service === "function" ? ctx.service("queue") : undefined;

    ctx.onDispose(
      router.lazy("/v1/admin/media-shelf", () =>
        import("./server/routes.ts").then((m) =>
          m.createMediaShelfRoutes({ getQueue: () => queueService }),
        ),
      ),
    );

    ctx.onDispose(
      router.lazy("/v1/media-shelf", () =>
        import("./server/public-routes.ts").then((m) => m.createMediaShelfPublicRoutes()),
      ),
    );

    ctx.on("sitemap:urls", (urls) => [
      ...(Array.isArray(urls) ? urls : []),
      { path: "/shelf", changefreq: "weekly", priority: 0.5 },
    ]);

    ctx.inject(["queue"], (qCtx) => {
      const queue = qCtx.require("queue");
      queueService = queue;
      qCtx.onDispose(() => {
        if (queueService === queue) queueService = undefined;
      });
      type TaskJobHandleLike = {
        isCancelled(): Promise<boolean>;
        advance(
          outcome: "completed" | "skipped" | "failed",
          detail?: { error?: string; item?: string; cacheScope?: string | null },
        ): Promise<void>;
      };
      type RegisterWithMeta = (
        taskType: string,
        handler: (
          data: Record<string, unknown>,
          taskCtx: Parameters<Parameters<QueueService["register"]>[1]>[1] & {
            job?: TaskJobHandleLike;
          },
        ) => Promise<void>,
        meta?: Record<string, unknown>,
      ) => () => void | Promise<void>;

      qCtx.onDispose(
        (queue.register as unknown as RegisterWithMeta)(
          MEDIA_SHELF_SYNC_TASK,
          async (data, taskCtx) => {
            const job = taskCtx.job;
            try {
              if (job && (await job.isCancelled())) {
                return;
              }
              await ensureMediaShelfTables(taskCtx.db);
              const username = typeof data.username === "string" ? data.username.trim() : undefined;
              const syncTypes = parseSyncTypesFromTask(data.syncTypes);
              await syncBangumiCollections(taskCtx.db, { username, syncTypes });
              if (job) {
                await job.advance("completed", { cacheScope: MEDIA_SHELF_CACHE_SCOPE });
              }
            } catch (err) {
              if (isD1ReadOnlyOrQuotaError(err)) {
                console.warn(
                  "[media-shelf] Skipping Bangumi sync task due to D1 read-only/quota limit:",
                  err,
                );
                return;
              }
              throw err;
            }
          },
          {
            pluginId: "media-shelf",
            title: "mediaShelf.taskSyncBangumi",
            permission: "site:manage",
            cacheScope: MEDIA_SHELF_CACHE_SCOPE,
            retryable: true,
          },
        ),
      );
    });

    ctx.inject(["cron"], (cCtx) => {
      const cron = cCtx.require("cron");
      cCtx.onDispose(
        cron.register(MEDIA_SHELF_CRON_ID, async ({ db }) => {
          try {
            const config = await readMediaShelfConfig(db);
            if (!config.autoSync || !config.bangumiUsername) return;
            await ensureMediaShelfTables(db);
            await syncBangumiCollections(db, {
              username: config.bangumiUsername,
              syncTypes: config.syncTypes,
            });
          } catch (err) {
            if (isD1ReadOnlyOrQuotaError(err)) {
              console.warn(
                "[media-shelf] Skipping Bangumi cron sync due to D1 read-only/quota limit:",
                err,
              );
              return;
            }
            throw err;
          }
        }),
      );
    });

    registerMcpToolList(ctx, MEDIA_SHELF_MCP_TOOLS);
  },
});

export default mediaShelfServerPlugin;
