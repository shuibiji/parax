/**
 * @fileoverview 验证宿主注册表、隔离构建和三宿主共用的技能清单
 */
import {describe, test, expect} from "bun:test";
import {
    existsSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {getHostConfig} from "../hosts";
import {templateDirectories} from "../scripts/gen-llms-txt.ts";
import {externalSkillName} from "../scripts/host-docs.ts";

const ROOT = join(import.meta.dir, "..");

describe("host configuration registry", () => {
    test("resolves registered host names and rejects unknown hosts", () => {
        expect(() => getHostConfig("clade")).toThrow(/Valid hosts: claude, codex, agy/);
        expect(getHostConfig("codex").name).toBe("codex");
        expect(getHostConfig("agy").name).toBe("agy");
        expect(() => getHostConfig("gpt")).toThrow(/Unknown host/);
    });

    test("rejects prototype-chain property names as hosts", () => {
        for (const name of ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"]) {
            expect(() => getHostConfig(name), `getHostConfig("${name}") accepted a prototype property`)
                .toThrow(/Unknown host/);
        }
    });
});

/**
 * 记录技能目录里每个文件的相对路径和完整内容
 */
function skillSnapshot(): Map<string, string> {
    const files = new Map<string, string>();
    for (const file of new Bun.Glob("skills/**/*").scanSync({cwd: ROOT, dot: true, onlyFiles: true})) {
        files.set(file, readFileSync(join(ROOT, file), "utf8"));
    }
    return files;
}

describe("external host end-to-end build", () => {
    test("Codex output stays isolated and leaves canonical Skills unchanged", () => {
        const outputRoot = mkdtempSync(join(tmpdir(), "parax-host-build-"));
        try {
            const before = skillSnapshot();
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
            const content = readFileSync(planMd, "utf8");
            const inodeBefore = statSync(planMd).ino;
            expect(content).toContain("AUTO-GENERATED");
            expect(content).toContain("name: parax-plan");
            expect(content).not.toContain("${PARAX_ROOT}/");
            expect(content).toContain("${PARAX_ROOT:-$HOME/.parax/runtimes/codex}");
            expect(content).toMatch(/invoke \$parax-plan(?=$|\s)/m);
            expect(content).not.toContain("/parax:plan");
            const openAIPath = join(
                generatedSkills,
                "parax-plan",
                "agents",
                "openai.yaml",
            );
            const openAI = readFileSync(openAIPath, "utf8");
            expect(openAI).toContain('display_name: "ParaX Plan"');

            const builtSkills = readdirSync(generatedSkills).sort();
            const templates = templateDirectories(ROOT);
            const published = readdirSync(join(ROOT, "skills"), {withFileTypes: true})
                .filter(entry => entry.isDirectory() && existsSync(join(ROOT, "skills", entry.name, "SKILL.md")))
                .map(entry => entry.name).sort();
            expect(published).toHaveLength(29);
            expect(published).toEqual(templates);
            expect(builtSkills).toEqual(templates.map(externalSkillName).sort());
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
                expect([...shortValue].length, `${skill} short_description is too short`)
                    .toBeGreaterThanOrEqual(25);
                expect([...shortValue].length, `${skill} short_description is too long`)
                    .toBeLessThanOrEqual(64);
                const promptLine = metadataContent.match(/^  default_prompt: (.+)$/m)?.[1];
                expect(promptLine, `${skill} default_prompt is missing`).toBeDefined();
                expect(JSON.parse(promptLine!)).toBe(`Use $${skill} for this task.`);
            }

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

            expect(skillSnapshot()).toEqual(before);
        } finally {
            rmSync(outputRoot, {recursive: true, force: true});
        }
    });
});
