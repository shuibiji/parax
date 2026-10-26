/**
 * @fileoverview 验证宿主配置、文档变换和隔离构建产物
 */
import {describe, test, expect} from "bun:test";
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ALL_HOST_CONFIGS, getHostConfig, resolveHostArg} from "../hosts";
import {validateAllConfigs, validateHostConfig} from "../scripts/host-config.ts";
import {reconcileClaudeOrphans, renderTemplate} from "../scripts/gen-skill-docs.ts";
import {
    externalSkillName,
    generatedSkillName,
    rewriteClaudeSkillInvocations,
    rewriteCodexSkillInvocations,
    extractNameAndDescription,
    transformFrontmatter,
    condenseOpenAIShortDescription,
    formatOpenAIDisplayName,
    generateOpenAIYaml,
    applyPathRewrites,
} from "../scripts/host-docs.ts";

const ROOT = join(import.meta.dir, "..");

describe("host configuration registry", () => {
    test("validates every registered host configuration", () => {
        expect(validateAllConfigs(ALL_HOST_CONFIGS)).toEqual([]);
    });

    test("rejects uppercase names and unknown linking strategies", () => {
        const bad = {...getHostConfig("claude"), name: "Bad Name", install: {prefixable: true, linkingStrategy: "zip" as never}};
        const errors = validateHostConfig(bad);
        expect(errors.some((e) => e.includes("name"))).toBe(true);
        expect(errors.some((e) => e.includes("linkingStrategy"))).toBe(true);
    });

    test("rejects unknown hosts and resolves registered aliases", () => {
        expect(() => getHostConfig("clade")).toThrow(/Valid hosts: claude, codex/);
        expect(resolveHostArg("codex")).toBe("codex");
        expect(() => resolveHostArg("gpt")).toThrow(/Unknown host/);
        // 两个宿主都没有登记别名，临时登记一个验证别名解析
        const codex = getHostConfig("codex");
        const aliases = codex.cliAliases;
        codex.cliAliases = ["agents"];
        try {
            expect(resolveHostArg("agents")).toBe("codex");
        } finally {
            codex.cliAliases = aliases;
        }
    });

    test("rejects prototype-chain property names as hosts", () => {
        // 原型链名称不得绕过宿主注册表校验
        for (const name of ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"]) {
            expect(() => getHostConfig(name), `getHostConfig("${name}") accepted a prototype property`)
                .toThrow(/Unknown host/);
            expect(() => resolveHostArg(name), `resolveHostArg("${name}") accepted a prototype property`)
                .toThrow(/Unknown host/);
        }
    });
});

