/**
 * @fileoverview 构建前言中的产物结构与语义语言规则
 */

/**
 * 生成前言阶段的产物语言规则
 *
 * 由 design-review plan-case ship codex qa qa-only design-consultation autoplan plan-tune plan
 * plan-review review parax-upgrade plan-eng-review design-shotgun codegraph plan-design-review
 * design-html implement 和 learn Skills 消费
 * @returns 固定结构与动态内容的语言边界
 */
export function genArtifactLanguage(): string {
    return `## Artifact Language

Keep schema-defined artifact structure in English: fixed Markdown headings, table column names,
JSON and JSONL keys, enum and status tokens, schema labels, and machine markers. Do not translate
those identifiers.

Write generated semantic content in the user's language. When an artifact records user-provided
text, preserve that text unless the user explicitly requests translation or rewriting. Dynamic
headings may use the user's language when the heading itself is semantic content; schema-defined
heading names remain English.`;
}
