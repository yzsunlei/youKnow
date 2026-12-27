<script setup lang="ts">
/** 用量简表：断网可用，纯本地业务库查询；成本为整数微元。 */
import { onMounted, ref } from 'vue';
import { useAppStore } from '../../stores/app';

interface Row { day: string; model: string; purpose: string; tokensIn: number; tokensOut: number; costMicro: number }
interface Summary { rows: Row[]; totals: { tokensIn: number; tokensOut: number; costMicro: number } }
const store = useAppStore();
const data = ref<Summary | null>(null);

async function refresh(): Promise<void> {
  const res = await store.invoke('usage:summary', {});
  if (res && typeof res === 'object') data.value = res as Summary;
}
onMounted(refresh);
defineExpose({ refresh });
</script>

<template>
  <section class="usage">
    <h4>用量 <button type="button" @click="refresh">刷新</button></h4>
    <table v-if="data">
      <thead><tr><th>日</th><th>模型</th><th>入</th><th>出</th><th>成本(微元)</th></tr></thead>
      <tbody>
        <tr v-for="(r, i) in data.rows" :key="i">
          <td>{{ r.day }}</td><td>{{ r.model }}</td><td>{{ r.tokensIn }}</td><td>{{ r.tokensOut }}</td><td>{{ r.costMicro }}</td>
        </tr>
      </tbody>
      <tfoot v-if="data.rows.length"><tr><td colspan="2">合计</td><td>{{ data.totals.tokensIn }}</td><td>{{ data.totals.tokensOut }}</td><td>{{ data.totals.costMicro }}</td></tr></tfoot>
    </table>
    <p v-if="data && !data.rows.length">暂无用量记录</p>
  </section>
</template>

<style scoped>
.usage { font-size: 12px; }
h4 { margin: 0 0 6px; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; border-bottom: 1px solid rgba(128,128,128,.2); padding: 3px; }
tfoot { font-weight: 600; }
</style>
