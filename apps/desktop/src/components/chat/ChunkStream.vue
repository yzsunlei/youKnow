<script setup lang="ts">
/** `agent:chunk` 单通道流式组件：按类型分发，展示层状态不产生 SessionEvent。 */
import { computed } from 'vue';

interface Chunk { type: string; text?: string }
const props = withDefaults(defineProps<{ chunks?: Chunk[]; reasoning?: string }>(), {
  chunks: () => [],
  reasoning: '',
});

const text = computed(() => props.chunks
  .filter((c) => c.type === 'text-delta')
  .map((c) => c.text ?? '')
  .join(''));
const reasoningText = computed(() => props.reasoning || props.chunks
  .filter((c) => c.type === 'reasoning-delta')
  .map((c) => c.text ?? '')
  .join(''));
const counts = computed(() => {
  const acc: Record<string, number> = {};
  for (const c of props.chunks) acc[c.type] = (acc[c.type] ?? 0) + 1;
  return acc;
});
</script>

<template>
  <section class="chunk-stream" aria-label="流式回答">
    <div v-if="reasoningText" class="reasoning"><span>思考</span>{{ reasoningText }}</div>
    <div class="answer">{{ text || '（等待内核事件…）' }}</div>
    <footer>
      <span v-for="(n, type) in counts" :key="type">{{ type }} × {{ n }}</span>
    </footer>
  </section>
</template>

<style scoped>
.chunk-stream { display: flex; flex-direction: column; gap: 8px; min-height: 120px; }
.reasoning { padding: 8px; border-left: 3px solid #888; font-size: 12px; opacity: .75; white-space: pre-wrap; }
.reasoning span { display: block; font-weight: 600; }
.answer { white-space: pre-wrap; line-height: 1.6; }
footer { display: flex; gap: 10px; font-size: 11px; opacity: .6; }
</style>