describe("external host document transforms", () => {
    const FM = `---
name: demo
description: |
  Line one of the description.
  Line two with detail.
allowed-tools:
  - Bash
when_to_use: |
  Use when the user wants a focused host transformation test.
preamble-tier: 2
metadata:
  version: "1.0.0"
---
Body text here.
`;

    test("allowlist keeps name and description while denylist strips configured fields", () => {
        const codex = getHostConfig("codex");
        const out = transformFrontmatter(FM, codex);
        expect(out).toContain("name: demo");
        expect(out).toContain("Line one of the description.");
        expect(out).not.toContain("allowed-tools");
        expect(out).not.toContain("when_to_use");
        expect(out).not.toContain("preamble-tier");
        expect(out).not.toContain("metadata:");
        expect(out).toContain("Body text here.");

        const claude = transformFrontmatter(FM, getHostConfig("claude"));
        expect(claude).toContain("allowed-tools");
        expect(claude).toContain("when_to_use");
        expect(claude).toContain('version: "1.0.0"');
        expect(claude).not.toContain("preamble-tier");
    });

    test("enforces the Codex description limit", () => {
        const long = FM.replace("Line one of the description.", "x".repeat(1100));
        expect(() => transformFrontmatter(long, getHostConfig("codex"))).toThrow(/1024/);
    });

    test("condenses valid Codex descriptions and generates invocable metadata", () => {
        const unchanged = "Review an existing Plan through every required review gate.";
        expect(condenseOpenAIShortDescription(unchanged)).toBe(unchanged);

        const condensed = condenseOpenAIShortDescription("word ".repeat(60));
        expect(condensed.length).toBeGreaterThanOrEqual(25);
        expect(condensed.length).toBeLessThanOrEqual(64);
        expect(condensed.endsWith("...")).toBe(true);
        expect(() => condenseOpenAIShortDescription("Too short.")).toThrow(/at least 25/);

        const yaml = generateOpenAIYaml(
            formatOpenAIDisplayName("parax-demo"),
            "parax-demo",
            "Run a focused demo for the selected repository task.",
        );
        expect(yaml).toBe(
            "interface:\n"
            + "  display_name: \"ParaX Demo\"\n"
            + "  short_description: \"Run a focused demo for the selected repository task.\"\n"
            + "  default_prompt: \"Use $parax-demo for this task.\"\n"
            + "policy:\n"
            + "  allow_implicit_invocation: true\n",
        );
    });

    test("prefixes external Skill names once and applies configured path rewrites", () => {
        expect(externalSkillName("plan")).toBe("parax-plan");
        expect(externalSkillName("parax-custom")).toBe("parax-custom");
        const codex = getHostConfig("codex");
        expect(generatedSkillName("plan", codex)).toBe("parax-plan");
        expect(generatedSkillName("upgrade", codex)).toBe("parax-upgrade");
        expect(generatedSkillName("plan", getHostConfig("claude"))).toBe("parax-plan");
        expect(generatedSkillName("upgrade", getHostConfig("claude"))).toBe("parax-upgrade");
        const rewritten = applyPathRewrites("run ${PARAX_ROOT}/bin/x.ts now", codex);
        expect(rewritten).not.toContain("${PARAX_ROOT}/bin/x.ts");
        expect(rewritten).toContain("PARAX_ROOT:-$HOME/.codex/parax");
    });

    test("Claude invocation rewriting namespaces skills without changing script paths", () => {
        const content = [
            "/parax-plan",
            "/parax-plan-review",
            "/parax-upgrade",
            "${PARAX_ROOT}/bin/parax-plan.ts",
            "${PARAX_ROOT}/bin/parax-codex.ts",
        ].join("\n");
        expect(rewriteClaudeSkillInvocations(
            content,
            ["plan", "plan-review", "upgrade"],
        )).toBe([
            "/parax:plan",
            "/parax:plan-review",
            "/parax:upgrade",
            "${PARAX_ROOT}/bin/parax-plan.ts",
            "${PARAX_ROOT}/bin/parax-codex.ts",
        ].join("\n"));
    });

    test("Codex invocation rewriting uses dollar-prefixed Skill names", () => {
        const content = [
            "/parax-plan",
            "/parax-plan-review",
            "/parax-upgrade",
            "${PARAX_ROOT}/bin/parax-plan.ts",
        ].join("\n");
        expect(rewriteCodexSkillInvocations(
            content,
            ["plan", "plan-review", "upgrade"],
        )).toBe([
            "$parax-plan",
            "$parax-plan-review",
            "$parax-upgrade",
            "${PARAX_ROOT}/bin/parax-plan.ts",
        ].join("\n"));
    });

    test("extracts multiline description blocks", () => {
        const {name, description} = extractNameAndDescription(FM);
        expect(name).toBe("demo");
        expect(description).toContain("Line two with detail.");
    });

    test("rejects prototype-chain names as registered placeholders", () => {
        for (const name of ["toString", "constructor", "hasOwnProperty"]) {
            expect(() => renderTemplate(`---\npreamble-tier: 1\n---\n{{${name}}}`, "demo", getHostConfig("claude")))
                .toThrow(new RegExp(`unknown placeholder \\{\\{${name}\\}\\}`));
        }
    });

    test("keeps Claude builds independent from the session PARAX_ROOT", () => {
        const previous = process.env["PARAX_ROOT"];
        process.env["PARAX_ROOT"] = "/tmp/unrelated-runtime";
        try {
            const out = renderTemplate("---\npreamble-tier: 1\n---\n{{PREAMBLE}}", "demo", getHostConfig("claude"));
            expect(out).toContain("${PARAX_ROOT}/bin/");
            expect(out).not.toContain("/tmp/unrelated-runtime");
        } finally {
            if (previous === undefined) {
                delete process.env["PARAX_ROOT"];
            } else {
                process.env["PARAX_ROOT"] = previous;
            }
        }
    });
});

