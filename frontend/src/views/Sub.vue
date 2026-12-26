<template>
  <div
    class="sub-page-root"
    @touchstart="onTouchStart"
    @touchmove="onTouchMove"
    @touchend="onTouchEnd"
  >
    <!-- 娣诲姞璁㈤槄寮瑰眰锛堝師鐢?Tone 妯℃€侊紝閬垮厤鍥哄畾 setTimeout 鎴柇骞剁‘淇濈劍鐐圭鐞嗭級 -->
    <Teleport to="body">
      <div
        v-if="addSubMounted"
        ref="addModalBackdropRef"
        class="add-sub-backdrop"
        :data-state="addSubOpen ? 'open' : 'closed'"
        @click="closeAddSubModal"
      >
        <div
          ref="addModalPanelRef"
          class="add-sub-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-sub-modal-title"
          tabindex="-1"
          :data-state="addSubOpen ? 'open' : 'closed'"
          @click.stop
          @keydown="onAddModalKeydown"
        >
          <div class="add-sub-header">
            <h2 id="add-sub-modal-title" class="add-sub-title">{{ $t('subPage.addSubTitle') }}</h2>
            <button
              type="button"
              class="add-sub-close tone-focus"
              :aria-label="t('specificWord.close')"
              :title="t('specificWord.close')"
              @click="closeAddSubModal"
            >
              <font-awesome-icon icon="fa-solid fa-xmark" aria-hidden="true" />
            </button>
          </div>

          <ul class="add-sub-options">
            <li>
              <router-link
                to="/edit/subs/UNTITLED"
                class="add-sub-option tone-focus"
                @click="onSelectAddRoute"
              >
                <svg
                  class="add-sub-option-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                </svg>
                <span class="add-sub-option-label">{{ $t('specificWord.singleSub') }}</span>
                <font-awesome-icon
                  class="add-sub-option-arrow"
                  icon="fa-solid fa-angle-right"
                  aria-hidden="true"
                />
              </router-link>
            </li>
            <li>
              <router-link
                to="/edit/collections/UNTITLED"
                class="add-sub-option tone-focus"
                @click="onSelectAddRoute"
              >
                <svg
                  class="add-sub-option-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <polygon points="12 2 2 7 12 12 22 7 12 2" />
                  <polyline points="2 12 12 17 22 12" />
                  <polyline points="2 17 12 22 22 17" />
                </svg>
                <span class="add-sub-option-label">{{ $t('specificWord.collectionSub') }}</span>
                <font-awesome-icon
                  class="add-sub-option-arrow"
                  icon="fa-solid fa-angle-right"
                  aria-hidden="true"
                />
              </router-link>
            </li>
          </ul>

          <div class="add-sub-footer">
            <input
              ref="fileInput"
              type="file"
              accept="application/json,text/json,.json"
              class="sr-only-input"
              @change="fileChange"
            />
            <button
              type="button"
              class="add-sub-import-btn tone-focus"
              :disabled="restoreIsLoading"
              @click="upload"
            >
              <font-awesome-icon icon="fa-solid fa-file-import" aria-hidden="true" />
              <span>{{ $t('subPage.import.tipsTitle') }}</span>
            </button>
            <button
              type="button"
              class="add-sub-tips-btn tone-focus"
              :aria-label="t('subPage.import.tipsTitle')"
              :title="t('subPage.import.tipsTitle')"
              @click="importTips"
            >
              <font-awesome-icon icon="fa-solid fa-circle-question" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 娴姩鎸夐挳 -->
    <Teleport to="body">
      <div v-if="hasSubs || hasCollections" class="drag-btn-wrapper">
        <nut-drag
          :attract="true"
          :boundary="{
            top: 56 + 8,
            left: 16,
            bottom: 48 + 12 + 8,
            right: 16,
          }"
          :style="{
            cursor: 'pointer',
            left: '15px',
            bottom: `calc(${
              48 + 36 +
              (!isMobile() ? (appearanceSetting.isSimpleMode ? 44 : 48) : 0)
            }px + env(safe-area-inset-bottom))`,
          }"
        >
          <!-- 鍒锋柊 -->
          <button
            v-if="appearanceSetting.showFloatingRefreshButton"
            type="button"
            class="drag-btn refresh tone-focus"
            :aria-label="t('navBar.actions.refresh')"
            @click="refresh"
          >
            <font-awesome-icon icon="fa-solid fa-arrow-rotate-right" aria-hidden="true" />
          </button>

          <!-- 鍔犲彿 -->
          <button
            v-if="appearanceSetting.showFloatingAddButton"
            type="button"
            class="drag-btn tone-focus"
            :aria-label="t('navBar.actions.add')"
            @touchmove="onTa"
            @touchend="enTa"
            @click="addSub"
          >
            <font-awesome-icon icon="fa-solid fa-plus" aria-hidden="true" />
          </button>
        </nut-drag>
      </div>
    </Teleport>

    <!-- 澶氶€夋ā寮忓簳閮ㄦ搷浣滄潯 -->
    <Teleport to="body">
      <Transition name="selection-bar">
        <div v-if="selectionMode" class="selection-bar-wrapper">
          <div class="selection-bar tone-glass-bar">
            <button
              type="button"
              class="selection-bar-btn tone-focus"
              @click="toggleSelectAll"
            >
              <font-awesome-icon
                :icon="allVisibleSelected ? 'fa-solid fa-square-check' : 'fa-solid fa-square'"
                aria-hidden="true"
              />
              <span>{{ allVisibleSelected ? $t('subPage.selection.deselectAll') : $t('subPage.selection.selectAll') }}</span>
            </button>
            <span class="selection-bar-count">{{ selectedCount }}</span>
            <button
              type="button"
              class="selection-bar-btn is-danger tone-focus"
              :disabled="selectedCount === 0 || batchDeleting"
              @click="batchDeleteSelected"
            >
              <font-awesome-icon icon="fa-solid fa-trash-can" aria-hidden="true" />
              <span>{{ $t('subPage.selection.deleteSelected') }}</span>
            </button>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- 椤甸潰鍐呭 -->
    <!-- 鏈夋暟鎹?-->
    <div v-if="hasSubs" class="subs-list-wrapper" :class="{ 'dual-column-mode': isDualColumnMode }">
      <div v-if="tags && tags.length > 0" ref="radioWrapperRef" class="radio-wrapper">
        <button
          v-for="i in tags"
          :key="i.value"
          type="button"
          class="tag tone-focus"
          :class="{ current: i.value === tag }"
          :aria-pressed="i.value === tag"
          @click="setTag(i.value)"
        >
          {{ i.label }}
        </button>
      </div>
      <div class="subs-list-container" :style="{ paddingTop: `${radioWrapperHeight}px` }">
        <section v-if="hasSubs && !hasCollections" class="onboarding-card onboarding-inline">
          <h2 class="onboarding-inline-title">{{ $t('subPage.onboarding.collectionTitle') }}</h2>
          <router-link to="/edit/collections/UNTITLED" class="onboarding-action tone-focus">
            {{ $t('subPage.onboarding.createCollection') }}
          </router-link>
        </section>
        <div v-if="activeSubs.length > 0" class="subs-list-content">
          <div class="title-wrappers">
            <button
              type="button"
              class="list-title tone-focus"
              :aria-expanded="!isFold('sub')"
              @click="toggleFold('sub')"
            >
              <span class="list-title-text">{{ $t('specificWord.singleSub') }}</span>
              <span class="list-title-count">({{ activeSubs.length }})</span>
              <nut-icon
                class="list-title-chevron"
                :name="isFold('sub') ? 'rect-right' : 'rect-down'"
                size="12px"
              ></nut-icon>
            </button>
            <button
              type="button"
              class="list-manage-btn tone-focus"
              :class="{ 'is-active': selectionMode }"
              :aria-pressed="selectionMode"
              @click="toggleSelectionMode"
            >
              <font-awesome-icon
                :icon="selectionMode ? 'fa-solid fa-xmark' : 'fa-solid fa-list-check'"
                aria-hidden="true"
              />
              <span>{{ selectionMode ? $t('subPage.selection.exit') : $t('subPage.selection.manage') }}</span>
            </button>
          </div>

          <draggable
            v-if="!isFold('sub')"
            class="list-draggable"
            :class="{ 'dual-column': isDualColumnMode }"
            v-model="activeSubs"
            item-key="name"
            :scroll-sensitivity="200"
            :force-fallback="true"
            :scroll-speed="8"
            :scroll="true"
            v-bind="{
              animation: 200,
              disabled: selectionMode,
              delay: 200,
              chosenClass: 'chosensub',
              handle: 'div',
            }"
            @change="changeSort('subs', subs)"
            @start="handleDragStart(subs)"
            @end="handleDragEnd(subs)"
          >
            <template #item="{ element }">
              <div :key="element.name" class="draggable-item">
                <SubListItem
                  :sub="element"
                  type="sub"
                  :disabled="swipeDisabled"
                  :is-dual-column="isDualColumnMode"
                  :selection-mode="selectionMode"
                  :is-selected="selectedNames.has(element.name)"
                  :show-details="listPageViewStore.showSubsDetails"
                  @toggle-select="toggleSelect"
                />
              </div>
            </template>
          </draggable>
        </div>
        <div v-if="filterdColsCount > 0" class="subs-list-content">
          <div class="title-wrappers">
            <button
              type="button"
              class="list-title tone-focus"
              :aria-expanded="!isFold('col')"
              @click="toggleFold('col')"
            >
              <span class="list-title-text">{{ $t('specificWord.collectionSub') }}</span>
              <span class="list-title-count">({{ filterdColsCount }})</span>
              <nut-icon
                class="list-title-chevron"
                :name="isFold('col') ? 'rect-right' : 'rect-down'"
                size="12px"
              ></nut-icon>
            </button>
            <button
              type="button"
              class="list-manage-btn tone-focus"
              :class="{ 'is-active': selectionMode }"
              :aria-pressed="selectionMode"
              @click="toggleSelectionMode"
            >
              <font-awesome-icon
                :icon="selectionMode ? 'fa-solid fa-xmark' : 'fa-solid fa-list-check'"
                aria-hidden="true"
              />
              <span>{{ selectionMode ? $t('subPage.selection.exit') : $t('subPage.selection.manage') }}</span>
            </button>
          </div>

          <draggable
            v-if="!isFold('col')"
            class="list-draggable"
            :class="{ 'dual-column': isDualColumnMode }"
            v-model="filteredCollections"
            item-key="name"
            :scroll-sensitivity="200"
            :force-fallback="true"
            :scroll-speed="8"
            :scroll="true"
            v-bind="{
              animation: 200,
              disabled: selectionMode,
              delay: 200,
              chosenClass: 'chosensub',
              handle: 'div',
            }"
            @change="changeSort('collections', collections)"
            @start="handleDragStart(collections)"
            @end="handleDragEnd(collections)"
          >
            <template #item="{ element }">
              <div :key="element.name" class="draggable-item">
                <SubListItem
                  :collection="element"
                  type="collection"
                  :disabled="swipeDisabled"
                  :is-dual-column="isDualColumnMode"
                  :selection-mode="selectionMode"
                  :is-selected="selectedNames.has(element.name)"
                  @toggle-select="toggleSelect"
                />
              </div>
            </template>
          </draggable>
        </div>

        <!-- 停用分组：停用的单条订阅统一放到列表末尾，不参与拖拽 -->
        <div v-if="disabledSubs.length > 0" class="subs-list-content disabled-group">
          <div class="title-wrappers">
            <button
              type="button"
              class="list-title tone-focus"
              :aria-expanded="!isFold('disabled')"
              @click="toggleFold('disabled')"
            >
              <span class="list-title-text">{{ $t('subPage.disabledGroup') }}</span>
              <span class="list-title-count">({{ disabledSubs.length }})</span>
              <nut-icon
                class="list-title-chevron"
                :name="isFold('disabled') ? 'rect-right' : 'rect-down'"
                size="12px"
              ></nut-icon>
            </button>
          </div>

          <div
            v-if="!isFold('disabled')"
            class="list-draggable"
            :class="{ 'dual-column': isDualColumnMode }"
          >
            <div v-for="element in disabledSubs" :key="element.name" class="draggable-item">
              <SubListItem
                :sub="element"
                type="sub"
                :disabled="swipeDisabled"
                :is-dual-column="isDualColumnMode"
                :selection-mode="selectionMode"
                :is-selected="selectedNames.has(element.name)"
                :show-details="listPageViewStore.showSubsDetails"
                @toggle-select="toggleSelect"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 娌℃湁鏁版嵁 -->
    <div
      v-if="!isLoading && fetchResult && !hasSubs"
      class="empty-state-wrapper"
    >
      <section class="onboarding-empty">
        <h2 class="empty-state-title">{{ $t('subPage.emptySub.title') }}</h2>
        <p class="onboarding-desc">{{ $t('subPage.emptySub.desc') }}</p>
        <div class="onboarding-buttons">
          <router-link to="/edit/subs/UNTITLED" class="onboarding-action tone-focus">
            {{ $t('subPage.onboarding.createSource') }}
          </router-link>
          <a
            class="onboarding-guide-link tone-focus"
            href="https://github.com/realchendahuang/sub-store-cloudflare/blob/main/docs/quick-start.md"
            target="_blank"
            rel="noreferrer"
          >
            {{ $t('subPage.onboarding.openGuide') }}
          </a>
        </div>
      </section>
    </div>

    <!-- 鏁版嵁鍔犺浇澶辫触 -->
    <div v-if="!isLoading && !fetchResult" class="empty-state-wrapper">
      <nut-empty class="load-failed-empty">
        <template #image>
          <img class="empty-state-image" :src="logoRedIcon" alt="" />
        </template>
        <template #description>
          <h2 class="load-failed-title">{{ $t('subPage.loadFailed.title') }}</h2>
          <p class="load-failed-desc">{{ $t('subPage.loadFailed.desc') }}</p>
        </template>
      </nut-empty>
      <!--
        @touchmove.stop：阻止触摸事件冒泡到根容器的防橡皮筋拦截（那里会 preventDefault），
        否则移动端手指在按钮上有轻微移动时 click 事件会被浏览器取消，导致点"保存并重试"无效
      -->
      <form
        class="load-failed-form"
        @touchmove.stop
        @submit.prevent="saveTokenAndRetry"
      >
        <label for="admin-token">{{ $t('subPage.loadFailed.tokenLabel') }}</label>
        <input
          id="admin-token"
          v-model="adminToken"
          type="password"
          autocomplete="current-password"
          enterkeyhint="go"
          :placeholder="$t('subPage.loadFailed.tokenPlaceholder')"
          spellcheck="false"
        />
        <!-- @click 双保险：部分移动端 WebView 对 form 内 submit 按钮的隐式提交有兼容问题；retryingToken 可防重复提交 -->
        <nut-button
          native-type="submit"
          type="primary"
          :loading="retryingToken"
          :disabled="retryingToken || !adminToken.trim()"
          @click="saveTokenAndRetry"
        >
          {{ $t('subPage.loadFailed.saveAndRetry') }}
        </nut-button>
      </form>
      <div class="load-failed-actions">
        <nut-button plain icon="refresh" :disabled="retryingToken" @click="refresh">
          {{ $t('subPage.loadFailed.btn') }}
        </nut-button>
        <a
          class="tone-focus"
          href="https://github.com/realchendahuang/sub-store-cloudflare/blob/main/docs/deployment.md"
          target="_blank"
          rel="noreferrer"
        >
          {{ $t('subPage.loadFailed.doc') }}
          <font-awesome-icon icon="fa-solid fa-arrow-up-right-from-square" aria-hidden="true" />
        </a>
      </div>
    </div>
  </div>
