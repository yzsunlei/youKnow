<script setup lang="ts">
/** M1 对话工作台：单通道流式 + 步骤 / 工具卡片 + 分组分支 + 模型配置 + 用量。 */
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useAppStore } from '../stores/app';
import ChunkStream from '../components/chat/ChunkStream.vue';
import StepTimeline from '../components/chat/StepTimeline.vue';
import ToolCard from '../components/chat/ToolCard.vue';
import ApprovalCard from '../components/chat/ApprovalCard.vue';
import ConversationGroups from '../components/chat/ConversationGroups.vue';
import ModelConfigPanel from '../components/chat/ModelConfigPanel.vue';
import UsageSummary from '../components/chat/UsageSummary.vue';
import CitationList from '../components/chat/CitationList.vue';

interface Chunk { sessionId: string; type: string; text?: string }
interface Card { callId: string; name: string; args: unknown; result: unknown; status: 'pending' | 'done' }
interface Step { seq: number; type: string; label: string; ts: number }
interface Group { groupId: string; sessions: unknown[] }
interface View { messages: unknown[]; toolCards: Card[]; steps: Step[]; eventCount: number; groups?: Group[] }
interface Citation { sourceId: string; passageId: string; anchor: string; title: string; text: string }

const store = useAppStore();
const prompt = ref('');
const citationQuery = ref('');
const citations = ref<Citation[]>([]);
const sessionId = ref('');
const chunks = ref<Chunk[]>([]);
const cards = ref<Card[]>([]);
const steps = ref<Step[]>([]);
const groups = ref<Group[]>([]);
const events = ref(0);
const status = ref('idle');
const approval = ref<{ requestId: string; callId: string; tool: string } | null>(null);
let offChunk = () => {};
let offSynced = () => {};

async function refreshGroups(): Promise<void> {
  const view = sessionId.value ? await store.invoke('chat:replay', { sessionId: sessionId.value }) : null;
  if (view && typeof view === 'object' && Array.isArray((view as View).groups)) {
    groups.value = (view as View).groups as Group[];
  }
}
async function start(): Promise<void> {
  if (!prompt.value.trim()) return;
  chunks.value = [];
  const res = await store.invoke('chat:start', {
    workspaceId: 'default', prompt: prompt.value,
    ...(citationQuery.value.trim() ? { citationQuery: citationQuery.value.trim() } : {}),
  });
  if (res && typeof res === 'object') {
    sessionId.value = (res as { sessionId: string }).sessionId;
    status.value = 'running';
    prompt.value = '';
    await refreshGroups();
  }
}
async function cancel(): Promise<void> {
  if (!sessionId.value) return;
  await store.invoke('chat:cancel', { sessionId: sessionId.value });
  status.value = 'closed';
  chunks.value = [];
}
async function resume(id = sessionId.value): Promise<void> {
  if (!id) return;
  sessionId.value = id;
  await store.invoke('chat:resume', { sessionId: id });
  status.value = 'idle';
}
async function fork(id: string): Promise<void> {
  const res = await store.invoke('chat:fork', { sessionId: id });
  if (res && typeof res === 'object') sessionId.value = (res as { sessionId: string }).sessionId;
  await refreshGroups();
}
async function replay(id: string): Promise<void> {
  sessionId.value = id;
  const view = await store.invoke('chat:replay', { sessionId: id });
  if (view && typeof view === 'object') {
    const v = view as View;
    events.value = v.eventCount;
    cards.value = v.toolCards;
    steps.value = v.steps;
    const pack = v.toolCards.find((c) => c.callId === 'search-context')?.result as { citations?: Citation[] } | null;
    citations.value = pack?.citations ?? [];
    if (Array.isArray(v.groups)) groups.value = v.groups;
  }
}
function decide(outcome: 'allowed-once' | 'rejected'): void {
  approval.value = null;
  status.value = outcome === 'allowed-once' ? 'running' : 'idle';
}

onMounted(async () => {
  offChunk = store.on('agent:chunk', (payload) => {
    const c = payload as Chunk;
    if (sessionId.value && c.sessionId !== sessionId.value) return;
    chunks.value = [...chunks.value, c];
  });
  offSynced = store.on('session:synced', (payload) => {
    const p = payload as { eventCount: number; reset?: boolean };
    events.value = p.eventCount;
    if (p.reset) status.value = 'closed';
  });
  const report = await store.invoke('system:doctor');
  if (report && typeof report === 'object') store.doctor = report as Record<string, unknown>;
  await refreshGroups();
});
onBeforeUnmount(() => { offChunk(); offSynced(); });
</script>

<template>
  <section class="workbench">
    <header>
      <h1>youKnow · 对话工作台</h1>
      <span class="badge">{{ status }} · {{ events }} 事件</span>
    </header>

    <div class="composer">
      <input v-model="prompt" placeholder="提问…" @keyup.enter="start" />
      <input v-model="citationQuery" placeholder="引用检索词（可选）" />
      <button type="button" :disabled="status === 'running'" @click="start">发起</button>
      <button type="button" :disabled="!sessionId" @click="cancel">取消</button>
      <button type="button" :disabled="!sessionId" @click="resume()">继续</button>
    </div>

    <ApprovalCard :request="approval" @decide="decide" />
    <ChunkStream :chunks="chunks" />

    <div class="columns">
      <div>
        <h4>工具卡片</h4>
        <ToolCard v-for="c in cards" :key="c.callId" :card="c" />
        <p v-if="!cards.length" class="empty">由原始 call/result 事件推导</p>
      </div>
      <div>
        <h4>步骤时间线</h4>
        <StepTimeline :steps="steps" />
        <CitationList :citations="citations" />
      </div>
      <div>
        <h4>会话分组与分支</h4>
        <ConversationGroups :groups="groups" :active-id="sessionId" @resume="resume" @fork="fork" @replay="replay" />
        <ModelConfigPanel />
        <UsageSummary />
      </div>
    </div>
  </section>
</template>

<style scoped>
.workbench { display: flex; flex-direction: column; gap: 10px; }
header { display: flex; align-items: baseline; gap: 12px; }
h1 { font-size: 18px; margin: 0; }
h4 { font-size: 12px; margin: 8px 0 4px; }
.badge { font-size: 11px; opacity: .65; }
.composer { display: flex; gap: 6px; }
.composer input { flex: 1; padding: 5px; }
.columns { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; }
.empty { font-size: 11px; opacity: .6; }
</style>
