/**
 * @fileoverview 验证 skill:check 同时检查跟踪产物和临时宿主产物
 */
import {afterAll, describe, expect, setDefaultTimeout, test} from "bun:test";
import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";

const ROOT = join(import.meta.dir, "..");
const sandboxes: string[] = [];
const EXPECTED_CODEX_SKILL_COUNT = 26;

setDefaultTimeout(30_000);

afterAll(() => {
    for (const directory of sandboxes) {
        rmSync(directory, {recursive: true, force: true});
    }
});

interface RunResult {
    code: number;
    out: string;
}

/**
 * 运行指定宿主的生成器
 * @param root 仓库副本的最上层目录
 * @param host 宿主名称
 * @param outputRoot 可选输出根目录
 * @param dryRun 是否只检查当前产物
 * @returns 退出码和合并输出
 */
function runGenerator(
    root: string,
    host: string,
    outputRoot?: string,
    dryRun = false,
): RunResult {
    const result = spawnSync(
        "bun",
        [join(root, "scripts", "gen-skill-docs.ts"), ...(dryRun ? ["--dry-run"] : [])],
        {
            cwd: root,
            encoding: "utf8",
            env: {
                ...process.env,
                HOME: join(root, "home"),
                PARAX_HOST: host,
                ...(outputRoot ? {PARAX_GENERATED_ROOT: outputRoot} : {}),
            },
            timeout: 120_000,
        },
    );
    return {
        code: result.status ?? -1,
        out: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    };
}

/**
 * 创建可独立运行 skill-check 的仓库副本
 * @returns 临时仓库的最上层目录
 */
function sandbox(): string {
    const root = mkdtempSync(join(tmpdir(), "parax-skillcheck-"));
    sandboxes.push(root);
    for (const directory of [
        "scripts",
        "hosts",
        "skills",
        "model-overlays",
        "bin",
        "lib",
        "docs",
    ]) {
        cpSync(join(ROOT, directory), join(root, directory), {recursive: true});
    }
    cpSync(join(ROOT, "llms.txt"), join(root, "llms.txt"));
    mkdirSync(join(root, "home"));
    /**
     * 执行仓库初始化命令
     * @param args Git 参数
     */
    const git = (...args: string[]): void => {
        spawnSync("git", args, {cwd: root, stdio: "pipe", timeout: 20_000});
    };
    git("init", "-b", "main");
    git("config", "user.email", "check@parax.test");
    git("config", "user.name", "parax check");
    git("add", ".");
    git("commit", "-m", "sandbox");
    return root;
}

/**
 * 运行仓库副本中的 skill-check
 * @param root 仓库副本的最上层目录
 * @returns 退出码和合并输出
 */
function runCheck(root: string): RunResult {
    const result = spawnSync("bun", [join(root, "scripts", "skill-check.ts")], {
        cwd: root,
        encoding: "utf8",
        env: {...process.env, HOME: join(root, "home"), PARAX_HOST: "claude"},
        timeout: 120_000,
    });
    return {
        code: result.status ?? -1,
        out: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    };
}

/**
 * 在仓库副本中登记临时宿主
 * @param root 仓库副本的最上层目录
 */
function registerMirrorHost(root: string): void {
    writeFileSync(join(root, "hosts", "mirror.ts"), `import type {HostConfig} from "../scripts/host-config.ts";
import codex from "./codex.ts";

const mirror: HostConfig = {
    ...codex,
    name: "mirror",
    displayName: "Mirror Test Host",
    cliCommand: "mirror",
    globalRoot: ".mirror/parax",
    hostSubdir: ".mirror",
    install: {
        ...codex.install,
        globalSkillRoot: ".mirror/skills",
    },
};

export default mirror;
`);
    const indexPath = join(root, "hosts", "index.ts");
    const original = readFileSync(indexPath, "utf8");
    const imported = original.replace(
        'import codex from "./codex.ts";',
        'import codex from "./codex.ts";\nimport mirror from "./mirror.ts";',
    );
    const registered = imported.replace(
        "[claude, codex]",
        "[claude, codex, mirror]",
    );
    if (registered === original || !registered.includes("[claude, codex, mirror]")) {
        throw new Error("mirror host mutation anchors did not apply");
    }
    writeFileSync(indexPath, registered);
}

