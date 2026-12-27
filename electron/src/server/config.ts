import path from 'node:path';

/** 业务配置只允许 YOUKNOW_*；DSH_* 例外仅限内核运行时白名单变量。 */
export const ENV_PREFIX = 'YOUKNOW_';

export const DSH_RUNTIME_ENV = [
  'DSH_TELEMETRY_DISABLED',
  'DSH_HOME',
  'DSH_SESSION_LOG',
] as const;

export interface Config {
  workspaceDir: string;
  dbPath: string;
  logDir: string;
  backupDir: string;
  migrationsDir: string;
  telemetryDisabled: boolean;
}

export interface EnvCheckResult {
  ok: boolean;
  violations: string[];
}

/** 检查环境变量前缀纪律：不允许以其它前缀承载业务配置。 */
export function checkEnv(env: NodeJS.ProcessEnv = process.env): EnvCheckResult {
  const violations: string[] = [];
  for (const key of Object.keys(env)) {
    if (key.startsWith(ENV_PREFIX)) continue;
    if ((DSH_RUNTIME_ENV as readonly string[]).includes(key)) continue;
    if (/^(PATH|HOME|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|PROCESSOR_ARCHITECTURE|ALLUSERSPROFILE|NODE_|NPM_|PNPM_|CI|TZ|LANG|LC_|OS|NUMBER_OF_PROCESSORS|SESSIONNAME|USERDOMAIN|USERNAME|COMPUTERNAME|HOMEDRIVE|HOMEPATH|PUBLIC|PROGRAMDATA|PROGRAMFILES|COMMONPROGRAMFILES|TERM|COLORTERM|INIT_CWD|PROJECT_CWD|npm_|VSCODE_|ELECTRON_|WORKBUDDY_|CODEBUDDY_|EDITOR_SDK|editor_sdk_|WORKSPACE|TMPDIR|SHELL|PWD)/.test(key)) continue;
    // 除白名单外，其它带项目语义的变量一律视为违规
    if (/YOUKNOW|DSH|KEY|TOKEN|SECRET|PROVIDER|MODEL|WORKSPACE|PROFILE/i.test(key)) {
      violations.push(key);
    }
  }
  return { ok: violations.length === 0, violations };
}

export function readConfig(env: NodeJS.ProcessEnv = process.env, root = process.cwd()): Config {
  const workspaceDir = env.YOUKNOW_WORKSPACE ?? path.join(root, 'workspace');
  return {
    workspaceDir,
    dbPath: path.join(workspaceDir, 'youknow.db'),
    logDir: path.join(workspaceDir, 'logs'),
    backupDir: path.join(workspaceDir, 'backup'),
    migrationsDir: path.join(root, 'db', 'migrations'),
    telemetryDisabled: env.DSH_TELEMETRY_DISABLED === '1',
  };
}
