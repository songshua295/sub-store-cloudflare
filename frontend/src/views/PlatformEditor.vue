<template>
  <div class="page-wrapper">
    <nut-form class="form" :model-value="form">
      <!-- type -->
      <nut-form-item
        required
        :label="t('syncPage.fields.type')"
        prop="type"
      >
        <select v-model="form.type" class="sync-select" :disabled="isEditMode">
          <option value="gist">Gist</option>
          <option value="s3">S3</option>
        </select>
      </nut-form-item>
      <!-- id -->
      <nut-form-item
        required
        :label="t('syncPage.platformFields.id')"
        prop="id"
      >
        <input
          class="nut-input-text"
          data-1p-ignore
          v-model.trim="form.id"
          :placeholder="t('syncPage.platformFields.idHint')"
          maxlength="100"
          autocapitalize="none"
          spellcheck="false"
          type="text"
        />
      </nut-form-item>
      <!-- name -->
      <nut-form-item
        :label="t('syncPage.platformFields.name')"
        prop="name"
      >
        <input
          class="nut-input-text"
          data-1p-ignore
          v-model.trim="form.name"
          :placeholder="t('syncPage.platformFields.nameHint')"
          type="text"
        />
      </nut-form-item>
      <template v-if="form.type === 'gist'">
        <!-- gistToken -->
        <nut-form-item
          :label="t('syncPage.fields.gistToken')"
          prop="gistToken"
        >
          <input
            class="nut-input-text"
            v-model.trim="form.gistToken"
            type="password"
            autocomplete="off"
            spellcheck="false"
            data-1p-ignore
          />
        </nut-form-item>
        <!-- githubApiUrl -->
        <nut-form-item
          :label="t('syncPage.fields.githubApiUrl')"
          prop="githubApiUrl"
        >
          <input
            class="nut-input-text"
            v-model.trim="form.githubApiUrl"
            type="text"
            autocomplete="off"
            spellcheck="false"
          />
        </nut-form-item>
      </template>
      <template v-else>
        <!-- s3Endpoint -->
        <nut-form-item
          :label="t('syncPage.fields.s3Endpoint')"
          prop="s3Endpoint"
        >
          <input
            class="nut-input-text"
            v-model.trim="form.s3Endpoint"
            type="text"
            autocapitalize="off"
            autocomplete="off"
            spellcheck="false"
            placeholder="https://s3.us-east-1.amazonaws.com"
          />
        </nut-form-item>
        <!-- s3Region / s3Bucket -->
        <nut-form-item
          :label="t('syncPage.fields.s3Region')"
          prop="s3Region"
        >
          <input
            class="nut-input-text"
            v-model.trim="form.s3Region"
            type="text"
            autocomplete="off"
            spellcheck="false"
            placeholder="us-east-1"
          />
        </nut-form-item>
        <nut-form-item
          :label="t('syncPage.fields.s3Bucket')"
          prop="s3Bucket"
        >
          <input
            class="nut-input-text"
            v-model.trim="form.s3Bucket"
            type="text"
            autocomplete="off"
            spellcheck="false"
          />
        </nut-form-item>
        <!-- s3AccessKeyId -->
        <nut-form-item
          :label="t('syncPage.fields.s3AccessKeyId')"
          prop="s3AccessKeyId"
        >
          <input
            class="nut-input-text"
            v-model.trim="form.s3AccessKeyId"
            type="text"
            autocomplete="off"
            spellcheck="false"
            data-1p-ignore
          />
        </nut-form-item>
        <!-- s3SecretAccessKey -->
        <nut-form-item
          :label="t('syncPage.fields.s3SecretAccessKey')"
          prop="s3SecretAccessKey"
        >
          <input
            class="nut-input-text"
            v-model.trim="form.s3SecretAccessKey"
            type="password"
            autocomplete="off"
            spellcheck="false"
            data-1p-ignore
          />
        </nut-form-item>
      </template>
    </nut-form>

    <div class="bottom-btn-wrapper">
      <nut-button
        v-if="isEditMode"
        @click="submitDelete"
        class="compare-btn btn"
        plain
        shape="square"
      >
        <font-awesome-icon icon="fa-solid fa-trash-can" />
        {{ t('syncPage.delete') }}
      </nut-button>
      <nut-button
        @click="submit"
        class="submit-btn btn"
        :class="{ 'full-btn': !isEditMode }"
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
import { computed, reactive, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useCloudflareApi } from '@/api/app';
import { useAppNotifyStore } from '@/store/appNotify';
import { useSubsStore } from '@/store/subs';

const ID_PATTERN = /^[\p{L}\p{N}_.-]{1,100}$/u;

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const api = useCloudflareApi();
const { showNotify } = useAppNotifyStore();
const subsStore = useSubsStore();

const configName = computed(() => String(route.params.id || 'UNTITLED'));
const isEditMode = computed(() => configName.value !== 'UNTITLED');

const form = reactive({
  type: 'gist' as 'gist' | 's3',
  id: '',
  name: '',
  gistToken: '',
  githubApiUrl: '',
  s3Endpoint: '',
  s3Region: '',
  s3Bucket: '',
  s3AccessKeyId: '',
  s3SecretAccessKey: '',
});

const init = async () => {
  if (!isEditMode.value) return;
  try {
    const response = await api.getPlatformOne(configName.value);
    const data = (response?.data as any)?.data || {};
    Object.assign(form, {
      type: data.type === 's3' ? 's3' : 'gist',
      id: data.id || '',
      name: data.name || '',
      gistToken: data.gistToken || '',
      githubApiUrl: data.githubApiUrl || '',
      s3Endpoint: data.s3Endpoint || '',
      s3Region: data.s3Region || '',
      s3Bucket: data.s3Bucket || '',
      s3AccessKeyId: data.s3AccessKeyId || '',
      s3SecretAccessKey: data.s3SecretAccessKey || '',
    });
  } catch {
    router.replace('/404');
  }
};

const buildPayload = () => ({
  id: form.id,
  name: form.name,
  type: form.type,
  gistToken: form.gistToken,
  githubApiUrl: form.githubApiUrl,
  s3Endpoint: form.s3Endpoint,
  s3Region: form.s3Region,
  s3Bucket: form.s3Bucket,
  s3AccessKeyId: form.s3AccessKeyId,
  s3SecretAccessKey: form.s3SecretAccessKey,
});

const validateForm = () => {
  if (!ID_PATTERN.test(form.id)) return t('syncPage.platformFields.idHint');
  return '';
};

const submit = async () => {
  const invalid = validateForm();
  if (invalid) {
    Toast.fail(invalid);
    return;
  }
  Toast.loading(t('filesPage.notify.saved'), {
    id: 'platformEditorSubmit',
    cover: true,
    duration: 1500,
  });
  try {
    const payload = buildPayload();
    if (isEditMode.value) {
      await api.editPlatform(configName.value, payload);
    } else {
      await api.createPlatform(payload);
    }
    Toast.hide('platformEditorSubmit');
    await subsStore.fetchSubsData();
    showNotify({ type: 'success', title: t('filesPage.notify.saved') });
    router.replace('/sync');
  } catch (error) {
    Toast.hide('platformEditorSubmit');
    notifyError(error);
  }
};

const submitDelete = () => {
  api.deletePlatform(configName.value)
    .then(async () => {
      showNotify({ type: 'success', title: t('syncPage.notify.deleted') });
      await subsStore.fetchSubsData();
      router.replace('/sync');
    })
    .catch((error: unknown) => {
      notifyError(error);
    });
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
  .full-btn { width: 100%; }
}
</style>
