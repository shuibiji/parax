/**
 * @fileoverview 在隔离仓库发布用例评审所需的正式计划
 */
import {expect} from "bun:test";
import {execFileSync, spawnSync} from "node:child_process";
import {join} from "node:path";

/**
 * 通过正式 writer 写入已确认的需求
 * @param root ParaX 运行时目录
 * @param cwd 夹具仓库
 * @param env 隔离进程环境
 * @param problem 已确认的问题
 * @param criteria 可观察的验收要求
 */
export function publishCasePlan(root: string, cwd: string, env: NodeJS.ProcessEnv, problem: string, criteria: string): string {
    const result = spawnSync(process.execPath, [join(root, "bin/parax-plan.ts"), "publish"], {
        cwd, env, encoding: "utf8",
        input: JSON.stringify({
            title: "Confirmed behavior", problemStatement: problem, successCriteria: criteria,
            motivation: null, constraints: null, narrowestWedge: null, nonGoals: null, premises: null,
            approachesConsidered: null, recommendedApproach: null, risksAndDrawbacks: null, dependencies: null,
            openQuestions: null, distributionPlan: null, nextSteps: null, independentReviewEvidence: null, reviewerConcerns: null,
        }),
    });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.match(/^PLAN_PUBLISHED=(.+)$/m)![1]!;
}

/**
 * 在夹具仓库严格回读指定引用的正式计划
 * @param cwd 夹具仓库及运行时根目录
 * @param env 发布时的隔离环境
 * @param ref 正式计划引用
 */
export function readPublishedPlan(cwd: string, env: NodeJS.ProcessEnv, ref: string) {
    const snapshot = JSON.parse(execFileSync(process.execPath, [join(cwd, "bin/parax-plan.ts"), "read-published", ref], {
        cwd, env, encoding: "utf8",
    })) as {planPath: string; body: string};
    expect(snapshot.planPath).toBe(ref);
    return snapshot;
}
