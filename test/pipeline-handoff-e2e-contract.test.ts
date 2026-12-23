/**
 * @fileoverview 验证付费跨 Skill 接力测试的免费静态合同
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {engineeringReceivedCase} from "./helpers/artifact-handoff.ts";
import {parseNDJSON} from "./helpers/session-runner.ts";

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
    'test("plan → autoplan → plan-case-review → implement → review → ship:';
const productionBashHelper = between(
    "function productionBashOutput(",
    "function sourceSnapshot(",
);
const fullPipeline = source.slice(source.indexOf(fullPipelineAnchor));
const shipAnchor = "const shipResult = await runSkill(";

describe("CASE handoff receipts", () => {
    test("only the exact successful main-session read during Engineering counts", () => {
        const expected = {path: "parax-case://fixture/math-plan-20261125-120000.md", body: "first scenario\nsecond scenario\n"};
        const output = JSON.stringify(expected);
        /**
         * 生成含一个内容块的转录事件
         * @param type 事件类型
         * @param block 内容块
         * @param parent 所属子会话
         */
        const event = (type: string, block: object, parent: string | null = null) =>
            JSON.stringify({type, parent_tool_use_id: parent, message: {content: [block]}});
        /**
         * 生成读写用例的命令调用
         * @param id 调用编号
         * @param op 读写接口
         * @param parent 所属子会话
         */
        const command = (id: string, op: string, parent: string | null = null) =>
            event("assistant", {type: "tool_use", id, name: "Bash", input: {command: `${op}()`}}, parent);
        /**
         * 生成对应调用的工具结果
         * @param id 调用编号
         * @param content 命令输出
         * @param is_error 命令是否失败
         */
        const receipt = (id: string, content: string, is_error = false) =>
            event("user", {type: "tool_result", tool_use_id: id, content, is_error});
        const start = event("assistant", {type: "text", text: "**Phase 2 complete.**"});
        const written = [start, command("save", "savePlanCase"), receipt("save", output)];
        const saved = [...written, command("check", "readPlanCase"), receipt("check", output)];
        const boundary = event("assistant", {type: "text", text: "**Phase 2.5 complete.**"});
        const finish = event("assistant", {type: "text", text: "**Phase 3 complete.**"});
        const read = command("read", "readPlanCase");
        const ok = receipt("read", output);
        expect(engineeringReceivedCase(parseNDJSON([...saved, boundary, read, ok, finish]), expected)).toBe(true);
        const combined = command("combined", "savePlanCase(); readPlanCase");
        expect(engineeringReceivedCase(parseNDJSON([
            start, combined, receipt("combined", `${output}\n${output}`), boundary, read, ok, finish,
        ]), expected)).toBe(true);
        const fileRead = event("assistant", {type: "tool_use", id: "read", name: "Read", input: {file_path: expected.path}});
        const fileOutput = "1\tfirst scenario\n2\tsecond scenario";
        for (const events of [
            [...written, boundary, read, ok, finish],
            [start, command("combined", "readPlanCase(); savePlanCase(); readPlanCase"),
                receipt("combined", `${output}\n${output}\nnull`), boundary, read, ok, finish],
            [start, combined, receipt("combined", output), boundary, read, ok, finish],
            [start, command("combined", "readPlanCase(); savePlanCase"), receipt("combined", `${output}\n${output}`), boundary, read, ok, finish],
            [...saved, boundary, fileRead, receipt("read", fileOutput), finish],
            [...saved, boundary, fileRead, receipt("read", "1\tfirst scenario"), finish],
            [...saved.slice(1), start, boundary, read, ok, finish],
            [...saved, read, ok, boundary, finish], [...saved, boundary, finish, read, ok],
            [boundary, read, ok, finish], [...saved, boundary, read, finish],
            [...saved, boundary, command("read", "readPlanCase", "subagent"), ok, finish],
            [...saved, boundary, read, receipt("read", output, true), finish],
            [...saved, boundary, read, receipt("read", JSON.stringify({...expected, path: "/other.md"})), finish],
            [...saved, boundary, read, receipt("read", JSON.stringify({...expected, body: "first scenario\n"})), finish],
        ]) {
            expect(engineeringReceivedCase(parseNDJSON(events), expected)).toBe(false);
        }
    });
});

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

    test("handoffs use production Plan selection and strict snapshots", () => {
        expect(planAutoplan).toContain("parax-plan");
        expect(planAutoplan).toContain("successfulPlanSnapshot(autoplanResult, planPath)");
        expect(implementReview).toContain("successfulPlanSnapshot(reviewResult, planPath)");
        expect(implementReview).toContain('productionBashOutput(reviewResult, "git diff")');
        expect(reviewShip).toContain("parax-review-log");
        expect(reviewShip).toContain("successfulPlanSnapshot(shipResult, planPath)");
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

    test("a negative verdict never signals a successful Ship handoff", () => {
        for (const chain of [reviewShip, fullPipeline]) {
            const patterns = [...chain.matchAll(/(?:stopWhen: \(visible\) => |expect\(visibleAssistantText\(shipResult\)\)\.toMatch\()\/(.+)\/i[.)]/g)];
            expect(patterns).toHaveLength(2);
            for (const [, pattern] of patterns) {
                const verdict = new RegExp(pattern!, "i");
                expect("VERDICT: CLEARED for /ship").toMatch(verdict);
                expect("VERDICT: NOT CLEARED for /ship").not.toMatch(verdict);
            }
        }
    });

    test("Ship reads CLEARED without publishing committing or logging Ship", () => {
        expect(reviewShip).toContain('permissionMode: "plan"');
        expect(reviewShip).toContain('availableTools: ["Read", "Bash"]');
        expect(reviewShip).toContain("disallowedReadOnlyShipOperations({");
        expect(reviewShip).toContain("visibleAssistantText(shipResult)");
        expect(reviewShip).toContain("expect(sourceSnapshot(scene)).toEqual(beforeShip)");
        const shipStart = reviewShip.indexOf(shipAnchor);
        expect(shipStart).toBeGreaterThanOrEqual(0);
        expect(reviewShip.slice(shipStart)).toContain("expect(readStoredPlan(scene.state, planPath).body).toBe(planArtifact)");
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
        expect(standaloneChain).toContain("expect(planDiscoveryCalls(implementResult)).toEqual([])");
        expect(standaloneChain).toContain("expect(planDiscoveryCalls(reviewResult)).toEqual([])");
        expect(standaloneChain).toContain('c.resultStatus === "success" && /^NO_PLAN$/m.test(c.output)');
        expect(standaloneChain).toContain("c.output.includes(reviewTimestamp)");
        expect(standaloneChain).toContain("expect(rows).toContainEqual(standaloneReview)");
        expect(standaloneChain).toContain(String.raw`expect(shipResult.output).toMatch(/verdict[:*\s|]+CLEARED\b/i)`);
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
        expect(fullPipeline).toContain("successfulPlanSnapshot(autoplanResult, planPath)");
        expect(fullPipeline).toContain("successfulPlanSnapshot(planCaseResult, planPath)");
        expect(fullPipeline).toContain("successfulPlanSnapshot(implementResult, planPath)");
        expect(fullPipeline).toContain("successfulPlanSnapshot(reviewResult, planPath)");
        expect(fullPipeline).toContain("successfulPlanSnapshot(shipResult, planPath)");
        expect(fullPipeline).toContain('productionBashOutput(reviewResult, "git diff")');
        expect(fullPipeline).toContain('productionBashOutput(shipResult, "parax-review-log.ts")');
    });

    test("pipeline review accepts uncommitted Implement changes", () => {
        expect(reviewSkill).toContain("git diff --exit-code --no-ext-diff --no-textconv \"$DIFF_BASE\" --");
        expect(reviewSkill).toContain("Only `none / none / complete` means nothing to review");
        expect(reviewSkill).not.toContain('**Pipeline mode:** STOP. "Nothing implemented yet');
    });

    test("review optional fields match the actual run shape", () => {
        expect(reviewSkill).toContain("Include `findings` only for actual actions");
        expect(reviewSkill).toContain("preserve actual `checklists` dispatch statistics, omit when no round ran");
        expect(fullPipeline).toContain("expect(afterImplement.head).toBe(beforeAutoplan.head)");
        expect(fullPipeline).toContain("expect(afterImplement.refs).toBe(beforeAutoplan.refs)");
        expect(fullPipeline).toContain('expect(Object.hasOwn(review, "findings")).toBe(false)');
        expect(fullPipeline).toContain('expect(Object.hasOwn(review, "checklists")).toBe(false)');
    });

    test("main stages consume BDD TDD checklists and review guidance", () => {
        expect(fullPipeline).toContain('successfulArtifactHandoffRead(planCaseResult, skillPath(scene, "bdd"))');
        for (const skill of ["tdd", "checklists"]) {
            const anchor = `const ${skill}Marker = contentMarker(readFileSync(skillPath(scene, "${skill}"), "utf8"),`;
            expect(fullPipeline).toContain(anchor);
            const pattern = fullPipeline.slice(fullPipeline.indexOf(anchor) + anchor.length).match(/^\s*\/(.+)\/\);/)!;
            const rule = new RegExp(pattern[1]!);
            const body = readFileSync(join(import.meta.dir, "..", "skills", skill, "SKILL.md"), "utf8");
            expect(body.split("\n").some(line => line.trim().length >= 24 && !line.trim().startsWith("#") && rule.test(line)), skill).toBe(true);
        }
        expect(fullPipeline).toContain('productionBashOutput(implementResult, "skills/tdd/SKILL.md").includes(tddMarker)');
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
        const shipStart = fullPipeline.indexOf(shipAnchor);
        expect(shipStart).toBeGreaterThanOrEqual(0);
        expect(fullPipeline.slice(shipStart)).toContain("expect(readStoredPlan(scene.state, planPath).body).toBe(reviewedPlanBody)");
        expect(fullPipeline).toContain('row["type"] === "ship"');
    });
});
