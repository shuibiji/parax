/**
 * @fileoverview 验证 CASE 正文文件的命令行校验结果与错误诊断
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
 * @param text 写入待校验文件的 CASE 正文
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
            ["### S1: partial\nGiven x\nWhen y\n", "INVALID_CASE ### S1: partial: Missing Then"],
            ["", "INVALID_CASE: No `### S<n>:` scenario blocks found"],
            ["# only a title\n", "INVALID_CASE: No `### S<n>:` scenario blocks found"],
            ["## Group\n\n" + VALID, "INVALID_CASE: Unexpected `##` group; the case contract requires a flat sequence: ## Group"],
        ] as const) {
            const result = validate(text);
            expect(result.status).toBe(2);
            expect(result.stderr.trimEnd().split("\n")).toContain(problem);
        }
    });

    test("rejects noncanonical scenario identities and repeated phases", () => {
        for (const [body, problem] of [
            ["### Saved value\nGiven x\nWhen y\nThen z\n", "INVALID_CASE ### Saved value: Scenario heading must use `### S<n>: <title>`"],
            ["introductory prose\n\n" + VALID, "INVALID_CASE: CASE body must start with the first scenario block"],
            [VALID + "\n### S3: Skips an identity\nGiven x\nWhen y\nThen z\n", "INVALID_CASE ### S3: Skips an identity: Scenario IDs must be contiguous from S1; expected S2"],
            ["### S1: Repeats setup\nGiven x\nGiven y\nWhen z\nThen done\n", "INVALID_CASE ### S1: Repeats setup: Given appears more than once"],
            ["### S1: Repeats action\nGiven x\nWhen y\nWhen z\nThen done\n", "INVALID_CASE ### S1: Repeats action: When appears more than once"],
            ["### S1: Repeats outcome\nGiven x\nWhen y\nThen z\nThen done\n", "INVALID_CASE ### S1: Repeats outcome: Then appears more than once"],
        ] as const) {
            const result = validate(body);
            expect(result.status, body).toBe(2);
            expect(result.stderr.trimEnd()).toBe(problem);
        }
    });

    test.each(["- ", "* ", "+ ", "1. ", "12) "])("ignores steps inside a fence opened with %s", (prefix) => {
        const indent = " ".repeat(prefix.length);
        const example = [prefix + "```gherkin", indent + "Then example", indent + "```"].join("\n");
        const missing = validate(VALID.replace(/^Then .+$/m, example));
        expect(missing.status).toBe(2);
        expect(missing.stderr.trim()).toBe("INVALID_CASE ### S1: Returns the saved value: Missing Then");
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
        const missing = validate(VALID.replace(/^Then .+$/m, example));
        expect(missing.status).toBe(2);
        expect(missing.stderr.trim()).toBe("INVALID_CASE ### S1: Returns the saved value: Missing Then");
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
