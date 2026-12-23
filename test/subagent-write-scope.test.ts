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

describe("Ship worker write permissions", () => {
    for (const suffix of [".md", ".md.tmpl"]) {
        test(`coverage worker may write tests; only the parent commits (${suffix})`, () => {
            const text = read(`skills/ship/sections/test-coverage${suffix}`);
            expect(text).toContain("Write authorized tests only; never commit, edit production, push or create a PR. The parent owns named commits.");
            expect(text).not.toMatch(/report only|create and commit test files|\bcommit as `?test:/i);
            expect(text).toContain("Match each `tests_added` path to its passing result before including it in the parent’s commit.");
            expect(text).toContain("Group tests with any pending implementation they require in Step 15");
        });
    }

    test("plan completion worker remains report-only", () => {
        const text = read("skills/ship/sections/plan-completion.md");
        expect(text).toContain("Do not commit, push, or edit anything — report only.");
        expect(text).not.toMatch(/write authorized tests|\bcommit as `?test:/i);
    });
});
