/** 每期合并前门禁：借鉴登记、clean-room 资产、许可、版本、patch、环境与遥测。 */
import path from 'node:path';
import { runComplianceCheck } from '../dist/electron/src/compliance/check.js';

const root = path.resolve(import.meta.dirname, '..');
const report = runComplianceCheck(root);
const { checks } = report;
console.log(`借鉴登记：${checks.borrowRegister.entries.length} 条，覆盖率 ${(checks.borrowRegister.coverage * 100).toFixed(0)}%`);
console.log(`clean-room：扫描 ${checks.cleanRoom.scanned} 个文件，命中 ${checks.cleanRoom.hits.length} 项`);
console.log(`内置资产：扫描 ${checks.builtinAssets.scanned} 项，命中 ${checks.builtinAssets.hits.length} 项`);
console.log(`高级能力：扫描 ${checks.advancedAudit.scanned} 项，审计 ${checks.advancedAudit.entries} 条，阻断 ${checks.advancedAudit.blocked} 项；默认不加载=${checks.advancedAudit.defaultDisabled}，出网总闸关闭=${checks.advancedAudit.outboundDisabled}，SDK 单独审计=${checks.advancedAudit.sdkSeparateAudit}`);
console.log(`许可审计：${checks.licenses.dependencies.length} 个依赖，NOTICE ${checks.licenses.noticeRows.length} 行`);
console.log(`发行门禁：settings 白名单 ${checks.releaseGate.settingsKeys.length} 项、CI lane ${checks.releaseGate.ciLanes.length} 道、升级门禁 ${checks.releaseGate.upgradeGate.length} 步；版本组合一致=${checks.releaseGate.combo.consistent}，披露缺失 ${checks.releaseGate.disclosure.missing.length} 项，验收留档=${checks.releaseGate.validationRecord}，安装包产物=${checks.releaseGate.installerArtifact}，可发版=${checks.releaseGate.releaseAllowed}`);
console.log(`版本钉：${checks.versionPin.ok ? '一致' : '漂移'}；patch 范围：${checks.patchScope.ok ? '已文档化' : '未文档化'}`);
console.log(`遥测：${checks.env.telemetryDisabled ? '已关闭' : '未关闭'}；环境前缀：${checks.env.ok ? '合规' : '违规'}`);
if (report.problems.length) {
  for (const p of report.problems) console.error(`  ✗ ${p}`);
  console.error(`\ncompliance:check 未通过（${report.errCode}）`);
  process.exit(1);
}
console.log(`compliance:check 通过`);
