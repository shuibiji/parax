/**
 * @fileoverview 验证产物接力使用的正式计划、独立用例和读取判据
 */
import {describe, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {tmpdir} from "node:os";
import {mkdtempSync, readFileSync, rmSync} from "node:fs";
import {join} from "node:path";

import {
    fullArtifactHandoffSurface as fullSurface, handoffCase, publishHandoffPlan, planBody, planProject,
    successfulArtifactHandoffRead as successfulReadOf,
} from "./helpers/artifact-handoff.ts";
import {successfulPlanSnapshot} from "./helpers/pipeline-gates.ts";
import type {SkillRunResult} from "./helpers/session-runner.ts";

// 付费用例文件用于核对真实接力流程
const PAID = join(import.meta.dir, "skill-e2e-artifact-handoff.test.ts");
const source = readFileSync(PAID, "utf8");
// 付费测试段用于隔离后续静态检查范围
const paid = source.slice(source.indexOf('describeE2E("living-plan handoff'));

describe("artifact handoff prerequisites", () => {
    test("rejects an unregistered Plan without an isolated home", () => {
        expect(() => handoffCase(tmpdir(), "parax-plan://unknown/unknown.md")).toThrow("Missing handoff fixture home");
    });

    test("returns the exact independent CASE without rewriting the Plan", () => {
        const cwd = mkdtempSync(join(tmpdir(), "case-"));
        const env = {...process.env, HOME: cwd, PARAX_STATE_ROOT: join(cwd, ".parax")};
        try {
            execFileSync("git", ["init", "-q"], {cwd, env});
            const plan = publishHandoffPlan(cwd, cwd, {problemStatement: "Multiply is missing.", successCriteria: "Three times four returns twelve."}, [
                {checked: false, priority: "P1", component: "math", title: "Add multiply", surfacedBy: "plan — missing product",
                    effortHuman: "~1h", effortCc: "~15min", files: ["math.ts"], verify: "bun test"},
            ]);
            const original = planBody(planProject(env, plan), plan);
            const snapshot = execFileSync(process.execPath, [join(import.meta.dir, "../bin/parax-plan.ts"), "read-published", plan], {cwd, env, encoding: "utf8"});
            const selected = {toolCalls: [{tool: "Bash", resultStatus: "success", input: {command: "bun bin/parax-plan.ts select-default"},
                output: `PLAN_SELECTED=${plan}\n${snapshot}`}]} as const;
            expect(successfulPlanSnapshot(selected, plan)).toBe(true);
            expect(successfulPlanSnapshot(selected, plan, true)).toBe(false);
            const call = selected.toolCalls[0];
            const printed = `bun bin/parax-plan.ts select-default; echo 'parax-plan.ts read-published ${plan}'`;
            const quoted = `# Read selected Plan\nbun bin/parax-plan.ts "read-published" "${plan}"`;
            expect(successfulPlanSnapshot({toolCalls: [{...call, input: {command: printed}}]}, plan, true)).toBe(false);
            expect(successfulPlanSnapshot({toolCalls: [{...call, input: {command: quoted}}]}, plan, true)).toBe(true);
            expect(handoffCase(cwd, plan)).toBeNull();
            const body = "### S1: multiply returns the product\nGiven two numbers\nWhen 3 and 4 are multiplied\nThen the result is 12\n";
            const saved = handoffCase(cwd, plan, body)!;
            expect(saved).toEqual({path: plan.replace("parax-plan:", "parax-case:"), body});
            expect(handoffCase(cwd, plan)).toEqual(saved);
            expect(planBody(planProject(env, plan), plan)).toBe(original);
        } finally {
            rmSync(cwd, {recursive: true, force: true});
        }
    });

    test("locates the paid section before checking its contents", () => {
        expect(paid.length, "paid section was not found").toBeGreaterThan(1000);
        expect(paid, "extracted content is not the paid section")
            .toContain("await runSkill(");
    });

    test("uses one fixture and one HOME for both stages", () => {
        expect(paid.match(/setupSkillFixture\(/g), "paid section creates multiple fixtures")
            .toHaveLength(1);
        expect(paid.match(/await runSkill\(/g), "paid section does not run two agents")
            .toHaveLength(2);
        expect(
            paid.match(/env: isolatedEnv\(fx\)/g),
            "stages do not share one isolated environment",
        ).toHaveLength(2);
    });

    test("does not reveal artifact paths in the second-stage prompt", () => {
        // 路径必须由第二阶段通过生产命令自行发现
        const stage2 = paid.slice(paid.indexOf("stage two"));
        const prompt = stage2.slice(0, stage2.indexOf("workingDirectory:"));
        expect(prompt, "second-stage prompt contains casePath").not.toContain("casePath");
        expect(prompt, "second-stage prompt contains planPath").not.toContain("planPath");
        expect(prompt, "second stage does not require production plan discovery")
            .toContain("Select the Plan with the skill's production commands");
    });

    test("uses one RED to GREEN cycle before verifying every scenario", () => {
        const stage2 = paid.slice(paid.indexOf("stage two"));
        const prompt = stage2.slice(0, stage2.indexOf("workingDirectory:"));
        expect(prompt).toContain("one focused RED then GREEN cycle");
        expect(prompt).toContain("verify every scenario");
        expect(prompt, "handoff test repeats a RED to GREEN cycle per scenario")
            .not.toContain(
                "every scenario in the located case file with real RED then GREEN evidence",
            );
    });

    test("requires a successful strict snapshot of the exact artifact path", () => {
        expect(paid).toContain("successfulPlanSnapshot(implementResult, planPath)");
        const planPath = "parax-plan://fixture/example.md";
        const result = {toolCalls: [{tool: "Bash", resultStatus: "success",
            input: {command: `bun bin/parax-plan.ts read-published ${planPath}`},
            output: JSON.stringify({planPath})}]} as const;
        expect(successfulPlanSnapshot(result, planPath)).toBe(false);
        const learning = readFileSync(join(import.meta.dir, "skill-e2e-learning-consumption.test.ts"), "utf8");
        for (const consumer of [source, learning]) {
            expect(consumer).toMatch(/import \{successfulPlanSnapshot\} from "\.\/helpers\/pipeline-gates\.ts"/);
        }
    });

    test("starts stage one without an independent CASE", () => {
        const beforeStageOne = paid.slice(0, paid.indexOf("caseResult = await runSkill"));
        expect(beforeStageOne, "living plan already contains CASE before stage one")
            .toContain("expect(handoffCase(fx.root, planPath)");
        expect(beforeStageOne).toContain(".toBeNull()");
    });

    test("accepts only successful Read calls for the exact path", () => {
        /**
         * 构造工具读取记录
         * @param path 工具读取路径
         * @param status 工具执行状态
         * @param tool 工具名称
         * @returns 工具调用记录
         */
        const read = (path: string, status: string, tool = "Read") => ({
            tool,
            input: {file_path: path},
            resultStatus: status,
            output: "",
        });
        /**
         * 构造最小技能运行结果
         * @param calls 工具调用记录
         * @returns 技能运行结果
         */
        const fake = (calls: unknown[]) => ({
            toolCalls: calls,
        }) as unknown as SkillRunResult;
        expect(successfulReadOf(fake([read("/a/case.md", "success")]), "/a/case.md"))
            .toBe(true);
        expect(successfulReadOf(fake([read("/a/case.md", "error")]), "/a/case.md"),
            "failed read was accepted").toBe(false);
        expect(successfulReadOf(fake([read("/a/case.md", "success", "Bash")]), "/a/case.md"),
            "non-Read tool was accepted").toBe(false);
        expect(successfulReadOf(fake([read("/other.md", "success")]), "/a/case.md"),
            "read of another file was accepted").toBe(false);
    });

    test("includes tool inputs and outputs in the full surface", () => {
        // 代理可能停在工具调用上而不复述读取内容
        const result = {
            output: "final",
            toolCalls: [{
                tool: "Read",
                input: {file_path: "/x"},
                resultStatus: "success",
                output: "BODY-BYTES",
            }],
        } as unknown as SkillRunResult;
        const surface = fullSurface(result);
        expect(surface).toContain("final");
        expect(surface, "tool input is missing from transcript surface").toContain("/x");
        expect(surface, "tool output is missing from transcript surface").toContain("BODY-BYTES");
    });
});
