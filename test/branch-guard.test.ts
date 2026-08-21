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

/** 共享的项目计划选择段从这里开始。 */
function locateStart(text: string): number {
    return text.indexOf("**Select the exact project plan");
}

describe("每个代码块自给自足", () => {
    // 拆成两步之后,分支名在第一块里取。但每个 bash 块是独立进程,第二块拿不到
    // 上一块的变量:branch_safe 会算成空串,glob 变成 *--plan-*.md,什么都扫不到,
    // 而且不报错——安静地当作"没有计划",review 误进单独模式、implement 误判无计划。
    for (const site of SITES) {
        test(`${site.name}:用到 $branch 的每个代码块都自己取过分支名`, () => {
            const text = body(site.file);
            const blocks = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]!);
            // 只看**代码行**用没用 $branch。注释里提它是在解释"变量跨不了块",
            // 那正是这条守卫存在的理由 —— 把解释当成违规,守卫就把自己的说明书咬了。
            const codeOf = (b: string): string =>
                b.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
            const users = blocks.filter((b) => codeOf(b).includes("$branch"));
            expect(users.length, `${site.name} 没有代码块用到 $branch`).toBeGreaterThan(0);
            for (const block of users) {
                expect(
                    codeOf(block).includes("branch=$(git branch --show-current)"),
                    `${site.name} 有代码块用 $branch 却没自己取:\n${block.slice(0, 200)}`,
                ).toBe(true);
            }
        });
    }
});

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
            const otherwise = text.indexOf("Otherwise run the shared project locator");
            expect(otherwise, `${site.name} 找不到共享项目 locator 入口`).toBeGreaterThan(-1);
            for (const guard of site.guards) {
                const guardAt = text.indexOf(guard);
                // 先断存在:闸整个消失时 indexOf 返回 -1,而 -1 < 任何正数都成立,
                // 只比大小的话这条会把"找不到"当成"位置很靠前"放行。
                expect(guardAt, `${site.name} 找不到「${guard}」`).toBeGreaterThan(-1);
                expect(guardAt, `${site.name} 的「${guard}」落在了 Otherwise 分支里`).toBeLessThan(otherwise);
            }
        });

        test(`${site.name}:分支闸前面没有任何条件把它包住`, () => {
            // 只断"排在 Otherwise 之前"挡不住这种改法:在分支检查步之前加一句
            // "仅当用户未指定计划时才执行以下检查",闸的位置没动,却被条件包住了。
            // 所以还要求这一步自称"永远跑"。
            const text = body(site.file);
            const step = text.slice(text.indexOf("**Check the branch.**"), text.indexOf("**Select the exact project plan"));
            expect(step.length, `${site.name} 找不到分支检查步`).toBeGreaterThan(0);
            expect(
                step.includes("runs first and always"),
                `${site.name} 的分支检查步没有声明它无条件执行`,
            ).toBe(true);
        });
    }
});

describe("产物与模板同源", () => {
    // 只断产物挡不住这种情况:从模板里删掉分支闸但还没重建,测试读的是旧产物,全绿;
    // 下次任意原因触发重建,闸静默消失,而消失发生在"绿"的状态里。
    const SOURCES = [
        {name: "review 模板", file: "skills/review/SKILL.md.tmpl"},
        {name: "implement 模板", file: "skills/implement/SKILL.md.tmpl"},
    ] as const;

    for (const src of SOURCES) {
        test(`${src.name} 里有独立的分支检查步`, () => {
            const text = body(src.file);
            expect(text.includes("**Check the branch.**")).toBe(true);
            expect(text.includes("- DETACHED_HEAD (no branch checked out) → STOP.")).toBe(true);
        });
    }
});
