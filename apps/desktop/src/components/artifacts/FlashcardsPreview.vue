<script setup lang="ts">
/** 闪卡预览：按 flashcards-1 结构化字段渲染，翻面只在本地状态里切换。 */
import { ref } from 'vue';

interface Card { front: string; back: string; anchor?: string }
defineProps<{ content: { title: string; cards: Card[] } }>();
const flipped = ref<Record<number, boolean>>({});
function toggle(i: number): void {
  flipped.value = { ...flipped.value, [i]: !flipped.value[i] };
}
</script>

<template>
  <section class="cards-preview">
    <h3>{{ content.title }}</h3>
    <div class="cards">
      <button v-for="(c, i) in content.cards" :key="i" type="button" class="card" @click="toggle(i)">
        <span class="face">{{ flipped[i] ? c.back : c.front }}</span>
        <code v-if="c.anchor">{{ c.anchor }}</code>
      </button>
    </div>
    <p class="hint">点击卡片翻面</p>
  </section>
</template>

<style scoped>
.cards-preview { font-size: 12px; }
h3 { font-size: 13px; margin: 0 0 6px; }
.cards { display: flex; flex-wrap: wrap; gap: 8px; }
.card { width: 160px; min-height: 72px; display: flex; flex-direction: column; gap: 4px; text-align: left; padding: 8px; border: 1px solid rgba(128,128,128,.35); border-radius: 6px; background: transparent; cursor: pointer; }
.face { font-size: 12px; }
code { opacity: .6; }
.hint { opacity: .6; margin: 4px 0 0; }
</style>
