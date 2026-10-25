/**
 * @fileoverview 验证各 Skill 的下一步推荐组成完整且无捷径的交付链
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const SKILLS = join(ROOT, "skills");

// 盘上可供推荐的真实 Skill 名称
const ALL_SKILLS: readonly string[] = readdirSync(SKILLS, {withFileTypes: true})
    .filter((entry) => entry.isDirectory() && existsSync(join(SKILLS, entry.name, "SKILL.md")))
    .map((entry) => entry.name)
    .sort();

// 主链和独立评审返回主链的推荐关系
const EXPECTED: ReadonlyArray<readonly [from: string, to: readonly string[]]> = [
    ["plan", ["autoplan"]],
    ["autoplan", ["plan-case-review"]],
    ["plan-case-review", ["implement"]],
    ["implement", ["review"]],
    ["review", ["ship"]],
    ["plan-review", ["autoplan", "plan-eng-review"]],
    ["plan-eng-review", ["autoplan", "plan-case-review"]],
    ["codex", ["review"]],
];

/**
 * 读取指定 Skill 的下一步推荐
 * @param skill Skill 名称
 * @returns 推荐的真实 Skill 名称
 */
function recommends(skill: string): string[] {
    const path = join(SKILLS, skill, "SKILL.md");
    if (!existsSync(path)) {
        return [];
    }
    const body = readFileSync(path, "utf8");
    const at = body.indexOf("\n## Next Steps");
    if (at < 0) {
        return [];
    }
    const rest = body.slice(at + 1);
    const ends = ["\n## ", "\n_Capture learnings_", "\n_Prior learnings_"]
        .map((marker) => rest.indexOf(marker, 1))
        .filter((index) => index > 0);
    const section = ends.length > 0 ? rest.slice(0, Math.min(...ends)) : rest;
    const hits = new Set<string>();
    for (const match of section.matchAll(/\/(?:parax:)?([a-z][a-z-]*)/g)) {
        const name = match[1]!;
        if (ALL_SKILLS.includes(name) && name !== skill) {
            hits.add(name);
        }
    }
    return [...hits].sort();
}

/**
 * 判断指定 Skill 是否提供下一步章节
 * @param skill Skill 名称
 * @returns 是否包含下一步章节
 */
function hasNextSteps(skill: string): boolean {
    const path = join(SKILLS, skill, "SKILL.md");
    return existsSync(path) && readFileSync(path, "utf8").includes("\n## Next Steps");
}

describe("next-step recommendation chain", () => {
    for (const [from, to] of EXPECTED) {
        test(`${from} recommends ${to.join(" / ")}`, () => {
            expect(hasNextSteps(from), `${from} has no ## Next Steps section`).toBe(true);
            const actual = recommends(from);
            for (const target of to) {
                expect(
                    actual,
                    `${from} does not recommend ${target}; actual: [${actual.join(", ")}]`,
                ).toContain(target);
            }
        });
    }

    test("contains no unregistered recommendation shortcuts", () => {
        const extra: string[] = [];
        for (const [from, to] of EXPECTED) {
            for (const actual of recommends(from)) {
                if (!to.includes(actual)) {
                    extra.push(`${from} → ${actual}`);
                }
            }
        }
        expect(
            extra,
            `Prose contains unregistered recommendations:\n  ${extra.join("\n  ")}`,
        ).toEqual([]);
    });

    test("keeps every adjacent stage of the main chain connected", () => {
        const main = ["plan", "autoplan", "plan-case-review", "implement", "review", "ship"];
        for (let index = 0; index < main.length - 1; index += 1) {
            const from = main[index]!;
            const next = main[index + 1]!;
            expect(recommends(from), `Main chain breaks at ${from} → ${next}`).toContain(next);
        }
    });
});

describe("Ship chain endpoint", () => {
    test("has no Next Steps section because delivery ends the chain", () => {
        const body = readFileSync(join(SKILLS, "ship", "SKILL.md"), "utf8");
        expect(body, "Ship endpoint wording is missing")
            .toContain("next thing they see is the review + PR URL");
        expect(
            hasNextSteps("ship"),
            "Ship unexpectedly contains a Next Steps section",
        ).toBe(false);
    });
});
