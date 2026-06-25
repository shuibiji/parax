/**
 * @fileoverview plan-validate 纯逻辑测试:无头正文 12 必备段 + 可选 supersedes 头 + 段名闭集。
 */
import { describe, expect, test } from "bun:test";
import { validatePlanDoc, planSubstanceHash, PLAN_SECTIONS, PLAN_OPTIONAL_SECTIONS } from "../bin/plan.ts";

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
  test("PLAN_OPTIONAL_SECTIONS 含评审正文段(Implementation Contract/Failure Modes/Implementation Tasks)+附录(REVIEW REPORT)", () => {
    expect(PLAN_OPTIONAL_SECTIONS.has("## Implementation Contract")).toBe(true);
    expect(PLAN_OPTIONAL_SECTIONS.has("## Failure Modes")).toBe(true);
    expect(PLAN_OPTIONAL_SECTIONS.has("## Implementation Tasks")).toBe(true);
    expect(PLAN_OPTIONAL_SECTIONS.has("## REVIEW REPORT")).toBe(true);
    expect(PLAN_SECTIONS.has("## REVIEW REPORT")).toBe(false);
  });
  test("eng-review 写的 ## Implementation Contract 正文段 → 放行(可选段,不报非法)", () => {
    const withContract = BODY + "\n## Implementation Contract\n\ninputs: x; outputs: y; errors: E\n";
    expect(validatePlanDoc(withContract)).toEqual([]);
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

describe("planSubstanceHash(plan 实质指纹,陈旧检测用)", () => {
  test("同输入 → 同指纹(确定性)", () => {
    expect(planSubstanceHash(BODY)).toBe(planSubstanceHash(BODY));
  });

  test("追加 REVIEW REPORT 附录 → 指纹不变(评审报告不算实质改)", () => {
    const withReport = BODY + "\n## REVIEW REPORT\n\n| Review | Status |\n|--------|--------|\n| Eng Review | clean |\n\nVERDICT: ENG clean\n0 UNRESOLVED DECISIONS\n";
    expect(planSubstanceHash(withReport)).toBe(planSubstanceHash(BODY));
  });

  test("追加 Decision Audit Trail 附录 → 指纹不变(autoplan 中间产物不算实质)", () => {
    const withTrail = BODY + "\n## Decision Audit Trail\n\nsome autoplan notes\n";
    expect(planSubstanceHash(withTrail)).toBe(planSubstanceHash(BODY));
  });

  test("改实质段(Constraints)→ 指纹变(实质改被捕获)", () => {
    const changed = BODY.replace("- c", "- totally different constraint");
    expect(planSubstanceHash(changed)).not.toBe(planSubstanceHash(BODY));
  });

  test("改 Failure Modes(eng-review 写的实质段)→ 指纹变", () => {
    const base = BODY + "\n## Failure Modes\n\n| path | rescue |\n| a | b |\n";
    const changed = BODY + "\n## Failure Modes\n\n| path | rescue |\n| a | DIFFERENT |\n";
    expect(planSubstanceHash(changed)).not.toBe(planSubstanceHash(base));
  });

  test("改 Implementation Contract(eng-review 写的实质段)→ 指纹变(评审后改契约必让评审陈旧)", () => {
    const base = BODY + "\n## Implementation Contract\n\ninputs: x; errors: returns 400 on empty\n";
    const changed = BODY + "\n## Implementation Contract\n\ninputs: x; errors: returns 500 on empty\n";
    expect(planSubstanceHash(changed)).not.toBe(planSubstanceHash(base));
  });

  test("Implementation Contract 在 REVIEW REPORT 之外:契约入哈希,REPORT 不入(二者正交)", () => {
    const withContract = BODY + "\n## Implementation Contract\n\nerrors: E1\n";
    const plusReport = withContract + "\n## REVIEW REPORT\n\n| Review | Status |\n|--------|--------|\n| Eng Review | clean |\n\n0 UNRESOLVED DECISIONS\n";
    // 追加 REPORT 不动指纹,但契约段在指纹内
    expect(planSubstanceHash(plusReport)).toBe(planSubstanceHash(withContract));
    expect(planSubstanceHash(withContract)).not.toBe(planSubstanceHash(BODY));
  });

  test("围栏内的实质改动 → 指纹变(围栏里的代码/schema 也是实质,不被剥掉漏检)", () => {
    const base = BODY.replace("chosen", "chosen\n```\nconst x = 1;\n```");
    const changed = BODY.replace("chosen", "chosen\n```\nconst x = 999;\n```");
    expect(planSubstanceHash(changed)).not.toBe(planSubstanceHash(base));
  });

  test("围栏里的假 ## 标题不割断真段(段边界围栏感知,内容不被错切)", () => {
    // Problem Statement 段里嵌一个围栏假标题;真 Constraints 段内容须仍被完整算入,不被假标题截断。
    const withFence = BODY.replace("## Problem Statement\np", "## Problem Statement\np\n```\n## Constraints\nfake inner\n```");
    // 改真 Constraints → 仍应变(证明真段被正确识别,没被围栏假标题顶替)。
    const changedReal = withFence.replace("- c", "- c REAL CHANGE");
    expect(planSubstanceHash(changedReal)).not.toBe(planSubstanceHash(withFence));
  });
});

// plan.md 不再支持 supersede frontmatter:方案要改就原地改,不开新文件夹作废旧的。
// 对应的 supersede 头解析测试和 CLI 目标存在性测试已移除。
