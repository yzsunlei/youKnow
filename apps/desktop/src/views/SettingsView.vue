<script setup lang="ts">
/** M6 设置中心：外观 / 用量成本 / 备份恢复 / 工作区 / 回收站 / 更新与升级门禁 / 环境诊断。 */
import { onMounted, ref } from 'vue';
import { useAppStore } from '../stores/app';

interface SettingRow { key: string; value: unknown; updatedAt: number }
interface UsageGroup { key: string; tokensIn: number; tokensOut: number; costMicro: number }
interface UsageView { by: string; costUnit: string; groups: UsageGroup[]; totals: { tokensIn: number; tokensOut: number; costMicro: number } }
interface WorkspaceRow { id: string; name: string; rootPath: string; isActive: boolean }
interface TrashItem { id: string; kind: string; refId: string; title: string }
interface UpgradeStep { id: string; done: boolean }
interface StatusView {
  readOnly: boolean;
  config: {
    settingsKeys: string[]; themes: string[]; accents: string[]; groupBy: string[];
    ciLanes: string[]; upgradeGate: string[]; disclosure: string[];
  };
  settings: SettingRow[];
  defaults: Record<string, unknown>;
  workspaces: WorkspaceRow[];
  activeWorkspace: WorkspaceRow | null;
  sessionHome: string;
  trash: TrashItem[];
  backups: string[];
  update: { strategy: string; channel: string; artifact: string; networkUsed: boolean };
  upgrade: { steps: UpgradeStep[]; missing: string[]; releaseAllowed: boolean; note: string };
  gate: {
    ok: boolean; installerArtifact: string; releaseAllowed: boolean;
    releaseReason: string; validationRecord: boolean;
    disclosure: { missing: string[]; unenabledMarked: boolean };
  };
  combo: { dsh: string; harnessVersion: string | null; checksum: string | null };
}
interface HealthView {
  readOnly: boolean; settingsKeys: number; workspaces: number; activeWorkspace: string | null;
  trashItems: number; backups: number; ciLanes: number; upgradeSteps: number;
  updateChannel: string; outboundUsed: boolean; gateOk: boolean; releaseAllowed: boolean;
}
interface DoctorView { ok: boolean; hints: string[]; checks: { name: string; ok: boolean; detail: string }[] }

const store = useAppStore();
const status = ref<StatusView | null>(null);
const health = ref<HealthView | null>(null);
const usage = ref<UsageView | null>(null);
const doctor = ref<DoctorView | null>(null);
const notice = ref('');
const theme = ref('light');
const accent = ref('indigo');
const customCss = ref('');
const groupBy = ref('day');
const workspaceId = ref('');
const backupName = ref('');

async function loadStatus(): Promise<void> {
  const data = await store.invoke('release:status', {});
  if (data && typeof data === 'object') {
    status.value = data as StatusView;
    const s = status.value;
    theme.value = String(s.defaults.theme ?? 'light');
    accent.value = String(s.defaults.accent ?? 'indigo');
    for (const row of s.settings) {
      if (row.key === 'theme') theme.value = String(row.value);
      if (row.key === 'accent') accent.value = String(row.value);
      if (row.key === 'custom-css') customCss.value = String(row.value);
    }
    workspaceId.value = s.activeWorkspace?.id ?? '';
  }
}

async function loadUsage(): Promise<void> {
  const data = await store.invoke('usage:detail', { by: groupBy.value });
  if (data && typeof data === 'object') usage.value = data as UsageView;
}

async function loadHealth(): Promise<void> {
  const [h, d] = await Promise.all([
    store.invoke('release:health', {}), store.invoke('system:doctor', {}),
  ]);
  if (h && typeof h === 'object') health.value = h as HealthView;
  if (d && typeof d === 'object') doctor.value = d as DoctorView;
}

async function refresh(): Promise<void> {
  await Promise.all([loadStatus(), loadUsage(), loadHealth()]);
}

