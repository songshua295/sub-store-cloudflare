<template>
  <div class="files-page">
    <section class="file-card">
      <div class="card-head">
        <h2>{{ t('filesPage.title') }}</h2>
        <nut-button type="primary" size="small" @click="openCreate">{{ t('filesPage.create') }}</nut-button>
      </div>
      <p>{{ t('filesPage.desc') }}</p>

      <p v-if="files.length === 0 && !editorOpen" class="empty">{{ t('filesPage.empty') }}</p>
      <div v-for="file in files" :key="file.id" class="list-item">
        <div class="list-item-main">
          <strong>
            {{ file.displayName || file.name }}
            <span class="badge">{{ file.type === 'mihomoConfig' ? t('filesPage.fields.typeMihomo') : t('filesPage.fields.typeText') }}</span>
          </strong>
          <small>{{ file.id }}</small>
        </div>
        <div class="actions">
          <nut-button plain type="primary" size="mini" @click="openEdit(file)">{{ t('filesPage.edit') }}</nut-button>
          <nut-button plain size="mini" @click="copyLink(file)">{{ t('filesPage.copyLink') }}</nut-button>
          <nut-button plain type="danger" size="mini" @click="removeFile(file)">{{ t('myPage.btn.delete') }}</nut-button>
        </div>
      </div>
    </section>

    <section v-if="editorOpen" class="file-card">
      <h2>{{ editingId ? t('filesPage.edit') : t('filesPage.create') }}</h2>
      <form class="file-form" novalidate @submit.prevent="saveFile">
        <label class="field">
          <span class="field-label">{{ t('filesPage.fields.id') }}</span>
          <input
            v-model.trim="form.id"
            type="text"
            :disabled="Boolean(editingId)"
            :placeholder="t('filesPage.fields.idHint')"
          />
        </label>
        <label class="field">
          <span class="field-label">{{ t('filesPage.fields.displayName') }}</span>
          <input v-model.trim="form.displayName" type="text" />
        </label>
        <label class="field">
          <span class="field-label">{{ t('filesPage.fields.type') }}</span>
          <select v-model="form.type">
            <option value="text">{{ t('filesPage.fields.typeText') }}</option>
            <option value="mihomoConfig">{{ t('filesPage.fields.typeMihomo') }}</option>
          </select>
        </label>

        <template v-if="form.type === 'text'">
          <label class="field">
            <span class="field-label">{{ t('filesPage.fields.source') }}</span>
            <select v-model="form.source">
              <option value="local">{{ t('filesPage.fields.sourceLocal') }}</option>
              <option value="remote">{{ t('filesPage.fields.sourceRemote') }}</option>
            </select>
          </label>
          <label v-if="form.source === 'remote'" class="field">
            <span class="field-label">{{ t('filesPage.fields.url') }}</span>
            <textarea v-model="form.url" class="compact" />
          </label>
          <label v-if="form.source === 'remote'" class="field">
            <span class="field-label">{{ t('filesPage.fields.mergeSources') }}</span>
            <select v-model="form.mergeSources">
              <option value="">{{ t('filesPage.fields.mergeNone') }}</option>
              <option value="localFirst">{{ t('filesPage.fields.mergeLocalFirst') }}</option>
              <option value="remoteFirst">{{ t('filesPage.fields.mergeRemoteFirst') }}</option>
            </select>
          </label>
          <label v-if="form.source === 'remote'" class="field">
            <span class="field-label">{{ t('filesPage.fields.ua') }}</span>
            <input v-model.trim="form.ua" type="text" />
          </label>
        </template>

        <label class="field field-wide">
          <span class="field-label">{{ t('filesPage.fields.content') }}</span>
          <textarea v-model="form.content" :placeholder="t('filesPage.fields.contentPlaceholder')" />
        </label>

        <template v-if="form.type === 'mihomoConfig'">
          <label class="field">
            <span class="field-label">{{ t('filesPage.fields.sourceType') }}</span>
            <select v-model="form.sourceType">
              <option value="none">{{ t('filesPage.fields.sourceTypeNone') }}</option>
              <option value="local">{{ t('filesPage.fields.sourceTypeLocal') }}</option>
              <option value="remote">{{ t('filesPage.fields.sourceTypeRemote') }}</option>
              <option value="subscription">{{ t('filesPage.fields.sourceTypeSubscription') }}</option>
              <option value="collection">{{ t('filesPage.fields.sourceTypeCollection') }}</option>
            </select>
          </label>
          <label v-if="form.sourceType === 'remote'" class="field">
            <span class="field-label">{{ t('filesPage.fields.url') }}</span>
            <textarea v-model="form.url" class="compact" />
          </label>
          <label v-if="form.sourceType === 'remote'" class="field">
            <span class="field-label">{{ t('filesPage.fields.mode') }}</span>
            <select v-model="form.mode">
              <option value="">{{ t('filesPage.fields.modeRaw') }}</option>
              <option value="proxy">{{ t('filesPage.fields.modeProxy') }}</option>
            </select>
          </label>
          <label v-if="form.sourceType === 'remote'" class="field">
            <span class="field-label">{{ t('filesPage.fields.ua') }}</span>
            <input v-model.trim="form.ua" type="text" />
          </label>
          <label v-if="isNamedSourceType" class="field">
            <span class="field-label">{{ t('filesPage.fields.sourceName') }}</span>
            <select v-model="form.sourceName">
              <option v-for="option in sourceNameOptions" :key="option.id" :value="option.id">{{ option.label }}</option>
            </select>
          </label>
        </template>

        <label v-if="form.type === 'text' || (form.type === 'mihomoConfig' && form.sourceType === 'remote')" class="field">
          <span class="field-label">{{ t('filesPage.fields.ignoreFailedRemote') }}</span>
          <select v-model="form.ignoreFailedRemote">
            <option :value="false">{{ t('filesPage.fields.ignoreFailedFail') }}</option>
            <option :value="true">{{ t('filesPage.fields.ignoreFailedSkip') }}</option>
          </select>
        </label>

        <template v-if="form.type === 'mihomoConfig'">
          <label class="field field-wide">
            <span class="field-label">{{ t('filesPage.fields.subInfoUrl') }}</span>
            <input v-model.trim="form.subInfoUrl" type="url" :placeholder="t('filesPage.fields.subInfoUrlHint')" />
          </label>
          <label class="field field-wide">
            <span class="field-label">{{ t('filesPage.fields.yamlPatch') }}</span>
            <textarea v-model="yamlPatch" :placeholder="t('filesPage.fields.yamlPatchHint')" class="compact" />
            <span class="field-hint">{{ t('filesPage.fields.yamlPatchHint') }}</span>
          </label>
        </template>

        <label v-if="form.type === 'text' || form.type === 'mihomoConfig'" class="field">
          <span class="field-label">{{ t('filesPage.fields.download') }}</span>
          <select v-model="form.download">
            <option :value="false">{{ t('filesPage.fields.downloadNo') }}</option>
            <option :value="true">{{ t('filesPage.fields.downloadYes') }}</option>
          </select>
        </label>

        <div class="form-actions">
          <nut-button plain size="small" @click="closeEditor">{{ t('filesPage.cancel') }}</nut-button>
          <nut-button plain type="primary" size="small" :loading="previewing" @click="runPreview">{{ t('filesPage.preview') }}</nut-button>
          <nut-button type="primary" size="small" native-type="submit" :loading="saving">{{ t('filesPage.save') }}</nut-button>
        </div>
      </form>

      <textarea v-if="previewOutput !== null" v-model="previewOutput" readonly class="preview-output" :placeholder="t('filesPage.previewOutput')" />
      <div v-if="fileLink" class="created-link">
        <div class="created-link-head">
          <strong>{{ t('filesPage.link') }}</strong>
        </div>
        <div class="created-link-body">
          <code>{{ fileLink }}</code>
          <nut-button type="primary" size="small" @click="copyText(fileLink)">
            <font-awesome-icon icon="fa-solid fa-clone" />
            {{ t('filesPage.copyLink') }}
          </nut-button>
        </div>
      </div>
    </section>
  </div>
