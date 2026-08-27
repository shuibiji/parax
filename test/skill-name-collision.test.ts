/**
 * @fileoverview 验证宿主对外 Skill 名称不会与内置命令冲突
 */
import {describe, expect, test} from "bun:test";
import {existsSync, readFileSync, readdirSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {
    externalSkillName,
    generatedSkillName,
    rewritePluginSkillInvocations,
} from "../scripts/host-docs.ts";

const ROOT = join(import.meta.dir, "..");

// 当前碰撞检查覆盖的 Claude Code 内置斜杠命令
const KNOWN_BUILTINS: readonly string[] = [
    "agents", "bare", "checkpoint", "clear", "compact", "config", "context",
    "continue", "cost", "exit", "help", "init", "mcp", "model", "permissions",
    "plan", "quit", "review", "rewind", "security-review", "stats", "usage",
];

/**
 * 读取所有技能模板声明的名称
 * @returns 技能目录和模板名称
 */
function skillNames(): Array<{skill: string; name: string}> {
    const directory = join(ROOT, "skills");
    const names: Array<{skill: string; name: string}> = [];
    for (const entry of readdirSync(directory, {withFileTypes: true})) {
        if (!entry.isDirectory()) {
            continue;
        }
        const template = join(directory, entry.name, "SKILL.md.tmpl");
        if (!existsSync(template)) {
            continue;
        }
        const source = readFileSync(template, "utf8");
        const frontmatter = source.match(/^---\n([\s\S]+?)\n---/)?.[1];
        if (!frontmatter) {
            continue;
        }
        const name = frontmatter.match(/^name:\s*(\S+)/m)?.[1]?.trim();
        if (name) {
            names.push({skill: entry.name, name});
        }
    }
    return names;
}

describe("host Skill name collision guard", () => {
    const names = skillNames();

    test("the template enumerator reaches the current Skill set", () => {
        expect(names.length, "the template enumerator returned no Skill names")
            .toBeGreaterThanOrEqual(19);
    });

    test("template Skill names are unique", () => {
        const seen = new Map<string, string>();
        const duplicates: string[] = [];
        for (const {skill, name} of names) {
            const previous = seen.get(name);
            if (previous) {
                duplicates.push(`${name}: ${previous} and ${skill}`);
            }
            seen.set(name, skill);
        }
        expect(duplicates).toEqual([]);
    });

    test("Claude rewrites built-in collisions into the parax namespace", () => {
        const collisions = names.filter(({name}) => KNOWN_BUILTINS.includes(name));
        expect(
            collisions.map(({name}) => name).sort(),
            "known collision fixtures disappeared",
        ).toEqual(["plan", "review"]);
        expect(collisions.map(({skill}) => externalSkillName(skill)).sort())
            .toEqual(["parax-plan", "parax-review"]);

        const rewritten = rewritePluginSkillInvocations(
            "/parax-plan /parax-review",
            collisions.map(({skill}) => skill),
            "parax",
        );
        expect(rewritten).toBe("/parax:plan /parax:review");

        const setup = readFileSync(join(ROOT, "setup.ts"), "utf8");
        expect(setup, "Claude Setup does not expose the parax Skill namespace")
            .toContain('const CLAUDE_PLUGIN_ROOT = join(CLAUDE_SKILLS_DIR, "parax")');
    });

    test("Codex prefixes generated Skills without a marketplace plugin", () => {
        const codex = getHostConfig("codex");
        const generatedNames = names.map(({skill}) => generatedSkillName(skill, codex));
        expect(generatedNames).toContain("parax-plan");
        expect(generatedNames).toContain("parax-review");
        expect(generatedNames).not.toContain("plan");
        expect(generatedNames).not.toContain("review");
        expect(generatedNames.every((name) => name.startsWith("parax-"))).toBe(true);
        expect(new Set(generatedNames).size).toBe(generatedNames.length);
        expect(codex.install).toEqual({
            prefixable: true,
            globalSkillRoot: ".codex/skills",
            linkingStrategy: "symlink-generated",
        });
        expect(codex.install.plugin).toBeUndefined();
    });
});
