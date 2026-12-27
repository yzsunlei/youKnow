<script setup lang="ts">
/** 模型配置面板：两类 provider 经 ctx.llm 适配器 seam 配置，Key 不回显、不入渲染数据。 */
import { onMounted, ref } from 'vue';
import { useAppStore } from '../../stores/app';

interface PublicConfig {
  id: string; kind: 'openai-compatible' | 'local'; label: string;
  model: string; baseUrl?: string; hasCredential: boolean;
}
const store = useAppStore();
const list = ref<PublicConfig[]>([]);
const kind = ref<'openai-compatible' | 'local'>('local');
const id = ref('local-ollama');
const label = ref('本机模型');
const model = ref('qwen2.5:7b');
const baseUrl = ref('http://127.0.0.1:11434');
const secret = ref('');

async function refresh(): Promise<void> {
  const data = await store.invoke('providers:list');
  if (Array.isArray(data)) list.value = data as PublicConfig[];
}
async function save(): Promise<void> {
  await store.invoke('providers:save', {
    config: {
      id: id.value, kind: kind.value, label: label.value, model: model.value,
      ...(baseUrl.value ? { baseUrl: baseUrl.value } : {}),
    },
    ...(secret.value ? { secret: secret.value } : {}),
  });
  secret.value = '';
  await refresh();
}
onMounted(refresh);
</script>

<template>
  <section class="model-config">
    <h4>模型配置</h4>
    <label>类型
      <select v-model="kind">
        <option value="local">本地模型</option>
        <option value="openai-compatible">OpenAI-compatible</option>
      </select>
    </label>
    <label>标识 <input v-model="id" /></label>
    <label>名称 <input v-model="label" /></label>
    <label>模型 <input v-model="model" /></label>
    <label>Base URL <input v-model="baseUrl" /></label>
    <label>Key（仅提交一次，不回显） <input v-model="secret" type="password" autocomplete="off" /></label>
    <button type="button" @click="save">保存</button>
    <ul>
      <li v-for="c in list" :key="c.id">
        {{ c.label }} · {{ c.model }} · {{ c.kind }}
        <span>{{ c.hasCredential ? '凭据已托管' : '无凭据' }}</span>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.model-config { display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
label { display: flex; flex-direction: column; gap: 2px; }
input, select { font-size: 12px; padding: 3px; }
ul { list-style: none; padding: 0; margin: 4px 0 0; }
li { display: flex; justify-content: space-between; padding: 3px 0; border-bottom: 1px solid rgba(128,128,128,.2); }
li span { opacity: .65; }
</style>