describe("skill:check freshness", () => {
    test("current tracked output and transient host builds are healthy", () => {
        const root = sandbox();
        const check = runCheck(root);
        expect(check.out).toContain("claude tracked host output");
        expect(check.out).toContain("codex transient host output");
        expect(check.out).toContain("source checkout has no transient .agents output");
        expect(check.out).toContain("HEALTHY");
        expect(check.code).toBe(0);
        expect(existsSync(join(root, ".agents"))).toBe(false);
    });

    test("a hand-edited tracked file is stale", () => {
        const root = sandbox();
        const target = join(root, "skills", "bdd", "SKILL.md");
        writeFileSync(target, `${readFileSync(target, "utf8")}\nhand edit\n`);
        const check = runCheck(root);
        expect(check.out).toContain("skills/bdd/SKILL.md");
        expect(check.out).toContain("FAILED");
        expect(check.code).not.toBe(0);
    });

    test("a valid uncommitted tracked rebuild remains healthy", () => {
        const root = sandbox();
        const template = join(root, "skills", "bdd", "SKILL.md.tmpl");
        writeFileSync(
            template,
            `${readFileSync(template, "utf8")}\n\nFixture prose for a valid uncommitted rebuild.\n`,
        );
        const generated = runGenerator(root, "claude");
        expect(generated.code, generated.out).toBe(0);
        const dirty = spawnSync("git", ["status", "--porcelain", "--", "skills/"], {
            cwd: root,
            encoding: "utf8",
        }).stdout;
        expect(dirty).toContain("skills/bdd/SKILL.md");
        expect(existsSync(join(root, ".agents"))).toBe(false);

        const check = runCheck(root);
        expect(check.out).toContain("HEALTHY");
        expect(check.code).toBe(0);
    });

    test("a missing tracked file is stale without being restored", () => {
        const root = sandbox();
        const target = join(root, "skills", "bdd", "SKILL.md");
        rmSync(target);
        const check = runCheck(root);
        expect(check.out).toContain("skills/bdd/SKILL.md");
        expect(check.code).not.toBe(0);
        expect(existsSync(target), "dry-run restored a missing tracked file").toBe(false);
    });
});

describe("transient host generation", () => {
    test("Codex generates one prefixed Skill set outside the checkout", () => {
        const root = sandbox();
        const outputRoot = mkdtempSync(join(tmpdir(), "parax-skillcheck-codex-output-"));
        sandboxes.push(outputRoot);
        const generated = runGenerator(root, "codex", outputRoot);
        expect(generated.code, generated.out).toBe(0);
        const names = readdirSync(join(outputRoot, ".agents", "skills")).sort();
        expect(names).toHaveLength(EXPECTED_CODEX_SKILL_COUNT);
        expect(new Set(names).size).toBe(EXPECTED_CODEX_SKILL_COUNT);
        expect(names).toContain("parax-plan");
        expect(names).not.toContain("plan");
        expect(names.every((name) => name.startsWith("parax-"))).toBe(true);
        expect(existsSync(join(root, ".agents"))).toBe(false);
    });

    test("unexpected transient output in the source checkout fails without deletion", () => {
        const root = sandbox();
        const orphan = join(root, ".agents", "skills", "parax-orphan");
        mkdirSync(orphan, {recursive: true});
        writeFileSync(join(orphan, "SKILL.md"), "foreign fixture\n");

        const check = runCheck(root);
        expect(check.out).toContain("source checkout has no transient .agents output");
        expect(check.out).toContain("FAILED");
        expect(check.code).not.toBe(0);
        expect(existsSync(orphan), "skill:check deleted unexpected source output").toBe(true);
    });

    test("new registered hosts are checked without writing host output into the checkout", () => {
        const root = sandbox();
        registerMirrorHost(root);
        const check = runCheck(root);
        expect(check.out).toContain("mirror transient host output");
        expect(check.out).toMatch(/\n {6}parax-plan\/SKILL\.md:\d+: /);
        expect(existsSync(join(root, ".agents"))).toBe(false);
        expect(existsSync(join(root, ".mirror"))).toBe(false);
    });
});

