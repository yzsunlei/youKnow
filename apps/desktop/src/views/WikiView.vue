<script setup lang="ts">
/** Wiki 知识库视图：知识库列表、三档检索、引用跳转、提案审核队列、只读审计结果。 */
import { onMounted, ref } from 'vue';
import { useAppStore } from '../stores/app';

interface Book { id: string; name: string; workspace_id: string }
interface Page { id: string; book_id: string; title: string; body: string; source_ids_json: string; passage_ids_json: string }
interface Proposal {
  id: string; pageId: string; status: string; reason: string | null; decidedAt: number | null;
  sourceIds: string[]; passageIds: string[]; highRisk: boolean;
}
interface TierInfo { enabled: string[]; defaultTier: string; deny: string[] }
interface Citation { sourceId: string; passageId: string; anchor: string; title: string; text: string }
interface Pack {
  query: string; tier: string; bookId: string; workspaceId: string;
  sourceIds: string[]; passageIds: string[]; anchors: string[];
  citations: Citation[]; chunkCount: number; steps: string[];
}
interface ListView {
  snapshot: { books: Book[]; pages: Page[]; proposals: Proposal[] };
  tiers: TierInfo;
  tools: { id: string; form: string; executor: string }[];
  executors: string[];
}

const store = useAppStore();
const books = ref<Book[]>([]);
const pages = ref<Page[]>([]);
const proposals = ref<Proposal[]>([]);
const tiers = ref<TierInfo>({ enabled: [], defaultTier: '', deny: [] });
const executors = ref<string[]>([]);
const tier = ref('');
const query = ref('事件溯源');
const bookId = ref('');
const pack = ref<Pack | null>(null);
const jump = ref<Citation | null>(null);
const notice = ref('');

const pageId = ref('');
const patchBody = ref('');
const sourceIdsText = ref('');
const passageIdsText = ref('');
const risk = ref('normal');
const decisionReason = ref('');
const audit = ref<{ readOnly: boolean; results: Record<string, unknown>[]; pagesUnchanged: boolean } | null>(null);

function csv(v: string): string[] {
  return v.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean);
}

function auditItems(r: Record<string, unknown>): unknown[] {
  const items = r.problems ?? r.findings;
  return Array.isArray(items) ? items : [];
}

async function refresh(): Promise<void> {
  const data = await store.invoke('wiki:list', { workspaceId: 'default' });
  if (data && typeof data === 'object') {
    const d = data as ListView;
    books.value = d.snapshot.books;
    pages.value = d.snapshot.pages;
    proposals.value = d.snapshot.proposals;
    tiers.value = d.tiers;
    executors.value = d.executors;
    if (!tier.value) tier.value = d.tiers.defaultTier;
    if (!bookId.value && d.snapshot.books.length) bookId.value = d.snapshot.books[0]?.id ?? '';
  }
}

async function search(): Promise<void> {
  notice.value = '';
  const res = await store.invoke('wiki:search', {
    query: query.value, tier: tier.value, bookId: bookId.value, workspaceId: 'default',
  });
  if (res && typeof res === 'object') {
    pack.value = res as Pack;
    notice.value = `${pack.value.tier} · ${pack.value.steps.join(' → ')} · ${pack.value.chunkCount} 个切块`;
  }
}

/** 引用跳转只按 passageId 查业务库切块，不解析会话日志自由文本。 */
async function jumpTo(c: Citation): Promise<void> {
  const res = await store.invoke('source:search', {
    workspaceId: 'default', chunkIds: [c.passageId], limit: 1,
  });
  if (res && typeof res === 'object') {
    const detail = (res as { citations: Citation[] }).citations[0];
    jump.value = detail ?? c;
    notice.value = `回指切块 ${c.passageId} · 锚点 ${c.anchor || '(无)'} · 来源 ${c.sourceId}`;
  }
}

async function propose(): Promise<void> {
  notice.value = '';
  const res = await store.invoke('wiki:propose', {
    pageId: pageId.value, bookId: bookId.value, workspaceId: 'default',
    patch: { body: patchBody.value, title: pageId.value },
    sourceIds: csv(sourceIdsText.value), passageIds: csv(passageIdsText.value),
    ...(risk.value === 'high' ? { risk: 'high' } : {}),
  });
  if (res && typeof res === 'object') {
    const r = res as { proposalId: string; status: string; highRisk: boolean };
    notice.value = `提案 ${r.proposalId} 已入队（${r.status}${r.highRisk ? ' · 高风险' : ''}），待人工审核`;
    await refresh();
  }
}

async function decide(id: string, decision: string): Promise<void> {
  notice.value = '';
  const res = await store.invoke('wiki:decide', {
    proposalId: id, decision, ...(decisionReason.value ? { reason: decisionReason.value } : {}),
  });
  if (res && typeof res === 'object') {
    const r = res as { status: string; pageWritten: boolean };
    notice.value = `${id} → ${r.status}${r.pageWritten ? ' · 已写页' : ' · 页面不变'}`;
    await refresh();
  }
}

async function runAudit(): Promise<void> {
  notice.value = '';
  const res = await store.invoke('wiki:audit', { workspaceId: 'default', bookId: bookId.value });
  if (res && typeof res === 'object') {
    audit.value = res as typeof audit.value;
    notice.value = `审计完成 · 页面未变：${(res as { pagesUnchanged: boolean }).pagesUnchanged}`;
  }
}

