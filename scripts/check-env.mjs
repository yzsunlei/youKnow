/** 环境变量前缀纪律检查（与 electron/src/server/config.ts 同源规则）。 */
import { checkEnv } from '../dist/electron/src/server/config.js';

const result = checkEnv();
if (!result.ok) {
  console.error('环境变量前缀违规：', result.violations.join(', '));
  process.exit(1);
}
console.log('环境变量前缀检查通过（仅 YOUKNOW_*/DSH_* 白名单）');