</template>

<script lang="ts" setup>
import { Dialog } from '@nutui/nutui';
import { useEventListener } from '@vueuse/core';
import { storeToRefs } from "pinia";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useRoute } from 'vue-router';
import draggable from "vuedraggable";

import { useCloudflareApi } from "@/api/app";
import logoRedIcon from "@/assets/icons/logo-red.png";
import SubListItem from "@/components/SubListItem.vue";
import { useFilteredDraggableList } from "@/hooks/useFilteredDraggableList";
import { useListViewMode } from "@/hooks/useListViewMode";
import { useTagBarHeight } from "@/hooks/useTagBarHeight";
import { useAppNotifyStore } from "@/store/appNotify";
import { useGlobalStore } from "@/store/global";
import { useSystemStore } from "@/store/system";
import { useListSearchStore } from "@/store/listSearch";
import { useListPageViewStore } from "@/store/listPageView";
import { useMethodStore } from '@/store/methodStore';
import { useSettingsStore } from '@/store/settings';
import { useSubsStore } from "@/store/subs";
import { initStores } from "@/utils/initApp";
import { adminTokenState, getStoredAdminToken, setStoredAdminToken } from "@/utils/adminToken";
import { listItemMatchesSearch, shouldSearchListRemark } from "@/utils/listSearch";
import { isMobile } from "@/utils/isMobile";

