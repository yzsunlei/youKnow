import { runDoctor } from '../dist/electron/src/server/doctor.js';

const report = runDoctor();
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.ok ? 0 : 1;
