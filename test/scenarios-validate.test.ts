/**
 * @fileoverview scenarios.md 校验(不分组,平铺 `### S<n>`,每块 Given/When/Then 三件齐全)。
 */
import { describe, expect, test } from "bun:test";
import { computeCoverage, validateScenarioFile } from "../lib/scenario-checks.ts";

const S1 = "### S1: happy path\nGiven a\nWhen b\nThen c\n";
const S2 = "### S2: sad path\nGiven x\nWhen y\nThen z\n";
const VALID = `# Scenarios — wjq-login-20260613-101500\n${S1}\n${S2}`;

describe("validateScenarioFile (不分组,平铺)", () => {
  test("合法文档(标题 + 若干 `### S<n>` 块且 GWT 齐全)→ 无错", () => {
    expect(validateScenarioFile(VALID)).toEqual([]);
  });
  test("缺标题行 → 报错", () => {
    const errs = validateScenarioFile(S1);
    expect(errs.some((e) => e.includes("title"))).toBe(true);
  });
  test("无 `### S<n>` 块 → 报错", () => {
    const errs = validateScenarioFile("# Scenarios — x\nsome prose\nno blocks\n");
    expect(errs.some((e) => e.includes("no scenario blocks"))).toBe(true);
  });
  test("场景块缺 Then → 报错带块标题", () => {
    const errs = validateScenarioFile("# Scenarios — x\n### S1: half\nGiven a\nWhen b\n");
    expect(errs.some((e) => e.includes("half") && e.includes("Then"))).toBe(true);
  });
  test("多条场景都能检出(不因第一条报错就跳过第二条)", () => {
    // S1 缺 When+Then(2 errs), S2 缺 Given(1 err) → 共 3 条 missing
    const body = `# Scenarios — x\n### S1: bad\nGiven a\n### S2: also bad\nWhen b\nThen c\n`;
    const errs = validateScenarioFile(body);
    expect(errs.filter((e) => e.includes("missing"))).toHaveLength(3);
  });
});

describe("Then 可验证性:模糊断言扫整个 Then 子句(含续行)", () => {
  test("续行里的模糊断言也被抓(不只看含 Then 的行)", () => {
    const body = "# Scenarios — x\n### S1: t\nGiven a\nWhen b\nThen the row exists\nand it works correctly\n";
    expect(validateScenarioFile(body).some((e) => e.includes("not verifiable"))).toBe(true);
  });
  test("具体的多行 Then 续行不误报", () => {
    const body = "# Scenarios — x\n### S1: t\nGiven a\nWhen b\nThen returns HTTP 200\nand the body has id=5\n";
    expect(validateScenarioFile(body)).toEqual([]);
  });
  test("Given/When 行提到 Then 一词不误触 Then 子句扫描", () => {
    // codex 挑出:`^\s*Then\b` 锚行首才当步骤关键字,数据里的 "Then" 不计
    const body = '# Scenarios — x\n### S1: t\nGiven the "Then" column value is successful\nWhen the report is rendered\nThen returns HTTP 200\n';
    expect(validateScenarioFile(body)).toEqual([]);
  });
  test("Given 含 Then 一词不骗过 missing-Then 检查", () => {
    // codex R2:块里根本没真正的 Then 步骤,但 Given 行含 "Then" 词
    // -- 旧的非锚定 /\bThen\b/ 会误以为 Then 存在跳过报错;锚定后应报 missing Then
    const body = '# Scenarios — x\n### S1: masked missing then\nGiven the "Then" column value is 5\nWhen the report is rendered\n';
    const errs = validateScenarioFile(body);
    expect(errs.some((e) => e.includes("missing Then"))).toBe(true);
  });
  test("裸 works(无 correctly/properly 修饰)被拦", () => {
    // codex R3:works?\s*(correctly|...)? 现在 ? 可选,裸 works 也抓
    const body = "# Scenarios — x\n### S1: t\nGiven a\nWhen b\nThen it works\n";
    expect(validateScenarioFile(body).some((e) => e.includes("not verifiable"))).toBe(true);
  });
  test("中文模糊词被拦(正确/成功/正常/适当)", () => {
    const body = "# Scenarios — x\n### S1: t\nGiven a\nWhen b\nThen 结果正确\n";
    expect(validateScenarioFile(body).some((e) => e.includes("not verifiable"))).toBe(true);
  });
  test("CamelCase WorksWell 不误杀(works+well 非跨词)", () => {
    // codex R5:\s* 会让 works|well 跨词黏合误杀 WorksWell;\s+ 修后不误杀
    const body = "# Scenarios — x\n### S1: t\nGiven a\nWhen b\nThen the WorksWell integration returns HTTP 200\n";
    expect(validateScenarioFile(body)).toEqual([]);
  });
});

describe("computeCoverage 场景计数:只排除纯占位 none", () => {
  const PLAN = "## Premises\n- confirmed: x\n## Constraints\n- none\n";
  test("标题含 none 的合法场景计入(handle none of the inputs)", () => {
    const scn = "# Scenarios — x\n### S1: handle none of the inputs gracefully\nGiven a\nWhen b\nThen returns 400\n";
    expect(computeCoverage(PLAN, scn).scenarios.total).toBe(1);
  });
  test("纯占位 `### S1: none` 不计入", () => {
    const scn = "# Scenarios — x\n### S1: none\nGiven a\nWhen b\nThen returns 200\n";
    expect(computeCoverage(PLAN, scn).scenarios.total).toBe(0);
  });
  test("纯占位 `### S1 none`(无冒号)不计入", () => {
    // codex 挑出:仓库接受无冒号标题(S1 title),占位也一样
    const scn = "# Scenarios — x\n### S1 none\nGiven a\nWhen b\nThen returns 200\n";
    expect(computeCoverage(PLAN, scn).scenarios.total).toBe(0);
  });
});
