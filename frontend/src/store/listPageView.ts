import { defineStore } from "pinia";

export const useListPageViewStore = defineStore("listPageViewStore", {
  state: () => {
    return {
      singleColumnLockRoutePath: "",
      // 订阅列表左上角「详细信息」开关：展开订阅链接、停用日期与停用操作
      showSubsDetails: false,
    };
  },
  getters: {
    hasSingleColumnLock: (state) => {
      return Boolean(state.singleColumnLockRoutePath);
    },
  },
  actions: {
    toggleSubsDetails() {
      this.showSubsDetails = !this.showSubsDetails;
    },
    lockToSingleColumn(routePath: string) {
      this.singleColumnLockRoutePath = routePath;
    },
    unlockSingleColumn(routePath?: string) {
      if (!routePath || this.singleColumnLockRoutePath === routePath) {
        this.singleColumnLockRoutePath = "";
      }
    },
  },
});
