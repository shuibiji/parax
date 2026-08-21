#!/usr/bin/env bun
/** 校验裸 CASE 正文，或计划产物中嵌入的 CASE 终章。 */
import {readFileSync} from "node:fs";
import {checkCaseShape} from "../lib/bdd-case-shape.ts";
import {checkPlanArtifactShape, extractCaseReport} from "../lib/plan-artifact.ts";

function fail(message: string): never {
    process.stderr.write(`${message}\n`);
    process.exit(2);
}

function main(): void {
    if (process.argv.length !== 3 || !process.argv[2]) {
        fail("usage: parax-case-validate.ts <plan-or-case-body.md>");
    }
    let text: string;
    try {
        text = readFileSync(process.argv[2], "utf8");
    } catch {
        fail(`UNREADABLE_CASE: ${process.argv[2]}`);
    }
    let caseBody: string;
    try {
        const embedded = extractCaseReport(text);
        if (embedded === null) {
            caseBody = text;
        } else {
            const artifactProblems = checkPlanArtifactShape(text);
            if (artifactProblems.length > 0) {
                for (const problem of artifactProblems) {
                    process.stderr.write(`INVALID_PLAN_ARTIFACT: ${problem}\n`);
                }
                process.exit(2);
            }
            caseBody = embedded;
        }
    } catch (error) {
        fail(`INVALID_PLAN_ARTIFACT: ${(error as Error).message}`);
    }
    const problems = checkCaseShape(caseBody);
    if (problems.length > 0) {
        for (const problem of problems) {
            process.stderr.write(
                `INVALID_CASE${problem.block ? ` ${problem.block}` : ""}: ${problem.problem}\n`,
            );
        }
        process.exit(2);
    }
    process.stdout.write("VALID_CASE\n");
}

if (import.meta.main) {
    main();
}
