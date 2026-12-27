<script setup lang="ts">
/** 审批卡形态：四值结果只有 allowed-once 放行，其余一律 fail closed。 */
interface Request { requestId: string; callId: string; tool: string; reason?: string }
defineProps<{ request: Request | null }>();
const emit = defineEmits<{ decide: [outcome: 'allowed-once' | 'rejected'] }>();
</script>

<template>
  <aside v-if="request" class="approval-card" aria-label="审批请求">
    <strong>需要批准：{{ request.tool }}</strong>
    <p>{{ request.reason || '该操作需要一次性批准' }}</p>
    <p class="note">rejected / cancelled / unavailable 一律按未批准处理，且不进入会话日志正文。</p>
    <div>
      <button type="button" @click="emit('decide', 'allowed-once')">允许一次</button>
      <button type="button" @click="emit('decide', 'rejected')">拒绝</button>
    </div>
  </aside>
</template>

<style scoped>
.approval-card { border: 1px solid #c90; border-radius: 6px; padding: 10px; font-size: 12px; }
.note { opacity: .65; font-size: 11px; }
button { margin-right: 8px; }
</style>
