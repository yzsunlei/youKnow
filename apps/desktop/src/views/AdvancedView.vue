<script setup lang="ts">
/** 高级能力视图：八项能力清单、启用状态、许可审计结论、出网面与健康检查。默认全部「未启用」，不伪装已交付。 */
import { onMounted, ref } from 'vue';
import { useAppStore } from '../stores/app';

interface CapabilityState {
  capabilityId: string; status: string; network: string;
  licenseAudit: string; localOnly: boolean; detail: string;
}
interface AuditEntry {
  id: string; capability: string; component: string; kind: string;
  status: string; separateAudit: boolean; conclusion: string;
}
interface BinaryAsset {
  id: string; kind: string; packaging: string; license: string;
  redistribution: string; requiredBy: string[];
}
interface GatewayAudit { onlyLoopback: boolean; canClose: boolean; listening: boolean; bind: string | null }
interface ListView {
  readOnly: boolean;
  capabilities: CapabilityState[];
  activeIds: string[];
  pluginIds: string[];
  deniedIds: string[];
  executors: string[];
  stateSchemas: string[];
  necessarySkills: string[];
  network: {
    master: string; disabled: boolean; modes: string[];
    bindAllowlist: string[]; gateway: GatewayAudit;
  };
  licenseAudit: {
    entries: AuditEntry[]; blocked: string[]; sdkConclusion: AuditEntry | null;
    binaryAssets: BinaryAsset[]; allCleared: boolean;
  };
  growthProfile: { dataSources: string[]; forbiddenLabels: string[]; upload: boolean };
  selfManage: {
    settingsKeys: string[]; forbiddenTargets: string[];
    settings: { key: string; value: unknown; updatedAt: number }[];
  };
}
interface HealthView {
  readOnly: boolean; capabilities: number; active: number;
  loadedPlugins: number; deniedPlugins: number; networkMaster: string;
  outboundDisabled: boolean; gateway: GatewayAudit; licenseBlocked: string[];
  noCredentials: boolean; m1ClosureUnaffected: boolean;
}

const store = useAppStore();
const capabilities = ref<CapabilityState[]>([]);
const activeIds = ref<string[]>([]);
const pluginIds = ref<string[]>([]);
const deniedIds = ref<string[]>([]);
const executors = ref<string[]>([]);
const stateSchemas = ref<string[]>([]);
const necessarySkills = ref<string[]>([]);
const network = ref<ListView['network']>({
  master: '', disabled: true, modes: [], bindAllowlist: [],
  gateway: { onlyLoopback: true, canClose: true, listening: false, bind: null },
});
const audit = ref<ListView['licenseAudit']>({
  entries: [], blocked: [], sdkConclusion: null, binaryAssets: [], allCleared: false,
});
const growth = ref({ dataSources: [] as string[], forbiddenLabels: [] as string[], upload: false });
const selfManage = ref({ settingsKeys: [] as string[], forbiddenTargets: [] as string[], settings: [] as { key: string; value: unknown; updatedAt: number }[] });
const health = ref<HealthView | null>(null);
const notice = ref('');
const selected = ref('');

async function refresh(): Promise<void> {
  const data = await store.invoke('advanced:list', {});
  if (!data || typeof data !== 'object') return;
  const d = data as ListView;
  capabilities.value = d.capabilities;
  activeIds.value = d.activeIds;
  pluginIds.value = d.pluginIds;
  deniedIds.value = d.deniedIds;
  executors.value = d.executors;
  stateSchemas.value = d.stateSchemas;
  necessarySkills.value = d.necessarySkills;
  network.value = d.network;
  audit.value = d.licenseAudit;
  growth.value = d.growthProfile;
  selfManage.value = d.selfManage;
  if (!selected.value && d.capabilities.length) selected.value = d.capabilities[0]?.capabilityId ?? '';
}

async function loadHealth(): Promise<void> {
  const data = await store.invoke('advanced:health', {});
  if (data && typeof data === 'object') health.value = data as HealthView;
}

/** 调用未启用能力：预期返回明确错误码，用于举证「默认不加载、不静默退化」。 */
async function probeInvoke(): Promise<void> {
  const res = await window.youknow?.invoke('advanced:invoke', { capabilityId: selected.value, params: {} });
  notice.value = res && res.errCode !== 0
    ? `${selected.value}：${res.errCode}（${res.errMsg}）`
    : `${selected.value}：已按本地 seam 执行`;
}

function label(status: string): string {
  const map: Record<string, string> = {
    enabled: '已启用', disabled: '未启用', denied: '已拒绝',
    'license-pending': '许可未通过', 'outbound-disabled': '出网关闭',
  };
  return map[status] ?? status;
}

onMounted(async () => { await refresh(); await loadHealth(); });
</script>

