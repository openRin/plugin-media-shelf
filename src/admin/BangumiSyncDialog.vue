<script setup lang="ts">
import { useAdminI18n } from "@openrin/admin-runtime";
import {
  RinButton,
  RinCheckbox,
  RinColumn,
  RinDialog,
  RinInput,
  RinRow,
} from "@openrin/ui";
import { RefreshCw, Save } from "lucide-vue-next";
import { computed } from "vue";
import type { MediaShelfConfig, ShelfCategory } from "../lib/types.ts";

const props = defineProps<{
  open: boolean;
  saving: boolean;
  syncing: boolean;
  config: MediaShelfConfig & { syncTypes: ShelfCategory[]; pageTitle?: string };
}>();

const emit = defineEmits<{
  "update:open": [value: boolean];
  save: [];
  sync: [];
}>();

const { t } = useAdminI18n();

const pageTitleModel = computed({
  get: () => props.config.pageTitle ?? "",
  set: (v: string) => {
    props.config.pageTitle = v;
  },
});

const categoryDefs = computed<Array<{ value: ShelfCategory; label: string }>>(() => [
  { value: "anime", label: t("mediaShelf.categoryAnime") },
  { value: "book", label: t("mediaShelf.categoryBook") },
  { value: "movie", label: t("mediaShelf.categoryMovie") },
  { value: "game", label: t("mediaShelf.categoryGame") },
]);

function toggleCategory(cat: ShelfCategory, checked: boolean): void {
  const next = new Set(props.config.syncTypes);
  if (checked) {
    next.add(cat);
  } else {
    next.delete(cat);
  }
  props.config.syncTypes = Array.from(next);
}
</script>

<template>
  <RinDialog
    :open="props.open"
    :title="t('mediaShelf.syncSettings')"
    size="md"
    @update:open="emit('update:open', $event)"
  >
    <form @submit.prevent="emit('save')">
      <RinColumn :gap="4">
        <RinInput
          v-model="pageTitleModel"
          :label="t('mediaShelf.pageTitleSettingLabel')"
          :placeholder="t('mediaShelf.pageTitleSettingPlaceholder')"
        />

        <RinColumn :gap="1">
          <RinInput
            v-model="props.config.bangumiUsername"
            :label="t('mediaShelf.bangumiUsernameLabel')"
            :placeholder="t('mediaShelf.bangumiUsernamePlaceholder')"
          />
          <span class="rin-text" data-size="xs" data-tone="muted">
            {{ t("mediaShelf.bangumiUsernameHint") }}
          </span>
        </RinColumn>

        <RinColumn :gap="2">
          <span class="rin-text" data-size="xs" data-weight="semibold">
            {{ t("mediaShelf.syncTypesLabel") }}
          </span>
          <RinRow :gap="4" wrap>
            <RinCheckbox
              v-for="cat in categoryDefs"
              :key="cat.value"
              :model-value="props.config.syncTypes.includes(cat.value)"
              :label="cat.label"
              :disabled="props.saving || props.syncing"
              @update:model-value="toggleCategory(cat.value, Boolean($event))"
            />
          </RinRow>
        </RinColumn>

        <RinCheckbox
          v-model="props.config.autoSync"
          :label="t('mediaShelf.autoSyncLabel')"
          :disabled="props.saving || props.syncing"
        />

        <RinRow :gap="2" justify="between" wrap>
          <RinButton
            type="button"
            variant="secondary"
            size="sm"
            :disabled="props.saving || props.syncing"
            @click="emit('sync')"
          >
            <RefreshCw :size="14" />
            <span>{{ props.syncing ? t("mediaShelf.syncing") : t("mediaShelf.syncNow") }}</span>
          </RinButton>

          <RinRow :gap="2">
            <RinButton
              type="button"
              variant="secondary"
              size="sm"
              :disabled="props.saving || props.syncing"
              @click="emit('update:open', false)"
            >
              {{ t("mediaShelf.cancel") }}
            </RinButton>
            <RinButton type="submit" size="sm" :disabled="props.saving || props.syncing">
              <Save :size="14" />
              <span>{{ props.saving ? t("mediaShelf.saving") : t("mediaShelf.save") }}</span>
            </RinButton>
          </RinRow>
        </RinRow>
      </RinColumn>
    </form>
  </RinDialog>
</template>