const { showNotify } = useAppNotifyStore();
const cloudflareApi = useCloudflareApi();
const { t } = useI18n();
const fileInput = ref<HTMLInputElement | null>(null);
const restoreIsLoading = ref(false);
const retryingToken = ref(false);

const addSubBtnIsVisible = ref(false);
const addSubMounted = ref(false);
const addSubOpen = ref(false);
const addModalBackdropRef = ref<HTMLElement | null>(null);
const addModalPanelRef = ref<HTMLElement | null>(null);

let modalTransitionSeq = 0;
let previouslyFocusedEl: HTMLElement | null = null;
let skipFocusRestore = false;
let bodyOverflowBeforeLock: string | null = null;

const lockBodyScroll = () => {
  if (bodyOverflowBeforeLock !== null) return;
  bodyOverflowBeforeLock = document.body.style.overflow;
  document.body.style.overflow = "hidden";
};

const unlockBodyScroll = () => {
  if (bodyOverflowBeforeLock === null) return;
  document.body.style.overflow = bodyOverflowBeforeLock;
  bodyOverflowBeforeLock = null;
};

const getModalFocusableElements = (): HTMLElement[] => {
  const panel = addModalPanelRef.value;
  if (!panel) return [];
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'a[href], button:not(:disabled), input:not([type="file"]):not([type="hidden"]):not(:disabled), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => el.offsetParent !== null);
};

const closeAddSubModal = () => {
  addSubBtnIsVisible.value = false;
};

const onSelectAddRoute = () => {
  skipFocusRestore = true;
  addSubBtnIsVisible.value = false;
};