async function save(key: string, value: unknown): Promise<void> {
  const res = await window.youknow?.invoke('settings:set', { key, value });
  notice.value = res && res.errCode !== 0 ? `${key}：${res.errCode}（${res.errMsg}）` : `${key} 已保存`;
  await loadStatus();
}

async function switchWorkspace(): Promise<void> {
  const res = await window.youknow?.invoke('release:workspaces', { id: workspaceId.value });
  notice.value = res && res.errCode !== 0 ? `切换失败：${res.errCode}` : '工作区已切换（单事务）';
  await refresh();
}

async function createBackup(): Promise<void> {
  const res = await window.youknow?.invoke('release:backup', {});
  notice.value = res && res.errCode !== 0 ? `备份失败：${res.errCode}` : '全量备份完成（业务库 + 会话日志）';
  await refresh();
}

async function restoreBackup(): Promise<void> {
  const res = await window.youknow?.invoke('release:restore', { name: backupName.value });
  notice.value = res && res.errCode !== 0 ? `恢复失败：${res.errCode}（${res.errMsg}）` : '已恢复，需重新打开业务库再比对指纹';
  await refresh();
}

async function addTrash(): Promise<void> {
  const res = await window.youknow?.invoke('release:trash', {
    action: 'add', id: `tr-${Date.now()}`, kind: 'note', refId: `ref-${Date.now()}`, title: '设置中心演示条目',
  });
  notice.value = res && res.errCode !== 0 ? `软删除失败：${res.errCode}` : '已登记软删除（不删除会话日志）';
  await refresh();
}

async function probeUpdate(): Promise<void> {
  const res = await window.youknow?.invoke('release:update', { action: 'check' });
  notice.value = res && res.errCode !== 0
    ? `检查更新：${res.errCode}（${res.errMsg}）`
    : '更新渠道已返回状态（未出网）';
}

onMounted(refresh);
</script>

