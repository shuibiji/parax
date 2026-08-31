/**
 * @fileoverview 验证 Plan Case 生产方与消费方共用同一形状校验器
 */
import {describe, expect, test} from "bun:test";
import {chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const CLI = join(ROOT, "bin", "parax-case-validate.ts");
const testUnreadableFile = process.platform !== "win32" &&
        typeof process.getuid === "function" && process.getuid() !== 0
    ? test
    : test.skip;

/**
 * 运行生产 CASE 形状校验器
 * @param text CASE 或完整计划正文
 * @returns 校验命令结果
 */
function validate(text: string): {status: number; stdout: string; stderr: string} {
    const dir = mkdtempSync(join(tmpdir(), "parax-case-validate-"));
    const file = join(dir, "case-body.md");
    try {
        writeFileSync(file, text);
        const result = Bun.spawnSync(["bun", CLI, file], {stdout: "pipe", stderr: "pipe"});
        return {
            status: result.exitCode ?? -1,
            stdout: result.stdout.toString(),
            stderr: result.stderr.toString(),
        };
    } finally {
        rmSync(dir, {recursive: true, force: true});
    }
}

const VALID = `### S1: Returns the saved value
Given a saved value exists
When the value is requested
Then the saved value is returned
`;

describe("plan-case production shape validator", () => {
    test("accepts a complete flat Given/When/Then body", () => {
        const result = validate(VALID);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout.trim()).toBe("VALID_CASE");
    });

    test("extracts and validates the terminal CASE section from a plan", () => {
        const result = validate([
            "# Plan",
            "",
            "## Problem Statement",
            "Build it.",
            "",
            "## PARAX REVIEW REPORT",
            "",
            "NO UNRESOLVED DECISIONS",
            "",
            "## PARAX CASE REPORT",
            "",
            VALID,
        ].join("\n"));
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout.trim()).toBe("VALID_CASE");
    });

    test("rejects partial, empty, and grouped files with the concrete problem", () => {
        for (const [text, problem] of [
            ["### S1 partial\nGiven x\nWhen y\n", "Missing Then"],
            ["# only a title\n", "No `### S<n>:` scenario blocks found"],
            ["## Group\n\n" + VALID, "Unexpected `##` group"],
        ] as const) {
            const result = validate(text);
            expect(result.status).toBe(2);
            expect(result.stderr).toContain("INVALID_CASE");
            expect(result.stderr).toContain(problem);
        }
    });

    test("rejects noncanonical scenario identities and repeated phases", () => {
        const invalid = [
            "### Saved value\nGiven x\nWhen y\nThen z\n",
            "introductory prose\n\n" + VALID,
            VALID + "\n### S3: Skips an identity\nGiven x\nWhen y\nThen z\n",
            "### S1: Repeats setup\nGiven x\nGiven y\nWhen z\nThen done\n",
            "### S1: Repeats action\nGiven x\nWhen y\nWhen z\nThen done\n",
            "### S1: Repeats outcome\nGiven x\nWhen y\nThen z\nThen done\n",
        ];
        for (const body of invalid) {
            const result = validate(body);
            expect(result.status, body).toBe(2);
            expect(result.stderr).toContain("INVALID_CASE");
        }
    });

    test("rejects an unreadable path instead of treating it as no case", () => {
        const missing = Bun.spawnSync(["bun", CLI, join(tmpdir(), "no-such-case-body.md")], {
            stdout: "pipe", stderr: "pipe",
        });
        expect(missing.exitCode).toBe(2);
        expect(missing.stderr.toString()).toContain("UNREADABLE_CASE");
    });

    testUnreadableFile("rejects an existing CASE input without read permission", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-case-unreadable-"));
        const file = join(dir, "case-body.md");
        try {
            writeFileSync(file, VALID);
            chmodSync(file, 0o000);
            expect(() => readFileSync(file, "utf8")).toThrow();
            const result = Bun.spawnSync(["bun", CLI, file], {stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode).toBe(2);
            expect(result.stderr.toString()).toContain("UNREADABLE_CASE");
        } finally {
            if (existsSync(file)) {
                chmodSync(file, 0o600);
            }
            rmSync(dir, {recursive: true, force: true});
        }
    });
});

describe("the producer and consumers use the same case validator", () => {
    test("plan-case completes review before validating and atomically publishing the staged body", () => {
        const text = readFileSync(join(ROOT, "skills", "plan-case", "SKILL.md"), "utf8");
        const stagedValidation = text.indexOf('parax-case-validate.ts "$CASE_TEMP"');
        const publication = text.indexOf('parax-plan.ts case-replace-staged "$PLAN_TEMP" "$CASE_TEMP"');
        const planValidation = text.indexOf('parax-case-validate.ts "$PLAN_FILE"', publication);
        const finalSnapshot = text.indexOf('parax-plan.ts snapshot-durable "$PLAN_FILE"', planValidation);
        const ledgerTransaction = text.indexOf("parax-review-log.ts write-plan-case", finalSnapshot);
        const completionGate = text.indexOf("## Step 4.5 — Completion Gate");
        expect(stagedValidation).toBeGreaterThan(-1);
        expect(completionGate).toBeGreaterThan(stagedValidation);
        expect(publication).toBeGreaterThan(completionGate);
        expect(planValidation).toBeGreaterThan(publication);
        expect(finalSnapshot).toBeGreaterThan(planValidation);
        expect(ledgerTransaction).toBeGreaterThan(finalSnapshot);
        expect(text).not.toContain("echo '{\"type\":\"plan-case\"");
        expect(text).not.toContain("echo '{\"type\":\"outside-voice\"");
    });

    for (const skill of ["implement", "review"] as const) {
        test(`${skill} consumes the validated CASE from the selected Plan snapshot`, () => {
            const text = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
            expect(text).toContain("PLAN_SNAPSHOT.caseReport");
            expect(text).toContain("PLAN_SNAPSHOT");
            expect(text).toContain("/plan-case");
            expect(text).toMatch(/STOP|BLOCKED|strongly recommend/);
            expect(text).not.toContain("parax-plan.ts case-read");
            expect(text).not.toMatch(/\$CASE(?:\"|\s)/);
        });
    }

    test("ship revalidates embedded CASE during its own pre-landing review", () => {
        const review = readFileSync(
            join(ROOT, "skills", "ship", "sections", "pre-merge-review.md"),
            "utf8",
        );
        expect(review).toContain("## Step 9: Pre-Landing Review");
        expect(review).toContain("PLAN_SNAPSHOT.caseReport");
        expect(review).toContain("already passed complete Plan, CASE-shape");
        expect(review).toContain("Any false result is an ASK finding");
        expect(review).not.toContain("parax-plan.ts case-read");
    });
});
