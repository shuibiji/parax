/**
 * @fileoverview 验证 Review 与 Ship 使用一致的测试框架探测规则
 */
import {describe, expect, test} from "bun:test";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const SOURCES = [
    "skills/review/sections/quality-checks.md",
    "skills/ship/sections/pre-merge-review.md",
] as const;

/**
 * 提取产物中的测试框架探测命令
 * @param relativePath 产物相对路径
 * @returns 探测命令正文
 */
function detector(relativePath: string): string {
    const text = readFileSync(join(ROOT, relativePath), "utf8");
    const from = text.indexOf('TEST_FW=""');
    if (from < 0) {
        throw new Error(`${relativePath} has no TEST_FW detector`);
    }
    const echoAt = text.indexOf('echo "TEST_FW', from);
    if (echoAt < 0) {
        throw new Error(`${relativePath} detector does not print TEST_FW`);
    }
    const end = text.indexOf("\n", echoAt);
    return text.slice(from, end);
}

/**
 * 在临时目录中执行测试框架探测
 * @param files 文件名或带正文的文件描述
 * @returns TEST_FW 输出值
 */
function detectIn(files: string[]): string {
    const directory = mkdtempSync(join(tmpdir(), "parax-testfw-"));
    try {
        for (const file of files) {
            const separator = file.indexOf(":");
            const [name, body] = separator > 0
                ? [file.slice(0, separator), file.slice(separator + 1)]
                : [file, "\n"];
            writeFileSync(join(directory, name), body);
        }
        const result = Bun.spawnSync(["bash", "-c", detector(SOURCES[0])], {
            cwd: directory,
            stdout: "pipe",
            stderr: "pipe",
        });
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        const output = new TextDecoder().decode(result.stdout).trim();
        const match = /TEST_FW:\s*(.*)$/.exec(output);
        return match ? match[1]!.trim() : `<missing TEST_FW output: ${output}>`;
    } finally {
        rmSync(directory, {recursive: true, force: true});
    }
}

describe("test framework detection", () => {
    test("keeps Review and Ship detector logic byte-identical", () => {
        const [review, ship] = SOURCES.map(detector);
        expect(ship, `${SOURCES[0]} and ${SOURCES[1]} TEST_FW detectors diverged`)
            .toBe(review!);
    });

    test("detects Bun from the actual test command, not a package-manager lock", () => {
        expect(detectIn(["bun.lock"]), "a lock alone is not a test runner").not.toContain("bun");
        expect(detectIn(["bun.lockb"]), "a lock alone is not a test runner").not.toContain("bun");
        expect(
            detectIn([`package.json:{"scripts":{"test":"bun test"}}`]),
            "package.json bun test script was not detected",
        ).toContain("bun");
    });

    test("detects Bun in realistic package scripts", () => {
        for (const script of [
            "bun test",
            "bun run skill:check && bun test test/",
            "node --test && bun test",
            "vitest run && bun test",
            "npm ci && bun test",
        ]) {
            expect(
                detectIn([`package.json:{"scripts":{"test":${JSON.stringify(script)}}}`]),
                `Bun was not detected in script: ${script}`,
            ).toContain("bun");
        }
    });

    test("continues to detect the five existing frameworks", () => {
        for (const [file, expected] of [
            ["jest.config.js", "jest"],
            ["vitest.config.ts", "vitest"],
            [".rspec", "rspec"],
            ["pytest.ini", "pytest"],
            ["go.mod", "go-test"],
        ] as const) {
            expect(detectIn([file]), `${file} did not resolve to ${expected}`)
                .toContain(expected);
        }
    });

    test("returns unknown for an empty directory", () => {
        expect(detectIn([]), "Empty directory resolved to a framework").toBe("unknown");
    });

    test("passes the detected framework into worker prompts", () => {
        for (const relativePath of SOURCES) {
            const text = readFileSync(join(ROOT, relativePath), "utf8");
            expect(text, `${relativePath} does not instruct passing TEST_FW`)
                .toMatch(/Pass STACK, TEST_FW[^\n]*into each subagent/);
            expect(text, `${relativePath} worker prompt has no TEST_FW interpolation`)
                .toMatch(/Test framework: \{TEST_FW\}/);
            expect(text, `${relativePath} test_stub step does not use TEST_FW`)
                .toMatch(/test_stub[\s\S]{0,120}TEST_FW/);
        }
    });
});
