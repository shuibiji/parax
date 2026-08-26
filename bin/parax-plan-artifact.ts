#!/usr/bin/env bun
/**
 * @fileoverview 校验并原子更新计划产物中的固定区段
 */

import {readFileSync} from "node:fs";
import {checkCaseShape} from "../lib/bdd-case-shape.ts";
import {checkCaseVisualTargets} from "../lib/case-visual-target.ts";
import {writeFileAtomic} from "../lib/file-transaction.ts";
import {
    checkPlanArtifactShape,
    extractApprovedDesignDirection,
    extractCaseReport,
    extractDesignEvidence,
    extractProposedDesign,
    replaceApprovedDesignDirection,
    replaceApprovedMockups,
    replaceCaseReport,
    replaceProposedDesign,
    replaceReviewReport,
    upsertApprovedMockups,
} from "../lib/plan-artifact.ts";

/**
 * 读取计划或区段文件
 * @param path 文件路径
 * @param label 错误标签
 * @returns 文件内容
 */
function read(path: string, label: string): string {
    try {
        return readFileSync(path, "utf8");
    } catch {
        throw new Error(`UNREADABLE_${label}: ${path}`);
    }
}

/**
 * 校验 CASE 正文和视觉目标
 * @param body CASE 正文
 * @param plan 可选计划正文
 * @returns CASE 问题列表
 */
function caseProblems(body: string, plan?: string): string[] {
    const shape = checkCaseShape(body).map((problem) =>
        `INVALID_CASE${problem.block ? ` ${problem.block}` : ""}: ${problem.problem}`
    );
    const approvedRunIds = plan === undefined
        ? undefined
        : extractDesignEvidence(plan).approvedMockups.map((mockup) => mockup.runId);
    return [
        ...shape,
        ...checkCaseVisualTargets(body, approvedRunIds).map((problem) =>
            `INVALID_CASE_VISUAL_TARGET: ${problem}`
        ),
    ];
}

/**
 * 断言计划正文符合固定产物结构
 * @param text 计划正文
 */
function assertPlanShape(text: string): void {
    const problems = checkPlanArtifactShape(text);
    if (problems.length > 0) {
        throw new Error(problems.map((problem) => `INVALID_PLAN_ARTIFACT: ${problem}`).join("\n"));
    }
}

/**
 * 校验替换前后结构并原子写入区段
 * @param planPath 计划文件路径
 * @param bodyPath 区段文件路径
 * @param replace 区段替换函数
 */
function rewrite(
    planPath: string,
    bodyPath: string,
    replace: (plan: string, body: string) => string,
): void {
    const body = read(bodyPath, "SECTION");
    const plan = read(planPath, "PLAN");
    assertPlanShape(plan);
    const next = replace(plan, body);
    assertPlanShape(next);
    writeFileAtomic(planPath, next);
}

/**
 * 替换计划中的已批准原型表
 * @param planPath 计划文件路径
 * @param bodyPath 原型表文件路径
 * @param designRunId 设计运行编号
 */
function replaceMockups(planPath: string, bodyPath: string, designRunId: string): void {
    const body = read(bodyPath, "APPROVED_MOCKUPS");
    const plan = read(planPath, "PLAN");
    assertPlanShape(plan);
    const next = replaceApprovedMockups(plan, body, designRunId);
    assertPlanShape(next);
    writeFileAtomic(planPath, next);
}

/**
 * 使用完整修订正文替换计划文件
 * @param planPath 计划文件路径
 * @param bodyPath 修订正文路径
 */
function replacePlan(planPath: string, bodyPath: string): void {
    const revised = read(bodyPath, "PLAN_REVISION");
    assertPlanShape(revised);
    const caseBody = extractCaseReport(revised);
    if (caseBody !== null) {
        const problems = caseProblems(caseBody, revised);
        if (problems.length > 0) {
            throw new Error(problems.join("\n"));
        }
    }
    assertPlanShape(read(planPath, "PLAN"));
    writeFileAtomic(planPath, revised);
}

/**
 * 执行计划产物读取校验或替换命令
 * @returns 进程退出码
 */
