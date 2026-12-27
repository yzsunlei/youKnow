import { defineStore } from 'pinia';
import { ref } from 'vue';

declare global {
  interface Window {
    youknow?: {
      invoke(channel: string, payload?: unknown): Promise<{ errCode: 0 | string; errMsg: string; data: unknown }>;
    };
  }
}

export const useAppStore = defineStore('app', () => {
  const error = ref('');
  const doctor = ref<Record<string, unknown> | null>(null);

  function clearError(): void {
    error.value = '';
  }

  /** 统一错误提示：只展示可读原因，不含 Key / 请求头 / 堆栈。 */
  async function invoke(channel: string, payload?: unknown): Promise<unknown> {
    const api = window.youknow;
    if (!api) {
      error.value = '桌面桥接不可用';
      return null;
    }
    const res = await api.invoke(channel, payload);
    if (res.errCode !== 0) {
      error.value = res.errMsg;
      return null;
    }
    return res.data;
  }

  return { error, doctor, clearError, invoke };
});
