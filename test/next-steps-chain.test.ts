/**
 * @fileoverview 推荐链：每个技能跑完推荐下一个，这条链不许断、不许改道。
 *
 * ## 这条链此前零守卫
 *
 * 全项目唯一提到 `## Next Steps` 的测试，讲的是「内联跑 /plan 时要**跳过**它」
 * （`resolver-sections-contract.test.ts:126`）。**没有一条在守链本身。**
 *
 * 于是把 `plan` 的下一步改成直接指 `/implement`（跳过两道评审），或者把
 * `review → ship` 改成 `review → plan`，都不会有任何东西拦 ——
 * 产物照样构建、测试照样全绿，只是用户被带去了错的地方。
 *
 * ## 跟串联付费用例的分工
 *
 * `skill-e2e-pipeline-chain.test.ts` 花钱验「上一段的产出下一段真的读得到」，
 * 但它每一段都是**测试明着指定**跑哪个技能（还写了 STOP 别去跑下一个）——
 * 推荐这一环它一个字都没验。这份免费，只验「散文推荐的是不是对的那个」。
 *
 * ## 判据是双向的
 *
 * 只查一个方向不够：登记表里有而散文没有 → 链断了；散文有而表里没有 →
 * 有人偷偷加了一条捷径。两种都要红。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");
const SKILLS = join(ROOT, "skills");

/** 盘上所有技能名 —— 用它把散文里的 `/workflow`、`/to` 这类普通词滤掉。 */
const ALL_SKILLS: readonly string[] = readdirSync(SKILLS, {withFileTypes: true})
    .filter((e) => e.isDirectory() && existsSync(join(SKILLS, e.name, "SKILL.md")))
    .map((e) => e.name)
    .sort();

/**
 * 主链应有的推荐关系。**这是流水线的形状，改它要有意为之。**
 *
 * 支线（plan-review / plan-eng-review / codex）也登记 —— 它们是从子评审
 * 回到主链的入口，断了用户就卡在评审阶段出不来。
 */
const EXPECTED: ReadonlyArray<readonly [from: string, to: readonly string[]]> = [
    ["plan", ["autoplan"]],
    // autoplan 明写两条路：写用例（推荐）或直接开建。标了哪个是推荐，
    // 所以 implement 不是偷偷加的捷径，是有意提供的选择。
    ["autoplan", ["plan-case", "implement"]],
    ["plan-case", ["implement"]],
    ["implement", ["review"]],
    ["review", ["ship"]],
    // 子评审各自的回流入口
    ["plan-review", ["autoplan", "plan-eng-review"]],
    ["plan-eng-review", ["autoplan", "plan-case"]],
    ["codex", ["review"]],
];

/** 取一个技能 `## Next Steps` 段里推荐到的技能名（滤掉非技能的普通词）。 */
function recommends(skill: string): string[] {
    const p = join(SKILLS, skill, "SKILL.md");
    if (!existsSync(p)) { return []; }
    const body = readFileSync(p, "utf8");
    const at = body.indexOf("\n## Next Steps");
    if (at < 0) { return []; }
    const rest = body.slice(at + 1);
    /*
     * 段尾有两种：下一个 `## ` 标题，或紧跟其后的 `_Capture learnings_` 块 ——
     * 后者**不是 `## ` 标题**，只按标题切会跑过头，把那块里提到的
     * 「/learn 的清理会检查…」误当成一条推荐。（第一版就是这么错的。）
     */
    const ends = ["\n## ", "\n_Capture learnings_", "\n_Prior learnings_"]
        .map((m) => rest.indexOf(m, 1)).filter((i) => i > 0);
    const section = ends.length ? rest.slice(0, Math.min(...ends)) : rest;
    const hits = new Set<string>();
    for (const m of section.matchAll(/\/(?:parax:)?([a-z][a-z-]*)/g)) {
        const name = m[1]!;
        if (ALL_SKILLS.includes(name) && name !== skill) { hits.add(name); }
    }
    return [...hits].sort();
}

function hasNextSteps(skill: string): boolean {
    const p = join(SKILLS, skill, "SKILL.md");
    return existsSync(p) && readFileSync(p, "utf8").includes("\n## Next Steps");
}

describe("★ 推荐链：登记表 ↔ 散文，双向对账", () => {
    for (const [from, to] of EXPECTED) {
        test(`★ ${from} 推荐 ${to.join(" / ")}`, () => {
            expect(hasNextSteps(from), `${from} 连 ## Next Steps 段都没有 —— 链在这里断了`)
                .toBe(true);
            const actual = recommends(from);
            for (const t of to) {
                expect(actual, `${from} 的下一步里没有 ${t}，实际推荐的是 [${actual.join(", ")}]`)
                    .toContain(t);
            }
        });
    }

    test("★ 没有偷偷加的捷径 —— 散文推荐的必须都在登记表里", () => {
        // 只查「表里的在不在散文里」不够：那样把 plan 的下一步**加**一条
        // 直指 implement（跳过两道评审）也能过。
        const extra: string[] = [];
        for (const [from, to] of EXPECTED) {
            for (const got of recommends(from)) {
                if (!to.includes(got)) { extra.push(`${from} → ${got}`); }
            }
        }
        expect(
            extra,
            `散文里有登记表没有的推荐:\n  ${extra.join("\n  ")}\n` +
            "要么是有意改了流水线形状（那就来改 EXPECTED），要么是有人加了条跳过评审的捷径",
        ).toEqual([]);
    });

    test("★ 主链首尾相连，中间不许断", () => {
        // 逐跳走一遍 plan → … → ship。任一跳断了，这条就红。
        const main = ["plan", "autoplan", "plan-case", "implement", "review", "ship"];
        for (let i = 0; i < main.length - 1; i += 1) {
            const from = main[i]!;
            const next = main[i + 1]!;
            expect(recommends(from), `主链在 ${from} → ${next} 这一跳断了`).toContain(next);
        }
    });
});

describe("★ 链尾：ship 之后要告诉用户下一步", () => {
    /*
     * 2026-08-06 实测：ship 是主链上**唯一没有 `## Next Steps` 段**的阶段。
     * 其余每个流水线阶段都有。跑完 ship 用户被留在原地 ——
     * 一整圈跑完了，没人告诉他"下一个需求回到 /plan"。
     *
     * 这一条目前是**已知欠账**，不是回归守卫：先钉住"它确实没有"，
     * 补上之后把这条翻过来（改成断言它有），别让欠账悄悄留着。
     */
    test("★ 已知欠账：ship 没有 Next Steps 段（补上后请把这条翻过来）", () => {
        expect(
            hasNextSteps("ship"),
            "ship 现在有 Next Steps 段了 —— 好事。把这条测试改成断言它推荐 plan/learn，" +
            "并从欠账里划掉。",
        ).toBe(false);
    });
});
