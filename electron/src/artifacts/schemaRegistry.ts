import fs from 'node:fs';
import path from 'node:path';
import { AppError } from '../server/errors.js';

/** 产物 JSON Schema 子集：不用自由文本，结构不合即 ARTIFACT_SCHEMA_INVALID。 */
export interface ArtifactSchema {
  schemaVersion: string;
  type: string;
  required?: string[];
  properties?: Record<string, ArtifactSchema>;
  items?: ArtifactSchema;
  minItems?: number;
}

export type SchemaRegistry = Map<string, ArtifactSchema>;

/** 从 harness/plugins/schemas/ 登记产物 schema_version；只认带 schemaVersion 的 JSON。 */
export function loadSchemaRegistry(root: string): SchemaRegistry {
  const dir = path.join(root, 'harness', 'plugins', 'schemas');
  const registry: SchemaRegistry = new Map();
  if (!fs.existsSync(dir)) return registry;
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith('.json')) continue;
    const schema = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) as ArtifactSchema;
    if (!schema.schemaVersion || schema.schemaVersion !== name.replace(/\.json$/, '')) {
      throw new AppError('ARTIFACT_SCHEMA_INVALID', `产物 Schema 版本与文件名不一致：${name}`);
    }
    if (registry.has(schema.schemaVersion)) {
      throw new AppError('ARTIFACT_SCHEMA_INVALID', `产物 Schema 重复登记：${schema.schemaVersion}`);
    }
    registry.set(schema.schemaVersion, schema);
  }
  return registry;
}

/** 严格校验：未登记的属性视为自由文本，一并拒绝。 */
export function checkSchema(schema: ArtifactSchema, value: unknown, at = '$'): string[] {
  const problems: string[] = [];
  const actual = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  if (schema.type && actual !== schema.type) {
    problems.push(`${at} 类型应为 ${schema.type}，实际 ${actual}`);
    return problems;
  }
  if (schema.type === 'array') {
    const items = value as unknown[];
    if (schema.minItems !== undefined && items.length < schema.minItems) {
      problems.push(`${at} 至少需要 ${schema.minItems} 项`);
    }
    if (schema.items) items.forEach((item, i) => problems.push(...checkSchema(schema.items as ArtifactSchema, item, `${at}[${i}]`)));
    return problems;
  }
  if (schema.type === 'object') {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in obj)) problems.push(`${at}.${key} 缺失`);
    }
    const properties = schema.properties ?? {};
    for (const key of Object.keys(obj)) {
      if (!(key in properties)) problems.push(`${at}.${key} 未在 Schema 登记`);
    }
    for (const [key, child] of Object.entries(properties)) {
      if (key in obj) problems.push(...checkSchema(child, obj[key], `${at}.${key}`));
    }
  }
  return problems;
}

/** 校验失败抛明确错误码，由调用方保证不写半成品 artifacts 记录。 */
export function validateArtifact(registry: SchemaRegistry, schemaVersion: string, content: unknown): void {
  const schema = registry.get(schemaVersion);
  if (!schema) throw new AppError('ARTIFACT_SCHEMA_INVALID', `产物 Schema 未登记：${schemaVersion}`);
  const problems = checkSchema(schema, content);
  if (problems.length) throw new AppError('ARTIFACT_SCHEMA_INVALID', problems.slice(0, 3).join('；'));
}
