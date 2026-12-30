/**
 * @fileoverview 验证视觉对比 CLI 的初始化、比较和定稿
 */
import {seedPlan, seedCase} from "./helpers/artifact-handoff.ts";
import {createQaRun} from "../lib/services/qa";
import {afterEach, describe, expect, test} from "bun:test";
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {execFileSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {replaceApprovedMockups} from "../lib/services/plan.ts";
import {readVisualComparison} from "../lib/services/qa-visual-comparison.ts";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-visual-compare.ts");
const PNG_A = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/58BAwAI/AL+hc2rNAAAAABJRU5ErkJggg==",
    "base64",
);
const PNG_B = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=",
    "base64",
);
const roots: string[] = [];

/**
 * 创建带批准设计和 CASE 的视觉对比夹具
 * @param slug 计划所属项目
 * @param runSlug QA 运行所属项目
 * @returns 状态根、计划和批准图片路径
 */
function fixture(slug = "owner-repo", runSlug = slug) {
    const root = mkdtempSync(join(tmpdir(), "parax-visual-cli-"));
    roots.push(root);
    const repo = join(root, "repo");
    execFileSync("git", ["init", "-q", repo]);
    execFileSync("git", ["-c", "user.name=QA Test", "-c", "user.email=qa@example.test", "commit", "--allow-empty", "-qm", "initial"], {cwd: repo});
    const commit = execFileSync("git", ["rev-parse", "HEAD"], {cwd: repo, encoding: "utf8"}).trim();
    const stateRoot = join(root, "state");
    const planPath = `parax-plan://${slug}/tester--main-plan-20260825-100000.md`;
    const project = join(stateRoot, "projects", slug);
    const imagePath = join(project, "designs", "dashboard-20260908", "variant-A.png");
    mkdirSync(join(project, "designs", "dashboard-20260908"), {recursive: true});
    mkdirSync(join(root, "home"));
    mkdirSync(join(root, "tmp"));
    writeFileSync(imagePath, PNG_A);
    writePlan(project, planPath, imagePath, "Then the summary cards are visible");
    const {run, runDir} = createQaRun({
        stateRoot, slug: runSlug, owner: "qa",
        plan: null, caseEvidence: {status: "NOT_PROVIDED", path: null}, designEvidence: {paths: []},
        source: {commit, dirty: false, targetRevision: null},
        requestedTarget: "dashboard", scopeLabels: ["visual"], baselineRunId: null,
    });
    return {root, repo, commit, stateRoot, planPath, imagePath, runId: run.runId, runDir: join(runDir, "evidence", "visual")};
}

/**
 * 写入带批准 Mockup 的计划和对应的独立 CASE
 * @param project 项目目录
 * @param planPath 计划路径
 * @param imagePath 批准图片路径
 * @param outcome 场景结果正文
 */
function writePlan(project: string, planPath: string, imagePath: string, outcome: string): void {
    seedPlan(project, planPath, replaceApprovedMockups("# Plan: Dashboard\n", {
        mockups: [{screen: "Dashboard", path: imagePath, direction: "Compact dashboard", notes: "Approved"}],
    }));
    seedCase(project, planPath, `### S1: Dashboard ready
<!-- parax-visual-target: ${imagePath} -->
Given the user opens the dashboard
When the data finishes loading
${outcome}
`);
}

/**
 * 执行视觉对比 CLI 动作
 * @param fx 视觉对比夹具
 * @param action CLI 动作
 * @param runDir 对比运行目录
 * @param extra 环境变量覆盖值
 * @returns 子进程结果
 */