describe("Claude generated artifact ownership", () => {
    test("reports generated Skill and section orphans without changing any file", () => {
        const root = mkdtempSync(join(tmpdir(), "parax-claude-orphans-"));
        const skillsRoot = join(root, "skills");
        try {
            const active = join(skillsRoot, "active");
            const activeSections = join(active, "sections");
            mkdirSync(activeSections, {recursive: true});
            writeFileSync(join(active, "SKILL.md.tmpl"), "---\nname: active\n---\n");
            writeFileSync(
                join(active, "SKILL.md"),
                "<!-- AUTO-GENERATED from active/SKILL.md.tmpl — do not edit directly -->\n",
            );
            writeFileSync(join(activeSections, "kept.md.tmpl"), "kept\n");
            writeFileSync(
                join(activeSections, "kept.md"),
                "<!-- AUTO-GENERATED from active/sections/kept.md.tmpl — do not edit directly -->\n",
            );
            writeFileSync(
                join(activeSections, "orphan.md"),
                "<!-- AUTO-GENERATED from active/sections/orphan.md.tmpl — do not edit directly -->\n",
            );
            writeFileSync(join(activeSections, "notes.md"), "user-authored\n");

            const legacy = join(skillsRoot, "legacy");
            mkdirSync(legacy, {recursive: true});
            writeFileSync(
                join(legacy, "SKILL.md"),
                "---\nname: legacy\n---\n<!-- AUTO-GENERATED from legacy/SKILL.md.tmpl — do not edit directly -->\n",
            );

            const unowned = join(skillsRoot, "unowned");
            mkdirSync(unowned, {recursive: true});
            writeFileSync(join(unowned, "SKILL.md"), "user-authored\n");

            const excluded = join(skillsRoot, "excluded");
            const excludedSections = join(excluded, "sections");
            mkdirSync(excludedSections, {recursive: true});
            writeFileSync(join(excluded, "SKILL.md.tmpl"), "---\nname: excluded\n---\n");
            writeFileSync(
                join(excluded, "SKILL.md"),
                "---\nname: excluded\n---\n<!-- AUTO-GENERATED from excluded/SKILL.md.tmpl — do not edit directly -->\n",
            );
            writeFileSync(join(excludedSections, "part.md.tmpl"), "part\n");
            writeFileSync(
                join(excludedSections, "part.md"),
                "<!-- AUTO-GENERATED from excluded/sections/part.md.tmpl — do not edit directly -->\n",
            );

            const expected = [
                "active/sections/orphan.md",
                "excluded/SKILL.md",
                "excluded/sections/part.md",
                "legacy/SKILL.md",
            ];
            expect(reconcileClaudeOrphans(skillsRoot, new Set(["active"]))).toEqual(expected);
            for (const relative of expected) {
                expect(existsSync(join(skillsRoot, relative))).toBe(true);
            }
            expect(reconcileClaudeOrphans(skillsRoot, new Set(["active", "excluded"])))
                .toEqual(["active/sections/orphan.md", "legacy/SKILL.md"]);
            expect(existsSync(join(active, "SKILL.md"))).toBe(true);
            expect(existsSync(join(activeSections, "kept.md"))).toBe(true);
            expect(existsSync(join(activeSections, "notes.md"))).toBe(true);
            expect(existsSync(join(unowned, "SKILL.md"))).toBe(true);
        } finally {
            rmSync(root, {recursive: true, force: true});
        }
    });
});

