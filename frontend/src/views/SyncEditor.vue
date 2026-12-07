<template>
  <div class="page-wrapper">
    <nut-form class="form" :model-value="form">
      <!-- id -->
      <nut-form-item
        required
        :label="t('syncPage.fields.id')"
        prop="id"
      >
        <input
          class="nut-input-text"
          data-1p-ignore
          v-model.trim="form.id"
          :placeholder="t('syncPage.fields.idHint')"
          maxlength="100"
          autocapitalize="none"
          spellcheck="false"
          type="text"
        />
      </nut-form-item>
      <!-- displayName -->
      <nut-form-item
        :label="t('syncPage.fields.displayName')"
        prop="displayName"
      >
        <input
          class="nut-input-text"
          data-1p-ignore
          v-model.trim="form.displayName"
          :placeholder="t('syncPage.fields.displayName')"
          type="text"
        />
      </nut-form-item>
      <!-- sourceType -->
      <nut-form-item
        :label="t('syncPage.fields.sourceType')"
        prop="sourceType"
      >
        <select v-model="form.sourceType" class="sync-select">
          <option value="source">{{ t('syncPage.sourceTypes.source') }}</option>
          <option value="collection">{{ t('syncPage.sourceTypes.collection') }}</option>
          <option value="file">{{ t('syncPage.sourceTypes.file') }}</option>
        </select>
      </nut-form-item>
      <!-- source -->
      <nut-form-item
        :label="t('syncPage.fields.source')"
        prop="source"
      >
        <select v-model="form.source" class="sync-select">
          <option v-for="option in sourceOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
        </select>
      </nut-form-item>
      <!-- platform -->
      <nut-form-item
        :label="t('syncPage.fields.platform')"
        prop="platformId"
      >
        <select v-model="form.platformId" class="sync-select">
          <option v-if="platformOptions.length === 0" value="" disabled>{{ t('syncPage.noPlatforms') }}</option>
          <option v-for="option in platformOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
        </select>
      </nut-form-item>
      <!-- target -->
      <nut-form-item
        :label="t('syncPage.fields.target')"
        prop="target"
      >
        <select v-model="form.target" class="sync-select">
          <option v-for="option in DOWNLOAD_TARGET_OPTIONS" :key="option.value" :value="option.value">
            {{ getTargetLabel(option.value) }}
          </option>
        </select>
      </nut-form-item>
      <!-- upload -->
      <nut-form-item
        :label="t('syncPage.fields.upload')"
        prop="upload"
        class="switch-row"
      >
        <div class="switch-wrapper">
          <nut-switch v-model="form.upload" />
        </div>
      </nut-form-item>
    </nut-form>

    <!-- preview result popup -->
    <nut-popup
      v-model:visible="previewIsVisible"
      position="bottom"
      :style="{ height: '70%', padding: '16px 12px calc(12px + env(safe-area-inset-bottom))' }"
      close-icon="close-little"
      z-index="11000"
      closeable
      round
    >
      <p class="preview-title">{{ t('filesPage.previewOutput') }}</p>
      <div class="preview-body">
        <cmView :isReadOnly="true" id="SyncPreview" />
      </div>
    </nut-popup>

    <div class="bottom-btn-wrapper">
      <nut-button @click="runPreview" class="compare-btn btn" plain shape="square">
        <font-awesome-icon icon="fa-solid fa-eye" />
        {{ t('filesPage.preview') }}
      </nut-button>
      <nut-button
        @click="submit"
        class="submit-btn btn"
        type="primary"
        shape="square"
      >
        <font-awesome-icon icon="fa-solid fa-floppy-disk" />
        {{ t('filesPage.save') }}
      </nut-button>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { Toast } from '@nutui/nutui';