</template>

<script lang="ts" setup>
import { Dialog } from '@nutui/nutui';
import axios from 'axios';
import { storeToRefs } from 'pinia';
import { computed, onMounted, reactive, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCloudflareApi } from '@/api/app';
import { useAppNotifyStore } from '@/store/appNotify';
import { useSubsStore } from '@/store/subs';

type FileItem = {
  id: string;
  name: string;
  type: 'text' | 'mihomoConfig';
  source: 'local' | 'remote';
  url: string;
  content: string;
  ua: string;
  mergeSources: string;
  ignoreFailedRemote: boolean;
  sourceType: string;
  sourceName: string;
  mode: string;
  subInfoUrl: string;
  process: { type: string; patch?: string }[];
  displayName: string;
  download: boolean;
};

const ID_PATTERN = /^[a-z0-9_-]{1,64}$/;

const { t } = useI18n();
const api = useCloudflareApi();
const { showNotify } = useAppNotifyStore();
const { subs, collections } = storeToRefs(useSubsStore());

const files = ref<FileItem[]>([]);
const editorOpen = ref(false);
const editingId = ref('');
const saving = ref(false);
const previewing = ref(false);
const previewOutput = ref<string | null>(null);
const fileLink = ref('');
const yamlPatch = ref('');

const emptyForm = () => ({
  id: '',
  displayName: '',
  type: 'text' as 'text' | 'mihomoConfig',
  source: 'local' as 'local' | 'remote',
  url: '',
  content: '',
  ua: '',
  mergeSources: '',
  ignoreFailedRemote: false,
  sourceType: 'none',
  sourceName: '',
  mode: '',
  subInfoUrl: '',
  download: false,
});

