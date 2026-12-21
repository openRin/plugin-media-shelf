import { useAdminI18n } from "@openrin/admin-runtime";
import { toast } from "@openrin/ui";
import { onMounted, reactive, ref } from "vue";
import {
  DEFAULT_MEDIA_SHELF_CONFIG,
  type MediaShelfItem,
  SHELF_ADMIN_PAGE_SIZE,
  type ShelfCategory,
  type ShelfStatus,
} from "../lib/types.ts";
import { mediaShelfApi } from "./api.ts";

export interface ShelfItemFormState {
  category: ShelfCategory;
  status: ShelfStatus;
  title: string;
  originalTitle: string;
  coverUrl: string;
  externalUrl: string;
  progress: number;
  totalProgress: number;
  rating: number;
  note: string;
}

export function createEmptyShelfForm(): ShelfItemFormState {
  return {
    category: "anime",
    status: "watching",
    title: "",
    originalTitle: "",
    coverUrl: "",
    externalUrl: "",
    progress: 0,
    totalProgress: 0,
    rating: 0,
    note: "",
  };
}

export function useShelfPage() {
  const { t } = useAdminI18n();

  const items = ref<MediaShelfItem[]>([]);
  const total = ref(0);
  const page = ref(1);
  const loading = ref(false);
  const hasLoaded = ref(false);
  const savingItem = ref(false);
  const savingConfig = ref(false);
  const syncing = ref(false);

  const filterCategory = ref<ShelfCategory | "">("");
  const filterStatus = ref<ShelfStatus | "">("");
  const searchQuery = ref("");

  const itemDialogOpen = ref(false);
  const editingId = ref<number | null>(null);
  const form = reactive<ShelfItemFormState>(createEmptyShelfForm());

  const syncDialogOpen = ref(false);
  const configForm = reactive<{
    bangumiUsername: string;
    syncTypes: ShelfCategory[];
    autoSync: boolean;
    pageTitle: string;
  }>({
    bangumiUsername: DEFAULT_MEDIA_SHELF_CONFIG.bangumiUsername,
    syncTypes: [...DEFAULT_MEDIA_SHELF_CONFIG.syncTypes],
    autoSync: DEFAULT_MEDIA_SHELF_CONFIG.autoSync,
    pageTitle: DEFAULT_MEDIA_SHELF_CONFIG.pageTitle ?? "",
  });

  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  async function loadItems(targetPage = page.value): Promise<void> {
    loading.value = true;
    try {
      const res = await mediaShelfApi.listItems({
        category: filterCategory.value,
        status: filterStatus.value,
        q: searchQuery.value,
        page: targetPage,
        limit: SHELF_ADMIN_PAGE_SIZE,
      });
      items.value = res.items;
      total.value = res.total;
      page.value = res.page;
      hasLoaded.value = true;
    } catch {
      toast.error(t("mediaShelf.loadFailed"));
    } finally {
      loading.value = false;
    }
  }

  async function loadConfig(): Promise<void> {
    try {
      const cfg = await mediaShelfApi.getConfig();
      configForm.bangumiUsername = cfg.bangumiUsername;
      configForm.syncTypes = [...cfg.syncTypes];
      configForm.autoSync = cfg.autoSync;
      configForm.pageTitle = cfg.pageTitle ?? "";
    } catch {
      toast.error(t("mediaShelf.loadFailed"));
    }
  }

  function applyFilterChange(): void {
    page.value = 1;
    void loadItems(1);
  }

  function onSearchInput(val: string): void {
    searchQuery.value = val;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      page.value = 1;
      void loadItems(1);
    }, 280);
  }

  function openCreateDialog(): void {
    editingId.value = null;
    Object.assign(form, createEmptyShelfForm());
    if (filterCategory.value) form.category = filterCategory.value;
    if (filterStatus.value) form.status = filterStatus.value;
    itemDialogOpen.value = true;
  }

  function openEditDialog(item: MediaShelfItem): void {
    editingId.value = item.id;
    Object.assign(form, {
      category: item.category,
      status: item.status,
      title: item.title,
      originalTitle: item.originalTitle,
      coverUrl: item.coverUrl,
      externalUrl: item.externalUrl,
      progress: item.progress,
      totalProgress: item.totalProgress,
      rating: item.rating,
      note: item.note,
    });
    itemDialogOpen.value = true;
  }

  async function saveItem(): Promise<void> {
    const title = form.title.trim();
    if (!title) return;
    savingItem.value = true;
    try {
      const payload = {
        category: form.category,
        status: form.status,
        title,
        originalTitle: form.originalTitle.trim(),
        coverUrl: form.coverUrl.trim(),
        externalUrl: form.externalUrl.trim(),
        progress: Math.max(0, Math.trunc(Number(form.progress) || 0)),
        totalProgress: Math.max(0, Math.trunc(Number(form.totalProgress) || 0)),
        rating: Math.max(0, Math.min(5, Math.trunc(Number(form.rating) || 0))),
        note: form.note.trim(),
      };
      if (editingId.value !== null) {
        await mediaShelfApi.updateItem(editingId.value, payload);
      } else {
        await mediaShelfApi.createItem(payload);
      }
      toast.success(t("mediaShelf.saved"));
      itemDialogOpen.value = false;
      await loadItems(editingId.value !== null ? page.value : 1);
    } catch {
      toast.error(t("mediaShelf.saveFailed"));
    } finally {
      savingItem.value = false;
    }
  }

  async function removeItem(item: MediaShelfItem): Promise<void> {
    if (typeof window !== "undefined" && !window.confirm(t("mediaShelf.deleteConfirm"))) {
      return;
    }
    try {
      await mediaShelfApi.deleteItem(item.id);
      toast.success(t("mediaShelf.deleted"));
      const nextPage = items.value.length <= 1 && page.value > 1 ? page.value - 1 : page.value;
      await loadItems(nextPage);
    } catch {
      toast.error(t("mediaShelf.deleteFailed"));
    }
  }

  function openSyncDialog(): void {
    syncDialogOpen.value = true;
    void loadConfig();
  }

  async function saveConfig(): Promise<boolean> {
    savingConfig.value = true;
    try {
      const saved = await mediaShelfApi.updateConfig({
        bangumiUsername: configForm.bangumiUsername.trim(),
        syncTypes: [...configForm.syncTypes],
        autoSync: configForm.autoSync,
        pageTitle: (configForm.pageTitle ?? "").trim(),
      });
      configForm.bangumiUsername = saved.bangumiUsername;
      configForm.syncTypes = [...saved.syncTypes];
      configForm.autoSync = saved.autoSync;
      configForm.pageTitle = saved.pageTitle ?? "";
      toast.success(t("mediaShelf.saved"));
      return true;
    } catch {
      toast.error(t("mediaShelf.saveFailed"));
      return false;
    } finally {
      savingConfig.value = false;
    }
  }

  async function triggerSyncNow(): Promise<void> {
    if (!configForm.bangumiUsername.trim()) {
      toast.error(t("mediaShelf.syncUsernameMissing"));
      return;
    }
    const ok = await saveConfig();
    if (!ok) return;
    syncing.value = true;
    try {
      const res = await mediaShelfApi.syncBangumi();
      if (res.queued) {
        toast.success(t("mediaShelf.syncQueued"));
      } else if (res.errors && res.errors.length > 0) {
        toast.warning(
          t("mediaShelf.syncPartial", {
            count: res.synced ?? 0,
            errors: res.errors.length,
          }),
        );
      } else {
        toast.success(t("mediaShelf.syncCompleted", { count: res.synced ?? 0 }));
      }
      await loadItems(1);
    } catch {
      toast.error(t("mediaShelf.syncFailed"));
    } finally {
      syncing.value = false;
    }
  }

  onMounted(() => {
    void loadItems(1);
  });

  return {
    t,
    items,
    total,
    page,
    loading,
    hasLoaded,
    savingItem,
    savingConfig,
    syncing,
    filterCategory,
    filterStatus,
    searchQuery,
    itemDialogOpen,
    editingId,
    form,
    syncDialogOpen,
    configForm,
    loadItems,
    applyFilterChange,
    onSearchInput,
    openCreateDialog,
    openEditDialog,
    saveItem,
    removeItem,
    openSyncDialog,
    saveConfig,
    triggerSyncNow,
  };
}
