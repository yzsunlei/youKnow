<script setup lang="ts">
/** 自研工作台布局：图标栏 / 侧栏 / 主区 / 右栏，M0 只交付最小组件集。 */
const rails = [
  { key: 'workbench', label: '工作台', to: '/' },
  { key: 'source', label: '资料', to: '/source' },
  { key: 'notes', label: '笔记', to: '/notes' },
  { key: 'artifacts', label: '创作', to: '/artifacts' },
  { key: 'wiki', label: '知识库', to: '/wiki' },
  { key: 'agents', label: 'Agent', to: '/agents' },
  { key: 'advanced', label: '高级', to: '/advanced' },
  { key: 'settings', label: '设置', to: '/settings' },
];
</script>

<template>
  <div class="youknow-layout">
    <nav class="icon-rail" aria-label="图标栏">
      <router-link v-for="r in rails" :key="r.key" :to="r.to" :title="r.label">{{ r.label.slice(0, 1) }}</router-link>
    </nav>
    <aside class="sidebar">工作区</aside>
    <main class="main-area"><router-view /></main>
    <aside class="right-rail">上下文</aside>
  </div>
</template>

<style scoped>
.youknow-layout { display: grid; grid-template-columns: 56px 220px 1fr 260px; height: 100vh; }
.icon-rail, .sidebar, .main-area, .right-rail { padding: 12px; overflow: auto; }
.icon-rail { display: flex; flex-direction: column; gap: 8px; }
.icon-rail a { width: 32px; height: 32px; display: grid; place-items: center; text-decoration: none; border: 1px solid rgba(128,128,128,.35); border-radius: 5px; }
</style>
