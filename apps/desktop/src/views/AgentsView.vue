<script setup lang="ts">
/** Agent 生态视图：Agent 列表与编辑、Skill 管理、MCP 服务器配置、健康检查面板。 */
import { onMounted, ref } from 'vue';
import { useAppStore } from '../stores/app';

interface Agent {
  id: string; name: string; prompt: string; model: string;
  skills: string[]; tools: string[]; builtin: boolean;
}
interface DiscoveredSkill { id: string; scope: string; layer: string; priority: number; enabled: boolean; source: string }
interface SkillSnapshot { version: number; skills: DiscoveredSkill[]; changedAt: number | null; diffIncluded: boolean }
interface Capability { id: string; executor: string; enabled: boolean }
interface Notice { capability: string; supported: boolean; errCode: string; hint: string }
interface Probe { serverId: string; transport: string; connected: boolean; toolCount: number; hasCredential: boolean }
interface ListView {
  agents: Agent[];
  capabilities: Capability[];
  ecosystem: { enabled: string[]; defaultScope: string; deny: string[] };
  skills: SkillSnapshot;
  skillIndexRows: { id: string; scope: string; priority: number; enabled: number }[];
  mcp: { plugins: unknown[]; probes: Probe[]; tools: string[]; unsupported: Notice[] };
  subagent: { excludedGlobalTools: string[]; scopedStatePlugins: string[] };
  executors: string[];
  healthChecks: string[];
}

const store = useAppStore();
const agents = ref<Agent[]>([]);
const capabilities = ref<Capability[]>([]);
const ecosystem = ref({ enabled: [] as string[], defaultScope: '', deny: [] as string[] });
const skills = ref<SkillSnapshot>({ version: 0, skills: [], changedAt: null, diffIncluded: false });
const skillIndexRows = ref<{ id: string; scope: string; priority: number; enabled: number }[]>([]);
const probes = ref<Probe[]>([]);
const mcpTools = ref<string[]>([]);
const notices = ref<Notice[]>([]);
const subagent = ref({ excludedGlobalTools: [] as string[], scopedStatePlugins: [] as string[] });
const executors = ref<string[]>([]);
const healthChecks = ref<string[]>([]);
const health = ref<{ readOnly: boolean; capabilities: string[]; probes: { id: string; ok: boolean; detail: Record<string, unknown> }[]; noCredentials: boolean } | null>(null);
const notice = ref('');

const draft = ref({ id: '', name: '', prompt: '', model: 'local-default', skills: '', tools: '' });
const skillName = ref('');
const connectId = ref('');
const capability = ref('prompt-templates');
const invokeToolId = ref('');

function csv(v: string): string[] {
  return v.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
}

async function refresh(): Promise<void> {
  const data = await store.invoke('agents:list', { workspaceId: 'default' });
  if (!data || typeof data !== 'object') return;
  const d = data as ListView;
  agents.value = d.agents;
  capabilities.value = d.capabilities;
  ecosystem.value = d.ecosystem;
  skills.value = d.skills;
  skillIndexRows.value = d.skillIndexRows;
  probes.value = d.mcp.probes;
  mcpTools.value = d.mcp.tools;
  notices.value = d.mcp.unsupported;
  subagent.value = d.subagent;
  executors.value = d.executors;
  healthChecks.value = d.healthChecks;
  if (!connectId.value && d.mcp.probes.length) connectId.value = d.mcp.probes[0]?.serverId ?? '';
  if (!invokeToolId.value && d.mcp.tools.length) invokeToolId.value = d.mcp.tools[0] ?? '';
}

async function saveAgent(): Promise<void> {
  const res = await store.invoke('agents:save', {
    id: draft.value.id, name: draft.value.name, prompt: draft.value.prompt,
    model: draft.value.model, skills: csv(draft.value.skills), tools: csv(draft.value.tools),
  });
  if (res && typeof res === 'object') {
    notice.value = `Agent ${(res as { agentId: string }).agentId} 已写入 agent_profiles`;
    await refresh();
  }
}

