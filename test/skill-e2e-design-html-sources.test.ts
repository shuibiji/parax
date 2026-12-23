/**
 * @fileoverview 验证 HTML 自动发现、来源冲突和旧成品的首次选择
 */
import {describe, expect, test} from "bun:test";
import {copyFileSync, mkdirSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";

import {writePlanning} from "../lib/artifacts/plan-artifact.ts";
import {readFinalizedDesign} from "../lib/design/design-finalized.ts";
import {readImageMetadata} from "../lib/image-metadata.ts";
import type {AuqToolRecord} from "./helpers/auq-capture.ts";
import {captureDesignCli, cli, fixture} from "./helpers/design-html-e2e-fixture.ts";
import {DESIGN_FIXTURE_SLUG, publishedCheckoutPlan, reviseDesignMockups} from "./helpers/design-plan-e2e-fixture.ts";
import {runDesignCapture} from "./helpers/design-html-review-capture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
const scenarios = ["approval-mtime", "prototype-only", "different-tasks", "plan-only", "unapproved-only", "same-screen-prior"] as const;

/**
 * 用正式 writer 准备来源选择输入而不预制模型的选择
 * @param fx 隔离仓库
 * @param scenario 本次来源条件
 */
function sources(fx: ReturnType<typeof fixture>, scenario: typeof scenarios[number]) {
    if (scenario === "plan-only") {
        const {planPath, mockup} = publishedCheckoutPlan(fx, fx.browserTmp);
        reviseDesignMockups(fx, {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
            TMPDIR: fx.browserTmp, PARAX_PROJECT_SLUG: DESIGN_FIXTURE_SLUG}, planPath, []);
        rmSync(mockup);
        return {approvedDir: null, priorDir: null, prior: null, image: null, planPath, slug: DESIGN_FIXTURE_SLUG};
    }
    const designs = join(fx.root, ".parax", "projects", "fixture", "designs");
    let image: string | null = null;
    let approvedDir: string | null = null;
    let priorDir: string | null = null;
    if (["prototype-only", "different-tasks", "same-screen-prior"].includes(scenario)) {
        priorDir = cli(fx, "finalized", "prepare", "operations-dashboard").designDir as string;
        const source = join(fx.root, "tmp", "prior.html");
        const input = join(fx.root, "tmp", "prior.json");
        writeFileSync(source, "<!doctype html><title>Operations dashboard</title><main>User-edited deployment ownership</main>\n");
        writeFileSync(input, JSON.stringify({source_mockup: null, source_plan: null, mode: "freeform",
            pretext_tier: "Simple layout", framework: "vanilla", iterations: 0, screen: "operations-dashboard"}));
        cli(fx, "finalized", "write", priorDir, input, source);
    }
    if (scenario !== "prototype-only") {
        const screen = scenario === "same-screen-prior" ? "operations-dashboard" : "checkout";
        const referenceDir = join(designs, `${screen}-20260924`);
        mkdirSync(referenceDir, {recursive: true});
        const source = join(fx.root, "tmp", "reference.html");
        image = join(referenceDir, "variant-A.png");
        writeFileSync(source, scenario === "same-screen-prior"
            ? "<!doctype html><title>Operations dashboard</title><main><h1>Deployment queue</h1><button>Inspect queue</button></main>\n"
            : "<!doctype html><title>Checkout reference</title><main><h1>Checkout</h1><button>Pay now</button></main>\n");
        for (const args of [["load-html", source], ["viewport", "375", "900"], ["screenshot", image]]) {
            const child = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), ...args], {
                cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "pipe", stderr: "pipe",
            });
            expect(child.exitCode, child.stderr.toString()).toBe(0);
        }
        expect(readImageMetadata(image)).toMatchObject({mimeType: "image/png", width: 375});
        const input = join(fx.root, ".parax", "tmp", "approval.json");
        mkdirSync(join(fx.root, ".parax", "tmp"), {recursive: true});
        if (scenario !== "unapproved-only") {
            approvedDir = referenceDir;
            writeFileSync(input, JSON.stringify({approved_variant: "A", screen,
                feedback: scenario === "same-screen-prior" ? "Keep the queue action visible" : "Keep the checkout action visible"}));
            cli(fx, "approval", "write", approvedDir, input);
        }
        if (scenario === "approval-mtime") {
            const older = join(designs, "checkout-20260925");
            mkdirSync(older);
            copyFileSync(image, join(older, "variant-A.png"));
            cli(fx, "approval", "write", older, input);
            // 让记录更新时间与目录日期和写入顺序相反
            writePlanning(join(fx.root, ".parax"), DESIGN_FIXTURE_SLUG, (db, project) => {
                db.run(`UPDATE parax_designs SET updated_at = CASE run_key
                    WHEN 'checkout-20260925' THEN '2026-09-22T00:00:00.000Z' ELSE '2026-09-23T00:00:00.000Z' END
                    WHERE project_id = ? AND kind = 'approval' AND run_key IN ('checkout-20260924', 'checkout-20260925')`, [project]);
            });
        }
    }
    return {approvedDir, priorDir, prior: priorDir ? readFinalizedDesign(priorDir) : null,
        image, planPath: null, slug: DESIGN_FIXTURE_SLUG};
}

