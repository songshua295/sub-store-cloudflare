<template>
  <div class="page-wrapper">
    <nut-form class="form" :model-value="form">
      <!-- id -->
      <nut-form-item
        required
        :label="t('filesPage.fields.id')"
        prop="id"
      >
        <input
          class="nut-input-text"
          data-1p-ignore
          v-model.trim="form.id"
          :placeholder="t('filesPage.fields.idHint')"
          :disabled="isEditMode"
          maxlength="64"
          autocapitalize="none"
          spellcheck="false"
          type="text"
        />
      </nut-form-item>
      <!-- displayName -->
      <nut-form-item
        :label="t('filesPage.fields.displayName')"
        prop="displayName"
      >
        <input
          class="nut-input-text"
          data-1p-ignore
          v-model.trim="form.displayName"
          :placeholder="t('filesPage.fields.displayName')"
          type="text"
        />
      </nut-form-item>
      <!-- remark -->
      <nut-form-item
        :label="t('filesPage.fields.remark')"
        prop="remark"
      >
        <input
          class="nut-input-text"
          data-1p-ignore
          v-model.trim="form.remark"
          :placeholder="t('filesPage.fields.remark')"
          type="text"
        />
      </nut-form-item>
      <!-- tag -->
      <nut-form-item
        :label="t('filesPage.fields.tag')"
        prop="tag"
      >
        <input
          class="nut-input-text"
          data-1p-ignore
          v-model.trim="form.tag"
          :placeholder="t('filesPage.fields.tagHint')"
          type="text"
        />
      </nut-form-item>
      <!-- icon -->
      <nut-form-item
        :label="t('filesPage.fields.icon')"
        prop="icon"
      >
        <input
          class="nut-input-text"
          data-1p-ignore
          v-model.trim="form.icon"
          :placeholder="t('filesPage.fields.icon')"
          type="url"
        />
      </nut-form-item>
      <!-- isIconColor -->
      <nut-form-item
        v-if="form.icon"
        :label="t('filesPage.fields.isIconColor')"
        prop="isIconColor"
        class="ignore-failed-wrapper"
      >
        <div class="switch-wrapper">
          <nut-switch v-model="form.isIconColor" />
        </div>
      </nut-form-item>
      <!-- type -->
      <nut-form-item
        :label="t('filesPage.fields.type')"
        prop="type"
      >
        <select v-model="form.type" class="file-select">
          <option value="text">{{ t('filesPage.fields.typeText') }}</option>
          <option value="mihomoConfig">{{ t('filesPage.fields.typeMihomo') }}</option>
        </select>
      </nut-form-item>

      <!-- text: source -->
      <template v-if="form.type === 'text'">
        <nut-form-item :label="t('filesPage.fields.source')" prop="source">
          <select v-model="form.source" class="file-select">
            <option value="local">{{ t('filesPage.fields.sourceLocal') }}</option>
            <option value="remote">{{ t('filesPage.fields.sourceRemote') }}</option>
          </select>
        </nut-form-item>
        <nut-form-item
          v-if="form.source === 'remote'"
          :label="t('filesPage.fields.url')"
          prop="url"
        >
          <nut-textarea
            class="nut-input-text"
            :border="false"
            v-model.trim="form.url"
            :placeholder="t('filesPage.fields.url')"
            type="text"
            input-align="right"
            rows="2"
            :autosize="{ maxHeight: 140 }"
          />
        </nut-form-item>
        <nut-form-item
          v-if="form.source === 'remote'"
          :label="t('filesPage.fields.mergeSources')"
          prop="mergeSources"
        >
          <select v-model="form.mergeSources" class="file-select">
            <option value="">{{ t('filesPage.fields.mergeNone') }}</option>
            <option value="localFirst">{{ t('filesPage.fields.mergeLocalFirst') }}</option>
            <option value="remoteFirst">{{ t('filesPage.fields.mergeRemoteFirst') }}</option>
          </select>
        </nut-form-item>
        <nut-form-item
          v-if="form.source === 'remote'"
          :label="t('filesPage.fields.ua')"
          prop="ua"
        >
          <input
            class="nut-input-text"
            data-1p-ignore
            v-model.trim="form.ua"
            type="text"
          />
        </nut-form-item>
      </template>

      <!-- mihomoConfig: config source -->
      <template v-if="form.type === 'mihomoConfig'">
        <nut-form-item :label="t('filesPage.fields.sourceType')" prop="sourceType">
          <select v-model="form.sourceType" class="file-select">
            <option value="none">{{ t('filesPage.fields.sourceTypeNone') }}</option>
            <option value="local">{{ t('filesPage.fields.sourceTypeLocal') }}</option>
            <option value="remote">{{ t('filesPage.fields.sourceTypeRemote') }}</option>
            <option value="subscription">{{ t('filesPage.fields.sourceTypeSubscription') }}</option>
            <option value="collection">{{ t('filesPage.fields.sourceTypeCollection') }}</option>
          </select>
        </nut-form-item>
        <nut-form-item
          v-if="form.sourceType === 'remote'"
          :label="t('filesPage.fields.url')"
          prop="url"
        >
          <nut-textarea
            class="nut-input-text"
            :border="false"
            v-model.trim="form.url"
            :placeholder="t('filesPage.fields.url')"
            type="text"
            input-align="right"
            rows="2"
            :autosize="{ maxHeight: 140 }"
          />
        </nut-form-item>
        <nut-form-item
          v-if="form.sourceType === 'remote'"
          :label="t('filesPage.fields.mode')"
          prop="mode"
        >
          <select v-model="form.mode" class="file-select">
            <option value="">{{ t('filesPage.fields.modeRaw') }}</option>
            <option value="proxy">{{ t('filesPage.fields.modeProxy') }}</option>
          </select>
        </nut-form-item>
        <nut-form-item
          v-if="form.sourceType === 'remote'"
          :label="t('filesPage.fields.ua')"
          prop="ua"
        >
          <input
            class="nut-input-text"
            data-1p-ignore
            v-model.trim="form.ua"
            type="text"
          />
        </nut-form-item>
        <nut-form-item
          v-if="isNamedSourceType"
          :label="t('filesPage.fields.sourceName')"
          prop="sourceName"
        >
          <select v-model="form.sourceName" class="file-select">
            <option v-for="option in sourceNameOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
          </select>
        </nut-form-item>
        <nut-form-item
          :label="t('filesPage.fields.subInfoUrl')"
          prop="subInfoUrl"
        >
          <input
            class="nut-input-text"
            data-1p-ignore
            v-model.trim="form.subInfoUrl"
            :placeholder="t('filesPage.fields.subInfoUrlHint')"
            type="url"
          />
        </nut-form-item>
        <nut-form-item
          v-if="form.subInfoUrl"
          :label="t('filesPage.fields.subInfoUa')"
          prop="subInfoUa"
        >
          <input
            class="nut-input-text"
            data-1p-ignore
            v-model.trim="form.subInfoUa"
            :placeholder="t('filesPage.fields.subInfoUaHint')"
            type="text"
          />
        </nut-form-item>
        <!-- 从订阅添加节点 -->
        <nut-form-item
          :label="t('filesPage.fields.addProxies')"
          prop="addProxiesSource"
        >
          <select v-model="form.addProxiesSource" class="file-select">
            <option value="">{{ t('filesPage.fields.addProxiesOff') }}</option>
            <option value="subscription">{{ t('filesPage.fields.sourceTypeSubscription') }}</option>
            <option value="collection">{{ t('filesPage.fields.sourceTypeCollection') }}</option>
          </select>
        </nut-form-item>
        <template v-if="form.addProxiesSource">
          <nut-form-item
            :label="t('filesPage.fields.sourceName')"
            prop="addProxiesSourceName"
          >
            <select v-model="form.addProxiesSourceName" class="file-select">
              <option v-for="option in addProxiesNameOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
            </select>
          </nut-form-item>
          <nut-form-item
            :label="t('filesPage.fields.addProxiesPosition')"
            prop="addProxiesPosition"
          >
            <select v-model="form.addProxiesPosition" class="file-select">
              <option value="replace">{{ t('filesPage.fields.positionReplace') }}</option>
              <option value="front">{{ t('filesPage.fields.positionFront') }}</option>
              <option value="back">{{ t('filesPage.fields.positionBack') }}</option>
            </select>
          </nut-form-item>
        </template>
      </template>

      <!-- ignoreFailedRemote -->
      <nut-form-item
        v-if="hasRemoteSource"
        :label="t('filesPage.fields.ignoreFailedRemote')"
        prop="ignoreFailedRemote"
        class="ignore-failed-wrapper"
      >
        <div class="switch-wrapper">
          <nut-switch v-model="form.ignoreFailedRemote" />
        </div>
      </nut-form-item>

      <!-- content -->
      <nut-form-item
        :label="contentLabel"
        prop="content"
        v-if="form.type === 'text' || ['local', 'remote'].includes(form.sourceType)"
      >
        <div style="margin-left: -15px; margin-right: -15px; max-height: 60vh; overflow: auto;">
          <cmView :isReadOnly="false" id="FileEditor" />
        </div>
      </nut-form-item>

      <!-- yaml patch -->
      <nut-form-item
        v-if="form.type === 'mihomoConfig'"
        :label="t('filesPage.fields.yamlPatch')"
        prop="yamlPatch"
      >
        <span class="field-hint">{{ t('filesPage.fields.yamlPatchHint') }}</span>
        <div style="margin-left: -15px; margin-right: -15px; max-height: 60vh; overflow: auto;">
          <cmView :isReadOnly="false" id="FilePatch" />
        </div>
      </nut-form-item>

      <!-- download as attachment -->
      <nut-form-item
        :label="t('filesPage.fields.download')"
        prop="download"
        class="ignore-failed-wrapper"
      >
        <div class="switch-wrapper">
          <nut-switch v-model="form.download" />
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
        <cmView :isReadOnly="true" id="FilePreview" />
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
import { computed, reactive, ref, nextTick, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import cmView from '@/views/editCode/cmView.vue';
import { useCloudflareApi } from '@/api/app';
import { useCodeStore } from '@/store/codeStore';
import { useAppNotifyStore } from '@/store/appNotify';
import { useSubsStore } from '@/store/subs';

const ID_PATTERN = /^[a-z0-9_-]{1,64}$/;

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const api = useCloudflareApi();
const cmStore = useCodeStore();
const { showNotify } = useAppNotifyStore();
const { subs, collections } = storeToRefs(useSubsStore());

const configName = computed(() => String(route.params.id || 'UNTITLED'));
const isEditMode = computed(() => configName.value !== 'UNTITLED');

const form = reactive({
  id: '',
  displayName: '',
  remark: '',
  tag: '',
  icon: '',
  isIconColor: true,
  type: (route.query.type === 'mihomoConfig' ? 'mihomoConfig' : 'text') as 'text' | 'mihomoConfig',
  source: 'local' as 'local' | 'remote',
  url: '',
  ua: '',
  mergeSources: '',
  ignoreFailedRemote: false,
  sourceType: 'none',
  sourceName: '',
  mode: '',
  subInfoUrl: '',
  subInfoUa: '',
  addProxiesSource: '' as '' | 'subscription' | 'collection',
  addProxiesSourceName: '',
  addProxiesPosition: 'replace' as 'replace' | 'front' | 'back',
  download: false,
});

const isNamedSourceType = computed(() => ['subscription', 'collection'].includes(form.sourceType));
const hasRemoteSource = computed(() =>
  form.type === 'text'
    ? form.source === 'remote'
    : ['remote'].includes(form.sourceType));
const contentLabel = computed(() =>
  form.type === 'mihomoConfig'
    ? (form.mode === 'proxy' ? t('filesPage.fields.content') : t('filesPage.fields.configContent'))
    : t('filesPage.fields.content'));
const sourceNameOptions = computed(() => form.sourceType === 'collection'
  ? collections.value.map((item: any) => ({ id: item.name, label: item.displayName || item.name }))
  : subs.value.map((item: any) => ({ id: item.name, label: item.displayName || item.name })));

const addProxiesNameOptions = computed(() => {
  const list = form.addProxiesSource === 'collection' ? collections.value : subs.value;
  return list.map((item: any) => ({ id: item.name, label: item.displayName || item.name }));
});

const contentText = computed(() => String(cmStore.EditCode['FileEditor'] ?? ''));
const patchText = computed(() => String(cmStore.EditCode['FilePatch'] ?? ''));

watch(() => form.addProxiesSource, () => {
  form.addProxiesSourceName = '';
});

const previewIsVisible = ref(false);

const init = async () => {
  cmStore.setEditCode('FileEditor', '');
  cmStore.setEditCode('FilePatch', '');
  cmStore.setEditCode('FilePreview', '');
  if (!isEditMode.value) return;
  try {
    const response = await api.getFileOne(configName.value);
    const data = (response?.data as any)?.data || {};
    Object.assign(form, {
      id: data.id || '',
      displayName: data.displayName || '',
      remark: data.remark || '',
      tag: Array.isArray(data.tag) ? data.tag.join(',') : '',
      icon: data.icon || '',
      isIconColor: data.isIconColor !== false,
      type: data.type === 'mihomoConfig' ? 'mihomoConfig' : 'text',
      source: data.source === 'remote' ? 'remote' : 'local',
      url: data.url || '',
      ua: data.ua || '',
      mergeSources: data.mergeSources || '',
      ignoreFailedRemote: data.ignoreFailedRemote === true,
      sourceType: data.sourceType || 'none',
      sourceName: data.sourceName || '',
      mode: data.mode || '',
      subInfoUrl: data.subInfoUrl || '',
      subInfoUa: data.subInfoUa || '',
      download: data.download === true,
    });
    const patchRule = Array.isArray(data.process) ? data.process.find((rule: any) => rule?.type === 'yaml-patch') : undefined;
    const addRule = Array.isArray(data.process) ? data.process.find((rule: any) => rule?.type === 'add-proxies-from-subscription') : undefined;
    form.addProxiesSource = (addRule?.sourceType === 'collection' ? 'collection' : addRule ? 'subscription' : '') as '' | 'subscription' | 'collection';
    form.addProxiesSourceName = String(addRule?.sourceName || '');
    form.addProxiesPosition = (['front', 'back'].includes(addRule?.position) ? addRule.position : 'replace') as 'replace' | 'front' | 'back';
    cmStore.setEditCode('FileEditor', data.content || '');
    cmStore.setEditCode('FilePatch', String(patchRule?.patch || ''));
  } catch {
    router.replace('/404');
  }
};

const buildPayload = () => {
  const payload: Record<string, unknown> = {
    id: form.id,
    name: form.displayName || form.id,
    displayName: form.displayName,
    remark: form.remark,
    tag: form.tag.split(/[,，]/).map((item) => item.trim()).filter(Boolean),
    icon: form.icon,
    isIconColor: form.isIconColor,
    type: form.type,
    download: form.download,
  };
  if (form.type === 'text') {
    payload.source = form.source;
    payload.url = form.url;
    payload.content = contentText.value;
    payload.ua = form.ua;
    payload.mergeSources = form.mergeSources;
    payload.ignoreFailedRemote = form.ignoreFailedRemote;
  } else {
    payload.sourceType = form.sourceType;
    if (['remote', 'local'].includes(form.sourceType)) {
      payload.source = form.sourceType;
    }
    payload.url = form.url;
    payload.content = contentText.value;
    payload.ua = form.ua;
    payload.mode = form.mode;
    payload.sourceName = form.sourceName;
    payload.subInfoUrl = form.subInfoUrl;
    payload.subInfoUa = form.subInfoUa;
    payload.ignoreFailedRemote = form.ignoreFailedRemote;
    const process: Record<string, unknown>[] = [];
    if (form.addProxiesSource) {
      process.push({
        type: 'add-proxies-from-subscription',
        sourceType: form.addProxiesSource,
        sourceName: form.addProxiesSourceName,
        position: form.addProxiesPosition,
      });
    }
    const patch = patchText.value.trim();
    if (patch) {
      process.push({ type: 'yaml-patch', patch });
    }
    if (process.length > 0) {
      payload.process = process;
    }
  }
  return payload;
};

const validateForm = () => {
  if (!ID_PATTERN.test(form.id)) return t('filesPage.fields.idHint');
  if (form.type === 'text' && form.source === 'remote' && !form.url.trim() && !contentText.value.trim()) {
    return t('filesPage.fields.url');
  }
  if (form.type === 'mihomoConfig' && isNamedSourceType.value && !form.sourceName) {
    return t('filesPage.fields.sourceName');
  }
  if (form.type === 'mihomoConfig' && form.addProxiesSource && !form.addProxiesSourceName) {
    return t('filesPage.fields.sourceName');
  }
  return '';
};

const submit = async () => {
  const invalid = validateForm();
  if (invalid) {
    Toast.fail(invalid);
    return;
  }
  Toast.loading(t('editorPage.subConfig.basic.content.validation.submitLoading'), {
    id: 'fileEditorSubmit',
    cover: true,
    duration: 1500,
  });
  try {
    const payload = buildPayload();
    if (isEditMode.value) {
      await api.editFile(configName.value, payload);
    } else {
      await api.createFile(payload);
    }
    Toast.hide('fileEditorSubmit');
    await useSubsStore().fetchSubsData();
    showNotify({ type: 'success', title: t('filesPage.notify.saved') });
    router.replace('/files');
  } catch (error) {
    Toast.hide('fileEditorSubmit');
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
    const response = await api.previewFile(buildPayload());
    const content = String((response?.data as any)?.data?.content || '');
    cmStore.setEditCode('FilePreview', content);
    previewIsVisible.value = true;
    await nextTick();
  } catch (error) {
    showNotify({ type: 'danger', title: t('filesPage.notify.previewFailed', { e: error instanceof Error ? error.message : String(error) }) });
  }
};

// 请求错误已由 axios 拦截器提示，这里只提示其他异常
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
.file-select {
  width: 100%;
  min-height: 38px;
  padding: 0 10px;
  box-sizing: border-box;
  border: 1px solid var(--divider-color);
  border-radius: 8px;
  background: var(--background-color);
  color: var(--primary-text-color);
}
.field-hint { font-size: 12px; color: var(--comment-text-color); }
.ignore-failed-wrapper {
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
