/**
 * @fileoverview 验证构建入口的占位替换、前言等级核对、宿主产物维护和构建规则
 */
import {afterEach, describe, expect, test} from "bun:test";
import {cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {getHostConfig} from "../hosts/index.ts";
import {templateDirectories} from "../scripts/gen-llms-txt.ts";
import {buildExternalSkill, renderTemplate, skillPreambleContractErrors} from "../scripts/gen-skill-docs.ts";
import {genTodosFormat} from "../scripts/resolvers/gen-todos-policy.ts";

const ROOT = join(import.meta.dir, "..");
const SCRIPT = join(ROOT, "scripts", "gen-skill-docs.ts");
const dirs: string[] = [];

/**
 * 创建测试结束后自动删除的临时目录
 */
function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "parax-gen-skill-docs-"));
    dirs.push(dir);
    return dir;
}

/**
 * 在临时输出目录里运行构建入口
 * @param args 命令行参数
 * @param outputRoot 非 Claude 宿主的输出根目录
 */
function runBuild(args: string[], outputRoot: string) {
    const env: Record<string, string> = {...process.env as Record<string, string>};
    delete env["PARAX_STATE_ROOT"];
    const result = Bun.spawnSync([process.execPath, SCRIPT, ...args], {
        cwd: ROOT,
        env: {...env, PARAX_HOST: "codex", PARAX_GENERATED_ROOT: outputRoot},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

// 简洁构建会改动的前言段标题，Writing Style 另按标题开头判断
const TERSE_ONLY = ["## Completeness", "## Confusion Protocol", "## Context Health (soft directive)"];

/**
 * 判断一节是否属于简洁模式会改动的前言段
 * @param section 以标题开头的一节文字
 */
function terseChanged(section: string): boolean {
    const heading = section.split("\n")[0]!;
    return heading.startsWith("## Writing Style") || TERSE_ONLY.includes(heading);
}

/**
 * 核对简洁模式只改动约定的前言段
 * @param before 默认模式生成的各节
 * @param after 简洁模式生成的各节
 */
function expectTerseSections(before: string[], after: string[]): void {
    expect(before.filter(terseChanged)).toHaveLength(4);
    expect(after.filter((section) => !terseChanged(section))).toEqual(before.filter((section) => !terseChanged(section)));
    const changed = after.filter(terseChanged);
    expect(changed.map((section) => section.split("\n")[0])).toEqual(["## Writing Style"]);
    const defaultStyle = before.find((section) => section.startsWith("## Writing Style"))!;
    const defaultBody = defaultStyle.split("\n").slice(1).join("\n").trim();
    const terseBody = changed[0]!.split("\n").slice(1).join("\n").trim();
    expect(terseBody).not.toBe("");
    expect(terseBody).not.toBe(defaultBody);
}

afterEach(() => {
    for (const dir of dirs.splice(0)) {
        rmSync(dir, {recursive: true, force: true});
    }
});

describe("renderTemplate", () => {
    test("replaces a registered placeholder with its generator output", () => {
        const output = renderTemplate("before {{BENEFITS_FROM}} after", "plan-review");
        expect(output).not.toContain("{{");
        expect(output.startsWith("before ")).toBe(true);
    });

    test("replaces a host-suppressed placeholder with nothing", () => {
        const output = renderTemplate("A{{REVIEW_ADVERSARIAL_STEP}}B", "review", getHostConfig("codex"));
        expect(output).toBe("AB");
    });

    test("rejects unknown names, including prototype names", () => {
        expect(() => renderTemplate("{{NOT_A_PLACEHOLDER}}", "plan")).toThrow("unknown placeholder {{NOT_A_PLACEHOLDER}}");
        expect(() => renderTemplate("{{constructor}}", "plan")).toThrow("unknown placeholder {{constructor}}");
    });

    test("rejects text that still contains placeholder braces", () => {
        expect(() => renderTemplate("{{ broken", "plan")).toThrow("unresolved placeholders");
    });
});

describe("skillPreambleContractErrors", () => {
    test("accepts a template that matches the fixed tier", () => {
        expect(skillPreambleContractErrors("---\npreamble-tier: 2\n---\n{{PREAMBLE}}\n", "learn")).toEqual([]);
    });

    test("reports a tier mismatch and a wrong placeholder count", () => {
        const errors = skillPreambleContractErrors("---\npreamble-tier: 1\n---\nno placeholder\n", "learn");
        expect(errors).toContain("learn: expected preamble-tier 2, found 1");
        expect(errors).toContain("learn: expected 1 PREAMBLE placeholder, found 0");
    });

    test("rejects invalid complete tier values instead of accepting their prefixes", () => {
        for (const value of ["2.5", "2junk", "1.0", "1oops", "", "two", "3", "02"]) {
            const template = `---\npreamble-tier: ${value}\n---\n{{PREAMBLE}}\n`;
            expect(skillPreambleContractErrors(template, "plan"), value).not.toEqual([]);
            expect(skillPreambleContractErrors(template, "learn"), value).not.toEqual([]);
        }
        for (const value of ["", "two", "2junk"]) {
            expect(skillPreambleContractErrors(`---\npreamble-tier: ${value}\n---\n`, "bdd"), value)
                .not.toEqual([]);
        }
        expect(skillPreambleContractErrors("---\npreamble-tier: 2  \n---\n{{PREAMBLE}}\n", "plan"))
            .toEqual([]);
        expect(skillPreambleContractErrors("---\nname: bdd\n---\n\nExample:\n```yaml\npreamble-tier: 2\n```\n", "bdd")).toEqual([]);
    });

    test("reports a Skill without a fixed assignment", () => {
        expect(skillPreambleContractErrors("", "unregistered")).toEqual(["unregistered: missing fixed preamble assignment"]);
    });
});

describe("Codex output maintenance", () => {
    test("writes prefixed Skills with metadata and skips the codex Skill", () => {
        const root = tempDir();
        const result = runBuild([], root);
        expect(result.exitCode, result.stderr).toBe(0);
        const plan = readFileSync(join(root, ".agents", "skills", "parax-plan", "SKILL.md"), "utf8");
        expect(plan.match(/^<!-- Regenerate: .*$/m)?.[0]).toContain("PARAX_GENERATED_ROOT");
        expect(existsSync(join(root, ".agents", "skills", "parax-plan", "agents", "openai.yaml"))).toBe(true);
        expect(existsSync(join(root, ".agents", "skills", "parax-codex"))).toBe(false);
        expect(readFileSync(join(root, "llms.txt"), "utf8")).toBe(readFileSync(join(ROOT, "llms.txt"), "utf8"));
        const expectedFormat = genTodosFormat().replace(/\r\n?/g, "\n").replace(/\n*$/, "\n");
        expect(readFileSync(join(root, "docs", "TODOS-format.md"), "utf8")).toBe(expectedFormat);
    });

    test("keeps retired generated directories in a normal build and reports only those in a dry run", () => {
        const root = tempDir();
        const skills = join(root, ".agents", "skills");
        mkdirSync(join(skills, "parax-retired"), {recursive: true});
        writeFileSync(
            join(skills, "parax-retired", "SKILL.md"),
            "---\nname: parax-retired\n---\n<!-- AUTO-GENERATED from retired/SKILL.md.tmpl — do not edit directly -->\n",
        );
        mkdirSync(join(skills, "parax-hand-written"), {recursive: true});
        writeFileSync(join(skills, "parax-hand-written", "SKILL.md"), "user-authored\n");
        mkdirSync(join(skills, "other-tool"), {recursive: true});
        writeFileSync(
            join(skills, "other-tool", "SKILL.md"),
            "<!-- AUTO-GENERATED from other/SKILL.md.tmpl — do not edit directly -->\n",
        );
        const result = runBuild([], root);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(existsSync(join(skills, "parax-retired", "SKILL.md"))).toBe(true);
        expect(readFileSync(join(skills, "parax-hand-written", "SKILL.md"), "utf8")).toBe("user-authored\n");
        expect(existsSync(join(skills, "other-tool", "SKILL.md"))).toBe(true);
        const checked = runBuild(["--dry-run"], root);
        expect(checked.exitCode).toBe(1);
        expect(checked.stderr).toContain("orphan: .agents/skills/parax-retired");
        expect(checked.stderr).not.toContain("parax-hand-written");
        expect(checked.stderr).not.toContain("other-tool");
    });

    test("preserves authored directories in both build and dry run", () => {
        const root = tempDir();
        const skills = join(root, ".agents", "skills");
        const handwritten = "# Notes\n\nExample: <!-- AUTO-GENERATED from example/SKILL.md.tmpl -->\n";
        mkdirSync(join(skills, "parax-notes"), {recursive: true});
        writeFileSync(join(skills, "parax-notes", "SKILL.md"), handwritten);
        mkdirSync(join(skills, "parax-empty"), {recursive: true});
        const built = runBuild([], root);
        expect(built.exitCode, built.stderr).toBe(0);
        expect(existsSync(join(skills, "parax-notes", "SKILL.md"))).toBe(true);
        expect(readFileSync(join(skills, "parax-notes", "SKILL.md"), "utf8")).toBe(handwritten);
        const checked = runBuild(["--dry-run"], root);
        expect(checked.exitCode, checked.stderr).toBe(0);
        expect(existsSync(join(skills, "parax-empty"))).toBe(true);
    });

    test("dry run reports owned retired directories without deleting them", () => {
        const root = tempDir();
        expect(runBuild([], root).exitCode).toBe(0);
        const retired = join(root, ".agents", "skills", "parax-retired");
        mkdirSync(retired, {recursive: true});
        const content = "---\nname: parax-retired\n---\n<!-- AUTO-GENERATED from retired/SKILL.md.tmpl -->\n";
        writeFileSync(join(retired, "SKILL.md"), content);
        const checked = runBuild(["--dry-run"], root);
        expect(checked.exitCode).toBe(1);
        expect(checked.stderr).toContain("orphan: .agents/skills/parax-retired");
        expect(readFileSync(join(retired, "SKILL.md"), "utf8")).toBe(content);
        expect(runBuild([], root).exitCode).toBe(0);
        expect(readFileSync(join(retired, "SKILL.md"), "utf8")).toBe(content);
        expect(runBuild(["--dry-run"], root).exitCode).toBe(1);
        rmSync(retired, {recursive: true, force: true});
        const rechecked = runBuild(["--dry-run"], root);
        expect(rechecked.exitCode, rechecked.stderr).toBe(0);
    });

    test("dry run reports missing output without writing", () => {
        const root = tempDir();
        const result = runBuild(["--dry-run"], root);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("stale codex output");
        expect(result.stderr).toContain("same PARAX_GENERATED_ROOT");
        expect(result.stderr).toContain("without --dry-run");
        expect(existsSync(join(root, ".agents"))).toBe(false);
    });
});

describe("isolated Claude build", () => {
    test("builds stable complete outputs and checks freshness without writing", () => {
        const root = tempDir();
        for (const directory of ["scripts", "hosts", "skills", "model-overlays", "lib"]) {
            cpSync(join(ROOT, directory), join(root, directory), {recursive: true});
        }
        const paths = ["llms.txt", "docs/TODOS-format.md"];
        const {includeSkills, skipSkills} = getHostConfig("claude").generation;
        for (const skill of templateDirectories(root)) {
            if ((includeSkills?.length && !includeSkills.includes(skill)) || skipSkills?.includes(skill)) {
                continue;
            }
            const dir = `skills/${skill}`;
            paths.push(`${dir}/SKILL.md`);
            for (const file of new Bun.Glob("sections/*.md.tmpl").scanSync({cwd: join(root, dir), dot: true})) {
                paths.push(`${dir}/${file.slice(0, -".tmpl".length)}`);
            }
        }
        paths.sort();
        for (const path of paths) {
            rmSync(join(root, path), {force: true});
        }
        /**
         * 列出副本中位于构建输出位置的文件
         */
        const listOutputs = (): string[] => ["skills/*/SKILL.md", "skills/*/sections/*.md", "llms.txt", "docs/TODOS-format.md"]
            .flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({cwd: root, dot: true})]).sort();
        const retained = new Set(listOutputs());
        const env = {...process.env};
        delete env["PARAX_STATE_ROOT"];
        /**
         * 在隔离副本里运行 Claude 构建器
         * @param args 构建命令参数
         */
        const build = (args: string[] = []) => Bun.spawnSync([
            process.execPath, join(root, "scripts", "gen-skill-docs.ts"), ...args,
        ], {
            cwd: root,
            env: {...env, PARAX_HOST: "claude", PARAX_ROOT: "/tmp/unrelated-runtime"},
            stdout: "pipe", stderr: "pipe",
        });
        const first = build();
        expect(first.exitCode, first.stderr.toString()).toBe(0);
        const firstPaths = listOutputs().filter((path) => !retained.has(path));
        expect(firstPaths).toContain("skills/ship/sections/tests.md");
        expect(firstPaths).toEqual(paths);
        const before = paths.map((path) => readFileSync(join(root, path), "utf8"));
        for (const path of firstPaths) {
            rmSync(join(root, path));
        }
        const second = build();
        expect(second.exitCode, second.stderr.toString()).toBe(0);
        expect(listOutputs().filter((path) => !retained.has(path))).toEqual(firstPaths);
        expect(paths.map((path) => readFileSync(join(root, path), "utf8"))).toEqual(before);
        for (const path of paths.filter((path) => path.endsWith("/SKILL.md"))) {
            const content = readFileSync(join(root, path), "utf8");
            const end = content.indexOf("\n---\n", 4) + 5;
            expect(end).toBeGreaterThan(4);
            expect(content.slice(end)).toStartWith("<!-- AUTO-GENERATED");
            expect(content).not.toContain("/tmp/unrelated-runtime");
        }
        const metadata = paths.map((path) => {
            const {ino, mtimeMs, size} = statSync(join(root, path));
            return {ino, mtimeMs, size};
        });
        const healthy = build(["--dry-run"]);
        expect(healthy.exitCode, healthy.stderr.toString()).toBe(0);
        expect(paths.map((path) => readFileSync(join(root, path), "utf8"))).toEqual(before);
        expect(paths.map((path) => {
            const {ino, mtimeMs, size} = statSync(join(root, path));
            return {ino, mtimeMs, size};
        })).toEqual(metadata);

        const target = join(root, "skills", "learn", "SKILL.md");
        const edited = `${readFileSync(target, "utf8")}User content.\n`;
        writeFileSync(target, edited);
        const stale = build(["--dry-run"]);
        expect(stale.exitCode).toBe(1);
        expect(stale.stderr.toString()).toContain("learn/SKILL.md");
        expect(readFileSync(target, "utf8")).toBe(edited);
        rmSync(target);
        const missing = build(["--dry-run"]);
        expect(missing.exitCode).toBe(1);
        expect(existsSync(target)).toBe(false);
    });
});

describe("explain level option", () => {
    test("rejects a missing or unknown explain level before building", () => {
        const root = tempDir();
        for (const args of [["--explain-level"], ["--explain-level=brief"], ["--explain-level=terse=extra"]]) {
            const result = runBuild(args, root);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain("--explain-level requires default or terse");
        }
        expect(existsSync(join(root, ".agents"))).toBe(false);
    });

    test("a terse build differs from the default build only in the four preamble sections", () => {
        const plain = tempDir();
        const terse = tempDir();
        expect(runBuild([], plain).exitCode).toBe(0);
        expect(runBuild(["--explain-level=terse"], terse).exitCode).toBe(0);
        /**
         * 按二级标题切开生成的技能文件
         * @param root 构建输出目录
         */
        const sections = (root: string) =>
            readFileSync(join(root, ".agents", "skills", "parax-plan", "SKILL.md"), "utf8").split(/\n(?=## )/);
        expectTerseSections(sections(plain), sections(terse));
    });
});

describe("explain level in Claude sections", () => {
    test("a Claude section carrying the preamble follows the build's explain level", () => {
        const root = tempDir();
        for (const directory of ["scripts", "hosts", "skills", "model-overlays", "lib"]) {
            cpSync(join(ROOT, directory), join(root, directory), {recursive: true});
        }
        writeFileSync(join(root, "skills", "plan", "sections", "explain-level-probe.md.tmpl"), "{{PREAMBLE}}\n");
        /**
         * 在隔离副本里按指定参数运行 Claude 构建，返回探测分段按二级标题切开的内容
         * @param args 构建命令参数
         */
        const sections = (args: string[]): string[] => {
            const env = {...process.env};
            delete env["PARAX_STATE_ROOT"];
            const result = Bun.spawnSync([process.execPath, join(root, "scripts", "gen-skill-docs.ts"), ...args], {
                cwd: root,
                env: {...env, PARAX_HOST: "claude"},
                stdout: "pipe",
                stderr: "pipe",
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            return readFileSync(join(root, "skills", "plan", "sections", "explain-level-probe.md"), "utf8").split(/\n(?=## )/);
        };
        const before = sections([]);
        const after = sections(["--explain-level=terse"]);
        expectTerseSections(before, after);
    });
});

/**
 * 复制一份可以安全构建的仓库副本
 * @returns 副本目录和在副本里运行构建的函数
 */
function buildSandbox(): {root: string; build: (args?: string[], extraEnv?: Record<string, string>) => {exitCode: number; stdout: string; stderr: string}} {
    const root = tempDir();
    for (const directory of ["scripts", "hosts", "skills", "model-overlays", "lib", "docs"]) {
        cpSync(join(ROOT, directory), join(root, directory), {recursive: true});
    }
    cpSync(join(ROOT, "llms.txt"), join(root, "llms.txt"));
    /**
     * 在副本里运行构建入口
     * @param args 构建命令参数
     * @param extraEnv 额外的环境变量
     */
    const build = (args: string[] = [], extraEnv: Record<string, string> = {}) => {
        const env: Record<string, string> = {...process.env as Record<string, string>, PARAX_HOST: "claude"};
        delete env["PARAX_STATE_ROOT"];
        delete env["PARAX_GENERATED_ROOT"];
        const result = Bun.spawnSync([process.execPath, join(root, "scripts", "gen-skill-docs.ts"), ...args], {
            cwd: root, env: {...env, ...extraEnv}, stdout: "pipe", stderr: "pipe",
        });
        return {exitCode: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString()};
    };
    return {root, build};
}

describe("build entry rules", () => {
    test("importing the build entry neither builds nor writes outputs", () => {
        const {root} = buildSandbox();
        const targets = ["skills/ship/SKILL.md", "skills/review/SKILL.md", "llms.txt", "docs/TODOS-format.md"]
            .map((file) => join(root, file));
        const before = targets.map((file) => statSync(file).mtimeMs);
        const probe = Bun.spawnSync([
            process.execPath,
            "-e",
            `const mod = require(${JSON.stringify(join(root, "scripts", "gen-skill-docs.ts"))}); console.log(typeof mod.renderTemplate === "function" ? "IMPORT_PURE" : "IMPORT_BROKEN");`,
            "--", "--explain-level=other",
        ], {cwd: root, stdout: "pipe", stderr: "pipe"});
        expect(probe.exitCode, probe.stderr.toString()).toBe(0);
        expect(probe.stdout.toString()).toContain("IMPORT_PURE");
        expect(probe.stdout.toString()).not.toContain("built ");
        expect(targets.map((file) => statSync(file).mtimeMs)).toEqual(before);
    });

    test("ignores templates in hidden, node_modules, .git and dist directories under skills", () => {
        const {root, build} = buildSandbox();
        const ignored = [".hidden", "node_modules", ".git", "dist"];
        for (const name of ignored) {
            mkdirSync(join(root, "skills", name), {recursive: true});
            writeFileSync(
                join(root, "skills", name, "SKILL.md.tmpl"),
                `---\nname: ignored-${name.replace(".", "")}\ndescription: |\n  Ignored template.\n---\n{{UNKNOWN_PLACEHOLDER}}\n`,
            );
        }
        const result = build();
        expect(result.exitCode, result.stderr).toBe(0);
        for (const name of ignored) {
            expect(existsSync(join(root, "skills", name, "SKILL.md"))).toBe(false);
        }
        expect(readFileSync(join(root, "llms.txt"), "utf8")).not.toContain("Ignored template.");
        for (const name of ignored) {
            mkdirSync(join(root, "skills", name, "sections"), {recursive: true});
            writeFileSync(
                join(root, "skills", name, "SKILL.md"),
                `---\nname: ${name}\n---\n<!-- AUTO-GENERATED from ${name}/SKILL.md.tmpl — do not edit directly -->\n`,
            );
            writeFileSync(
                join(root, "skills", name, "sections", "old.md"),
                `<!-- AUTO-GENERATED from ${name}/sections/old.md.tmpl — do not edit directly -->\n`,
            );
        }
        const checked = build(["--dry-run"]);
        expect(checked.exitCode, checked.stderr).toBe(0);
        expect(checked.stderr).not.toContain("orphan:");
    });

    test("the size summary is printed before llms.txt is written", () => {
        const {root, build} = buildSandbox();
        rmSync(join(root, "llms.txt"));
        mkdirSync(join(root, "llms.txt"));
        const result = build();
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout).toContain("TOTAL");
        expect(result.stdout).not.toContain("built ");
        expect(result.stderr).toContain("llms.txt");
    });

    test("a CRLF main template builds the same output as LF and the normal build prints its size summary first", () => {
        const {root, build} = buildSandbox();
        const lf = build();
        expect(lf.exitCode, lf.stderr).toBe(0);
        expect(lf.stdout).toContain("Token Budget (claude host)");
        expect(lf.stdout).toContain("skills/learn/SKILL.md");
        expect(lf.stdout).toContain("skills/ship/sections/tests.md");
        expect(lf.stdout.indexOf("TOTAL")).toBeLessThan(lf.stdout.indexOf("built "));
        const output = readFileSync(join(root, "skills/learn/SKILL.md"), "utf8");
        const template = join(root, "skills/learn/SKILL.md.tmpl");
        writeFileSync(template, readFileSync(template, "utf8").replaceAll("\n", "\r\n"));
        const crlf = build();
        expect(crlf.exitCode, crlf.stderr).toBe(0);
        expect(readFileSync(join(root, "skills/learn/SKILL.md"), "utf8")).toBe(output);
        const checked = build(["--dry-run"]);
        expect(checked.exitCode, checked.stderr).toBe(0);
        expect(checked.stdout).not.toContain("Token Budget");
    });

    test("builds only the Skills in the host generation list, together with their sections", () => {
        const {root, build} = buildSandbox();
        for (const skill of ["learn", "ship"]) {
            rmSync(join(root, "skills", skill, "SKILL.md"), {force: true});
        }
        for (const file of readdirSync(join(root, "skills/ship/sections")).filter((name) => name.endsWith(".md"))) {
            rmSync(join(root, "skills/ship/sections", file));
        }
        const hostFile = join(root, "hosts/claude.ts");
        const source = readFileSync(hostFile, "utf8");
        const anchor = "        skipSkills: [],\n";
        expect(source.split(anchor)).toHaveLength(2);
        writeFileSync(hostFile, source.replace(anchor, "        includeSkills: [\"learn\", \"ship\"],\n        skipSkills: [\"ship\"],\n"));
        const result = build();
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain("built 1 SKILL.md");
        expect(existsSync(join(root, "skills/learn/SKILL.md"))).toBe(true);
        expect(existsSync(join(root, "skills/ship/SKILL.md"))).toBe(false);
        expect(readdirSync(join(root, "skills/ship/sections")).filter((name) => name.endsWith(".md"))).toEqual([]);
    });

    test("a repeated section preamble stops the build after all main files are written", () => {
        const {root, build} = buildSandbox();
        const skills = ["learn", "ship"];
        for (const skill of skills) {
            const dir = join(root, "skills", skill);
            rmSync(join(dir, "SKILL.md"), {force: true});
            mkdirSync(join(dir, "sections"), {recursive: true});
            writeFileSync(join(dir, "sections", "repeated.md.tmpl"), "{{PREAMBLE}}\n{{PREAMBLE}}\n");
        }
        const result = build();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("sections/repeated.md.tmpl contains {{PREAMBLE}} 2 times");
        for (const skill of skills) {
            expect(existsSync(join(root, "skills", skill, "SKILL.md"))).toBe(true);
        }
    });

    test("a template error stops the build before either public file is written", () => {
        const {root, build} = buildSandbox();
        writeFileSync(join(root, "llms.txt"), "sentinel\n");
        writeFileSync(join(root, "docs/TODOS-format.md"), "sentinel\n");
        const template = join(root, "skills/learn/SKILL.md.tmpl");
        writeFileSync(template, `${readFileSync(template, "utf8")}\n{{NOT_A_PLACEHOLDER}}\n`);
        const result = build();
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("unknown placeholder {{NOT_A_PLACEHOLDER}}");
        expect(readFileSync(join(root, "llms.txt"), "utf8")).toBe("sentinel\n");
        expect(readFileSync(join(root, "docs/TODOS-format.md"), "utf8")).toBe("sentinel\n");
        expect(result.stdout).not.toContain("Token Budget");

        const output = tempDir();
        mkdirSync(join(output, "docs"), {recursive: true});
        writeFileSync(join(output, "llms.txt"), "sentinel\n");
        writeFileSync(join(output, "docs/TODOS-format.md"), "sentinel\n");
        const codex = build([], {PARAX_HOST: "codex", PARAX_GENERATED_ROOT: output});
        expect(codex.exitCode).not.toBe(0);
        expect(codex.stderr).toContain("unknown placeholder {{NOT_A_PLACEHOLDER}}");
        expect(readFileSync(join(output, "llms.txt"), "utf8")).toBe("sentinel\n");
        expect(readFileSync(join(output, "docs/TODOS-format.md"), "utf8")).toBe("sentinel\n");
    });

    test("a dry run reports stale public files without rewriting them", () => {
        const {root, build} = buildSandbox();
        expect(build().exitCode).toBe(0);
        writeFileSync(join(root, "llms.txt"), "stale\n");
        writeFileSync(join(root, "docs/TODOS-format.md"), "stale\n");
        const checked = build(["--dry-run"]);
        expect(checked.exitCode).toBe(1);
        expect(checked.stderr).toContain("  llms.txt\n");
        expect(checked.stderr).toContain("  docs/TODOS-format.md\n");
        expect(checked.stderr).toContain("without --dry-run");
        expect(readFileSync(join(root, "llms.txt"), "utf8")).toBe("stale\n");
        expect(readFileSync(join(root, "docs/TODOS-format.md"), "utf8")).toBe("stale\n");

        const output = tempDir();
        const codex = {PARAX_HOST: "codex", PARAX_GENERATED_ROOT: output};
        expect(build([], codex).exitCode).toBe(0);
        writeFileSync(join(output, "llms.txt"), "stale\n");
        writeFileSync(join(output, "docs/TODOS-format.md"), "stale\n");
        const codexChecked = build(["--dry-run"], codex);
        expect(codexChecked.exitCode).toBe(1);
        expect(codexChecked.stderr).toContain("  llms.txt\n");
        expect(codexChecked.stderr).toContain("  docs/TODOS-format.md\n");
        expect(readFileSync(join(output, "llms.txt"), "utf8")).toBe("stale\n");
        expect(readFileSync(join(output, "docs/TODOS-format.md"), "utf8")).toBe("stale\n");
    });

    test("trims long Claude descriptions by default, keeps them with full, and rejects bad catalog values", () => {
        const {root, build} = buildSandbox();
        const template = join(root, "skills/bdd/SKILL.md.tmpl");
        const source = readFileSync(template, "utf8").replace("\n---\n", "\n--- \n");
        const description = source.match(/^description: \|\n(?:  .*\n)+/m)![0];
        writeFileSync(template, source.replace(description,
            "description: |\n  Scenario workflow: defines the Given/When/Then rules for clear and testable behavior scenarios.\n"
            + "  Use as a Gherkin quality reference; plan-case-review applies these rules to an existing Plan.\n"));
        const trimmed = build();
        expect(trimmed.exitCode, trimmed.stderr).toBe(0);
        const output = readFileSync(join(root, "skills/bdd/SKILL.md"), "utf8");
        expect(output).toContain("description: \"Scenario workflow: defines the Given/When/Then rules for clear and testable behavior scenarios.\"\n");
        const body = output.split(/\n---[ \t]*\n/, 2)[1];
        expect(body).toMatch(/^<!-- AUTO-GENERATED[^\n]*\n<!-- Regenerate[^\n]*\n\n## When to invoke this skill\n\nUse as a Gherkin quality reference; plan-case-review applies these rules to an existing Plan\.\n/);
        expect(output.split("## When to invoke this skill")).toHaveLength(2);

        const full = build(["--catalog-mode=full"]);
        expect(full.exitCode, full.stderr).toBe(0);
        const fullOutput = readFileSync(join(root, "skills/bdd/SKILL.md"), "utf8");
        expect(fullOutput).toContain("description: |\n  Scenario workflow: defines");
        expect(fullOutput).not.toContain("## When to invoke this skill");

        const shortTemplate = join(root, "skills/tdd/SKILL.md.tmpl");
        const shortSource = readFileSync(shortTemplate, "utf8");
        const shortBlock = shortSource.match(/^description: \|\n(?:  .*\n)+/m)![0];
        const shortDescription = "description: |\n  Defines the test-first discipline. Use it in any code-writing task.\n";
        writeFileSync(shortTemplate, shortSource.replace(shortBlock, shortDescription));
        expect(build().exitCode).toBe(0);
        const shortOutput = readFileSync(join(root, "skills/tdd/SKILL.md"), "utf8");
        expect(shortOutput).toContain(shortDescription);
        expect(shortOutput).not.toContain("## When to invoke this skill");

        const before = readFileSync(join(root, "skills/bdd/SKILL.md"), "utf8");
        for (const args of [["--catalog-mode"], ["--catalog-mode=wide"]]) {
            const rejected = build(args);
            expect(rejected.exitCode).toBe(1);
            expect(rejected.stderr).toContain("--catalog-mode requires trim or full");
        }
        expect(readFileSync(join(root, "skills/bdd/SKILL.md"), "utf8")).toBe(before);
    });

    test("trims YAML description values and writes frontmatter that parses back", () => {
        const {root, build} = buildSandbox();
        const longLead = "Regenerates the scenario bridge against files like Bridge.swift and TODOS.md, walking every target listed in Project.xcodeproj while preserving v1.45.0.0 compatibility shims and the long tail of settings.";
        expect(longLead.length).toBeGreaterThan(200);
        const cases: Record<string, string> = {
            bdd: "Scenario workflow: defines the Given/When/Then rules for clear and testable behavior scenarios.\n"
                + "Use as a Gherkin quality reference.\n\nThe second paragraph keeps the routing words for plan-case-review.",
            tdd: "Mentions DESIGN.md and https://example.com/docs/v2 in the lead sentence of this description. "
                + "Use when asked to run the red, green and refactor loop on a change.",
            careful: "1. Review the next command before running it. Use this reference when working through the numbered steps and keep the remaining guidance in the body.",
            checklists: "A long fragment with no sentence terminator drifting on and on across many words "
                + "for an unusual frontmatter shape that keeps going well past the limit",
            freeze: `Intro. ${"x".repeat(112)}`,
            unfreeze: `Restore editing. ${"Use this skill to release the edit restriction. ".repeat(3).trim()}`,
            "context-save": `${longLead} Use when asked to save the current work.`,
            "context-restore": "Restores a saved project checkpoint and shows its work, decisions, and next steps "
                + "without executing any of them. Short tail.",
        };
        for (const [skill, description] of Object.entries(cases)) {
            const template = join(root, "skills", skill, "SKILL.md.tmpl");
            const source = readFileSync(template, "utf8");
            const block = source.match(/^description: \|\n(?:  .*\n)+/m)![0];
            const indented = description.split("\n").map((line) => (line ? `  ${line}` : "")).join("\n");
            const marker = skill === "careful" ? ">" : skill === "context-save" ? "|-" : "|";
            const field = skill === "tdd" ? `description: ${JSON.stringify(description)}\n` : `description: ${marker}\n${indented}\n`;
            const scalar = `description: ${description}\n`;
            writeFileSync(template, source.replace(block, () => skill === "unfreeze" ? `# ${scalar}${scalar}` : field));
        }
        const result = build();
        expect(result.exitCode, result.stderr).toBe(0);
        /**
         * 读出生成文件 frontmatter 里的简介和裁短后插入的一节
         * @param skill Skill 目录名
         * @returns 解析后的简介和插入的用途说明
         */
        const read = (skill: string): {description: string; routing: string | null} => {
            const output = readFileSync(join(root, "skills", skill, "SKILL.md"), "utf8");
            const end = output.indexOf("\n---\n");
            const frontmatter = Bun.YAML.parse(output.slice(4, end)) as {description: string};
            const section = output.slice(end).match(/<!-- Regenerate[^\n]*\n\n## When to invoke this skill\n\n([\s\S]*?)\n\n/);
            return {description: frontmatter.description, routing: section ? section[1]! : null};
        };

        const paragraphs = read("bdd");
        expect(paragraphs.description).toBe("Scenario workflow: defines the Given/When/Then rules for clear and testable behavior scenarios.");
        expect(paragraphs.routing).toBe("Use as a Gherkin quality reference. The second paragraph keeps the routing words for plan-case-review.");
        expect(readFileSync(join(root, "skills/bdd/SKILL.md"), "utf8").split("\n---\n")[0]).not.toContain("second paragraph");

        const periods = read("tdd");
        expect(periods.description).toBe("Mentions DESIGN.md and https://example.com/docs/v2 in the lead sentence of this description.");
        expect(periods.routing).toBe("Use when asked to run the red, green and refactor loop on a change.");

        expect(read("careful").description).toBe("1.");

        const words = cases.checklists!.split(" ");
        const fragment = read("checklists");
        expect(fragment.description).toBe(words.slice(0, 20).join(" "));
        expect(fragment.routing).toBe(words.slice(20).join(" "));

        expect(read("freeze")).toEqual({description: "Intro.", routing: "x".repeat(112)});
        expect(read("unfreeze").description).toBe("Restore editing.");
        expect(readFileSync(join(root, "skills/unfreeze/SKILL.md"), "utf8")).toContain(`# description: ${cases.unfreeze}\n`);

        const long = read("context-save");
        expect(long.description.endsWith("...")).toBe(true);
        expect(long.description.length).toBeLessThanOrEqual(200);
        expect(long.description).toContain("TODOS.md");
        expect(long.routing).toBe("Use when asked to save the current work.");

        const kept = read("context-restore");
        expect(kept.description).toBe(`${cases["context-restore"]}\n`);
        expect(kept.routing).toBeNull();
    });

    test("warns about an oversized SKILL.md in both modes without changing the result", () => {
        const {root, build} = buildSandbox();
        const template = join(root, "skills/learn/SKILL.md.tmpl");
        writeFileSync(template, `${readFileSync(template, "utf8")}\n${"Filler line for the size reminder.\n".repeat(5000)}`);
        const built = build();
        expect(built.exitCode, built.stderr).toBe(0);
        expect(built.stderr).toContain("size warning: skills/learn/SKILL.md is");
        const checked = build(["--dry-run"]);
        expect(checked.exitCode, checked.stderr).toBe(0);
        expect(checked.stderr).toContain("size warning: skills/learn/SKILL.md is");
    });

    test("leaves retired Claude outputs in a normal build and lists them in a dry run", () => {
        const {root, build} = buildSandbox();
        const retired = join(root, "skills/retired");
        mkdirSync(retired);
        const content = "---\r\nname: retired\r\n---\r\n<!-- AUTO-GENERATED from retired/SKILL.md.tmpl — do not edit directly -->\r\n";
        writeFileSync(join(retired, "SKILL.md"), content);
        mkdirSync(join(retired, "sections"));
        writeFileSync(join(retired, "sections", "note.md"), content);
        writeFileSync(join(retired, "sections", "old.md"), "<!-- AUTO-GENERATED from retired/sections/old.md.tmpl -->\n");
        expect(build().exitCode).toBe(0);
        expect(readFileSync(join(retired, "SKILL.md"), "utf8")).toBe(content);
        const checked = build(["--dry-run"]);
        expect(checked.exitCode).toBe(1);
        expect(checked.stderr).toContain("orphan: skills/retired/SKILL.md");
        expect(checked.stderr).toContain("orphan: skills/retired/sections/old.md");
        expect(checked.stderr).not.toContain("sections/note.md");
        expect(readFileSync(join(retired, "SKILL.md"), "utf8")).toBe(content);
    });

    test("reports a missing Codex output directory before checking templates", () => {
        const {root, build} = buildSandbox();
        rmSync(join(root, "skills/learn/SKILL.md.tmpl"));
        const result = build([], {PARAX_HOST: "codex"});
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("PARAX_GENERATED_ROOT is required for the codex host");
        expect(existsSync(join(root, ".agents"))).toBe(false);
    });

    test("skips a Codex Skill whose output directory links back to its Claude output", () => {
        const {root, build} = buildSandbox();
        const outputRoot = tempDir();
        mkdirSync(join(outputRoot, ".agents/skills"), {recursive: true});
        symlinkSync(join(root, "skills/learn"), join(outputRoot, ".agents/skills/parax-learn"));
        const before = readFileSync(join(root, "skills/learn/SKILL.md"), "utf8");
        const result = build([], {PARAX_HOST: "codex", PARAX_GENERATED_ROOT: outputRoot});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain("SKIPPED (symlink loop): .agents/skills/parax-learn/SKILL.md");
        const written = readdirSync(join(outputRoot, ".agents/skills"), {withFileTypes: true})
            .filter((entry) => entry.isDirectory()).length;
        expect(result.stdout).toContain(`built ${written} codex skills into `);
        expect(readFileSync(join(root, "skills/learn/SKILL.md"), "utf8")).toBe(before);
        expect(existsSync(join(root, "skills/learn/agents"))).toBe(false);
        expect(existsSync(join(outputRoot, ".agents/skills/parax-plan/SKILL.md"))).toBe(true);
    });

    test("recognizes the source directory before its main document exists", () => {
        const output = tempDir();
        const root = join(output, ".agents");
        const source = join(root, "skills/parax-example");
        mkdirSync(source, {recursive: true});
        const template = join(source, "SKILL.md.tmpl");
        writeFileSync(template, "---\nname: parax-example\ndescription: Explain the layout of a generated Skill document.\n---\nBody.\n");
        expect(buildExternalSkill(getHostConfig("codex"), "parax-example", template, root, output).symlinkLoop).toBe(true);
    });

    test("external hosts replace tool names after path rewrites", () => {
        const host = structuredClone(getHostConfig("codex"));
        host.pathRewrites = [{from: "${PARAX_ROOT}", to: "/runtime"}];
        host.toolRewrites = {"/runtime/bin/": "/tools/"};
        const generated = buildExternalSkill(host, "learn", join(ROOT, "skills/learn/SKILL.md.tmpl"), ROOT, tempDir());
        expect(generated.symlinkLoop).toBe(false);
        expect(generated.files[0]!.content).toContain("/tools/parax-");
        expect(generated.files[0]!.content).not.toContain("/runtime/bin/");
    });
});

describe("model option", () => {
    test("rejects a missing or unknown model before building", () => {
        const root = tempDir();
        const missing = runBuild(["--model"], root);
        expect(missing.exitCode).toBe(1);
        expect(missing.stderr).toContain("--model requires a value");
        const unknown = runBuild(["--model", "llama-3"], root);
        expect(unknown.exitCode).toBe(1);
        expect(unknown.stderr).toContain("unknown model 'llama-3'");
        expect(existsSync(join(root, ".agents"))).toBe(false);
    });
});
