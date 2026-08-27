/**
 * @fileoverview 验证 skill:check 同时检查跟踪产物和临时宿主产物
 *
 * Tier: gate. Cost: free. Method: real generation and freshness checks in temporary repositories.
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
const EXPECTED_CODEX_SKILL_COUNT = 27;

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
 * @param root 仓库副本根目录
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
 * @returns 临时仓库根目录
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
 * @param root 仓库副本根目录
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
 * @param root 仓库副本根目录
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
    localSkillRoot: ".mirror/skills",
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
        expect(check.out).toContain("HEALTHY");
        expect(check.code).toBe(0);
        expect(existsSync(join(root, ".agents"))).toBe(false);
        expect(existsSync(join(root, ".mirror"))).toBe(false);
    });
});
