<script setup lang="ts">
/** 对话分组与分支：parentId 表达 fork 来源，操作只走 chat 域通道。 */
interface Header { sessionId: string; groupId: string; parentId?: string; status: string; inheritedEventCount: number }
interface Group { groupId: string; sessions: Header[] }
withDefaults(defineProps<{ groups?: Group[]; activeId?: string }>(), { groups: () => [], activeId: '' });
const emit = defineEmits<{
  resume: [sessionId: string];
  fork: [sessionId: string];
  replay: [sessionId: string];
}>();
</script>

<template>
  <div class="groups">
    <section v-for="g in groups" :key="g.groupId">
      <h4>{{ g.groupId }}</h4>
      <ul>
        <li v-for="s in g.sessions" :key="s.sessionId" :class="{ active: s.sessionId === activeId }">
          <span v-if="s.parentId" class="branch">↳ 继承 {{ s.inheritedEventCount }} 事件</span>
          <span class="id">{{ s.sessionId }}</span>
          <span class="status">{{ s.status }}</span>
          <span class="actions">
            <button type="button" @click="emit('resume', s.sessionId)">继续</button>
            <button type="button" @click="emit('fork', s.sessionId)">分支</button>
            <button type="button" @click="emit('replay', s.sessionId)">回放</button>
          </span>
        </li>
        <li v-if="!g.sessions.length" class="empty">暂无会话</li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
h4 { margin: 8px 0 4px; font-size: 12px; }
ul { list-style: none; padding: 0; margin: 0; }
li { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 11px; padding: 4px 0; }
li.active { font-weight: 600; }
.id { font-family: monospace; max-width: 130px; overflow: hidden; text-overflow: ellipsis; }
.status { opacity: .6; }
.branch { width: 100%; opacity: .7; }
.actions button { margin-right: 4px; font-size: 11px; }
.empty { opacity: .6; }
</style>
