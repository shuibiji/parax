/**
 * @fileoverview 验证 Review 与 Ship 共用内联评审清单
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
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
        expect(existsSync(join(ROOT, SHARED))).toBe(true);
        const body = read(SHARED);
        expect(body).toContain("### Pass 1 — CRITICAL");
        expect(body).toContain("### Pass 2 — INFORMATIONAL");
        expect(body).toContain("## Fix-First Heuristic");
    });

    test("review and ship point to the same existing checklist", () => {
        for (const {name, file} of CONSUMERS) {
            const body = read(file);
            const hits = [...body.matchAll(/\$\{PARAX_ROOT\}\/(skills\/review\/checklist\.md)/g)];
            expect(hits.length, `${name} does not point to the shared checklist`)
                .toBeGreaterThan(0);
            for (const hit of hits) {
                expect(
                    existsSync(join(ROOT, hit[1]!)),
                    `${name} points to a missing file: ${hit[1]}`,
                ).toBe(true);
            }
        }
    });

    test("both consumers stop when the checklist cannot be read", () => {
        for (const {name, file} of CONSUMERS) {
            const body = read(file);
            const index = body.indexOf(SHARED);
            expect(index, `${name} does not point to the shared checklist`).toBeGreaterThan(-1);
            const after = body.slice(index, index + 400);
            expect(/(?:If unreadable|If the file cannot be read),[^.]*\bstop\b/i.test(after), `${name} does not stop on a checklist read failure`)
                .toBe(true);
        }
    });

    test("implement does not read the review-only inline checklist", () => {
        expect(read("skills/implement/SKILL.md")).not.toContain(SHARED);
    });
});
