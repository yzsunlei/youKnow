<script setup lang="ts">
/** 创作产物视图：工具清单来自 patch 显隐配置，预览按 previewKey 查组件表，不解析自由文本。 */
import { onMounted, onUnmounted, ref, type Component } from 'vue';
import { useAppStore } from '../stores/app';
import PreviewFrame from '../components/chat/PreviewFrame.vue';
import QuizPreview from '../components/artifacts/QuizPreview.vue';
import FlashcardsPreview from '../components/artifacts/FlashcardsPreview.vue';
import MindmapPreview from '../components/artifacts/MindmapPreview.vue';

interface ToolItem { id: string; form: string; preview: string; dangerous: boolean }
interface Item { id: string; toolId: string; schemaVersion: string; previewKey: string | null; createdAt: number | null }
interface Preview { id: string; toolId: string; schemaVersion: string; previewKey: string | null; content: Record<string, unknown>; replay: { prompt: { version: number; purpose: string; body: string } } | null }

const PREVIEWS: Record<string, Component> = {
  quiz: QuizPreview,
  flashcards: FlashcardsPreview,
  mindmap: MindmapPreview,
};

const store = useAppStore();
const tools = ref<ToolItem[]>([]);
const items = ref<Item[]>([]);
const toolId = ref('');
const material = ref('');
const title = ref('');
const count = ref(3);
const approvalOutcome = ref('allowed-once');
const enforcement = ref('full');
const preview = ref<Preview | null>(null);
const notice = ref('');
let unsubscribe: () => void = () => {};

async function refresh(): Promise<void> {
  const data = await store.invoke('artifacts:list', { workspaceId: 'default' });
  if (data && typeof data === 'object') {
    const d = data as { items: Item[]; tools: ToolItem[] };
    items.value = d.items;
    tools.value = d.tools;
    if (!toolId.value && d.tools.length) toolId.value = d.tools[0]?.id ?? '';
  }
}
async function run(): Promise<void> {
  notice.value = '';
  const res = await store.invoke('artifacts:run', {
    toolId: toolId.value, material: material.value,
    ...(title.value ? { title: title.value } : {}), count: count.value, workspaceId: 'default',
    approvalOutcome: approvalOutcome.value, enforcement: enforcement.value,
  });
  if (res && typeof res === 'object') {
    const r = res as { id: string; steps: string[]; auditInTranscript: number };
    notice.value = `已生成 ${r.id} · ${r.steps.join(' → ')} · 审计进 transcript ${r.auditInTranscript}`;
    await refresh();
    await open(r.id);
  }
}
async function open(id: string): Promise<void> {
  const res = await store.invoke('artifacts:preview', { id });
  if (res && typeof res === 'object') preview.value = res as Preview;
}
onMounted(() => {
  void refresh();
  unsubscribe = store.on('artifact:ready', () => { void refresh(); });
});
onUnmounted(() => unsubscribe());
</script>

<template>
  <section class="artifacts-view">
    <h2>创作工具</h2>
    <div class="run-bar">
      <label>工具 <select v-model="toolId">
        <option v-for="t in tools" :key="t.id" :value="t.id">{{ t.id }} · {{ t.form }}{{ t.dangerous ? ' · 需审批' : '' }}</option>
      </select></label>
      <label>数量 <input v-model.number="count" type="number" min="1" max="12" /></label>
      <label>审批 <select v-model="approvalOutcome">
        <option value="allowed-once">allowed-once</option>
        <option value="rejected">rejected</option>
        <option value="cancelled">cancelled</option>
        <option value="unavailable">unavailable</option>
      </select></label>
      <label>强制完整性 <select v-model="enforcement">
        <option value="full">full</option>
        <option value="partial">partial</option>
      </select></label>
      <input v-model="title" placeholder="导图标题（可选）" />
      <textarea v-model="material" placeholder="材料文本：从资料切块或自撰内容粘贴" rows="3" />
      <button type="button" @click="run">生成</button>
      <span v-if="notice" class="notice">{{ notice }}</span>
    </div>

    <div class="columns">
      <div class="list">
        <h3>产物列表</h3>
        <ul>
          <li v-for="it in items" :key="it.id">
            <button type="button" @click="open(it.id)">{{ it.toolId }} · {{ it.schemaVersion }}</button>
          </li>
        </ul>
        <p v-if="!items.length" class="empty">暂无产物</p>
      </div>
      <div v-if="preview" class="detail">
        <h3>预览 · {{ preview.schemaVersion }}</h3>
        <component :is="PREVIEWS[preview.previewKey ?? '']" v-if="PREVIEWS[preview.previewKey ?? '']" :content="preview.content" />
        <PreviewFrame v-else :text="JSON.stringify(preview.content, null, 2)" />
        <div v-if="preview.replay" class="replay">
          <code>重放：{{ preview.schemaVersion }} · 提示词 v{{ preview.replay.prompt.version }} · {{ preview.replay.prompt.purpose }}</code>
          <p>{{ preview.replay.prompt.body }}</p>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.artifacts-view { display: flex; flex-direction: column; gap: 10px; font-size: 12px; }
h2 { font-size: 16px; margin: 0; }
h3 { font-size: 13px; margin: 0 0 6px; }
.run-bar { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.run-bar label { display: flex; gap: 4px; align-items: center; }
textarea { width: 100%; }
.notice { color: #2a7; }
.columns { display: grid; grid-template-columns: 220px 1fr; gap: 12px; }
.list ul { list-style: none; padding: 0; margin: 0; }
.list li { padding: 2px 0; }
.list button { width: 100%; text-align: left; padding: 4px 6px; border: 1px solid rgba(128,128,128,.25); border-radius: 4px; background: transparent; cursor: pointer; }
.replay { margin-top: 8px; padding: 6px; border-top: 1px solid rgba(128,128,128,.2); }
.replay p { opacity: .7; margin: 4px 0 0; }
.empty { opacity: .6; }
</style>
