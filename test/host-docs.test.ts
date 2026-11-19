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
    test("Claude namespaces known invocations and preserves longer names and paths", () => {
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
        expect(rewriteSkillFrontmatterName("---\nname:\ndescription: A useful capability.\n---\n", "parax-plan"))
            .toBe("---\nname: parax-plan\ndescription: A useful capability.\n---\n");
        expect(rewriteSkillFrontmatterName("name: plan\n", "x")).toBe("name: plan\n");
        expect(rewriteSkillFrontmatterName("---\ntitle: x\n---\n", "x")).toBe("---\ntitle: x\n---\n");
    });

    test("reads block and inline descriptions", () => {
        for (const marker of ["|", "|-", ">", ">-"]) {
            expect(extractNameAndDescription(DOC.replace("description: |", `description: ${marker}`)))
                .toEqual({name: "plan", description: "Turns a request into a Plan.\nSecond line."});
        }
        expect(extractNameAndDescription("---\nname: x\ndescription: One line.\n---\n").description).toBe("One line.");
        expect(extractNameAndDescription('---\nname: plan\ndescription: "Plan changes: list the steps and their owners."\n---\n').description)
            .toBe("Plan changes: list the steps and their owners.");
        expect(extractNameAndDescription("no frontmatter")).toEqual({name: "", description: ""});
    });

    test("denylist removes the listed fields and keeps the rest", () => {
        const host = hostConfig("claude");
        const example = "\n```yaml\npreamble-tier: 2\n```\n";
        const withoutTier = DOC.replace("preamble-tier: 2\n", "") + example;
        expect(transformFrontmatter(DOC + example, host)).toBe(withoutTier);
        expect(transformFrontmatter(withoutTier, host)).toBe(withoutTier);
    });

    test("allowlist rebuilds the frontmatter from kept fields only", () => {
        for (const marker of ["|", "|-", ">", ">-"]) {
            const output = transformFrontmatter(DOC.replace("description: |", `description: ${marker}`), hostConfig("codex"));
            expect(output).toBe("---\nname: plan\ndescription: |\n  Turns a request into a Plan.\n  Second line.\n---\nBody line\n");
        }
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

    test("Freeze activates before directory input and exposes the correct host lifecycle", () => {
        const template = readFileSync(join(ROOT, "skills/freeze/SKILL.md.tmpl"), "utf8");
        const claude = renderTemplate(template, "freeze", getHostConfig("claude"));
        const codex = rewriteCodexSafetySkill(renderTemplate(template, "freeze", getHostConfig("codex")), "freeze");
        expect(claude.indexOf("The host mounts this Skill's")).toBeLessThan(claude.indexOf("### Choose the directory"));
        expect(codex.indexOf('parax-freeze.ts" activate')).toBeLessThan(codex.indexOf("### Choose the directory"));
        expect(codex.indexOf("### Choose the directory")).toBeLessThan(codex.indexOf('parax-freeze.ts" set'));
        expect(codex).toContain("PreToolUse(Bash|apply_patch)");
        expect(codex).toContain("hookSpecificOutput.additionalContext");
        expect(codex).toContain("current `slug` and fixed absolute `state_root`");
        expect(codex).toContain("available native question tool");
        expect(codex).toContain("deletes this session's entire safety directory");
        expect(codex).not.toContain("Claude checks");
        expect(codex).not.toContain("Otherwise use AskUserQuestion");
        expect(() => rewriteCodexSafetySkill(claude + claude, "freeze")).toThrow("duplicate Codex safety rewrite anchor in freeze");
        expect(() => rewriteCodexSafetySkill("no anchors", "freeze")).toThrow("missing Codex safety rewrite anchor in freeze");
    });

    test("Unfreeze introductory tools and calls match the actual host", () => {
        const template = readFileSync(join(ROOT, "skills/unfreeze/SKILL.md.tmpl"), "utf8");
        const claude = rewriteClaudeSkillInvocations(renderTemplate(template, "unfreeze", getHostConfig("claude")), ["freeze"]);
        const codex = rewriteCodexSkillInvocations(
            rewriteCodexSafetySkill(renderTemplate(template, "unfreeze", getHostConfig("codex")), "unfreeze"), ["freeze"],
        );
        expect(claude).toContain("set by `/parax:freeze`");
        expect(claude).toContain("Normal Write/Edit checks");
        expect(codex).toContain("set by `$parax-freeze`");
        expect(codex).toContain("Normal apply_patch checks");
        expect(codex).not.toContain("Write/Edit");
        expect(codex).not.toContain("`/freeze`");
    });

    test("Unfreeze describes result combinations and same-context failure inspection", () => {
        const template = readFileSync(join(ROOT, "skills/unfreeze/SKILL.md.tmpl"), "utf8");
        for (const host of ["claude", "codex"]) {
            let output = renderTemplate(template, "unfreeze", getHostConfig(host));
            if (host === "codex") {
                output = rewriteCodexSafetySkill(output, "unfreeze");
            }
            expect(output).toContain("| valid | true | Original boundary string |");
            expect(output).toContain("| corrupt | true | null |");
            expect(output).toContain("| absent | false | null |");
            expect(output).toContain("Reject nonzero exits, invalid JSON, missing fields, wrong types, contradictory");
            expect(output).toContain("combinations or a path for a different project or state root.");
            expect(output).toContain('parax-freeze.ts" read');
            expect(output.indexOf('parax-freeze.ts" clear')).toBeLessThan(output.indexOf('parax-freeze.ts" read'));
            expect(output).toContain("Keep the clear failure even if read confirms absence.");
            expect(output).toContain("Do not retry clear, delete state through another tool, or roll back.");
            expect(output).toContain("A read failure or invalid result leaves the current state unknown.");
            expect(output).toContain("Do not infer a particular corruption cause or claim a trusted old boundary.");
            expect(output).toContain("Whether this conversation enabled Freeze is not a prerequisite");
        }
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
        const source = "${PARAX_ROOT}/skills/plan/SKILL.md";
        const installed = "${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-plan/SKILL.md";
        expect(rewriteCrossSkillPaths(`Edit ${source}.tmpl. Read ${source}.`, getHostConfig("codex")))
            .toBe(`Edit ${source}.tmpl. Read ${installed}.`);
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
