/**
 * @fileoverview 验证宿主配置、文档变换和隔离构建产物
 */
import {describe, test, expect} from "bun:test";
import {existsSync, mkdtempSync, readFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ALL_HOST_CONFIGS, getHostConfig, resolveHostArg} from "../hosts";
import {validateAllConfigs, validateHostConfig} from "../scripts/host-config.ts";
import {renderTemplate} from "../scripts/gen-skill-docs.ts";
import {
    externalSkillName,
    generatedSkillName,
    rewriteClaudeSkillInvocations,
    rewriteCodexSkillInvocations,
    extractNameAndDescription,
    transformFrontmatter,
    extractHookSafetyProse,
    condenseOpenAIShortDescription,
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
preamble-tier: 2
---
Body text here.
`;

    test("allowlist keeps name and description while denylist strips configured fields", () => {
        const codex = getHostConfig("codex");
        const out = transformFrontmatter(FM, codex);
        expect(out).toContain("name: demo");
        expect(out).toContain("Line one of the description.");
        expect(out).not.toContain("allowed-tools");
        expect(out).not.toContain("preamble-tier");
        expect(out).toContain("Body text here.");

        const denylist = {...getHostConfig("claude"), frontmatter: {mode: "denylist" as const, stripFields: ["preamble-tier"]}};
        const out2 = transformFrontmatter(FM, denylist);
        expect(out2).toContain("allowed-tools");
        expect(out2).not.toContain("preamble-tier");
    });

    test("enforces the Codex description limit", () => {
        const long = FM.replace("Line one of the description.", "x".repeat(1100));
        expect(() => transformFrontmatter(long, getHostConfig("codex"))).toThrow(/1024/);
    });

    test("extracts hook safety prose and returns null without hooks", () => {
        const careful = readFileSync(join(ROOT, "skills", "careful", "SKILL.md.tmpl"), "utf8");
        const prose = extractHookSafetyProse(careful);
        expect(prose).toContain("Safety Advisory");
        expect(prose).toContain("bash commands");
        expect(extractHookSafetyProse(FM)).toBeNull();
    });

    test("condenses short descriptions and generates openai metadata", () => {
        const short = condenseOpenAIShortDescription("word ".repeat(60));
        expect(short.length).toBeLessThanOrEqual(120);
        expect(short.endsWith("...")).toBe(true);
        const yaml = generateOpenAIYaml("parax-demo", "Does demo things.");
        expect(yaml).toContain('display_name: "parax-demo"');
        expect(yaml).toContain("allow_implicit_invocation: true");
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
            "${PARAX_ROOT}/bin/parax-plan-artifact.ts",
            "${PARAX_ROOT}/bin/parax-codex.ts",
        ].join("\n");
        expect(rewriteClaudeSkillInvocations(
            content,
            ["plan", "plan-review", "upgrade"],
        )).toBe([
            "/parax:plan",
            "/parax:plan-review",
            "/parax:upgrade",
            "${PARAX_ROOT}/bin/parax-plan-artifact.ts",
            "${PARAX_ROOT}/bin/parax-codex.ts",
        ].join("\n"));
    });

    test("Codex invocation rewriting uses dollar-prefixed Skill names", () => {
        const content = [
            "/parax-plan",
            "/parax-plan-review",
            "/parax-upgrade",
            "${PARAX_ROOT}/bin/parax-plan-artifact.ts",
        ].join("\n");
        expect(rewriteCodexSkillInvocations(
            content,
            ["plan", "plan-review", "upgrade"],
        )).toBe([
            "$parax-plan",
            "$parax-plan-review",
            "$parax-upgrade",
            "${PARAX_ROOT}/bin/parax-plan-artifact.ts",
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

            const generatedSkills = join(outputRoot, ".agents", "skills");
            const planMd = join(generatedSkills, "parax-plan", "SKILL.md");
            expect(existsSync(planMd)).toBe(true);
            const content = readFileSync(planMd, "utf8");
            expect(content).toContain("AUTO-GENERATED");
            expect(content).toContain("name: parax-plan");
            expect(content).not.toContain("${PARAX_ROOT}/");
            expect(content).toContain("${PARAX_ROOT:-$HOME/.codex/parax}");
            expect(content).toContain("invoke $parax-plan");
            expect(content).not.toContain("/parax:plan");
            expect(content).not.toContain("preamble-tier");
            expect(existsSync(join(
                generatedSkills,
                "parax-plan",
                "agents",
                "openai.yaml",
            ))).toBe(true);
            expect(existsSync(join(
                generatedSkills,
                externalSkillName("codex"),
            ))).toBe(false);
            for (const included of ["careful", "freeze", "unfreeze"]) {
                expect(existsSync(join(generatedSkills, externalSkillName(included)))).toBe(true);
            }
            expect(existsSync(join(generatedSkills, "plan"))).toBe(false);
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
