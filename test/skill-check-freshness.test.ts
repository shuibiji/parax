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
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {execFileSync, spawnSync} from "node:child_process";
import {templateDirectories} from "../scripts/gen-llms-txt.ts";

const ROOT = join(import.meta.dir, "..");
const sandboxes: string[] = [];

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
 * @returns 退出码和合并输出
 */
function runGenerator(
    root: string,
    host: string,
    outputRoot?: string,
): RunResult {
    const result = spawnSync(
        "bun",
        [join(root, "scripts", "gen-skill-docs.ts")],
        {
            cwd: root,
            encoding: "utf8",
            env: {
                ...process.env,
                HOME: join(root, "home"),
                PARAX_HOST: host,
                PARAX_GENERATED_ROOT: outputRoot,
            },
            timeout: 120_000,
        },
    );
    return {
        code: result.status ?? -1,
        out: `${result.stdout ?? ""}${result.stderr ?? ""}`.replaceAll("\\", "/"),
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
    cpSync(join(ROOT, "package.json"), join(root, "package.json"));
    symlinkSync(join(ROOT, "node_modules"), join(root, "node_modules"), process.platform === "win32" ? "junction" : "dir");
    mkdirSync(join(root, "home"));
    const baseline = runGenerator(root, "claude");
    expect(baseline.code, baseline.out).toBe(0);
    return root;
}

/**
 * 运行仓库副本中的 skill-check
 * @param root 仓库副本的最上层目录
 * @param extraEnv 额外的环境变量
 * @param cwd 调用检查器的工作目录
 * @returns 退出码和合并输出
 */
function runCheck(root: string, extraEnv: Record<string, string> = {}, cwd = root): RunResult {
    const result = spawnSync("bun", [join(root, "scripts", "skill-check.ts")], {
        cwd,
        encoding: "utf8",
        env: {...process.env, HOME: join(root, "home"), PARAX_HOST: "claude", PARAX_GENERATED_ROOT: undefined, ...extraEnv},
        timeout: 120_000,
    });
    return {
        code: result.status ?? -1,
        out: `${result.stdout ?? ""}${result.stderr ?? ""}`.replaceAll("\\", "/"),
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
        "[claude, codex, agy]",
        "[claude, codex, agy, mirror]",
    );
    if (registered === original || !registered.includes("[claude, codex, agy, mirror]")) {
        throw new Error("mirror host mutation anchors did not apply");
    }
    writeFileSync(indexPath, registered);
    // 临时宿主也需要登记外审目标，沿用 Codex 的选择
    const agents = join(root, "lib/agents/driver.ts");
    writeFileSync(agents, readFileSync(agents, "utf8")
        .replace('AGENT_NAMES = [', 'AGENT_NAMES = ["mirror", ')
        .replace('DEFAULT_EXTERNAL_AGENT = {', 'DEFAULT_EXTERNAL_AGENT = {mirror: "claude", '));
}

describe("skill:check freshness", () => {
    test("current tracked output and transient host builds are healthy", () => {
        const root = sandbox();
        const check = runCheck(root);
        expect(check.out).toContain("claude tracked host output");
        expect(check.out).toContain("codex transient host output");
        expect(check.out).toContain("[✓] agy transient host output");
        expect(check.out).toContain("source checkout has no transient .agents output");
        expect(check.out).toContain("HEALTHY");
        expect(check.code).toBe(0);
        expect(existsSync(join(root, ".agents"))).toBe(false);
    });

    test("an empty independent root reports stale files without writing them", () => {
        const root = sandbox();
        const output = join(root, "empty");
        mkdirSync(output);
        const check = runCheck(root, {PARAX_GENERATED_ROOT: output});
        expect(check.code).toBe(1);
        expect(check.out).toContain("skills/bdd/SKILL.md");
        expect(check.out).toContain("[✗] claude tracked host output");
        expect(readdirSync(output)).toEqual([]);
    });

    test("a relative output root is resolved from the caller for the dry run", () => {
        const root = sandbox();
        const cwd = join(root, "home");
        const generated = runGenerator(root, "claude", join(cwd, "output"));
        expect(generated.code, generated.out).toBe(0);
        const check = runCheck(root, {PARAX_GENERATED_ROOT: "output"}, cwd);
        expect(check.code, check.out).toBe(0);
        expect(check.out).toContain("HEALTHY");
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
        const product = "skills/bdd/SKILL.md";
        const template = join(root, `${product}.tmpl`);
        const prose = "Fixture prose for a valid uncommitted rebuild.";
        execFileSync("git", ["init", "--quiet"], {cwd: root});
        execFileSync("git", ["add", "--", product], {cwd: root});
        writeFileSync(template, `${readFileSync(template, "utf8")}\n\n${prose}\n`);
        const generated = runGenerator(root, "claude");
        expect(generated.code, generated.out).toBe(0);
        expect(existsSync(join(root, ".agents"))).toBe(false);

        const check = runCheck(root);
        expect(check.out).toContain("HEALTHY");
        expect(check.code).toBe(0);
        expect(readFileSync(join(root, product), "utf8")).toContain(prose);
        expect(execFileSync("git", ["diff", "--name-only", "--", product], {cwd: root, encoding: "utf8"}).trim())
            .toBe(product);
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
        const expected = templateDirectories(root)
            .map((name) => name.startsWith("parax-") ? name : `parax-${name}`)
            .sort();
        expect(names).toEqual(expected);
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
        expect(check.out).toContain("[✓] mirror transient host output");
        expect(check.out).toMatch(/built \d+ mirror skills into \.mirror\/skills\//);
        expect(existsSync(join(root, ".agents"))).toBe(false);
        expect(existsSync(join(root, ".mirror"))).toBe(false);
    });
});

/**
 * 在仓库副本里用最小产物单独触发各宿主的内容检查
 * @param root 仓库副本的最上层目录
 */
function stubGenerator(root: string): void {
    writeFileSync(join(root, "scripts", "gen-skill-docs.ts"), `import {mkdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";

export function hasGeneratedHeader(content: string): boolean {
    return content.includes("<!-- AUTO-GENERATED from ");
}

if (import.meta.main && process.env.STUB_MODE === "error") {
    console.error("preamble-contract: stub failure");
    process.exit(2);
}

if (import.meta.main && process.env.PARAX_HOST === "agy" && process.env.PARAX_GENERATED_ROOT) {
    const skill = join(process.env.PARAX_GENERATED_ROOT, ".gemini/config/plugins/parax/skills/parax-plan");
    mkdirSync(join(skill, "references"), {recursive: true});
    writeFileSync(join(skill, "SKILL.md"), "Run /parax-plan.\\n");
    const text = process.env.STUB_MODE === "agy-prefix" ? "Use /parax:review or $parax-plan." : "Use /parax-review.";
    writeFileSync(join(skill, "references/part-01.md"), text);
}
if (import.meta.main && process.env.PARAX_HOST === "codex" && process.env.PARAX_GENERATED_ROOT) {
    if (process.env.STUB_MODE === "missing-root") {
        process.exit(0);
    }
    const skills = join(process.env.PARAX_GENERATED_ROOT, ".agents", "skills");
    mkdirSync(join(skills, "parax-plan"), {recursive: true});
    if (process.env.STUB_MODE === "invocation") {
        writeFileSync(join(skills, "parax-plan", "SKILL.md"), [
            "Run /parax-plan now.",
            "Then /parax:review again.",
            "Use bin/parax-plan.ts and /parax-plan.XXXXXX.",
            "Read ~/.codex/skills/parax-plan or /tmp/cache+/parax-plan",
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
    test("rejects both foreign prefixes inside an AGY reference", () => {
        const root = sandbox();
        stubGenerator(root);
        const result = runCheck(root, {STUB_MODE: "agy-prefix"});
        expect(result.code).toBe(1);
        expect(result.out).toContain("[✓] codex transient host output");
        expect(result.out).toContain("[✗] agy transient host output");
        for (const call of ["/parax:review", "$parax-plan"]) {
            expect(result.out).toContain(`parax-plan/references/part-01.md:1: invalid agy invocation ${call}`);
        }
    });

    test("rejects both foreign prefixes in Claude sections", () => {
        const root = sandbox();
        stubGenerator(root);
        writeFileSync(join(root, "skills/ship/sections/tests.md"), "Use /parax-ship or $parax-review.");
        const result = runCheck(root, {STUB_MODE: "clean"});
        expect(result.code).toBe(1);
        expect(result.out).toContain("[✗] claude tracked host output");
        for (const call of ["/parax-ship", "$parax-review"]) {
            expect(result.out).toContain(`skills/ship/sections/tests.md:1: invalid claude invocation ${call}`);
        }
    });

    test("each Codex output problem fails the check on its own", () => {
        for (const [mode, expected] of [
            ["missing-root", [".agents/skills: generated skills directory is missing"]],
            ["missing", ["parax-empty: missing SKILL.md"]],
            ["invocation", [
                "parax-plan/SKILL.md:1: invalid codex invocation /parax-plan",
                "parax-plan/SKILL.md:2: invalid codex invocation /parax:review",
            ]],
            ["claude-path", ["parax-plan/SKILL.md:1: leftover Claude skill path .claude/skills"]],
        ] as const) {
            const root = sandbox();
            stubGenerator(root);
            const result = runCheck(root, {STUB_MODE: mode});
            expect(result.code, result.out).toBe(1);
            expect(result.out).toContain("[✗] codex transient host output");
            for (const line of expected) {
                expect(result.out).toContain(line);
            }
            expect(result.out).not.toContain("parax-plan/SKILL.md:3");
            expect(result.out).not.toContain("parax-plan/SKILL.md:4");
            expect(result.out).toContain("FAILED");
        }
    });

    test.each(["", '"', "'"])("bad browser calls fail the check on their own with their locations (%s)", (quote) => {
        const root = sandbox();
        stubGenerator(root);
        mkdirSync(join(root, "skills", "notes", "sections"), {recursive: true});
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
            "# bun ${PARAX_ROOT}/bin/parax-browser.ts commented",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts status # parax-browser.ts commented",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts \\",
            "  snapshot parax-browser.ts",
            "printf \"%s %s\" \"parax-browser.ts\" \"not-a-command\"",
            "bun ${PARAX_ROOT}/bin/parax-browser.ts",
            "${PARAX_ROOT}/bin/parax-browser.ts gotoo",
            "bun --smol ${PARAX_ROOT}/bin/parax-browser.ts gotoo",
            "if FOO=1 bun ${PARAX_ROOT}/bin/parax-browser.ts gotoo; then :; fi",
            "```",
            "",
        ].map((line) => line.replaceAll(
            "${PARAX_ROOT}/bin/parax-browser.ts",
            quote + "${PARAX_ROOT}/bin/parax-browser.ts" + quote,
        )).join("\n"));
        writeFileSync(join(root, "skills", "notes", "sections", "b.md"), "```bash\nbun ./bin/parax-browser.ts gotoo\n```\n");
        mkdirSync(join(root, "skills", ".backup"));
        writeFileSync(join(root, "skills", ".backup", "SKILL.md"), "```bash\nbun ${PARAX_ROOT}/bin/parax-browser.ts gotoo\n```\n");
        const result = runCheck(root, {STUB_MODE: "clean"});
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
        expect(result.out).not.toContain("unknown browser command 'commented'");
        expect(result.out).toContain("skills/notes/SKILL.md:19: snapshot expects 0 positional arguments");
        expect(result.out).not.toContain("not-a-command");
        expect(result.out).not.toContain("skills/notes/SKILL.md:21");
        expect(result.out).toContain("skills/notes/SKILL.md:22: missing browser command");
        expect(result.out).toContain("skills/notes/SKILL.md:23: unknown browser command 'gotoo'");
        expect(result.out).toContain("skills/notes/SKILL.md:24: unknown browser command 'gotoo'");
        expect(result.out).toContain("skills/notes/SKILL.md:25: unknown browser command 'gotoo'");
        expect(result.out).toContain("skills/notes/sections/b.md:2: unknown browser command 'gotoo'");
        expect(result.out).not.toContain(".backup");
        expect(result.out).toContain("[!] handwritten skill without a template: skills/notes");
        expect(result.out).toContain("FAILED");
    });

    test("a build entry error fails the check and keeps the build entry message", () => {
        const root = sandbox();
        stubGenerator(root);
        const result = runCheck(root, {STUB_MODE: "error"});
        expect(result.code).toBe(1);
        expect(result.out).toContain("preamble-contract: stub failure");
        expect(result.out).toContain("[✗] claude tracked host output");
        expect(result.out).toContain("FAILED");
    });

    test("a handwritten skill is listed as a reminder and does not fail the check by itself", () => {
        const root = sandbox();
        stubGenerator(root);
        mkdirSync(join(root, "skills", "notes"));
        writeFileSync(join(root, "skills", "notes", "SKILL.md"), "# Notes\n\nPlain guidance.\n");
        const result = runCheck(root, {STUB_MODE: "clean"});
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
