<template>
  <div class="sync-page">
    <!-- 同步平台：WebDAV / S3 账号配置 -->
    <section class="tool-card">
      <div class="section-head">
        <h3 class="section-title">{{ t('syncPage.syncPlatform.title') }}</h3>
        <p class="section-desc">{{ t('syncPage.syncPlatform.desc') }}</p>
      </div>

      <!-- 平台表单 -->
      <div v-if="platformShowForm" class="platform-form-wrapper">
        <h4 class="form-title">{{ platformEditingId ? t('syncPage.syncPlatform.editTitle') : t('syncPage.syncPlatform.formTitle') }}</h4>
        <div class="form-grid">
          <label class="field">
            <span class="field-label">{{ t('syncPage.syncPlatform.configName') }}</span>
            <input v-model.trim="platformForm.name" type="text" :placeholder="t('syncPage.syncPlatform.configName')" />
          </label>
          <label class="field">
            <span class="field-label">{{ t('syncPage.syncPlatform.platform') }}</span>
            <select v-model="platformForm.platform">
              <option value="webdav">{{ t('syncPage.syncPlatform.platformWebdav') }}</option>
              <option value="s3">{{ t('syncPage.syncPlatform.platformS3') }}</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">{{ t('syncPage.syncPlatform.url') }}</span>
            <input v-model.trim="platformForm.url" type="text" :placeholder="t('syncPage.syncPlatform.urlPlaceholder')" />
          </label>
          <label class="field">
            <span class="field-label">{{ t('syncPage.syncPlatform.username') }}</span>
            <input v-model.trim="platformForm.username" type="text" :placeholder="t('syncPage.syncPlatform.username')" />
          </label>
          <label class="field">
            <span class="field-label">{{ t('syncPage.syncPlatform.password') }}</span>
            <input v-model.trim="platformForm.password" type="password" :placeholder="t('syncPage.syncPlatform.password')" />
          </label>
        </div>
        <p v-if="platformForm.platform === 's3'" class="form-hint">{{ t('syncPage.syncPlatform.s3Hint') }}</p>
        <div class="form-actions">
          <button type="button" class="tool-btn tone-focus" :disabled="platformTesting" @click="testPlatformConnection">
            {{ platformTesting ? t('syncPage.syncPlatform.testing') : t('syncPage.syncPlatform.testConnection') }}
          </button>
          <button type="button" class="tool-btn" @click="cancelPlatformForm">{{ t('myPage.btn.cancel') }}</button>
          <nut-button type="primary" :loading="platformSaving" :disabled="platformSaving" @click="savePlatformConfig">
            {{ t('syncPage.syncPlatform.save') }}
          </nut-button>
        </div>
      </div>

      <!-- 平台列表 -->
      <div v-if="!platformShowForm" class="list-header">
        <button type="button" class="tool-btn tone-focus" @click="showPlatformForm">
          <font-awesome-icon icon="fa-solid fa-plus" aria-hidden="true" />
          <span>{{ t('syncPage.syncPlatform.addNew') }}</span>
        </button>
      </div>

      <p v-if="!platformShowForm && platformConfigs.length === 0" class="empty">{{ t('syncPage.syncPlatform.empty') }}</p>
      <div v-if="!platformShowForm && platformConfigs.length > 0" class="item-list">
        <div v-for="config in platformConfigs" :key="config.id" class="list-item">
          <div class="list-item-main">
            <strong class="item-title">
              <span>{{ config.name }}</span>
              <span class="badge" :class="config.enabled ? 'is-on' : 'is-off'">
                {{ config.platform === 'webdav' ? t('syncPage.syncPlatform.platformWebdav') : t('syncPage.syncPlatform.platformS3') }}
              </span>
            </strong>
            <small>{{ config.url }}</small>
          </div>
          <div class="actions item-actions">
            <button
              type="button"
              class="tool-btn tone-focus"
              :disabled="platformTestingId === config.id"
              @click="testSavedPlatformConfig(config)"
            >
              {{ platformTestingId === config.id ? t('syncPage.syncPlatform.testing') : t('syncPage.syncPlatform.testConnection') }}
            </button>
            <button type="button" class="tool-btn" @click="editPlatformConfig(config)">{{ t('syncPage.syncPlatform.edit') }}</button>
            <button type="button" class="tool-btn is-danger tone-focus" @click="deletePlatformConfig(config)">{{ t('syncPage.syncPlatform.delete') }}</button>
          </div>
        </div>
      </div>
    </section>

    <!-- 加载配置：选择平台 + 配置类别 + 路径，加载导入 -->
    <section class="tool-card">
      <div class="section-head">
        <h3 class="section-title">{{ t('syncPage.loadConfig.title') }}</h3>
        <p class="section-desc">{{ t('syncPage.loadConfig.desc') }}</p>
      </div>

      <div class="form-grid load-form-grid">
        <label class="field">
          <span class="field-label">{{ t('syncPage.loadConfig.selectPlatform') }}</span>
          <select v-model="loadForm.platformId" :disabled="platformConfigs.length === 0">
            <option v-if="platformConfigs.length === 0" value="">{{ t('syncPage.loadConfig.noPlatform') }}</option>
            <option v-for="config in platformConfigs" :key="config.id" :value="config.id">
              {{ config.name }}（{{ config.platform === 'webdav' ? t('syncPage.syncPlatform.platformWebdav') : t('syncPage.syncPlatform.platformS3') }}）
            </option>
          </select>
        </label>
        <label class="field">
          <span class="field-label">{{ t('syncPage.loadConfig.category') }}</span>
          <select v-model="loadForm.category">
            <option value="bettbox">{{ t('syncPage.loadConfig.categoryBettbox') }}</option>
            <option value="flclash" disabled>{{ t('syncPage.loadConfig.categoryFlclash') }} ({{ t('syncPage.loadConfig.comingSoon') }})</option>
            <option value="v2rayng" disabled>{{ t('syncPage.loadConfig.categoryV2rayng') }} ({{ t('syncPage.loadConfig.comingSoon') }})</option>
          </select>
        </label>
        <label class="field">
          <span class="field-label">{{ t('syncPage.loadConfig.path') }}</span>
          <input v-model.trim="loadForm.path" type="text" :placeholder="t('syncPage.loadConfig.pathPlaceholder')" />
        </label>
      </div>
      <div class="form-actions load-actions">
        <nut-button
          type="primary"
          :loading="loadRunning"
          :disabled="loadRunning || !loadForm.platformId"
          @click="runLoad"
        >
          {{ loadRunning ? t('syncPage.loadConfig.loading') : t('syncPage.loadConfig.load') }}
        </nut-button>
      </div>

      <!-- 加载结果 -->
      <div v-if="loadResult" class="load-result">
        <div class="load-result-head">
          <strong>{{ t('syncPage.loadConfig.loadResultTitle') }}</strong>
          <button type="button" class="tool-btn tone-focus" @click="loadResult = null">✕</button>
        </div>
        <p class="load-summary">
          {{ t('syncPage.loadConfig.loadSuccess', {
            created: loadResult.created.length,
            updated: loadResult.updated.length,
            skipped: loadResult.skipped.length,
          }) }}
        </p>
        <p class="load-backup">
          {{ t('syncPage.loadConfig.loadResultBackup', { name: loadResult.backup, total: loadResult.total }) }}
        </p>
        <p class="load-tag-hint">{{ t('syncPage.loadConfig.loadResultTag', { tag: loadResult.tag }) }}</p>
        <div v-if="loadResult.skipped.length > 0" class="load-skipped">
          <strong>{{ t('syncPage.loadConfig.loadResultSkipped') }}</strong>
          <div v-for="item in loadResult.skipped" :key="item.id" class="load-skipped-row">
            <code>{{ item.id }}</code>
            <span>{{ item.reason }}</span>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script lang="ts" setup>