function command(
    fx: ReturnType<typeof fixture>,
    action: string,
    runDir: string,
    extra: Record<string, string> = {},
): ReturnType<typeof Bun.spawnSync> {
    const env = {...process.env};
    delete env.VISUAL_COMPARISON_INPUTS;
    delete env.CODEX_TIMEOUT_MS;
    return Bun.spawnSync([process.execPath, CLI, action], {
        cwd: fx.repo,
        stdout: "pipe",
        stderr: "pipe",
        env: {
            ...env,
            HOME: join(fx.root, "home"),
            TMPDIR: join(fx.root, "tmp"),
            PARAX_STATE_ROOT: fx.stateRoot,
            PARAX_PROJECT_SLUG: "",
            SLUG: "owner-repo",
            VISUAL_COMPARISON_RUN_DIR: runDir,
            VISUAL_COMPARISON_PLAN_FILE: fx.planPath,
            VISUAL_COMPARISON_OWNER_TYPE: "qa",
            VISUAL_COMPARISON_OWNER_ID: fx.runId,
            ...extra,
        },
    });
}

/**
 * 初始化视觉对比运行
 * @param fx 视觉对比夹具
 * @param runDir 对比运行目录
 */
function init(fx: ReturnType<typeof fixture>, runDir: string): void {
    expect(command(fx, "init", runDir).exitCode).toBe(0);
}

/**
 * 写入返回指定视觉评分的假 Codex CLI
 * @param root 夹具根目录
 * @param body 判官结果正文
 * @param exitCode 退出码
 * @returns 工具目录和参数日志路径
 */
