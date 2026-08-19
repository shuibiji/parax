/**
 * @fileoverview The plan-case producer and consumers share one production shape validator.
 *
 * Tier: gate · Cost: free · Method: run the real CLI in a subprocess, then guard producer/consumer wiring and order.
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

function validate(text: string): {status: number; stdout: string; stderr: string} {
    const dir = mkdtempSync(join(tmpdir(), "parax-case-validate-"));
    const file = join(dir, "feature-plan-case.md");
    try {
        writeFileSync(file, text);
        const result = Bun.spawnSync(["bun", CLI, file], {stdout: "pipe", stderr: "pipe"});
        return {
            status: result.exitCode ?? -1,
            stdout: result.stdout.toString(),
            stderr: result.stderr.toString(),
        };
    } finally { rmSync(dir, {recursive: true, force: true}); }
}

const VALID = `### S1 returns the saved value
Given a saved value exists
When the value is requested
Then the saved value is returned
`;

describe("plan-case production shape validator", () => {
    test("accepts a complete flat Given/When/Then file", () => {
        const result = validate(VALID);
        expect(result.status, result.stderr).toBe(0);
        expect(result.stdout.trim()).toBe("VALID_CASE");
    });

    test("rejects partial, empty, and grouped files with the concrete problem", () => {
        for (const [text, problem] of [
            ["### S1 partial\nGiven x\nWhen y\n", "Missing Then"],
            ["# only a title\n", "No `### ` scenario blocks found"],
            ["## Group\n\n" + VALID, "Unexpected `##` group"],
        ] as const) {
            const result = validate(text);
            expect(result.status).toBe(2);
            expect(result.stderr).toContain("INVALID_CASE");
            expect(result.stderr).toContain(problem);
        }
    });

    test("rejects an unreadable path instead of treating it as no case", () => {
        const missing = Bun.spawnSync(["bun", CLI, join(tmpdir(), "no-such-parax-case.md")], {
            stdout: "pipe", stderr: "pipe",
        });
        expect(missing.exitCode).toBe(2);
        expect(missing.stderr.toString()).toContain("UNREADABLE_CASE");
    });

    testUnreadableFile("rejects an existing case file without read permission", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-case-unreadable-"));
        const file = join(dir, "feature-plan-case.md");
        try {
            writeFileSync(file, VALID);
            chmodSync(file, 0o000);
            expect(() => readFileSync(file, "utf8")).toThrow();
            const result = Bun.spawnSync(["bun", CLI, file], {stdout: "pipe", stderr: "pipe"});
            expect(result.exitCode).toBe(2);
            expect(result.stderr.toString()).toContain("UNREADABLE_CASE");
        } finally {
            if (existsSync(file)) chmodSync(file, 0o600);
            rmSync(dir, {recursive: true, force: true});
        }
    });
});

describe("the producer and consumers use the same case validator", () => {
    test("plan-case validates the final artifact after the adversarial record and before completion", () => {
        const text = readFileSync(join(ROOT, "skills", "plan-case", "SKILL.md"), "utf8");
        const finalAppend = text.indexOf("Record the adversarial outcome in the file");
        const validation = text.indexOf("parax-case-validate.ts", finalAppend);
        const completionGate = text.indexOf("## Step 4.5 — Completion Gate");
        expect(finalAppend).toBeGreaterThan(-1);
        expect(validation).toBeGreaterThan(finalAppend);
        expect(completionGate).toBeGreaterThan(validation);
        expect(text.slice(validation, completionGate)).toContain("INVALID_CASE");
    });

    for (const skill of ["implement", "review"] as const) {
        test(`${skill} stops on INVALID_CASE instead of accepting a damaged artifact`, () => {
            const text = readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
            expect(text).toContain("parax-case-validate.ts");
            if (skill === "implement") {
                expect(text).toMatch(/if \[ -f "\$CASE" \]; then\s+\n?\s*bun \$\{PARAX_ROOT\}\/bin\/parax-case-validate\.ts "\$CASE" \|\| exit \$\?/);
            }
            expect(text).toContain("INVALID_CASE");
            expect(text).toMatch(/re-run `?\/plan-case`?/);
            expect(text).toMatch(/STOP|BLOCKED/);
        });
    }

    test("ship keeps case validation out of its completion inputs", () => {
        const text = readFileSync(join(ROOT, "skills", "ship", "SKILL.md"), "utf8");
        expect(text).toContain("the case file is the review phase's acceptance bar, not a ship completion");
        expect(text).not.toContain("parax-case-validate.ts");
    });
});
