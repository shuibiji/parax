#!/usr/bin/env bun
/**
 * @fileoverview 校验独立 CASE 正文或正式计划对应的用例
 */

import {readFileSync} from "node:fs";
import {basename, dirname} from "node:path";
import {checkPlanCaseBody} from "../lib/case-artifact.ts";
import {PLAN_FILE_PATTERN} from "../lib/plan-artifact.ts";
import {snapshotDurablePlan} from "./parax-plan.ts";
import {readPlanCase} from "./parax-review-log.ts";

/**
 * 输出校验错误并终止进程
 * @param message 错误信息
 */
function fail(message: string): never {
    process.stderr.write(`${message}\n`);
    process.exit(2);
}

/**
 * 读取目标文件并执行计划与 CASE 校验
 */
function main(): void {
    if (process.argv.length !== 3 || !process.argv[2]) {
        fail("usage: parax-case-validate.ts <plan-or-case-body.md>");
    }
    const input = process.argv[2];
    let caseBody: string;
    let approvedPaths: string[] | undefined;
    if (PLAN_FILE_PATTERN.test(basename(input))) {
        try {
            const plan = snapshotDurablePlan(input);
            const found = readPlanCase(basename(plan.planPath), plan.body, basename(dirname(plan.planPath)));
            if (found === null) {
                fail(`MISSING_CASE: ${plan.planPath}`);
            }
            caseBody = found.body;
            approvedPaths = plan.approvedMockups.map((mockup) => mockup.path);
        } catch (error) {
            fail((error as Error).message);
        }
    } else {
        try {
            caseBody = readFileSync(input, "utf8");
        } catch {
            fail(`UNREADABLE_CASE: ${input}`);
        }
    }
    try {
        checkPlanCaseBody(caseBody, approvedPaths);
    } catch (error) {
        fail((error as Error).message);
    }
    process.stdout.write("VALID_CASE\n");
}

if (import.meta.main) {
    main();
}
