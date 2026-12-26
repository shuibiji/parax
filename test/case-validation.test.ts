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

describe("plan-case-review production shape validator", () => {
    test("accepts a complete flat Given/When/Then body", () => {
        const result = validate(VALID);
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

    test.each(["- ", "* ", "+ ", "1. ", "12) "])("ignores steps inside a fence opened with %s", (prefix) => {
        const indent = " ".repeat(prefix.length);
        const example = [prefix + "```gherkin", indent + "Then example", indent + "```"].join("\n");
        expect(validate(VALID.replace(/^Then .+$/m, example)).stderr).toContain("Missing Then");
        expect(validate(VALID.replace("When the value", `${example}\nWhen the value`)).status).toBe(0);
    });

    test.each([
        ["```text", "Markdown fence"],
        ["- ~~~\n~~~", "Markdown fence"],
        ['"""json', "doc string"],
    ])("rejects an unclosed example after a valid scenario: %s", (open, kind) => {
        const result = validate(`${VALID}${open}\n### S2: Incomplete\nGiven x\n`);
        expect(result.status).toBe(2);
        expect(result.stderr.trim()).toBe(`INVALID_CASE: Unclosed ${kind}`);
    });

    test.each(['"""json', '""" json', '"""text/plain; charset="utf-8"'])("ignores doc strings opened by %s until a bare delimiter", (open) => {
        const example = [open, '"""text', "### S9: Example", "Then example", '"""'].join("\n");
        const result = validate(VALID.replace("When the value", `${example}\n"""inline"""\nWhen the value`));
        expect(result.status, result.stderr).toBe(0);
        expect(validate(VALID.replace(/^Then .+$/m, example)).stderr).toContain("Missing Then");
    });

    test.each(["###\tS2: Next", "###"])("keeps steps after %s out of the preceding scenario", (heading) => {
        const result = validate(VALID.replace("Then the saved value", `${heading}\nThen the saved value`));
        expect(result.status).toBe(2);
        expect(result.stderr).toContain("INVALID_CASE ### S1: Returns the saved value: Missing Then");
        expect(result.stderr).toContain("Scenario heading must use");
    });

    test("reports usage for an invalid argument count", () => {
        for (const args of [[], ["a", "b"]]) {
            const result = Bun.spawnSync(["bun", CLI, ...args]);
            expect(result.exitCode).toBe(2);
            expect(result.stderr.toString().trim()).toBe("usage: parax-case-validate.ts <plan-or-case-body.md>");
        }
    });

    test("rejects an unreadable path instead of treating it as no case", () => {
        const dir = mkdtempSync(join(tmpdir(), "parax-case-missing-"));
        try {
            const missing = Bun.spawnSync(["bun", CLI, join(dir, "no-such-case-body.md")], {
                stdout: "pipe", stderr: "pipe",
            });
            expect(missing.exitCode).toBe(2);
            expect(missing.stderr.toString()).toContain("UNREADABLE_CASE");
        } finally {
            rmSync(dir, {recursive: true, force: true});
        }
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
