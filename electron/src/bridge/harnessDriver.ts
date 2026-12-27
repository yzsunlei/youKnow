import { readPin } from './versionPin.js';

export interface RpcError { code: number; message: string }
export interface RpcMessage {
  jsonrpc?: '2.0';
  id?: string | number;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: RpcError;
}

export const RPC_METHOD_NOT_FOUND = -32601;
export const RPC_HANDLER_FAILED = -32603;

/** 分帧：每个 \n 结尾的行 = 一条 JSON-RPC 2.0 消息；格式错误行被忽略，不中断协议。 */
export function encodeFrame(message: Record<string, unknown>): string {
  return `${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`;
}

export function parseFrame(line: string): RpcMessage | null {
  try {
    const parsed = JSON.parse(line) as RpcMessage;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function classifyFrame(frame: RpcMessage): 'request' | 'response' | 'notification' | 'invalid' {
  const hasId = frame.id !== undefined;
  const hasMethod = typeof frame.method === 'string';
  if (hasId && hasMethod) return 'request';
  if (hasId && !hasMethod) return 'response';
  if (!hasId && hasMethod) return 'notification';
  return 'invalid';
}

export type RpcHandler = (params: unknown) => unknown | Promise<unknown>;

export class JsonRpcRouter {
  private readonly handlers = new Map<string, RpcHandler>();

  register(method: string, handler: RpcHandler): void {
    this.handlers.set(method, handler);
  }

  /** 返回响应帧字符串；通知与格式错误行返回 null。 */
  async handle(line: string): Promise<string | null> {
    const frame = parseFrame(line);
    if (!frame) return null;
    const kind = classifyFrame(frame);
    if (kind !== 'request') return null;
    const method = frame.method as string;
    const handler = this.handlers.get(method);
    if (!handler) {
      return encodeFrame({ id: frame.id, error: { code: RPC_METHOD_NOT_FOUND, message: 'Method not found' } });
    }
    try {
      const result = await handler(frame.params);
      return encodeFrame({ id: frame.id, result });
    } catch {
      return encodeFrame({ id: frame.id, error: { code: RPC_HANDLER_FAILED, message: 'Handler failed' } });
    }
  }
}

export interface ProcessHandle {
  alive(): boolean;
  sendFrame(frame: string): void;
  endStdin(): void;
  signal(sig: 'SIGTERM' | 'SIGKILL'): void;
}

export interface HarnessDriverOptions {
  profile: 'headless' | 'sdk';
  root?: string;
  processHandle?: ProcessHandle;
  writeStderr?: (line: string) => void;
  nextId?: () => number;
}

/**
 * dsh 独立进程驱动（D8 推荐 TS SDK / stdio JSON-RPC）。
 * stdout 只允许 JSON-RPC 帧；诊断一律走 stderr。关闭阶梯幂等。
 */
export class HarnessDriver {
  readonly profile: 'headless' | 'sdk';
  readonly stdoutFrames: string[] = [];
  readonly stderrLines: string[] = [];
  readonly closeSteps: string[] = [];
  private readonly handle: ProcessHandle;
  private readonly pinVersion: string | null;
  private closed = false;
  private seq = 0;
  private readonly nextId: () => number;
  private readonly writeStderr: (line: string) => void;

  constructor(options: HarnessDriverOptions) {
    this.profile = options.profile;
    this.writeStderr = options.writeStderr ?? ((line) => { this.stderrLines.push(line); });
    this.nextId = options.nextId ?? (() => ++this.seq);
    this.pinVersion = readPin(options.root ?? process.cwd()).version;
    this.handle = options.processHandle ?? {
      alive: () => false,
      sendFrame: () => {},
      endStdin: () => {},
      signal: () => {},
    };
  }

  private emit(frame: string): void {
    this.stdoutFrames.push(frame);
    this.handle.sendFrame(frame);
  }

  /** 诊断写 stderr，绝不污染 stdout 协议流。 */
  diagnose(message: string): void {
    this.writeStderr(message.endsWith('\n') ? message : `${message}\n`);
  }

  async start(): Promise<void> {
    this.emit(encodeFrame({
      id: this.nextId(),
      method: 'initialize',
      params: {
        dshVersion: this.pinVersion,
        profile: this.profile,
        capabilities: { approvalRequests: true, userQuestions: true },
      },
    }));
  }

  async send(method: string, params?: unknown): Promise<string> {
    const frame = encodeFrame({ id: this.nextId(), method, ...(params === undefined ? {} : { params }) });
    this.emit(frame);
    return frame;
  }

  notify(method: string, params?: unknown): string {
    const frame = encodeFrame({ method, ...(params === undefined ? {} : { params }) });
    this.emit(frame);
    return frame;
  }

  /** close() → shutdown → stdin EOF → SIGTERM → SIGKILL；重复调用幂等。 */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.closeSteps.push('close()');
    if (this.handle.alive()) {
      this.emit(encodeFrame({ id: this.nextId(), method: 'shutdown' }));
      this.closeSteps.push('shutdown');
    }
    this.handle.endStdin();
    this.closeSteps.push('stdin-EOF');
    if (this.handle.alive()) {
      this.handle.signal('SIGTERM');
      this.closeSteps.push('SIGTERM');
    }
    if (this.handle.alive()) {
      this.handle.signal('SIGKILL');
      this.closeSteps.push('SIGKILL');
    }
  }

  get isClosed(): boolean {
    return this.closed;
  }
}