function main(): number {
    const command = process.argv[2] ?? "";
    const planPath = process.argv[3] ?? "";
    if (planPath === "") {
        throw new Error(
            "usage: parax-plan-artifact.ts <check|case-read|design-read|design-proposal-read|design-direction-read|case-replace|report-replace|design-proposal-replace|design-direction-replace|mockups-render|mockups-replace|plan-replace> <plan.md> [body.md] [design-run-id]",
        );
    }
    if (command === "check" && process.argv.length === 4) {
        assertPlanShape(read(planPath, "PLAN"));
        process.stdout.write("VALID_PLAN_ARTIFACT\n");
        return 0;
    }
    if (command === "case-read" && process.argv.length === 4) {
        const plan = read(planPath, "PLAN");
        assertPlanShape(plan);
        const body = extractCaseReport(plan);
        if (body === null) {
            process.stdout.write("NO_CASE\n");
            return 3;
        }
        process.stdout.write(body);
        return 0;
    }
    if (command === "design-read" && process.argv.length === 4) {
        const plan = read(planPath, "PLAN");
        assertPlanShape(plan);
        process.stdout.write(`${JSON.stringify(extractDesignEvidence(plan))}\n`);
        return 0;
    }
    if (
        (command === "design-proposal-read" || command === "design-direction-read")
        && process.argv.length === 4
    ) {
        const plan = read(planPath, "PLAN");
        assertPlanShape(plan);
        const body = command === "design-proposal-read"
            ? extractProposedDesign(plan)
            : extractApprovedDesignDirection(plan);
        if (body === null) {
            process.stdout.write(command === "design-proposal-read" ? "NO_DESIGN_PROPOSAL\n" : "NO_DESIGN_DIRECTION\n");
            return 3;
        }
        process.stdout.write(body);
        return 0;
    }
    const bodyPath = process.argv[4] ?? "";
    if (command === "mockups-render" || command === "mockups-replace") {
        const designRunId = process.argv[5] ?? "";
        if (bodyPath === "" || designRunId === "" || process.argv.length !== 6) {
            throw new Error(
                `usage: parax-plan-artifact.ts ${command} <plan.md> <body.md> <design-run-id>`,
            );
        }
        if (command === "mockups-render") {
            const plan = read(planPath, "PLAN");
            assertPlanShape(plan);
            const next = upsertApprovedMockups(plan, read(bodyPath, "APPROVED_MOCKUPS"), designRunId);
            assertPlanShape(next);
            process.stdout.write(next);
            return 0;
        }
        replaceMockups(planPath, bodyPath, designRunId);
        process.stdout.write("APPROVED_MOCKUPS_REPLACED\n");
        return 0;
    }
    if (bodyPath === "" || process.argv.length !== 5) {
        throw new Error(
            "usage: parax-plan-artifact.ts <case-replace|report-replace|design-proposal-replace|design-direction-replace|plan-replace> <plan.md> <body.md>",
        );
    }
    if (command === "case-replace") {
        const body = read(bodyPath, "CASE");
        const plan = read(planPath, "PLAN");
        assertPlanShape(plan);
        const problems = caseProblems(body, plan);
        if (problems.length > 0) {
            throw new Error(problems.join("\n"));
        }
        const next = replaceCaseReport(plan, body);
        assertPlanShape(next);
        writeFileAtomic(planPath, next);
        process.stdout.write("CASE_REPLACED\n");
        return 0;
    }
    if (command === "report-replace") {
        rewrite(planPath, bodyPath, replaceReviewReport);
        process.stdout.write("REVIEW_REPORT_REPLACED\n");
        return 0;
    }
    if (command === "design-proposal-replace") {
        rewrite(planPath, bodyPath, replaceProposedDesign);
        process.stdout.write("DESIGN_PROPOSAL_REPLACED\n");
        return 0;
    }
    if (command === "design-direction-replace") {
        rewrite(planPath, bodyPath, replaceApprovedDesignDirection);
        process.stdout.write("DESIGN_DIRECTION_REPLACED\n");
        return 0;
    }
    if (command === "plan-replace") {
        replacePlan(planPath, bodyPath);
        process.stdout.write("PLAN_REPLACED\n");
        return 0;
    }
    throw new Error(`unknown command: ${command}`);
}

if (import.meta.main) {
    try {
        process.exitCode = main();
    } catch (error) {
        process.stderr.write(`${(error as Error).message}\n`);
        process.exitCode = 2;
    }
}
