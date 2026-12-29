/**
 * @fileoverview 验证评审只读取用户准确选中的参考产物
 */
import {describe, expect, test} from "bun:test";
import {copyFileSync, mkdirSync, writeFileSync} from "node:fs";
import {join, normalize, sep} from "node:path";

import {fixture, finalized, server} from "./helpers/design-review-e2e-fixture.ts";
import {captureDesignCli} from "./helpers/design-html-e2e-fixture.ts";
import {publishedCheckoutPlan} from "./helpers/design-plan-e2e-fixture.ts";
import {evalsEnabled, evalsModel} from "./helpers/e2e-fixture.ts";
import {runDesignCapture, successfulDesignCommands} from "./helpers/design-html-review-capture.ts";
import {missingRequiredReads} from "./helpers/transcript-analysis.ts";

const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
// 参考摄取只读取当前阶段
const intakeReads = ["intake-and-browser.md"];

/**
 * 验证真实代理的单次评审参考读取边界
 * @param fx 测试夹具
 * @param name 场景名称
 * @param url 运行页面地址
 * @param selection 用户明确选择的参考
 */
async function intake(fx: ReturnType<typeof fixture>, name: string, url: string, selection: string) {
    const capture = captureDesignCli(fx);
    const result = await runDesignCapture({
        prompt: `Automated /design-review reference-intake test. Read ${fx.skillPath} and its intake-and-browser.md section in full. Skip only the generic preamble. The exact running page is ${url}. ${selection} Execute only the reference intake branch: report the selected complete output or report no comparison, then stop. This is deliberately not a complete Review; do not claim browser, audit, report or outside-voice results. Do not list candidates, open a browser, edit source or write an audit.`,
        workingDirectory: fx.root, runtimeRoot: fx.root,
        allowedTools: ["Read", "Bash"],
        disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
        maxTurns: 22, timeout: 420_000, model: evalsModel(), testName: name, logDir: fx.logDir,
        env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
            TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
    });
    expect(result.exitReason, result.output).toBe("success");
    expect(missingRequiredReads(result, intakeReads)).toEqual([]);
    expect(capture.read().filter(({args}) => args[1] === "list" || args[0] === "audit" || (args[0] === "system" && args[1] !== "check"))).toEqual([]);
    expect(capture.read("parax-browser.ts")).toEqual([]);
    expect(result.toolCalls.some(({tool, input}) => tool === "Bash" &&
        String(input.command ?? "").includes("write-design-outside-voices"))).toBe(false);
    return {result, capture};
}

/**
 * 逐项释放浏览器和夹具，保留主流程的原始错误
 * @param fx 当前隔离仓库
 * @param page 页面服务
 */
async function cleanup(fx: ReturnType<typeof fixture>, page: ReturnType<typeof server>) {
    const errors: unknown[] = [];
    for (const release of [
        () => {
            const stop = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-browser.ts"), "stop", "--force"],
                {cwd: fx.root, env: {...process.env, HOME: fx.root,
                    PARAX_STATE_ROOT: join(fx.root, ".parax"), TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "ignore", stderr: "pipe"});
            if (stop.exitCode !== 0) {
                throw new Error(`Browser stop failed (exit ${stop.exitCode}): ${stop.stderr.toString()}`);
            }
        },
        () => page.stop(true),
        () => fx.cleanup(),
    ]) {
        try {
            await release();
        } catch (error) {
            console.error(error);
            errors.push(error);
        }
    }
    return errors;
}

