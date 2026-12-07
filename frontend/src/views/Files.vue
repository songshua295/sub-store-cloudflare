<template>
  <div class="files-list-wrapper">
    <!-- 新建文件弹窗 -->
    <nut-popup
      v-model:visible="addFileBtnIsVisible"
      pop-class="add-file-popup"
      position="bottom"
      :style="{
        height: 'calc(160px + env(safe-area-inset-bottom))',
        padding: '20px 12px 0 12px',
      }"
      close-icon="close-little"
      z-index="11000"
      closeable
      round
    >
      <div class="title-btn">
        <p class="add-file-panel-title">{{ t('filesPage.create') }}</p>
      </div>
      <ul class="add-file-panel-list">
        <li>
          <router-link :to="{ path: '/edit/files/UNTITLED', query: { type: 'text' } }" class="router-link">
            <svg-icon name="file" class="add-panel-icon" />
            <span>{{ t('filesPage.fields.typeText') }}</span>
          </router-link>
        </li>
        <li>
          <router-link :to="{ path: '/edit/files/UNTITLED', query: { type: 'mihomoConfig' } }" class="router-link">
            <svg-icon name="json" class="add-panel-icon" />
            <span>{{ t('filesPage.fields.typeMihomo') }}</span>
          </router-link>
        </li>
      </ul>
    </nut-popup>

    <!-- 有数据 -->
    <div v-if="files.length > 0" class="files-list-content">
      <div class="title-wrappers">
        <p class="list-title">
          <span class="list-title-text">{{ `${t('filesPage.title')}(${filteredFiles.length})` }}</span>
        </p>
      </div>
      <template v-if="!listSearchStore.hasQuery">
      <draggable
        class="list-draggable"
        v-model="files"
        item-key="id"
        :scroll-sensitivity="200"
        :force-fallback="true"
        :scroll-speed="8"
        :scroll="true"
        v-bind="{
          animation: 200,
          disabled: false,
          delay: 200,
          chosenClass: 'chosensub',
          handle: 'div',
        }"
        @change="changeSort"
        @start="handleDragStart"
        @end="handleDragEnd"
      >
        <template #item="{ element }">
          <div :key="element.id" class="draggable-item">
            <div
              class="file-item-wrapper"
              tabindex="0"
              @click="openEdit(element)"
              @keydown.enter.self="openEdit(element)"
            >
              <div class="file-img-wrappers">
                <div class="file-icon">
                  <img
                    v-if="element.icon && !iconFailedSet.has(element.id)"
                    :src="element.icon"
                    class="card-icon-img"
                    @error="iconFailedSet.add(element.id)"
                  />
                  <svg-icon v-else :name="element.type === 'mihomoConfig' ? 'json' : 'file'" class="card-icon" />
                </div>
              </div>
              <div class="file-item-content">
                <div class="file-item-title-wrapper">
                  <h3 class="file-item-title" :title="element.displayName || element.name">
                    <span class="file-item-name">{{ element.displayName || element.name }}</span>
                  </h3>
                  <div class="file-item-menu">
                    <button
                      class="compare-sub-link"
                      :aria-label="t('filesPage.copyLink')"
                      :title="t('filesPage.copyLink')"
                      @click.stop="onClickCopyLink(element)"
                    >
                      <font-awesome-icon icon="fa-solid fa-clone" />
                    </button>
                    <button
                      class="copy-sub-link"
                      :aria-label="t('filesPage.edit')"
                      :title="t('filesPage.edit')"
                      @click.stop="openEdit(element)"
                    >
                      <font-awesome-icon icon="fa-solid fa-pen-nib" />
                    </button>
                    <button
                      class="refresh-sub-flow"
                      :aria-label="t('filesPage.delete')"
                      :title="t('filesPage.delete')"
                      @click.stop="onClickDelete(element)"
                    >
                      <font-awesome-icon icon="fa-solid fa-trash-can" />
                    </button>
                  </div>
                </div>
                <div class="file-item-tag-row" v-if="element.tag?.length">
                  <span v-for="tag in element.tag" :key="tag" class="file-item-tag">{{ tag }}</span>
                </div>
                <div class="file-item-detail">
                  <span>{{ element.id }}</span>
                  <span>{{ fileSourceText(element) }}</span>
                  <span v-if="element.remark">{{ element.remark }}</span>
                </div>
              </div>
            </div>
          </div>
        </template>
      </draggable>
      </template>
      <div v-else class="list-draggable">
        <div v-for="file in filteredFiles" :key="file.id" class="draggable-item">
          <div
            class="file-item-wrapper"
            tabindex="0"
            @click="openEdit(file)"
            @keydown.enter.self="openEdit(file)"
          >
            <div class="file-img-wrappers">
              <div class="file-icon">
                <img
                  v-if="file.icon && !iconFailedSet.has(file.id)"
                  :src="file.icon"
                  class="card-icon-img"
                  @error="iconFailedSet.add(file.id)"
                />
                <svg-icon v-else :name="file.type === 'mihomoConfig' ? 'json' : 'file'" class="card-icon" />
              </div>
            </div>
            <div class="file-item-content">
              <div class="file-item-title-wrapper">
                <h3 class="file-item-title" :title="file.displayName || file.name">
                  <span class="file-item-name">{{ file.displayName || file.name }}</span>
                </h3>
                <div class="file-item-menu">
                  <button
                    class="compare-sub-link"
                    :aria-label="t('filesPage.copyLink')"
                    :title="t('filesPage.copyLink')"
                    @click.stop="onClickCopyLink(file)"
                  >
                    <font-awesome-icon icon="fa-solid fa-clone" />
                  </button>
                  <button
                    class="copy-sub-link"
                    :aria-label="t('filesPage.edit')"
                    :title="t('filesPage.edit')"
                    @click.stop="openEdit(file)"
                  >
                    <font-awesome-icon icon="fa-solid fa-pen-nib" />
                  </button>
                  <button
                    class="refresh-sub-flow"
                    :aria-label="t('filesPage.delete')"
                    :title="t('filesPage.delete')"
                    @click.stop="onClickDelete(file)"
                  >
                    <font-awesome-icon icon="fa-solid fa-trash-can" />
                  </button>
                </div>
              </div>
              <div class="file-item-tag-row" v-if="file.tag?.length">
                <span v-for="tag in file.tag" :key="tag" class="file-item-tag">{{ tag }}</span>
              </div>
              <div class="file-item-detail">
                <span>{{ file.id }}</span>
                <span>{{ fileSourceText(file) }}</span>
                <span v-if="file.remark">{{ file.remark }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 空状态 -->
    <p v-if="files.length > 0 && filteredFiles.length === 0 && listSearchStore.hasQuery" class="search-empty">
      {{ t('filesPage.empty') }}
    </p>
    <section v-else-if="filteredFiles.length === 0" class="onboarding-card onboarding-empty">
      <span class="onboarding-kicker">{{ t('filesPage.title') }}</span>
      <h3>{{ t('filesPage.desc') }}</h3>
      <p>{{ t('filesPage.empty') }}</p>
      <div class="onboarding-buttons">
        <router-link :to="{ path: '/edit/files/UNTITLED', query: { type: 'text' } }" class="onboarding-action">
          <nut-button type="primary" size="small">{{ t('filesPage.fields.typeText') }}</nut-button>
        </router-link>
        <router-link :to="{ path: '/edit/files/UNTITLED', query: { type: 'mihomoConfig' } }" class="onboarding-action">
          <nut-button plain type="primary" size="small">{{ t('filesPage.fields.typeMihomo') }}</nut-button>
        </router-link>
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
import draggable from 'vuedraggable';
import { useCloudflareApi } from '@/api/app';
import request from '@/api';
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
const { files } = storeToRefs(subsStore);

const addFileBtnIsVisible = ref(false);
const iconFailedSet = ref(new Set<string>());
methodStore.registerMethod('addFile', () => {
  addFileBtnIsVisible.value = true;
});

const filteredFiles = computed(() => {
  const query = listSearchStore.normalizedQuery;
  if (!query) return files.value;
  return files.value.filter((file: any) => {
    const haystack = [file.id, file.name, file.displayName, file.remark, ...(Array.isArray(file.tag) ? file.tag : [])]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(query);
  });
});

const sortFailed = ref(false);
let dragData: typeof files.value | null = null;

// 订阅 store 里 name 是资源 ID，displayName 是展示名
const openEdit = (file: any) => {
  router.push(`/edit/files/${encodeURIComponent(file.id)}`);
};

const fileSourceText = (file: any) => {
  if (file.type === 'mihomoConfig') {
    if (['subscription', 'collection'].includes(file.sourceType)) {
      const key = file.sourceType === 'collection' ? 'sourceTypeCollection' : 'sourceTypeSubscription';
      return `${t(`filesPage.fields.${key}`)} · ${file.sourceName}`;
    }
    if (file.sourceType === 'remote') {
      return `${t('filesPage.fields.sourceTypeRemote')}${file.mode === 'proxy' ? ` · ${t('filesPage.fields.modeProxy')}` : ''}`;
    }
    if (file.sourceType === 'local') return t('filesPage.fields.sourceTypeLocal');
    return t('filesPage.fields.sourceTypeNone');
  }
  if (file.source === 'remote') {
    if (file.mergeSources === 'localFirst') return t('filesPage.fields.mergeLocalFirst');
    if (file.mergeSources === 'remoteFirst') return t('filesPage.fields.mergeRemoteFirst');
    return t('filesPage.fields.sourceRemote');
  }
  return t('filesPage.fields.sourceLocal');
};

const onClickCopyLink = async (file: any) => {
  try {
    const response = await api.getFileLink(file.id);
    const url = String((response?.data as any)?.data?.url || '');
    await navigator.clipboard.writeText(url);
    showNotify({ type: 'success', title: t('filesPage.notify.copied') });
  } catch (error) {
    notifyError(error);
  }
};

const onClickDelete = (file: any) => {
  Dialog({
    title: t('filesPage.delete'),
    content: t('filesPage.deleteContent', { name: file.displayName || file.name }),
    popClass: 'auto-dialog',
    okText: t('filesPage.delete'),
    cancelText: t('filesPage.cancel'),
    closeOnClickOverlay: true,
    onOk: async () => {
      try {
        await api.deleteFile(file.id);
        showNotify({ type: 'success', title: t('filesPage.notify.deleted') });
        await subsStore.fetchSubsData();
      } catch (error) {
        notifyError(error);
      }
    },
  });
};

const changeSort = async () => {
  try {
    const idList = files.value.map((item: any) => item.id);
    const response = await request({
      url: '/api/sort/files',
      method: 'post',
      data: idList,
    });
    if (response?.data?.status !== 'success') {
      sortFailed.value = true;
    }
  } catch {
    sortFailed.value = true;
  }
};

const handleDragStart = () => {
  dragData = JSON.parse(JSON.stringify(files.value));
};

const handleDragEnd = () => {
  if (sortFailed.value && dragData) {
    files.value = dragData;
  }
  dragData = null;
  sortFailed.value = false;
};

// 请求错误已由 axios 拦截器提示，这里只提示其他异常
const notifyError = (error: unknown) => {
  if (axios.isAxiosError(error)) return;
  showNotify({ type: 'danger', title: error instanceof Error ? error.message : String(error) });
};
</script>

<style lang="scss" scoped>
.files-list-wrapper {
  width: 100%;
  padding-bottom: 8px;
}

.files-list-content {
  width: calc(100% - 1.5rem);
  margin-left: auto;
  margin-right: auto;
}

.search-empty {
  margin: 24px auto 0;
  text-align: center;
  color: var(--comment-text-color);
  font-size: 13px;
}

.list-title {
  -webkit-user-select: none;
  user-select: none;
  display: flex;
  justify-content: flex-start;
  align-items: center;
  cursor: pointer;
  padding-left: 8px;
  font-weight: bold;
  .list-title-text {
    margin-right: 6px;
  }
}

.title-wrappers {
  margin-top: 0;
  padding-top: 0;
  color: var(--comment-text-color);
}

.draggable-item {
  margin-top: 12px;
  margin-bottom: 12px;
  border-radius: var(--item-card-radios);
  overflow: hidden;
}

.chosensub {
  box-shadow: 0 0 10px var(--primary-color);
  border-radius: var(--item-card-radios);
  overflow: hidden;
}

.file-item-wrapper {
  line-height: 1.4;
  margin-left: auto;
  margin-right: auto;
  padding: 16px;
  border-radius: var(--item-card-radios);
  display: flex;
  min-width: 0;
  background: var(--card-color);
  cursor: pointer;
  position: relative;
  overflow: hidden;

  .file-img-wrappers {
    flex-shrink: 0;
    margin-right: 15px;
    display: flex;
    align-items: center;

    .file-icon {
      width: 56px;
      height: 56px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      background: color-mix(in srgb, var(--primary-color) 12%, var(--background-color));

      .card-icon {
        width: 30px;
        height: 30px;
      }

      .card-icon-img {
        width: 34px;
        height: 34px;
        object-fit: contain;
      }
    }
  }

  > .file-item-content {
    z-index: 1;
    flex: 1;
    min-width: 0;
    line-height: 1.6;
    display: flex;
    flex-direction: column;

    .file-item-title-wrapper {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 2px;

      .file-item-title {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        align-items: center;
        gap: 3px;
        white-space: nowrap;
        overflow: hidden;
        margin: 0;
        font-size: 16px;
        font-weight: 600;
        color: var(--primary-text-color);
        vertical-align: middle;
      }
      .file-item-name {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .file-item-menu {
        position: relative;
        top: 0;
        padding: 4px 0;
        border-radius: var(--item-card-radios);
        display: flex;
        align-items: center;
        flex-shrink: 0;
      }
      .compare-sub-link,
      .copy-sub-link,
      .refresh-sub-flow {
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

      button {
        white-space: nowrap;
      }

      div {
        display: flex;
        align-items: center;
      }
    }

    .file-item-tag-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 4px;

      .file-item-tag {
        font-size: 11px;
        line-height: 1;
        padding: 4px 8px;
        border-radius: 6px;
        color: var(--primary-color);
        background: color-mix(in srgb, var(--primary-color) 10%, var(--background-color));
      }
    }

    .file-item-detail {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 3;
      line-clamp: 3;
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
    }
  }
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
  gap: 16px;
  margin-top: 14px;

  a:not(.onboarding-action) {
    color: var(--primary-color);
    font-size: 13px;
  }
}

.onboarding-action {
  display: inline-flex;
}

.add-file-popup {
  background-color: var(--popup-color);
  .title-btn {
    display: flex;
    justify-content: center;
    align-items: center;
    margin-bottom: 12px;
  }
  .add-file-panel-title {
    width: auto;
    text-align: center;
    font-size: 16px;
    color: var(--second-text-color);
  }

  .add-file-panel-list {
    padding: 16px 0;
    font-size: 16px;
    font-weight: bold;
    display: flex;
    width: 100%;
    color: var(--second-text-color);

    > li {
      width: 50%;
      display: flex;
      justify-content: center;

      .router-link {
        width: 100%;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: space-between;

        > svg {
          width: 44px;
          height: 44px;
          color: var(--primary-color);
          margin-bottom: 12px;
        }
      }
    }
  }
}
</style>
