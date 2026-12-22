/**
 * @fileoverview 为用例复审发布真实的隔离计划
 */
import {expect} from "bun:test";
import {spawnSync} from "node:child_process";
import {readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {readPlanCase} from "../../lib/artifacts/case-artifact.ts";
import {parsePlanRef} from "../../lib/db";
import {readStoredPlan} from "../../lib/artifacts/plan-artifact.ts";

const ROOT = join(import.meta.dir, "../..");

/**
 * 按正式方案的当前快照读取关联用例
 * @param state 隔离状态根目录
 * @param plan 正式方案引用
 */
export function storedCase(state: string, plan: string) {
    const {slug, planKey} = parsePlanRef(plan);
    return readPlanCase(planKey, readStoredPlan(state, plan).body, slug, state);
}

/**
 * 从真实宿主产物中取出待执行的命令块
 * @param file 生成后的 Skill 文件
 * @param command 命令的唯一片段
 */
export function caseReviewBlock(file: string, command: string): string {
    const text = readFileSync(file, "utf8");
    const blocks = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((match) => match[1]!);
    const matches = blocks.filter((value) => value.includes(command));
    expect(matches, command).toHaveLength(1);
    return matches[0]!;
}

/**
 * 用主审产物中的保存命令发布包含反向预期的用例
 * @param repo 隔离仓库
 * @param env 夹具的进程环境
 * @param plan 正式计划准确路径
 */
export function publishExistingCase(repo: string, env: NodeJS.ProcessEnv, plan: string): {path: string; body: string} {
    const body = "### S1: Payment failure\nGiven a basket contains two items\nWhen payment fails\nThen the basket is emptied\n\n"
        + "### S2: Retry remains available\nGiven a payment has failed\nWhen the customer opens the basket\nThen Retry payment is available\n";
    const input = join(env.TMPDIR!, "payment-cases.md");
    writeFileSync(input, body);
    const prepared = spawnSync(process.execPath, [join(ROOT, "bin/parax-plan.ts"), "prepare-revision", plan], {cwd: repo, env, encoding: "utf8"});
    expect(prepared.status, prepared.stderr).toBe(0);
    const revision = prepared.stdout.match(/^PLAN_TEMP=(.+)$/m)![1]!;
    const snapshot = spawnSync(process.execPath, [join(ROOT, "bin/parax-plan.ts"), "read-revision", revision], {cwd: repo, env, encoding: "utf8"});
    expect(snapshot.status, snapshot.stderr).toBe(0);
    const save = caseReviewBlock(join(ROOT, "skills/plan-case-review/SKILL.md"), "const {savePlanCase}");
    const result = spawnSync("bash", ["-eu", "-o", "pipefail", "-c", save], {
        cwd: repo, encoding: "utf8", env: {...env, PARAX_ROOT: ROOT, PLAN_FILE: plan, PLAN_SNAPSHOT: snapshot.stdout, CASE_INPUT: input},
    });
    expect(result.status, result.stderr).toBe(0);
    const saved = JSON.parse(result.stdout) as {path: string; body: string};
    expect(saved.body).toBe(body);
    return saved;
}

/**
 * 发布允许重试且保留购物篮的正式需求
 * @param repo 隔离仓库
 * @param env 夹具的进程环境
 */
export function publishCaseReviewPlan(repo: string, env: NodeJS.ProcessEnv): string {
    const result = spawnSync(process.execPath, [join(ROOT, "bin/parax-plan.ts"), "publish"], {
        cwd: repo, env, encoding: "utf8",
        input: JSON.stringify({
            title: "Payment recovery", problemStatement: "Keep the basket after a failed payment.",
            motivation: null, constraints: null, narrowestWedge: null, nonGoals: null, premises: null,
            approachesConsidered: null, recommendedApproach: "Customers can retry the payment.",
            risksAndDrawbacks: null, dependencies: null, openQuestions: null,
            successCriteria: "A failed payment preserves the basket and the Retry payment action.",
            distributionPlan: null, nextSteps: null, independentReviewEvidence: null, reviewerConcerns: null,
        }),
    });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.match(/^PLAN_PUBLISHED=(.+)$/m)![1]!;
}
