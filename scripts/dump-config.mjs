/** --dump-config：检查配置层组合树与 patch 覆盖范围。 */
import path from 'node:path';
import { checkPatchScope, dumpConfig } from '../dist/electron/src/bridge/patchGovernance.js';

const root = path.resolve(import.meta.dirname, '..');
console.log(JSON.stringify(dumpConfig(root), null, 2));
const check = checkPatchScope(root);
if (!check.ok) {
  console.error('patch 覆盖范围未文档化：', check.problems.join('; '));
  process.exit(1);
}
console.log(`patch 覆盖范围已文档化（${check.errCode}）`);
