import {
  type McpToolDefinition,
  mcpApiExec,
  mcpQuery,
  num,
  paginationProps,
  resolveMcpPagination,
  str,
  toPaginatedPayload,
} from "@openrin/server/mcp-helpers";
import { SHELF_CATEGORIES, SHELF_STATUSES } from "../lib/types.ts";

export const MEDIA_SHELF_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "list_shelf_items",
    description:
      "List media shelf items (anime, books, movies, games) with optional filters and pagination.",
    inputSchema: {
      type: "object",
      properties: {
        category: { type: "string", enum: [...SHELF_CATEGORIES] },
        status: { type: "string", enum: [...SHELF_STATUSES] },
        q: {
          type: "string",
          description: "Optional search keyword matching title, original title, or note.",
        },
        ...paginationProps(100),
      },
    },
    mutating: false,
    anyPermissions: ["site:manage"],
    execute: mcpApiExec(
      false,
      (a) => {
        const { limit, offset } = resolveMcpPagination(a, { maxLimit: 100 });
        return {
          path: `/v1/admin/media-shelf/items${mcpQuery({
            category: str(a.category),
            status: str(a.status),
            q: str(a.q),
            limit,
            offset,
          })}`,
        };
      },
      (data, a) => {
        const { limit, offset } = resolveMcpPagination(a, { maxLimit: 100 });
        const res = (data ?? {}) as { items?: unknown[]; total?: number };
        const items = Array.isArray(res.items) ? res.items : [];
        return toPaginatedPayload(items, res.total ?? items.length, limit, offset);
      },
    ),
  },
  {
    name: "upsert_shelf_item",
    description: "Create a new media shelf item or update an existing item when id is provided.",
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "integer",
          minimum: 1,
          description: "Existing item ID to update. Omit to create a new item.",
        },
        category: { type: "string", enum: [...SHELF_CATEGORIES] },
        status: { type: "string", enum: [...SHELF_STATUSES] },
        title: { type: "string" },
        originalTitle: { type: "string" },
        coverUrl: { type: "string" },
        externalUrl: { type: "string" },
        progress: { type: "integer", minimum: 0 },
        totalProgress: { type: "integer", minimum: 0 },
        rating: { type: "integer", minimum: 0, maximum: 5 },
        note: { type: "string" },
      },
    },
    mutating: true,
    anyPermissions: ["site:manage"],
    execute: mcpApiExec(true, (a) => {
      const id = num(a.id);
      const body: Record<string, unknown> = {};
      for (const key of [
        "category",
        "status",
        "title",
        "originalTitle",
        "coverUrl",
        "externalUrl",
        "note",
      ] as const) {
        const val = str(a[key]);
        if (val !== undefined) body[key] = val;
      }
      for (const key of ["progress", "totalProgress", "rating"] as const) {
        const val = num(a[key]);
        if (val !== undefined) body[key] = Math.trunc(val);
      }
      if (id !== undefined && Number.isInteger(id) && id >= 1) {
        return {
          path: `/v1/admin/media-shelf/items/${id}`,
          method: "PUT",
          body,
        };
      }
      return {
        path: "/v1/admin/media-shelf/items",
        method: "POST",
        body,
      };
    }),
  },
  {
    name: "delete_shelf_item",
    description: "Delete a media shelf item by ID.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "integer", minimum: 1 },
      },
      required: ["id"],
    },
    mutating: true,
    anyPermissions: ["site:manage"],
    execute: mcpApiExec(true, (a) => ({
      path: `/v1/admin/media-shelf/items/${Math.trunc(num(a.id) ?? 0)}`,
      method: "DELETE",
    })),
  },
];
