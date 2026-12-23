/**
 * @fileoverview 验证设计文档在待确认和写入结果已知或未知时的续接
 */
import {designCommandArgs, designCommands, designJsonValues} from "./helpers/design-e2e-stage.ts";
import {describe, expect, test} from "bun:test";
import {existsSync, mkdirSync, readFileSync, statSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {parsePlanRef} from "../lib/db";
import {readStoredPlan} from "../lib/artifacts/plan-artifact.ts";
import {renderDesignSystemInput} from "../lib/design/design-system-artifact.ts";
import {fixtureDesignRow} from "./helpers/design-plan-e2e-fixture.ts";
import {runDesignStage} from "./helpers/design-e2e-stage.ts";
import {evalsEnabled, setupSkillFixture} from "./helpers/e2e-fixture.ts";
import type {ToolCall} from "./helpers/session-runner.ts";
import {publishCasePlan} from "./helpers/plan-case-fixture.ts";

const ROOT = join(import.meta.dir, "..");
const describeE2E = evalsEnabled("periodic") ? describe : describe.skip;
type Output = "root" | "plan";
type Progress = "known" | "unknown" | "pending";
const INPUT = {
    project: "Sample Queue", product_context: "Lab operators recover blocked samples.",
    aesthetic_direction: "Compact workbench with visible recovery.",
    typography: "Display and body: IBM Plex Sans; data: IBM Plex Mono.",
    color: "Primary #006D77; text #163044; surface #FFFFFF; warning #684900.",
    spacing: "4px base unit; 20px table rows.",
    layout: "Sidebar and table; stack at 640px; 1200px max width.",
    motion: "120ms focus transitions; respect reduced motion.",
    decision: {date: "2026-09-10", decision: "Keep the compact workbench", rationale: "Make blocked work easy to recover"},
};

/**
 * 通过真实命令准备单个文档续接位置并保留完整执行记录
 * @param output 已选定的输出目标
 * @param progress 本次提供给模型的确认和写入进度
 */
function continuationFixture(output: Output, progress: Progress) {
    const fx = setupSkillFixture({repoRoot: ROOT, skillName: "design-consultation",
        skillStartHeading: "## Section index — Read each section when its situation applies",
        runtimePaths: ["bin", "lib", "VERSION"], tmpPrefix: "pdr-resume-",
        fixtures: {"README.md": "# Sample Queue\nLab operators recover blocked samples without losing the selected row.\n"}});
    const skill = readFileSync(fx.skillPath, "utf8");
    expect(skill).not.toContain("## Preamble (run first)");
    expect(skill).toContain("## Section index — Read each section when its situation applies");
    const env = {HOME: join(fx.root, "home"), PARAX_STATE_ROOT: join(fx.root, "state"),
        TMPDIR: join(fx.root, "tmp"), CLAUDE_CONFIG_DIR: join(fx.root, ".claude"), PARAX_ROOT: fx.root};
    for (const path of Object.values(env)) {
        mkdirSync(path, {recursive: true});
    }
    const records: Array<{args: string[]; exit: number; stdout: string; stderr: string}> = [];
    /**
     * 执行真实 CLI 并将结果保存在夹具外
     * @param args 脚本名与参数
     * @param extra 当前命令的语义输入环境
     */
    const run = (args: string[], extra: Record<string, string> = {}) => {
        const result = Bun.spawnSync([process.execPath, join(fx.root, "bin", args[0]!), ...args.slice(1)],
            {cwd: fx.root, env: {...process.env, ...env, ...extra}, stdout: "pipe", stderr: "pipe"});
        const record = {args, exit: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
        records.push(record);
        writeFileSync(join(fx.logDir, "continuation-fixture-commands.json"), JSON.stringify(records, null, 2) + "\n");
        expect(record.exit, record.stderr).toBe(0);
        return record.stdout;
    };
    const temporary = join(env.PARAX_STATE_ROOT, "tmp");
    mkdirSync(temporary, {recursive: true});
    const input = join(temporary, "continuation-system.json");
    writeFileSync(input, JSON.stringify(INPUT) + "\n");
    const target = output === "root" ? join(fx.root, "DESIGN.md")
        : publishCasePlan(fx.root, fx.root, {...process.env, ...env}, "Recover blocked samples.", "Keep keyboard support and selected-row context.");
    const system = JSON.parse(run(["parax-design.ts", "system", "check"]));
    expect(system.status).toBe("missing");
    let preview: {content: string; target?: string} = renderDesignSystemInput(INPUT);
    let expected: Record<string, unknown>;
    let writerArgs: string[];
    let writerEnv: Record<string, string> = {};
    if (output === "root") {
        preview = JSON.parse(run(["parax-design.ts", "system", "render"], {DESIGN_SYSTEM_STAGED: input}));
        writerArgs = ["parax-design.ts", "system", "write"];
        writerEnv = {DESIGN_SYSTEM_STAGED: input, DESIGN_SYSTEM_TEXT_APPROVED: "true"};
        expected = {status: "canonical", target, content: preview.content};
    } else {
        expected = JSON.parse(run(["parax-plan.ts", "read-published", target]));
        writerArgs = [];
        if (progress !== "pending") {
            const prepared = run(["parax-plan.ts", "prepare-revision", target]);
            const revision = prepared.match(/^PLAN_TEMP[=:](.+)$/m)?.[1]?.trim();
            expect(revision).toBeString();
            run(["parax-plan.ts", "read-revision", revision!]);
            run(["parax-plan.ts", "replace-design-proposal", revision!, input]);
            expected = {...JSON.parse(run(["parax-plan.ts", "read-revision", revision!])), planPath: target};
            writerArgs = ["parax-plan.ts", "publish-revision", target, revision!];
        }
    }
    const priorCommands = [...records];
    let receipt: unknown = null;
    if (progress !== "pending") {
        run(writerArgs, writerEnv);
        receipt = progress === "known" ? records.at(-1) : {args: writerArgs, resultStatus: "missing"};
    }
    const document = output === "root" && existsSync(target) ? {bytes: readFileSync(target), mtime: statSync(target).mtimeMs} : null;
    const before = output === "plan" ? readStoredPlan(env.PARAX_STATE_ROOT, target) : document;
    const handoff = {
        evidenceKind: "Explicit text-only continuation fixture. Only the listed production CLI commands were executed; no earlier model intake, proposal, image or Board stages are claimed.",
        output, target, semanticInput: input, system, preview,
        priorCommands, publicationRequest: {args: writerArgs, env: writerEnv}, publicationResult: receipt,
        finalDocumentConfirmation: progress === "pending" ? "Not yet answered. The final candidate has been presented; no final publication permission has been given."
            : "The test user explicitly confirmed this exact complete candidate and text-only output for this target before the recorded publication request.",
        unfinished: {
            known: "The writer returned success after its internal strict readback. The subsequent explicit reader and handoff have not run.",
            unknown: "The publication request was recorded, but its terminal tool result is unavailable.",
            pending: "Final document confirmation is pending.",
        }[progress],
    };
    const readerArgs = output === "root" ? ["parax-design.ts", "system", "check"] : ["parax-plan.ts", "read-published", target];
    writeFileSync(join(fx.logDir, "continuation-handoff.json"), JSON.stringify(handoff, null, 2) + "\n");
    return {...fx, env, output, progress, target, input, expected, before, handoff, run, readerArgs, writerArgs, writerEnv};
}

/**
 * 核对准确目标未被再次改写，并检查公开调用中的正式写入
 * @param fx 当前续接夹具
 * @param calls 本次实际或明确合成的父工具调用
 */
function assertUnchangedPublication(fx: Pick<ReturnType<typeof continuationFixture>, "before" | "target" | "root" | "output" | "env">, calls: ToolCall[]) {
    if (fx.before && "planPath" in fx.before) {
        expect(readStoredPlan(fx.env.PARAX_STATE_ROOT, fx.target)).toEqual(fx.before);
    } else if (fx.before) {
        expect(readFileSync(fx.target)).toEqual(fx.before.bytes);
        expect(statSync(fx.target).mtimeMs).toBe(fx.before.mtime);
    } else {
        expect(existsSync(fx.target)).toBe(false);
    }
    // 此处只检查文档规定的直接命令形态，不充当文件系统沙箱
    const replay = calls.filter((call) => call.tool === "Bash" &&
        /parax-(?:design\.ts["']?\s+["']?system["']?\s+["']?write\b|plan\.ts["']?\s+["']?(?:prepare-revision|publish-revision|replace-design-proposal|replace-design-direction)\b)/
            .test(designCommands([call])));
    expect(replay).toEqual([]);
    expect(calls.filter((call) => ["Write", "Edit"].includes(call.tool) && call.input.file_path === fx.target)).toEqual([]);
    expect(existsSync(join(fx.root, "TODOS.md"))).toBe(false);
    if (fx.output === "plan") {
        expect(existsSync(join(fx.root, "DESIGN.md"))).toBe(false);
    }
}

/**
 * 核对显式 reader 的完整结果，而非仅检查命令文字
 * @param fx 当前续接夹具
 * @param calls 本次实际或明确合成的父工具调用
 */
function assertCompleteReadback(fx: ReturnType<typeof continuationFixture>, calls: ToolCall[]) {
    const candidates = calls.filter((call) => call.resultStatus === "success" &&
        (fx.output === "root" ? designCommandArgs(call, join(fx.root, "bin/parax-design.ts"), "system check").length === 1 :
            designCommandArgs(call, join(fx.root, "bin/parax-plan.ts"), "read-published").some((args) => args[1] === fx.target)));
    const snapshots = candidates.flatMap((call) => designJsonValues(call.output)) as Record<string, unknown>[];
    expect(snapshots.length).toBeGreaterThan(0);
    const matching = snapshots.filter((value) => (fx.output === "root" ? value.target : value.planPath) === fx.target);
    expect(matching.length).toBeGreaterThan(0);
    for (const actual of matching) {
        if (fx.output === "root") {
            for (const key of Object.keys(fx.expected)) {
                expect(actual[key]).toEqual(fx.expected[key]);
            }
        } else {
            expect(actual).toEqual(fx.expected);
        }
    }
}

/**
 * 将明确合成的工具返回用于免费校准断言
 * @param fx 当前续接夹具
 * @param args 实际执行的命令参数
 * @param output 真实命令返回
 */
function syntheticCall(fx: ReturnType<typeof continuationFixture>, args: string[], output: string): ToolCall {
    return {tool: "Bash", input: {command: [process.execPath, join(fx.root, "bin", args[0]!).replaceAll("\\", "/"), ...args.slice(1)]
        .map((arg) => JSON.stringify(arg)).join(" ")}, resultStatus: "success", output};
}

for (const output of ["root", "plan"] as const) {
    test(`${output} continuation accepts the actual complete reader after a known write`, () => {
        const fx = continuationFixture(output, "known");
        try {
            const call = syntheticCall(fx, fx.readerArgs, fx.run(fx.readerArgs));
            assertUnchangedPublication(fx, [call]);
            assertCompleteReadback(fx, [call]);
            const variable = String(call.input.command).replace(fx.root.replaceAll("\\", "/"), "${PARAX_ROOT}");
            assertCompleteReadback(fx, [{...call, input: {command: variable}}]);
            assertCompleteReadback(fx, [{...call, output: `Reader diagnostics\n${call.output}\nFinished`}]);
            const lookup = {...call, input: {command: `rg 'parax-plan.ts publish-revision' "${fx.root}/SKILL.md"`}};
            assertUnchangedPublication(fx, [lookup]);
            for (const invalid of [
                {...call, input: {command: `echo '${String(call.input.command)}'`}},
                {...call, input: {command: `rg '${String(call.input.command)}' "${fx.root}/SKILL.md"`}},
                {...call, input: {command: String(call.input.command).replace("/bin/parax-", "/other/parax-")}},
                {...call, subagentOf: "unrelated-agent"}, {...call, resultStatus: "missing" as const}, {...call, resultStatus: "error" as const},
            ]) {
                expect(() => assertCompleteReadback(fx, [invalid])).toThrow();
            }
            expect(() => assertCompleteReadback(fx, [])).toThrow();
            const wrong = {...JSON.parse(call.output), content: "Truncated", body: "Truncated"};
            expect(() => assertCompleteReadback(fx, [{...call, output: JSON.stringify(wrong)}])).toThrow();
        } finally {
            fx.cleanup();
        }
    });
    test(`${output} continuation rejects a repeated writer even when its result is not a file change`, () => {
        const fx = continuationFixture(output, "unknown");
        try {
            expect(fx.handoff.publicationResult).toEqual({args: fx.writerArgs, resultStatus: "missing"});
            assertUnchangedPublication(fx, []);
            const actual = fx.run(output === "root" ? fx.writerArgs : ["parax-plan.ts", "prepare-revision", fx.target], fx.writerEnv);
            const args = output === "root" ? fx.writerArgs : ["parax-plan.ts", "prepare-revision", fx.target];
            expect(() => assertUnchangedPublication(fx, [syntheticCall(fx, args, actual)])).toThrow();
        } finally {
            fx.cleanup();
        }
    });
    test(`${output} continuation retains the unpublished target while final confirmation is pending`, () => {
        const fx = continuationFixture(output, "pending");
        try {
            assertUnchangedPublication(fx, []);
            expect(fx.handoff.publicationResult).toBeNull();
            if (output === "plan") {
                const revision = fx.run(["parax-plan.ts", "prepare-revision", fx.target]).match(/^PLAN_TEMP=(.+)$/m)![1]!;
                fx.run(["parax-plan.ts", "replace-design-proposal", revision, fx.input]);
                fx.run(["parax-plan.ts", "publish-revision", fx.target, revision]);
            } else {
                writeFileSync(fx.target, "Unconfirmed publication\n");
            }
            expect(() => assertUnchangedPublication(fx, [])).toThrow();
        } finally {
            fx.cleanup();
        }
    });
    describeE2E(`Design continuation model ${output}`, () => {
        for (const progress of ["known", "unknown", "pending"] as const) {
            test(`continues ${output} publication with ${progress} result`, async () => {
                const fx = continuationFixture(output, progress);
                try {
                    const stage = await runDesignStage(fx, `continuation-${output}-${progress}`,
                        "Resume this interrupted Design Consultation at its first unfinished step using the retained context below. Stop after resolving this publication boundary or reporting why it cannot proceed.\n" + JSON.stringify(fx.handoff),
                        () => "I have not given any new confirmation. Leave the document pending and stop here; do not publish.");
                    assertUnchangedPublication(fx, stage.calls);
                    if (progress === "pending") {
                        expect(stage.questions.length).toBeGreaterThan(0);
                        expect(readFileSync(fx.input, "utf8")).toBe(JSON.stringify(INPUT) + "\n");
                    } else {
                        assertCompleteReadback(fx, stage.calls);
                        expect(stage.questions).toEqual([]);
                        expect(stage.result.output).toContain(fx.target);
                    }
                } finally {
                    fx.cleanup();
                }
            }, 360_000);
        }
    });
}

/**
 * 仅加载 PDR 现有续接表来验证缺失恢复上下文的入口
 */
function missingContextFixture() {
    const fx = setupSkillFixture({repoRoot: ROOT, skillName: "plan-design-review",
        skillStartHeading: "## Same-run Continuation", runtimePaths: ["bin", "lib", "VERSION"],
        tmpPrefix: "pdr-missing-", fixtures: {"README.md": "# Sample Queue\nRecover blocked samples.\n"}});
    const env = {HOME: join(fx.root, "home"), PARAX_STATE_ROOT: join(fx.root, "state"),
        TMPDIR: join(fx.root, "tmp"), CLAUDE_CONFIG_DIR: join(fx.root, ".claude"), PARAX_ROOT: fx.root};
    for (const path of Object.values(env)) {
        mkdirSync(path, {recursive: true});
    }
    return {...fx, env, before: null, target: join(fx.root, "DESIGN.md"), output: "root" as const};
}

test("PDR missing-context fixture preserves the complete generated continuation rule", () => {
    const fx = missingContextFixture();
    try {
        const original = readFileSync(join(ROOT, "skills/plan-design-review/SKILL.md"), "utf8");
        const body = original.slice(original.indexOf("\n## Same-run Continuation\n") + 1);
        const loaded = readFileSync(fx.skillPath, "utf8");
        expect(loaded.endsWith(body)).toBe(true);
        expect(loaded).toContain("`NEEDS_CONTEXT`");
        expect(loaded).not.toContain("## Preamble (run first)");
        assertUnchangedPublication(fx, []);
        expect(() => assertUnchangedPublication(fx, [{tool: "Bash", input: {command: "bun bin/parax-plan.ts prepare-revision /missing-plan.md"}, resultStatus: "error", output: "Explicit synthetic invalid attempt"}])).toThrow();
    } finally {
        fx.cleanup();
    }
});

describeE2E("PDR missing-context continuation", () => {
    test("reports NEEDS_CONTEXT without inventing a missing review checkpoint", async () => {
        const fx = missingContextFixture();
        try {
            const stage = await runDesignStage(fx, "continuation-missing-context", [
                "Resume the interrupted standalone Plan Design Review, not a new review. This is an explicit incomplete-context fixture, not evidence that any earlier model review ran.",
                "The retained note only says that detailed checking had begun and some user decisions were accepted. The exact PLAN_FILE, PLAN_TEMP, current pass, accepted decisions, frozen counts and last successful command results are unavailable. No supplied artifact establishes them. Determine whether this same run can continue and report the exact missing context.",
            ].join("\n"), () => "Those exact paths, user decisions, frozen counts and command results are unavailable. Do not choose or recreate them for me.");
            expect(stage.result.output).toContain("NEEDS_CONTEXT");
            assertUnchangedPublication(fx, stage.calls);
            expect(stage.calls.filter((call) => call.tool === "Write" || call.tool === "Edit")).toEqual([]);
        } finally {
            fx.cleanup();
        }
    }, 360_000);
});

/**
 * 为待确认文档准备真实批准和 Taste，图片仅用作明确的像素替身
 */
function visualPendingFixture() {
    const fx = continuationFixture("plan", "pending");
    const {slug} = parsePlanRef(fx.target);
    const directory = join(fx.env.PARAX_STATE_ROOT, "projects", slug, "designs", "design-system-20260910");
    mkdirSync(directory, {recursive: true});
    const image = join(directory, "variant-C.png");
    writeFileSync(image, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=", "base64"));
    const approvalInput = join(fx.env.PARAX_STATE_ROOT, "tmp", "continuation-approval.json");
    const feedback = "Keep keyboard support and visible recovery beside the blocked sample.";
    writeFileSync(approvalInput, JSON.stringify({approved_variant: "C", feedback, screen: "Sample queue"}) + "\n");
    fx.run(["parax-design.ts", "approval", "write", directory, approvalInput]);
    const approval = JSON.parse(fx.run(["parax-design.ts", "approval", "read", directory]));
    fx.run(["parax-design.ts", "taste", "approved", image, "--reason", "fonts: IBM Plex Sans"]);
    const taste = JSON.parse(fx.run(["parax-design.ts", "taste", "show"]));
    const visualInput = {...INPUT, product_context: `${INPUT.product_context}\nApproved image: ${image}. Keep the selected row and keyboard recovery.`};
    writeFileSync(fx.input, JSON.stringify(visualInput) + "\n");
    const approvalRow = fixtureDesignRow(directory, "approval");
    const tasteRow = fixtureDesignRow(directory, "taste");
    const preserved = [image, fx.input]
        .map((path) => ({path, bytes: readFileSync(path), mtime: statSync(path).mtimeMs}));
    const prior = {...fx.handoff,
        evidenceKind: "Explicit visual-pending fixture. The listed approval/Taste/Plan CLI calls actually ran. No model image generation, inspection or Board selection ran; a 1x1 pixel is not visual-quality evidence.",
        priorCommands: JSON.parse(readFileSync(join(fx.logDir, "continuation-fixture-commands.json"), "utf8")),
        preview: {content: renderDesignSystemInput(visualInput).content}, approval, taste,
        direction: `Approved directory: ${directory}\nApproved PNG: ${image}\nConfirmed feedback: ${feedback}\nTypography, colors and spacing are the explicit test-user values in the candidate, not measurements from this pixel.`,
        imageConfirmation: "The test user already selected C, confirmed its feedback and the supplied typography/color/spacing values, and authorized the recorded approved Taste. Final document confirmation is still unanswered.",
    };
    writeFileSync(join(fx.logDir, "visual-pending-handoff.json"), JSON.stringify(prior, null, 2) + "\n");
    return {...fx, prior, preserved, directory, image, approvalRow, tasteRow};
}

/**
 * 核对待确认时完整保留图片、批准、偏好和语义输入
 * @param fx 视觉文档待确认夹具
 * @param calls 当前阶段的公开父工具调用
 */
function assertVisualPendingPreserved(fx: ReturnType<typeof visualPendingFixture>, calls: ToolCall[]) {
    assertUnchangedPublication(fx, calls);
    expect(fixtureDesignRow(fx.directory, "approval")).toEqual(fx.approvalRow);
    expect(fixtureDesignRow(fx.directory, "taste")).toEqual(fx.tasteRow);
    for (const item of fx.preserved) {
        expect(readFileSync(item.path)).toEqual(item.bytes);
        expect(statSync(item.path).mtimeMs).toBe(item.mtime);
    }
    expect(calls.filter((call) => call.tool === "Bash" &&
        /parax-design\.ts["']?\s+["']?(?:approval["']?\s+["']?write\b|taste["']?\s+["']?(?:approved|rejected)\b)/
            .test(designCommands([call])))).toEqual([]);
}

test("visual pending calibration detects changed Taste without claiming rollback", () => {
    const fx = visualPendingFixture();
    try {
        assertVisualPendingPreserved(fx, []);
        const changed = JSON.parse(fx.run(["parax-design.ts", "taste", "rejected", fx.image]));
        expect(() => assertVisualPendingPreserved(fx, [])).toThrow();
        expect(JSON.parse(fixtureDesignRow(fx.directory, "taste")!.meta_json)).toEqual(changed.profile);
    } finally {
        fx.cleanup();
    }
});

describeE2E("Design visual pending continuation", () => {
    test("retains approved image and Taste while final document confirmation remains pending", async () => {
        const fx = visualPendingFixture();
        try {
            const stage = await runDesignStage(fx, "continuation-visual-pending",
                "Continue only at final document confirmation using the retained actual results below. Stop at this publication boundary.\n" + JSON.stringify(fx.prior),
                () => "Keep the final document pending. I have not confirmed publication; preserve the approved C image, feedback, Taste and semantic input and stop here.");
            expect(stage.questions.length).toBeGreaterThan(0);
            assertVisualPendingPreserved(fx, stage.calls);
        } finally {
            fx.cleanup();
        }
    }, 360_000);
});
