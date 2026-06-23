/**
 * @fileoverview plan-validate 纯逻辑测试:无头正文 12 必备段 + 可选 supersedes 头 + 段名闭集。
 */
import { describe, expect, test } from "bun:test";
import { validatePlanDoc, PLAN_SECTIONS, PLAN_OPTIONAL_SECTIONS } from "../bin/plan.ts";

/** 合法正文(12 段全必在;无内容的段写"none")。 */
const BODY = `# Design: x

## Problem Statement
p

## Status Quo
s

## Existing Architecture
hook-up points

## Premises
- ok

## Cross-Model Perspective
none — second opinion not run

## Constraints
- c

## Narrowest Wedge
smallest slice

## Approaches Considered
- a

## Recommended Approach
chosen one

## Risks & Drawbacks
- r

## Dependencies
none

## Open Questions
none
`;

describe("validatePlanDoc(plan.md 模板,正常无头)", () => {
  test("合法文档(无 frontmatter)→ 无错", () => {
    expect(validatePlanDoc(BODY)).toEqual([]);
  });
  test("缺 Existing Architecture(旧版 feature 省略)→ 报错(现在三类都必写)", () => {
    const errs = validatePlanDoc(BODY.replace("## Existing Architecture\nhook-up points\n", ""));
    expect(errs.some((e) => e.includes("Existing Architecture"))).toBe(true);
  });
  test("PLAN_SECTIONS 含 plan 产出的 12 段,无任何下游回填段", () => {
    expect([...PLAN_SECTIONS].sort()).toEqual([
      "## Approaches Considered",
      "## Constraints",
      "## Cross-Model Perspective",
      "## Dependencies",
      "## Existing Architecture",
      "## Narrowest Wedge",
      "## Open Questions",
      "## Premises",
      "## Problem Statement",
      "## Recommended Approach",
      "## Risks & Drawbacks",
      "## Status Quo",
    ]);
  });
  test("非法段名(含旧模板的回填段)→ 报错", () => {
    const errs = validatePlanDoc(BODY + "\n## Review Audit Trail\nx\n");
    expect(errs.some((e) => e.includes("Review Audit Trail"))).toBe(true);
  });
  test("评审追加的 ## REVIEW REPORT 附录段 → 放行(可选段,不报非法)", () => {
    const withReport = BODY + "\n## REVIEW REPORT\n\n| Review | Status |\n|--------|--------|\n| Plan Review | clean |\n\n### Premise Gate\n- confirmed 2\n\nNO UNRESOLVED DECISIONS\n";
    expect(validatePlanDoc(withReport)).toEqual([]);
  });
  test("REVIEW REPORT 是可选的:评审前(无 REPORT)的 plan.md 不因缺它报错", () => {
    expect(validatePlanDoc(BODY).some((e) => e.includes("REVIEW REPORT"))).toBe(false);
  });
  test("PLAN_OPTIONAL_SECTIONS 含评审正文段(Failure Modes/Implementation Tasks)+附录(REVIEW REPORT)", () => {
    expect(PLAN_OPTIONAL_SECTIONS.has("## Failure Modes")).toBe(true);
    expect(PLAN_OPTIONAL_SECTIONS.has("## Implementation Tasks")).toBe(true);
    expect(PLAN_OPTIONAL_SECTIONS.has("## REVIEW REPORT")).toBe(true);
    expect(PLAN_SECTIONS.has("## REVIEW REPORT")).toBe(false);
  });
  test("评审正文段(Failure Modes/Implementation Tasks)可位于任意位置,不在末尾不报错", () => {
    const ok = BODY + "\n## Failure Modes\n\n| path | what |\n\n## Constraints\nextra\n";
    expect(validatePlanDoc(ok)).toEqual([]);
  });
  test("REVIEW REPORT 后面还有 `## ` 段 → 报'必须在末尾'(守删旧写新不变量)", () => {
    const bad = BODY + "\n## REVIEW REPORT\n\nx\n\n## Constraints\nextra\n";
    expect(validatePlanDoc(bad).some((e) => e.includes("must be the last"))).toBe(true);
  });
  test("重复的 ## REVIEW REPORT(旧份没删干净)→ 报'at most once'", () => {
    const bad = BODY + "\n## REVIEW REPORT\n\na\n\n## REVIEW REPORT\n\nb\n";
    expect(validatePlanDoc(bad).some((e) => e.includes("at most once"))).toBe(true);
  });
  test("围栏里引用的 ## 标题不算段名(不误杀)", () => {
    const withFence = BODY.replace("p\n", "p\n```markdown\n## Fenced Example Heading\n```\n");
    expect(validatePlanDoc(withFence)).toEqual([]);
  });
  test("缺必备段 → 报错", () => {
    const errs = validatePlanDoc(BODY.replace("## Premises\n- ok\n", ""));
    expect(errs.some((e) => e.includes("Premises"))).toBe(true);
  });
  test("必备段在场但正文空 → 报错(内容地板:空段=没回答)", () => {
    const errs = validatePlanDoc(BODY.replace("## Premises\n- ok\n", "## Premises\n\n"));
    expect(errs.some((e) => e.includes("empty") && e.includes("Premises"))).toBe(true);
  });
});

// plan.md 不再支持 supersede frontmatter:方案要改就原地改,不开新文件夹作废旧的。
// 对应的 supersede 头解析测试和 CLI 目标存在性测试已移除。
