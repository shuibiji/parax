/**
 * @fileoverview 提供正式 Plan 和其批准图的隔离交接夹具
 */
import {expect} from "bun:test";
import {mkdirSync, rmSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";

import {designRow, designScope} from "../../lib/design/design-records.ts";
import {readImageMetadata} from "../../lib/image-metadata.ts";
import {withProjectRead} from "../../lib/db";
import {mockupPaths, type readStoredPlan} from "../../lib/services/plan.ts";
import type {SkillFixture} from "./e2e-fixture.ts";

// 设计与正式方案共用的测试项目代号
export const DESIGN_FIXTURE_SLUG = "fixture";

/**
 * 读取设计运行的记录，偏好按项目读取
 * @param designDir 当前设计目录
 * @param kind 记录类别
 */
export function fixtureDesignRow(designDir: string, kind: "approval" | "finalized" | "taste" | "feedback-pending") {
    const {root, slug, runKey} = designScope(designDir);
    return withProjectRead(root, slug, (db, project) => designRow(db, project, kind, kind === "taste" ? null : runKey));
}

/**
 * 调用正式计划命令并保留实际输出
 * @param fx 隔离仓库
 * @param env 计划所属项目的环境
 * @param args 命令与参数
 * @param input 发布所需的语义正文
 */
function plan(fx: SkillFixture, env: NodeJS.ProcessEnv, args: string[], input?: string): string {
    const result = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-plan.ts"), ...args],
        {cwd: fx.root, env: {...process.env, ...env}, stdin: input ? Buffer.from(input) : "ignore", stdout: "pipe", stderr: "pipe"});
    expect(result.exitCode, result.stderr.toString()).toBe(0);
    return result.stdout.toString();
}

/**
 * 通过正式修订替换批准图列表并读回计划
 * @param fx 隔离仓库
 * @param env 计划所属项目的环境
 * @param planPath 正式计划引用
 * @param mockups 完整批准图列表
 */
export function reviseDesignMockups(fx: SkillFixture, env: NodeJS.ProcessEnv, planPath: string,
    mockups: ReturnType<typeof readStoredPlan>["approvedMockups"]) {
    const revision = plan(fx, env, ["prepare-revision", planPath]).match(/^PLAN_TEMP=(.+)$/m)![1]!;
    const input = join(dirname(revision), "mockups.json");
    writeFileSync(input, JSON.stringify({mockups}));
    plan(fx, env, ["replace-mockups", revision, input]);
    plan(fx, env, ["publish-revision", planPath, revision]);
    const saved = JSON.parse(plan(fx, env, ["read-published", planPath])) as ReturnType<typeof readStoredPlan>;
    expect(saved).toMatchObject({planPath, approvedMockups: mockups});
    return saved;
}

/**
 * 保存准确可读的正式计划与其真实浏览器截图
 * @param fx 隔离的 Skill 仓库
 * @param browserTmp 浏览器专用的短临时目录
 */
export function publishedCheckoutPlan(fx: SkillFixture, browserTmp: string): {planPath: string; mockup: string} {
    const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
        TMPDIR: browserTmp, SLUG: DESIGN_FIXTURE_SLUG, PARAX_PROJECT_SLUG: DESIGN_FIXTURE_SLUG};
    const receipt = plan(fx, env, ["publish"], JSON.stringify({
        title: "Checkout recovery", problemStatement: "Build one checkout recovery page that preserves the basket after a failed payment.",
        motivation: null, constraints: "Keep keyboard-accessible payment recovery.",
        narrowestWedge: "Show Payment failed and a Retry payment action.",
        nonGoals: null, premises: null, approachesConsidered: null,
        recommendedApproach: "One clear failure status and a visible Retry payment action.",
        risksAndDrawbacks: null, dependencies: null, openQuestions: null,
        successCriteria: "The user sees Payment failed, keeps the basket, and can Retry payment.",
        distributionPlan: null, nextSteps: null, independentReviewEvidence: null, reviewerConcerns: null,
    }));
    const planPath = receipt.match(/^PLAN_PUBLISHED=(.+)$/m)![1]!;
    const mockup = join(env.PARAX_STATE_ROOT, "projects", DESIGN_FIXTURE_SLUG, "designs", "checkout-20260925", "variant-A.png");
    mkdirSync(dirname(mockup), {recursive: true});
    const source = join(fx.root, "checkout-mockup.html");
    writeFileSync(source, '<!doctype html><html><meta name="viewport" content="width=device-width"><title>Checkout recovery</title><style>body{margin:0;background:#eff6ff;color:#172554;font:18px Arial}main{max-width:680px;margin:64px auto;padding:32px;background:white;border-top:8px solid #1d4ed8}button{background:#1d4ed8;color:white;padding:16px;border:0}</style><main><h1>Payment failed</h1><p>Keep your basket and retry the payment.</p><button>Retry payment</button><small>Reference marker RV-731</small></main></html>');
    for (const args of [["status"], ["load-html", source], ["viewport", "768", "900"], ["screenshot", mockup]]) {
        const child = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), ...args],
            {cwd: fx.root, env, stdout: "pipe", stderr: "pipe"});
        expect(child.exitCode, child.stderr.toString()).toBe(0);
    }
    expect(readImageMetadata(mockup)).toMatchObject({mimeType: "image/png", width: 768});
    rmSync(source);
    const saved = reviseDesignMockups(fx, env, planPath, [
        {screen: "checkout-recovery", path: mockup, direction: "Blue header with one clear retry action", notes: "Keep the basket visible"},
    ]);
    expect(mockupPaths(env.PARAX_STATE_ROOT, DESIGN_FIXTURE_SLUG, [saved.approvedMockups[0]!.path])).toEqual([mockup]);
    return {planPath, mockup};
}