const onAddModalKeydown = (event: KeyboardEvent) => {
  if (event.key === "Escape" && !event.isComposing) {
    event.preventDefault();
    event.stopPropagation();
    closeAddSubModal();
    return;
  }
  if (event.key !== "Tab") return;
  const focusables = getModalFocusableElements();
  if (focusables.length === 0) {
    event.preventDefault();
    addModalPanelRef.value?.focus();
    return;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement as HTMLElement | null;
  if (event.shiftKey) {
    if (!active || active === first || active === addModalPanelRef.value) {
      event.preventDefault();
      last.focus();
    }
  } else if (active === last) {
    event.preventDefault();
    first.focus();
  }
};

watch(addSubBtnIsVisible, async (visible) => {
  const seq = ++modalTransitionSeq;

  if (visible) {
    skipFocusRestore = false;
    if (!addSubMounted.value) {
      previouslyFocusedEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    addSubMounted.value = true;
    addSubOpen.value = false;
    lockBodyScroll();
    await nextTick();
    if (seq !== modalTransitionSeq) return;
    // 寮哄埗鍒锋柊鍒濆闂€佹牱寮忥紝鍐嶅垏鑷冲紑鎬佷互瑙﹀彂 CSS 杩囨浮骞剁珛鍒荤Щ鍏ョ劍鐐?
    addModalPanelRef.value?.getBoundingClientRect();
    addSubOpen.value = true;
    const firstFocusable = getModalFocusableElements()[0];
    (firstFocusable ?? addModalPanelRef.value)?.focus();
    return;
  }

  if (!addSubMounted.value) {
    unlockBodyScroll();
    return;
  }

  addSubOpen.value = false;
  await nextTick();
  // 寮哄埗鍚屾鏍峰紡璁＄畻锛屼娇閫€鍦?CSS Transition 绔嬪嵆鍒涘缓骞惰兘琚?getAnimations() 鎹曡幏锛堟棤鍥哄畾 setTimeout 鎴柇锛?
  addModalPanelRef.value?.getBoundingClientRect();
  const anims = [
    ...(addModalBackdropRef.value?.getAnimations?.() ?? []),
    ...(addModalPanelRef.value?.getAnimations?.() ?? []),
  ];
  if (anims.length > 0) {
    await Promise.allSettled(anims.map((animation) => animation.finished));
  }
  if (seq !== modalTransitionSeq || addSubBtnIsVisible.value) return;
  addSubMounted.value = false;
  unlockBodyScroll();
  if (!skipFocusRestore && previouslyFocusedEl?.isConnected) {
    previouslyFocusedEl.focus();
  }
  previouslyFocusedEl = null;
  skipFocusRestore = false;
});

useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.key === 'Escape' && !event.isComposing && addSubBtnIsVisible.value) {
    event.preventDefault();
    addSubBtnIsVisible.value = false;
  }
});

onBeforeUnmount(() => {
  unlockBodyScroll();
  if (nowTimer) {
    clearInterval(nowTimer);
    nowTimer = null;
  }
});

const adminToken = ref(getStoredAdminToken());
// 鐧诲嚭 / 401 娓呴櫎 token 鍚庯紝鍚屾娓呯┖杈撳叆妗?
watch(adminTokenState, (value) => {
  adminToken.value = value;
});
const methodStore = useMethodStore();
const subsStore = useSubsStore();
const globalStore = useGlobalStore();
const systemStore = useSystemStore();
const settingsStore = useSettingsStore();
const listSearchStore = useListSearchStore();
const listPageViewStore = useListPageViewStore();
const { hasSubs, hasCollections, subs, collections } = storeToRefs(subsStore);
const { appearanceSetting } = storeToRefs(settingsStore);
const { effectiveListViewMode } = useListViewMode();
const {
  isLoading,
  fetchResult,
} = storeToRefs(globalStore);
const { navBarHeight } = storeToRefs(systemStore);
const isDualColumnMode = computed(() => {
  return effectiveListViewMode.value === "dual-column";
});
const swipeDisabled = ref(false);
const touchStartY = ref<number | null>(null);
const touchStartX = ref<number | null>(null);
const sortFailed = ref(false);
const hasUntagged = ref(false);
const hasLocal = ref(false);
const hasRemote = ref(false);

// 澶氶€夋壒閲忓垹闄?
const selectionMode = ref(false);
const selectedNames = ref(new Set<string>());
const batchDeleting = ref(false);
const selectedCount = computed(() => selectedNames.value.size);
const visibleItems = computed(() => [...filteredSubs.value, ...filteredCollections.value]);
const allVisibleSelected = computed(() => {
  return visibleItems.value.length > 0
    && visibleItems.value.every((item: any) => selectedNames.value.has(item.name));
});
const toggleSelectionMode = () => {
  selectionMode.value = !selectionMode.value;
  if (!selectionMode.value) {
    selectedNames.value = new Set();
  }
};
const toggleSelect = (name: string) => {
  const next = new Set(selectedNames.value);
  if (next.has(name)) {
    next.delete(name);
  } else {
    next.add(name);
  }
  selectedNames.value = next;
};
const toggleSelectAll = () => {
  if (allVisibleSelected.value) {
    selectedNames.value = new Set();
  } else {
    selectedNames.value = new Set(visibleItems.value.map((item: any) => item.name));
  }
};
const batchDeleteSelected = () => {
  if (selectedCount.value === 0 || batchDeleting.value) return;
  Dialog({
    title: t('subPage.selection.batchDeleteTitle'),
    content: t('subPage.selection.batchDeleteDesc', { count: selectedCount.value }),
    cancelText: t('subPage.deleteItem.btn.cancel'),
    okText: t('subPage.deleteItem.btn.confirm'),
    closeOnPopstate: true,
    lockScroll: false,
    onOk: async () => {
      batchDeleting.value = true;
      try {
        const ok = await subsStore.deleteItems(Array.from(selectedNames.value));
        if (ok) {
          selectedNames.value = new Set();
          selectionMode.value = false;
        }
      } finally {
        batchDeleting.value = false;
      }
    },
  });
};

// 绂诲紑椤甸潰鏃舵竻鐞嗗閫夌姸鎬?
watch(() => route.path, (path) => {
  if (path !== '/subs' && selectionMode.value) {
    selectionMode.value = false;
    selectedNames.value = new Set();
  }
});
const tagNavBarHeight = computed(() => {
  return navBarHeight.value;
});
const getTag = () => {
  return localStorage.getItem('sub-tag') || 'all';
};
const tag = ref(getTag());
const tags = computed(() => {
  if (!hasSubs.value && !hasCollections.value) return [];
  // 浠?subs 鍜?collections 涓幏鍙栨墍鏈夌殑 tag, 鍘婚噸
  const set = new Set<string>();
  let localFound = false;
  let remoteFound = false;
  let untaggedFound = false;
  subs.value.forEach(sub => {
    if (sub.source === 'remote') {
      remoteFound = true;
    } else {
      localFound = true;
    }
    if (Array.isArray(sub.tag) && sub.tag.length > 0) {
      sub.tag.forEach(i => {
        set.add(i);
      });
    } else {
      untaggedFound = true;
    }
  });
  collections.value.forEach(col => {
    if (Array.isArray(col.tag) && col.tag.length > 0) {
      col.tag.forEach(i => {
        set.add(i);
      });
    } else {
      untaggedFound = true;
    }
  });
  hasLocal.value = localFound;
  hasRemote.value = remoteFound;
  hasUntagged.value = untaggedFound;

  let tagList: { label: string; value: string }[] = Array.from(set).map(i => ({ label: i, value: i }));
  if (tagList.length === 0 && !remoteFound && !localFound) return [];

  const result = [{ label: t("specificWord.all"), value: "all" }, ...tagList];
  if (remoteFound) result.push({ label: t("editorPage.subConfig.basic.source.remote"), value: "remote" });
  if (localFound) result.push({ label: t("editorPage.subConfig.basic.source.local"), value: "local" });
  if (tagList.length > 0 && untaggedFound) result.push({ label: t("specificWord.untagged"), value: "untagged" });

  if (!result.find(i => i.value === tag.value)) {
    tag.value = 'all';
  }
  return result;
});
const filterdColsCount = computed(() => {
  return collections.value.filter(shouldShowElement).length;
});
const onTouchStart = (event: TouchEvent) => {
  touchStartY.value = Math.abs(event.touches[0].clientY);
  touchStartX.value = Math.abs(event.touches[0].clientX);
};

