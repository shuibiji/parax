/**
 * @fileoverview 交互技能必须有真驱动过一次提问的测试。免费,纯扫盘。
 *
 * 移植自参考实现 test/e2e-harness-audit.test.ts,判据换成参考实现自己另一处
 * 用的那个(test/auq-format-always-loaded.test.ts:88-91):
 *
 *     一个技能算"交互技能",当且仅当它的 SKILL.md 里有 `## AskUserQuestion Format` 一节。
 *
 * ## 为什么不用参考实现审计门那边的 `interactive: true` 字段
 *
 * 那个字段在参考实现已经退化:scripts/resolvers/types.ts:64 说它驱动前言里的
 * plan-mode 握手,但那个生成器已被删除(generate-completion-status.ts:7-14 的注释
 * 原话说它替换了那个 "vestigial" 文件,且新文本"所有技能都看得到"),全仓搜
 * ctx.interactive 的分支判断零命中。它现在只剩"给测试当标记"这一个用途。
 * parax 没有这个字段,与其引入一个不驱动任何产出、还要配注释解释的空字段,
 * 不如用同一个参考实现里更可靠的那条:按内容判,跟着真实散文走,加了新技能不会忘。
 *
 * ## 判据为什么是"有没有格式节",不是"有没有提到 AskUserQuestion"
 *
 * 实测 parax 19 个技能:11 个有格式节的,提及次数都在 28 次以上,是真的会问用户;
 * learn(13 次)与 parax-upgrade(12 次)没有格式节 —— 它们只是在前言里被动带到,
 * 本身不组织提问。按"提到就算"会把这两个也算成交互技能,给它们配交互测试是浪费。
 *
 * ## 什么算"真驱动过一次提问"
 *
 * 测试文件里出现 canUseTool —— 那是 Agent SDK 里唯一能拦住 AskUserQuestion 的地方
 * (`claude -p` 的工具清单里根本没有这个工具,实测 43 个里没有)。
 * 单靠 test/skill-e2e-auq-format.test.ts 那种"让代理把要问的话写下来"不算:
 * 它验的是问题写得合不合格式,验不了工具到底调没调。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync, statSync} from "node:fs";
import {join} from "node:path";

const ROOT = join(import.meta.dir, "..");

/** 判据取自散文本身:有 `## AskUserQuestion Format` 一节 = 交互技能。 */
const FORMAT_SECTION = /##\s*AskUserQuestion Format/i;

function interactiveSkills(): string[] {
    const dir = join(ROOT, "skills");
    return readdirSync(dir)
        .filter((name) => statSync(join(dir, name)).isDirectory())
        .filter((name) => existsSync(join(dir, name, "SKILL.md")))
        .filter((name) => FORMAT_SECTION.test(readFileSync(join(dir, name, "SKILL.md"), "utf8")))
        .sort();
}

/**
 * 已知的交互技能名单。发现的比这少就说明有技能悄悄丢了格式节 —— 那既是散文缺陷,
 * 也会让它从这道门里溜走。移植自参考实现同一处的 EXPECTED_INTERACTIVE 防漏做法。
 */
const EXPECTED_INTERACTIVE: readonly string[] = [
    "autoplan", "codegraph", "codex", "implement", "plan", "plan-case",
    "plan-eng-review", "plan-review", "plan-tune", "review", "ship",
];

/**
 * 带 canUseTool 的测试文件 → 它实际驱动了哪些技能。
 *
 * 按**内容**取而不是按文件名匹配:参考实现那边是拿技能名去比文件名
 * (e2e-harness-audit.test.ts:110-115),一个文件覆盖多个技能、或者文件名不含技能名时
 * 就判不出来 —— 实测踩到:本项目第一条 canUseTool 用例叫
 * skill-e2e-auq-invocation.test.ts,驱动的是 plan,按文件名永远匹配不上。
 * 所以读文件里 `skillName: "<名>"` 的实际声明。
 */
