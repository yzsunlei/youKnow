<script setup lang="ts">
import { onMounted } from 'vue';
import { useAppStore } from '../stores/app';
const store = useAppStore();

onMounted(async () => {
  const report = await store.invoke('system:doctor');
  if (report && typeof report === 'object') store.doctor = report as Record<string, unknown>;
});
</script>

<template>
  <section>
    <h1>youKnow · AI 学习工作台</h1>
    <p>M0 基线：工程骨架与环境诊断。对话、资料与笔记将在后续里程碑启用。</p>
    <pre v-if="store.doctor">{{ store.doctor.node }} · {{ store.doctor.dsh }}</pre>
  </section>
</template>