const onTouchMove = (event: TouchEvent) => {
  if (touchStartY.value === null || touchStartX.value === null) return;
  const deltaY = Math.abs(event.changedTouches[0].clientY - touchStartY.value);
  const deltaX = Math.abs(event.changedTouches[0].clientX - touchStartX.value);

  const isScrollingUp = deltaX > 2;
  const isScrollingUps = deltaY < 10;

  if (isScrollingUp && isScrollingUps) {
    event.preventDefault();
  }
};

const onTouchEnd = () => {
  touchStartY.value = null;
  touchStartX.value = null;
};

const refresh = async () => {
  await initStores(true, true, { forceFlows: true });
};

const saveTokenAndRetry = async () => {
  if (retryingToken.value || !adminToken.value.trim()) return;
  retryingToken.value = true;
  try {
    setStoredAdminToken(adminToken.value);
    adminToken.value = getStoredAdminToken();
    await refresh();
  } finally {
    retryingToken.value = false;
  }
};

const as = ref(false);

const onTa = () => {
  as.value = true;
};

const enTa = () => {
  setTimeout(() => {
    as.value = false;
  }, 100);
};

const addSub = () => {
  if (as.value) return;
  addSubBtnIsVisible.value = true;
};

const route = useRoute();
const { tagBarRef: radioWrapperRef, tagBarHeight: radioWrapperHeight } = useTagBarHeight([
  tag,
  () => tags.value,
]);

onMounted(() => {
  methodStore.registerMethod("addSub", addSub);
  nowTimer = setInterval(() => {
    nowTick.value = Date.now();
  }, 60 * 1000);
  refreshMissingFlows();
});

const refreshMissingFlows = async () => {
  if (route.path !== "/subs" || isLoading.value || !fetchResult.value) return;
  try {
    await subsStore.fetchFlows(undefined, { missingOnly: true });
  } catch (error) {
    console.error(error);
  }
};

let dragData = null;
const changeSort = async (
  subColl: "subs" | "collections",
  dataValue: any[]
) => {
  try {
    const nameSortArray = dataValue.map((k: { name: string }) => k.name);
    const sortDataRes = await cloudflareApi.reorderItems(
      subColl,
      JSON.parse(JSON.stringify(toRaw(nameSortArray)))
    );
    if (sortDataRes?.data?.status !== "success") {
      sortFailed.value = true;
      showNotify({
        title: t("subPage.sort.failed"),
        type: "danger",
        content: JSON.stringify(sortDataRes),
      });
    }
  } catch (error) {
    sortFailed.value = true;
  }
};

const handleDragStart = (dataValue: any) => {
  swipeDisabled.value = true;
  dragData = dataValue.value;
};

const handleDragEnd = (dataValue: any) => {
  if (sortFailed.value) {
    dataValue.value = dragData;
  } else {
    dragData = null;
  }
  swipeDisabled.value = false;
};
function getFoldState() {
  let states = {};
  try {
    const raw = localStorage.getItem('sub-fold');
    states = raw ? JSON.parse(raw) : {};
  } catch (e) {}
  return states;
}
const fold = ref(getFoldState());
const isFold = (type: string) => {
  return fold.value?.[type]?.[tag.value];
};
const toggleFold = (type: string) => {
  if (fold.value?.[type]?.[tag.value]) {
    delete fold.value[type][tag.value];
  } else {
    if (!fold.value[type]) {
      fold.value[type] = {};
    }
    fold.value[type][tag.value] = 1;
  }
  localStorage.setItem('sub-fold', JSON.stringify(fold.value));
};

const scrollToTop = () => {
  window.scrollTo({
    top: 0,
    behavior: "auto",
  });
};

const setTag = (current: string) => {
  tag.value = current;
  if (current === 'all') {
    localStorage.removeItem('sub-tag');
  } else {
    localStorage.setItem('sub-tag', current);
  }
  scrollToTop();
};

const shouldShowElementByTag = (element: any) => {
  if (tag.value === 'all') return true;
  if (tag.value === 'untagged') return !Array.isArray(element.tag) || element.tag.length === 0;
  if (tag.value === 'remote') return element.source === 'remote';
  if (tag.value === 'local') return element.source === 'local';
  return element.tag?.includes(tag.value);
};
const shouldShowElement = (element: any) => {
  return shouldShowElementByTag(element)
    && listItemMatchesSearch(element, listSearchStore.normalizedQuery, {
      includeRemark: shouldSearchListRemark(appearanceSetting.value),
    });
};
const filteredSubs = useFilteredDraggableList(subs, shouldShowElement);
const filteredCollections = useFilteredDraggableList(collections, shouldShowElement);

// 每分钟刷新一次当前时间：停用日期到点后会自动归入「停用」分组
const nowTick = ref(Date.now());
let nowTimer: ReturnType<typeof setInterval> | null = null;

const isSubDisabled = (sub: any) => {
  if (sub?.enabled === false) return true;
  const until = Number(sub?.disabledUntil);
  return Number.isFinite(until) && until > 0 && until <= nowTick.value;
};

// 启用中的订阅：可拖拽排序
const activeSubs = computed({
  get: () => filteredSubs.value.filter(sub => !isSubDisabled(sub)),
  set: (reordered: Sub[]) => {
    let index = 0;
    filteredSubs.value = filteredSubs.value.map((item) => {
      if (isSubDisabled(item)) return item;
      const next = reordered[index];
      index += 1;
      return next ?? item;
    });
  },
});

