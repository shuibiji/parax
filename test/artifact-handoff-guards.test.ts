/**
 * @fileoverview 验证产物接力使用的正式计划、独立用例和读取判据
 */
import {describe, expect, test} from "bun:test";
import {execFileSync} from "node:child_process";
import {tmpdir} from "node:os";
import {mkdtempSync, rmSync} from "node:fs";
import {join} from "node:path";

import {handoffCase, publishHandoffPlan, planBody, planProject} from "./helpers/artifact-handoff.ts";
import {successfulPlanSnapshot} from "./helpers/pipeline-gates.ts";

describe("artifact handoff prerequisites", () => {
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
            expect(successfulPlanSnapshot({toolCalls: [{...call, input: {command: quoted}, output: JSON.stringify({planPath: plan})}]}, plan)).toBe(false);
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
});
