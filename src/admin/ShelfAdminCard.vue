<script setup lang="ts">
import { useAdminI18n } from "@openrin/admin-runtime";
import { RinBadge, RinButton, RinRow } from "@openrin/ui";
import { Pencil, Trash2 } from "lucide-vue-next";
import type { MediaShelfItem, ShelfCategory, ShelfStatus } from "../lib/types.ts";

const props = defineProps<{
  item: MediaShelfItem;
}>();

const emit = defineEmits<{
  edit: [item: MediaShelfItem];
  remove: [item: MediaShelfItem];
}>();

const { t } = useAdminI18n();

function categoryLabel(cat: ShelfCategory): string {
  switch (cat) {
    case "anime":
      return t("mediaShelf.categoryAnime");
    case "book":
      return t("mediaShelf.categoryBook");
    case "movie":
      return t("mediaShelf.categoryMovie");
    case "game":
      return t("mediaShelf.categoryGame");
  }
}

function statusLabel(st: ShelfStatus): string {
  switch (st) {
    case "watching":
      return t("mediaShelf.statusWatching");
    case "completed":
      return t("mediaShelf.statusCompleted");
    case "wishlist":
      return t("mediaShelf.statusWishlist");
    case "dropped":
      return t("mediaShelf.statusDropped");
  }
}

function statusTone(st: ShelfStatus): "success" | "accent" | "warning" | "muted" {
  switch (st) {
    case "completed":
      return "success";
    case "watching":
      return "accent";
    case "dropped":
      return "warning";
    case "wishlist":
      return "muted";
  }
}

function formatProgress(item: MediaShelfItem): string {
  if (item.totalProgress > 0) {
    return t("mediaShelf.progressFmt", { progress: item.progress, total: item.totalProgress });
  }
  if (item.progress > 0) {
    return t("mediaShelf.progressOnly", { progress: item.progress });
  }
  return "";
}

function coverInitial(title: string): string {
  const trimmed = title.trim();
  return trimmed ? Array.from(trimmed)[0]!.toUpperCase() : "·";
}
</script>

<template>
  <article class="shelf-admin-card">
    <div class="shelf-admin-cover">
      <img
        v-if="props.item.coverUrl"
        :src="props.item.coverUrl"
        :alt="props.item.title"
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
      />
      <span v-else class="shelf-admin-cover-fallback" aria-hidden="true">
        {{ coverInitial(props.item.title) }}
      </span>
    </div>

    <div class="shelf-admin-card-body">
      <div class="shelf-admin-card-head">
        <h3 class="shelf-admin-title">{{ props.item.title }}</h3>
        <RinRow :gap="1" class="shelf-admin-actions">
          <RinButton
            variant="ghost"
            size="sm"
            :aria-label="t('mediaShelf.edit')"
            @click="emit('edit', props.item)"
          >
            <Pencil :size="14" />
          </RinButton>
          <RinButton
            variant="ghost"
            size="sm"
            :aria-label="t('mediaShelf.deleteItem')"
            @click="emit('remove', props.item)"
          >
            <Trash2 :size="14" />
          </RinButton>
        </RinRow>
      </div>

      <RinRow :gap="2" align="center" wrap>
        <span class="shelf-admin-meta">{{ categoryLabel(props.item.category) }}</span>
        <RinBadge :tone="statusTone(props.item.status)">{{ statusLabel(props.item.status) }}</RinBadge>
        <span v-if="formatProgress(props.item)" class="shelf-admin-meta">
          {{ formatProgress(props.item) }}
        </span>
        <span v-if="props.item.rating > 0" class="shelf-admin-stars">
          {{ "★".repeat(props.item.rating) }}
        </span>
      </RinRow>

      <p v-if="props.item.note" class="shelf-admin-note">{{ props.item.note }}</p>
    </div>
  </article>
</template>

<style scoped lang="less">
.shelf-admin-card {
  display: flex;
  gap: 0.875rem;
  padding: 0.75rem;
  border: 1px solid var(--rin-border);
  border-radius: var(--rin-radius-lg, 12px);
  background: var(--rin-surface);
  min-width: 0;
}

.shelf-admin-cover {
  flex: 0 0 64px;
  width: 64px;
  aspect-ratio: 2 / 3;
  border-radius: var(--rin-radius-md, 8px);
  background: var(--rin-surface-muted);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: center;

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
}

.shelf-admin-cover-fallback {
  font-size: 1.25rem;
  font-weight: 600;
  color: var(--rin-text-muted);
  opacity: 0.5;
}

.shelf-admin-card-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.shelf-admin-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 0.5rem;
  min-width: 0;
}

.shelf-admin-title {
  margin: 0;
  flex: 1;
  min-width: 0;
  font-size: 0.9375rem;
  font-weight: 600;
  line-height: 1.35;
  color: var(--rin-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.shelf-admin-actions {
  flex: 0 0 auto;
}

.shelf-admin-meta {
  font-size: 0.75rem;
  color: var(--rin-text-muted);
}

.shelf-admin-stars {
  font-size: 0.75rem;
  color: var(--rin-warning, #f59e0b);
  letter-spacing: 0.04em;
}

.shelf-admin-note {
  margin: 0;
  font-size: 0.8125rem;
  line-height: 1.45;
  color: var(--rin-text-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
