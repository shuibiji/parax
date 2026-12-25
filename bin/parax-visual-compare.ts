#!/usr/bin/env bun
/**
 * @fileoverview 创建执行并校验计划绑定的视觉对比产物
 */

import {readImageMetadata} from "../lib/image-metadata.ts";
import {visualLocation} from "../lib/services/qa-common.ts";
import {
    analyzeVisualComparisonWithCodex,
    createVisualComparison,
    finalizeVisualComparison,
    readVisualComparison,
    recordVisualComparison,
    recordVisualComparisons,
    type VisualComparisonContext,
    type VisualComparisonStatus,
} from "../lib/services/qa-visual-comparison.ts";
import {extractCaseVisualTargets} from "../lib/services/case-visual-target.ts";
import {qaProjectSlug} from "../lib/services/qa.ts";
import {paraxStateRoot} from "../lib/config/settings.ts";
import {gitOutput} from "../lib/git-repo.ts";
import {mockupPaths, projectPlanRef, readStoredPlan} from "../lib/services/plan.ts";
import {readPlanCase} from "../lib/services/case.ts";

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
 * 根据 Plan 和 CASE 的正式引用构建视觉对比上下文
 * @param planPath Plan 的正式引用
 * @param casePath 独立 CASE 的正式引用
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
function initComparison(): number {
    const runDir = requiredEnv("VISUAL_COMPARISON_RUN_DIR");
    const planPath = requiredEnv("VISUAL_COMPARISON_PLAN_FILE");
    const ref = projectPlanRef(planPath, qaProjectSlug());
    if (!ref) {
        throw new Error("PLAN: INVALID_PLAN_PATH");
    }
    if (visualLocation(runDir).slug !== ref.slug) {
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
    const comparison = createVisualComparison({
        runDir,
        owner: {type: ownerType, id: requiredEnv("VISUAL_COMPARISON_OWNER_ID")},
        context: contextForPlan(planPath, selectedCase.path),
        requirements,
    });
    process.stdout.write(`${JSON.stringify(comparison)}\n`);
    return 0;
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
        const results = recordVisualComparisons(runDir, JSON.parse(batch), analyzeVisualComparisonWithCodex);
        process.stdout.write(`${JSON.stringify(results)}\n`);
        if (results.some((item) => item.status === "FAIL")) {
            return 2;
        }
        return results.some((item) => item.status === "UNVERIFIED") ? 3 : 0;
    }
    const scenarioId = requiredEnv("VISUAL_COMPARISON_SCENARIO_ID").toUpperCase();
    const sourcePath = requiredEnv("VISUAL_COMPARISON_TARGET_PATH");
    const screenshotPath = requiredEnv("VISUAL_COMPARISON_SCREENSHOT");
    const result = recordVisualComparison(runDir, {scenarioId, sourcePath, screenshotPath}, analyzeVisualComparisonWithCodex);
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
            return initComparison();
        case "compare":
            return compare();
        case "finalize": {
            const comparison = finalizeVisualComparison(requiredEnv("VISUAL_COMPARISON_RUN_DIR"));
            process.stdout.write(`${JSON.stringify(comparison)}\n`);
            return exitFor(comparison.overall!);
        }
        case "read": {
            const comparison = readVisualComparison(requiredEnv("VISUAL_COMPARISON_RUN_DIR"));
            process.stdout.write(`${JSON.stringify(comparison)}\n`);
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
