<script setup lang="ts">
import { useTopbarPublicLink } from "@openrin/admin-runtime";
import { AdminListState, AdminPagination } from "@openrin/admin-ui";
import { RinButton, RinColumn, RinInput, RinRow, RinSelect } from "@openrin/ui";
import { Plus, RefreshCw } from "lucide-vue-next";
import { computed, defineAsyncComponent } from "vue";
import { SHELF_ADMIN_PAGE_SIZE, type ShelfCategory, type ShelfStatus } from "../lib/types.ts";
import ShelfAdminCard from "./ShelfAdminCard.vue";
import { useShelfPage } from "./use-shelf-page.ts";

const ShelfItemDialog = defineAsyncComponent(() => import("./ShelfItemDialog.vue"));
const BangumiSyncDialog = defineAsyncComponent(() => import("./BangumiSyncDialog.vue"));

const {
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
} = useShelfPage();

useTopbarPublicLink(() => ({
  href: "/shelf",
  label: t("mediaShelf.visitPage"),
  title: t("mediaShelf.visitPage"),
  icon: "external-link",
}));

const categoryOptions = computed(() => [
  { value: "", label: `${t("mediaShelf.categoryLabel")}: ${t("mediaShelf.allCategories")}` },
  { value: "anime", label: t("mediaShelf.categoryAnime") },
  { value: "book", label: t("mediaShelf.categoryBook") },
  { value: "movie", label: t("mediaShelf.categoryMovie") },
  { value: "game", label: t("mediaShelf.categoryGame") },
]);

const statusOptions = computed(() => [
  { value: "", label: `${t("mediaShelf.statusLabel")}: ${t("mediaShelf.allStatuses")}` },
  { value: "watching", label: t("mediaShelf.statusWatching") },
  { value: "completed", label: t("mediaShelf.statusCompleted") },
  { value: "wishlist", label: t("mediaShelf.statusWishlist") },
  { value: "dropped", label: t("mediaShelf.statusDropped") },
]);

function onCategorySelect(val: string): void {
  filterCategory.value = val as ShelfCategory | "";
  applyFilterChange();
}

function onStatusSelect(val: string): void {
  filterStatus.value = val as ShelfStatus | "";
  applyFilterChange();
}
</script>

<template>
  <RinColumn :gap="5">
    <RinRow :gap="3" align="center" justify="between" wrap>
      <RinRow :gap="2" align="center" wrap class="shelf-admin-filters">
        <RinInput
          :model-value="searchQuery"
          type="search"
          :placeholder="t('mediaShelf.searchPlaceholder')"
          :aria-label="t('mediaShelf.searchPlaceholder')"
          class="shelf-admin-search"
          @update:model-value="onSearchInput(String($event))"
        />
        <RinSelect
          :model-value="filterCategory"
          :options="categoryOptions"
          class="shelf-admin-select"
          @update:model-value="onCategorySelect(String($event))"
        />
        <RinSelect
          :model-value="filterStatus"
          :options="statusOptions"
          class="shelf-admin-select"
          @update:model-value="onStatusSelect(String($event))"
        />
      </RinRow>

      <RinRow :gap="2" align="center" wrap>
        <RinButton variant="secondary" size="sm" @click="openSyncDialog">
          <RefreshCw :size="14" />
          <span>{{ t("mediaShelf.syncSettings") }}</span>
        </RinButton>
        <RinButton size="sm" @click="openCreateDialog">
          <Plus :size="14" />
          <span>{{ t("mediaShelf.addItem") }}</span>
        </RinButton>
      </RinRow>
    </RinRow>

    <ShelfItemDialog
      v-if="itemDialogOpen"
      v-model:open="itemDialogOpen"
      :editing-id="editingId"
      :saving="savingItem"
      :form="form"
      @submit="saveItem"
    />

    <BangumiSyncDialog
      v-if="syncDialogOpen"
      v-model:open="syncDialogOpen"
      :saving="savingConfig"
      :syncing="syncing"
      :config="configForm"
      @save="void saveConfig()"
      @sync="void triggerSyncNow()"
    />

    <AdminListState
      class="shelf-admin-grid"
      layout="grid"
      :cols="2"
      :loading="loading"
      :has-loaded="hasLoaded"
      :empty="items.length === 0"
      :loading-text="t('common.loading')"
      :empty-title="t('mediaShelf.emptyAdmin')"
    >
      <ShelfAdminCard
        v-for="item in items"
        :key="item.id"
        :item="item"
        @edit="openEditDialog"
        @remove="void removeItem($event)"
      />
    </AdminListState>

    <AdminPagination
      :page="page"
      :page-size="SHELF_ADMIN_PAGE_SIZE"
      :total="total"
      :loading="loading"
      @change="loadItems"
    />
  </RinColumn>
</template>

<style scoped lang="less">
.shelf-admin-search {
  min-width: 190px;
  max-width: 260px;
}

.shelf-admin-select {
  min-width: 132px;
}

.shelf-admin-grid {
  &[data-cols="2"],
  :deep(.rin-grid[data-cols="2"]) {
    grid-template-columns: minmax(0, 1fr);

    @media (min-width: 960px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
}

@media (max-width: 640px) {
  .shelf-admin-filters,
  .shelf-admin-search,
  .shelf-admin-select {
    width: 100%;
    max-width: none;
  }
}
</style>
