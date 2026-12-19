import { apiRequest, mutateJson } from "@openrin/admin-runtime";
import type {
  CreateShelfItemInput,
  MediaShelfConfig,
  MediaShelfItem,
  ShelfCategory,
  ShelfStatus,
  UpdateShelfItemInput,
} from "../lib/types.ts";

export interface ShelfListResponse {
  readonly items: MediaShelfItem[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
  readonly page: number;
}

export interface SyncBangumiResponse {
  readonly queued: boolean;
  readonly mode: string;
  readonly username: string;
  readonly synced?: number;
  readonly errors?: readonly string[];
}

export const mediaShelfApi = {
  listItems(params: {
    category?: ShelfCategory | "";
    status?: ShelfStatus | "";
    q?: string;
    page?: number;
    limit?: number;
  }): Promise<ShelfListResponse> {
    const sp = new URLSearchParams();
    if (params.category) sp.set("category", params.category);
    if (params.status) sp.set("status", params.status);
    if (params.q?.trim()) sp.set("q", params.q.trim());
    if (params.page && params.page > 0) sp.set("page", String(params.page));
    if (params.limit && params.limit > 0) sp.set("limit", String(params.limit));
    const qs = sp.toString();
    return apiRequest<ShelfListResponse>(`/api/v1/admin/media-shelf/items${qs ? `?${qs}` : ""}`, {
      method: "GET",
    });
  },

  createItem(input: CreateShelfItemInput): Promise<MediaShelfItem> {
    return mutateJson<MediaShelfItem>("POST", "/api/v1/admin/media-shelf/items", input);
  },

  updateItem(id: number, input: UpdateShelfItemInput): Promise<MediaShelfItem> {
    return mutateJson<MediaShelfItem>("PUT", `/api/v1/admin/media-shelf/items/${id}`, input);
  },

  deleteItem(id: number): Promise<{ ok: boolean; id: number }> {
    return apiRequest<{ ok: boolean; id: number }>(`/api/v1/admin/media-shelf/items/${id}`, {
      method: "DELETE",
    });
  },

  getConfig(): Promise<MediaShelfConfig> {
    return apiRequest<MediaShelfConfig>("/api/v1/admin/media-shelf/config", { method: "GET" });
  },

  updateConfig(input: MediaShelfConfig): Promise<MediaShelfConfig> {
    return mutateJson<MediaShelfConfig>("PUT", "/api/v1/admin/media-shelf/config", input);
  },

  syncBangumi(): Promise<SyncBangumiResponse> {
    return mutateJson<SyncBangumiResponse>("POST", "/api/v1/admin/media-shelf/sync-bangumi", {});
  },
};