function fakeCodex(root: string, body: string, exitCode = 0): {bin: string; argsPath: string} {
    const bin = join(root, "bin");
    mkdirSync(bin, {recursive: true});
    const argsPath = join(root, "codex-args.txt");
    const script = join(bin, "codex.cjs");
    writeFileSync(script, `const {writeFileSync} = require("node:fs");
const args = process.argv.slice(2);
writeFileSync(process.env.FAKE_CODEX_ARGS, args.join("\\n") + "\\n");
const out = args.indexOf("--output-last-message");
if (out !== -1) {
    writeFileSync(args[out + 1], ${JSON.stringify(body)});
}
process.exit(${exitCode});
`);
    if (process.platform === "win32") {
        writeFileSync(join(bin, "codex.cmd"), `@"${process.execPath}" "${script}" %*\r\n`);
    } else {
        writeFileSync(join(bin, "codex"), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, {mode: 0o755});
    }
    return {bin, argsPath};
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("QA visual comparison CLI", () => {
    test("rejects the read subcommand and lists the supported actions", () => {
        const fx = fixture();
        init(fx, fx.runDir);
        const result = command(fx, "read", fx.runDir);
        expect(result.exitCode).toBe(3);
        expect(result.stdout!.toString()).toBe("");
        expect(result.stderr!.toString()).toContain("usage: parax-visual-compare.ts <init|compare|finalize>");
    });

    test.each(["owner-repo", "_demo"])("uses the database project slug for visual evidence in %s", (slug) => {
        const fx = fixture(slug);
        const {runDir} = fx;
        const result = command(fx, "init", runDir, {PARAX_PROJECT_SLUG: ` ${slug} `, SLUG: slug === "_demo" ? slug : "stale"});
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        expect(readVisualComparison(runDir).context.plan).toBe(fx.planPath);
    });

    test("rejects another project's visual directory before writing targets", () => {
        const fx = fixture("owner-repo", "other");
        const {runDir} = fx;
        const result = command(fx, "init", runDir, {PARAX_PROJECT_SLUG: "owner-repo"});
        expect(result.exitCode).toBe(3);
        expect(result.stderr!.toString()).toContain("VISUAL_COMPARISON_RUN_DIR must belong to the current project");
        expect(existsSync(runDir)).toBe(false);
    });

    test("rejects a dot-only project override before resolving the visual Plan", () => {
        const fx = fixture();
        const result = command(fx, "init", join(fx.root, "run"), {PARAX_PROJECT_SLUG: " .. "});
        expect(result.exitCode).toBe(3);
        expect(result.stderr!.toString()).toContain("Invalid project slug");
    });

    test("rejects a noncanonical Plan reference before reading the selected Plan", () => {
        const fx = fixture();
        const rejected = command(fx, "init", join(fx.root, "run"), {
            VISUAL_COMPARISON_PLAN_FILE: fx.planPath.replace("--main", "-main"),
        });
        expect(rejected.exitCode).toBe(3);
        expect(rejected.stderr?.toString()).toContain("PLAN: INVALID_PLAN_PATH");
    });

    test("rejects a Design Review owner while keeping QA initialization", () => {
        const fx = fixture();
        const {runDir} = fx;
        const rejected = command(fx, "init", runDir, {VISUAL_COMPARISON_OWNER_TYPE: "design-review"});
        expect(rejected.exitCode).toBe(3);
        expect(rejected.stderr?.toString() ?? "").toContain("VISUAL_COMPARISON_OWNER_TYPE must be qa");
        init(fx, runDir);
    });

    test("reads the commit and dirty state from Git", () => {
        const fx = fixture();
        writeFileSync(join(fx.repo, "untracked"), "pending");
        const {runDir} = fx;
        const result = command(fx, "init", runDir);
        expect(result.exitCode, result.stderr!.toString()).toBe(0);
        expect(readVisualComparison(runDir).context).toMatchObject({commit: fx.commit, dirty: true});
    });

    test("initializes exact targets, passes identical bytes and finalizes", () => {
        const fx = fixture();
        const {runDir} = fx;
        const initialized = command(fx, "init", runDir);
        expect(initialized.exitCode).toBe(0);
        const artifact = JSON.parse(initialized.stdout!.toString());
        expect(artifact.context).toMatchObject({commit: fx.commit, dirty: false});
        expect(artifact.requirements[0]).toMatchObject({scenarioId: "S1", sourcePath: fx.imagePath, width: 1, height: 1});
        expect(readFileSync(artifact.requirements[0].targetPath)).toEqual(PNG_A);
        expect(readVisualComparison(runDir)).toEqual(artifact);
        const screenshot = join(runDir, "screenshots", "S1.png");
        mkdirSync(join(runDir, "screenshots"), {recursive: true});
        copyFileSync(fx.imagePath, screenshot);
        const missing = command(fx, "compare", runDir);
        expect(missing.exitCode).toBe(3);
        expect(missing.stderr!.toString()).toContain("VISUAL_COMPARISON_INPUTS is required");
        const unknown = command(fx, "compare", runDir, {VISUAL_COMPARISON_INPUTS: inputs(join(fx.root, "other.png"), screenshot)});
        expect(unknown.exitCode).toBe(3);
        expect(unknown.stderr!.toString()).toContain("unknown visual comparison requirement");
        const compared = command(fx, "compare", runDir, {
            VISUAL_COMPARISON_INPUTS: inputs(fx.imagePath, `${runDir}/screenshots/./S1.png`),
        });
        expect(compared.exitCode).toBe(0);
        const results = JSON.parse(compared.stdout!.toString());
        expect(results).toMatchObject([{sourcePath: fx.imagePath, status: "PASS", comparator: "bytes"}]);
        expect(command(fx, "finalize", runDir).exitCode).toBe(0);
        expect(readVisualComparison(runDir)).toMatchObject({status: "finalized", overall: "PASS", results});
    });

    /**
     * 将单张截图和批准图组成一批输入
     * @param sourcePath 批准图路径
     * @param screenshotPath 截图路径
     */
    function inputs(sourcePath: string, screenshotPath: string) {
        return JSON.stringify([{scenarioId: "S1", sourcePath, screenshotPath}]);
    }

    /**
     * 准备独立的截图目录和 Codex 调用记录
     */
    function screenshotFixture() {
        const fx = fixture();
        const {runDir} = fx;
        init(fx, runDir);
        const screenshot = join(runDir, "screenshots", "S1.png");
        mkdirSync(join(runDir, "screenshots"));
        const fake = fakeCodex(fx.root, "", 9);
        const env = {PATH: fake.bin, FAKE_CODEX_ARGS: fake.argsPath,
            VISUAL_COMPARISON_INPUTS: inputs(fx.imagePath, screenshot)};
        return {fx, runDir, screenshot, fake, env};
    }

    test.each(["outside", "invalid", "oversized"])("rejects an %s screenshot before calling Codex", (kind) => {
        const {fx, runDir, screenshot, fake, env} = screenshotFixture();
        const path = kind === "outside" ? join(fx.root, "outside.png") : screenshot;
        const data = kind === "invalid" ? Buffer.from("invalid image") : Buffer.from(PNG_B);
        if (kind === "oversized") {
            data.writeUInt32BE(2001, 16);
        }
        writeFileSync(path, data);
        const invalid = command(fx, "compare", runDir, {...env, VISUAL_COMPARISON_INPUTS: inputs(fx.imagePath, path)});
        expect(invalid.exitCode).toBe(3);
        expect(invalid.stdout!.toString()).toBe("");
        expect(invalid.stderr!.toString()).toContain({
            outside: "path does not match its scenario and run",
            invalid: "unsupported or invalid image media bytes",
            oversized: "must be a bounded PNG",
        }[kind]);
        expect(existsSync(fake.argsPath)).toBe(false);
    });

    test("checks screenshot links and viewport before calling Codex", () => {
        const {fx, runDir, screenshot, fake, env} = screenshotFixture();
        symlinkSync(join(runDir, "targets", "S1.png"), screenshot);
        const linked = command(fx, "compare", runDir, env);
        expect(linked.exitCode).toBe(3);
        expect(linked.stderr!.toString()).toContain("screenshots directory");
        expect(existsSync(fake.argsPath)).toBe(false);
        rmSync(screenshot);
        const mismatch = Buffer.from(PNG_B);
        mismatch.writeUInt32BE(2, 16);
        writeFileSync(screenshot, mismatch);
        const compared = command(fx, "compare", runDir, env);
        expect(compared.exitCode).toBe(3);
        expect(JSON.parse(compared.stdout!.toString())).toMatchObject([{status: "UNVERIFIED", unverifiedReason: "viewport_mismatch"}]);
        expect(readVisualComparison(runDir).results).toEqual(JSON.parse(compared.stdout!.toString()));
        expect(existsSync(fake.argsPath)).toBe(false);
    });

    test("uses two Codex image inputs and returns FAIL from the executable threshold", () => {
        const fx = fixture();
        const {runDir} = fx;
        init(fx, runDir);
        const screenshot = join(runDir, "screenshots", "S1.png");
        mkdirSync(join(runDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, PNG_B);
        const fake = fakeCodex(fx.root, JSON.stringify({
            matchScore: 69,
            differences: [],
            summary: "Visible layout drift",
        }));
        const compared = command(fx, "compare", runDir, {
            PATH: fake.bin,
            FAKE_CODEX_ARGS: fake.argsPath,
            VISUAL_COMPARISON_INPUTS: inputs(fx.imagePath, screenshot),
        });
        expect(compared.exitCode).toBe(2);
        expect(JSON.parse(compared.stdout?.toString() ?? "")).toMatchObject([{status: "FAIL", comparator: "codex-cli"}]);
        const args = readFileSync(fake.argsPath, "utf8");
        const artifact = readVisualComparison(runDir);
        expect(artifact.results).toEqual(JSON.parse(compared.stdout!.toString()));
        expect(args).toContain(`--image\n${artifact.requirements[0]!.targetPath}\n${screenshot}\n`);
        expect(args.split("\n")).toContain("--skip-git-repo-check");
        expect(args).toContain("--output-schema");
    });

    test.each(["-1", "Infinity"])("rejects CODEX_TIMEOUT_MS=%s before launching the comparator", (timeout) => {
        const {fx, runDir, screenshot, fake, env} = screenshotFixture();
        writeFileSync(screenshot, PNG_B);
        const result = command(fx, "compare", runDir, {...env, CODEX_TIMEOUT_MS: timeout});
        expect(result.exitCode).toBe(3);
        expect(JSON.parse(result.stdout!.toString())).toMatchObject([{
            status: "UNVERIFIED", unverifiedReason: "CODEX_TIMEOUT_MS must be a positive finite number",
        }]);
        expect(existsSync(fake.argsPath)).toBe(false);
    });

    test.each(["", "0", "invalid"])("uses the fallback timeout for CODEX_TIMEOUT_MS=%s", (timeout) => {
        const {fx, runDir, screenshot, fake, env} = screenshotFixture();
        writeFileSync(screenshot, PNG_B);
        const result = command(fx, "compare", runDir, {...env, CODEX_TIMEOUT_MS: timeout});
        expect(result.exitCode).toBe(3);
        expect(JSON.parse(result.stdout!.toString())).toMatchObject([{unverifiedReason: "codex_cli_failed_9"}]);
        expect(existsSync(fake.argsPath)).toBe(true);
    });

    if (process.platform === "linux") {
        test("cleans the comparison directory and reports a schema write error before spawn", () => {
            const fx = fixture();
            const fake = fakeCodex(fx.root, "", 9);
            const service = join(ROOT, "lib", "services", "qa-visual-comparison.ts");
            const result = Bun.spawnSync(["/bin/sh", "-c", `trap '' XFSZ; ulimit -f 0; exec "$@"`, "sh", process.execPath, "-e",
                `const {analyzeVisualComparisonWithCodex} = await import(process.argv[1]);
                analyzeVisualComparisonWithCodex(process.argv[2], process.argv[2]);`, service, fx.imagePath], {
                cwd: fx.root,
                env: {PATH: fake.bin, FAKE_CODEX_ARGS: fake.argsPath, PARAX_STATE_ROOT: fx.stateRoot,
                    HOME: join(fx.root, "home"), TMPDIR: join(fx.root, "tmp")},
            });
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr.toString()).toContain("EFBIG");
            expect(readdirSync(join(fx.stateRoot, "tmp"))).toEqual([]);
            expect(existsSync(fake.argsPath)).toBe(false);
        });
    }

    test("records Codex failure as UNVERIFIED and exits 3", () => {
        const {fx, runDir, screenshot, env} = screenshotFixture();
        writeFileSync(screenshot, PNG_B);
        const compared = command(fx, "compare", runDir, env);
        expect(readVisualComparison(runDir).results).toEqual(JSON.parse(compared.stdout!.toString()));
        expect(compared.exitCode).toBe(3);
        expect(JSON.parse(compared.stdout?.toString() ?? "")).toMatchObject([{
            status: "UNVERIFIED",
            comparator: "codex-cli",
            unverifiedReason: "codex_cli_failed_9",
        }]);
    });
});

/**
 * 执行只接收两张图片的独立核验命令
 * @param root 隔离目录
 * @param args 核验参数
 * @param extra 环境覆盖值
 * @returns 进程结果
 */
function verify(root: string, args: string[], extra: Record<string, string>) {
    return Bun.spawnSync([process.execPath, join(ROOT, "bin", "parax-design.ts"), "verify", ...args], {
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
        env: {
            PATH: join(root, "bin"),
            HOME: join(root, "home"),
            TMPDIR: join(root, "tmp"),
            PARAX_STATE_ROOT: join(root, "state"),
            ...extra,
        },
    });
}

describe("independent two-image verification", () => {
    test("uses the actual model analysis and the shared threshold without Plan or QA artifacts", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-two-images-"));
        roots.push(root);
        for (const directory of ["home", "tmp"]) {
            mkdirSync(join(root, directory));
        }
        const mockup = join(root, "target.png");
        const screenshot = join(root, "after.png");
        writeFileSync(mockup, PNG_A);
        writeFileSync(screenshot, PNG_B);
        for (const [matchScore, severity, pass] of [
            [70, "low", true], [69, "low", false], [100, "high", false], [90, "medium", true],
        ] as const) {
            const diff = {matchScore, differences: [{area: "header", description: "Spacing differs", severity}], summary: "Actual comparison"};
            const fake = fakeCodex(root, JSON.stringify(diff));
            const compared = verify(root, ["--mockup", mockup, "--screenshot", screenshot], {FAKE_CODEX_ARGS: fake.argsPath});
            expect(compared.exitCode, compared.stderr?.toString()).toBe(0);
            expect(JSON.parse(compared.stdout!.toString())).toEqual({pass, matchScore, diff});
            const args = readFileSync(fake.argsPath, "utf8");
            expect(args).toContain(`--image\n${mockup}\n${screenshot}\n`);
            expect(args).toContain("read-only\n--ephemeral\n--ignore-rules");
            expect(args).toContain("-c\nweb_search=\"cached\"\n");
            expect(readdirSync(join(root, "state"))).toEqual(["tmp"]);
            expect(readdirSync(join(root, "state", "tmp"))).toEqual([]);
        }
    });

    test("rejects invalid verify arguments and reports missing images and comparator errors", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-two-images-"));
        roots.push(root);
        for (const directory of ["home", "tmp", "bin"]) {
            mkdirSync(join(root, directory));
        }
        const mockup = join(root, "target.png");
        const screenshot = join(root, "after.png");
        writeFileSync(mockup, PNG_A);
        writeFileSync(screenshot, PNG_B);
        const args = ["--mockup", mockup, "--screenshot", screenshot];
        const absent = verify(root, args, {});
        expect(absent.exitCode).toBe(1);
        expect(absent.stderr!.toString()).toContain("codex_cli_unavailable");
        expect(absent.stdout!.toString()).toBe("");
        for (const [body, exitCode] of [
            ["", 9], ["not-json", 0],
            [JSON.stringify({matchScore: -1, differences: [], summary: "Invalid score"}), 0],
            [JSON.stringify({matchScore: 80, differences: [{area: "header", description: "Changed", severity: "unknown"}], summary: "Invalid severity"}), 0],
            [JSON.stringify({matchScore: 80, differences: [], summary: ""}), 0],
            [JSON.stringify({matchScore: 80, differences: [], summary: "Extra field", extra: true}), 0],
        ] as const) {
            const fake = fakeCodex(root, body, exitCode);
            const failed = verify(root, args, {FAKE_CODEX_ARGS: fake.argsPath});
            expect(failed.exitCode, body).toBe(1);
            expect(failed.stdout!.toString()).toBe("");
            expect(failed.stderr!.toString()).toContain(exitCode ? "codex_cli_failed_9"
                : body === "not-json" ? "codex_output_invalid" : "invalid visual comparison analysis");
        }
        const fake = fakeCodex(root, "{}");
        rmSync(fake.argsPath);
        const missing = verify(root, ["--mockup", mockup, "--screenshot", join(root, "missing.png")], {FAKE_CODEX_ARGS: fake.argsPath});
        expect(missing.exitCode).toBe(1);
        expect(missing.stderr!.toString()).toMatch(/ENOENT.*missing\.png/);
        expect(missing.stdout!.toString()).toBe("");
        expect(existsSync(fake.argsPath)).toBe(false);
        for (const invalid of [[], ["--mockup", mockup], ["--screenshot", screenshot],
            [...args, "--owner", "qa"], ["--mockup", mockup, "--mockup", mockup]]) {
            const rejected = verify(root, invalid, {});
            expect(rejected.exitCode).toBe(2);
            expect(rejected.stdout!.toString()).toBe("");
            expect(rejected.stderr!.toString()).toContain("verify requires --mockup <path> --screenshot <path>");
        }
    });
});
