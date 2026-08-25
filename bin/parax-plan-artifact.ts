#!/usr/bin/env bun
/** 校验完整替换内容后，通过唯一临时文件一次性覆盖计划产物。 */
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

function read(path: string, label: string): string {
    try {
        return readFileSync(path, "utf8");
    } catch {
        throw new Error(`UNREADABLE_${label}: ${path}`);
    }
}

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

function assertPlanShape(text: string): void {
    const problems = checkPlanArtifactShape(text);
    if (problems.length > 0) {
        throw new Error(problems.map((problem) => `INVALID_PLAN_ARTIFACT: ${problem}`).join("\n"));
    }
}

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

function replaceMockups(planPath: string, bodyPath: string, designRunId: string): void {
    const body = read(bodyPath, "APPROVED_MOCKUPS");
    const plan = read(planPath, "PLAN");
    assertPlanShape(plan);
    const next = replaceApprovedMockups(plan, body, designRunId);
    assertPlanShape(next);
    writeFileAtomic(planPath, next);
}

function replacePlan(planPath: string, bodyPath: string): void {
    const revised = read(bodyPath, "PLAN_REVISION");
    assertPlanShape(revised);
    const caseBody = extractCaseReport(revised);
    if (caseBody !== null) {
        const problems = caseProblems(caseBody, revised);
        if (problems.length > 0) { throw new Error(problems.join("\n")); }
    }
    assertPlanShape(read(planPath, "PLAN"));
    writeFileAtomic(planPath, revised);
}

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
    if ((command === "design-proposal-read" || command === "design-direction-read")
        && process.argv.length === 4) {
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
        if (problems.length > 0) { throw new Error(problems.join("\n")); }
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
