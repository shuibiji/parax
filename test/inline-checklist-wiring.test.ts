/**
 * @fileoverview 内联那一遍的共用清单接线:review 与 ship 都必须读同一份
 * skills/review/checklist.md,读不到就停,且指针要解析到磁盘上真实存在的文件。
 *
 * 挡的是两类静默失效:①指针写歪(路径拼错/被改名),两个消费方照样"读清单"但读到空气;
 * ②指针指向一个不含类目与分级的文件——那样"先查关键类、再查次要类"这条指令没有依据,
 * 代理只能自己编分级。第二类曾经真实存在过,所以这里连被指向文件的小节名一起验。
 *
 * 只验静态接线,不验运行时行为。
 */
import {describe, test, expect} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const SHARED = "skills/review/checklist.md";

/** 内联那一遍的两个消费方:渲染产物路径 + 该文件里"读不到就停"的判据。 */
const CONSUMERS = [
    {name: "review", file: "skills/review/SKILL.md"},
    {name: "ship", file: "skills/ship/sections/pre-merge-review.md"},
];

function read(rel: string): string {
    return readFileSync(join(ROOT, rel), "utf8");
}

describe("内联清单接线", () => {
    test("共用清单存在,且带两遍的小节名与 Fix-First 判据", () => {
        expect(existsSync(join(ROOT, SHARED))).toBe(true);
        const body = read(SHARED);
        // 两个消费方都按这两个字面小节名下令,改名即断链。
        expect(body).toContain("### Pass 1 — CRITICAL");
        expect(body).toContain("### Pass 2 — INFORMATIONAL");
        // 两个消费方的分类步骤都回指这一节。
        expect(body).toContain("## Fix-First Heuristic");
    });

    test("review 与 ship 都指向这一份,且指针解析到真实文件", () => {
        for (const {name, file} of CONSUMERS) {
            const body = read(file);
            const hits = [...body.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/(skills\/review\/checklist\.md)/g)];
            expect(hits.length, `${name} 未指向共用清单`).toBeGreaterThan(0);
            for (const h of hits) {
                expect(existsSync(join(ROOT, h[1]!)), `${name} 的指针指向不存在的文件: ${h[1]}`).toBe(true);
            }
        }
    });

    test("两个消费方都写明读不到就停", () => {
        for (const {name, file} of CONSUMERS) {
            const body = read(file);
            const idx = body.indexOf(SHARED);
            expect(idx, `${name} 未指向共用清单`).toBeGreaterThan(-1);
            // 指针之后的一小段里必须出现硬停;没有它,不能派子代理的宿主会完全没有清单覆盖。
            const after = body.slice(idx, idx + 400);
            expect(/STOP/.test(after), `${name} 指针附近没有 STOP`).toBe(true);
        }
    });

    test("implement 不读它:它是评审期的一遍,不是写码期的标准", () => {
        expect(read("skills/implement/SKILL.md")).not.toContain(SHARED);
    });
});