// 停用中的订阅：固定在列表末尾的独立分组，不参与拖拽排序
const disabledSubs = computed(() => filteredSubs.value.filter(sub => isSubDisabled(sub)));

const upload = () => {
  try {
    fileInput.value?.click();
  } catch (e) {
    console.error(e);
  }
};

const fileChange = async (event: Event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  restoreIsLoading.value = true;
  try {
    const rawText = await file.text();
    const item = JSON.parse(rawText);
    const suffix = Date.now();
    item.name += `_${suffix}`;
    item.displayName = `${item.displayName || item.name}_${suffix}`;
    item['display-name'] = item.displayName;
    const res = await cloudflareApi.createItem(item.subscriptions ? 'collections' : 'subs', item);
    if (res?.data?.status === "success") {
      await initStores(false, true);
      showNotify({
        type: "success",
        title: t('subPage.import.succeed'),
      });
      addSubBtnIsVisible.value = false;
    } else {
      throw new Error('restore failed');
    }
  } catch (e: any) {
    showNotify({
      type: "danger",
      title: t('subPage.import.failed', { e: e?.message ?? e }),
    });
    console.error(e);
  } finally {
    restoreIsLoading.value = false;
  }
};

const importTips = () => {
  skipFocusRestore = true;
  addSubBtnIsVisible.value = false;
  Dialog({
    title: t('subPage.import.tipsTitle'),
    content: t('subPage.import.tipsContent'),
    popClass: 'auto-dialog',
    okText: t('specificWord.confirm'),
    noCancelBtn: true,
    closeOnPopstate: true,
    lockScroll: false,
  });
};
</script>

<style lang="scss" scoped>
.sub-page-root {
  overflow: hidden;
}

.sr-only-input {
  display: none;
}

.add-sub-backdrop {
  position: fixed;
  inset: 0;
  z-index: var(--tone-z-modal);
  background: var(--tone-scrim);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  opacity: 0;
  transition: opacity var(--tone-dur-page-exit, 120ms) var(--tone-ease-exit);

  &[data-state="open"] {
    opacity: 1;
    transition: opacity var(--tone-dur-page-enter, 180ms) var(--tone-ease-out);
  }
}

.add-sub-dialog {
  width: min(100%, 400px);
  box-sizing: border-box;
  border-radius: var(--tone-radius-xl);
  border: 1px solid var(--tone-border);
  background: var(--tone-bg-surface);
  box-shadow: var(--tone-shadow-popover);
  color: var(--tone-ink);
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  opacity: 0;
  transform: translateY(10px) scale(0.985);
  transition: opacity var(--tone-dur-page-exit, 120ms) var(--tone-ease-exit),
    transform var(--tone-dur-page-exit, 120ms) var(--tone-ease-exit);

  &[data-state="open"] {
    opacity: 1;
    transform: translateY(0) scale(1);
    transition: opacity var(--tone-dur-page-enter, 180ms) var(--tone-ease-dialog-spring),
      transform var(--tone-dur-page-enter, 180ms) var(--tone-ease-dialog-spring);
  }

  &:focus {
    outline: none;
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--tone-shadow-popover), var(--tone-shadow-focus);
  }
}

.add-sub-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.add-sub-title {
  margin: 0;
  font-size: var(--tone-text-base);
  font-weight: 600;
  letter-spacing: var(--tone-tracking-heading);
  color: var(--tone-ink);
}

.add-sub-close {
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: var(--tone-radius-sm);
  background: transparent;
  color: var(--tone-ink-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color var(--tone-dur-control) var(--tone-ease-out),
    color var(--tone-dur-control) var(--tone-ease-out);

  &:hover {
    background: var(--tone-bg-subtle);
    color: var(--tone-ink);
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--tone-shadow-focus);
  }

  svg {
    width: 15px;
    height: 15px;
  }
}

.add-sub-options {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.add-sub-option {
  min-height: 48px;
  padding: 12px 14px;
  box-sizing: border-box;
  border-radius: var(--tone-radius-md);
  border: 1px solid var(--tone-border);
  background: var(--tone-bg-surface);
  color: var(--tone-ink);
  text-decoration: none;
  display: flex;
  align-items: center;
  gap: 12px;
  transition: background-color var(--tone-dur-control) var(--tone-ease-out),
    border-color var(--tone-dur-control) var(--tone-ease-out);

  &:hover {
    background: var(--tone-bg-subtle);
    border-color: var(--tone-border-control);
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--tone-shadow-focus);
  }
}

.add-sub-option-icon {
  width: 18px;
  height: 18px;
  color: var(--tone-ink-secondary);
  flex-shrink: 0;
}

.add-sub-option-label {
  flex: 1;
  min-width: 0;
  font-size: var(--tone-text-sm);
  font-weight: 500;
  color: var(--tone-ink);
}

.add-sub-option-arrow {
  width: 12px;
  height: 12px;
  color: var(--tone-ink-muted);
  flex-shrink: 0;
}

.add-sub-footer {
  padding-top: 10px;
  border-top: 1px solid var(--tone-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.add-sub-import-btn {
  flex: 1;
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--tone-border-control);
  border-radius: var(--tone-radius-md);
  background: transparent;
  color: var(--tone-ink-secondary);
  font-size: var(--tone-text-sm);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
  transition: background-color var(--tone-dur-control) var(--tone-ease-out),
    color var(--tone-dur-control) var(--tone-ease-out);

  &:hover:not(:disabled) {
    background: var(--tone-bg-subtle);
    color: var(--tone-ink);
  }

  &:disabled {
    cursor: not-allowed;
    color: var(--tone-ink-muted);
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--tone-shadow-focus);
  }

  svg {
    width: 14px;
    height: 14px;
  }
}

.add-sub-tips-btn {
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: var(--tone-radius-md);
  background: transparent;
  color: var(--tone-ink-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color var(--tone-dur-control) var(--tone-ease-out),
    color var(--tone-dur-control) var(--tone-ease-out);

  &:hover {
    background: var(--tone-bg-subtle);
    color: var(--tone-ink);
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--tone-shadow-focus);
  }

  svg {
    width: 15px;
    height: 15px;
  }
}

