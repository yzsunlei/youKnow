import fs from 'node:fs';
import path from 'node:path';
import { verifyPin } from '../bridge/versionPin.js';
import { checkPatchScope } from '../bridge/patchGovernance.js';
import { checkEnv } from '../server/config.js';
import type { ErrorCode } from '../server/errors.js';
import { checkBorrowRegister } from './borrowRegister.js';
import { scanCleanRoom } from './cleanRoom.js';
import { auditLicenses } from './licenseScan.js';
import { auditBuiltinAssets, type AssetAuditResult } from '../agents/assetAudit.js';
import { loadAgentConfig } from '../agents/agentConfig.js';

export interface ComplianceReport {
  ok: boolean;
  errCode: 0 | ErrorCode;
  problems: string[];
  checks: {
    borrowRegister: ReturnType<typeof checkBorrowRegister>;
    cleanRoom: ReturnType<typeof scanCleanRoom>;
    licenses: ReturnType<typeof auditLicenses>;
    versionPin: ReturnType<typeof verifyPin>;
    patchScope: ReturnType<typeof checkPatchScope>;
    builtinAssets: AssetAuditResult;
    env: { ok: boolean; violations: string[]; telemetryDisabled: boolean };
  };
}

/** 每期合并前复用；M6 全量复核同样走此入口。 */
export function runComplianceCheck(root: string, env: NodeJS.ProcessEnv = process.env): ComplianceReport {
  const borrowRegister = checkBorrowRegister(root);
  const cleanRoom = scanCleanRoom(root);
  const licenses = auditLicenses(root);
  const versionPin = verifyPin(root);
  const patchScope = checkPatchScope(root);
  const envCheck = checkEnv(env);
  // M4 内置资产来源门禁：仅在 agents.json 存在时启用；配置强校验失败也视为命中，阻断合并。
  const builtinAssets: AssetAuditResult = (() => {
    if (!fs.existsSync(path.join(root, 'harness', 'plugins', 'agents.json'))) {
      return { ok: true, scanned: 0, hits: [] };
    }
    try {
      return auditBuiltinAssets(root, loadAgentConfig(root));
    } catch {
      return { ok: false, scanned: 0, hits: [{ file: 'harness/plugins/agents.json', why: '内置资产配置强校验未通过' }] };
    }
  })();
  // 遥测关闭是工程配置事实：运行时变量、版本组合清单与 profile patch 三处一致即可，
  // 不要求执行门禁的 shell 恰好导出该变量。
  const runtimeTelemetry = (() => {
    try {
      return (JSON.parse(fs.readFileSync(path.join(root, 'desktop-runtime.json'), 'utf8')) as {
        telemetry?: Record<string, string>;
      }).telemetry;
    } catch { return undefined; }
  })();
  const patchText = (() => {
    const f = path.join(root, 'harness', 'profiles', 'cordis.patch.yml');
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '';
  })();
  const telemetryDisabled = env.DSH_TELEMETRY_DISABLED === '1'
    || (runtimeTelemetry?.DSH_TELEMETRY_DISABLED === '1' && patchText.includes('telemetry: disabled'));

  const problems: string[] = [
    ...borrowRegister.problems.map((p) => `[登记] ${p}`),
    ...cleanRoom.hits.map((h) => `[资产] ${h.file}：${h.why}`),
    ...builtinAssets.hits.map((h) => `[资产] ${h.file}：${h.why}`),
    ...licenses.problems.map((p) => `[许可] ${p}`),
    ...versionPin.problems.map((p) => `[版本] ${p}`),
    ...patchScope.problems.map((p) => `[patch] ${p}`),
    ...envCheck.violations.map((v) => `[环境] 前缀违规：${v}`),
  ];
  if (!telemetryDisabled) problems.push('[环境] DSH_TELEMETRY_DISABLED 未设为 1');

  let errCode: 0 | ErrorCode = 0;
  if (borrowRegister.problems.length || cleanRoom.hits.length || builtinAssets.hits.length || licenses.problems.length) errCode = 'BORROW_REGISTER_MISSING';
  else if (versionPin.problems.length) errCode = 'DSH_VERSION_MISMATCH';
  else if (patchScope.problems.length) errCode = 'PATCH_SCOPE_UNDOCUMENTED';
  else if (problems.length) errCode = 'INVALID_ARGUMENT';

  return {
    ok: problems.length === 0 && errCode === 0,
    errCode,
    problems,
    checks: { borrowRegister, cleanRoom, licenses, versionPin, patchScope, builtinAssets, env: { ...envCheck, telemetryDisabled } },
  };
}
