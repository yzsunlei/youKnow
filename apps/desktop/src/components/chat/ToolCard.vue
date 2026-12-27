<script setup lang="ts">
/** 工具卡片：由原始 call/result 事件推导，不另存消息副本。 */
interface Card { callId: string; name: string; args: unknown; result: unknown; status: 'pending' | 'done' }
defineProps<{ card: Card }>();
const brief = (v: unknown): string => (v === null || v === undefined ? '—' : JSON.stringify(v).slice(0, 160));
</script>

<template>
  <article class="tool-card" :data-status="card.status">
    <header><strong>{{ card.name }}</strong><span>{{ card.status }}</span></header>
    <div class="pair"><label>入参</label><code>{{ brief(card.args) }}</code></div>
    <div class="pair"><label>结果</label><code>{{ brief(card.result) }}</code></div>
    <footer>{{ card.callId }}</footer>
  </article>
</template>

<style scoped>
.tool-card { border: 1px solid rgba(128,128,128,.35); border-radius: 6px; padding: 8px; font-size: 12px; }
.tool-card[data-status='pending'] { border-style: dashed; }
header { display: flex; justify-content: space-between; margin-bottom: 6px; }
.pair { display: grid; grid-template-columns: 36px 1fr; gap: 6px; margin: 3px 0; }
label { opacity: .6; }
code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
footer { opacity: .5; font-family: monospace; font-size: 11px; }
</style>