import { Dialog } from '@nutui/nutui';
import axios from 'axios';
import { onMounted, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useCloudflareApi } from '@/api/app';
import { useAppNotifyStore } from '@/store/appNotify';
import { useSubsStore } from '@/store/subs';

type SyncConfig = {
  id: string;
  name: string;
  platform: string;
  category: string;
  url: string;
  path: string;
  username: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
};

type LoadResult = {
  backup: string;
  mode: string;
  bytes: number;
  total: number;
  tag: string;
  created: string[];
  updated: string[];
  skipped: Array<{ id: string; reason: string }>;
};

const DEFAULT_WEBDAV_URL = 'https://dav.jianguoyun.com/dav/';
const DEFAULT_PATHS: Record<string, string> = {
  bettbox: 'Bettbox',
  flclash: 'FlClash',
  v2rayng: 'V2RayNG',
};
const defaultPathFor = (category: string) => DEFAULT_PATHS[category] || '';

const { t } = useI18n();
const api = useCloudflareApi();
const { showNotify } = useAppNotifyStore();

// --- 同步平台（WebDAV / S3 账号） ---
const platformConfigs = ref<SyncConfig[]>([]);
const platformShowForm = ref(false);
const platformEditingId = ref<string | null>(null);
const platformTesting = ref(false);
const platformTestingId = ref<string | null>(null);
const platformSaving = ref(false);
const platformForm = reactive({
  name: '',
  platform: 'webdav',
  url: DEFAULT_WEBDAV_URL,
  username: '',
  password: '',
});