/**
 * 运行仓库副本中的 skill-check，并带上额外环境变量
 * @param root 仓库副本的最上层目录
 * @param extraEnv 额外的环境变量
 * @returns 退出码和合并输出
 */
function runCheckWith(root: string, extraEnv: Record<string, string>): RunResult {
    const result = spawnSync("bun", [join(root, "scripts", "skill-check.ts")], {
        cwd: root,
        encoding: "utf8",
        env: {...process.env, HOME: join(root, "home"), PARAX_HOST: "claude", ...extraEnv},
        timeout: 120_000,
    });
    return {
        code: result.status ?? -1,
        out: `${result.stdout ?? ""}${result.stderr ?? ""}`,
    };
}

/**
 * 把仓库副本的构建入口换成写出指定 Codex 产物的替身
 * @param root 仓库副本的最上层目录
 */
function stubGenerator(root: string): void {
    writeFileSync(join(root, "scripts", "gen-skill-docs.ts"), `import {mkdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";

export function reconcileClaudeOrphans(): string[] {
    return [];
}

if (import.meta.main && process.env.STUB_MODE === "error") {
    console.error("preamble-contract: stub failure");
    process.exit(2);
}

if (import.meta.main && process.env.PARAX_HOST === "codex" && process.env.PARAX_GENERATED_ROOT) {
    const skills = join(process.env.PARAX_GENERATED_ROOT, ".agents", "skills");
    mkdirSync(join(skills, "parax-plan"), {recursive: true});
    if (process.env.STUB_MODE === "invocation") {
        writeFileSync(join(skills, "parax-plan", "SKILL.md"), [
            "Run /parax-plan now.",
            "Then /parax:review again.",
            "Use bin/parax-plan.ts and /parax-plan.XXXXXX.",
            "",
        ].join("\\n"));
    } else if (process.env.STUB_MODE === "claude-path") {
        writeFileSync(join(skills, "parax-plan", "SKILL.md"), "Read .claude/skills/x.\\n");
    } else {
        writeFileSync(join(skills, "parax-plan", "SKILL.md"), "Run $parax-plan now.\\n");
    }
    if (process.env.STUB_MODE === "missing") {
        mkdirSync(join(skills, "parax-empty"), {recursive: true});
    }
}
`);
}

