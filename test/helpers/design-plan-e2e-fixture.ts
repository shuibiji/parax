/**
 * @fileoverview 提供正式 Plan 和其批准图的隔离交接夹具
 */
import {expect} from "bun:test";
import {mkdirSync, rmSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";

import {readImageMetadata} from "../../lib/image-metadata.ts";
import type {SkillFixture} from "./e2e-fixture.ts";

// 设计与正式方案共用的测试项目代号
export const DESIGN_FIXTURE_SLUG = "fixture";

/**
 * 保存准确可读的正式计划与其真实浏览器截图
 * @param fx 隔离的 Skill 仓库
 * @param browserTmp 浏览器专用的短临时目录
 */
export function publishedCheckoutPlan(fx: SkillFixture, browserTmp: string): {planPath: string; mockup: string} {
    const env = {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
        TMPDIR: browserTmp, SLUG: DESIGN_FIXTURE_SLUG, PARAX_PROJECT_SLUG: DESIGN_FIXTURE_SLUG};
    /**
     * 调用正式计划命令并保留实际输出
     * @param args 命令与参数
     * @param input 发布所需的语义正文
     */
    function plan(args: string[], input?: string): string {
        const result = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-plan.ts"), ...args],
            {cwd: fx.root, env, stdin: input ? Buffer.from(input) : "ignore", stdout: "pipe", stderr: "pipe"});
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        return result.stdout.toString();
    }
    const receipt = plan(["publish"], JSON.stringify({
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
    const revision = plan(["prepare-revision", planPath]).match(/^PLAN_TEMP=(.+)$/m)![1]!;
    const input = join(env.PARAX_STATE_ROOT, "tmp", "checkout-mockups.json");
    const mockups = [{screen: "checkout-recovery", path: mockup, direction: "Blue header with one clear retry action", notes: "Keep the basket visible"}];
    writeFileSync(input, JSON.stringify({mockups}));
    plan(["replace-mockups", revision, input]);
    plan(["publish-revision", planPath, revision]);
    expect(JSON.parse(plan(["read-published", planPath]))).toMatchObject({planPath, approvedMockups: mockups});
    return {planPath, mockup};
}
