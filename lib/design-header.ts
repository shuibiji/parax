// design-header.ts — design doc 类型闭集(仅存量 profile 记录的 type 字段校验在用)。
// 冻结头机制已撤:正常 design.md 无 frontmatter(type 住夹名,task_type 住台账行),
// supersede 例外头由 sf-design-doc-validate 直接校验,不再有头解析器。

/** design doc 类型闭集:新功能、行为变更、保行为重构。 */
export const DESIGN_TYPES = ["feature", "change", "refactor"] as const;
export type DesignType = typeof DESIGN_TYPES[number];
