/**
 * @fileoverview 定位计划文件时,会话里指定的优先。
 *
 * 用户在对话里说"去执行 xxx.md"是最准的信号——不用猜,是他亲口说的。按分支名扫盘
 * 是退而求其次:分支上可能有多份计划、也可能计划不在默认位置,扫出来的未必是他要的
 * 那份。所以顺序必须是"先看会话、再扫盘",而不是反过来。
 *
 * 三处各自扫盘,必须同序同措辞——否则同一次会话里,review 用会话指定的那份、
 * ship 的完成度审计用 `ls -t | head -1` 扫出来的另一份,审的根本不是同一个计划。
 *
 * 判据要锚在"定位计划"那一段之内:review 的产物里这段文字出现两次(它自己的 Step 0
 * 一次、内联的 ship 分叉一次),拿整份文件做 indexOf 会比到另一处,撤回 Step 0 也照绿。
 */
import {describe, test, expect} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

const CONVERSATION_FIRST = "named a plan file in this conversation";
const SCAN = "flat files keyed by the git branch";

/**
 * 自己定位计划的三处产物。
 * ship 走的是分段文件(完成度审计),不在主 SKILL.md 里——按主文件路径去找会漏掉它,
 * 而它恰恰是唯一由生成器注入的那处。
 */
const SITES = [
    {name: "review", file: "skills/review/SKILL.md"},
    {name: "implement", file: "skills/implement/SKILL.md"},
    {name: "ship 完成度审计", file: "skills/ship/sections/plan-completion.md"},
] as const;

function body(rel: string): string {
    return readFileSync(join(ROOT, rel), "utf8");
}

/**
 * 切出"定位计划"那一段:从这一处的 **Locate the plan 起,到它的 bash 块结束。
 * 不切段直接在整份文件上比,会比到别处的拷贝。
 */
function locateBlock(text: string, occurrence = 0): string {
    const marker = "**Locate the plan";
    let from = -1;
    for (let i = 0; i <= occurrence; i++) {
        from = text.indexOf(marker, from + 1);
        if (from < 0) {
            return "";
        }
    }
    const fence = text.indexOf("```", from);
    const end = fence < 0 ? text.length : text.indexOf("```", fence + 3);
    return text.slice(from, end < 0 ? text.length : end);
}

describe("定位计划:会话指定优先于扫盘", () => {
    for (const site of SITES) {
        test(`${site.name} 的定位段落里有会话那一级`, () => {
            const block = locateBlock(body(site.file));
            expect(block.length, `${site.name} 找不到定位段落`).toBeGreaterThan(0);
            expect(block.includes(CONVERSATION_FIRST)).toBe(true);
        });

        test(`${site.name} 的会话那一级排在扫盘之前`, () => {
            const block = locateBlock(body(site.file));
            const conversation = block.indexOf(CONVERSATION_FIRST);
            const scan = block.indexOf(SCAN);
            expect(conversation, `${site.name} 缺会话那一级`).toBeGreaterThan(-1);
            expect(scan, `${site.name} 缺扫盘那一级`).toBeGreaterThan(-1);
            expect(conversation, `${site.name} 的会话那一级排在扫盘之后`).toBeLessThan(scan);
        });
    }

    for (const site of SITES) {
        test(`${site.name}:点名的计划读不出来不许退回扫盘`, () => {
            // 用户指着一个文件,却去审/建另一份,比停下更糟。三处都要有这条出路,
            // 否则同一次会话里 review 停下、ship 照过,处理的根本不是同一个计划。
            // 措辞不锁死:ship 那处是审计(报告失败、不出结果),另两处是直接 STOP,
            // 停法本来就不同;锁死措辞只会逼着三处写成一样,而它们做的不是一件事。
            const text = body(site.file);
            expect(
                text.includes("do not fall back to scanning") || text.includes("Do not fall back to scanning"),
                `${site.name} 缺"点名计划读不出来不退回扫盘"`,
            ).toBe(true);
        });
    }

    test("三处的会话那一句逐字相同", () => {
        // 只数标记串出现次数是挡不住漂移的:保留那 6 个词、把后半句改成"除非它同时
        // 匹配分支名,否则忽略",标记还在、顺序还对,而 review 用会话指定的那份、
        // implement 用扫出来的那份——测试却全绿。所以要比整句。
        const sentences = SITES.map((site) => {
            const block = locateBlock(body(site.file));
            const from = block.indexOf("If the user " + CONVERSATION_FIRST);
            const to = block.indexOf("Otherwise scan", from);
            return {name: site.name, text: block.slice(from, to).replace(/\s+/g, " ").trim()};
        });
        for (const s of sentences) {
            expect(s.text.length, `${s.name} 抽不出会话那一句`).toBeGreaterThan(0);
        }
        const [first, ...rest] = sentences;
        for (const s of rest) {
            expect(s.text, `${s.name} 与 ${first!.name} 措辞不同`).toBe(first!.text);
        }
    });
});

describe("下游判据认「定位到了」,不认「是不是本分支的」", () => {
    // "计划可以不在默认位置"这句一旦成立,下游就不能再按分支筛。否则用户点名一份
    // 别处的计划,第 2 步拿到了,第 3 步却判"这个分支没有计划",转头问他要不要
    // 不用计划直接写——手里有计划却按无计划建。
    test("implement 的模式分叉锚在「定位到了」,不锚分支", () => {
        const text = body("skills/implement/SKILL.md");
        const fork = text.slice(text.indexOf("**Mode fork.**"), text.indexOf("**Load prior learnings.**"));
        expect(fork.length, "找不到模式分叉那一段").toBeGreaterThan(0);
        expect(fork.includes("Step 0.2 located a plan"), "分叉判据没锚在「定位到了」").toBe(true);
        expect(fork.includes("found a plan for THIS branch"), "分叉判据仍锚着「本分支」").toBe(false);
    });

    test("台账闸给跨分支点名的计划留了出口", () => {
        // 账本按分支存,别处评审过的计划在这里永远读不到。没有出口就是恒定拦死:
        // 在本分支上跑多少次 plan-eng-review 都产生不了那份计划的记录。
        const text = body("skills/implement/SKILL.md");
        expect(
            text.includes("that is a missing ledger, not a failed review"),
            "台账闸没有区分「没记录」和「没通过」",
        ).toBe(true);
    });
});

describe("产物与模板同源", () => {
    // 只断产物挡不住反向漂移:改了产物没改模板,下次重建就静默回退,而且回退发生在
    // "绿"的状态里。这里核对每处产物的源头都带着同一句。
    const SOURCES = [
        {name: "review 模板", file: "skills/review/SKILL.md.tmpl"},
        {name: "implement 模板", file: "skills/implement/SKILL.md.tmpl"},
        {name: "ship 分段的生成器", file: "scripts/resolvers/gen-review-completion-audit.ts"},
    ] as const;

    for (const src of SOURCES) {
        test(`${src.name} 里有会话那一级`, () => {
            expect(body(src.file).includes(CONVERSATION_FIRST)).toBe(true);
        });
    }
});