@media (max-width: 767px) {
  .add-sub-backdrop {
    align-items: flex-end;
    padding: 0;
  }

  .add-sub-dialog {
    width: 100%;
    border-radius: var(--tone-radius-xl) var(--tone-radius-xl) 0 0;
    border-bottom: 0;
    padding: 18px 16px calc(20px + env(safe-area-inset-bottom));
    transform: translateY(16px);

    &[data-state="open"] {
      transform: translateY(0);
    }
  }

  .add-sub-close,
  .add-sub-tips-btn {
    width: 44px;
    height: 44px;
  }

  .add-sub-import-btn {
    min-height: 44px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .add-sub-backdrop,
  .add-sub-dialog,
  .add-sub-backdrop[data-state="open"],
  .add-sub-dialog[data-state="open"] {
    transform: none;
    transition: opacity 120ms linear;
  }
}

:global([data-tone-motion="instant"]) .add-sub-backdrop,
:global([data-tone-motion="instant"]) .add-sub-dialog {
  transition: none;
  transform: none;
}

.drag-btn-wrapper {
  position: relative;
  z-index: var(--tone-z-dock);

  .drag-btn {
    width: 48px;
    height: 48px;
    padding: 0;
    border: 0;
    border-radius: var(--tone-radius-pill);
    background: var(--tone-primary);
    color: var(--tone-ink-on-primary);
    box-shadow: var(--tone-shadow-popover);
    display: flex;
    justify-content: center;
    align-items: center;
    cursor: pointer;
    transition: transform var(--tone-dur-press-in) var(--tone-ease-out),
      background-color var(--tone-dur-control) var(--tone-ease-out);

    &:active {
      transform: scale(var(--tone-press-scale-icon));
    }

    &:focus-visible {
      outline: none;
      box-shadow: var(--tone-shadow-focus);
    }

    &.refresh {
      background: var(--tone-bg-surface);
      color: var(--tone-ink);
      border: 1px solid var(--tone-border);
      margin-bottom: 12px;
    }

    > svg {
      width: 18px;
      height: 18px;
      color: currentColor;
    }
  }
}

.load-failed-empty {
  padding: 32px 24px 16px;
}

.load-failed-title {
  margin: 0 0 6px;
  color: var(--tone-ink);
  font-size: var(--tone-text-lg);
  font-weight: 600;
  letter-spacing: var(--tone-tracking-heading);
}

.load-failed-desc {
  margin: 0;
  color: var(--tone-ink-muted);
  font-size: var(--tone-text-sm);
  line-height: var(--tone-leading-normal);
}

.load-failed-form {
  width: min(100%, 420px);
  display: grid;
  gap: 10px;
  padding: 0 20px;

  label {
    color: var(--tone-ink-secondary);
    font-size: var(--tone-text-sm);
    font-weight: 500;
  }

  input {
    width: 100%;
    min-height: 40px;
    box-sizing: border-box;
    border: 1px solid var(--tone-border-control);
    border-radius: var(--tone-radius-md);
    background: var(--tone-bg-surface);
    color: var(--tone-ink);
    padding: 0 14px;
    font-size: var(--tone-text-caption);
    box-shadow: var(--tone-input-trough);

    &:focus-visible {
      outline: none;
      border-color: var(--tone-primary);
      box-shadow: var(--tone-shadow-focus);
    }
  }
}

.empty-state-image {
  width: 72px;
  height: 72px;
  object-fit: contain;
}

.onboarding-card {
  box-sizing: border-box;
  border-radius: var(--tone-radius-lg);
  border: 1px solid var(--tone-border);
  background: var(--tone-bg-surface);
  color: var(--tone-ink-secondary);
}

.onboarding-inline {
  width: calc(100% - 1.5rem);
  margin: 12px auto 16px;
  padding: 14px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.onboarding-inline-title {
  margin: 0;
  color: var(--tone-ink);
  font-size: var(--tone-text-sm);
  font-weight: 600;
}

.onboarding-empty {
  width: min(calc(100% - 32px), 440px);
  padding: 40px 24px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.empty-state-title {
  margin: 0;
  color: var(--tone-ink);
  font-size: var(--tone-text-lg);
  font-weight: 600;
  letter-spacing: var(--tone-tracking-heading);
}

.onboarding-desc {
  max-width: 360px;
  margin: 0;
  color: var(--tone-ink-muted);
  font-size: var(--tone-text-sm);
  line-height: var(--tone-leading-normal);
}

.onboarding-buttons {
  margin-top: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 16px;
}

.onboarding-action {
  min-height: 36px;
  padding: 0 16px;
  border-radius: var(--tone-radius-md);
  background: var(--tone-primary);
  color: var(--tone-ink-on-primary);
  font-size: var(--tone-text-sm);
  font-weight: 500;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color var(--tone-dur-control) var(--tone-ease-out);

  &:hover {
    background: var(--tone-primary-hover);
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--tone-shadow-focus);
  }
}

.onboarding-guide-link {
  color: var(--tone-ink-secondary);
  font-size: var(--tone-text-sm);
  font-weight: 500;
  text-decoration: none;
  padding: 6px 4px;
  border-radius: var(--tone-radius-sm);

  &:hover {
    color: var(--tone-ink);
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--tone-shadow-focus);
  }
}

@media (max-width: 767px) {
  .onboarding-inline {
    align-items: flex-start;
    flex-direction: column;
  }

  .onboarding-action {
    min-height: 44px;
    padding: 0 18px;
  }

  .load-failed-form input {
    min-height: 44px;
  }
}

.load-failed-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 18px;
  margin-top: 14px;

  a {
    color: var(--tone-ink-secondary);
    font-size: var(--tone-text-caption);
    border-radius: var(--tone-radius-sm);

    &:focus-visible {
      outline: none;
      box-shadow: var(--tone-shadow-focus);
    }
  }
}

.list-title {
  -webkit-user-select: none;
  user-select: none;
  display: inline-flex;
  justify-content: flex-start;
  align-items: center;
  gap: 4px;
  cursor: pointer;
  min-height: 28px;
  padding: 2px 6px 2px 4px;
  border: 0;
  border-radius: var(--tone-radius-sm);
  background: transparent;
  font-size: var(--tone-text-sm);
  font-weight: 600;
  color: var(--tone-ink-muted);

  &:hover {
    color: var(--tone-ink-secondary);
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--tone-shadow-focus);
  }

  .list-title-count {
    font-variant-numeric: tabular-nums;
  }

  .list-title-chevron {
    margin-left: 2px;
    color: var(--tone-ink-muted);
    font-size: 12px;
    height: 12px;
    display: inline-flex;
    align-items: center;
  }
}

