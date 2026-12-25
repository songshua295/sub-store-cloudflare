<template>
  <div class="custom-script">
    <p class="custom-script-tip">{{ $t('editorPage.subConfig.actions.customScript.tip') }}</p>
    <nut-radio-group
      :model-value="kind"
      class="custom-script-kind"
      @update:model-value="value => setKind(String(value))"
    >
      <nut-radio shape="button" label="operator">
        {{ $t('editorPage.subConfig.actions.customScript.operator') }}
      </nut-radio>
      <nut-radio shape="button" label="filter">
        {{ $t('editorPage.subConfig.actions.customScript.filter') }}
      </nut-radio>
    </nut-radio-group>
    <nut-textarea
      :model-value="code"
      class="custom-script-code"
      :placeholder="placeholder"
      :autosize="{ minHeight: 140, maxHeight: 400 }"
      @update:model-value="value => setCode(String(value))"
    />
  </div>
</template>

<script lang="ts" setup>
import { computed, inject } from 'vue';
import { useI18n } from 'vue-i18n';

const { id } = defineProps<{ id: string }>();
const { t } = useI18n();
const form = inject<any>('form');
const item = computed(() => form?.process?.find((process: any) => process.id === id));

const kind = computed(() => (item.value?.args?.scriptKind === 'filter' ? 'filter' : 'operator'));
const code = computed(() => String(item.value?.args?.code || ''));
const placeholder = computed(() =>
  kind.value === 'filter'
    ? t('editorPage.subConfig.actions.customScript.filterPlaceholder')
    : t('editorPage.subConfig.actions.customScript.operatorPlaceholder'),
);

const ensureArgs = () => {
  if (!item.value.args || typeof item.value.args !== 'object') item.value.args = {};
  return item.value.args;
};

const setKind = (value: string) => {
  ensureArgs().scriptKind = value === 'filter' ? 'filter' : 'operator';
};

const setCode = (value: string) => {
  ensureArgs().code = value;
};
</script>

<style lang="scss" scoped>
.custom-script {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.custom-script-tip {
  margin: 0;
  color: var(--tone-ink-muted);
  font-size: var(--tone-text-xs);
  line-height: 1.5;
}

.custom-script-kind {
  display: flex;
  gap: 8px;
}

.custom-script-code {
  background: var(--tone-bg-subtle);
  border: 1px solid var(--tone-border-control-soft, var(--tone-border));
  border-radius: var(--tone-radius-md);
  padding: 6px 10px;
  color: var(--tone-ink);

  :deep(textarea) {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: var(--tone-text-caption);
    line-height: 1.6;
  }

  &:focus-within {
    border-color: var(--tone-primary);
    box-shadow: var(--tone-shadow-focus);
    background: var(--tone-bg-surface);
  }
}
</style>