<template>
  <section class="advanced">
    <h2>高级能力（M5 · 可选可裁剪）</h2>
    <p class="hint">
      八项能力按价值顺序登记，<strong>默认全部不加载</strong>；启用单项须同时满足 patch 显式 enabled、
      许可审计 approved、出网面放行。本页只展示状态与审计结论，不伪装能力已交付。
    </p>

    <div class="grid">
      <article>
        <h3>能力清单</h3>
        <ul class="cap-list">
          <li v-for="c in capabilities" :key="c.capabilityId">
            <span class="badge" :data-status="c.status">{{ label(c.status) }}</span>
            <strong>{{ c.capabilityId }}</strong>
            <span class="meta">{{ c.network }} · {{ c.localOnly ? '仅本机' : '需出网面' }} · {{ c.licenseAudit }}</span>
            <small>{{ c.detail }}</small>
          </li>
        </ul>
        <p class="hint">已启用 {{ activeIds.length }} / {{ capabilities.length }}；已加载插件 {{ pluginIds.length }}；guard 拒绝 {{ deniedIds.length }}</p>
      </article>

      <article>
        <h3>出网面与本机边界</h3>
        <p>总闸：<strong>{{ network.master }}</strong>（{{ network.disabled ? '关闭' : '开启' }}）</p>
        <p class="hint">允许模式：{{ network.modes.join(' / ')|| '—' }}；回环白名单：{{ network.bindAllowlist.join(', ') || '—' }}</p>
        <ul>
          <li>本地网关仅绑本机地址：{{ network.gateway.onlyLoopback ? '是' : '否' }}</li>
          <li>可完全关闭且不残留监听：{{ network.gateway.canClose ? '是' : '否' }}；当前监听：{{ network.gateway.listening ? '有' : '无' }}</li>
        </ul>
        <h3>健康检查</h3>
        <ul v-if="health">
          <li>能力 {{ health.capabilities }} 项，启用 {{ health.active }} 项，加载插件 {{ health.loadedPlugins }}，拒绝 {{ health.deniedPlugins }}</li>
          <li>许可阻断：{{ health.licenseBlocked.join(', ') || '无' }}；无凭据：{{ health.noCredentials }}；M1 闭环不受影响：{{ health.m1ClosureUnaffected }}</li>
        </ul>
      </article>
    </div>

    <article>
      <h3>二进制 / SDK 与许可审计清单</h3>
      <p class="hint">书面结论见 docs/advanced-license-audit.md；NOTICE 同步登记。当前全部「未引入 / 未通过」，不随安装包分发。</p>
      <ul class="audit-list">
        <li v-for="e in audit.entries" :key="e.id">
          <span class="badge" :data-status="e.status">{{ e.status }}</span>
          <strong>{{ e.capability }}</strong> · {{ e.component }} · {{ e.kind }}
          <span v-if="e.separateAudit" class="meta">单独审计</span>
          <small>{{ e.conclusion }}</small>
        </li>
      </ul>
      <p class="hint">二进制资产：{{ audit.binaryAssets.map((a) => `${a.id}(${a.kind})`).join(', ') || '无' }}；SDK 单独结论：{{ audit.sdkConclusion?.conclusion ?? '无' }}</p>
    </article>

    <div class="grid">
      <article>
        <h3>成长画像边界</h3>
        <p class="hint">本机数据源：{{ growth.dataSources.join(', ') || '—' }}；上传：{{ growth.upload }}</p>
        <p class="hint">禁用标签：{{ growth.forbiddenLabels.join('、') || '—' }}；画像只给本机计数，不产出标签。</p>
      </article>
      <article>
        <h3>应用自管理边界</h3>
        <p class="hint">settings 白名单：{{ selfManage.settingsKeys.join(', ') || '—' }}</p>
        <p class="hint">禁止写入：{{ selfManage.forbiddenTargets.join(', ') || '—' }}</p>
        <p class="hint">已有设置项：{{ selfManage.settings.length }}</p>
      </article>
    </div>

    <article>
      <h3>调用探针（举证默认不加载）</h3>
      <select v-model="selected">
        <option v-for="c in capabilities" :key="c.capabilityId" :value="c.capabilityId">{{ c.capabilityId }}</option>
      </select>
      <button type="button" @click="probeInvoke">调用</button>
      <p v-if="notice" class="hint">{{ notice }}</p>
      <p class="hint">executor 查表：{{ executors.join(', ') }} · 状态 Schema：{{ stateSchemas.join(', ') }} · 必要 Skill：{{ necessarySkills.join(', ') }}</p>
    </article>
  </section>
</template>

<style scoped>
.advanced { display: flex; flex-direction: column; gap: 14px; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
article { border: 1px solid rgba(128,128,128,.3); border-radius: 6px; padding: 10px; }
h2 { font-size: 16px; margin: 0; }
h3 { font-size: 13px; margin: 0 0 6px; }
.hint { font-size: 11px; opacity: .75; margin: 4px 0; }
.cap-list, .audit-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 6px; }
.cap-list li, .audit-list li { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; font-size: 12px; }
.cap-list small, .audit-list small { flex-basis: 100%; opacity: .7; font-size: 11px; }
.meta { opacity: .7; font-size: 11px; }
.badge { font-size: 10px; padding: 1px 5px; border: 1px solid rgba(128,128,128,.4); border-radius: 3px; }
.badge[data-status="enabled"], .badge[data-status="approved"], .badge[data-status="not-required"] { border-color: #2e8b57; }
.badge[data-status="blocked"], .badge[data-status="denied"], .badge[data-status="license-pending"] { border-color: #c0392b; }
button, select { font-size: 12px; padding: 3px 6px; margin-right: 6px; }
</style>
