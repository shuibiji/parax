/**
 * @fileoverview 技能名不能被宿主内置的斜杠命令遮蔽。免费,纯扫盘。
 *
 * 移植自参考实现 test/skill-collision-sentinel.test.ts。它是被一次**真事故**逼出来的:
 * 2026-04 Claude Code 上线 `/checkpoint` 作为 `/rewind` 的别名,静默遮蔽了同名技能 ——
 * 用户敲 `/checkpoint` 以为存了状态,实际什么都没存,代理要么路由到内置、要么编一句
 * "这是内置命令你得直接敲"。**是用户先发现的,不是测试。**
 *
 * ## parax 的处境:撞了,但被前缀挡住了
 *
 * 实测:19 个技能的 frontmatter `name:` 里,`plan` 与 `review` 两个**确实**在
 * Claude Code 的内置命令名单里。没炸是因为安装器给每个技能目录加了 `parax-` 前缀
 * (setup.ts:53 `host.install.prefixable ? "parax-" : ""`),盘上落成
 * `~/.claude/skills/parax-plan/`,调用是 `/parax:plan`。
 *
 * 所以这里守的**不是"别起撞名的名字"**(那会逼着改一堆散文与登记),而是
 * **"前缀这道防线不能丢"**:
 *   - claude 宿主的 install.prefixable 必须为 true
 *   - 安装器里那行前缀拼接必须还在
 * 前缀一旦被摘掉,`plan` / `review` 立刻复现参考实现踩过的那次事故。
 *
 * ## 名单从哪来
 *
 * KNOWN_BUILTINS 抄自参考实现同名常量(它注明来源是 `claude --help` 输出与官方文档,
 * 截至 2026-04)。宿主上新内置命令时往这里加一条,并注明来源。
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts/index.ts";

const ROOT = join(import.meta.dir, "..");

/**
 * Claude Code 的内置斜杠命令(不带前导斜杠)。抄自参考实现,来源为
 * `claude --help` 与官方文档,截至 2026-04。字母序排列,便于 diff。
 */
const KNOWN_BUILTINS: readonly string[] = [
    "agents", "bare", "checkpoint", "clear", "compact", "config", "context",
    "continue", "cost", "exit", "help", "init", "mcp", "model", "permissions",
    "plan", "quit", "review", "rewind", "security-review", "stats", "usage",
];

/** 每个技能模板 frontmatter 里声明的 name。 */
function skillNames(): Array<{skill: string; name: string}> {
    const dir = join(ROOT, "skills");
    const out: Array<{skill: string; name: string}> = [];
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
        if (!entry.isDirectory()) { continue; }
        const tmpl = join(dir, entry.name, "SKILL.md.tmpl");
        if (!existsSync(tmpl)) { continue; }
        const text = readFileSync(tmpl, "utf8");
        const fm = text.match(/^---\n([\s\S]+?)\n---/);
        if (!fm) { continue; }
        const m = fm[1]!.match(/^name:\s*(\S+)/m);
        if (m) { out.push({skill: entry.name, name: m[1]!.trim()}); }
    }
    return out;
}

describe("技能名与宿主内置命令（免费，静态）", () => {
    const names = skillNames();

    test("枚举器真的读到了技能（判据本身不能空转）", () => {
        expect(names.length, "一个技能名都没读到，说明枚举器坏了而不是没撞名")
            .toBeGreaterThanOrEqual(19);
    });

    test("技能名之间不重复", () => {
        const seen = new Map<string, string>();
        const dups: string[] = [];
        for (const {skill, name} of names) {
            const prev = seen.get(name);
            if (prev) { dups.push(`${name}: ${prev} 与 ${skill}`); }
            seen.set(name, skill);
        }
        expect(dups).toEqual([]);
    });

    test("撞内置名的技能，靠前缀规避——前缀开关必须开着", () => {
        const collisions = names.filter((n) => KNOWN_BUILTINS.includes(n.name));
        // 实测当前是 plan 与 review。这里不写死数量：将来新增撞名技能不该让本条红，
        // 该红的是下面那条前缀断言。
        if (collisions.length === 0) { return; }
        const claude = getHostConfig("claude");
        expect(claude.install.prefixable,
            `这些技能名与宿主内置命令相同：${collisions.map((c) => c.name).join(", ")}。` +
            `唯一的规避是安装前缀，而 claude 宿主的 install.prefixable 现在是 false —— ` +
            `装上去会被内置命令静默遮蔽（参考实现 2026-04 的 /checkpoint 事故就是这样）。`,
        ).toBe(true);
    });

    test("安装器真的拼了前缀，不只是配置里写着", () => {
        // 配置为 true 但安装器不读它，等于没有防线。这条盯的是那行代码本身。
        const setup = readFileSync(join(ROOT, "setup.ts"), "utf8");
        expect(setup, "setup.ts 不再根据 install.prefixable 拼前缀")
            .toMatch(/install\.prefixable\s*\?\s*"parax-"/);
        expect(setup, "安装目标目录不再带前缀变量")
            .toMatch(/\$\{prefix\}\$\{skillName\}/);
    });

    test("codex 宿主走另一条路：产物名自带 parax- 前缀", () => {
        // codex 的 prefixable 是 false，因为它的产物在构建期就叫 parax-<name>
        // (scripts/host-docs.ts externalSkillName)。两条路都得有前缀，只是加的时机不同。
        const codex = getHostConfig("codex");
        expect(codex.install.prefixable).toBe(false);
        const hostDocs = readFileSync(join(ROOT, "scripts", "host-docs.ts"), "utf8");
        expect(hostDocs, "externalSkillName 不再加 parax- 前缀").toContain("`parax-${skillDir}`");
    });
});
