/** 04 域装配：资料 / 笔记 / 基础检索通道，业务逻辑在 importer / notes / retrieval 内。 */
import type { PluginRegistry } from '../bridge/pluginRegistry.js';
import type { DbLike } from '../db/connection.js';
import { AppError } from '../server/errors.js';
import type { IpcRegistry } from '../server/ipc.js';
import { listNotes, saveNote } from '../notes/notes.js';
import { importSource, listSources, removeSource } from './importer.js';
import { SEARCH_TOOL_ID, type RetrievalParams } from './retrieval.js';
import { createSearchPluginRegistry } from './retrieval.js';

export interface SourceNotesContext {
  db: DbLike;
  plugins: PluginRegistry;
}

export function createSourceNotesContext(db: DbLike): SourceNotesContext {
  return { db, plugins: createSearchPluginRegistry(db) };
}

export function registerSourceNotesDomains(registry: IpcRegistry, ctx: SourceNotesContext): void {
  registry.register('source', 'import', (payload) => {
    const p = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as Record<string, unknown> : {};
    return importSource(ctx.db, {
      workspaceId: typeof p.workspaceId === 'string' ? p.workspaceId : 'default',
      path: typeof p.path === 'string' ? p.path : '',
      ...(typeof p.content === 'string' ? { content: p.content } : {}),
      ...(typeof p.licenseNote === 'string' ? { licenseNote: p.licenseNote } : {}),
      ...(typeof p.title === 'string' ? { title: p.title } : {}),
    });
  });
  registry.register('source', 'list', (payload) => {
    const p = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as Record<string, unknown> : {};
    return listSources(ctx.db, typeof p.workspaceId === 'string' ? p.workspaceId : 'default');
  });
  registry.register('source', 'remove', (payload) => {
    const p = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as Record<string, unknown> : {};
    if (typeof p.sourceId !== 'string' || !p.sourceId) throw new AppError('INVALID_ARGUMENT', 'sourceId 不合法');
    removeSource(ctx.db, p.sourceId);
    return null;
  });
  registry.register('source', 'search', async (payload) => {
    const p = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as Record<string, unknown> : {};
    const params: RetrievalParams = {
      ...(typeof p.query === 'string' ? { query: p.query } : {}),
      ...(Array.isArray(p.chunkIds) ? { chunkIds: p.chunkIds.filter((v): v is string => typeof v === 'string') } : {}),
      ...(typeof p.limit === 'number' ? { limit: p.limit } : {}),
      ...(typeof p.workspaceId === 'string' ? { workspaceId: p.workspaceId } : {}),
    };
    const result = await ctx.plugins.runWaterfall(SEARCH_TOOL_ID, { workspaceId: params.workspaceId }, params);
    if (result.denied) throw new AppError('INVALID_ARGUMENT', result.reason ?? '检索工具被拒绝');
    return result.result;
  });

  registry.register('notes', 'save', (payload) => {
    const p = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as Record<string, unknown> : {};
    return saveNote(ctx.db, {
      ...(typeof p.id === 'string' ? { id: p.id } : {}),
      workspaceId: typeof p.workspaceId === 'string' ? p.workspaceId : 'default',
      title: typeof p.title === 'string' ? p.title : '',
      body: typeof p.body === 'string' ? p.body : '',
      ...(typeof p.sessionId === 'string' ? { sessionId: p.sessionId } : {}),
    });
  });
  registry.register('notes', 'list', (payload) => {
    const p = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? payload as Record<string, unknown> : {};
    return listNotes(ctx.db, typeof p.workspaceId === 'string' ? p.workspaceId : 'default');
  });
}
