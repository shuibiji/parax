/**
 * @fileoverview 验证视觉对比 CLI 的初始化、比较、定稿和过期检测
 */
import {afterEach, describe, expect, test} from "bun:test";
import {
    chmodSync,
    copyFileSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {
    createDesignRun,
    importGeneratedImage,
    transitionDesignRun,
    writeDesignApproval,
} from "../lib/design-artifact.ts";
import {readVisualComparisonArtifact} from "../lib/design-visual-comparison.ts";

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
 * @returns 状态根、计划和批准图片路径
 */
function fixture(): {root: string; stateRoot: string; planPath: string; imagePath: string} {
    const root = mkdtempSync(join(tmpdir(), "parax-visual-cli-"));
    roots.push(root);
    const stateRoot = join(root, "state");
    const planPath = join(root, "tester-main-plan-20260825-100000.md");
    const created = createDesignRun({
        stateRoot,
        slug: "owner-repo",
        screen: "Dashboard",
        branch: "main",
        plan: "tester-main-plan-20260825-100000.md",
        runId: "approved-dashboard",
        now: new Date("2026-08-25T10:00:00.000Z"),
    });
    const generated = join(root, "generated.png");
    writeFileSync(generated, PNG_A);
    const variant = importGeneratedImage({
        runDir: created.runDir,
        label: "A",
        savedPath: generated,
        inspection: {status: "pass", issues: ""},
    });
    transitionDesignRun(created.runDir, "board_ready", {revision: 1});
    writeDesignApproval(created.runDir, {
        runId: created.session.runId,
        revision: 1,
        screen: "Dashboard",
        imagePath: variant.path,
        direction: "Compact dashboard",
        branch: "main",
        plan: "tester-main-plan-20260825-100000.md",
        approvedAt: "2026-08-25T10:01:00.000Z",
    });
    writePlan(planPath, variant.path, "Then the summary cards are visible");
    return {root, stateRoot, planPath, imagePath: variant.path};
}

/**
 * 写入带批准 Mockup 和视觉场景的计划
 * @param planPath 计划路径
 * @param imagePath 批准图片路径
 * @param outcome 场景结果正文
 */
function writePlan(planPath: string, imagePath: string, outcome: string): void {
    writeFileSync(planPath, `# Plan

## Approved Mockups

<!-- parax-design-review-run: design-review-1 -->

| Screen/Section | Mockup Path | Run ID | Direction | Notes |
|----------------|-------------|--------|-----------|-------|
| Dashboard | ${imagePath} | approved-dashboard | Compact dashboard | Approved |

## PARAX CASE REPORT

### S1: Dashboard ready
<!-- parax-visual-target: approved-dashboard -->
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
    return Bun.spawnSync([process.execPath, CLI, action], {
        stdout: "pipe",
        stderr: "pipe",
        env: {
            ...process.env,
            PARAX_STATE_ROOT: fx.stateRoot,
            SLUG: "owner-repo",
            VISUAL_COMPARISON_RUN_DIR: runDir,
            VISUAL_COMPARISON_PLAN_FILE: fx.planPath,
            VISUAL_COMPARISON_OWNER_TYPE: "design-review",
            VISUAL_COMPARISON_OWNER_ID: "dashboard-audit",
            VISUAL_COMPARISON_COMMIT: "c".repeat(40),
            VISUAL_COMPARISON_DIRTY: "false",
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
    const script = join(bin, "codex");
    writeFileSync(script, `#!/bin/sh
printf '%s\\n' "$@" > "$FAKE_CODEX_ARGS"
out=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--output-last-message" ]; then shift; out="$1"; fi
  shift
done
if [ -n "$out" ]; then printf '%s' '${body}' > "$out"; fi
exit ${exitCode}
`);
    chmodSync(script, 0o755);
    return {bin, argsPath};
}

afterEach(() => {
    for (const root of roots.splice(0)) {
        rmSync(root, {recursive: true, force: true});
    }
});

describe("visual comparison CLI", () => {
    test("initializes exact targets, passes identical bytes, finalizes, and detects stale CASE evidence", () => {
        const fx = fixture();
        const runDir = join(
            fx.stateRoot,
            "projects/owner-repo/design-audits/dashboard-audit",
        );
        init(fx, runDir);
        const screenshot = join(runDir, "screenshots", "S1-approved-dashboard.png");
        mkdirSync(join(runDir, "screenshots"), {recursive: true});
        copyFileSync(fx.imagePath, screenshot);
        const compared = command(fx, "compare", runDir, {
            VISUAL_COMPARISON_SCENARIO_ID: "S1",
            VISUAL_COMPARISON_TARGET_RUN_ID: "approved-dashboard",
            VISUAL_COMPARISON_SCREENSHOT: screenshot,
        });
        expect(compared.exitCode).toBe(0);
        expect(JSON.parse(compared.stdout?.toString() ?? "")).toMatchObject({status: "PASS", comparator: "sha256"});
        expect(command(fx, "finalize", runDir).exitCode).toBe(0);
        expect(command(fx, "check-current", runDir).exitCode).toBe(0);

        writePlan(fx.planPath, fx.imagePath, "Then the summary cards and trend are visible");
        const stale = command(fx, "check-current", runDir);
        expect(stale.exitCode).toBe(3);
        expect(stale.stdout?.toString() ?? "").toContain("CASE identity is stale");
    });

    test("uses two Codex image inputs and returns FAIL from the executable threshold", () => {
        const fx = fixture();
        const runDir = join(
            fx.stateRoot,
            "projects/owner-repo/design-audits/dashboard-audit",
        );
        init(fx, runDir);
        const screenshot = join(runDir, "screenshots", "S1-approved-dashboard.png");
        mkdirSync(join(runDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, PNG_B);
        const fake = fakeCodex(fx.root, JSON.stringify({
            matchScore: 69,
            differences: [],
            summary: "Visible layout drift",
        }));
        const compared = command(fx, "compare", runDir, {
            PATH: `${fake.bin}:${process.env.PATH ?? ""}`,
            FAKE_CODEX_ARGS: fake.argsPath,
            VISUAL_COMPARISON_SCENARIO_ID: "S1",
            VISUAL_COMPARISON_TARGET_RUN_ID: "approved-dashboard",
            VISUAL_COMPARISON_SCREENSHOT: screenshot,
        });
        expect(compared.exitCode).toBe(2);
        expect(JSON.parse(compared.stdout?.toString() ?? "")).toMatchObject({status: "FAIL", comparator: "codex-cli"});
        const args = readFileSync(fake.argsPath, "utf8");
        expect(args).toContain("--image");
        expect(args).toContain("--output-schema");
        expect(args).toContain(readVisualComparisonArtifact(runDir).requirements[0]!.targetPath);
        expect(args).toContain(screenshot);
    });

    test("records Codex failure as UNVERIFIED and exits 3", () => {
        const fx = fixture();
        const runDir = join(
            fx.stateRoot,
            "projects/owner-repo/design-audits/dashboard-audit",
        );
        init(fx, runDir);
        const screenshot = join(runDir, "screenshots", "S1-approved-dashboard.png");
        mkdirSync(join(runDir, "screenshots"), {recursive: true});
        writeFileSync(screenshot, PNG_B);
        const fake = fakeCodex(fx.root, "", 9);
        const compared = command(fx, "compare", runDir, {
            PATH: `${fake.bin}:${process.env.PATH ?? ""}`,
            FAKE_CODEX_ARGS: fake.argsPath,
            VISUAL_COMPARISON_SCENARIO_ID: "S1",
            VISUAL_COMPARISON_TARGET_RUN_ID: "approved-dashboard",
            VISUAL_COMPARISON_SCREENSHOT: screenshot,
        });
        expect(compared.exitCode).toBe(3);
        expect(JSON.parse(compared.stdout?.toString() ?? "")).toMatchObject({
            status: "UNVERIFIED",
            comparator: "codex-cli",
            unverifiedReason: "codex_cli_failed_9",
        });
    });
});
