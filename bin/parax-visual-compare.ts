#!/usr/bin/env bun
/**
 * @fileoverview 创建执行并校验计划绑定的视觉对比产物
 */

import {createHash} from "node:crypto";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {homedir} from "node:os";
import {basename, join, resolve} from "node:path";

import {
    isVerifiableDesignApproval,
    listDesignApprovals,
} from "../lib/design-artifact.ts";
import {
    checkVisualComparisonCurrent,
    createVisualComparisonArtifact,
    finalizeVisualComparisonArtifact,
    readVisualComparisonArtifact,
    recordVisualComparison,
    type VisualComparisonAnalysis,
    type VisualComparisonContext,
    type VisualComparisonStatus,
} from "../lib/design-visual-comparison.ts";
import {extractCaseVisualTargets} from "../lib/case-visual-target.ts";
import {extractCaseReport, extractDesignEvidence} from "../lib/plan-artifact.ts";
import {deriveSlug} from "./parax-slug.ts";

// 视觉对比 CLI 支持的子命令
export const VISUAL_COMPARISON_SUBCOMMANDS = ["init", "compare", "finalize", "read", "check-current"] as const;
// 视觉对比子命令
type VisualComparisonSubcommand = (typeof VISUAL_COMPARISON_SUBCOMMANDS)[number];

/**
 * 读取必填环境变量
 * @param name 环境变量名
 * @returns 非空环境变量值
 */
function requiredEnv(name: string): string {
    const value = process.env[name]?.trim() ?? "";
    if (!value) {
        throw new Error(`${name} is required`);
    }
    return value;
}

/**
 * 读取可选环境变量
 * @param name 环境变量名
 * @returns 环境变量值或空值
 */
function optionalEnv(name: string): string | null {
    const value = process.env[name]?.trim() ?? "";
    return value || null;
}

/**
 * 返回 ParaX 状态根目录
 * @returns 状态根目录
 */
function stateRoot(): string {
    return process.env["PARAX_STATE_ROOT"]?.trim() || join(homedir(), ".parax");
}

/**
 * 返回当前项目标识
 * @returns 项目标识
 */
function slug(): string {
    return process.env["SLUG"]?.trim() || deriveSlug();
}

/**
 * 计算文本的 SHA-256
 * @param value 文本值
 * @returns 十六进制摘要
 */
function sha256(value: string): string {
    return createHash("sha256").update(value).digest("hex");
}

/**
 * 读取 Git 命令输出
 * @param args Git 参数
 * @returns 去除首尾空白的输出
 */
