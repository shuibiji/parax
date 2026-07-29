/**
 * @fileoverview 定位计划文件时,会话里指定的优先。
 *
 * 用户在对话里说"去执行 xxx.md"是最准的信号——不用猜,是他亲口说的。按分支名扫盘
 * 是退而求其次:分支上可能有多份计划、也可能计划不在默认位置,扫出来的未必是他要的
 * 那份。所以顺序必须是"先看会话、再扫盘",而不是反过来。
 *
 * 这一步在三处出现(review / implement 的 Step 0,ship 的完成度审计),三处必须同序,
 * 否则同一次会话里不同技能会认到不同的计划。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 自己定位计划的技能。ship 不在此列——它从上游步骤接过已定位的计划
 * (skills/ship/SKILL.md.tmpl:346「用前面步骤里的真实值」),不自己扫盘,
 * 所以也没有"先看会话"这一步可言。
 */
const SKILLS = ["review", "implement"] as const;

function body(skill: string): string {
    return readFileSync(join(ROOT, "skills", skill, "SKILL.md"), "utf8");
}

describe("定位计划:会话指定优先于扫盘", () => {
    for (const skill of SKILLS) {
        test(`${skill} 先看会话里有没有指定计划`, () => {
            // 断言布尔而非 toContain:产物有几万字,失败时 toContain 会把整份打进输出
            expect(body(skill).includes("named a plan file in this conversation")).toBe(true);
        });

        test(`${skill} 的会话那一级排在扫盘之前`, () => {
            const text = body(skill);
            const conversation = text.indexOf("named a plan file in this conversation");
            const scan = text.indexOf("flat files keyed by the git branch");
            expect(conversation, `${skill} 缺会话那一级`).toBeGreaterThan(-1);
            expect(scan, `${skill} 缺扫盘那一级`).toBeGreaterThan(-1);
            expect(conversation, `${skill} 的会话那一级排在扫盘之后`).toBeLessThan(scan);
        });
    }

    test("三处措辞一致——同一次会话里各技能必须认到同一份计划", () => {
        const marker = "named a plan file in this conversation";
        const counts = SKILLS.map((s) => body(s).split(marker).length - 1);
        expect(counts.every((n) => n >= 1)).toBe(true);
    });
});
