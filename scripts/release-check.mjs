/** M6 发行验收汇总：复用 09 的 compliance:check 全量复核，追加发行门禁、升级五步与验收留档检查。 */
import fs from 'node:fs';
import path from 'node:path';
import { runComplianceCheck } from '../dist/electron/src/compliance/check.js';
import { auditReleaseGate } from '../dist/electron/src/release/releaseGate.js';
import { loadReleaseConfig } from '../dist/electron/src/release/releaseConfig.js';
import { upgradeChecklist } from '../dist/electron/src/release/updatePolicy.js';

const root = path.resolve(import.meta.dirname, '..');
const report = runComplianceCheck(root);
const gate = auditReleaseGate(root);
const config = loadReleaseConfig(root);
const checklist = upgradeChecklist(config);
const recordFile = path.join(root, 'docs', 'm6-release-validation.md');
const record = fs.existsSync(recordFile) ? fs.readFileSync(recordFile, 'utf8') : '';
const required = ['全量复核', '升级演练', '备份恢复', '未启用', 'not-built', 'M0', 'M1', 'M2', 'M3', 'M4', 'M5', 'M6'];
const missingRecord = required.filter((k) => !record.includes(k));

console.log(`全量复核：compliance:check ${report.ok ? '通过' : `未通过（${report.errCode}）`}；借鉴登记 ${report.checks.borrowRegister.entries.length} 条，覆盖率 ${(report.checks.borrowRegister.coverage * 100).toFixed(0)}%`);
console.log(`发行门禁：${gate.ok ? '通过' : `未通过（${gate.errCode}）`}；安装包产物 ${gate.installerArtifact}，可发版 ${gate.releaseAllowed}，验收留档 ${gate.validationRecord}`);
console.log(`升级五步：${checklist.steps.length} 步，未完成 ${checklist.missing.length} 项，放行 ${checklist.releaseAllowed}`);
console.log(`CI lane：${config.ciLanes.join(' → ')}`);
console.log(`验收记录：${missingRecord.length ? `缺少关键词 ${missingRecord.join(', ')}` : `齐备（${required.length} 项）`}`);

const problems = [...report.problems, ...gate.problems, ...missingRecord.map((k) => `验收记录缺少：${k}`)];
if (problems.length) {
  for (const p of problems) console.error(`  ✗ ${p}`);
  console.error('发行验收汇总未通过');
  process.exit(1);
}
console.log('发行验收汇总通过（如实披露：安装包未产出、可发版=false，只完成本地演练）');