async function skillAction(action: string): Promise<void> {
  const res = await store.invoke('agents:skills', {
    action, ...(skillName.value ? { name: skillName.value } : {}),
  });
  if (res && typeof res === 'object') {
    const r = res as { version?: number; changed?: boolean; persisted?: boolean; hint?: string };
    notice.value = action === 'snapshot'
      ? `snapshot v${r.version} · ${skills.value.skills.length} 项索引`
      : action === 'change'
        ? 'skills/change 不带 diff，请重新 snapshot 重取'
        : `本地草稿 seam · persisted=${r.persisted}（不调用模型）`;
    await refresh();
  }
}

async function mcpAction(action: string): Promise<void> {
  const res = await store.invoke('agents:mcp', {
    action,
    ...(action === 'connect' ? { serverId: connectId.value } : {}),
    ...(action === 'capability' ? { capability: capability.value } : {}),
  });
  if (res && typeof res === 'object') {
    const r = res as { plugin?: { serverId: string; connected: boolean }; tools?: string[] };
    notice.value = action === 'connect'
      ? `${r.plugin?.serverId} · connected=${r.plugin?.connected} · ${r.tools?.length ?? 0} 个普通工具`
      : `MCP ${action} 完成（返回不含凭据）`;
    await refresh();
  }
}

async function invokeTool(): Promise<void> {
  const res = await store.invoke('agents:invoke', { toolId: invokeToolId.value, params: { query: 'youknow' } });
  if (res && typeof res === 'object') {
    const r = res as { toolId: string; serverId: string; handled: boolean; source: string };
    notice.value = `${r.toolId} 经 ${r.serverId} 调用成功（${r.source}，本地 seam 不出网）`;
  }
}

async function runHealth(): Promise<void> {
  const res = await store.invoke('agents:health', {});
  if (res && typeof res === 'object') health.value = res as typeof health.value;
}

onMounted(() => { void refresh(); });
</script>