const resetPlatformForm = () => {
  platformForm.name = '';
  platformForm.platform = 'webdav';
  platformForm.url = DEFAULT_WEBDAV_URL;
  platformForm.username = '';
  platformForm.password = '';
  platformEditingId.value = null;
};

const showPlatformForm = () => {
  resetPlatformForm();
  platformShowForm.value = true;
};

const cancelPlatformForm = () => {
  platformShowForm.value = false;
  resetPlatformForm();
};

const editPlatformConfig = async (config: SyncConfig) => {
  try {
    const response = await api.getCloudSyncConfig(config.id);
    const data = (response?.data as any)?.data;
    if (data) {
      platformForm.name = data.name || '';
      platformForm.platform = data.platform || 'webdav';
      platformForm.url = data.url || '';
      platformForm.username = data.username || '';
      platformForm.password = data.password || '';
      platformEditingId.value = config.id;
      platformShowForm.value = true;
    }
  } catch (error) {
    notifyError(error);
  }
};

const testPlatformConnection = async () => {
  if (platformTesting.value) return;
  platformTesting.value = true;
  try {
    const response = await api.testCloudSyncConnection({
      platform: platformForm.platform,
      url: platformForm.url,
      path: '',
      username: platformForm.username,
      password: platformForm.password,
    });
    const data = (response?.data as any)?.data;
    if (data?.ok) {
      showNotify({ type: 'success', title: t('syncPage.syncPlatform.testSuccess'), content: data?.message || '' });
    } else {
      showNotify({ type: 'danger', title: t('syncPage.syncPlatform.testFailed', { message: data?.message || 'Unknown error' }) });
    }
  } catch (error) {
    notifyError(error);
  } finally {
    platformTesting.value = false;
  }
};

const testSavedPlatformConfig = async (config: SyncConfig) => {
  if (platformTestingId.value) return;
  platformTestingId.value = config.id;
  try {
    const response = await api.testCloudSyncConnectionById(config.id);
    const data = (response?.data as any)?.data;
    if (data?.ok) {
      showNotify({ type: 'success', title: t('syncPage.syncPlatform.testSuccess'), content: data?.message || '' });
    } else {
      showNotify({ type: 'danger', title: t('syncPage.syncPlatform.testFailed', { message: data?.message || 'Unknown error' }) });
    }
  } catch (error) {
    notifyError(error);
  } finally {
    platformTestingId.value = null;
  }
};

const savePlatformConfig = async () => {
  if (platformSaving.value) return;
  if (!platformForm.name.trim()) {
    showNotify({ type: 'danger', title: t('syncPage.syncPlatform.nameRequired') });
    return;
  }
  if (!platformForm.url.trim()) {
    showNotify({ type: 'danger', title: t('syncPage.syncPlatform.urlRequired') });
    return;
  }
  if (!platformForm.username.trim()) {
    showNotify({ type: 'danger', title: t('syncPage.syncPlatform.usernameRequired') });
    return;
  }
  if (!platformForm.password) {
    showNotify({ type: 'danger', title: t('syncPage.syncPlatform.passwordRequired') });
    return;
  }
  platformSaving.value = true;
  try {
    const payload = {
      name: platformForm.name,
      platform: platformForm.platform,
      // 平台层不再绑定类别；类别在下方「加载配置」时选择
      category: platformConfigs.value.find(item => item.id === platformEditingId.value)?.category || 'bettbox',
      url: platformForm.url,
      path: '',
      username: platformForm.username,
      password: platformForm.password,
    };
    if (platformEditingId.value) {
      await api.updateCloudSyncConfig(platformEditingId.value, payload);
    } else {
      await api.createCloudSyncConfig(payload);
    }
    await loadPlatformConfigs();
    platformShowForm.value = false;
    resetPlatformForm();
    showNotify({ type: 'success', title: t('syncPage.syncPlatform.save') });
  } catch (error) {
    notifyError(error);
  } finally {
    platformSaving.value = false;
  }
};