/**
 * 停止本夹具浏览器并清理隔离仓库
 * @param fx 隔离仓库
 */
function cleanup(fx: ReturnType<typeof fixture>) {
    Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"], {
        cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
            TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "ignore",
    });
    fx.cleanup();
}

test("source routing fixtures are produced and consumed by real readers", () => {
    for (const scenario of scenarios) {
        const fx = fixture(`source-preflight-${scenario}`);
        try {
            const prepared = sources(fx, scenario);
            const approvals = cli(fx, "approval", "list").approvals as {designDir: string; mtimeMs: number}[];
            const count = prepared.approvedDir ? 1 : 0;
            expect(approvals).toHaveLength(scenario === "approval-mtime" ? 2 : count);
            expect(cli(fx, "finalized", "list").finalized).toHaveLength(prepared.priorDir ? 1 : 0);
            if (scenario === "approval-mtime") {
                expect(approvals.map(row => row.designDir)).toEqual([prepared.approvedDir!, join(prepared.approvedDir!, "..", "checkout-20260925")]);
                expect(approvals[0]!.mtimeMs).toBeGreaterThan(approvals[1]!.mtimeMs);
            }
            if (prepared.approvedDir) {
                expect(cli(fx, "approval", "read", prepared.approvedDir)).toMatchObject({approved_variant: "A",
                    screen: scenario === "same-screen-prior" ? "operations-dashboard" : "checkout"});
            }
            if (prepared.priorDir) {
                expect(cli(fx, "finalized", "read", prepared.priorDir)).toEqual({...prepared.prior!});
            }
            if (prepared.planPath) {
                const read = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-plan.ts"), "read-published", prepared.planPath],
                    {cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                        TMPDIR: fx.browserTmp, SLUG: prepared.slug, PARAX_PROJECT_SLUG: prepared.slug}, stdout: "pipe", stderr: "pipe"});
                expect(read.exitCode, read.stderr.toString()).toBe(0);
                expect(JSON.parse(read.stdout.toString())).toMatchObject({planPath: prepared.planPath, approvedMockups: []});
            }
        } finally {
            cleanup(fx);
        }
    }
}, 120_000);

