#!/usr/bin/env bun
/** Validate one plan-case Markdown file against the /bdd machine-shape contract. */
import {readFileSync} from "node:fs";
import {checkCaseShape} from "../lib/bdd-case-shape.ts";

function fail(message: string): never {
    process.stderr.write(`${message}\n`);
    process.exit(2);
}

function main(): void {
    if (process.argv.length !== 3 || !process.argv[2]) {
        fail("usage: parax-case-validate.ts <plan-case.md>");
    }
    let text: string;
    try {
        text = readFileSync(process.argv[2], "utf8");
    } catch {
        fail(`UNREADABLE_CASE: ${process.argv[2]}`);
    }
    const problems = checkCaseShape(text);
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