import axios from 'axios';
import { storeToRefs } from 'pinia';
import { computed, reactive, ref, watch, nextTick, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import cmView from '@/views/editCode/cmView.vue';
import { useCloudflareApi } from '@/api/app';
import { useCodeStore } from '@/store/codeStore';
import { DOWNLOAD_TARGET_OPTIONS, getTargetLabel } from '@/constants/subscriptionTargets';
import { useAppNotifyStore } from '@/store/appNotify';
import { useSubsStore } from '@/store/subs';

const ID_PATTERN = /^[\p{L}\p{N}_.-]{1,100}$/u;

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const api = useCloudflareApi();
const cmStore = useCodeStore();
const { showNotify } = useAppNotifyStore();
const { subs, collections, files, platforms } = storeToRefs(useSubsStore());

const configName = computed(() => String(route.params.id || 'UNTITLED'));
const isEditMode = computed(() => configName.value !== 'UNTITLED');

const form = reactive({
  id: '',
  displayName: '',
  sourceType: 'source' as 'source' | 'collection' | 'file',
  source: '',
  target: 'mihomo',
  platformId: '',
  upload: true,
});

const sourceOptions = computed(() => {
  if (form.sourceType === 'collection') {
    return collections.value.map((item: any) => ({ id: item.name, label: item.displayName || item.name }));
  }
  if (form.sourceType === 'file') {
    return files.value.map((item: any) => ({ id: item.id, label: item.displayName || item.name }));
  }
  return subs.value.map((item: any) => ({ id: item.name, label: item.displayName || item.name }));
});

const previewIsVisible = ref(false);

const platformOptions = computed(() => {
  return platforms.value.map((item: any) => ({
    id: item.id,
    label: String(item.name || '').trim() || item.id,
  }));
});

watch(() => form.sourceType, () => {
  form.source = sourceOptions.value[0]?.id || '';
});

// 进入页面时平台列表可能仍在请求中，加载完成后补上默认平台
watch(platformOptions, (options) => {
  if (!form.platformId && options.length > 0) {
    form.platformId = options[0].id;
  }
});

const init = async () => {
  if (!isEditMode.value) {
    form.source = sourceOptions.value[0]?.id || '';
    form.platformId = platformOptions.value[0]?.id || '';
    return;
  }
  try {
    const response = await api.getArtifactOne(configName.value);
    const data = (response?.data as any)?.data || {};
    Object.assign(form, {
      id: data.id || '',
      displayName: data.displayName || '',
      sourceType: ['collection', 'file'].includes(data.sourceType) ? data.sourceType : 'source',
      source: data.source || '',
      target: data.target || 'mihomo',
      platformId: data.platformId || platformOptions.value[0]?.id || '',
      upload: data.upload !== false,
    });
  } catch {
    router.replace('/404');
  }
};

const buildPayload = () => ({
  id: form.id,
  name: form.displayName || form.id,
  displayName: form.displayName,
  sourceType: form.sourceType,
  source: form.source,
  target: form.target,
  platformId: form.platformId,
  upload: form.upload,
});

const validateForm = () => {
  if (!ID_PATTERN.test(form.id)) return t('syncPage.fields.idHint');
  if (!form.source) return t('syncPage.fields.source');
  return '';
};

const submit = async () => {
  const invalid = validateForm();
  if (invalid) {
    Toast.fail(invalid);
    return;
  }
  Toast.loading(t('filesPage.notify.saved'), {
    id: 'syncEditorSubmit',
    cover: true,
    duration: 1500,
  });
  try {
    const payload = buildPayload();
    if (isEditMode.value) {
      await api.editArtifact(configName.value, payload);
    } else {
      await api.createArtifact(payload);
    }
    Toast.hide('syncEditorSubmit');
    await useSubsStore().fetchSubsData();
    showNotify({ type: 'success', title: t('filesPage.notify.saved') });
    router.replace('/sync');
  } catch (error) {
    Toast.hide('syncEditorSubmit');
    notifyError(error);
  }
};

const runPreview = async () => {
  const invalid = validateForm();
  if (invalid) {
    Toast.fail(invalid);
    return;
  }
  try {
    const response = await api.previewArtifact(buildPayload());
    const content = String((response?.data as any)?.data?.content || '');
    cmStore.setEditCode('SyncPreview', content);
    previewIsVisible.value = true;
    await nextTick();
  } catch (error) {
    showNotify({ type: 'danger', title: t('filesPage.notify.previewFailed', { e: error instanceof Error ? error.message : String(error) }) });
  }
};

const notifyError = (error: unknown) => {
  if (axios.isAxiosError(error)) return;
  showNotify({ type: 'danger', title: error instanceof Error ? error.message : String(error) });
};

onMounted(init);
</script>

<style lang="scss" scoped>
.page-wrapper {
  box-sizing: border-box;
  width: 100%;
  max-width: 520px;
  margin: 0 auto;
  padding: 8px var(--safe-area-side) calc(72px + env(safe-area-inset-bottom));
}
.sync-select {
  width: 100%;
  min-height: 38px;
  padding: 0 10px;
  box-sizing: border-box;
  border: 1px solid var(--divider-color);
  border-radius: 8px;
  background: var(--background-color);
  color: var(--primary-text-color);
  &:disabled { opacity: 0.6; }
}
.nut-input-text {
  width: 100%;
  min-height: 38px;
  padding: 4px 10px;
  box-sizing: border-box;
  border: 1px solid var(--divider-color);
  border-radius: 8px;
  background: var(--background-color);
  color: var(--primary-text-color);
  font-size: 14px;
  &:disabled { opacity: 0.6; }
}
.switch-row {
  flex-direction: row;
  justify-content: space-between;
  :deep(.nut-form-item__label) { width: auto; }
}
.switch-wrapper { display: flex; align-items: center; }
.preview-title { margin: 4px 0 10px; color: var(--primary-text-color); font-size: 15px; }
.preview-body { height: calc(100% - 40px); overflow: auto; }
.bottom-btn-wrapper {
  position: fixed;
  display: flex;
  justify-content: space-between;
  bottom: 0;
  left: 0;
  width: 100%;
  padding: 8px var(--safe-area-side) calc(8px + env(safe-area-inset-bottom));
  z-index: 20;
  background: var(--background-color);
  border-top: 1px solid var(--divider-color);
  @include centered-fixed-container;

  .btn {
    border-radius: 8px;
    padding: 4px 12px;
    font-size: 14px;
    display: flex;
    justify-content: center;
    align-items: center;
    svg { margin-right: 4px; }
  }
  .compare-btn { background: transparent; width: 36%; }
  .submit-btn { width: 62%; }
}
</style>
