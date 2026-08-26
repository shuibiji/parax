/**
 * @fileoverview 技能名不能被宿主内置的斜杠命令遮蔽。免费,纯扫盘。
 *
 * 测法沿用参考实现 test/skill-collision-sentinel.test.ts：维护宿主内置命令表，
 * 再验证安装给宿主看的外部技能名不会被同名内置命令遮蔽。
 *
 * ## parax 的处境：两个宿主都使用 parax 插件命名空间
 *
 * 模板 frontmatter 里的 `plan` 与 `review` 会撞 Claude Code 内置命令，但安装后
 * 对外命令是 `/parax:plan` 和 `/parax:review`。Codex 插件也保留短内部名，
 * 由同一个 `parax` 命名空间隔离。`externalSkillName` 只用于识别旧平铺名称和
 * 将旧调用改写为插件调用，不再是最终安装目录名。
 *
 * 所以这里同时守模板中的已知撞名正例、旧名称到命名空间的改写，以及 Codex
 * 插件短内部名。只扫模板原名会误报，只有对外命名空间才真正避开遮蔽。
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
import {
    externalSkillName,
    generatedSkillName,
    rewritePluginSkillInvocations,
} from "../scripts/host-docs.ts";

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

    test("撞内置名的技能改写为 collision-safe 的 parax 命名空间", () => {
        const collisions = names.filter((n) => KNOWN_BUILTINS.includes(n.name));
        expect(collisions.map((c) => c.name).sort(), "已知正例消失，判据可能空转")
            .toEqual(["plan", "review"]);
        expect(collisions.map((c) => externalSkillName(c.skill)).sort())
            .toEqual(["parax-plan", "parax-review"]);

        const rewritten = rewritePluginSkillInvocations(
            "/parax-plan /parax-review",
            collisions.map((collision) => collision.skill),
            "parax",
        );
        expect(rewritten).toBe("/parax:plan /parax:review");

        const setup = readFileSync(join(ROOT, "setup.ts"), "utf8");
        expect(setup, "Claude setup 没有安装 parax 命名空间插件")
            .toContain('const CLAUDE_PLUGIN_ROOT = join(CLAUDE_SKILLS_DIR, "parax")');
        expect(setup).toContain('name: "parax"');
    });

    test("Codex 产物保留短内部名并由 parax 插件命名空间隔离", () => {
        const codex = getHostConfig("codex");
        const internalNames = names.map(({skill}) => generatedSkillName(skill, codex));
        expect(internalNames).toContain("plan");
        expect(internalNames).toContain("review");
        expect(internalNames).not.toContain("parax-plan");
        expect(new Set(internalNames).size).toBe(internalNames.length);
        expect(codex.install.plugin).toEqual({
            name: "parax",
            marketplace: "parax-local",
        });
    });
});
