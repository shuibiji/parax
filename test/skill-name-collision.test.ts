/**
 * @fileoverview 验证宿主对外 Skill 名称不会与内置命令冲突
 */
import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {templateDirectories} from "../scripts/gen-llms-txt.ts";
import {
    externalSkillName,
    extractNameAndDescription,
    rewriteClaudeSkillInvocations,
} from "../scripts/host-docs.ts";

const ROOT = join(import.meta.dir, "..");

// 当前碰撞检查覆盖的 Claude Code 内置斜杠命令
const KNOWN_BUILTINS: readonly string[] = [
    "agents", "bare", "checkpoint", "clear", "compact", "config", "context",
    "continue", "cost", "exit", "help", "init", "mcp", "model", "permissions",
    "plan", "quit", "review", "rewind", "security-review", "stats", "usage",
];

describe("host Skill name collision guard", () => {
    const names = templateDirectories(ROOT).map(skill => {
        const source = readFileSync(join(ROOT, "skills", skill, "SKILL.md.tmpl"), "utf8");
        return {skill, name: extractNameAndDescription(source).name};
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
        ).toEqual(["config", "plan", "review"]);
        expect(collisions.map(({skill}) => externalSkillName(skill)).sort())
            .toEqual(["parax-config", "parax-plan", "parax-review"]);

        const rewritten = rewriteClaudeSkillInvocations(
            "/config /parax-config /parax-plan /parax-review",
            collisions.map(({skill}) => skill),
        );
        expect(rewritten).toBe("/config /parax:config /parax:plan /parax:review");
    });

    test("Codex and AGY expose unique prefixed Skill names in their discovery directories", () => {
        const generatedNames = names.map(({skill}) => externalSkillName(skill));
        expect(generatedNames).toContain("parax-plan");
        expect(generatedNames).toContain("parax-review");
        expect(generatedNames.every((name) => name.startsWith("parax-"))).toBe(true);
        expect(new Set(generatedNames).size).toBe(generatedNames.length);
        for (const [host, globalSkillRoot] of [["codex", ".codex/skills"], ["agy", ".gemini/config/plugins/parax/skills"]] as const) {
            expect(getHostConfig(host).install).toEqual({globalSkillRoot, linkingStrategy: "symlink-generated"});
        }
    });
});
