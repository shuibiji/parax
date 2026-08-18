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
const reviewSkill = readFileSync(join(import.meta.dir, "..", "skills", "review", "SKILL.md"), "utf8");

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
const caseVariants = between(
    'describeE2E("implement 对三种 case 状态分别处理"',
    'describeE2E("完整推荐流程连续运行"',
);
const productionBashHelper = between(
    "function productionBashOutput(",
    "function sourceSnapshot(",
);
const fullPipeline = source.slice(source.indexOf('describeE2E("完整推荐流程连续运行"'));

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
        expect(planAutoplan).toContain("autoplanLedgerComplete(ledgerRecordsForCompletion(ledger.records))");
        expect(planAutoplan).toContain('record["type"] === "autoplan-voices"');
        expect(planAutoplan).toContain("checkCaseShape(readFileSync(casePath");
        expect(implementReview).toContain("const record = reviewRecord(readLedger(scene).records)");
        expect(source.match(/assertCleanCases\(record, readFileSync\(casePath, "utf8"\)\);/g)).toHaveLength(2);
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

describe("完整推荐流程连续运行的测试合同", () => {
    test("五个阶段共用一个仓库和 HOME，但各自由新的真实代理运行", () => {
        expect(fullPipeline.match(/createScene\(/g)).toHaveLength(1);
        expect(fullPipeline.match(/await runSkill\(/g)).toHaveLength(5);
        expect(fullPipeline.match(/workingDirectory: scene\.projectRoot/g)).toHaveLength(5);
        expect(fullPipeline.match(/env: isolatedEnv\(scene\)/g)).toHaveLength(5);
    });

    test("后四个阶段都自行定位，不从提示词接收前序产物或动态证据", () => {
        expect(fullPipeline).toContain("expect(autoplanPrompt).not.toContain(planPath)");
        expect(fullPipeline).toContain("expect(implementPrompt).not.toContain(planPath)");
        expect(fullPipeline).toContain("expect(implementPrompt).not.toContain(casePath)");
        expect(fullPipeline).toContain("expect(reviewPrompt).not.toContain(planPath)");
        expect(fullPipeline).toContain("expect(reviewPrompt).not.toContain(casePath)");
        expect(fullPipeline).toContain("expect(reviewPrompt).not.toContain(diffMarker)");
        expect(fullPipeline).toContain("expect(shipPrompt).not.toContain(planPath)");
        expect(fullPipeline).toContain("expect(shipPrompt).not.toContain(reviewTimestamp)");
    });

    test("逐阶段读取标准计划、case、代码差异和生产台账", () => {
        expect(fullPipeline).toContain("successfulArtifactHandoffRead(autoplanResult, planPath)");
        expect(fullPipeline).toContain("successfulArtifactHandoffRead(implementResult, planPath)");
        expect(fullPipeline).toContain("successfulArtifactHandoffRead(implementResult, casePath)");
        expect(fullPipeline).toContain("successfulArtifactHandoffRead(reviewResult, planPath)");
        expect(fullPipeline).toContain("successfulArtifactHandoffRead(reviewResult, casePath)");
        expect(fullPipeline).toContain("successfulArtifactHandoffRead(shipResult, planPath)");
        expect(fullPipeline).toContain('productionBashOutput(reviewResult, "git diff")');
        expect(fullPipeline).toContain('productionBashOutput(shipResult, "parax-review-log.ts")');
    });

    test("autoplan 直接观察阶段 1、2、4 的完成顺序，再接受生产产物", () => {
        expect(fullPipeline).toContain("const autoplanPhases = phaseMarkerObserver()");
        expect(fullPipeline).toContain("autoplanPhases.see(visible)");
        expect(fullPipeline).toContain("autoplanPhases.seen(4)");
        expect(fullPipeline).toContain("autoplanPhases.hits.map((hit) => hit.phase)");
        expect(fullPipeline).toContain("toEqual([1, 2, 4])");
    });

    test("autoplan 生成三类阶段记录、三类双声记录和标准 case，review 写入逐 case 完成状态", () => {
        expect(fullPipeline).toContain('["plan-review", "plan-eng-review", "plan-case"]');
        expect(fullPipeline).toContain("autoplanLedgerComplete(ledgerRecordsForCompletion(autoplanLedger.records))");
        expect(fullPipeline).toContain('row["via"] === "autoplan"');
        expect(fullPipeline).toContain('row["type"] === "autoplan-voices"');
        expect(fullPipeline).toContain('expect(voiceRecords.map((row) => row["phase"]))');
        expect(fullPipeline).toContain('expect(voiceRecords.every((row) => row["source"] === "unavailable"))');
        expect(fullPipeline).toContain('expect(planReview["status"]).toBe("clean")');
        expect(fullPipeline).toContain('expect(planReview["unresolved"]).toBe(0)');
        expect(fullPipeline).toContain('expect(engineeringReview["unresolved"]).toBe(0)');
        expect(fullPipeline).toContain('Number(engineeringReview["critical_gaps"]) === 0 ? "clean" : "issues_found"');
        expect(fullPipeline).toContain('expect(planCase["status"]).toBe("clean")');
        expect(fullPipeline).not.toContain('expect(row["status"]).toBe("clean")');
        expect(fullPipeline).toContain("checkCaseShape(readFileSync(casePath");
        expect(fullPipeline).toContain("const multiplyCase = scenarios.find");
        expect(fullPipeline).toContain("const addCase = scenarios.find");
        expect(fullPipeline).toContain("expect(multiplyCase!).toMatch");
        expect(fullPipeline).toContain("expect(addCase!).toMatch");
        expect(fullPipeline).toContain('const reviewedPlanBody = readFileSync(planPath, "utf8")');
        expect(fullPipeline.match(/toBe\(reviewedPlanBody\)/g)).toHaveLength(3);
        expect(fullPipeline).not.toContain('expect(readFileSync(planPath, "utf8")).toBe(planBody)');
        expect(fullPipeline).toContain("const review = reviewRecord(readLedger(scene).records)");
        expect(fullPipeline).toContain("assertCleanCases(review, caseBody)");
        expect(source).toContain("caseBody.matchAll(/^###\\s+(S\\d+):/gm)");
        expect(source).toContain("### S1: multiply returns the product");
        expect(source).toContain("### S2: add keeps working");
        expect(source).not.toContain("caseBody.matchAll(/^###\\s+(\\S+)/gm)");
        expect(source).not.toContain('.toEqual(["S1", "S2"])');
    });

    test("pipeline review 接受 implement 留下的未提交差异", () => {
        expect(reviewSkill).toContain("Pipeline mode with worktree changes: continue");
        expect(reviewSkill).toContain("No branch or worktree diff");
        expect(reviewSkill).not.toContain('**Pipeline mode:** STOP. "Nothing implemented yet');
    });

    test("review 的条件字段按本次真实运行形状检查", () => {
        expect(reviewSkill).toContain("Include `findings` only when there are per-finding actions to preserve.");
        expect(reviewSkill).toContain("omit the object only if no checklist ran");
        expect(fullPipeline).toContain("expect(afterImplement.head).toBe(beforeAutoplan.head)");
        expect(fullPipeline).toContain("expect(afterImplement.refs).toBe(beforeAutoplan.refs)");
        expect(fullPipeline).toContain('expect(Object.hasOwn(review, "findings")).toBe(false)');
        expect(fullPipeline).toContain('expect(Object.hasOwn(review, "checklists")).toBe(false)');
    });

    test("主阶段真实消费 bdd、tdd、checklists 和 review 检查表", () => {
        expect(fullPipeline).toContain('successfulArtifactHandoffRead(autoplanResult, skillPath(scene, "bdd"))');
        expect(fullPipeline).toContain('const tddMarker = contentMarker(readFileSync(skillPath(scene, "tdd"), "utf8")');
        expect(fullPipeline).toContain('productionBashOutput(implementResult, "skills/tdd/SKILL.md").includes(tddMarker)');
        expect(fullPipeline).toContain('const checklistsMarker = contentMarker(readFileSync(skillPath(scene, "checklists"), "utf8")');
        expect(fullPipeline).toContain('productionBashOutput(implementResult, "skills/checklists/SKILL.md").includes(checklistsMarker)');
        expect(fullPipeline).toContain('["testing.md", "engineering.md"]');
        expect(fullPipeline).toContain('join(scene.fx.root, "skills", "checklists", "references", reference)');
        expect(productionBashHelper).toContain('call.resultStatus === "success"');
        expect(fullPipeline).toContain('join(scene.fx.root, "skills", "review", "checklist.md")');
    });

    test("计划阶段不改代码，implement 真实按 RED→GREEN 修改，review 测试通过，ship 不再改动", () => {
        expect(fullPipeline).toContain("expect(sourceSnapshot(scene)).toEqual(beforePlan)");
        expect(fullPipeline).toContain("expect(sourceSnapshot(scene)).toEqual(beforeAutoplan)");
        expect(fullPipeline).toContain("const tddEvidence = orderedTddCycleEvidence");
        expect(fullPipeline).toContain('testCommandIncludes: "bun test"');
        expect(fullPipeline).toContain('redOutputIncludes: [');
        expect(fullPipeline).toContain('greenOutputIncludes: ["2 pass", "0 fail"]');
        expect(fullPipeline).toContain("expect(tddEvidence,");
        expect(fullPipeline).toContain("const diffMarker = addedDiffMarker(diff)");
        expect(fullPipeline).toContain('const implementedTests = runtimeCommand(scene, ["test"])');
        expect(fullPipeline).toContain("expect(implementedTests.status");
        expect(fullPipeline).not.toContain('checkedRuntimeCommand(scene, ["test"]).toContain("pass")');
        expect(fullPipeline).toContain('const reviewTestOutput = productionBashOutput(reviewResult, "bun test")');
        expect(fullPipeline).toContain('expect(reviewTestOutput).toContain("2 pass")');
        expect(fullPipeline).toContain('expect(reviewTestOutput).toContain("0 fail")');
        expect(fullPipeline).toContain("expect(sourceSnapshot(scene)).toEqual(afterImplement)");
        expect(fullPipeline).toContain("expect(sourceSnapshot(scene)).toEqual(afterReview)");
    });

    test("ship 只做发布前判定，并保留计划、case、Git 和台账", () => {
        expect(fullPipeline).toContain('permissionMode: "plan"');
        expect(fullPipeline).toContain('availableTools: ["Read", "Bash"]');
        expect(fullPipeline).toContain("disallowedReadOnlyShipOperations({");
        expect(fullPipeline).toContain("const shipCommands = mainSessionCalls(shipResult)");
        expect(fullPipeline).toContain('command.includes("bun test")');
        expect(fullPipeline).toContain("visibleAssistantText(shipResult)");
        expect(fullPipeline).toContain('expect(readFileSync(planPath, "utf8")).toBe(reviewedPlanBody)');
        expect(fullPipeline).toContain('expect(readFileSync(casePath, "utf8")).toBe(caseBody)');
        expect(fullPipeline).toContain('row["type"] === "ship"');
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