const form = reactive(emptyForm());

const isNamedSourceType = computed(() => ['subscription', 'collection'].includes(form.sourceType));
const sourceNameOptions = computed(() => form.sourceType === 'collection'
  ? collections.value.map((item: any) => ({ id: item.name, label: item.displayName || item.name }))
  : subs.value.map((item: any) => ({ id: item.name, label: item.displayName || item.name })));

const loadFiles = async () => {
  const response = await api.getFiles();
  const data = (response?.data as any)?.data;
  files.value = Array.isArray(data) ? data : [];
};

const resetEditor = () => {
  Object.assign(form, emptyForm());
  yamlPatch.value = '';
  editingId.value = '';
  previewOutput.value = null;
  fileLink.value = '';
};

const openCreate = () => {
  resetEditor();
  editorOpen.value = true;
};

const openEdit = async (file: FileItem) => {
  resetEditor();
  editingId.value = file.id;
  const response = await api.getFileOne(file.id);
  const data = (response?.data as any)?.data || {};
  Object.assign(form, {
    id: data.id || '',
    displayName: data.displayName || '',
    type: data.type === 'mihomoConfig' ? 'mihomoConfig' : 'text',
    source: data.source === 'remote' ? 'remote' : 'local',
    url: data.url || '',
    content: data.content || '',
    ua: data.ua || '',
    mergeSources: data.mergeSources || '',
    ignoreFailedRemote: data.ignoreFailedRemote === true,
    sourceType: data.sourceType || 'none',
    sourceName: data.sourceName || '',
    mode: data.mode || '',
    subInfoUrl: data.subInfoUrl || '',
    download: data.download === true,
  });
  const patchRule = Array.isArray(data.process) ? data.process.find((rule: any) => rule?.type === 'yaml-patch') : undefined;
  yamlPatch.value = String(patchRule?.patch || '');
  editorOpen.value = true;
};

const closeEditor = () => {
  editorOpen.value = false;
  resetEditor();
};

const buildPayload = () => {
  const payload: Record<string, unknown> = {
    id: form.id,
    name: form.displayName || form.id,
    displayName: form.displayName,
    type: form.type,
    download: form.download,
  };
  if (form.type === 'text') {
    payload.source = form.source;
    payload.url = form.url;
    payload.content = form.content;
    payload.ua = form.ua;
    payload.mergeSources = form.mergeSources;
    payload.ignoreFailedRemote = form.ignoreFailedRemote;
  } else {
    payload.sourceType = form.sourceType;
    if (form.sourceType === 'remote' || form.sourceType === 'local') {
      payload.source = form.sourceType;
    }
    payload.url = form.url;
    payload.content = form.content;
    payload.ua = form.ua;
    payload.mode = form.mode;
    payload.sourceName = form.sourceName;
    payload.subInfoUrl = form.subInfoUrl;
    payload.ignoreFailedRemote = form.ignoreFailedRemote;
  }
  const patch = yamlPatch.value.trim();
  if (form.type === 'mihomoConfig' && patch) {
    payload.process = [{ type: 'yaml-patch', patch }];
  }
  return payload;
};

const validateForm = () => {
  if (!ID_PATTERN.test(form.id)) return t('filesPage.fields.idHint');
  if (form.type === 'text' && form.source === 'remote' && !form.url.trim() && !form.content.trim()) {
    return t('filesPage.fields.url');
  }
  if (form.type === 'mihomoConfig' && isNamedSourceType.value && !form.sourceName) {
    return t('filesPage.fields.sourceName');
  }
  return '';
};

const saveFile = async () => {
  const invalid = validateForm();
  if (invalid) {
    showNotify({ type: 'danger', title: invalid });
    return;
  }
  saving.value = true;
  try {
    const payload = buildPayload();
    if (editingId.value) {
      await api.editFile(editingId.value, payload);
    } else {
      await api.createFile(payload);
    }
    await loadFiles();
    closeEditor();
    showNotify({ type: 'success', title: t('filesPage.notify.saved') });
  } catch (error) {
    notifyError(error);
  } finally {
    saving.value = false;
  }
};