.title-wrappers {
  margin-top: 0;
  padding-top: 0;
  color: var(--tone-ink-muted);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.list-manage-btn {
  min-height: 28px;
  padding: 2px 10px;
  border: 1px solid var(--tone-border);
  border-radius: var(--tone-radius-pill);
  background: transparent;
  color: var(--tone-ink-muted);
  font-size: var(--tone-text-xs);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  flex-shrink: 0;
  -webkit-user-select: none;
  user-select: none;
  transition: background-color var(--tone-dur-control) var(--tone-ease-out),
    color var(--tone-dur-control) var(--tone-ease-out),
    border-color var(--tone-dur-control) var(--tone-ease-out);

  svg {
    width: 12px;
    height: 12px;
  }

  &:hover {
    color: var(--tone-ink);
    background: var(--tone-bg-subtle);
    border-color: var(--tone-border-control);
  }

  &.is-active {
    background: var(--tone-primary);
    border-color: var(--tone-primary);
    color: var(--tone-ink-on-primary);
    font-weight: 600;

    &:hover {
      background: var(--tone-primary-hover, var(--tone-primary));
      color: var(--tone-ink-on-primary);
    }
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--tone-shadow-focus);
  }
}

.selection-bar-wrapper {
  position: fixed;
  left: 0;
  right: 0;
  bottom: calc(
    var(--tab-bar-height, 0px) + env(safe-area-inset-bottom, 0px) + 12px
  );
  z-index: var(--tone-z-dock);
  @include centered-fixed-container;
  pointer-events: none;
}

.selection-bar {
  pointer-events: auto;
  width: min(calc(100% - 32px), 420px);
  box-sizing: border-box;
  padding: 8px 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  border: 1px solid var(--tone-border);
  border-radius: var(--tone-radius-lg);
  background: var(--tone-glass-bar-bg, var(--tone-bg-surface));
  backdrop-filter: blur(var(--tone-glass-bar-blur, 18px)) saturate(var(--tone-glass-bar-saturate, 140%));
  -webkit-backdrop-filter: blur(var(--tone-glass-bar-blur, 18px)) saturate(var(--tone-glass-bar-saturate, 140%));
  box-shadow: var(--tone-shadow-popover);
}

.selection-bar-btn {
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--tone-border);
  border-radius: var(--tone-radius-md);
  background: var(--tone-bg-surface);
  color: var(--tone-ink-secondary);
  font-size: var(--tone-text-caption);
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color var(--tone-dur-control) var(--tone-ease-out),
    color var(--tone-dur-control) var(--tone-ease-out),
    border-color var(--tone-dur-control) var(--tone-ease-out);

  svg {
    width: 14px;
    height: 14px;
  }

  &:hover:not(:disabled) {
    background: var(--tone-bg-subtle);
    color: var(--tone-ink);
    border-color: var(--tone-border-control);
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  &:focus-visible {
    outline: none;
    box-shadow: var(--tone-shadow-focus);
  }

  .fa-square-check {
    color: var(--tone-primary);
  }

  &.is-danger {
    margin-left: auto;
    color: var(--tone-danger-ink, var(--tone-danger));
    border-color: var(--tone-danger-border, var(--tone-border));

    &:hover:not(:disabled) {
      background: var(--tone-danger-soft, var(--tone-bg-subtle));
      color: var(--tone-danger-ink, var(--tone-danger));
    }
  }
}

.selection-bar-count {
  min-width: 24px;
  text-align: center;
  font-size: var(--tone-text-caption);
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  color: var(--tone-ink-secondary);
}

.selection-bar-enter-active,
.selection-bar-leave-active {
  transition: opacity var(--tone-dur-page-enter, 180ms) var(--tone-ease-out),
    transform var(--tone-dur-page-enter, 180ms) var(--tone-ease-out);
}

.selection-bar-enter-from,
.selection-bar-leave-to {
  opacity: 0;
  transform: translateY(12px);
}

@media (max-width: 767px) {
  .list-manage-btn {
    min-height: 36px;
    padding: 4px 12px;
  }

  .selection-bar {
    width: min(calc(100% - 24px), 420px);
    padding: 8px;
  }

  .selection-bar-btn {
    min-height: 40px;
  }
}

.draggable-item {
  margin-top: 10px;
  margin-bottom: 10px;
  border-radius: var(--tone-radius-lg);
  overflow: hidden;
}

.chosensub {
  box-shadow: var(--tone-shadow-focus);
  border-radius: var(--tone-radius-lg);
  overflow: hidden;
}

.subs-list-wrapper {
  width: 100%;

  .list-draggable.dual-column {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
    align-items: start;
    padding-top: 12px;

    > .draggable-item {
      min-width: 0;
      margin: 0;
      border-radius: var(--tone-radius-lg);
      overflow: hidden;
    }
  }

  .radio-wrapper {
    box-sizing: border-box;
    width: 100%;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    position: fixed;
    padding: 10px 12px;
    top: v-bind(tagNavBarHeight);
    z-index: var(--tone-z-sticky);
    backdrop-filter: blur(var(--tone-glass-bar-blur, 18px)) saturate(var(--tone-glass-bar-saturate, 140%));
    -webkit-backdrop-filter: blur(var(--tone-glass-bar-blur, 18px)) saturate(var(--tone-glass-bar-saturate, 140%));
    background: var(--tone-glass-bar-bg, var(--nav-bar-color));
    border-bottom: 1px solid var(--tone-glass-bar-border, var(--tone-border));
    @include centered-fixed-container;

    .tag {
      border: 0;
      background: transparent;
      font-size: var(--tone-text-xs);
      font-weight: 500;
      color: var(--tone-ink-muted);
      min-height: 28px;
      padding: 0 10px;
      border-radius: var(--tone-radius-pill);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      -webkit-user-select: none;
      user-select: none;

      &:hover {
        color: var(--tone-ink);
        background: var(--tone-bg-subtle);
      }

      &:focus-visible {
        outline: none;
        box-shadow: var(--tone-shadow-focus);
      }
    }

    .current {
      background: var(--tone-primary);
      color: var(--tone-ink-on-primary);
      font-weight: 600;

      &:hover {
        background: var(--tone-primary);
        color: var(--tone-ink-on-primary);
      }
    }
  }

  .subs-list-content {
    width: calc(100% - 1.5rem);
    margin-left: auto;
    margin-right: auto;
    margin-top: 16px;
    padding: 0;
  }

  .subs-list-content + .subs-list-content {
    margin-top: 18px;
  }
}

@media (max-width: 767px) {
  .list-title {
    min-height: 44px;
    padding: 0 8px 0 4px;
  }

  .subs-list-wrapper .radio-wrapper {
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
    padding: 6px 12px;
    gap: 6px;

    &::-webkit-scrollbar {
      display: none;
    }

    .tag {
      flex-shrink: 0;
      min-height: 44px;
      padding: 0 14px;
    }
  }
}
</style>
