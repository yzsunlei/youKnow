<script setup lang="ts">
/** 引用回指：点击引用按 chunkIds 从业务库取回切块，不依赖会话日志自由文本。 */
import { ref } from 'vue';
import { useAppStore } from '../../stores/app';

interface Citation { sourceId: string; passageId: string; anchor: string; title: string; text: string }
const props = withDefaults(defineProps<{ citations?: Citation[] }>(), { citations: () => [] });
const store = useAppStore();
const detail = ref<Citation | null>(null);

async function jump(c: Citation): Promise<void> {
  const res = await store.invoke('source:search', { workspaceId: 'default', chunkIds: [c.passageId], limit: 1 });
  if (res && typeof res === 'object') {
    const pack = res as { citations: Citation[] };
    detail.value = pack.citations[0] ?? c;
  }
}
defineExpose({ clear: () => { detail.value = null; } });
</script>

<template>
  <section class="citation-list">
    <h4>引用回指 <span v-if="props.citations.length">{{ props.citations.length }} 条</span></h4>
    <ul>
      <li v-for="c in props.citations" :key="c.passageId">
        <button type="button" @click="jump(c)"><code>{{ c.anchor }}</code> {{ c.title }}</button>
      </li>
    </ul>
    <p v-if="!props.citations.length" class="empty">带引用追问后展示 citation 锚点</p>
    <article v-if="detail" class="detail">
      <strong>{{ detail.title }} · {{ detail.anchor }}</strong>
      <p>{{ detail.text }}</p>
      <small>{{ detail.passageId }}</small>
    </article>
  </section>
</template>

<style scoped>
.citation-list { font-size: 12px; }
h4 { margin: 8px 0 4px; }
h4 span { opacity: .6; }
ul { list-style: none; padding: 0; margin: 0; }
li button { font-size: 11px; text-align: left; width: 100%; }
.detail { border: 1px solid rgba(128,128,128,.35); border-radius: 6px; padding: 8px; margin-top: 6px; white-space: pre-wrap; }
.empty { opacity: .6; }
</style>