const deletePlatformConfig = (config: SyncConfig) => {
  Dialog({
    title: t('syncPage.syncPlatform.delete'),
    content: `${config.name}?`,
    popClass: 'auto-dialog',
    okText: t('syncPage.syncPlatform.delete'),
    cancelText: t('myPage.btn.cancel'),
    closeOnClickOverlay: true,
    onOk: () => run(async () => {
      await api.deleteCloudSyncConfig(config.id);
      await loadPlatformConfigs();
    }),
  });
};

const loadPlatformConfigs = async () => {
  const response = await api.getCloudSyncConfigs();
  const data = (response?.data as any)?.data;
  platformConfigs.value = Array.isArray(data) ? data : [];
};

// --- 加载配置（平台 + 类别 + 路径） ---
const loadForm = reactive({
  platformId: '',
  category: 'bettbox',
  path: DEFAULT_PATHS.bettbox,
});
const loadRunning = ref(false);
const loadResult = ref<LoadResult | null>(null);

watch(() => loadForm.category, (category, previous) => {
  const previousDefault = defaultPathFor(previous);
  if (!loadForm.path || loadForm.path === previousDefault) {
    loadForm.path = defaultPathFor(category);
  }
});

// 平台列表变化后保证选中项有效；未选过时默认第一个
watch(platformConfigs, (configs) => {
  if (!configs.some(item => item.id === loadForm.platformId)) {
    loadForm.platformId = configs[0]?.id || '';
  }
}, { immediate: true });

const runLoad = async () => {
  if (loadRunning.value || !loadForm.platformId) return;
  loadRunning.value = true;
  try {
    const response = await api.loadCloudSyncConfig(loadForm.platformId, {
      category: loadForm.category,
      path: loadForm.path || defaultPathFor(loadForm.category),
    });
    const data = (response?.data as any)?.data;
    if (data) {
      loadResult.value = {
        backup: String(data.backup || ''),
        mode: String(data.mode || ''),
        bytes: Number(data.bytes || 0),
        total: Number(data.total || 0),
        tag: loadForm.category,
        created: Array.isArray(data.created) ? data.created : [],
        updated: Array.isArray(data.updated) ? data.updated : [],
        skipped: Array.isArray(data.skipped) ? data.skipped : [],
      };
      // 加载会直接写入 sources，刷新订阅列表。
      await useSubsStore().fetchSubsData();
      showNotify({
        type: 'success',
        title: t('syncPage.loadConfig.loadSuccess', {
          created: loadResult.value.created.length,
          updated: loadResult.value.updated.length,
          skipped: loadResult.value.skipped.length,
        }),
      });
    }
  } catch (error) {
    notifyError(error);
  } finally {
    loadRunning.value = false;
  }
};

// 请求错误已由 axios 拦截器提示，这里只提示其他异常
const notifyError = (error: unknown) => {
  if (axios.isAxiosError(error)) return;
  showNotify({ type: 'danger', title: t('toolsPage.notify.failed', { e: error instanceof Error ? error.message : String(error) }) });
};
const run = async (task: () => Promise<unknown>) => {
  try {
    await task();
  } catch (error) {
    notifyError(error);
  }
};

onMounted(() => run(loadPlatformConfigs));
</script>

<style lang="scss" scoped>
.sync-page {
  min-height: 100%;
  padding: var(--safe-area-side);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.tool-card {
  padding: 18px;
  border: 1px solid var(--tone-border);
  border-radius: var(--tone-radius-lg);
  background: var(--tone-bg-surface);
  color: var(--tone-ink-secondary);
}

.section-head {
  margin-bottom: 14px;
}

.section-title {
  margin: 0 0 4px;
  font-size: var(--tone-text-caption);
  font-weight: 600;
  color: var(--tone-ink);
}

.section-desc {
  margin: 0;
  font-size: var(--tone-text-xs);
  color: var(--tone-ink-muted);
}

select,
input {
  box-sizing: border-box;
  border: 1px solid var(--tone-border-control);
  border-radius: var(--tone-radius-md);
  background: var(--tone-bg-surface);
  color: var(--tone-ink);
  font-size: var(--tone-text-caption);
  box-shadow: var(--tone-input-trough);

  &:focus-visible {
    outline: none;
    border-color: var(--tone-primary);
    box-shadow: var(--tone-shadow-focus);
  }
}

select,
input {
  min-height: 36px;
  padding: 0 10px;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px 16px;
  margin-bottom: 12px;
  text-align: left;
}

.load-form-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}

.field {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  text-align: left;
}

.field select,
.field input {
  width: 100%;
}

.field-label {
  color: var(--tone-ink-secondary);
  font-size: var(--tone-text-sm);
  font-weight: 500;
  text-align: left;
}

