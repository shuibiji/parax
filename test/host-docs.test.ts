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
const DOC = "---\nname: plan\ndescription: |\n    Turns a request into a Plan.\n    Second line.\npreamble-tier: 2\nallowed-tools:\n  - Bash\n---\nBody line\n";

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
            "Run /parax-plan-review, then `/parax-plan`. Keep /parax-planner, /parax-plan.ts and /parax-plan.XXXXXX. Open `~/.codex/skills/parax-plan` and `/tmp/cache+/parax-plan`.",
            ["plan", "plan-review"],
        );
        expect(output).toBe("Run /parax:plan-review, then `/parax:plan`. Keep /parax-planner, /parax-plan.ts and /parax-plan.XXXXXX. Open `~/.codex/skills/parax-plan` and `/tmp/cache+/parax-plan`.");
    });

    test("Codex uses dollar-prefixed names for both source forms", () => {
        const output = rewriteCodexSkillInvocations("Use /parax-plan or `/parax:plan-review`. Keep /parax-plan.ts, `~/.codex/skills/parax-plan` and `/tmp/cache+/parax-plan`.", ["plan", "plan-review"]);
        expect(output).toBe("Use $parax-plan or `$parax-plan-review`. Keep /parax-plan.ts, `~/.codex/skills/parax-plan` and `/tmp/cache+/parax-plan`.");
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
        for (const marker of ["|", "|-"]) {
            expect(extractNameAndDescription(DOC.replace("description: |", `description: ${marker}`)))
                .toEqual({name: "plan", description: "Turns a request into a Plan.\nSecond line."});
        }
        for (const marker of [">", ">-"]) {
            expect(extractNameAndDescription(DOC.replace("description: |", `description: ${marker}`)))
                .toEqual({name: "plan", description: "Turns a request into a Plan. Second line."});
        }
        expect(extractNameAndDescription(DOC.replace("description: |", "description: |- # catalog note\n")).description)
            .toBe("\nTurns a request into a Plan.\nSecond line.");
        expect(extractNameAndDescription("---\ndescription: |\n   First\n  Second\n---\n").description)
            .toBe(" First\nSecond");
        expect(extractNameAndDescription("---\nname: plan\ndescription: |\n---\n--- in body\n---\n"))
            .toEqual({name: "plan", description: ""});
        expect(extractNameAndDescription("---\nname: plan\ndescription: Plain line.\n--- \n--- in body\n---\n"))
            .toEqual({name: "plan", description: "Plain line."});
        const inline = '---\nname: "plan"\ndescription: Reviews the current plan. # catalog note\n---\n';
        expect(extractNameAndDescription(inline)).toEqual({name: "plan", description: "Reviews the current plan."});
        expect(transformFrontmatter(inline, hostConfig("codex")))
            .toBe("---\nname: plan\ndescription: |\n  Reviews the current plan.\n---\n");
        const booleanName = transformFrontmatter(inline.replace('"plan"', '"true"'), hostConfig("codex"));
        expect(Bun.YAML.parse(booleanName.split("---")[1]!)).toMatchObject({name: "true"});
        const quotedName = inline.replace('"plan"', '"plan #42"');
        expect(extractNameAndDescription(transformFrontmatter(quotedName, hostConfig("codex"))).name).toBe("plan #42");
        expect(extractNameAndDescription('---\nname: plan\ndescription: "Plan changes: see issue #42."\n---\n').description)
            .toBe("Plan changes: see issue #42.");
        expect(extractNameAndDescription("no frontmatter")).toEqual({name: "", description: ""});
    });

    test("only a full delimiter line ends the header, including an empty header", () => {
        const open = "---\nname: plan\n---draft\nBody";
        const body = "\nname: body\n---\nEnd";
        const empty = `---\n---${body}`;
        expect(extractNameAndDescription(open)).toEqual({name: "", description: ""});
        expect(rewriteSkillFrontmatterName(open, "new")).toBe(open);
        expect(rewriteSkillFrontmatterName(empty, "new")).toBe(empty);
        for (const host of ["claude", "codex", "agy"]) {
            expect(transformFrontmatter(open, hostConfig(host))).toBe(open);
            expect(transformFrontmatter(empty, hostConfig(host)).endsWith(body)).toBe(true);
        }
    });

    test("denylist removes the listed fields and keeps the rest", () => {
        const host = hostConfig("claude");
        const example = "\n```yaml\npreamble-tier: 2\n```\n";
        const withoutTier = DOC.replace("preamble-tier: 2\n", "") + example;
        expect(transformFrontmatter(DOC + example, host)).toBe(withoutTier);
        expect(transformFrontmatter(withoutTier, host)).toBe(withoutTier);
    });

    test("allowlist rebuilds the frontmatter from kept fields only", () => {
        for (const marker of ["|", "|-"]) {
            const output = transformFrontmatter(DOC.replace("description: |", `description: ${marker}`), hostConfig("codex"));
            expect(output).toBe("---\nname: plan\ndescription: |\n  Turns a request into a Plan.\n  Second line.\n---\nBody line\n");
        }
        for (const marker of [">", ">-"]) {
            const output = transformFrontmatter(DOC.replace("description: |", `description: ${marker}`), hostConfig("codex"));
            expect(output).toBe("---\nname: plan\ndescription: |\n  Turns a request into a Plan. Second line.\n---\nBody line\n");
        }
        const host = hostConfig("codex");
        host.frontmatter.keepFields = ["allowed-tools"];
        for (const tools of ["\n  - Bash\n\n  - Read\n", "\n- Bash\n\n- Read\n"]) {
            const input = DOC.replace("\n  - Bash\n", tools);
            expect(transformFrontmatter(input, host)).toContain(`\nallowed-tools:${tools}`);
        }
    });

    test("matches configured field names literally in both modes", () => {
        const input = DOC.replace("preamble-tier: 2", "toolXname: other\ntool.name: keep");
        const claude = hostConfig("claude");
        claude.frontmatter.stripFields = ["tool.name"];
        expect(transformFrontmatter(input, claude)).toBe(input.replace("tool.name: keep\n", ""));
        const codex = hostConfig("codex");
        codex.frontmatter.keepFields = ["tool.name"];
        expect(transformFrontmatter(input, codex)).toContain("tool.name: keep\n");
        expect(transformFrontmatter(input, codex)).not.toContain("toolXname");
    });

    test("an over-limit description fails by default or warns as configured", () => {
        const host = hostConfig("codex");
        host.frontmatter.descriptionLimit = 10;
        expect(() => transformFrontmatter(DOC, host)).toThrow("max 10");
        delete host.frontmatter.descriptionLimitBehavior;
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
            ["unfreeze", "hooks/codex/safety-hook"],
        ] as const) {
            const template = readFileSync(join(ROOT, "skills", skill, "SKILL.md.tmpl"), "utf8");
            const output = rewriteCodexSafetySkill(renderTemplate(template, skill, codex), skill);
            expect(output).toContain(expected);
            expect(output).not.toContain("Claude Code only.");
        }
    });

    test("keeps Careful event and approval instructions specific to each host", () => {
        const template = readFileSync(join(ROOT, "skills/careful/SKILL.md.tmpl"), "utf8");
        const claude = renderTemplate(template, "careful", getHostConfig("claude"));
        const codex = rewriteCodexSafetySkill(renderTemplate(template, "careful", getHostConfig("codex")), "careful");
        const agy = renderTemplate(template, "careful", getHostConfig("agy"));
        expect(agy).toContain("run_command on AGY and Bash on other hosts");
        expect(agy).toContain("`PreToolUse(run_command)`");
        expect(agy).toContain("On hosts that use `PreToolUse(Bash)`, Careful skips non-Bash events");
        expect(codex).toContain("`$HOME/.codex/parax` when unset");
        expect(claude).toContain("malformed nonempty input prompts for approval");
        expect(claude).not.toMatch(/Codex|SessionEnd|careful-approve/);
        expect(codex).toContain("unidentifiable native events block without a token");
        expect(codex).toContain("careful-approve <token>");
        expect(codex).not.toMatch(/Claude|malformed nonempty input prompts for approval/);
    });

    test("fails when an anchor is missing or appears twice", () => {
        const template = readFileSync(join(ROOT, "skills/careful/SKILL.md.tmpl"), "utf8");
        const anchor = renderTemplate(template, "careful", getHostConfig("codex"));
        expect(() => rewriteCodexSafetySkill("nothing here", "careful")).toThrow("missing Codex safety rewrite anchor in careful");
        expect(() => rewriteCodexSafetySkill(anchor + anchor, "careful")).toThrow("duplicate Codex safety rewrite anchor in careful");
    });

    test("Freeze activates before directory input and exposes the correct host lifecycle", () => {
        const template = readFileSync(join(ROOT, "skills/freeze/SKILL.md.tmpl"), "utf8");
        const claude = renderTemplate(template, "freeze", getHostConfig("claude"));
        const codex = rewriteCodexSafetySkill(renderTemplate(template, "freeze", getHostConfig("codex")), "freeze");
        for (const [body, setup] of [[claude, "Confirm that the host mounted"], [codex, 'parax-freeze.ts" activate']] as const) {
            const start = body.indexOf(body === codex ? "Use the trusted native `PreToolUse(Bash|apply_patch)` Hook" : "## Setup");
            expect(start).toBeGreaterThanOrEqual(0);
            const positions = [setup, "### Choose the directory", 'parax-freeze.ts" set'].map((anchor) => body.indexOf(anchor, start));
            for (const position of positions) {
                expect(position).toBeGreaterThanOrEqual(0);
            }
            expect(positions[0]!).toBeLessThan(positions[1]!);
            expect(positions[1]!).toBeLessThan(positions[2]!);
            expect(body).toContain("If the question tool is unavailable");
            expect(body).toContain("New conversations must invoke Freeze again");
            expect(body).toContain("ending this session ends its checks but leaves the shared boundary in place");
            expect(body).not.toMatch(/4097|0700|0600|tool_input\.|permissionDecision/);
        }
        const slug = claude.indexOf('PARAX_STATE_ROOT="$STATE_ROOT" bun "${PARAX_ROOT}/bin/parax-slug.ts"');
        for (const body of [claude, codex]) {
            expect(body).toContain("If `PARAX_STATE_ROOT` is unset or empty, use `$HOME/.parax`");
            expect(body).toContain("current `conversationId`, `slug` and absolute `state_root`");
        }
        expect(codex).toContain("the current session, project and absolute state root");
        expect(slug).toBeGreaterThan(claude.indexOf("### Choose the directory"));
        expect(slug).toBeLessThan(claude.indexOf('parax-freeze.ts" set'));
        const summary = "Restricts Write and Edit on Claude and write_file and edit_file on AGY to one directory.";
        expect(readFileSync(join(ROOT, "skills/freeze/SKILL.md"), "utf8")).toContain(`description: ${summary}`);
        expect(readFileSync(join(ROOT, "llms.txt"), "utf8")).toContain(`[freeze](skills/freeze/SKILL.md): ${summary}`);
        expect(claude).not.toMatch(/Codex|apply_patch|SessionEnd|additionalContext/);
        expect(codex).toContain("from `PARAX_ROOT` or `$HOME/.codex/parax`");
        expect(renderTemplate(template, "freeze", getHostConfig("agy"))).toContain("Freeze restricts `write_file` and `edit_file` on AGY");
        expect(codex).toContain("PreToolUse(Bash|apply_patch)");
        expect(codex).toContain("hookSpecificOutput.additionalContext");
        expect(codex).toContain("available native question tool");
        expect(codex).toContain("SessionEnd removes this session's safety records");
        expect(codex).not.toMatch(/mounted this Skill|use AskUserQuestion|bin\/parax-slug\.ts/);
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
        expect(renderTemplate(template, "unfreeze", getHostConfig("agy"))).toContain("On AGY, the boundary no longer restricts `write_file` and `edit_file`");
        expect(claude).toContain("Normal Write/Edit checks");
        for (const body of [claude, codex]) {
            expect(body).toContain("If `PARAX_STATE_ROOT` is unset or empty, use `$HOME/.parax`");
            expect(body).toContain("A nonempty value must be absolute");
        }
        expect(codex).toContain("set by `$parax-freeze`");
        expect(codex).toContain("Normal apply_patch checks");
        expect(claude).not.toMatch(/apply_patch|Codex|safety-hook/);
        expect(codex).not.toMatch(/Write\/Edit|Edit and Write Hooks|Claude Code only/);
        expect(codex).not.toContain("`/freeze`");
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
        expect(condenseOpenAIShortDescription("\n\nReviews   the current diff\nfor risk.\n\nSecond paragraph."))
            .toBe("Reviews the current diff for risk.");
        expect(condenseOpenAIShortDescription("Review the generated doc notes/scripts/host-document-transformations.md before publishing."))
            .toBe("Review the generated doc...");
        const prefix = "a".repeat(60) + "😀";
        expect(condenseOpenAIShortDescription(prefix + "bbbb")).toBe(prefix + "...");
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
    test("AGY uses plugin skills and its own runtime", () => {
        const host = getHostConfig("agy");
        expect(rewriteCrossSkillPaths("${PARAX_ROOT}/skills/plan/SKILL.md", host))
            .toBe("${PARAX_SKILLS_ROOT:-$HOME/.gemini/config/plugins/parax/skills}/parax-plan/SKILL.md");
        expect(applyPathRewrites("Read ${PARAX_ROOT}/bin/parax-agent.ts and CLAUDE.md", host))
            .toBe("Read ${PARAX_ROOT:-$HOME/.parax/agy-runtime}/bin/parax-agent.ts and AGENTS.md");
    });

    test.each(["codex", "agy"])("%s preserves review exclusions while rewriting real installation paths", (name) => {
        const host = getHostConfig(name);
        for (const skill of ["codex", "plan"]) {
            const template = readFileSync(join(ROOT, "skills", skill, "SKILL.md.tmpl"), "utf8");
            const rendered = renderTemplate(template, skill, host);
            const exclusion = skill === "codex" ? "a top-level `.claude/skills/`, or `agents/openai.yaml`"
                : "or at .claude/skills/ or agents/openai.yaml";
            const output = applyPathRewrites(`${rendered}\nRead .claude/skills/x.`, host);
            expect(output, skill).toContain("~/.gemini/");
            expect(output.includes(exclusion), skill).toBe(true);
            expect(output).toEndWith(`Read ${host.hostSubdir}/skills/x.`);
        }
    });

    test("points cross-Skill paths at the installed Skill root", () => {
        const source = "${PARAX_ROOT}/skills/plan/SKILL.md";
        const installed = "${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-plan/SKILL.md";
        expect(rewriteCrossSkillPaths(`Edit ${source}.tmpl or ${source}~. Read ${source}.`, getHostConfig("codex")))
            .toBe(`Edit ${source}.tmpl or ${source}~. Read ${installed}.`);
        const fallback = hostConfig("codex");
        delete fallback.install.globalSkillRoot;
        expect(rewriteCrossSkillPaths(`Read ${source}.`, fallback))
            .toBe("Read ${PARAX_SKILLS_ROOT:-$HOME/.codex}/parax-plan/SKILL.md.");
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