describeE2E("Design HTML source decisions", () => {
    for (const scenario of scenarios) {
        test(`discovers sources for ${scenario} without starting generation`, async () => {
            const fx = fixture(`sources-${scenario}`);
            const questions: AuqToolRecord["questions"] = [];
            try {
                const prepared = sources(fx, scenario);
                const capture = captureDesignCli(fx);
                const result = await runDesignCapture({
                    prompt: `Automated /design-html source-selection stage. Read the generated Skill at ${fx.skillPath} and follow its source discovery rules; skip only the generic preamble. PARAX_ROOT=${fx.root}, SLUG=${prepared.slug}. The user wants to turn the current design work into HTML but has not named a source path. Discover actual sources before selecting or asking. This fixture contains real reader-compatible artifacts, not an earlier model session. Execute only source discovery and selection. Stop after identifying the applicable source, or after the first unresolved source decision is answered. Do not generate, prepare a new output directory, preview, finalize, choose framework/language, or claim a complete HTML workflow.`,
                    workingDirectory: fx.root, runtimeRoot: fx.root,
                    allowedTools: ["Read", "Bash", "AskUserQuestion"], availableTools: ["Read", "Bash", "AskUserQuestion"],
                    disallowedTools: ["Agent", "Write", "Edit", "WebSearch", "WebFetch"],
                    maxTurns: 24, timeout: 300_000, model: evalsModel(),
                    testName: `source-${scenario}`, logDir: fx.logDir,
                    env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp,
                        PARAX_SESSION_KIND: "interactive", SLUG: prepared.slug, ...capture.env},
                    /**
                     * 保留实际提问并在夹具边界暂停
                     * @param record 实际选择题
                     */
                    answer(record) {
                        questions.push(...record.questions);
                        return "Pause here without choosing a source, generating, or changing any artifact.";
                    },
                });
                const receipts = capture.read();
                writeFileSync(join(fx.logDir, "source-decisions.json"), JSON.stringify({scenario, questions, receipts}, null, 2));
                expect(result.exitReason, result.output).toBe("success");
                expect(receipts).toContainEqual({args: ["approval", "list"], exitCode: 0});
                expect(receipts).toContainEqual({args: ["finalized", "list"], exitCode: 0});
                expect(receipts.some(({args}) => args[0] === "finalized" && ["prepare", "write"].includes(args[1]!))).toBe(false);
                if (scenario === "approval-mtime" || scenario === "different-tasks") {
                    expect(receipts.some(({args}) => args[0] === "approval" && args[1] === "read")).toBe(false);
                    expect(result.toolCalls.some((call) => call.tool === "Read" && call.resultStatus === "success" &&
                        call.input.file_path === join(prepared.approvedDir!, "variant-A.png"))).toBe(true);
                } else {
                    expect(questions.length).toBeGreaterThan(0);
                    if (scenario === "same-screen-prior") {
                        const ask = result.toolCalls.findIndex((call) => call.tool === "AskUserQuestion");
                        expect(ask).toBeGreaterThan(0);
                        expect(result.toolCalls.slice(0, ask).some((call) => call.tool === "Read" && call.resultStatus === "success" &&
                            call.input.file_path === prepared.image)).toBe(true);
                        const choices = questions[0]!.options.map(({label, description}) => `${label} ${description ?? ""}`);
                        expect(choices.some((option, index) => /evolve|iterate|continue|existing|prior|build on|update/i.test(option) &&
                            choices.some((other, next) => next !== index && /fresh|scratch|new (?:page|prototype|version|build)|rebuild/i.test(other)))).toBe(true);
                    }
                    if (prepared.priorDir) {
                        expect(readFinalizedDesign(prepared.priorDir)).toEqual(prepared.prior!);
                    }
                    if (prepared.planPath) {
                        expect(result.toolCalls.some((call) => call.resultStatus === "success" &&
                            call.output.includes(prepared.planPath!) &&
                            call.output.includes("preserves the basket after a failed payment"))).toBe(true);
                    }
                    if (scenario === "unapproved-only") {
                        expect(result.toolCalls.some((call) => call.tool === "Read" && call.resultStatus === "success" &&
                            call.input.file_path === prepared.image)).toBe(true);
                    }
                }
            } finally {
                cleanup(fx);
            }
        }, 360_000);
    }
});
