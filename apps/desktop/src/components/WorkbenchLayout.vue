<script setup lang="ts">
/** 自研工作台布局：图标栏 / 侧栏 / 主区 / 右栏，M0 只交付最小组件集。 */
const rails = [
  { key: 'workbench', label: '工作台' },
  { key: 'source', label: '资料' },
  { key: 'notes', label: '笔记' },
  { key: 'settings', label: '设置' },
];
</script>

<template>
  <div class="youknow-layout">
    <nav class="icon-rail" aria-label="图标栏">
      <button v-for="r in rails" :key="r.key" type="button" :title="r.label">{{ r.label.slice(0, 1) }}</button>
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
.icon-rail button { width: 32px; height: 32px; }
</style>
