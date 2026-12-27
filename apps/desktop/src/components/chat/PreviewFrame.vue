<script setup lang="ts">
/** 03 产物预览骨架：文本 / 静态 HTML 两态；HTML 走 sandbox iframe，不执行脚本、不加载远端资源。 */
withDefaults(defineProps<{ mode?: 'text' | 'html'; text?: string; html?: string }>(), {
  mode: 'text', text: '', html: '',
});
</script>

<template>
  <div class="preview-frame">
    <pre v-if="mode !== 'html'" class="text-preview">{{ text }}</pre>
    <iframe v-else class="html-preview" sandbox="" :srcdoc="html" title="产物 HTML 预览" />
  </div>
</template>

<style scoped>
.preview-frame { border: 1px solid rgba(128,128,128,.3); border-radius: 5px; min-height: 120px; }
.text-preview { margin: 0; padding: 10px; white-space: pre-wrap; font-size: 12px; }
.html-preview { width: 100%; min-height: 160px; border: 0; background: #fff; }
</style>
