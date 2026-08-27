/**
 * @fileoverview 验证 Ship 子任务的写入权限声明互不冲突
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 读取仓库内的测试产物
 * @param relativePath 仓库相对路径
 * @returns 文件正文
 */
const read = (relativePath: string): string =>
    readFileSync(join(ROOT, relativePath), "utf8");

// 禁止提交且仅报告的权限措辞
const FORBIDS_COMMIT = /Do not commit[^.\n]*\breport only\b|never commit/i;
// 要求提交测试的执行指令
const ORDERS_COMMIT = /\bcommit as `?test:|\bCommit as `?test:/;

describe("Ship worker write permissions", () => {
    test("test coverage worker does not combine test commits with report-only wording", () => {
        const text = read("skills/ship/sections/test-coverage.md");
        expect(ORDERS_COMMIT.test(text), "Test commit instruction is missing")
            .toBe(true);
        expect(
            FORBIDS_COMMIT.test(text),
            "The prompt combines report-only and test commit instructions",
        ).toBe(false);
    });

    test("test coverage worker names its writable and forbidden paths", () => {
        const text = read("skills/ship/sections/test-coverage.md");
        expect(text, "Test-only write permission is missing")
            .toMatch(/create and commit test files only/i);
        expect(text, "Push prohibition is missing").toMatch(/[Nn]ever push/);
        expect(text, "Non-test edit prohibition is missing")
            .toMatch(/never edit non-test files/i);
    });

    test("plan completion worker remains report-only", () => {
        const text = read("skills/ship/sections/plan-completion.md");
        expect(FORBIDS_COMMIT.test(text), "Report-only restriction is missing").toBe(true);
        expect(ORDERS_COMMIT.test(text), "Read-only worker contains a commit instruction")
            .toBe(false);
    });

    test("template preserves the generated permission contract", () => {
        const template = read("skills/ship/sections/test-coverage.md.tmpl");
        expect(template, "Template lacks the test-only permission")
            .toMatch(/create and commit test files only/i);
        expect(FORBIDS_COMMIT.test(template), "Template still contains report-only wording")
            .toBe(false);
    });
});