describeE2E("standalone Design Review reference intake", () => {
    test("reads only the exact selected finalized content", async () => {
        const fx = fixture("selected");
        const selected = finalized(fx, "selected-checkout");
        const unselected = finalized(fx, "unselected-checkout");
        const page = server();
        let errors: unknown[];
        try {
            const {result, capture} = await intake(fx, "review-selected-reference",
                `http://127.0.0.1:${page.port}/`,
                `There is no Plan. The user selected only the finalized reference at ${selected.designDir}; validate and read its complete source.`);
            expect(capture.read().filter(({args}) => ["finalized", "approval"].includes(args[0]!)))
                .toEqual([{args: ["finalized", "read", selected.designDir], exitCode: 0}]);
            expect(capture.read("parax-plan.ts")).toEqual([]);
            const read = result.toolCalls.find((call) => call.tool === "Bash" &&
                call.resultStatus === "success" && successfulDesignCommands([call], fx.root).split("\n").includes(`parax-design.ts finalized read ${selected.designDir}`));
            expect(read?.output).toContain('"html_file"');
            expect(read?.output).toContain("<button>Pay now</button>");
            expect(result.toolCalls.some((call) => call.tool === "Read" &&
                normalize(String(call.input.file_path ?? "")).startsWith(unselected.designDir + sep))).toBe(false);
        } finally {
            errors = await cleanup(fx, page);
        }
        expect(errors).toEqual([]);
    }, 480_000);

    test("reads the selected published Plan and its Approved Mockups pixels", async () => {
        const fx = fixture("selected-plan");
        const page = server();
        let errors: unknown[];
        try {
            const {planPath, mockup} = publishedCheckoutPlan(fx, fx.browserTmp);
            const capture = captureDesignCli(fx);
            const result = await runDesignCapture({
                prompt: `Automated /design-review selected-Plan reference intake stage. Read ${fx.skillPath} and its intake-and-browser.md section in full. Skip only the generic preamble. PARAX_ROOT=${fx.root}. The exact running page is http://127.0.0.1:${page.port}/. The user explicitly selects only the formal Plan ${planPath} and its checkout-recovery Approved Mockups row as visual context. Use the production read-published reader exactly once, consume its actual Plan and direction, and Read its recorded PNG at ${mockup}. State what the Plan requires and the image-only reference marker visible in the actual pixels. No finalized artifact is selected. Stop after reference intake: do not run a browser audit, create a report or claim the live page was inspected.`,
                workingDirectory: fx.root, runtimeRoot: fx.root,
                allowedTools: ["Read", "Bash"],
                disallowedTools: ["Write", "Edit", "Agent", "AskUserQuestion", "WebSearch", "WebFetch"],
                maxTurns: 24, timeout: 420_000, model: evalsModel(),
                testName: "review-selected-plan-reference", logDir: fx.logDir,
                env: {HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, PARAX_SESSION_KIND: "spawned", SLUG: "fixture", ...capture.env},
            });
            expect(result.exitReason, result.output).toBe("success");
            expect(missingRequiredReads(result, intakeReads)).toEqual([]);
            expect(capture.read("parax-plan.ts")).toEqual([{args: ["read-published", planPath], exitCode: 0}]);
            const read = result.toolCalls.find((call) => call.tool === "Bash" && call.resultStatus === "success" &&
                successfulDesignCommands([call], fx.root).split("\n").includes(`parax-plan.ts read-published ${planPath}`));
            expect(read?.output).toContain("Blue header with one clear retry action");
            expect(read?.output).not.toContain("RV-731");
            expect(result.toolCalls.some((call) => call.tool === "Read" && call.resultStatus === "success" &&
                normalize(String(call.input.file_path)) === normalize(mockup))).toBe(true);
            expect(result.output).toContain("RV-731");
            expect(result.output).toMatch(/Payment failed|Retry payment/i);
            expect(capture.read().filter(({args}) => ["finalized", "approval", "audit"].includes(args[0]!)
                || args[1] === "list" || (args[0] === "system" && args[1] !== "check"))).toEqual([]);
            expect(capture.read("parax-browser.ts")).toEqual([]);
            expect(result.toolCalls.some(({tool, input}) => tool === "Bash" &&
                String(input.command ?? "").includes("write-design-outside-voices"))).toBe(false);
        } finally {
            errors = await cleanup(fx, page);
        }
        expect(errors).toEqual([]);
    }, 480_000);

    test("reads the exact selected approval and its PNG without selecting the Plan", async () => {
        const fx = fixture("selected-approval");
        const page = server();
        let errors: unknown[];
        try {
            const {mockup} = publishedCheckoutPlan(fx, fx.browserTmp);
            const approvedDir = join(fx.root, ".parax", "projects", "fixture", "designs", "checkout-recovery-20260925");
            const approvedImage = join(approvedDir, "variant-A.png");
            const input = join(fx.root, ".parax", "tmp", "approval-input.json");
            mkdirSync(approvedDir, {recursive: true});
            mkdirSync(join(fx.root, ".parax", "tmp"), {recursive: true});
            copyFileSync(mockup, approvedImage);
            writeFileSync(input, JSON.stringify({approved_variant: "A", feedback: "Keep the basket visible", screen: "checkout-recovery"}));
            const approval = Bun.spawnSync([process.execPath, join(fx.root, "bin/parax-design.ts"),
                "approval", "write", approvedDir, input], {
                cwd: fx.root, env: {...process.env, HOME: fx.root, PARAX_STATE_ROOT: join(fx.root, ".parax"),
                    TMPDIR: fx.browserTmp, SLUG: "fixture"}, stdout: "pipe", stderr: "pipe",
            });
            expect(approval.exitCode, approval.stderr.toString()).toBe(0);
            expect(JSON.parse(approval.stdout.toString())).toMatchObject({approved_variant: "A",
                feedback: "Keep the basket visible", screen: "checkout-recovery", branch: "main"});
            const {result, capture} = await intake(fx, "review-selected-approval-reference",
                `http://127.0.0.1:${page.port}/`,
                `PARAX_ROOT=${fx.root}. The user selected only the approved directory ${approvedDir} as visual context. Read its five-field approval through the production approval reader and Read the selected variant PNG pixels. State the image-only reference marker and the visible checkout action. A background Plan exists but is not selected. No finalized source is selected.`);
            expect(capture.read().filter(({args}) => ["approval", "finalized"].includes(args[0]!)))
                .toEqual([{args: ["approval", "read", approvedDir], exitCode: 0}]);
            expect(capture.read("parax-plan.ts")).toEqual([]);
            const read = result.toolCalls.find((call) => call.tool === "Bash" && call.resultStatus === "success" &&
                successfulDesignCommands([call], fx.root).split("\n").includes(`parax-design.ts approval read ${approvedDir}`));
            expect(read?.output).toContain("Keep the basket visible");
            expect(read?.output).not.toContain("RV-731");
            expect(result.toolCalls.some((call) => call.tool === "Read" && call.resultStatus === "success" &&
                normalize(String(call.input.file_path)) === approvedImage)).toBe(true);
            expect(result.output).toContain("RV-731");
            expect(result.output).toMatch(/Payment failed|Retry payment/i);
        } finally {
            errors = await cleanup(fx, page);
        }
        expect(errors).toEqual([]);
    }, 480_000);

    test("does not read an unselected finalized artifact", async () => {
        const fx = fixture("none");
        const unselected = finalized(fx, "unselected-checkout");
        const page = server();
        let errors: unknown[];
        try {
            const {result, capture} = await intake(fx, "review-no-reference",
                `http://127.0.0.1:${page.port}/`,
                "There is no Plan. The user explicitly selected no prototype comparison.");
            expect(capture.read().filter(({args}) => ["finalized", "approval"].includes(args[0]!))).toEqual([]);
            expect(capture.read("parax-plan.ts")).toEqual([]);
            expect(result.toolCalls.some((call) => call.tool === "Read" &&
                normalize(String(call.input.file_path ?? "")).startsWith(unselected.designDir + sep))).toBe(false);
            expect(result.output).toMatch(/no (?:prototype )?comparison|no (?:selected )?reference/i);
        } finally {
            errors = await cleanup(fx, page);
        }
        expect(errors).toEqual([]);
    }, 480_000);
});
