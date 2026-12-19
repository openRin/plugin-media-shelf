<script setup lang="ts">
import { useAdminI18n } from "@openrin/admin-runtime";
import {
  RinButton,
  RinColumn,
  RinDialog,
  RinGrid,
  RinInput,
  RinRow,
  RinSelect,
  RinTextarea,
} from "@openrin/ui";
import { Check, Plus } from "lucide-vue-next";
import { computed } from "vue";
import type { ShelfCategory, ShelfStatus } from "../lib/types.ts";
import type { ShelfItemFormState } from "./use-shelf-page.ts";

const props = defineProps<{
  open: boolean;
  editingId: number | null;
  saving: boolean;
  form: ShelfItemFormState;
}>();

const emit = defineEmits<{
  "update:open": [value: boolean];
  submit: [];
}>();

const { t } = useAdminI18n();

const categoryOptions = computed(() => [
  { value: "anime", label: t("mediaShelf.categoryAnime") },
  { value: "book", label: t("mediaShelf.categoryBook") },
  { value: "movie", label: t("mediaShelf.categoryMovie") },
  { value: "game", label: t("mediaShelf.categoryGame") },
]);

const statusOptions = computed(() => [
  { value: "watching", label: t("mediaShelf.statusWatching") },
  { value: "completed", label: t("mediaShelf.statusCompleted") },
  { value: "wishlist", label: t("mediaShelf.statusWishlist") },
  { value: "dropped", label: t("mediaShelf.statusDropped") },
]);

const ratingOptions = computed(() => [
  { value: "0", label: t("mediaShelf.ratingNone") },
  { value: "1", label: t("mediaShelf.ratingStars", { count: 1 }) },
  { value: "2", label: t("mediaShelf.ratingStars", { count: 2 }) },
  { value: "3", label: t("mediaShelf.ratingStars", { count: 3 }) },
  { value: "4", label: t("mediaShelf.ratingStars", { count: 4 }) },
  { value: "5", label: t("mediaShelf.ratingStars", { count: 5 }) },
]);

const progressStr = computed({
  get: () => String(props.form.progress ?? 0),
  set: (v: string) => {
    props.form.progress = Math.max(0, Math.trunc(Number(v) || 0));
  },
});

const totalProgressStr = computed({
  get: () => String(props.form.totalProgress ?? 0),
  set: (v: string) => {
    props.form.totalProgress = Math.max(0, Math.trunc(Number(v) || 0));
  },
});
</script>

<template>
  <RinDialog
    :open="props.open"
    :title="props.editingId !== null ? t('mediaShelf.editItem') : t('mediaShelf.addItem')"
    size="md"
    @update:open="emit('update:open', $event)"
  >
    <form @submit.prevent="emit('submit')">
      <RinColumn :gap="3">
        <RinGrid :cols="2" :gap="3">
          <RinSelect
            :model-value="props.form.category"
            :label="t('mediaShelf.categoryLabel')"
            :options="categoryOptions"
            @update:model-value="props.form.category = $event as ShelfCategory"
          />
          <RinSelect
            :model-value="props.form.status"
            :label="t('mediaShelf.statusLabel')"
            :options="statusOptions"
            @update:model-value="props.form.status = $event as ShelfStatus"
          />
        </RinGrid>

        <RinInput
          v-model="props.form.title"
          required
          :label="t('mediaShelf.titleLabel')"
          :placeholder="t('mediaShelf.titlePlaceholder')"
        />

        <RinInput
          v-model="props.form.originalTitle"
          :label="t('mediaShelf.originalTitleLabel')"
          :placeholder="t('mediaShelf.originalTitlePlaceholder')"
        />

        <RinGrid :cols="2" :gap="3">
          <RinInput
            v-model="props.form.coverUrl"
            type="url"
            :label="t('mediaShelf.coverUrlLabel')"
            :placeholder="t('mediaShelf.coverUrlPlaceholder')"
          />
          <RinInput
            v-model="props.form.externalUrl"
            type="url"
            :label="t('mediaShelf.externalUrlLabel')"
            :placeholder="t('mediaShelf.externalUrlPlaceholder')"
          />
        </RinGrid>

        <RinGrid :cols="3" :gap="3">
          <RinInput
            v-model="progressStr"
            type="number"
            :label="t('mediaShelf.progressLabel')"
          />
          <RinInput
            v-model="totalProgressStr"
            type="number"
            :label="t('mediaShelf.totalProgressLabel')"
          />
          <RinSelect
            :model-value="String(props.form.rating)"
            :label="t('mediaShelf.ratingLabel')"
            :options="ratingOptions"
            @update:model-value="props.form.rating = Number($event)"
          />
        </RinGrid>

        <RinTextarea
          v-model="props.form.note"
          :rows="2"
          :label="t('mediaShelf.noteLabel')"
          :placeholder="t('mediaShelf.notePlaceholder')"
        />

        <RinRow :gap="2" justify="end">
          <RinButton
            type="button"
            variant="secondary"
            size="sm"
            :disabled="props.saving"
            @click="emit('update:open', false)"
          >
            {{ t("mediaShelf.cancel") }}
          </RinButton>
          <RinButton type="submit" size="sm" :disabled="props.saving">
            <Check v-if="props.editingId !== null" :size="14" />
            <Plus v-else :size="14" />
            <span>{{ props.saving ? t("mediaShelf.saving") : t("mediaShelf.save") }}</span>
          </RinButton>
        </RinRow>
      </RinColumn>
    </form>
  </RinDialog>
</template>
