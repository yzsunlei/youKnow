import { runDoctor } from '../dist/electron/src/server/doctor.js';

const report = runDoctor();
console.log(JSON.stringify(report, null, 2));
if (!report.ok) {
  for (const hint of report.hints ?? []) console.error(`提示：${hint}`);
}
process.exitCode = report.ok ? 0 : 1;