<template>
  <section class="settings" :data-theme="theme" :data-accent="accent">
    <h2>设置与发行（M6）</h2>
    <p class="hint">
      设置只写白名单键；备份包含业务库与会话日志目录；更新渠道默认 none、安装包产物 not-built，
      <strong>不宣称已发版、不把 M5 未启用能力伪装成已交付</strong>。
    </p>

    <div class="grid">
      <article>
        <h3>外观</h3>
        <label>主题
          <select v-model="theme" @change="save('theme', theme)">
            <option v-for="t in status?.config.themes ?? []" :key="t" :value="t">{{ t }}</option>
          </select>
        </label>
        <label>强调色
          <select v-model="accent" @change="save('accent', accent)">
            <option v-for="a in status?.config.accents ?? []" :key="a" :value="a">{{ a }}</option>
          </select>
        </label>
        <label>自定义 CSS（禁脚本与远端资源）
          <textarea v-model="customCss" rows="3" placeholder=".hint { opacity: .8; }"></textarea>
        </label>
        <button type="button" @click="save('custom-css', customCss)">保存 CSS</button>
        <p class="hint">白名单键：{{ status?.config.settingsKeys.join(', ') || '—' }}</p>
      </article>

      <article>
        <h3>用量与成本（{{ status?.config.groupBy.join(' / ') }}，{{ usage?.costUnit }}）</h3>
        <select v-model="groupBy" @change="loadUsage">
          <option v-for="g in status?.config.groupBy ?? []" :key="g" :value="g">{{ g }}</option>
        </select>
        <ul class="list">
          <li v-for="g in usage?.groups ?? []" :key="g.key">
            <strong>{{ g.key }}</strong> · 入 {{ g.tokensIn }} / 出 {{ g.tokensOut }} · 成本 {{ g.costMicro }} 微元
          </li>
        </ul>
        <p class="hint">合计：{{ usage?.totals.costMicro ?? 0 }} 微元（整数运算，无浮点）</p>
      </article>
    </div>

    <div class="grid">
      <article>
        <h3>备份与恢复</h3>
        <button type="button" @click="createBackup">全量备份</button>
        <select v-model="backupName">
          <option v-for="b in status?.backups ?? []" :key="b" :value="b">{{ b }}</option>
        </select>
        <button type="button" @click="restoreBackup">恢复</button>
        <p class="hint">备份数 {{ status?.backups.length ?? 0 }}；恢复前自动做保护性备份，指纹不一致拒绝恢复。</p>
      </article>
      <article>
        <h3>工作区与回收站</h3>
        <select v-model="workspaceId">
          <option v-for="w in status?.workspaces ?? []" :key="w.id" :value="w.id">{{ w.name }}</option>
        </select>
        <button type="button" @click="switchWorkspace">切换</button>
        <p class="hint">会话归属目录：{{ status?.sessionHome || '—' }}；回收站 {{ status?.trash.length ?? 0 }} 项（软删除）</p>
        <button type="button" @click="addTrash">登记软删除</button>
      </article>
    </div>

    <div class="grid">
      <article>
        <h3>更新与升级五步门禁</h3>
        <p class="hint">策略 {{ status?.update.strategy }} · 渠道 {{ status?.update.channel }} · 产物 {{ status?.update.artifact }} · 出网 {{ status?.update.networkUsed }}</p>
        <ul class="list">
          <li v-for="s in status?.upgrade.steps ?? []" :key="s.id">
            <span class="badge" :data-done="s.done">{{ s.done ? '已完成' : '未完成' }}</span> {{ s.id }}
          </li>
        </ul>
        <button type="button" @click="probeUpdate">检查更新（举证不出网）</button>
        <p class="hint">可发版：{{ status?.upgrade.releaseAllowed }}；{{ status?.upgrade.note }}</p>
      </article>
      <article>
        <h3>发行门禁与环境诊断</h3>
        <p class="hint">门禁 {{ health?.gateOk }}；披露缺失 {{ status?.gate.disclosure.missing.length ?? 0 }} 项；验收留档 {{ status?.gate.validationRecord }}；CI lane {{ health?.ciLanes }}</p>
        <p class="hint">版本组合：dsh {{ status?.combo.dsh }} / harness {{ status?.combo.harnessVersion }}；校验和 {{ status?.combo.checksum ? '已登记' : '缺失' }}</p>
        <p class="hint">{{ status?.gate.releaseReason }}</p>
        <ul class="list">
          <li v-for="c in doctor?.checks ?? []" :key="c.name">{{ c.ok ? '✓' : '✗' }} {{ c.name }} · {{ c.detail }}</li>
        </ul>
        <p class="hint">提示：{{ doctor?.hints.join('；') || '—' }}</p>
      </article>
    </div>

    <article>
      <h3>如实披露</h3>
      <p class="hint">CI 顺序门禁：{{ status?.config.ciLanes.join(' → ') || '—' }}</p>
      <p class="hint">披露关键词：{{ status?.config.disclosure.join('、') || '—' }}</p>
      <p v-if="notice" class="hint">{{ notice }}</p>
    </article>
  </section>
</template>

<style scoped>
.settings { display: flex; flex-direction: column; gap: 14px; }
.settings[data-accent="teal"] { --accent: #2e8b57; }
.settings[data-accent="amber"] { --accent: #b7791f; }
.settings[data-accent="indigo"] { --accent: #4f46e5; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
article { border: 1px solid rgba(128,128,128,.3); border-left: 3px solid var(--accent, #4f46e5); border-radius: 6px; padding: 10px; }
h2 { font-size: 16px; margin: 0; }
h3 { font-size: 13px; margin: 0 0 6px; }
.hint { font-size: 11px; opacity: .75; margin: 4px 0; }
.list { list-style: none; padding: 0; margin: 6px 0; display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.badge { font-size: 10px; padding: 1px 5px; border: 1px solid rgba(128,128,128,.4); border-radius: 3px; }
.badge[data-done="true"] { border-color: #2e8b57; }
label { display: flex; flex-direction: column; gap: 3px; font-size: 12px; margin-bottom: 6px; }
button, select, textarea { font-size: 12px; padding: 3px 6px; margin-right: 6px; }
textarea { width: 95%; resize: vertical; }
</style>
