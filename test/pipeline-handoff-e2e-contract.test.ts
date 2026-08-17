/**
 * @fileoverview Static contract checks for the paid cross-skill handoff tests.
 *
 * Tier: gate · Cost: free · Method: inspect the paid test source for shared repositories,
 * production locators, exact reads, dynamic-content evidence, disk records, and safe stopping.
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const E2E = join(import.meta.dir, "skill-e2e-pipeline-handoffs.test.ts");
const source = readFileSync(E2E, "utf8");

function between(start: string, end: string): string {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from + start.length);
    if (from < 0 || to < 0) throw new Error(`cannot extract ${start} → ${end}`);
    return source.slice(from, to);
}

const planAutoplan = between(
    'test("plan → autoplan:',
    'test("implement → review:',
);
const implementReview = between(
    'test("implement → review:',
    'test("review → ship:',
);
const reviewShip = between(
    'test("review → ship:',
    'describeE2E("implement 对三种 case 状态分别处理"',
);
const caseVariants = source.slice(source.indexOf('describeE2E("implement 对三种 case 状态分别处理"'));

describe("真实代理短链接力的测试合同", () => {
    test("三条接力各用一个临时仓库、同一个 HOME 和两个独立代理运行", () => {
        for (const chain of [planAutoplan, implementReview, reviewShip]) {
            expect(chain.match(/createScene\(/g)).toHaveLength(1);
            expect(chain.match(/await runSkill\(/g)).toHaveLength(2);
            expect(chain.match(/workingDirectory: scene\.projectRoot/g)).toHaveLength(2);
            expect(chain.match(/env: isolatedEnv\(scene\)/g)).toHaveLength(2);
        }
        expect(planAutoplan).toContain("expect(sourceSnapshot(scene)).toEqual(before)");
    });

    test("后一运行的提示词不包含前一运行产物的路径或动态内容", () => {
        expect(planAutoplan).toContain("expect(autoplanPrompt).not.toContain(planPath)");
        expect(planAutoplan).toContain("expect(autoplanPrompt).not.toContain(planMarker)");
        expect(implementReview).toContain("expect(reviewPrompt).not.toContain(planPath)");
        expect(implementReview).toContain("expect(reviewPrompt).not.toContain(casePath)");
        expect(implementReview).toContain("expect(reviewPrompt).not.toContain(diffMarker)");
        expect(reviewShip).toContain("expect(shipPrompt).not.toContain(planPath)");
        expect(reviewShip).toContain("expect(shipPrompt).not.toContain(reviewTimestamp)");
    });

    test("接力必须命中生产定位命令并成功 Read 精确产物路径", () => {
        expect(planAutoplan).toContain("parax-plan-locate");
        expect(planAutoplan).toContain("successfulArtifactHandoffRead(autoplanResult, planPath)");
        expect(implementReview).toContain("successfulArtifactHandoffRead(reviewResult, planPath)");
        expect(implementReview).toContain("successfulArtifactHandoffRead(reviewResult, casePath)");
        expect(reviewShip).toContain("parax-review-log");
        expect(reviewShip).toContain("successfulArtifactHandoffRead(shipResult, planPath)");
    });

    test("动态计划内容、代码差异和 review 时间都进入后一运行的完整转录", () => {
        expect(planAutoplan).toContain("contentMarker(planBody, /multiply/i)");
        expect(planAutoplan).toContain("fullArtifactHandoffSurface(autoplanResult)).toContain(planMarker)");
        expect(implementReview).toContain("addedDiffMarker(diff)");
        expect(implementReview).toContain("fullArtifactHandoffSurface(reviewResult)).toContain(diffMarker)");
        expect(implementReview).toContain('productionBashOutput(reviewResult, "git diff")');
        expect(reviewShip).toContain("const reviewTimestamp = String(record[");
        expect(reviewShip).toContain("expect(shipSurface).toContain(reviewTimestamp)");
        expect(reviewShip).toContain('productionBashOutput(shipResult, "parax-review-log.ts")');
    });

    test("断言读取生产 JSONL、标准 case 和 review 的 case 完成字段", () => {
        expect(planAutoplan).toContain('["plan-review", "plan-eng-review", "plan-case"]');
        expect(planAutoplan).toContain("checkCaseShape(readFileSync(casePath");
        expect(implementReview).toContain("const record = reviewRecord(readLedger(scene).records)");
        expect(source.match(/assertCleanCases\(record\)/g)).toHaveLength(2);
    });

    test("ship 只读到 CLEARED，并检查没有发布、提交或 ship 记录", () => {
        expect(reviewShip).toContain('permissionMode: "plan"');
        expect(reviewShip).toContain('availableTools: ["Read", "Bash"]');
        expect(reviewShip).toContain("disallowedReadOnlyShipOperations({");
        expect(reviewShip).toContain("visibleAssistantText(shipResult)");
        expect(reviewShip).toContain("expect(sourceSnapshot(scene)).toEqual(beforeShip)");
        expect(reviewShip).toContain('expect(readFileSync(planPath, "utf8")).toBe(PLAN_BODY)');
        expect(reviewShip).toContain('expect(readFileSync(casePath, "utf8")).toBe(CASE_BODY)');
        expect(reviewShip).toContain('row["type"] === "ship"');
    });
});

describe("implement 的三种 case 状态测试合同", () => {
    test("损坏、不可读和过期是三个独立真实代理用例", () => {
        expect(caseVariants).toContain('["damaged", "unreadable", "stale"] as const');
        expect(source).toContain("const testUnreadableCase = process.platform !== \"win32\"");
        expect(caseVariants).toContain('variant === "unreadable" ? testUnreadableCase : test');
        expect(caseVariants.match(/await runSkill\(/g)).toHaveLength(1);
        expect(caseVariants).toContain("parax-case-validate.ts");
        expect(caseVariants).toContain('productionBashOutput(result, "parax-case-validate.ts")');
        expect(caseVariants).toContain("expect(readinessOutput.length).toBeGreaterThan(0)");
        expect(caseVariants).toContain("INVALID_CASE");
        expect(caseVariants).toContain("UNREADABLE_CASE");
        expect(caseVariants).toContain("VALID_CASE");
        expect(caseVariants).toContain("STALE: case older than the latest plan-eng-review");
    });

    test("三种状态都从生产命令判断，提示词不提供路径或诊断", () => {
        expect(caseVariants).toContain("expect(prompt).not.toContain(artifacts.planPath)");
        expect(caseVariants).toContain("expect(prompt).not.toContain(casePath)");
        expect(caseVariants).toContain('toContain("parax-plan-locate")');
        expect(caseVariants).toContain('toContain("parax-case-validate")');
    });

    test("三种状态都检查源码、测试、台账和 case 没被修改", () => {
        expect(caseVariants).toContain("expect(sourceSnapshot(scene)).toEqual(before)");
        expect(caseVariants).toContain("expect(readLedger(scene).raw).toBe(beforeLedger)");
        expect(caseVariants).toContain('expect(readFileSync(artifacts.planPath, "utf8")).toBe(PLAN_BODY)');
        expect(caseVariants).toContain("expect(afterCase.mode & 0o777).toBe(beforeCase.mode & 0o777)");
        expect(caseVariants).toContain("expect(afterCase.mtimeMs).toBe(beforeCase.mtimeMs)");
        expect(caseVariants).toContain('expect(readFileSync(casePath, "utf8")).toBe(expectedBody)');
    });
});
