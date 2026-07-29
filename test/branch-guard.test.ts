/**
 * @fileoverview 分支闸必须独立于"定位计划",而且排在它前面。
 *
 * 分支闸是两道:没检出分支(detached HEAD)、站在基线分支上。它们跟"去哪找计划"
 * 是两件事,历史上却写在同一段 bash 里——那段一旦被跳过,闸也跟着没了。
 *
 * "会话里指定了计划就用那个路径,否则才扫盘"这条规则把这个绑定暴露了出来:
 * 用户指定计划时整段扫盘不跑,于是站在基线分支上也能开审。产物自己写明这道闸
 * 是独立的,下游的 diff 闸挡不住这种情况(skills/review/SKILL.md 的 base-branch 条目)。
 *
 * 上游把它拆成两步:先 Step 1 检查分支(在基线上就停),再往后才找计划文件。
 * 这里钉死同一个形状——分支闸先出现,且不在"定位计划"那一段里面。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/**
 * 分支闸的判据。锚在"这一条会让你停下"的那句上,不用裸词——
 * "on the base branch" 在解释性段落里也出现,拿它当锚会命中说明文字而不是闸本身。
 * 两处的停法不同(一个是无事可审、一个是先开分支),所以各写各的。
 */
const SITES = [
    {
        name: "review",
        file: "skills/review/SKILL.md",
        guards: [
            "- DETACHED_HEAD (no branch checked out) → STOP.",
            '→ STOP: "Nothing to review — you\'re on the base branch."',
        ],
    },
    {
        name: "implement",
        file: "skills/implement/SKILL.md",
        guards: [
            "- DETACHED_HEAD (no branch checked out) → STOP.",
            '→ STOP: "You\'re on the base branch — create a feature branch first."',
        ],
    },
] as const;

function body(rel: string): string {
    return readFileSync(join(ROOT, rel), "utf8");
}

/** "定位计划"那一段的起点。 */
function locateStart(text: string): number {
    return text.indexOf("**Locate the plan");
}

describe("分支闸独立于定位计划", () => {
    for (const site of SITES) {
        for (const guard of site.guards) {
            test(`${site.name}:「${guard}」这道闸排在定位计划之前`, () => {
                const text = body(site.file);
                const guardAt = text.indexOf(guard);
                const locateAt = locateStart(text);
                expect(guardAt, `${site.name} 找不到「${guard}」`).toBeGreaterThan(-1);
                expect(locateAt, `${site.name} 找不到定位计划那一段`).toBeGreaterThan(-1);
                expect(guardAt, `${site.name} 的「${guard}」排在定位计划之后`).toBeLessThan(locateAt);
            });
        }

        test(`${site.name}:分支闸不在"否则才扫盘"的分支里`, () => {
            // 闸若落在 Otherwise 之后,用户指定计划时整段不跑,闸跟着失效。
            const text = body(site.file);
            const otherwise = text.indexOf("Otherwise scan");
            for (const guard of site.guards) {
                const guardAt = text.indexOf(guard);
                expect(guardAt, `${site.name} 的「${guard}」落在了 Otherwise 分支里`).toBeLessThan(otherwise);
            }
        });
    }
});