describe("skill:check content checks", () => {
    test("each Codex output problem fails the check on its own", () => {
        for (const [mode, expected] of [
            ["missing", ["parax-empty: missing SKILL.md"]],
            ["invocation", [
                "parax-plan/SKILL.md:1: leftover Claude invocation /parax-plan",
                "parax-plan/SKILL.md:2: leftover Claude invocation /parax:review",
            ]],
            ["claude-path", ["parax-plan/SKILL.md:1: leftover Claude skill path .claude/skills"]],
        ] as const) {
            const root = sandbox();
            stubGenerator(root);
            const result = runCheckWith(root, {STUB_MODE: mode});
            expect(result.code, result.out).toBe(1);
            expect(result.out).toContain("[✗] codex transient host output");
            for (const line of expected) {
                expect(result.out).toContain(line);
            }
            expect(result.out).not.toContain("parax-plan/SKILL.md:3");
            expect(result.out).toContain("FAILED");
        }
    });

    test("bad browser calls fail the check on their own with their locations", () => {
        const root = sandbox();
        stubGenerator(root);
        mkdirSync(join(root, "skills", "notes"));
        writeFileSync(join(root, "skills", "notes", "SKILL.md"), [
            "# Notes",
            "",
            "Preview with `parax-browser.ts gotoo` when needed.",
            "",
            "```bash",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts gotoo \"<exact-page-url>\"",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot extra",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot || exit $?",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts viewport \"${WIDTH}\" \"${HEIGHT}\"",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot && bun ${PARAX_ROOT}/bin/parax-browser.ts clik @e1",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts status && bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot extra",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot; echo done",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot 2>&1 | head -n 5",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot --headed; echo done",
            "(bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot)",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts snapshot extra;",
            "```",
            "",
        ].join("\n"));
        mkdirSync(join(root, "skills", ".backup"));
        writeFileSync(join(root, "skills", ".backup", "SKILL.md"), "```bash\nbun ${PARAX_ROOT}/bin/parax-browser.ts gotoo\n```\n");
        const result = runCheckWith(root, {STUB_MODE: "clean"});
        expect(result.code, result.out).toBe(1);
        expect(result.out).toContain("[✓] codex transient host output");
        expect(result.out).toContain("[✗] browser calls in skill files");
        expect(result.out).toContain("skills/notes/SKILL.md:6: unknown browser command 'gotoo'");
        expect(result.out).toContain("skills/notes/SKILL.md:7: snapshot expects 0 positional arguments");
        expect(result.out).not.toContain("skills/notes/SKILL.md:3");
        expect(result.out).not.toContain("skills/notes/SKILL.md:8");
        expect(result.out).not.toContain("skills/notes/SKILL.md:9");
        expect(result.out).toContain("skills/notes/SKILL.md:10: unknown browser command 'clik'");
        expect(result.out).toContain("skills/notes/SKILL.md:11: snapshot expects 0 positional arguments");
        expect(result.out).not.toContain("skills/notes/SKILL.md:12");
        expect(result.out).not.toContain("skills/notes/SKILL.md:13");
        expect(result.out).not.toContain("skills/notes/SKILL.md:14");
        expect(result.out).not.toContain("skills/notes/SKILL.md:15");
        expect(result.out).toContain("skills/notes/SKILL.md:16: snapshot expects 0 positional arguments");
        expect(result.out).not.toContain(".backup");
        expect(result.out).toContain("[!] handwritten skill without a template: skills/notes");
        expect(result.out).toContain("FAILED");
    });

    test("a build entry error fails the check and keeps the build entry message", () => {
        const root = sandbox();
        stubGenerator(root);
        const result = runCheckWith(root, {STUB_MODE: "error"});
        expect(result.code).toBe(1);
        expect(result.out).toContain("preamble-contract: stub failure");
        expect(result.out).toContain("[✗] build");
        expect(result.out).toContain("FAILED");
    });

    test("a handwritten skill is listed as a reminder and does not fail the check by itself", () => {
        const root = sandbox();
        stubGenerator(root);
        mkdirSync(join(root, "skills", "notes"));
        writeFileSync(join(root, "skills", "notes", "SKILL.md"), "# Notes\n\nPlain guidance.\n");
        const result = runCheckWith(root, {STUB_MODE: "clean"});
        expect(result.code, result.out).toBe(0);
        expect(result.out).toContain("[!] handwritten skill without a template: skills/notes");
        expect(result.out).toContain("HEALTHY");
    });

    test("a retired generated skill fails through the build dry run", () => {
        const root = sandbox();
        mkdirSync(join(root, "skills", "retired"));
        writeFileSync(
            join(root, "skills", "retired", "SKILL.md"),
            "---\nname: retired\n---\n<!-- AUTO-GENERATED from retired/SKILL.md.tmpl — do not edit directly -->\n",
        );
        const result = runCheck(root);
        expect(result.code).toBe(1);
        expect(result.out).toContain("orphan: skills/retired/SKILL.md");
        expect(result.out).not.toContain("[!] handwritten skill without a template: skills/retired");
    });
});
