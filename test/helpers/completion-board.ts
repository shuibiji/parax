/**
 * @fileoverview 完成度看板——四个分母，全部归零就是完。
 *
 * ## 为什么要这个
 *
 * 此前的活没有终点,不是因为做得慢,是因为**维度一直在长**:补完 A 发现 B,
 * 补完 B 冒出 C。分母一直变,进度就永远看不出来。
 *
 * 这里把维度**封死成四个**,每个都从盘上真实数据算出来,不许手填。
 * 配套 `completion-board.test.ts` 做三件事:
 *   1. 每个维度只许降不许升(棘轮)
 *   2. 降了却不改上限**也红** —— 否则上限永远停在初始值,棘轮不转
 *   3. **维度个数恰好 4** —— 想加第五个维度,测试当场红,必须先问人
 *
 * ## 这张看板不承诺什么
 *
 * 归零表示"每个零件都有守卫、都跟上游比过、付费密度不低于上游"。
 * **不表示断言够不够,也不表示语义没问题** —— 那两样没有分母,
 * 本仓明确不把它们当任务(需要时按承重抽查,标"抽查到某深度")。
 */
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {RESOLVER_COVERAGE} from "./resolver-coverage-registry.ts";

/** 一个维度的当前读数。 */
export interface Dimension {
    /** 维度名,人读的 */
    name: string;
    /** 当前值。三个是"还欠多少",第四个是"超出下限多少" */
    current: number;
    /** 方向:down = 降到 0 算完;up = 不许低于下限 */
    direction: "down" | "up";
    /** 这个数是怎么算出来的,一句话 */
    source: string;
    /** 还欠着的具体条目（direction=down 时非空） */
    items: string[];
}

/**
 * 非生成器的零守卫待办。
 *
 * 这张表是手写的（盘上没有"哪些文件该有守卫"的机械依据），但**读数不是**：
 * 下面 `scriptsWithoutGuards` 会现场查每个文件到底还有没有守卫，
 * 补上了就自动从读数里掉出去。表只负责说"这几个我们认为该有守卫"。
 */
export const SCRIPT_GUARD_TODO = [
    "lib/registry-load.ts",
    "scripts/test-select.ts",
] as const;
// 2026-08-06 两个都补上了守卫（test/registry-load.test.ts、test/test-select-cli.test.ts）。
// 名单留着不删 —— 它是"这几个我们认为该有守卫"的声明；读数由 scriptsWithoutGuards
// 现场查，补上了就自动从读数里掉出去，删了名单反而少了一道回归防线。

/** 上游 gstack 的付费用例密度（每技能）。2026-08-05 实测：149 条 / 54 技能。 */
export const UPSTREAM_PAID_DENSITY = 149 / 54;

/**
 * 看板自己的机件。**必须排除在"谁引用了它"的扫描之外。**
 *
 * 本文件的 `SCRIPT_GUARD_TODO` 里写着待办文件的路径,而扫描是按路径/名字搜的 ——
 * 不排除的话,看板会把自己的待办清单读成"已有守卫",两个真欠账被读成 0。
 * 这不是理论风险:第一版就是这么错的,读数 0 而实际 2。
 */
const BOARD_OWN_FILES = ["completion-board.ts"];

/** 测试目录里所有 .ts 的内容，供各维度查引用。 */
function testSources(root: string): string[] {
    const out: string[] = [];
    const walk = (dir: string): void => {
        if (!existsSync(dir)) { return; }
        for (const e of readdirSync(dir, {withFileTypes: true})) {
            const p = join(dir, e.name);
            if (e.isDirectory()) { walk(p); }
            else if (e.name.endsWith(".ts") && !BOARD_OWN_FILES.includes(e.name)) {
                out.push(readFileSync(p, "utf8"));
            }
        }
    };
    walk(join(root, "test"));
    return out;
}

/** 维度 1：还没有任何守卫的生成器。 */
export function unguardedResolvers(): string[] {
    return RESOLVER_COVERAGE.filter((r) => r.guards.length === 0).map((r) => r.file).sort();
}

/** 维度 2：还没跟 gstack 比过的生成器。`parax-unique` 不算——没有比对对象。 */
export function upstreamUnknownResolvers(): string[] {
    return RESOLVER_COVERAGE.filter((r) => r.upstream === "unknown").map((r) => r.file).sort();
}

/**
 * 维度 3：待办清单里仍然没人引用的脚本。
 *
 * 现场查,不是读死数 —— 谁补了守卫,这里自动少一条。
 */
export function scriptsWithoutGuards(root: string): string[] {
    const srcs = testSources(root);
    return SCRIPT_GUARD_TODO.filter((rel) => {
        const base = rel.split("/").pop()!.replace(/\.ts$/, "");
        let names = [base];
        try {
            const src = readFileSync(join(root, rel), "utf8");
            names = names.concat(
                [...src.matchAll(/export (?:async )?(?:function|const) ([A-Za-z0-9_]+)/g)]
                    .map((m) => m[1]!),
            );
        } catch { /* 读不到就只按文件名判 */ }
        return !srcs.some((s) => names.some((n) => s.includes(n)));
    }).sort();
}

/** 维度 4：付费用例密度（每技能几条）。 */
export function paidDensity(root: string): {cases: number; skills: number; perSkill: number} {
    const testDir = join(root, "test");
    let cases = 0;
    for (const f of readdirSync(testDir)) {
        if (!f.startsWith("skill-e2e-") || !f.endsWith(".test.ts")) { continue; }
        cases += (readFileSync(join(testDir, f), "utf8").match(/^\s*test\(/gm) ?? []).length;
    }
    const skillsDir = join(root, "skills");
    const skills = readdirSync(skillsDir, {withFileTypes: true})
        .filter((e) => e.isDirectory() && existsSync(join(skillsDir, e.name, "SKILL.md")))
        .length;
    return {cases, skills, perSkill: skills ? cases / skills : 0};
}

/** 四个维度的当前读数。**恰好四个** —— 加第五个会被测试拦下。 */
export function board(root: string): Dimension[] {
    const unguarded = unguardedResolvers();
    const unknown = upstreamUnknownResolvers();
    const scripts = scriptsWithoutGuards(root);
    const d = paidDensity(root);
    return [
        {
            name: "生成器零守卫",
            current: unguarded.length,
            direction: "down",
            source: "test/helpers/resolver-coverage-registry.ts 里 guards 为空的条数",
            items: unguarded,
        },
        {
            name: "未跟 gstack 比对的生成器",
            current: unknown.length,
            direction: "down",
            source: "同一张登记表里 upstream === \"unknown\" 的条数",
            items: unknown,
        },
        {
            name: "非生成器零守卫",
            current: scripts.length,
            direction: "down",
            source: "SCRIPT_GUARD_TODO 里仍无人引用的文件（现场查）",
            items: scripts,
        },
        {
            name: "付费用例密度（每技能，下限=上游）",
            current: Number(d.perSkill.toFixed(2)),
            direction: "up",
            source: `test/skill-e2e-*.test.ts 的 ${d.cases} 条 ÷ ${d.skills} 个技能`,
            items: [],
        },
    ];
}