function gitValue(args: string[]): string {
    const result = Bun.spawnSync(["git", ...args], {stdout: "pipe", stderr: "pipe"});
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed`);
    }
    return result.stdout.toString().trim();
}

/**
 * 从计划文件构建设计对比上下文
 * @param planPath 计划文件路径
 * @returns 计划 CASE 设计和提交上下文
 */
function contextForPlan(planPath: string): VisualComparisonContext {
    const plan = readFileSync(planPath, "utf8");
    const caseBody = extractCaseReport(plan);
    if (caseBody === null) {
        throw new Error("selected Plan has no PARAX CASE REPORT");
    }
    const design = extractDesignEvidence(plan);
    const commit = optionalEnv("VISUAL_COMPARISON_COMMIT") ?? gitValue(["rev-parse", "HEAD"]);
    const dirtyOverride = optionalEnv("VISUAL_COMPARISON_DIRTY");
    let dirty: boolean;
    if (dirtyOverride === null) {
        dirty = gitValue(["status", "--porcelain", "--untracked-files=normal"]) !== "";
    } else if (dirtyOverride === "true") {
        dirty = true;
    } else if (dirtyOverride === "false") {
        dirty = false;
    } else {
        throw new Error("VISUAL_COMPARISON_DIRTY must be true or false");
    }
    return {
        plan: basename(planPath),
        caseSha256: sha256(caseBody),
        designSha256: sha256(JSON.stringify(design)),
        commit,
        dirty,
    };
}

/**
 * 展开用户主目录路径
 * @param path 原始路径
 * @returns 展开后的路径
 */
function expandHome(path: string): string {
    if (path === "~") {
        return homedir();
    }
    return path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

/**
 * 初始化计划绑定的视觉对比产物
 * @returns 进程退出码
 */
function initArtifact(): number {
    const runDir = requiredEnv("VISUAL_COMPARISON_RUN_DIR");
    const planPath = requiredEnv("VISUAL_COMPARISON_PLAN_FILE");
    const plan = readFileSync(planPath, "utf8");
    const caseBody = extractCaseReport(plan);
    if (caseBody === null) {
        throw new Error("selected Plan has no PARAX CASE REPORT");
    }
    const design = extractDesignEvidence(plan);
    const targets = extractCaseVisualTargets(caseBody);
    if (targets.length === 0) {
        throw new Error("selected Plan CASE has no approved visual targets");
    }
    const rows = new Map(design.approvedMockups.map((row) => [row.runId, row]));
    const approvals = listDesignApprovals(stateRoot(), slug());
    const requirements = targets.map((target) => {
        const row = rows.get(target.runId);
        if (!row) {
            throw new Error(`${target.scenarioId} references a run outside the selected Plan: ${target.runId}`);
        }
        const matches = approvals.filter((item) => (
            item.approval.runId === target.runId && item.approval.plan === basename(planPath)
        ));
        if (matches.length !== 1) {
            throw new Error(`expected one exact approved design run for ${target.runId}, found ${matches.length}`);
        }
        const approval = matches[0]!.approval;
        if (!isVerifiableDesignApproval(approval)) {
            throw new Error(`approved design run requires explicit reapproval for visual verification: ${target.runId}`);
        }
        if (resolve(expandHome(row.path)) !== resolve(approval.imagePath)) {
            throw new Error(`Plan mockup path does not match approved design run: ${target.runId}`);
        }
        return {
            scenarioId: target.scenarioId,
            runId: target.runId,
            revision: approval.revision,
            sourcePath: approval.imagePath,
            width: approval.viewport.width,
            height: approval.viewport.height,
        };
    });
    const ownerType = requiredEnv("VISUAL_COMPARISON_OWNER_TYPE");
    if (ownerType !== "design-review" && ownerType !== "qa") {
        throw new Error("VISUAL_COMPARISON_OWNER_TYPE must be design-review or qa");
    }
    const artifact = createVisualComparisonArtifact({
        runDir,
        owner: {type: ownerType, id: requiredEnv("VISUAL_COMPARISON_OWNER_ID")},
        context: contextForPlan(planPath),
        requirements,
    });
    process.stdout.write(`${JSON.stringify(artifact)}\n`);
    return 0;
}

// Codex 视觉分析输出结构
const ANALYSIS_SCHEMA = {
    type: "object",
    additionalProperties: false,
    required: ["matchScore", "differences", "summary"],
    properties: {
        matchScore: {type: "integer", minimum: 0, maximum: 100},
        differences: {
            type: "array",
            items: {
                type: "object",
                additionalProperties: false,
                required: ["area", "description", "severity"],
                properties: {
                    area: {type: "string", minLength: 1},
                    description: {type: "string", minLength: 1},
                    severity: {type: "string", enum: ["high", "medium", "low"]},
                },
            },
        },
        summary: {type: "string", minLength: 1},
    },
};

/**
 * 调用本地 Codex 比较目标图和当前截图
 * @param targetPath 目标图片路径
 * @param screenshotPath 当前截图路径
 * @returns 视觉分析或不可用原因
 */
function codexAnalysis(
    targetPath: string,
    screenshotPath: string,
): {analysis?: VisualComparisonAnalysis; reason?: string} {
    if (!Bun.which("codex")) {
        return {reason: "codex_cli_unavailable"};
    }
    const tempBase = join(stateRoot(), "tmp");
    mkdirSync(tempBase, {recursive: true, mode: 0o700});
    const temp = mkdtempSync(join(tempBase, "visual-compare-"));
    const schemaPath = join(temp, "schema.json");
    const outputPath = join(temp, "result.json");
    writeFileSync(schemaPath, `${JSON.stringify(ANALYSIS_SCHEMA)}\n`, {mode: 0o600});
    const prompt = [
        "Compare the first attached image, the approved UI target, with the second attached image, the current implementation.",
        "Judge layout, typography, colors, spacing, content, and UI state.",
        "Ignore anti-aliasing and sub-pixel rendering differences.",
        "Use high severity for a difference immediately noticeable to a user, medium for a clear close-inspection difference, and low for minor pixel-level drift.",
        "Return only the JSON required by the supplied schema. Do not inspect source code or use repository files.",
    ].join("\n");
    try {
        const timeout = Number(process.env["CODEX_TIMEOUT_MS"]) || 300_000;
        const result = Bun.spawnSync([
            "codex", "exec", "-", "-s", "read-only", "--ephemeral", "--ignore-rules",
            "--image", targetPath, screenshotPath,
            "--output-schema", schemaPath,
            "--output-last-message", outputPath,
        ], {
            stdin: Buffer.from(prompt),
            stdout: "pipe",
            stderr: "pipe",
            timeout,
            killSignal: "SIGKILL",
        });
        if (result.exitCode !== 0 || !existsSync(outputPath)) {
            return {reason: `codex_cli_failed_${result.exitCode ?? "signal"}`};
        }
        try {
            return {
                analysis: JSON.parse(readFileSync(outputPath, "utf8")) as VisualComparisonAnalysis,
            };
        } catch {
            return {reason: "codex_output_invalid"};
        }
    } catch {
        return {reason: "codex_cli_spawn_failed"};
    } finally {
        rmSync(temp, {recursive: true, force: true});
    }
}

/**
 * 将视觉对比状态映射为退出码
 * @param status 视觉对比状态
 * @returns 进程退出码
 */
function exitFor(status: VisualComparisonStatus): number {
    return status === "PASS" ? 0 : status === "FAIL" ? 2 : 3;
}

/**
 * 执行单个视觉目标对比
 * @returns 进程退出码
 */
function compare(): number {
    const runDir = requiredEnv("VISUAL_COMPARISON_RUN_DIR");
    const scenarioId = requiredEnv("VISUAL_COMPARISON_SCENARIO_ID").toUpperCase();
    const runId = requiredEnv("VISUAL_COMPARISON_TARGET_RUN_ID");
    const screenshotPath = requiredEnv("VISUAL_COMPARISON_SCREENSHOT");
    const artifact = readVisualComparisonArtifact(runDir);
    const requirement = artifact.requirements.find((item) => (
        item.scenarioId === scenarioId && item.runId === runId
    ));
    if (!requirement) {
        throw new Error(`unknown visual comparison requirement: ${scenarioId}:${runId}`);
    }
    const targetBytes = readFileSync(requirement.targetPath);
    const screenshotBytes = readFileSync(screenshotPath);
    const same = targetBytes.equals(screenshotBytes);
    const compared = same ? {} : codexAnalysis(requirement.targetPath, screenshotPath);
    const result = recordVisualComparison(runDir, {
        scenarioId,
        runId,
        screenshotPath,
        ...(compared.analysis ? {analysis: compared.analysis} : {}),
        ...(!same && !compared.analysis
            ? {unverifiedReason: compared.reason ?? "comparator_unavailable"}
            : {}),
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return exitFor(result.status);
}

/**
 * 检查视觉对比产物是否仍对应当前计划和仓库状态
 * @returns 进程退出码
 */
function currentCheck(): number {
    const artifact = readVisualComparisonArtifact(requiredEnv("VISUAL_COMPARISON_RUN_DIR"));
    const current = contextForPlan(requiredEnv("VISUAL_COMPARISON_PLAN_FILE"));
    const problems = checkVisualComparisonCurrent(artifact, current);
    if (problems.length === 0) {
        process.stdout.write("CURRENT_VISUAL_COMPARISON\n");
        return 0;
    }
    process.stdout.write(`${JSON.stringify({status: artifact.overall, problems})}\n`);
    return artifact.overall === "FAIL" ? 2 : 3;
}

/**
 * 分派视觉对比 CLI 子命令
 * @param argv CLI 参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    const command = argv[0] ?? "";
    if (
        !(VISUAL_COMPARISON_SUBCOMMANDS as readonly string[]).includes(command)
        || argv.length !== 1
    ) {
        throw new Error(`usage: parax-visual-compare.ts <${VISUAL_COMPARISON_SUBCOMMANDS.join("|")}>`);
    }
    switch (command as VisualComparisonSubcommand) {
        case "init":
            return initArtifact();
        case "compare":
            return compare();
        case "finalize": {
            const artifact = finalizeVisualComparisonArtifact(requiredEnv("VISUAL_COMPARISON_RUN_DIR"));
            process.stdout.write(`${JSON.stringify(artifact)}\n`);
            return exitFor(artifact.overall!);
        }
        case "read": {
            const artifact = readVisualComparisonArtifact(requiredEnv("VISUAL_COMPARISON_RUN_DIR"));
            process.stdout.write(`${JSON.stringify(artifact)}\n`);
            return 0;
        }
        case "check-current":
            return currentCheck();
    }
}

if (import.meta.main) {
    try {
        process.exitCode = dispatch(process.argv.slice(2));
    } catch (error) {
        process.stderr.write(`${(error as Error).message}\n`);
        process.exitCode = 3;
    }
}
