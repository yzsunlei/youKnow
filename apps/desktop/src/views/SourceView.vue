<script setup lang="ts">
/** 资料视图：导入列表与失败提示、基础检索与引用锚点展示；全部本地完成，断网可用。 */
import { onMounted, ref } from 'vue';
import { useAppStore } from '../stores/app';

interface Row { id: string; title: string; kind: string; license_note: string | null; content_hash: string }
interface Citation { sourceId: string; passageId: string; anchor: string; title: string; text: string }
interface Pack { citations: Citation[]; sourceIds: string[]; passageIds: string[]; elapsedMs: number }

const store = useAppStore();
const rows = ref<Row[]>([]);
const path = ref('');
const content = ref('');
const title = ref('');
const licenseNote = ref('');
const query = ref('');
const pack = ref<Pack | null>(null);
const notice = ref('');

async function refresh(): Promise<void> {
  const data = await store.invoke('source:list', { workspaceId: 'default' });
  if (Array.isArray(data)) rows.value = data as Row[];
}
async function importFile(): Promise<void> {
  notice.value = '';
  const res = await store.invoke('source:import', {
    workspaceId: 'default', path: path.value,
    ...(content.value ? { content: content.value } : {}),
    ...(title.value ? { title: title.value } : {}),
    ...(licenseNote.value ? { licenseNote: licenseNote.value } : {}),
  });
  if (res && typeof res === 'object') {
    const r = res as { duplicate: boolean; chunkCount: number };
    notice.value = r.duplicate ? '内容哈希已存在，已去重' : `导入成功，切块 ${r.chunkCount} 段`;
    path.value = ''; content.value = '';
    await refresh();
  }
}
async function remove(id: string): Promise<void> {
  await store.invoke('source:remove', { sourceId: id });
  await refresh();
}
async function search(): Promise<void> {
  const res = await store.invoke('source:search', { workspaceId: 'default', query: query.value, limit: 5 });
  if (res && typeof res === 'object') pack.value = res as Pack;
}
onMounted(refresh);
</script>

<template>
  <section class="source-view">
    <h2>资料</h2>
    <div class="import">
      <input v-model="path" placeholder="本机文件路径（.md / .txt / .pdf）" />
      <input v-model="title" placeholder="标题（可选）" />
      <input v-model="licenseNote" placeholder="来源登记 / license_note（可选）" />
      <textarea v-model="content" placeholder="或粘贴文本内容（自测 / 无文件时）" rows="3" />
      <button type="button" @click="importFile">导入</button>
      <span v-if="notice" class="notice">{{ notice }}</span>
    </div>

    <div class="search">
      <input v-model="query" placeholder="基础检索词" @keyup.enter="search" />
      <button type="button" @click="search">检索</button>
      <span v-if="pack" class="meta">{{ pack.citations.length }} 条引用 · {{ pack.elapsedMs }}ms</span>
    </div>
    <ul v-if="pack" class="citations">
      <li v-for="c in pack.citations" :key="c.passageId">
        <code>{{ c.anchor }}</code> {{ c.title }}：{{ c.text.slice(0, 120) }}
      </li>
    </ul>

    <h3>资料列表</h3>
    <table>
      <thead><tr><th>标题</th><th>类型</th><th>来源登记</th><th>哈希</th><th></th></tr></thead>
      <tbody>
        <tr v-for="r in rows" :key="r.id">
          <td>{{ r.title }}</td><td>{{ r.kind }}</td><td>{{ r.license_note || '—' }}</td>
          <td><code>{{ r.content_hash?.slice(0, 10) }}</code></td>
          <td><button type="button" @click="remove(r.id)">移除</button></td>
        </tr>
      </tbody>
    </table>
    <p v-if="!rows.length" class="empty">暂无资料</p>
  </section>
</template>

<style scoped>
.source-view { display: flex; flex-direction: column; gap: 10px; font-size: 12px; }
h2 { font-size: 16px; margin: 0; }
h3 { font-size: 13px; margin: 6px 0 0; }
.import, .search { display: flex; flex-wrap: wrap; gap: 6px; align-items: flex-start; }
.import input { flex: 1 1 180px; }
textarea { width: 100%; }
.notice { color: #2a7; }
.meta { opacity: .65; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; border-bottom: 1px solid rgba(128,128,128,.2); padding: 4px; }
.citations { list-style: none; padding: 0; margin: 0; }
.citations li { padding: 3px 0; border-bottom: 1px solid rgba(128,128,128,.2); }
.empty { opacity: .6; }
</style>
