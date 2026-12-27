<script setup lang="ts">
/** 测验预览：按 quiz-1 结构化字段渲染，不解析自由文本。 */
interface Question { stem: string; options: string[]; answerIndex: number; explanation?: string }
defineProps<{ content: { title: string; questions: Question[] } }>();
</script>

<template>
  <section class="quiz-preview">
    <h3>{{ content.title }}</h3>
    <ol>
      <li v-for="(q, i) in content.questions" :key="i">
        <p>{{ q.stem }}</p>
        <ul class="options">
          <li v-for="(o, j) in q.options" :key="j" :class="{ answer: j === q.answerIndex }">{{ o }}</li>
        </ul>
        <p v-if="q.explanation" class="explain">{{ q.explanation }}</p>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.quiz-preview { font-size: 12px; }
h3 { font-size: 13px; margin: 0 0 6px; }
ol { padding-left: 18px; margin: 0; }
.options { list-style: none; padding: 0; margin: 4px 0; }
.options li { padding: 2px 6px; border: 1px solid rgba(128,128,128,.2); border-radius: 4px; margin: 2px 0; }
.answer { border-color: #2a7; }
.explain { opacity: .7; margin: 2px 0; }
</style>
