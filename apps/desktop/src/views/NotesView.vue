<script setup lang="ts">
/** 笔记视图：Markdown 基本编辑与保存，落业务库并关联 session_id；不改会话日志。 */
import { onMounted, ref } from 'vue';
import { useAppStore } from '../stores/app';

interface Note { id: string; title: string; body: string; sessionId: string | null; updatedAt: number }
const store = useAppStore();
const rows = ref<Note[]>([]);
const id = ref('');
const title = ref('');
const body = ref('');
const sessionId = ref('');
const notice = ref('');

async function refresh(): Promise<void> {
  const data = await store.invoke('notes:list', { workspaceId: 'default' });
  if (Array.isArray(data)) rows.value = data as Note[];
}
async function save(): Promise<void> {
  const res = await store.invoke('notes:save', {
    ...(id.value ? { id: id.value } : {}),
    workspaceId: 'default', title: title.value, body: body.value,
    ...(sessionId.value ? { sessionId: sessionId.value } : {}),
  });
  if (res && typeof res === 'object') {
    id.value = (res as { noteId: string }).noteId;
    notice.value = '已保存';
    await refresh();
  }
}
function edit(n: Note): void {
  id.value = n.id; title.value = n.title; body.value = n.body; sessionId.value = n.sessionId ?? '';
}
function reset(): void {
  id.value = ''; title.value = ''; body.value = ''; sessionId.value = ''; notice.value = '';
}
onMounted(refresh);
</script>

<template>
  <section class="notes-view">
    <h2>笔记</h2>
    <div class="editor">
      <input v-model="title" placeholder="标题" />
      <input v-model="sessionId" placeholder="关联 session_id（可选）" />
      <textarea v-model="body" rows="10" placeholder="Markdown 正文" />
      <div>
        <button type="button" @click="save">保存</button>
        <button type="button" @click="reset">新建</button>
        <span v-if="notice" class="notice">{{ notice }}</span>
      </div>
    </div>
    <h3>笔记列表</h3>
    <ul>
      <li v-for="n in rows" :key="n.id">
        <button type="button" @click="edit(n)">{{ n.title }}</button>
        <span v-if="n.sessionId" class="session">↳ {{ n.sessionId }}</span>
      </li>
    </ul>
    <p v-if="!rows.length" class="empty">暂无笔记</p>
  </section>
</template>

<style scoped>
.notes-view { display: flex; flex-direction: column; gap: 10px; font-size: 12px; }
h2 { font-size: 16px; margin: 0; }
h3 { font-size: 13px; margin: 6px 0 0; }
.editor { display: flex; flex-direction: column; gap: 6px; }
textarea, input { font-size: 12px; padding: 4px; }
.notice { color: #2a7; margin-left: 8px; }
.session { opacity: .6; font-family: monospace; margin-left: 8px; }
ul { list-style: none; padding: 0; margin: 0; }
li { padding: 3px 0; border-bottom: 1px solid rgba(128,128,128,.2); }
.empty { opacity: .6; }
</style>
