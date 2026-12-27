<script setup lang="ts">
/** 思维导图预览：节点树按 mindmap-1 字段渲染，HTML 复用 03 的静态预览骨架。 */
import PreviewFrame from '../chat/PreviewFrame.vue';

interface Node { id: string; label: string; parentId: string; anchor?: string }
defineProps<{ content: { title: string; nodes: Node[]; html: string } }>();
</script>

<template>
  <section class="mindmap-preview">
    <h3>{{ content.title }}</h3>
    <ul class="nodes">
      <li v-for="n in content.nodes" :key="n.id">
        <code>{{ n.anchor }}</code> {{ n.label }}
        <span v-if="n.parentId" class="parent">← {{ n.parentId }}</span>
      </li>
    </ul>
    <PreviewFrame mode="html" :html="content.html" />
  </section>
</template>

<style scoped>
.mindmap-preview { font-size: 12px; }
h3 { font-size: 13px; margin: 0 0 6px; }
.nodes { list-style: none; padding: 0; margin: 0 0 8px; }
.nodes li { padding: 2px 0; }
.parent { opacity: .55; }
</style>
