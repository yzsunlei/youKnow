/**
 * M6 回收站：软删除清单复用 v004 的 settings 白名单键 recycle-bin。
 * 只登记被删除对象的引用，不物理删业务行、不触碰会话日志真源；恢复即从清单移除。
 */
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import type { ReleaseConfig } from './releaseConfig.js';
import { getSetting, setSetting } from './settingsStore.js';

export const TRASH_KEY = 'recycle-bin';

export interface TrashItem {
  id: string;
  kind: string;
  refId: string;
  title: string;
  deletedAt: number;
}

const KIND_RE = /^[a-z][a-z0-9-]*$/;

function read(db: DbLike, config: ReleaseConfig): TrashItem[] {
  if (!config.settingsKeys.includes(TRASH_KEY)) throw new AppError('INVALID_ARGUMENT', '回收站键未登记');
  const row = getSetting(db, config, TRASH_KEY);
  const items = row?.value;
  if (!Array.isArray(items)) return [];
  return items as TrashItem[];
}

function write(db: DbLike, config: ReleaseConfig, items: TrashItem[], now: number): void {
  setSetting(db, config, TRASH_KEY, items, () => now);
}

export function listTrash(db: DbLike, config: ReleaseConfig): TrashItem[] {
  return read(db, config);
}

/** 软删除：只追加清单项；重复 refId 不重复登记。 */
export function moveToTrash(
  db: DbLike, config: ReleaseConfig,
  input: { id: string; kind: string; refId: string; title: string },
  now: () => number = () => Date.now(),
): TrashItem {
  if (!KIND_RE.test(input.kind) || !input.id || !input.refId) {
    throw new AppError('INVALID_ARGUMENT', '回收站条目字段不完整');
  }
  const items = read(db, config);
  if (items.some((i) => i.refId === input.refId)) {
    throw new AppError('INVALID_ARGUMENT', '该对象已在回收站');
  }
  const item: TrashItem = { ...input, deletedAt: now() };
  write(db, config, [...items, item], item.deletedAt);
  return item;
}

/** 恢复：从软删除清单移除，业务数据与会话日志保持不变。 */
export function restoreFromTrash(
  db: DbLike, config: ReleaseConfig, id: string,
  now: () => number = () => Date.now(),
): TrashItem | null {
  const items = read(db, config);
  const item = items.find((i) => i.id === id);
  if (!item) return null;
  write(db, config, items.filter((i) => i.id !== id), now());
  return item;
}
