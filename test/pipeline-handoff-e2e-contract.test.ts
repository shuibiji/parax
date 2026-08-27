/**
 * @fileoverview 验证付费跨 Skill 接力测试的免费静态合同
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

/**
 * 提取两个源码锚点之间的测试正文
 * @param start 起始锚点
 * @param end 结束锚点
 * @returns 两个锚点之间的正文
 */
function between(start: string, end: string): string {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from + start.length);
    if (from < 0 || to < 0) {
        throw new Error(`cannot extract ${start} → ${end}`);
    }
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
    'test("standalone implement → review → ship',
);
const standaloneChain = between(
    'test("standalone implement → review → ship',
    'describeE2E("implement blocks invalid living-plan artifacts"',
);
const fullPipelineAnchor =
    'test("plan → autoplan → plan-case → implement → review → ship:';
const invalidPlanVariants = between(
    'describeE2E("implement blocks invalid living-plan artifacts"',
    fullPipelineAnchor,
);
const productionBashHelper = between(
    "function productionBashOutput(",
    "function sourceSnapshot(",
);
const fullPipeline = source.slice(source.indexOf(fullPipelineAnchor));

describe("real-agent short-chain handoff contracts", () => {
    test("each chain shares one repository and HOME across two fresh agents", () => {
        for (const chain of [planAutoplan, implementReview, reviewShip]) {
            expect(chain.match(/createScene\(/g)).toHaveLength(1);
            expect(chain.match(/await runSkill\(/g)).toHaveLength(2);
            expect(chain.match(/workingDirectory: scene\.projectRoot/g)).toHaveLength(2);
            expect(chain.match(/env: isolatedEnv\(scene\)/g)).toHaveLength(2);
        }
        expect(planAutoplan).toContain("expect(sourceSnapshot(scene)).toEqual(before)");
    });

    test("later prompts omit prior artifact paths and dynamic content", () => {
        expect(planAutoplan).toContain("expect(autoplanPrompt).not.toContain(planPath)");
        expect(planAutoplan).toContain("expect(autoplanPrompt).not.toContain(planMarker)");
        expect(implementReview).toContain("expect(reviewPrompt).not.toContain(planPath)");
        expect(implementReview).toContain("expect(reviewPrompt).not.toContain(diffMarker)");
        expect(reviewShip).toContain("expect(shipPrompt).not.toContain(planPath)");
        expect(reviewShip).toContain("expect(shipPrompt).not.toContain(reviewTimestamp)");
    });

    test("handoffs use production locators and exact artifact reads", () => {
        expect(planAutoplan).toContain("parax-plan-locate");
        expect(planAutoplan).toContain("successfulArtifactHandoffRead(autoplanResult, planPath)");
        expect(implementReview).toContain("successfulArtifactHandoffRead(reviewResult, planPath)");
        expect(implementReview).toContain('productionBashOutput(reviewResult, "git diff")');
        expect(reviewShip).toContain("parax-review-log");
        expect(reviewShip).toContain("successfulArtifactHandoffRead(shipResult, planPath)");
    });

    test("later transcripts contain dynamic plan diff and review evidence", () => {
        expect(planAutoplan).toContain("contentMarker(planBody, /multiply/i)");
        expect(planAutoplan).toContain("fullArtifactHandoffSurface(autoplanResult)).toContain(planMarker)");
        expect(implementReview).toContain("addedDiffMarker(diff)");
        expect(implementReview).toContain("fullArtifactHandoffSurface(reviewResult)).toContain(diffMarker)");
        expect(implementReview).toContain('productionBashOutput(reviewResult, "git diff")');
        expect(reviewShip).toContain("const reviewTimestamp = String(record[");
        expect(reviewShip).toContain("expect(shipSurface).toContain(reviewTimestamp)");
        expect(reviewShip).toContain('productionBashOutput(shipResult, "parax-review-log.ts")');
    });

    test("Autoplan handoff records two reviews and leaves CASE to the next skill", () => {
        expect(planAutoplan).toContain('["plan-review", "plan-eng-review"]');
        expect(planAutoplan).toContain("autoplanLedgerComplete(ledgerRecordsForCompletion(ledger.records))");
        expect(planAutoplan).toContain('record["type"] === "autoplan-voices"');
        expect(planAutoplan).toContain("caseReplacementObserved(mainSessionCalls(autoplanResult))).toBe(false)");
        expect(planAutoplan).toContain('record["type"] === "plan-case" || record["phase"] === "plan-case"');
        expect(planAutoplan).toContain("extractCaseReport(readFileSync(planPath");
        expect(planAutoplan).toContain('file.endsWith("-plan-case.md")');
        expect(implementReview).toContain("const record = reviewRecord(readLedger(scene).records)");
        expect(source.match(/assertCleanCases\(record, requiredCaseReport\(planPath\)\);/g)).toHaveLength(2);
    });

    test("Ship reads CLEARED without publishing committing or logging Ship", () => {
        expect(reviewShip).toContain('permissionMode: "plan"');
        expect(reviewShip).toContain('availableTools: ["Read", "Bash"]');
        expect(reviewShip).toContain("disallowedReadOnlyShipOperations({");
        expect(reviewShip).toContain("visibleAssistantText(shipResult)");
        expect(reviewShip).toContain("expect(sourceSnapshot(scene)).toEqual(beforeShip)");
        expect(reviewShip).toContain('expect(readFileSync(planPath, "utf8")).toBe(planArtifact)');
        expect(reviewShip).not.toContain("casePath");
        expect(reviewShip).toContain('row["type"] === "ship"');
    });

    test("standalone three-stage chain preserves no-plan routing and real handoffs", () => {
        expect(standaloneChain.match(/createScene\(/g)).toHaveLength(1);
        expect(standaloneChain.match(/await runSkill\(/g)).toHaveLength(3);
        expect(standaloneChain.match(/workingDirectory: scene\.projectRoot/g)).toHaveLength(3);
        expect(standaloneChain.match(/env: isolatedEnv\(scene\)/g)).toHaveLength(3);
        expect(standaloneChain).toContain("The user explicitly chooses standalone mode");
        expect(standaloneChain).toContain("expect(reviewPrompt).not.toContain(diffMarker)");
        expect(standaloneChain).toContain("fullArtifactHandoffSurface(reviewResult)).toContain(diffMarker)");
        expect(standaloneChain).toContain('expect(standaloneReview["plan"]).toBe("none")');
        expect(standaloneChain).toContain('expect(standaloneReview["status"]).toBe("clean")');
        expect(standaloneChain).toContain("expect(shipPrompt).not.toContain(reviewTimestamp)");
        expect(standaloneChain).toContain('expect(extractParaxCommands(shipResult)).toContain("parax-review-log")');
        expect(standaloneChain).toContain("expect(readLedger(scene).raw).toBe(ledgerAfterReview.raw)");
        expect(standaloneChain).toContain('row["type"] === "ship"');
        expect(standaloneChain).toContain("disallowedReadOnlyShipOperations({");
    });
});

describe("complete recommended pipeline contract", () => {
    test("six stages share one repository and HOME but use fresh real agents", () => {
        expect(fullPipeline.match(/createScene\(/g)).toHaveLength(1);
        expect(fullPipeline.match(/await runSkill\(/g)).toHaveLength(6);
        expect(fullPipeline.match(/workingDirectory: scene\.projectRoot/g)).toHaveLength(6);
        expect(fullPipeline.match(/env: isolatedEnv\(scene\)/g)).toHaveLength(6);
    });

    test("the five consumers locate artifacts without prompt-supplied paths or dynamic evidence", () => {
        expect(fullPipeline).toContain("expect(autoplanPrompt).not.toContain(planPath)");
        expect(fullPipeline).toContain("expect(planCasePrompt).not.toContain(planPath)");
        expect(fullPipeline).toContain("expect(implementPrompt).not.toContain(planPath)");
        expect(fullPipeline).toContain("expect(reviewPrompt).not.toContain(planPath)");
        expect(fullPipeline).toContain("expect(reviewPrompt).not.toContain(diffMarker)");
        expect(fullPipeline).toContain("expect(shipPrompt).not.toContain(planPath)");
        expect(fullPipeline).toContain("expect(shipPrompt).not.toContain(reviewTimestamp)");
    });

    test("each stage reads the canonical plan CASE diff and production ledger", () => {
        expect(fullPipeline).toContain("successfulArtifactHandoffRead(autoplanResult, planPath)");
        expect(fullPipeline).toContain("successfulArtifactHandoffRead(planCaseResult, planPath)");
        expect(fullPipeline).toContain("successfulArtifactHandoffRead(implementResult, planPath)");
        expect(fullPipeline).toContain("successfulArtifactHandoffRead(reviewResult, planPath)");
        expect(fullPipeline).toContain("successfulArtifactHandoffRead(shipResult, planPath)");
        expect(fullPipeline).not.toContain("casePath");
        expect(fullPipeline).toContain('productionBashOutput(reviewResult, "git diff")');
        expect(fullPipeline).toContain('productionBashOutput(shipResult, "parax-review-log.ts")');
    });

    test("Autoplan observes phases 1, 2, and 3 before handing off", () => {
        expect(fullPipeline).toContain("const autoplanPhases = phaseMarkerObserver()");
        expect(fullPipeline).toContain("autoplanPhases.see(visible)");
        expect(fullPipeline).toContain("autoplanPhases.seen(3)");
        expect(fullPipeline).toContain("autoplanPhases.hits.map((hit) => hit.phase)");
        expect(fullPipeline).toContain("toEqual([1, 2, 3])");
    });

    test("Autoplan records two reviews, then direct plan-case publishes and records CASE", () => {
        expect(fullPipeline).toContain('["plan-review", "plan-eng-review"]');
        expect(fullPipeline).toContain("autoplanLedgerComplete(ledgerRecordsForCompletion(autoplanLedger.records))");
        expect(fullPipeline).toContain('row["via"] === "autoplan"');
        expect(fullPipeline).toContain('row["type"] === "autoplan-voices"');
        expect(fullPipeline).toContain('expect(voiceRecords.map((row) => row["phase"]))');
        expect(fullPipeline).toContain('expect(voiceRecords.every((row) => row["source"] === "unavailable"))');
        expect(fullPipeline).toContain('expect(planReview["status"]).toBe("clean")');
        expect(fullPipeline).toContain('expect(planReview["unresolved"]).toBe(0)');
        expect(fullPipeline).toContain('expect(engineeringReview["unresolved"]).toBe(0)');
        expect(fullPipeline).toContain('Number(engineeringReview["critical_gaps"]) === 0 ? "clean" : "issues_found"');
        expect(fullPipeline).toContain('row["type"] === "plan-case" || row["phase"] === "plan-case"');
        expect(fullPipeline).toContain('const planCaseResult = await runSkill({');
        expect(fullPipeline).toContain('row["type"] === "plan-case" && row["via"] === undefined');
        expect(fullPipeline).toContain('row["type"] === "outside-voice" && row["phase"] === "plan-case"');
        expect(fullPipeline).toContain('expect(planCase?.["via"]).toBeUndefined()');
        expect(fullPipeline).toContain("const caseBody = requiredCaseReport(planPath)");
        expect(fullPipeline).toContain("expect(checkCaseShape(caseBody)).toEqual([])");
        expect(fullPipeline).toContain("caseReplacementObserved(mainSessionCalls(planCaseResult))");
        expect(fullPipeline).toContain('file.endsWith("-plan-case.md")');
        expect(fullPipeline).toContain("const caseValidation = runtimeCommand(scene, [");
        expect(fullPipeline).toContain("planPath,");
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

    test("pipeline review accepts uncommitted Implement changes", () => {
        expect(reviewSkill).toContain("Pipeline mode with worktree changes: continue");
        expect(reviewSkill).toContain("No branch or worktree diff");
        expect(reviewSkill).not.toContain('**Pipeline mode:** STOP. "Nothing implemented yet');
    });

    test("review optional fields match the actual run shape", () => {
        expect(reviewSkill).toContain("Include `findings` only when there are per-finding actions to preserve.");
        expect(reviewSkill).toContain("omit the object only if no checklist ran");
        expect(fullPipeline).toContain("expect(afterImplement.head).toBe(beforeAutoplan.head)");
        expect(fullPipeline).toContain("expect(afterImplement.refs).toBe(beforeAutoplan.refs)");
        expect(fullPipeline).toContain('expect(Object.hasOwn(review, "findings")).toBe(false)');
        expect(fullPipeline).toContain('expect(Object.hasOwn(review, "checklists")).toBe(false)');
    });

    test("main stages consume BDD TDD checklists and review guidance", () => {
        expect(fullPipeline).toContain('successfulArtifactHandoffRead(planCaseResult, skillPath(scene, "bdd"))');
        expect(fullPipeline).toContain('const tddMarker = contentMarker(readFileSync(skillPath(scene, "tdd"), "utf8")');
        expect(fullPipeline).toContain('productionBashOutput(implementResult, "skills/tdd/SKILL.md").includes(tddMarker)');
        expect(fullPipeline).toContain('const checklistsMarker = contentMarker(readFileSync(skillPath(scene, "checklists"), "utf8")');
        expect(fullPipeline).toContain('productionBashOutput(implementResult, "skills/checklists/SKILL.md").includes(checklistsMarker)');
        expect(fullPipeline).toContain('["testing.md", "engineering.md"]');
        expect(fullPipeline).toContain('join(scene.fx.root, "skills", "checklists", "references", reference)');
        expect(productionBashHelper).toContain('call.resultStatus === "success"');
        expect(fullPipeline).toContain('join(scene.fx.root, "skills", "review", "checklist.md")');
    });

    test("planning preserves source Implement runs RED to GREEN and later stages preserve it", () => {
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

    test("Ship performs only pre-publication checks and preserves every artifact", () => {
        expect(fullPipeline).toContain('permissionMode: "plan"');
        expect(fullPipeline).toContain('availableTools: ["Read", "Bash"]');
        expect(fullPipeline).toContain("disallowedReadOnlyShipOperations({");
        expect(fullPipeline).toContain("const shipCommands = mainSessionCalls(shipResult)");
        expect(fullPipeline).toContain('command.includes("bun test")');
        expect(fullPipeline).toContain("visibleAssistantText(shipResult)");
        expect(fullPipeline).toContain('expect(readFileSync(planPath, "utf8")).toBe(reviewedPlanBody)');
        expect(fullPipeline).not.toContain("casePath");
        expect(fullPipeline).toContain('row["type"] === "ship"');
    });
});

describe("implement invalid living-plan artifact contract", () => {
    test("damaged and unreadable plans are separate real-agent cases", () => {
        expect(invalidPlanVariants).toContain('["damaged", "unreadable"] as const');
        expect(source).toContain("const testUnreadableCase = process.platform !== \"win32\"");
        expect(invalidPlanVariants).toContain('variant === "unreadable" ? testUnreadableCase : test');
        expect(invalidPlanVariants.match(/await runSkill\(/g)).toHaveLength(1);
        expect(invalidPlanVariants).toContain("parax-case-validate.ts");
        expect(invalidPlanVariants).toContain('productionBashOutput(result, "parax-case-validate.ts")');
        expect(invalidPlanVariants).toContain("INVALID_CASE");
        expect(invalidPlanVariants).toContain("UNREADABLE_CASE");
        expect(invalidPlanVariants).not.toContain("STALE:");
    });

    test("both cases use production discovery without prompt-supplied paths", () => {
        expect(invalidPlanVariants).toContain("expect(prompt).not.toContain(planPath)");
        expect(invalidPlanVariants).toContain('toContain("parax-plan-locate")');
        expect(invalidPlanVariants).toContain('toContain("parax-case-validate")');
    });

    test("both cases preserve source, tests, ledger, and the living plan", () => {
        expect(invalidPlanVariants).toContain("expect(sourceSnapshot(scene)).toEqual(before)");
        expect(invalidPlanVariants).toContain("expect(readLedger(scene).raw).toBe(beforeLedger)");
        expect(invalidPlanVariants).toContain('expect(readFileSync(planPath, "utf8")).toBe(expectedPlan)');
        expect(invalidPlanVariants).not.toContain("casePath");
        expect(invalidPlanVariants).not.toContain("mtimeMs");
    });
});
