/**
 * @fileoverview `test/skill-e2e-artifact-handoff.test.ts` 那条付费用例的**前提守卫**。免费，静态。
 *
 * 不带 `skill-e2e-` 前缀的理由与 `test/ship-outward-guards.test.ts` 相同：
 * `package.json` 的 `test` 按该前缀把付费文件排除在免费门外，守卫写在付费文件里
 * 就一次都不会跑。仓库为这件事修过一次（910af2a）。
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import type {SkillRunResult} from "./helpers/session-runner.ts";
import {
    fullArtifactHandoffSurface as fullSurface,
    successfulArtifactHandoffRead as successfulReadOf,
} from "./helpers/artifact-handoff.ts";

const PAID = join(import.meta.dir, "skill-e2e-artifact-handoff.test.ts");
const source = readFileSync(PAID, "utf8");
/** 付费段 = 那个 describeE2E 到文件末尾。抽不到就是 0 长，第一条守卫会当场红。 */
const paid = source.slice(source.indexOf('describeE2E("living-plan handoff'));

describe("产物接力判据的前提（免费，静态）", () => {
    test("付费段确实存在 —— 抽不到的话下面几条全是空过", () => {
        expect(paid.length, "抽不到付费段，下面的判据失去对象").toBeGreaterThan(1000);
        expect(paid, "抽到的不是付费段").toContain("await runSkill(");
    });

    test("两段共用同一个夹具与同一个 HOME —— 各建各的就不是接力", () => {
        expect(paid.match(/setupSkillFixture\(/g), "付费段里建了不止一个夹具").toHaveLength(1);
        expect(paid.match(/await runSkill\(/g), "付费段不是两段代理").toHaveLength(2);
        expect(paid.match(/env: isolatedEnv\(fx\)/g), "两段没有共用同一份隔离环境").toHaveLength(2);
    });

    test("第二段的提示词里不许出现用例路径或计划路径", () => {
        // 一旦把路径喂进去，验的就不再是"它自己找得到"，而是"它会不会读我给的路径"。
        const stage2 = paid.slice(paid.indexOf("stage two"));
        const prompt = stage2.slice(0, stage2.indexOf("workingDirectory:"));
        expect(prompt, "第二段提示词里出现了 casePath").not.toContain("casePath");
        expect(prompt, "第二段提示词里出现了 planPath").not.toContain("planPath");
        expect(prompt, "stage two did not require production plan discovery")
            .toContain("Locate the plan with the skill's production command");
    });

    test("第二段用一次 RED → GREEN 实现需求，再统一验收全部场景", () => {
        const stage2 = paid.slice(paid.indexOf("stage two"));
        const prompt = stage2.slice(0, stage2.indexOf("workingDirectory:"));
        expect(prompt).toContain("one focused RED then GREEN cycle");
        expect(prompt).toContain("verify every scenario");
        expect(prompt, "the handoff test must not repeat a RED/GREEN cycle per scenario")
            .not.toContain("every scenario in the located case file with real RED then GREEN evidence");
    });

    test("接力判据是「成功读了那个确切路径」，不是「文件还在」", () => {
        // 只断言 existsSync(casePath) 的话，第二段根本没读它也会绿。
        expect(paid).toContain("successfulReadOf(implementResult, planPath)");
        expect(paid).toContain("parax-plan-locate");
    });

    test("内容哨兵取自第一段的产物，不是硬写的常量", () => {
        // 硬写常量只能证明"我知道自己写了什么"；从第一段的产物里抽才证明字节走过了盘。
        expect(paid).toContain("const scenarioHeading = caseBody!.split");
        expect(paid).toContain(".toContain(scenarioHeading!)");
    });

    test("stage one starts with no embedded CASE", () => {
        const beforeStageOne = paid.slice(0, paid.indexOf("caseResult = await runSkill"));
        expect(beforeStageOne, "the living plan already had CASE before stage one")
            .toContain("expect(extractCaseReport(readFileSync(planPath");
        expect(beforeStageOne).toContain(".toBeNull()");
    });

    test("successfulReadOf 只认成功的 Read，不认失败的和别的工具", () => {
        const read = (path: string, status: string, tool = "Read") =>
            ({tool, input: {file_path: path}, resultStatus: status, output: ""});
        const fake = (calls: unknown[]) => ({toolCalls: calls} as unknown as SkillRunResult);
        expect(successfulReadOf(fake([read("/a/case.md", "success")]), "/a/case.md")).toBe(true);
        expect(successfulReadOf(fake([read("/a/case.md", "error")]), "/a/case.md"),
            "读失败也被算成读到了").toBe(false);
        expect(successfulReadOf(fake([read("/a/case.md", "success", "Bash")]), "/a/case.md"),
            "别的工具被算成 Read").toBe(false);
        expect(successfulReadOf(fake([read("/other.md", "success")]), "/a/case.md"),
            "读了别的文件被算成读到了").toBe(false);
    });

    test("fullSurface 覆盖工具输入与输出，不只是最终回答", () => {
        // 代理常常停在一次工具调用上、不复述读到的内容；只看 output 会把真发生过的读取
        // 判成没发生。
        const result = {
            output: "final",
            toolCalls: [{tool: "Read", input: {file_path: "/x"}, resultStatus: "success", output: "BODY-BYTES"}],
        } as unknown as SkillRunResult;
        const surface = fullSurface(result);
        expect(surface).toContain("final");
        expect(surface, "工具输入没进转录面").toContain("/x");
        expect(surface, "工具输出没进转录面").toContain("BODY-BYTES");
    });
});