const runPreview = async () => {
  const invalid = validateForm();
  if (invalid) {
    showNotify({ type: 'danger', title: invalid });
    return;
  }
  previewing.value = true;
  try {
    const response = await api.previewFile(buildPayload());
    previewOutput.value = String((response?.data as any)?.data?.content || '');
  } catch (error) {
    notifyError(error);
    showNotify({ type: 'danger', title: t('filesPage.notify.previewFailed', { e: error instanceof Error ? error.message : String(error) }) });
  } finally {
    previewing.value = false;
  }
};

const removeFile = (file: FileItem) => {
  Dialog({
    title: t('filesPage.delete'),
    content: `${file.displayName || file.name} (${file.id})`,
    popClass: 'auto-dialog',
    okText: t('myPage.btn.delete'),
    cancelText: t('myPage.btn.cancel'),
    closeOnClickOverlay: true,
    onOk: () => run(async () => {
      await api.deleteFile(file.id);
      await loadFiles();
      showNotify({ type: 'success', title: t('filesPage.notify.deleted') });
    }),
  });
};

const copyLink = async (file: FileItem) => run(async () => {
  const response = await api.getFileLink(file.id);
  const url = String((response?.data as any)?.data?.url || '');
  await navigator.clipboard.writeText(url);
  showNotify({ type: 'success', title: t('filesPage.notify.copied') });
});

const copyText = (value: string) => run(async () => {
  await navigator.clipboard.writeText(value);
  showNotify({ type: 'success', title: t('filesPage.notify.copied') });
});

// 请求错误已由 axios 拦截器提示，这里只提示其他异常
const notifyError = (error: unknown) => {
  if (axios.isAxiosError(error)) return;
  showNotify({ type: 'danger', title: error instanceof Error ? error.message : String(error) });
};
const run = async (task: () => Promise<unknown>) => {
  try {
    await task();
  } catch (error) {
    notifyError(error);
  }
};

onMounted(() => run(loadFiles));
</script>

<style lang="scss" scoped>
.files-page { min-height: 100%; padding: var(--safe-area-side); display: flex; flex-direction: column; gap: 10px; }
.file-card { padding: 16px; border-radius: var(--item-card-radios); background: var(--card-color); color: var(--second-text-color); }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
h2 { margin: 0 0 4px; color: var(--primary-text-color); font-size: 16px; }
p { color: var(--comment-text-color); font-size: 12px; line-height: 1.6; }
.file-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 16px; margin-top: 10px; }
.field { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.field-wide { grid-column: 1 / -1; }
.field select, .field input { width: 100%; }
.field-label { color: var(--primary-text-color); font-size: 13px; }
.field-hint { font-size: 12px; color: var(--comment-text-color); }
select, input, textarea { box-sizing: border-box; border: 1px solid var(--divider-color); border-radius: 8px; background: var(--background-color); color: var(--primary-text-color); }
select, input { min-height: 38px; padding: 0 10px; }
textarea { width: 100%; min-height: 140px; padding: 10px; resize: vertical; font-family: monospace; }
textarea.compact { min-height: 80px; }
.form-actions { grid-column: 1 / -1; display: flex; justify-content: flex-end; gap: 8px; }
.form-actions .nut-button { margin-right: 0; }
.preview-output { margin-top: 10px; min-height: 120px; }
.created-link { margin-top: 10px; padding: 12px; border: 1px solid var(--primary-color); border-radius: 10px; background: var(--background-color); }
.created-link-head { margin-bottom: 8px; }
.created-link-head strong { color: var(--primary-text-color); font-size: 14px; }
.created-link-body { display: flex; align-items: center; gap: 10px; }
.created-link-body code { flex: 1; min-width: 0; color: var(--primary-text-color); font-size: 12px; overflow-wrap: anywhere; user-select: all; }
.created-link-body .nut-button { flex-shrink: 0; margin-right: 0; }
.created-link-body svg { margin-right: 4px; }
.list-item { min-height: 54px; display: flex; align-items: center; justify-content: space-between; gap: 10px; border-top: 1px solid var(--divider-color); }
.list-item-main { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.list-item strong { color: var(--primary-text-color); font-size: 13px; overflow-wrap: anywhere; }
.list-item small, .empty { color: var(--comment-text-color); }
.badge { display: inline-block; margin-left: 6px; padding: 0 6px; border-radius: 999px; font-size: 11px; font-weight: 600; line-height: 18px; vertical-align: 1px; color: var(--primary-color); border: 1px solid var(--primary-color); }
.actions { display: flex; gap: 8px; }
@media (max-width: 520px) {
  .file-form { grid-template-columns: minmax(0, 1fr); }
  .created-link-body { flex-direction: column; align-items: stretch; }
  .list-item { align-items: flex-start; flex-direction: column; padding: 10px 0; }
}
</style>