<template>
  <section class="agents-view">
    <h2>Agent 生态与扩展</h2>
    <div class="row">
      <span class="hint">能力：{{ capabilities.filter((c) => c.enabled).map((c) => c.id).join(' / ') }}</span>
      <span class="hint">默认 scope：{{ ecosystem.defaultScope }}</span>
      <button type="button" @click="runHealth">运行健康检查</button>
      <span v-if="notice" class="notice">{{ notice }}</span>
    </div>

    <div class="columns">
      <div class="col">
        <h3>Agent 列表与编辑</h3>
        <ul>
          <li v-for="a in agents" :key="a.id">
            <code>{{ a.builtin ? '内置' : '自定义' }}</code> {{ a.name }}（{{ a.id }}）
            <span class="text"> · {{ a.skills.join('/') || '无 Skill' }} · {{ a.tools.join('/') || '无工具' }}</span>
          </li>
        </ul>
        <div class="form">
          <input v-model="draft.id" placeholder="id（小写短横线）" />
          <input v-model="draft.name" placeholder="名称" />
          <textarea v-model="draft.prompt" rows="2" placeholder="自制提示词"></textarea>
          <input v-model="draft.model" placeholder="model" />
          <input v-model="draft.skills" placeholder="skills（逗号分隔，须已登记）" />
          <input v-model="draft.tools" placeholder="tools（逗号分隔，须在白名单）" />
          <button type="button" @click="saveAgent">保存自定义 Agent</button>
        </div>
        <p class="hint">executor 查表：{{ executors.join(' / ') }}</p>
        <p class="hint">子代理剔除：{{ subagent.excludedGlobalTools.join(' / ') }}</p>
        <p class="hint">协作状态插件：{{ subagent.scopedStatePlugins.join(' / ') }}</p>
      </div>

      <div class="col">
        <h3>Skill 管理 · 四级优先级</h3>
        <p class="hint">snapshot v{{ skills.version }} · diffIncluded={{ skills.diffIncluded }} · 业务库登记 {{ skillIndexRows.length }} 项</p>
        <ul>
          <li v-for="s in skills.skills" :key="s.id">
            <code>{{ s.priority }}</code> {{ s.id }} · {{ s.scope }} / {{ s.layer }} · {{ s.source }}
            <span v-if="!s.enabled" class="text">（disabled）</span>
          </li>
        </ul>
        <div class="form">
          <input v-model="skillName" placeholder="草稿名称（创建 / 导入 / 生成）" />
          <button type="button" @click="skillAction('snapshot')">snapshot 重取</button>
          <button type="button" @click="skillAction('change')">触发 skills/change</button>
          <button type="button" @click="skillAction('create')">创建草稿</button>
          <button type="button" @click="skillAction('import')">导入草稿</button>
          <button type="button" @click="skillAction('generate')">AI 生成草稿 seam</button>
        </div>
      </div>

      <div class="col">
        <h3>MCP 服务器配置</h3>
        <ul>
          <li v-for="p in probes" :key="p.serverId">
            <code>{{ p.transport }}</code> {{ p.serverId }} · connected={{ p.connected }}
            · {{ p.toolCount }} 工具 · hasCredential={{ p.hasCredential }}
          </li>
        </ul>
        <p class="hint">普通工具：{{ mcpTools.join(' / ') }}</p>
        <div class="form">
          <select v-model="connectId">
            <option v-for="p in probes" :key="p.serverId" :value="p.serverId">{{ p.serverId }}</option>
          </select>
          <button type="button" @click="mcpAction('connect')">连接（每服务器一插件）</button>
          <button type="button" @click="mcpAction('probe')">probe</button>
          <button type="button" @click="mcpAction('tools')">工具清单</button>
          <select v-model="invokeToolId">
            <option v-for="t in mcpTools" :key="t" :value="t">{{ t }}</option>
          </select>
          <button type="button" @click="invokeTool">调用外部工具 seam</button>
        </div>
        <h4>MCP 不支持项（如实披露）</h4>
        <ul>
          <li v-for="n in notices" :key="n.capability">
            <code>{{ n.errCode }}</code> {{ n.capability }}
            <span class="text"> · {{ n.hint }}</span>
          </li>
        </ul>
        <div class="form">
          <select v-model="capability">
            <option v-for="n in notices" :key="n.capability" :value="n.capability">{{ n.capability }}</option>
          </select>
          <button type="button" @click="mcpAction('capability')">请求能力（应返回不支持）</button>
        </div>
      </div>
    </div>

    <div v-if="health" class="health">
      <h3>健康检查（只读 · noCredentials={{ health.noCredentials }}）</h3>
      <p class="hint">探针项：{{ healthChecks.join(' / ') }}</p>
      <ul>
        <li v-for="p in health.probes" :key="p.id">
          <code>{{ p.id }} · ok={{ p.ok }}</code> {{ JSON.stringify(p.detail).slice(0, 220) }}
        </li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.agents-view { display: flex; flex-direction: column; gap: 10px; font-size: 12px; }
h2 { font-size: 16px; margin: 0; }
h3 { font-size: 13px; margin: 0 0 6px; }
h4 { font-size: 12px; margin: 8px 0 2px; }
.row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.columns { display: grid; grid-template-columns: 1.1fr 1fr 1.2fr; gap: 12px; }
.col ul { list-style: none; padding: 0; margin: 0; }
.col li { padding: 2px 0; }
.col button { padding: 2px 6px; border: 1px solid rgba(128,128,128,.25); border-radius: 4px; background: transparent; cursor: pointer; }
.form { display: flex; flex-direction: column; gap: 4px; margin: 8px 0; }
.form textarea, .form input, .form select { width: 100%; box-sizing: border-box; }
.health { padding: 6px; border-top: 1px solid rgba(128,128,128,.2); }
.health ul { list-style: none; padding: 0; margin: 0; }
.hint { opacity: .7; margin: 4px 0 0; }
.text { opacity: .65; }
.notice { color: #2a7; }
</style>