describe("external host end-to-end build", () => {
    test("Codex output stays isolated and leaves canonical Skills unchanged", () => {
        const outputRoot = mkdtempSync(join(tmpdir(), "parax-host-build-"));
        const before = Bun.spawnSync(["git", "status", "--short", "skills/"], {
            cwd: ROOT,
            stdout: "pipe",
        }).stdout.toString().trim();
        try {
            const build = Bun.spawnSync(["bun", "scripts/gen-skill-docs.ts"], {
                cwd: ROOT,
                env: {
                    ...process.env,
                    PARAX_GENERATED_ROOT: outputRoot,
                    PARAX_HOST: "codex",
                },
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(build.exitCode).toBe(0);
            expect(readdirSync(outputRoot).sort()).toEqual([".agents", "docs", "llms.txt"]);
            expect(readdirSync(join(outputRoot, ".agents"))).toEqual(["skills"]);
            expect(readdirSync(join(outputRoot, "docs"))).toEqual(["TODOS-format.md"]);

            const generatedSkills = join(outputRoot, ".agents", "skills");
            const planMd = join(generatedSkills, "parax-plan", "SKILL.md");
            expect(existsSync(planMd)).toBe(true);
            const content = readFileSync(planMd, "utf8");
            const inodeBefore = statSync(planMd).ino;
            expect(content).toContain("AUTO-GENERATED");
            expect(content).toContain("name: parax-plan");
            expect(content).not.toContain("${PARAX_ROOT}/");
            expect(content).toContain("${PARAX_ROOT:-$HOME/.codex/parax}");
            expect(content).toContain("invoke $parax-plan");
            expect(content).not.toContain("/parax:plan");
            expect(content).not.toContain("preamble-tier");
            expect(content).not.toContain("allowed-tools");
            expect(content).not.toContain("when_to_use");
            expect(content).not.toContain("metadata:");
            const openAIPath = join(
                generatedSkills,
                "parax-plan",
                "agents",
                "openai.yaml",
            );
            expect(existsSync(openAIPath)).toBe(true);
            const openAI = readFileSync(openAIPath, "utf8");
            const shortDescription = openAI.match(/^  short_description: (.+)$/m)?.[1];
            expect(shortDescription).toBeDefined();
            const decodedShortDescription = JSON.parse(shortDescription!);
            expect(decodedShortDescription.length).toBeGreaterThanOrEqual(25);
            expect(decodedShortDescription.length).toBeLessThanOrEqual(64);
            expect(openAI).toContain('display_name: "ParaX Plan"');
            expect(openAI).toContain('default_prompt: "Use $parax-plan for this task."');

            const builtSkills = readdirSync(generatedSkills).sort();
            expect(builtSkills).toHaveLength(26);
            for (const skill of builtSkills) {
                const generatedSkillDir = join(generatedSkills, skill);
                expect(readdirSync(generatedSkillDir).sort(), `${skill} file set changed`)
                    .toEqual(["SKILL.md", "agents"]);
                expect(readdirSync(join(generatedSkillDir, "agents")), `${skill} metadata file set changed`)
                    .toEqual(["openai.yaml"]);
                const skillContent = readFileSync(join(generatedSkillDir, "SKILL.md"), "utf8");
                expect(skillContent.includes("\r"), `${skill} contains CR bytes`).toBe(false);
                expect(skillContent.endsWith("\n"), `${skill} lacks final LF`).toBe(true);
                expect(skillContent.endsWith("\n\n"), `${skill} has extra final LF`).toBe(false);
                const frontmatterMatch = skillContent.match(/^---\n([\s\S]*?)\n---\n/);
                expect(frontmatterMatch, `${skill} frontmatter is missing`).not.toBeNull();
                const parsedFrontmatter = Bun.YAML.parse(frontmatterMatch![1]!) as Record<string, unknown>;
                expect(Object.keys(parsedFrontmatter), `${skill} frontmatter field order changed`)
                    .toEqual(["name", "description"]);
                expect(parsedFrontmatter["name"]).toBe(skill);
                expect(typeof parsedFrontmatter["description"]).toBe("string");
                expect(skillContent, `${skill} retains Claude-only frontmatter`).not.toMatch(
                    /^(?:allowed-tools|when_to_use|preamble-tier|metadata):/m,
                );
                const metadataContent = readFileSync(
                    join(generatedSkillDir, "agents", "openai.yaml"),
                    "utf8",
                );
                expect(metadataContent.includes("\r"), `${skill} metadata contains CR bytes`).toBe(false);
                expect(metadataContent.endsWith("\n"), `${skill} metadata lacks final LF`).toBe(true);
                expect(metadataContent.endsWith("\n\n"), `${skill} metadata has extra final LF`).toBe(false);
                const parsedMetadata = Bun.YAML.parse(metadataContent) as Record<string, unknown>;
                expect(Object.keys(parsedMetadata), `${skill} metadata root field order changed`)
                    .toEqual(["interface", "policy"]);
                expect(
                    Object.keys(parsedMetadata["interface"] as Record<string, unknown>),
                    `${skill} interface field order changed`,
                ).toEqual(["display_name", "short_description", "default_prompt"]);
                expect(
                    Object.keys(parsedMetadata["policy"] as Record<string, unknown>),
                    `${skill} policy field order changed`,
                ).toEqual(["allow_implicit_invocation"]);
                expect(parsedMetadata["policy"]).toEqual({allow_implicit_invocation: true});
                const shortLine = metadataContent.match(/^  short_description: (.+)$/m)?.[1];
                expect(shortLine, `${skill} short_description is missing`).toBeDefined();
                const shortValue = JSON.parse(shortLine!) as string;
                expect(shortValue.length, `${skill} short_description is too short`)
                    .toBeGreaterThanOrEqual(25);
                expect(shortValue.length, `${skill} short_description is too long`)
                    .toBeLessThanOrEqual(64);
                const promptLine = metadataContent.match(/^  default_prompt: (.+)$/m)?.[1];
                expect(promptLine, `${skill} default_prompt is missing`).toBeDefined();
                expect(JSON.parse(promptLine!)).toBe(`Use $${skill} for this task.`);
            }
            expect(existsSync(join(
                generatedSkills,
                externalSkillName("codex"),
            ))).toBe(false);
            for (const included of ["careful", "freeze", "unfreeze"]) {
                expect(existsSync(join(generatedSkills, externalSkillName(included)))).toBe(true);
            }
            expect(existsSync(join(generatedSkills, "plan"))).toBe(false);

            const repeated = Bun.spawnSync(["bun", "scripts/gen-skill-docs.ts"], {
                cwd: ROOT,
                env: {
                    ...process.env,
                    PARAX_GENERATED_ROOT: outputRoot,
                    PARAX_HOST: "codex",
                },
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(repeated.exitCode, repeated.stderr.toString()).toBe(0);
            expect(readFileSync(planMd, "utf8")).toBe(content);
            expect(statSync(planMd).ino).not.toBe(inodeBefore);

            const after = Bun.spawnSync(["git", "status", "--short", "skills/"], {
                cwd: ROOT,
                stdout: "pipe",
            }).stdout.toString().trim();
            expect(after).toBe(before);
        } finally {
            rmSync(outputRoot, {recursive: true, force: true});
        }
    });
});
