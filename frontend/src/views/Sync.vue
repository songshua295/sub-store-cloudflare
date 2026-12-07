<template>
  <div class="sync-list-wrapper">
    <div class="title-wrappers">
      <p class="list-title">
        <span class="list-title-text">{{ `${t('syncPage.title')}(${filteredArtifacts.length})` }}</span>
        <nut-button
          plain
          type="primary"
          size="small"
          :loading="syncingAll"
          @click="syncAll"
        >
          <font-awesome-icon v-if="!syncingAll" icon="fa-solid fa-cloud-arrow-up" />
          {{ t('syncPage.syncAll') }}
        </nut-button>
      </p>
    </div>

    <!-- 同步平台 -->
    <section class="config-card platforms-card">
      <p class="card-desc">{{ t('syncPage.platformsDesc') }}</p>
      <div class="platform-list">
        <div
          v-for="platform in platforms"
          :key="platform.id"
          class="platform-label"
          tabindex="0"
          @click="openPlatform(platform)"
          @keydown.enter="openPlatform(platform)"
        >
          <span class="platform-name">{{ platformLabel(platform) }}</span>
          <span class="platform-type">{{ platform.type === 's3' ? 'S3' : 'Gist' }}</span>
          <font-awesome-icon icon="fa-solid fa-chevron-right" class="platform-arrow" />
        </div>
        <p v-if="platforms.length === 0" class="platform-empty">{{ t('syncPage.platformsEmpty') }}</p>
      </div>
      <div class="form-actions">
        <nut-button type="primary" size="small" @click="openPlatform()">
          <font-awesome-icon icon="fa-solid fa-plus" />
          {{ t('syncPage.addPlatform') }}
        </nut-button>
      </div>
    </section>

    <!-- 有数据 -->
    <div v-if="artifacts.length > 0" class="sync-list-content">
      <div v-if="filteredArtifacts.length > 0" class="list-draggable">
        <div v-for="artifact in filteredArtifacts" :key="artifact.id" class="draggable-item">
          <div class="artifact-item-wrapper" tabindex="0" @click="openEdit(artifact)" @keydown.enter.self="openEdit(artifact)">
            <div class="artifact-icon-wrapper">
              <div class="artifact-icon">
                <font-awesome-icon icon="fa-solid fa-cloud-arrow-up" class="card-icon" />
              </div>
            </div>
            <div class="artifact-item-content">
              <div class="artifact-item-title-wrapper">
                <h3 class="artifact-item-title">
                  <span class="artifact-item-name">{{ artifact.displayName || artifact.name }}</span>
                </h3>
                <div class="artifact-item-menu">
                  <button
                    class="artifact-btn"
                    :aria-label="t('syncPage.sync')"
                    :title="t('syncPage.sync')"
                    @click.stop="syncOne(artifact)"
                  >
                    <font-awesome-icon icon="fa-solid fa-cloud-arrow-up" />
                  </button>
                  <button
                    class="artifact-btn"
                    :aria-label="t('syncPage.copyLink')"
                    :title="t('syncPage.copyLink')"
                    @click.stop="onClickCopyLink(artifact)"
                  >
                    <font-awesome-icon icon="fa-solid fa-clone" />
                  </button>
                  <button
                    class="artifact-btn"
                    :aria-label="t('syncPage.edit')"
                    :title="t('syncPage.edit')"
                    @click.stop="openEdit(artifact)"
                  >
                    <font-awesome-icon icon="fa-solid fa-pen-nib" />
                  </button>
                  <button
                    class="artifact-btn"
                    :aria-label="t('syncPage.delete')"
                    :title="t('syncPage.delete')"
                    @click.stop="onClickDelete(artifact)"
                  >
                    <font-awesome-icon icon="fa-solid fa-trash-can" />
                  </button>
                </div>
              </div>
              <div class="artifact-item-detail">
                <span>{{ artifact.id }}</span>
                <span>{{ artifactSourceText(artifact) }}</span>
                <span v-if="artifact.url">{{ artifactChannelType(artifact) === 's3' ? t('syncPage.remoteUrl') : t('syncPage.gistUrl') }}：{{ artifact.url }}</span>
                <span v-if="artifact.lastSyncError" class="sync-error">{{ artifact.lastSyncError }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
      <p v-else class="search-empty">{{ t('syncPage.empty') }}</p>
    </div>

    <!-- 空状态 -->
    <section v-if="artifacts.length === 0" class="onboarding-card onboarding-empty">
      <span class="onboarding-kicker">{{ t('syncPage.title') }}</span>
      <h3>{{ t('syncPage.desc') }}</h3>
      <p>{{ t('syncPage.empty') }}</p>
      <div class="onboarding-buttons">
        <nut-button type="primary" size="small" @click="openEdit()">
          <font-awesome-icon icon="fa-solid fa-plus" />
          {{ t('syncPage.create') }}
        </nut-button>
      </div>
    </section>
  </div>
</template>

<script lang="ts" setup>
import { Dialog } from '@nutui/nutui';
import axios from 'axios';
import { storeToRefs } from 'pinia';
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { useCloudflareApi } from '@/api/app';
import { getTargetLabel } from '@/constants/subscriptionTargets';
import { useAppNotifyStore } from '@/store/appNotify';
import { useListSearchStore } from '@/store/listSearch';
import { useMethodStore } from '@/store/methodStore';
import { useSubsStore } from '@/store/subs';

const { t } = useI18n();
const router = useRouter();
const api = useCloudflareApi();
const { showNotify } = useAppNotifyStore();
const listSearchStore = useListSearchStore();
const methodStore = useMethodStore();
const subsStore = useSubsStore();
const { artifacts, platforms } = storeToRefs(subsStore);

methodStore.registerMethod('addSync', () => {
  openEdit();
});

const syncingAll = ref(false);

const filteredArtifacts = computed(() => {
  const query = listSearchStore.normalizedQuery;
  if (!query) return artifacts.value;
  return artifacts.value.filter((artifact: any) => {
    const haystack = [artifact.id, artifact.name, artifact.displayName, artifact.source]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
});

const openEdit = (artifact?: any) => {
  const id = artifact?.id || 'UNTITLED';
  router.push(`/edit/sync/${encodeURIComponent(id)}`);
};

const openPlatform = (platform?: any) => {
  const id = platform?.id || 'UNTITLED';
  router.push(`/edit/platform/${encodeURIComponent(id)}`);
};

const platformLabel = (platform: any) => {
  return String(platform?.name || '').trim() || String(platform?.id || '');
};

const artifactChannelType = (artifact: any) => {
  if (artifact.platformId) {
    const platform = platforms.value.find((item: any) => item.id === artifact.platformId);
    if (platform) return platform.type;
  }
  return artifact.channel === 's3' ? 's3' : 'gist';
};

const artifactSourceText = (artifact: any) => {
  const sourceTypeLabel = artifact.sourceType === 'collection'
    ? t('syncPage.sourceTypes.collection')
    : artifact.sourceType === 'file'
      ? t('syncPage.sourceTypes.file')
      : t('syncPage.sourceTypes.source');
  return `${sourceTypeLabel} · ${artifact.source} → ${getTargetLabel(artifact.target || 'mihomo')} · ${artifactPlatformLabel(artifact)}`;
};

const artifactPlatformLabel = (artifact: any) => {
  if (artifact.platformId) {
    const platform = platforms.value.find((item: any) => item.id === artifact.platformId);
    if (platform) return platformLabel(platform);
    return artifact.platformId;
  }
  return artifactChannelType(artifact) === 's3' ? 'S3' : 'Gist';
};

const syncOne = async (artifact: any) => {
  try {
    const response = await api.syncArtifact(artifact.id);
    if ((response?.data as any)?.status === 'success') {
      await subsStore.fetchSubsData();
      showNotify({ type: 'success', title: t('syncPage.notify.synced', { name: artifact.displayName || artifact.name }) });
    }
  } catch (error) {
    notifyError(error, t('syncPage.notify.syncFailed'));
  }
};

const syncAll = async () => {
  syncingAll.value = true;
  try {
    const response = await api.syncAllArtifacts();
    const results = Array.isArray((response?.data as any)?.data) ? (response.data as any).data : [];
    const failedCount = results.filter((item: any) => item.status === 'failed').length;
    await subsStore.fetchSubsData();
    showNotify({
      type: failedCount > 0 ? 'danger' : 'success',
      title: failedCount > 0 ? t('syncPage.notify.syncAllPartial', { failed: failedCount }) : t('syncPage.notify.syncAllDone'),
    });
  } catch (error) {
    notifyError(error, t('syncPage.notify.syncFailed'));
  } finally {
    syncingAll.value = false;
  }
};

const onClickCopyLink = async (artifact: any) => {
  try {
    const response = await api.getArtifactLink(artifact.id);
    const data = (response?.data as any)?.data || {};
    const url = String(data.remoteUrl || data.gistUrl || data.url || '');
    await navigator.clipboard.writeText(url);
    showNotify({ type: 'success', title: t('syncPage.notify.copied') });
  } catch (error) {
    notifyError(error, t('syncPage.notify.copyFailed'));
  }
};

const onClickDelete = (artifact: any) => {
  Dialog({
    title: t('syncPage.delete'),
    content: t('syncPage.deleteContent', { name: artifact.displayName || artifact.name }),
    popClass: 'auto-dialog',
    okText: t('syncPage.delete'),
    cancelText: t('syncPage.cancel'),
    closeOnClickOverlay: true,
    onOk: async () => {
      try {
        await api.deleteArtifact(artifact.id);
        showNotify({ type: 'success', title: t('syncPage.notify.deleted') });
        await subsStore.fetchSubsData();
      } catch (error) {
        notifyError(error, t('syncPage.notify.deleteFailed'));
      }
    },
  });
};

const notifyError = (error: unknown, fallback: string) => {
  if (axios.isAxiosError(error)) {
    const message = String((error.response?.data as any)?.error?.message || fallback);
    showNotify({ type: 'danger', title: message });
    return;
  }
  showNotify({ type: 'danger', title: error instanceof Error ? error.message : String(error) });
};
</script>

<style lang="scss" scoped>
.sync-list-wrapper {
  width: 100%;
  padding-bottom: 8px;
}

.sync-list-content {
  width: calc(100% - 1.5rem);
  margin-left: auto;
  margin-right: auto;
}

.title-wrappers {
  margin-top: 0;
  padding-top: 0;
  color: var(--comment-text-color);
}

.list-title {
  -webkit-user-select: none;
  user-select: none;
  display: flex;
  justify-content: flex-start;
  align-items: center;
  gap: 12px;
  padding-left: 8px;
  font-weight: bold;
}

.platforms-card {
  width: calc(100% - 1.5rem);
  margin: 0 auto 8px;
  padding: 14px 16px;
  border-radius: var(--item-card-radios);
  background: var(--card-color);

  .card-desc {
    margin: 0 0 10px;
    font-size: 12px;
    color: var(--comment-text-color);
  }

  .platform-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .platform-label {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 11px 12px;
    border: 1px solid var(--divider-color);
    border-radius: 8px;
    background: var(--background-color);
    cursor: pointer;

    .platform-name {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 14px;
      color: var(--primary-text-color);
    }

    .platform-type {
      flex-shrink: 0;
      font-size: 12px;
      color: var(--primary-color);
    }

    .platform-arrow {
      flex-shrink: 0;
      width: 12px;
      height: 12px;
      color: var(--second-text-color);
    }
  }

  .platform-empty {
    margin: 0;
    font-size: 12px;
    color: var(--second-text-color);
  }

  .form-actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 10px;
  }
}

.draggable-item {
  margin-top: 12px;
  margin-bottom: 12px;
  border-radius: var(--item-card-radios);
  overflow: hidden;
}

.artifact-item-wrapper {
  line-height: 1.4;
  padding: 16px;
  border-radius: var(--item-card-radios);
  display: flex;
  min-width: 0;
  background: var(--card-color);
  cursor: pointer;
  overflow: hidden;

  .artifact-icon-wrapper {
    flex-shrink: 0;
    margin-right: 15px;
    display: flex;
    align-items: center;

    .artifact-icon {
      width: 56px;
      height: 56px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: color-mix(in srgb, var(--primary-color) 12%, var(--background-color));

      .card-icon {
        width: 26px;
        height: 26px;
        color: var(--primary-color);
      }
    }
  }

  > .artifact-item-content {
    z-index: 1;
    flex: 1;
    min-width: 0;
    line-height: 1.6;
    display: flex;
    flex-direction: column;

    .artifact-item-title-wrapper {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 2px;

      .artifact-item-title {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        align-items: center;
        white-space: nowrap;
        overflow: hidden;
        margin: 0;
        font-size: 16px;
        font-weight: 600;
        color: var(--primary-text-color);
      }

      .artifact-item-name {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .artifact-item-menu {
        display: flex;
        align-items: center;
        flex-shrink: 0;
      }

      .artifact-btn {
        background-color: transparent;
        border: none;
        padding: 0 8px;
        cursor: pointer;
        display: inline-flex;
        justify-content: center;
        align-items: center;

        svg {
          width: 16px;
          height: 16px;
          color: var(--comment-text-color);
        }
      }
    }

    .artifact-item-detail {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 4;
      line-clamp: 4;
      word-wrap: break-word;
      word-break: break-all;
      overflow: hidden;
      margin-top: 4px;
      font-size: 12px;
      color: var(--comment-text-color);

      span {
        display: block;
        line-height: 1.8;
      }

      .sync-error {
        color: #e2231a;
      }
    }
  }
}

.search-empty {
  margin: 24px auto 0;
  text-align: center;
  color: var(--comment-text-color);
  font-size: 13px;
}

.onboarding-card {
  box-sizing: border-box;
  border: 1px solid color-mix(in srgb, var(--primary-color) 24%, var(--divider-color));
  border-radius: var(--item-card-radios);
  background: linear-gradient(135deg, color-mix(in srgb, var(--primary-color) 8%, var(--card-color)), var(--card-color));
  color: var(--second-text-color);

  h3 {
    margin: 4px 0 6px;
    color: var(--primary-text-color);
    font-size: 18px;
  }

  p {
    margin: 0;
    color: var(--comment-text-color);
    font-size: 13px;
    line-height: 1.6;
  }
}

.onboarding-empty {
  width: min(calc(100% - 32px), 560px);
  margin: 24px auto 0;
  padding: 24px;
  text-align: center;
}

.onboarding-kicker {
  color: var(--primary-color);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: .04em;
}

.onboarding-buttons {
  display: flex;
  align-items: center;
  justify-content: center;
  margin-top: 14px;
}
</style>