.form-title {
  margin: 0 0 12px;
  font-size: var(--tone-text-sm);
  font-weight: 600;
  color: var(--tone-ink);
}

.form-hint {
  margin: -4px 0 12px;
  color: var(--tone-ink-muted);
  font-size: var(--tone-text-xs);
  text-align: left;
}

.form-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: flex-end;
}

.form-actions .nut-button {
  margin-right: 0;
}

.platform-form-wrapper {
  margin-bottom: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--tone-border);
}

.list-header {
  margin-bottom: 12px;
}

.item-list {
  display: flex;
  flex-direction: column;
}

.list-item {
  min-height: 54px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-top: 1px solid var(--tone-border);
  padding: 10px 0;

  &:first-child {
    border-top: 0;
    padding-top: 4px;
  }
}

.list-item-main {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.item-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  color: var(--tone-ink);
  font-size: var(--tone-text-sm);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.list-item small,
.empty {
  margin: 0;
  color: var(--tone-ink-muted);
  font-size: var(--tone-text-xs);
  font-variant-numeric: tabular-nums;
}

.empty {
  padding: 12px 0 4px;
}

.badge {
  display: inline-block;
  padding: 1px 8px;
  border-radius: var(--tone-radius-pill);
  font-size: var(--tone-text-xs);
  font-weight: 500;
  line-height: 18px;
  vertical-align: 1px;
}

.badge.is-on {
  color: var(--tone-ink);
  background: var(--tone-bg-subtle);
  border: 1px solid var(--tone-border-control);
}

.badge.is-off {
  color: var(--tone-ink-muted);
  border: 1px solid var(--tone-border);
}

.actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.item-actions {
  flex-shrink: 0;
}

.load-actions {
  margin-top: 2px;
}

.tool-btn {
  min-height: 32px;
  padding: 0 12px;
  border: 1px solid var(--tone-border-control);
  border-radius: var(--tone-radius-md);
  background: var(--tone-bg-surface);
  color: var(--tone-ink-secondary);
  font-size: var(--tone-text-xs);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color var(--tone-dur-control) var(--tone-ease-out),
    border-color var(--tone-dur-control) var(--tone-ease-out),
    color var(--tone-dur-control) var(--tone-ease-out);

  svg {
    width: 13px;
    height: 13px;
  }

  &:hover {
    background: var(--tone-bg-subtle);
    color: var(--tone-ink);
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--tone-shadow-focus);
  }

  &.is-danger {
    color: var(--tone-danger-ink, var(--tone-danger));
    border-color: var(--tone-danger-border, var(--tone-border-control));

    &:hover {
      background: var(--tone-danger-soft);
      border-color: var(--tone-danger-border);
      color: var(--tone-danger-ink, var(--tone-danger));
    }
  }
}

.load-result {
  margin-top: 16px;
  padding: 14px;
  border: 1px solid var(--tone-border);
  border-radius: var(--tone-radius-md);
  background: var(--tone-bg-subtle);
  text-align: left;
}

.load-result-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.load-result-head strong {
  color: var(--tone-ink);
  font-size: var(--tone-text-caption);
  font-weight: 600;
}

.load-summary {
  margin: 0 0 4px;
  color: var(--tone-ink);
  font-size: var(--tone-text-sm);
}

.load-backup {
  margin: 0;
  color: var(--tone-ink-muted);
  font-size: var(--tone-text-xs);
}

.load-tag-hint {
  margin: 8px 0 0;
  color: var(--tone-ink-secondary);
  font-size: var(--tone-text-xs);
}

.load-skipped {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.load-skipped > strong {
  color: var(--tone-ink-muted);
  font-size: var(--tone-text-xs);
  font-weight: 600;
}

.load-skipped-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--tone-text-xs);
  color: var(--tone-ink-muted);
}

.load-skipped-row code {
  color: var(--tone-ink);
  font-family: var(--tone-font-mono);
  user-select: all;
}

@media (max-width: 767px) {
  select,
  input {
    min-height: 44px;
  }

  .tool-btn {
    min-height: 44px;
    padding: 0 14px;
  }

  .form-actions :deep(.nut-button) {
    min-height: 44px;
  }
}

@media (max-width: 780px) {
  .load-form-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 520px) {
  .form-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .form-actions {
    flex-direction: column;
    align-items: stretch;
  }

  .list-item {
    align-items: flex-start;
    flex-direction: column;
    padding: 12px 0;
  }

  .list-item .actions {
    width: 100%;
    justify-content: flex-end;
  }
}
</style>
