/**
 * @fileoverview 验证宿主文档改写：Skill 名称、调用写法、frontmatter、安全 Skill、Codex 元数据和路径
 */
import {describe, expect, spyOn, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

import {getHostConfig} from "../hosts/index.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import type {HostConfig} from "../scripts/host-config.ts";
import {
    applyPathRewrites,
    condenseOpenAIShortDescription,
    externalSkillName,
    extractNameAndDescription,
    formatOpenAIDisplayName,
    generatedSkillName,
    generateOpenAIYaml,
    rewriteClaudeSkillInvocations,
    rewriteCodexSafetySkill,
    rewriteCodexSkillInvocations,
    rewriteCrossSkillPaths,
    rewriteSkillFrontmatterName,
    transformFrontmatter,
} from "../scripts/host-docs.ts";

const ROOT = join(import.meta.dir, "..");
const DOC = "---\nname: plan\ndescription: |\n  Turns a request into a Plan.\n  Second line.\npreamble-tier: 2\nallowed-tools:\n  - Bash\n---\nBody line\n";

/**
 * 复制一份可以安全修改的宿主配置
 * @param name 宿主名称
 */
function hostConfig(name: string): HostConfig {
    return structuredClone(getHostConfig(name));
}

describe("Skill names", () => {
    test("adds the parax prefix once", () => {
        expect(externalSkillName("plan")).toBe("parax-plan");
        expect(externalSkillName("parax-plan")).toBe("parax-plan");
    });

    test("prefixes only when the host asks for it", () => {
        const host = hostConfig("codex");
        expect(generatedSkillName("plan", host)).toBe("parax-plan");
        host.install.prefixable = false;
        expect(generatedSkillName("plan", host)).toBe("plan");
    });
});

describe("Skill invocation rewriting", () => {
    test("Claude uses the plugin namespace and matches the longest name first", () => {
        const output = rewriteClaudeSkillInvocations(
            "Run /parax-plan-review, then `/parax-plan`. Keep /parax-planner, /parax-plan.ts and /parax-plan.XXXXXX.",
            ["plan", "plan-review"],
        );
        expect(output).toBe("Run /parax:plan-review, then `/parax:plan`. Keep /parax-planner, /parax-plan.ts and /parax-plan.XXXXXX.");
    });

    test("Codex uses dollar-prefixed names for both source forms", () => {
        const output = rewriteCodexSkillInvocations("Use /parax-plan or `/parax:plan-review`. Keep /parax-plan.ts.", ["plan", "plan-review"]);
        expect(output).toBe("Use $parax-plan or `$parax-plan-review`. Keep /parax-plan.ts.");
    });
});

describe("frontmatter", () => {
    test("renames only the frontmatter name line", () => {
        expect(rewriteSkillFrontmatterName(DOC, "parax-plan")).toBe(DOC.replace("name: plan\n", "name: parax-plan\n"));
        expect(rewriteSkillFrontmatterName("name: plan\n", "x")).toBe("name: plan\n");
        expect(rewriteSkillFrontmatterName("---\ntitle: x\n---\n", "x")).toBe("---\ntitle: x\n---\n");
    });

    test("reads block and inline descriptions", () => {
        expect(extractNameAndDescription(DOC)).toEqual({name: "plan", description: "Turns a request into a Plan.\nSecond line."});
        expect(extractNameAndDescription("---\nname: x\ndescription: One line.\n---\n").description).toBe("One line.");
        expect(extractNameAndDescription("no frontmatter")).toEqual({name: "", description: ""});
    });

    test("denylist removes the listed fields and keeps the rest", () => {
        const output = transformFrontmatter(DOC, hostConfig("claude"));
        expect(output).not.toContain("preamble-tier");
        expect(output).toContain("allowed-tools:\n  - Bash");
        expect(output).toContain("Body line");
    });

    test("allowlist rebuilds the frontmatter from kept fields only", () => {
        const output = transformFrontmatter(DOC, hostConfig("codex"));
        expect(output).toBe("---\nname: plan\ndescription: |\n  Turns a request into a Plan.\n  Second line.\n---\nBody line\n");
    });

    test("allowlist adds extra, conditional and renamed fields", () => {
        const host = hostConfig("codex");
        host.frontmatter.extraFields = {version: "1"};
        host.frontmatter.conditionalFields = [{if: {"preamble-tier": "2"}, add: {tiered: "true"}}];
        host.frontmatter.renameFields = {"allowed-tools": "tools"};
        const output = transformFrontmatter(DOC, host);
        expect(output).toContain("version: 1\n");
        expect(output).toContain("tiered: true\n");
        expect(output).toContain("tools:\n  - Bash\n");
    });

    test("an over-limit description fails or warns as configured", () => {
        const host = hostConfig("codex");
        host.frontmatter.descriptionLimit = 10;
        expect(() => transformFrontmatter(DOC, host)).toThrow("max 10");
        host.frontmatter.descriptionLimitBehavior = "warn";
        const warn = spyOn(console, "warn").mockImplementation(() => {});
        try {
            expect(transformFrontmatter(DOC, host)).toContain("Turns a request into a Plan.");
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
        }
    });
});

describe("Codex safety Skills", () => {
    test("replaces the Claude hook description in careful, freeze and unfreeze", () => {
        const codex = getHostConfig("codex");
        for (const [skill, expected] of [
            ["careful", "parax-codex-safety.ts careful-enable"],
            ["freeze", "PreToolUse(apply_patch)"],
            ["unfreeze", "To freeze again, run $parax-freeze."],
        ] as const) {
            const template = readFileSync(join(ROOT, "skills", skill, "SKILL.md.tmpl"), "utf8");
            const output = rewriteCodexSafetySkill(renderTemplate(template, skill, codex), skill);
            expect(output).toContain(expected);
            expect(output).not.toContain("Claude Code only.");
        }
    });

    test("fails when an anchor is missing or appears twice", () => {
        const anchor = " Use for extra command safety. Claude Code only.";
        expect(() => rewriteCodexSafetySkill("nothing here", "careful")).toThrow("missing Codex safety rewrite anchor in careful");
        expect(() => rewriteCodexSafetySkill(anchor + anchor, "careful")).toThrow("duplicate Codex safety rewrite anchor in careful");
    });

    test("leaves other Skills unchanged", () => {
        expect(rewriteCodexSafetySkill("text", "plan")).toBe("text");
    });
});

describe("Codex metadata", () => {
    test("formats display names with fixed terms", () => {
        expect(formatOpenAIDisplayName("parax-plan-review")).toBe("ParaX Plan Review");
        expect(formatOpenAIDisplayName("parax-qa-only")).toBe("ParaX QA Only");
    });

    test("condenses the first paragraph within the length range", () => {
        expect(() => condenseOpenAIShortDescription("Too short.")).toThrow("at least 25 characters");
        expect(condenseOpenAIShortDescription("Reviews   the current diff\nfor risk.\n\nSecond paragraph."))
            .toBe("Reviews the current diff for risk.");
        const long = condenseOpenAIShortDescription("word ".repeat(40));
        expect(long.length).toBeLessThanOrEqual(64);
        expect(long.endsWith("...")).toBe(true);
    });

    test("writes the invocation metadata", () => {
        expect(generateOpenAIYaml("ParaX Plan", "parax-plan", "Turns a request into a Plan."))
            .toBe('interface:\n  display_name: "ParaX Plan"\n  short_description: "Turns a request into a Plan."\n  default_prompt: "Use $parax-plan for this task."\npolicy:\n  allow_implicit_invocation: true\n');
    });
});

describe("paths", () => {
    test("points cross-Skill paths at the installed Skill root", () => {
        expect(rewriteCrossSkillPaths("${PARAX_ROOT}/skills/plan/SKILL.md", getHostConfig("codex")))
            .toBe("${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-plan/SKILL.md");
    });

    test("applies the host path rewrites in order", () => {
        expect(applyPathRewrites("bun ${PARAX_ROOT}/bin/x.ts", getHostConfig("codex"))).toBe("bun ${PARAX_ROOT:-$HOME/.codex/parax}/bin/x.ts");
        expect(applyPathRewrites("bun ${PARAX_ROOT}/bin/x.ts", getHostConfig("claude"))).toBe("bun ${PARAX_ROOT}/bin/x.ts");
        expect(applyPathRewrites("Read CLAUDE.md first.", getHostConfig("codex"))).toBe("Read AGENTS.md first.");
        expect(applyPathRewrites("Read CLAUDE.md first.", getHostConfig("claude"))).toBe("Read CLAUDE.md first.");
        const chained = hostConfig("codex");
        chained.pathRewrites = [{from: "one", to: "two"}, {from: "two", to: "three"}];
        expect(applyPathRewrites("one", chained)).toBe("three");
    });
});
