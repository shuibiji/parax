/**
 * @fileoverview 验证构建入口的占位替换、前言等级核对和 Codex 输出目录维护
 */
import {afterEach, describe, expect, test} from "bun:test";
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {getHostConfig} from "../hosts/index.ts";
import {renderTemplate, skillPreambleContractErrors} from "../scripts/gen-skill-docs.ts";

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
        expect(skillPreambleContractErrors("---\npreamble-tier: 1\n---\n{{PREAMBLE}}\n", "learn")).toEqual([]);
    });

    test("reports a tier mismatch and a wrong placeholder count", () => {
        const errors = skillPreambleContractErrors("---\npreamble-tier: 2\n---\nno placeholder\n", "learn");
        expect(errors).toContain("learn: expected preamble-tier 1, found 2");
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
        expect(skillPreambleContractErrors("---\nname: bdd\n---\n", "bdd")).toEqual([]);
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
        expect(existsSync(join(root, ".agents", "skills", "parax-plan", "SKILL.md"))).toBe(true);
        expect(existsSync(join(root, ".agents", "skills", "parax-plan", "agents", "openai.yaml"))).toBe(true);
        expect(existsSync(join(root, ".agents", "skills", "parax-codex"))).toBe(false);
        expect(existsSync(join(root, "llms.txt"))).toBe(true);
        expect(existsSync(join(root, "docs", "TODOS-format.md"))).toBe(true);
    });

    test("removes only stale directories it generated", () => {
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
        expect(existsSync(join(skills, "parax-retired"))).toBe(false);
        expect(readFileSync(join(skills, "parax-hand-written", "SKILL.md"), "utf8")).toBe("user-authored\n");
        expect(existsSync(join(skills, "other-tool", "SKILL.md"))).toBe(true);
        const checked = runBuild(["--dry-run"], root);
        expect(checked.exitCode, checked.stderr).toBe(0);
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
        expect(existsSync(retired)).toBe(false);
        const rechecked = runBuild(["--dry-run"], root);
        expect(rechecked.exitCode, rechecked.stderr).toBe(0);
    });

    test("dry run reports missing output without writing", () => {
        const root = tempDir();
        const result = runBuild(["--dry-run"], root);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("stale codex output");
        expect(existsSync(join(root, ".agents"))).toBe(false);
    });
});

describe("isolated Claude build", () => {
    test("builds stable complete outputs and checks freshness without writing", () => {
        const root = tempDir();
        for (const directory of ["scripts", "hosts", "skills", "model-overlays", "lib"]) {
            cpSync(join(ROOT, directory), join(root, directory), {recursive: true});
        }
        const paths = [...new Bun.Glob("skills/**/*.md.tmpl").scanSync({cwd: root})]
            .map((path) => path.slice(0, -".tmpl".length)).sort();
        for (const path of paths) {
            rmSync(join(root, path), {force: true});
        }
        paths.push("llms.txt", "docs/TODOS-format.md");
        /**
         * 在隔离副本里运行 Claude 构建器
         * @param args 构建命令参数
         */
        const build = (args: string[] = []) => Bun.spawnSync([
            process.execPath, join(root, "scripts", "gen-skill-docs.ts"), ...args,
        ], {
            cwd: root,
            env: {...process.env, PARAX_HOST: "claude", PARAX_ROOT: "/tmp/unrelated-runtime"},
            stdout: "pipe", stderr: "pipe",
        });
        const first = build();
        expect(first.exitCode, first.stderr.toString()).toBe(0);
        expect(paths.length).toBeGreaterThanOrEqual(31);
        const before = paths.map((path) => readFileSync(join(root, path), "utf8"));
        const second = build();
        expect(second.exitCode, second.stderr.toString()).toBe(0);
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
