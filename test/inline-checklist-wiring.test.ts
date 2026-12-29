/**
 * @fileoverview 验证 Review 与 Ship 共用内联评审清单
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const SHARED = "skills/review/checklist.md";

// 内联清单的两个消费方
const CONSUMERS = [
    {name: "review", file: "skills/review/SKILL.md"},
    {name: "ship", file: "skills/ship/sections/pre-merge-review.md"},
];

/**
 * 读取仓库内的文本文件
 * @param relativePath 仓库内相对路径
 * @returns 文件正文
 */
function read(relativePath: string): string {
    return readFileSync(join(ROOT, relativePath), "utf8");
}

describe("inline checklist wiring", () => {
    test("shared checklist contains both passes and the Fix-First heuristic", () => {
        const body = read(SHARED);
        expect(body).toContain("### Pass 1 — CRITICAL");
        expect(body).toContain("### Pass 2 — INFORMATIONAL");
        expect(body).toContain("## Fix-First Heuristic");
    });

    test("every inline checklist call uses the shared path and stops on read failure", () => {
        for (const {name, file} of CONSUMERS) {
            const calls = read(file).split("\n\n").filter((part) => part.includes("checklist.md"));
            expect(calls.length, name).toBeGreaterThan(0);
            for (const call of calls) {
                expect(call, name).toContain(`\${PARAX_ROOT}/${SHARED}`);
                expect(call, name).toMatch(/(?:If unreadable|If the file cannot be read),[^.]*\bstop\b/i);
            }
        }
    });

    test("implement does not read the review-only inline checklist", () => {
        expect(read("skills/implement/SKILL.md")).not.toContain(SHARED);
    });
});
