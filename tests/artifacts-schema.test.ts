import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkSchema, loadSchemaRegistry, validateArtifact } from '../electron/src/artifacts/schemaRegistry.js';

const root = path.resolve(import.meta.dirname, '..');
const registry = loadSchemaRegistry(root);

const quiz = {
  title: '资料测验',
  questions: [{ stem: '题干', options: ['A', 'B'], answerIndex: 0, explanation: '解析' }],
};

describe('产物 Schema 登记与严格校验', () => {
  it('登记首批 3 个 schema_version', () => {
    expect([...registry.keys()].sort()).toEqual(['flashcards-1', 'mindmap-1', 'quiz-1']);
  });

  it('合法结构化产物通过，自由文本被拒绝', () => {
    expect(() => validateArtifact(registry, 'quiz-1', quiz)).not.toThrow();
    expect(() => validateArtifact(registry, 'quiz-1', '一段自由文本')).toThrow('类型应为 object');
    expect(() => validateArtifact(registry, 'quiz-1', null)).toThrow();
  });

  it('缺字段 / 未登记属性 / 错类型 / minItems 都返回 ARTIFACT_SCHEMA_INVALID', () => {
    const cases: unknown[] = [
      { title: 'x' },
      { ...quiz, extraFreeText: '不解析自由文本' },
      { title: 'x', questions: [{}] },
      { title: 'x', questions: [] },
      { ...quiz, questions: [{ stem: 's', options: ['A'], answerIndex: 'zero' }] },
      { title: 42, questions: quiz.questions },
    ];
    for (const content of cases) {
      expect(() => validateArtifact(registry, 'quiz-1', content)).toThrowError(/ARTIFACT_SCHEMA_INVALID|类型应为|缺失|未在 Schema 登记|至少需要/);
      try {
        validateArtifact(registry, 'quiz-1', content);
      } catch (e) {
        expect((e as { code: string }).code).toBe('ARTIFACT_SCHEMA_INVALID');
      }
    }
    expect(() => validateArtifact(registry, 'quiz-999', quiz)).toThrow('产物 Schema 未登记');
  });

  it('checkSchema 给出具体定位，便于回归定位', () => {
    const schema = registry.get('quiz-1');
    expect(schema).toBeDefined();
    const problems = checkSchema(schema as NonNullable<typeof schema>, { title: 'x', questions: [{ stem: 1 }] });
    expect(problems.join(' ')).toContain('$.questions[0].answerIndex');
  });
});