onMounted(() => { void refresh(); });
</script>

<template>
  <section class="wiki-view">
    <h2>Wiki 知识库与提案制</h2>

    <div class="row">
      <label>检索词 <input v-model="query" placeholder="检索词" /></label>
      <label>档位 <select v-model="tier">
        <option v-for="t in tiers.enabled" :key="t" :value="t">{{ t }}</option>
      </select></label>
      <label>知识库 <select v-model="bookId">
        <option value="">（全部来源）</option>
        <option v-for="b in books" :key="b.id" :value="b.id">{{ b.name }} · {{ b.id }}</option>
      </select></label>
      <button type="button" @click="search">检索</button>
      <button type="button" @click="runAudit">运行只读审计</button>
      <span v-if="notice" class="notice">{{ notice }}</span>
    </div>

    <div class="columns">
      <div class="col">
        <h3>知识库 / 页面</h3>
        <ul>
          <li v-for="b in books" :key="b.id">{{ b.name }}（{{ b.id }}）</li>
        </ul>
        <p v-if="!books.length" class="empty">暂无知识库（由服务层 ensureBook 准备）</p>
        <ul>
          <li v-for="p in pages" :key="p.id">{{ p.title }} · {{ p.id }}</li>
        </ul>
        <p class="hint">executor 查表：{{ executors.join(' / ') }}</p>
      </div>

      <div class="col">
        <h3>检索结果 · citation 锚点</h3>
        <p v-if="pack" class="hint">{{ pack.steps.join(' → ') }} · {{ pack.sourceIds.length }} 个来源 / {{ pack.passageIds.length }} 个切块</p>
        <ul>
          <li v-for="c in pack?.citations ?? []" :key="c.passageId">
            <button type="button" @click="jumpTo(c)">{{ c.title }} · {{ c.anchor || c.passageId }}</button>
            <span class="text"> {{ c.text.slice(0, 60) }}</span>
          </li>
        </ul>
        <p v-if="!pack" class="empty">尚未检索</p>
        <div v-if="jump" class="jump">
          <h4>引用回指</h4>
          <code>{{ jump.sourceId }} / {{ jump.passageId }} / {{ jump.anchor }}</code>
          <p>{{ jump.text }}</p>
        </div>
      </div>

      <div class="col">
        <h3>提案审核队列</h3>
        <div class="form">
          <input v-model="pageId" placeholder="pageId" />
          <textarea v-model="patchBody" rows="2" placeholder="提案正文（须能在来源切块找到依据）" />
          <input v-model="sourceIdsText" placeholder="sourceIds（逗号分隔）" />
          <input v-model="passageIdsText" placeholder="passageIds（逗号分隔）" />
          <label>风险 <select v-model="risk">
            <option value="normal">normal</option>
            <option value="high">high</option>
          </select></label>
          <button type="button" @click="propose">提交提案</button>
        </div>
        <ul>
          <li v-for="p in proposals" :key="p.id">
            <code>{{ p.status }}</code> {{ p.pageId }}{{ p.highRisk ? ' · 高风险' : '' }}
            <span v-if="p.status === 'pending'">
              <input v-model="decisionReason" placeholder="原因" />
              <button type="button" @click="decide(p.id, 'approved')">通过</button>
              <button type="button" @click="decide(p.id, 'rejected')">驳回</button>
            </span>
            <span v-else-if="p.reason" class="hint"> · {{ p.reason }}</span>
          </li>
        </ul>
        <p v-if="!proposals.length" class="empty">暂无提案</p>
      </div>
    </div>

    <div v-if="audit" class="audit">
      <h3>审计结果（只读 · 页面未变：{{ audit.pagesUnchanged }}）</h3>
      <div v-for="(r, i) in audit.results" :key="i">
        <code>{{ r.toolId }} · scanned {{ r.scanned }} · ok {{ r.ok }}</code>
        <ul>
          <li v-for="(item, j) in auditItems(r)" :key="j">{{ JSON.stringify(item) }}</li>
        </ul>
      </div>
    </div>
  </section>
</template>

<style scoped>
.wiki-view { display: flex; flex-direction: column; gap: 10px; font-size: 12px; }
h2 { font-size: 16px; margin: 0; }
h3 { font-size: 13px; margin: 0 0 6px; }
h4 { font-size: 12px; margin: 6px 0 2px; }
.row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.row label { display: flex; gap: 4px; align-items: center; }
.columns { display: grid; grid-template-columns: 1fr 1.2fr 1.2fr; gap: 12px; }
.col ul { list-style: none; padding: 0; margin: 0; }
.col li { padding: 2px 0; }
.col button { padding: 2px 6px; border: 1px solid rgba(128,128,128,.25); border-radius: 4px; background: transparent; cursor: pointer; }
.form { display: flex; flex-direction: column; gap: 4px; margin-bottom: 8px; }
.form textarea, .form input { width: 100%; box-sizing: border-box; }
.jump, .audit { padding: 6px; border-top: 1px solid rgba(128,128,128,.2); }
.jump p, .hint { opacity: .7; margin: 4px 0 0; }
.text { opacity: .65; }
.notice { color: #2a7; }
.empty { opacity: .6; }
</style>