function coverageBySkill(): Map<string, string[]> {
    const dir = join(ROOT, "test");
    const out = new Map<string, string[]>();
    for (const f of readdirSync(dir)) {
        if (!f.endsWith(".test.ts") || f === "auq-harness-audit.test.ts") { continue; }
        const src = readFileSync(join(dir, f), "utf8");
        if (!drivesAuqTool(src)) { continue; }
        for (const skill of skillsDrivenBy(src)) {
            const list = out.get(skill) ?? [];
            list.push(f);
            out.set(skill, list);
        }
    }
    return out;
}

/**
 * 这个文件驱动了哪些技能。
 *
 * 两种写法都要认:
 *  - `skillName: "plan"` —— 单个技能一条用例
 *  - `skillName: skill` 配一张字面量表(如 `const ROUTING_CASES = ["autoplan", …]`)
 *    —— 表驱动,一条用例铺开多个技能
 *
 * 只认第一种会把表驱动的用例整批漏掉,门就会一边报"没覆盖"、一边那些覆盖真实存在。
 * 实测踩过:10 个技能用表驱动补齐后,门仍报它们没覆盖。
 */
function skillsDrivenBy(src: string): string[] {
    const found = new Set<string>();
    for (const m of src.matchAll(/skillName:\s*"([a-z0-9-]+)"/g)) { found.add(m[1]!); }
    // 表驱动:skillName 传的是变量时,取同文件里字符串数组常量的字面量成员。
    // 只在确实存在变量形态的 skillName 时才扫,避免把无关数组当技能名。
    if (/skillName:\s*[A-Za-z_$][\w$]*\s*[,}]/.test(src)) {
        for (const arr of src.matchAll(/const\s+[A-Z][A-Z0-9_]*\s*:[^=]*=\s*\[([^\]]*)\]/g)) {
            for (const lit of arr[1]!.matchAll(/"([a-z0-9-]+)"/g)) { found.add(lit[1]!); }
        }
    }
    return [...found];
}

/**
 * 这个文件真的用 SDK 拦过工具调用吗?
 *
 * 判据是**两个都要**:引入了 SDK 运行器,且把 canUseTool 当选项传下去。
 * 只查 `includes("canUseTool")` 会把注释也算数 —— 实测踩过:
 * test/skill-e2e-auq-fallback.test.ts 的文件头有一句"这条只能靠 PTY 或 SDK 的
 * canUseTool 回调",它走的是 claude -p、根本没用 SDK,却被算成覆盖了
 * implement 与 plan-case 两个技能。这道门本该拦的就是这种虚报,结果自己先踩了。
 */
function drivesAuqTool(src: string): boolean {
    const importsRunner = /from\s+"\.\/helpers\/agent-sdk-runner\.ts"/.test(src);
    // 作为对象属性或具名参数出现,而不是散落在散文里
    const passesCallback = /(^|[\s{,])canUseTool\s*:/m.test(src);
    return importsRunner && passesCallback;
}

describe("交互技能的提问覆盖审计（免费，静态）", () => {
    test("发现的交互技能不少于已知名单——少了说明有技能丢了格式节", () => {
        const found = interactiveSkills();
        const missing = EXPECTED_INTERACTIVE.filter((s) => !found.includes(s));
        expect(missing,
            `这些技能不再有 ## AskUserQuestion Format 一节，会从本门溜走：${missing.join(", ")}`,
        ).toEqual([]);
        expect(found.length).toBeGreaterThanOrEqual(EXPECTED_INTERACTIVE.length);
    });

    test("每个交互技能都有一个用 canUseTool 真驱动过提问的测试", () => {
        const interactive = interactiveSkills();
        expect(interactive.length, "一个交互技能都没发现，判据大概率失效了").toBeGreaterThan(0);

        const covered = coverageBySkill();
        const uncovered = interactive.filter((s) => !covered.has(s));

        expect(uncovered,
            `这些技能会问用户，但没有任何测试用 canUseTool 拦过它们的提问：\n` +
            uncovered.map((s) => `  - ${s}`).join("\n") +
            `\n（已覆盖：${[...covered.keys()].sort().join(", ") || "无"}）`,
        ).toEqual([]);
    });
});
