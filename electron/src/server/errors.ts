/** 统一错误码清单：大写下划线，不发明同义码或自由文本错误。 */
export const ERROR_CODES = [
  'SESSION_LOG_MISSING',
  'SESSION_LOG_CONFLICT',
  'APPROVAL_REJECTED',
  'APPROVAL_UNAVAILABLE',
  'SANDBOX_PARTIAL_UNSAFE',
  'PROMPT_VERSION_MISSING',
  'ARTIFACT_SCHEMA_INVALID',
  'PROPOSAL_SOURCE_MISSING',
  'DSH_VERSION_MISMATCH',
  'BORROW_REGISTER_MISSING',
  'PATCH_SCOPE_UNDOCUMENTED',
  'SCHEMA_VERSION_TOO_HIGH',
  'SOURCE_PARSE_UNSUPPORTED',
  'MCP_CAPABILITY_UNSUPPORTED',
  'ADVANCED_CAPABILITY_NOT_ENABLED',
  'ADVANCED_LICENSE_PENDING',
  'ADVANCED_OUTBOUND_DISABLED',
  'RELEASE_GATE_BLOCKED',
  'BACKUP_VERIFY_FAILED',
  'WORKSPACE_MISMATCH',
  'UPDATE_CHANNEL_UNAVAILABLE',
  'NOT_ENABLED',
  'INVALID_ARGUMENT',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

const ERROR_MESSAGES: Record<ErrorCode, string> = {
  SESSION_LOG_MISSING: '会话日志缺失，请检查工作区备份后重试',
  SESSION_LOG_CONFLICT: '会话日志与索引不一致，已按日志为准重建派生视图',
  APPROVAL_REJECTED: '该操作未获批准，已拒绝执行',
  APPROVAL_UNAVAILABLE: '审批通道不可用，已按未批准处理',
  SANDBOX_PARTIAL_UNSAFE: 'Windows 沙箱为 partial，无法提供绝对保证，已降级或拒绝',
  PROMPT_VERSION_MISSING: '提示词版本缺失',
  ARTIFACT_SCHEMA_INVALID: '产物不符合登记的结构定义',
  PROPOSAL_SOURCE_MISSING: '提案缺少来源与段落引用',
  DSH_VERSION_MISMATCH: '内核版本或校验和不匹配，已拒绝启动内核',
  BORROW_REGISTER_MISSING: '借鉴登记或许可门禁未通过',
  PATCH_SCOPE_UNDOCUMENTED: '配置 patch 未写明覆盖范围',
  SCHEMA_VERSION_TOO_HIGH: '业务库版本高于本程序支持版本，请升级程序后再打开',
  SOURCE_PARSE_UNSUPPORTED: '资料无法解析：扫描件 / 加密 PDF / 不支持的编码，M1 不引入 OCR',
  MCP_CAPABILITY_UNSUPPORTED: 'MCP 能力不受内核支持，已如实返回提示，不伪造实现',
  ADVANCED_CAPABILITY_NOT_ENABLED: '高级能力未启用（默认不加载、可裁剪），不产生进程 / 端口 / 出网请求',
  ADVANCED_LICENSE_PENDING: '外部二进制或 SDK 许可审计未通过，不加载该能力',
  ADVANCED_OUTBOUND_DISABLED: '出网总闸关闭或本机绑定不合规，已拒绝该出网能力',
  RELEASE_GATE_BLOCKED: '发行门禁未通过，已阻止发版',
  BACKUP_VERIFY_FAILED: '备份指纹与会话日志或索引不一致，已拒绝恢复',
  WORKSPACE_MISMATCH: '会话不属于当前工作区，已拒绝跨工作区读取',
  UPDATE_CHANNEL_UNAVAILABLE: '更新渠道未启用，未出网检查更新',
  NOT_ENABLED: '该视图尚未启用',
  INVALID_ARGUMENT: '请求参数不合法',
  INTERNAL_ERROR: '发生内部错误，请查看本机日志',
};

/** 成功响应恒为 errCode:0；失败用清单内错误码，data 恒为 null。 */
export interface Response<T> {
  errCode: 0 | ErrorCode;
  errMsg: string;
  data: T | null;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message?: string) {
    super(message ?? ERROR_MESSAGES[code]);
    this.name = 'AppError';
    this.code = code;
  }
}

export function ok<T>(data: T): Response<T> {
  return { errCode: 0, errMsg: '', data };
}

export function fail(code: ErrorCode, message?: string): Response<null> {
  return { errCode: code, errMsg: message ?? ERROR_MESSAGES[code], data: null };
}

export function errorMessage(code: ErrorCode): string {
  return ERROR_MESSAGES[code];
}

/** IPC handler 统一包装：业务异常转错误码，未知异常不泄露堆栈与路径。 */
export function toResponse<T>(fn: () => T | Promise<T>): Promise<Response<T>> {
  return (async () => {
    try {
      return ok(await fn());
    } catch (error) {
      if (error instanceof AppError) return fail(error.code, error.message) as Response<T>;
      return fail('INTERNAL_ERROR') as Response<T>;
    }
  })();
}

export function assertCode(value: string): asserts value is ErrorCode {
  if (!(ERROR_CODES as readonly string[]).includes(value)) {
    throw new AppError('INVALID_ARGUMENT', `未知错误码：${value}`);
  }
}
