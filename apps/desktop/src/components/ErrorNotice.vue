<script setup lang="ts">
import { useAppStore } from '../stores/app';
const store = useAppStore();
</script>

<template>
  <div v-if="store.error" class="error-notice" role="alert">
    <span>{{ store.error }}</span>
    <button type="button" @click="store.clearError()">关闭</button>
  </div>
</template>

<style scoped>
.error-notice { position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); padding: 10px 16px; }
</style>
