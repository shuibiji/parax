#!/usr/bin/env bun
/**
 * @fileoverview 创建执行并校验计划绑定的视觉对比产物
 */

import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {basename, join, resolve} from "node:path";

import {readImageMetadata} from "../lib/image-metadata.ts";
import {codexChildEnv} from "../lib/agents/codex.ts";
import {
    createVisualComparisonArtifact,
    finalizeVisualComparisonArtifact,
    readVisualComparisonArtifact,
    recordVisualComparison,
    recordVisualComparisons,
    type VisualComparisonAnalysis,
    type VisualComparisonContext,
    type VisualComparisonStatus,
} from "../lib/artifacts/qa-visual-comparison.ts";
import {extractCaseVisualTargets} from "../lib/artifacts/case-visual-target.ts";
import {qaProjectSlug} from "../lib/artifacts/qa-artifact.ts";
import {paraxStateRoot} from "../lib/config/settings.ts";
import {gitOutput} from "../lib/git.ts";
import {mockupPaths, projectPlanRef, readStoredPlan} from "../lib/artifacts/plan-artifact.ts";
import {readPlanCase} from "./parax-review-log.ts";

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
 * 读取所选计划对应的独立 CASE 正文
 * @param planKey 方案编号
 * @param plan 计划正文
 * @param slug 已核对的项目代号
 * @returns 独立 CASE 的正式引用和正文
 */
function selectedPlanCase(planKey: string, plan: string, slug: string): {path: string; body: string} {
    const found = readPlanCase(planKey, plan, slug);
    if (found === null) {
        throw new Error("selected Plan has no CASE");
    }
    return found;
}

/**
 * 读取 Git 命令输出
 * @param args Git 参数
 * @returns 去除首尾空白的输出
 */
function gitValue(args: string[]): string {
    const result = gitOutput(args);
    if (result === null) {
        throw new Error(`git ${args.join(" ")} failed`);
    }
    return result;
}

/**
 * 从计划文件构建设计对比上下文
 * @param planPath 计划文件路径
 * @param casePath 独立 CASE 文件路径
 * @returns 本次比较的来源与代码状态
 */
function contextForPlan(planPath: string, casePath: string): VisualComparisonContext {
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
        plan: planPath,
        casePath,
        commit,
        dirty,
    };
}

/**
 * 初始化计划绑定的视觉对比产物
 * @returns 进程退出码
 */
function initArtifact(): number {
    const runDir = requiredEnv("VISUAL_COMPARISON_RUN_DIR");
    const planPath = requiredEnv("VISUAL_COMPARISON_PLAN_FILE");
    const ref = projectPlanRef(planPath, qaProjectSlug());
    if (!ref) {
        throw new Error("PLAN: INVALID_PLAN_PATH");
    }
    // 从 qa-runs/<id>/evidence/visual 回到项目目录
    if (basename(resolve(runDir, "../../../..")) !== ref.slug) {
        throw new Error("VISUAL_COMPARISON_RUN_DIR must belong to the current project");
    }
    const {body: plan, approvedMockups: design} = readStoredPlan(paraxStateRoot(), planPath);
    const selectedCase = selectedPlanCase(ref.planKey, plan, ref.slug);
    const targets = extractCaseVisualTargets(selectedCase.body);
    if (targets.length === 0) {
        throw new Error("selected Plan CASE has no approved visual targets");
    }
    const paths = mockupPaths(paraxStateRoot(), ref.slug, design.map((row) => row.path));
    const rows = new Map(design.map((row, i) => [row.path, paths[i]!]));
    const requirements = targets.map((target) => {
        const sourcePath = rows.get(target.path);
        if (!sourcePath) {
            throw new Error(`${target.scenarioId} references an image outside the selected Plan: ${target.path}`);
        }
        const image = readImageMetadata(sourcePath);
        return {
            scenarioId: target.scenarioId,
            sourcePath,
            width: image.width,
            height: image.height,
        };
    });
    const ownerType = requiredEnv("VISUAL_COMPARISON_OWNER_TYPE");
    if (ownerType !== "qa") {
        throw new Error("VISUAL_COMPARISON_OWNER_TYPE must be qa");
    }
    const artifact = createVisualComparisonArtifact({
        runDir,
        owner: {type: ownerType, id: requiredEnv("VISUAL_COMPARISON_OWNER_ID")},
        context: contextForPlan(planPath, selectedCase.path),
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
export function codexAnalysis(
    targetPath: string,
    screenshotPath: string,
): {analysis?: VisualComparisonAnalysis; reason?: string} {
    const env = codexChildEnv();
    if (!Bun.which("codex", {PATH: env.PATH})) {
        return {reason: "codex_cli_unavailable"};
    }
    const tempBase = join(paraxStateRoot(), "tmp");
    mkdirSync(tempBase, {recursive: true, mode: 0o700});
    const temp = mkdtempSync(join(tempBase, "visual-compare-"));
    const schemaPath = join(temp, "schema.json");
    const outputPath = join(temp, "result.json");
    writeFileSync(schemaPath, `${JSON.stringify(ANALYSIS_SCHEMA)}\n`, {mode: 0o600});
    const prompt = [
        "Compare the first attached image, the approved UI target, with the second attached image, the current implementation.",
        "Judge layout, typography, colors, spacing, content, and UI state.",
        "Ignore anti-aliasing and sub-pixel rendering differences.",
        "Use high severity for a difference immediately noticeable to a user,"
        + " medium for a clear close-inspection difference, and low for minor pixel-level drift.",
        "Return only the JSON required by the supplied schema. Do not inspect source code or use repository files.",
    ].join("\n");
    try {
        const timeout = Number(process.env["CODEX_TIMEOUT_MS"]) || 300_000;
        const result = Bun.spawnSync([
            "codex", "exec", "-", "-s", "read-only", "--ephemeral", "--ignore-rules", "--skip-git-repo-check",
            "-c", "web_search=\"cached\"",
            "--image", targetPath, screenshotPath,
            "--output-schema", schemaPath,
            "--output-last-message", outputPath,
        ], {
            stdin: Buffer.from(prompt),
            env,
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
    if (status === "PASS") {
        return 0;
    }
    return status === "FAIL" ? 2 : 3;
}

/**
 * 执行单个视觉目标对比
 * @returns 进程退出码
 */
function compare(): number {
    const runDir = requiredEnv("VISUAL_COMPARISON_RUN_DIR");
    const batch = optionalEnv("VISUAL_COMPARISON_INPUTS");
    if (batch) {
        const results = recordVisualComparisons(runDir, JSON.parse(batch), codexAnalysis);
        process.stdout.write(`${JSON.stringify(results)}\n`);
        if (results.some((item) => item.status === "FAIL")) {
            return 2;
        }
        return results.some((item) => item.status === "UNVERIFIED") ? 3 : 0;
    }
    const scenarioId = requiredEnv("VISUAL_COMPARISON_SCENARIO_ID").toUpperCase();
    const sourcePath = requiredEnv("VISUAL_COMPARISON_TARGET_PATH");
    const screenshotPath = requiredEnv("VISUAL_COMPARISON_SCREENSHOT");
    const result = recordVisualComparison(runDir, {scenarioId, sourcePath, screenshotPath}, codexAnalysis);
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return exitFor(result.status);
}

/**
 * 分派视觉对比 CLI 子命令
 * @param argv CLI 参数
 * @returns 进程退出码
 */
function dispatch(argv: readonly string[]): number {
    switch (argv.length === 1 ? argv[0] : "") {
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
        default:
            throw new Error("usage: parax-visual-compare.ts <init|compare|finalize|read>");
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
