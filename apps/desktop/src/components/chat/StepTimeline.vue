<script setup lang="ts">
/** 步骤时间线：从事件派生视图渲染，不写会话日志。 */
interface Step { seq: number; type: string; label: string; ts: number }
withDefaults(defineProps<{ steps?: Step[] }>(), { steps: () => [] });
</script>

<template>
  <ol class="step-timeline" aria-label="步骤时间线">
    <li v-for="s in steps" :key="s.seq">
      <span class="seq">#{{ s.seq }}</span>
      <span class="type">{{ s.type }}</span>
      <span class="label">{{ s.label }}</span>
    </li>
    <li v-if="!steps.length" class="empty">暂无步骤</li>
  </ol>
</template>

<style scoped>
.step-timeline { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.step-timeline li { display: grid; grid-template-columns: 44px 110px 1fr; gap: 6px; padding: 3px 0; border-bottom: 1px solid rgba(128,128,128,.2); }
.seq { opacity: .55; }
.type { font-family: monospace; }
.label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.empty { display: block; opacity: .6; border: 0; }
</style>
