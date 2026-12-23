/**
 * @fileoverview 验证 发布归档显式安装 Codex 后只暴露一组带前缀的全局 Skills
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    appendFileSync,
    chmodSync,
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    realpathSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {chromium} from "playwright";
import {PACK_INSTALL_TIMEOUT_MS, packFixture} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const BROWSER_EXECUTABLE = process.env.PARAX_BROWSER_EXECUTABLE_PATH
    ?? Bun.which("google-chrome")
    ?? Bun.which("chromium")
    ?? Bun.which("chromium-browser")
    ?? chromium.executablePath();
const EXPECTED_CODEX_SKILL_COUNT = 29;
const RETIRED_ASSETS = [
    "lib/retired-capability.ts",
    "skills/retired/SKILL.md",
    "codex-skills/parax-retired/SKILL.md",
] as const;

type RunResult = {exitCode: number; stdout: string; stderr: string};

let sandbox = "";
let home = "";
let configDir = "";
let installRoot = "";
let env: LifecycleEnvironment;
let installedPackage = "";
let installResult: RunResult = {exitCode: -1, stdout: "", stderr: "install did not run"};
let setupResults: RunResult[] = [];
let repairResult: RunResult = {exitCode: -1, stdout: "", stderr: "repair did not run"};
let repairDoctorResult: RunResult = {exitCode: -1, stdout: "", stderr: "doctor did not run"};
let canonicalPlanRestored = false;
let reviewLinkRestored = false;
let codexHooksRestored = false;
let namesBeforeRepair: string[] = [];
let namesAfterRepair: string[] = [];
let beforeHead = "";
let afterHead = "";
let beforeRefs = "";
let afterRefs = "";
let beforeStatus = "";
let afterStatus = "";

/**
 * 运行隔离子进程并收集输出
 * @param command 命令及参数
 * @param cwd 工作目录
 * @param environment 子进程环境
 * @returns 退出码和标准输出错误
 */
function run(
    command: string[],
    cwd: string,
    environment: Record<string, string> = {},
): RunResult {
    const process = Bun.spawnSync(command, {
        cwd,
        env: {PATH: globalThis.process.env.PATH, ...environment},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: process.exitCode,
        stdout: process.stdout.toString(),
        stderr: process.stderr.toString(),
    };
}

/**
 * 读取真实仓库的 Git 状态
 * @param args Git 参数
 * @returns Git 标准输出
 */
function git(...args: string[]): string {
    const result = run(["git", ...args], ROOT);
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    }
    return result.stdout;
}

/**
 * 返回 Codex 安装夹具环境
 * @returns 隔离环境变量
 */
function isolatedEnv(): Record<string, string> {
    return {
        ...env,
        PARAX_HOST: "codex",
    };
}

/**
 * 列出 Codex 全局发现目录中的 ParaX Skills
 * @returns 排序后的 Skill 名称
 */
function exposedSkillNames(): string[] {
    const root = join(env.CODEX_HOME, "skills");
    if (!existsSync(root)) {
        return [];
    }
    return readdirSync(root)
        .filter((entry) => entry.startsWith("parax-"))
        .sort();
}

/**
 * 检查跨 Skill 路径是否仍指向旧安装或缺失目标
 * @param skillsDir 规范 Skill 根目录
 * @param skills 待检查 Skill 名称
 * @param exposedRoot Codex 全局 Skill 发现目录
 * @returns 失效引用说明
 */
function brokenCrossSkillReferences(
    skillsDir: string,
    skills: readonly string[],
    exposedRoot: string,
): string[] {
    const failures: string[] = [];
    for (const skill of skills) {
        const prose = readFileSync(join(skillsDir, skill, "SKILL.md"), "utf8");
        if (prose.includes("/.codex/skills/parax/codex-marketplace/")) {
            failures.push(`${skill} still points to the legacy Codex marketplace`);
        }
        for (const match of prose.matchAll(
            /\$\{PARAX_SKILLS_ROOT:-([^`\n]+?)\}\/(parax-[^/\s`]+)\/SKILL\.md/g,
        )) {
            if (match[1] !== exposedRoot) {
                failures.push(`${skill} uses the wrong Codex Skill root: ${match[1]}`);
            } else if (!existsSync(join(match[1], match[2]!, "SKILL.md"))) {
                failures.push(`${skill} points to missing Codex Skill ${match[2]}`);
            }
        }
    }
    return failures;
}

/**
 * 读取旧版 Codex 插件注册状态
 * @param cwd 命令工作目录
 * @returns 插件和市场是否仍存在
 */
function legacyRegistrations(cwd: string): {plugin: boolean; marketplace: boolean} {
    const plugins = run(["codex", "plugin", "list", "--json"], cwd, isolatedEnv());
    const marketplaces = run(
        ["codex", "plugin", "marketplace", "list", "--json"],
        cwd,
        isolatedEnv(),
    );
    expect(plugins.exitCode, plugins.stderr).toBe(0);
    expect(marketplaces.exitCode, marketplaces.stderr).toBe(0);
    const installed = (JSON.parse(plugins.stdout) as {
        installed?: Array<{pluginId?: unknown}>;
    }).installed ?? [];
    const listed = (JSON.parse(marketplaces.stdout) as {
        marketplaces?: Array<{name?: unknown}>;
    }).marketplaces ?? [];
    return {
        plugin: installed.some((row) => row.pluginId === "parax@parax-local"),
        marketplace: listed.some((row) => row.name === "parax-local"),
    };
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-release-codex-"));
    home = join(sandbox, "home");
    configDir = join(home, ".claude");
    installRoot = join(sandbox, "release");
    const packDir = join(sandbox, "pack");
    const cwd = join(sandbox, "cwd");
    env = lifecycleEnvironment(sandbox, {
        HOME: home,
        CODEX_HOME: join(home, "custom codex", ".claude"),
        CLAUDE_CONFIG_DIR: configDir,
        PARAX_STATE_ROOT: join(sandbox, "parax-state"),
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
    for (const dir of [home, configDir, installRoot, packDir, cwd]) {
        mkdirSync(dir, {recursive: true});
    }

    beforeHead = git("rev-parse", "HEAD");
    beforeRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = git("status", "--porcelain=v1");

    const tarball = packFixture(packDir, isolatedEnv());
    installResult = run(["tar", "-xzf", tarball, "-C", installRoot], cwd, isolatedEnv());
    installedPackage = installRoot;
    if (installResult.exitCode === 0) {
        const cli = join(installRoot, "bin", "parax.ts");
        for (let attempt = 0; attempt < 4; attempt++) {
            setupResults.push(run(
                [cli, "setup", "--host", "codex", "--quiet"],
                cwd,
                isolatedEnv(),
            ));
        }
        if (setupResults.every(({exitCode}) => exitCode === 0)) {
            const runtime = join(home, ".codex", "parax");
            const canonicalRoot = join(runtime, "codex-skills");
            const exposedRoot = join(env.CODEX_HOME, "skills");
            const canonicalPlan = join(canonicalRoot, "parax-plan", "SKILL.md");
            const originalPlan = readFileSync(canonicalPlan, "utf8");
            namesBeforeRepair = exposedSkillNames();
            appendFileSync(canonicalPlan, "stale\n");
            rmSync(join(exposedRoot, "parax-review"), {recursive: true, force: true});
            const hooksFile = join(env.CODEX_HOME, "hooks.json");
            const damagedHooks = JSON.parse(readFileSync(hooksFile, "utf8")) as {
                hooks?: Record<string, unknown[]>;
            };
            const preToolUse = damagedHooks.hooks?.PreToolUse;
            if (!preToolUse || preToolUse.length !== 1) {
                throw new Error("Codex Hook repair fixture did not find one PreToolUse entry");
            }
            preToolUse.pop();
            chmodSync(hooksFile, 0o600);
            writeFileSync(hooksFile, JSON.stringify(damagedHooks, null, 2) + "\n");
            if ((readFileSync(hooksFile, "utf8").match(/hooks\/codex\/safety-hook/g) ?? []).length !== 1) {
                throw new Error("Codex Hook repair mutation did not remove one entry");
            }

            for (const relative of RETIRED_ASSETS) {
                const target = join(runtime, relative);
                mkdirSync(dirname(target), {recursive: true});
                writeFileSync(target, "retired fixture\n");
            }
            symlinkSync(join(canonicalRoot, "parax-retired"), join(exposedRoot, "parax-retired"));
            repairResult = run([cli, "setup", "--repair", "--quiet"], cwd, isolatedEnv());
            if (repairResult.exitCode === 0) {
                canonicalPlanRestored = readFileSync(canonicalPlan, "utf8") === originalPlan;
                reviewLinkRestored = lstatSync(join(exposedRoot, "parax-review"))
                    .isSymbolicLink()
                    && realpathSync(join(exposedRoot, "parax-review"))
                        === realpathSync(join(canonicalRoot, "parax-review"));
                codexHooksRestored = (
                    readFileSync(hooksFile, "utf8")
                        .match(/hooks\/codex\/safety-hook/g) ?? []
                ).length === 2;
                namesAfterRepair = exposedSkillNames();
                repairDoctorResult = run([cli, "doctor"], cwd, isolatedEnv());
            }
        }
    }

    afterHead = git("rev-parse", "HEAD");
    afterRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    afterStatus = git("status", "--porcelain=v1");
}, PACK_INSTALL_TIMEOUT_MS);

afterAll(() => {
    if (sandbox) {
        rmSync(sandbox, {recursive: true, force: true});
    }
});

describe("release archive installation selects Codex", () => {
    test("the inert tarball installation and four explicit setup runs succeed", () => {
        expect(installResult.exitCode, `${installResult.stdout}\n${installResult.stderr}`).toBe(0);
        expect(setupResults).toHaveLength(4);
        for (const result of setupResults) {
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
        }
        expect(realpathSync(installedPackage).startsWith(realpathSync(sandbox))).toBe(true);
        expect(realpathSync(installedPackage).startsWith(realpathSync(ROOT))).toBe(false);
    });

    test("repeated setup keeps exactly one prefixed global registration per Skill", () => {
        expect(namesBeforeRepair).toHaveLength(EXPECTED_CODEX_SKILL_COUNT);
        expect(new Set(namesBeforeRepair).size).toBe(EXPECTED_CODEX_SKILL_COUNT);
        expect(namesBeforeRepair).toContain("parax-config");
        expect(namesBeforeRepair).toContain("parax-plan");
        expect(namesBeforeRepair).toContain("parax-review");
        expect(namesBeforeRepair).toContain("parax-ship");
        expect(namesBeforeRepair).not.toContain("plan");
        expect(namesBeforeRepair).not.toContain("review");
        expect(namesBeforeRepair).not.toContain("ship");
    });

    test("repeated setup keeps all nine Codex registrations across eight events", () => {
        const hooksFile = join(env.CODEX_HOME, "hooks.json");
        expect(existsSync(hooksFile)).toBe(true);
        const config = JSON.parse(readFileSync(hooksFile, "utf8")) as {
            hooks?: Record<string, Array<{
                matcher?: string;
                hooks?: Array<{command?: string}>;
            }>>;
        };
        const rows = Object.entries(config.hooks ?? {}).flatMap(([event, entries]) => (
            entries.map((entry) => ({event, entry}))
        ));
        const hooks = join(home, ".codex/parax/hooks/codex");
        /**
         * 返回当前平台应登记的 Codex 命令
         * @param name 包装器名称
         */
        function expectedCommand(name: string): string {
            const path = join(hooks, name);
            return JSON.stringify(process.platform === "win32" ? `${path.replaceAll("\\", "/")}.cmd` : path);
        }
        expect(rows.map(({event, entry}) => {
            expect(entry.hooks).toHaveLength(1);
            return [event, entry.matcher, entry.hooks?.[0]?.command];
        })).toEqual([
            ["PreToolUse", "Bash|apply_patch", expectedCommand("safety-hook")],
            ["PostToolUse", "request_user_input", expectedCommand("question-fallback-hook")],
            ...["UserPromptSubmit", "PreModelRequest", "PostModelRequest", "Stop", "Interrupt"]
                .map(event => [event, undefined, expectedCommand("recovery-hook")]),
            ["SessionEnd", undefined, expectedCommand("safety-hook")],
            ["SessionEnd", undefined, expectedCommand("recovery-hook")],
        ]);
    });

    test("Setup leaves Codex routing onboarding to the Skill preamble", () => {
        const globalInstructions = join(env.CODEX_HOME, "AGENTS.md");
        expect(existsSync(globalInstructions)).toBe(false);
        expect(existsSync(join(sandbox, "cwd", "CLAUDE.md"))).toBe(false);
        expect(existsSync(join(sandbox, "cwd", "AGENTS.md"))).toBe(false);
        const declineFiles = [
            ...new Bun.Glob("**/routing-declined-*").scanSync({cwd: env.PARAX_STATE_ROOT}),
        ];
        expect(declineFiles).toEqual([]);
        expect(setupResults[0]?.stdout).not.toContain("Automatic routing");
        expect(setupResults[0]?.stdout).toContain(
            "Codex safety Hooks: open /hooks to review and trust the ParaX definitions",
        );
    });

    test("repair restores damaged canonical content and a missing exposed link", () => {
        expect(repairResult.exitCode, `${repairResult.stdout}\n${repairResult.stderr}`).toBe(0);
        expect(canonicalPlanRestored).toBe(true);
        expect(reviewLinkRestored).toBe(true);
        expect(codexHooksRestored).toBe(true);
        if (process.platform !== "win32") {
            expect(statSync(join(env.CODEX_HOME, "hooks.json")).mode & 0o777).toBe(0o600);
        }
        expect(namesAfterRepair).toEqual(namesBeforeRepair);
        expect(repairDoctorResult.exitCode, `${repairDoctorResult.stdout}\n${repairDoctorResult.stderr}`)
            .toBe(0);
        expect(repairDoctorResult.stdout).toContain("Codex legacy plugin registration absent");
        expect(repairDoctorResult.stdout).toContain("OpenAI Codex CLI hooks configured 9/9");
        expect(repairDoctorResult.stdout).toContain("HEALTHY");
    });

    test("repair removes retired runtime files and Skill discovery links", () => {
        expect(repairResult.exitCode, `${repairResult.stdout}\n${repairResult.stderr}`).toBe(0);
        for (const relative of RETIRED_ASSETS) {
            expect(existsSync(join(home, ".codex", "parax", relative)), relative).toBe(false);
        }
        expect(readdirSync(join(env.CODEX_HOME, "skills"))).not.toContain("parax-retired");
    });

    test("explicit setup creates a durable runtime and flat prefixed Skill links", () => {
        const runtimeRoot = join(home, ".codex", "parax");
        for (const asset of ["assets", "bin", "hosts", "lib", "docs", "hooks", "skills"]) {
            const target = join(runtimeRoot, asset);
            expect(lstatSync(target).isSymbolicLink(), `${asset} still depends on the package cache`)
                .toBe(false);
            expect(realpathSync(target).startsWith(realpathSync(runtimeRoot))).toBe(true);
            expect(realpathSync(target).startsWith(realpathSync(installedPackage))).toBe(false);
        }
        expect(readFileSync(join(runtimeRoot, "assets", "pretext", "pretext.js")))
            .toEqual(readFileSync(join(ROOT, "assets", "pretext", "pretext.js")));
        expect(readFileSync(join(runtimeRoot, "assets", "pretext", "LICENSE")))
            .toEqual(readFileSync(join(ROOT, "assets", "pretext", "LICENSE")));

        expect(existsSync(join(runtimeRoot, "bin", "parax-skill-routing.ts"))).toBe(true);
        const canonicalRoot = join(runtimeRoot, "codex-skills");
        const exposedRoot = join(env.CODEX_HOME, "skills");
        const skills = readdirSync(canonicalRoot).sort();
        expect(skills).toEqual(namesAfterRepair);
        expect(skills).toHaveLength(EXPECTED_CODEX_SKILL_COUNT);
        expect(skills).toContain("parax-careful");
        expect(skills).toContain("parax-freeze");
        expect(skills).toContain("parax-unfreeze");
        expect(skills).toContain("parax-codex");
        for (const skill of skills) {
            const exposed = join(exposedRoot, skill);
            expect(lstatSync(exposed).isSymbolicLink(), `${skill} is not a discovery link`).toBe(true);
            expect(realpathSync(exposed)).toBe(realpathSync(join(canonicalRoot, skill)));
        }
        const plan = readFileSync(join(canonicalRoot, "parax-plan", "SKILL.md"), "utf8");
        const metadata = readFileSync(
            join(canonicalRoot, "parax-plan", "agents", "openai.yaml"),
            "utf8",
        );
        expect(plan).toContain("name: parax-plan");
        expect(plan).toContain("$parax-plan");
        expect(plan).not.toContain("/parax:plan");
        expect(metadata).toContain("display_name: \"ParaX Plan\"");
        expect(metadata).toContain("default_prompt: \"Use $parax-plan for this task.\"");
        expect(brokenCrossSkillReferences(canonicalRoot, skills, exposedRoot)).toEqual([]);
    });

    test("setup removes every legacy discovery source and leaves package sources clean", () => {
        const registrations = legacyRegistrations(sandbox);
        expect(registrations).toEqual({plugin: false, marketplace: false});
        expect(existsSync(join(env.CODEX_HOME, "skills", "parax"))).toBe(false);
        expect(existsSync(join(home, ".codex", "plugins", "cache", "parax-local"))).toBe(false);
        expect(existsSync(join(home, ".codex", "parax", "codex-marketplace"))).toBe(false);
        expect(existsSync(join(installedPackage, ".agents"))).toBe(false);
    });

    test("the cross-Skill path guard rejects a legacy marketplace path", () => {
        const canonicalRoot = join(home, ".codex", "parax", "codex-skills");
        const skillPath = join(canonicalRoot, "parax-autoplan", "SKILL.md");
        const source = readFileSync(skillPath, "utf8");
        const current = `\${PARAX_SKILLS_ROOT:-${join(env.CODEX_HOME, "skills")}}/parax-plan-review/SKILL.md`;
        const former = "${PARAX_SKILLS_ROOT:-$HOME/.codex/skills/parax/codex-marketplace/plugins/parax/skills}/plan-review/SKILL.md";
        expect(source).toContain(current);
        writeFileSync(skillPath, source.replace(current, former));
        try {
            const mutated = readFileSync(skillPath, "utf8");
            expect(mutated).not.toContain(current);
            expect(brokenCrossSkillReferences(
                canonicalRoot,
                ["parax-autoplan"],
                join(env.CODEX_HOME, "skills"),
            )).toEqual(["parax-autoplan still points to the legacy Codex marketplace"]);
            writeFileSync(skillPath, source.replace(current, "${PARAX_SKILLS_ROOT:-$HOME/.codex/skills}/parax-plan-review/SKILL.md"));
            expect(brokenCrossSkillReferences(canonicalRoot, ["parax-autoplan"], join(env.CODEX_HOME, "skills")))
                .toEqual(["parax-autoplan uses the wrong Codex Skill root: $HOME/.codex/skills"]);
        } finally {
            writeFileSync(skillPath, source);
        }
    });

    test("Codex selection creates no Claude runtime Skills or settings", () => {
        expect(existsSync(join(home, ".parax", "runtime"))).toBe(false);
        expect(existsSync(join(home, ".claude", "skills"))).toBe(false);
        expect(existsSync(join(configDir, "settings.json"))).toBe(false);
    });

    test.each(["cli", "rt", "nested", "same", "bin"])("a custom POSIX launcher upgrades and uninstalls in a new shell: %s", (entry) => {
        const box = join(sandbox, entry);
        const paths = lifecycleEnvironment(box, {PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE});
        const cleanState = entry !== "cli" && entry !== "rt";
        const parent = entry === "nested" || entry === "same" ? paths.PARAX_STATE_ROOT : box;
        const root = entry === "same" ? parent : join(parent, "user's releases");
        const bin = join(entry === "bin" ? paths.PARAX_STATE_ROOT : box, "custom bin");
        const version = JSON.parse(readFileSync(join(installRoot, "package.json"), "utf8")).version;
        cpSync(installRoot, join(root, "releases", version), {recursive: true});
        const installed = run([join(ROOT, "install.sh"), "--version", version, "--host", "claude", "--quiet"], box,
            {...paths, PARAX_INSTALL_ROOT: root, PARAX_BIN_DIR: bin});
        expect(installed.exitCode, installed.stderr).toBe(0);
        const launcher = join(bin, "parax");
        const sibling = join(bin, "other-tool");
        writeFileSync(sibling, "external", {mode: 0o755});
        const other = join(paths.HOME, ".local/bin/parax");
        mkdirSync(dirname(other), {recursive: true});
        writeFileSync(other, "third party\n");
        const next = join(root, "releases", "1.0.1");
        cpSync(installRoot, next, {recursive: true});
        const manifest = join(next, "package.json");
        writeFileSync(manifest, JSON.stringify({...JSON.parse(readFileSync(manifest, "utf8")), version: "1.0.1"}));
        const command = entry !== "rt" ? [launcher, "upgrade"]
            : [process.execPath, join(paths.HOME, ".parax/runtime/bin/parax-upgrade.ts")];
        const upgrade = run([...command, "--version", "1.0.1", "--base-url", "http://127.0.0.1:1"], paths.HOME, paths);
        expect(upgrade.exitCode, upgrade.stderr).toBe(0);
        expect(run([launcher, "--version"], paths.HOME, paths).stdout).toBe("1.0.1\n");
        expect(existsSync(join(paths.HOME, ".parax/install"))).toBe(false);
        const checkout = join(root, "releases", "2.0.0");
        if (entry !== "rt") {
            mkdirSync(join(checkout, ".git"), {recursive: true});
            writeFileSync(join(checkout, "package.json"), JSON.stringify({name: "parax-skills", version: "2.0.0"}));
        }
        const state = join(paths.PARAX_STATE_ROOT, "parax.db");
        const projects = join(paths.PARAX_STATE_ROOT, "projects");
        writeFileSync(state, "data");
        mkdirSync(projects, {recursive: true});
        const records = ["slug-cache", "codex-hooks", "chromium-profile"].map(name => join(paths.PARAX_STATE_ROOT, name));
        for (const dir of records) {
            mkdirSync(dir, {recursive: true});
        }
        const hookLog = join(paths.PARAX_STATE_ROOT, "hook-errors.log");
        writeFileSync(hookLog, "failure");
        const profile = join(box, "external-profile");
        mkdirSync(profile);
        const uninstall = run([launcher, "uninstall", "--force", ...(cleanState ? [] : ["--keep-state"])], paths.HOME,
            {...paths, PARAX_CHROMIUM_PROFILE: profile});
        expect(uninstall.exitCode, uninstall.stderr).toBe(0);
        expect(existsSync(launcher)).toBe(false);
        expect(readFileSync(sibling, "utf8")).toBe("external");
        expect(existsSync(state)).toBe(!cleanState);
        expect(existsSync(projects)).toBe(!cleanState);
        expect(existsSync(profile)).toBe(true);
        expect([...records, hookLog].filter(path => existsSync(path))).toEqual(cleanState ? [] : [...records, hookLog]);
        if (entry !== "rt") {
            expect(existsSync(join(checkout, ".git"))).toBe(true);
            expect(existsSync(join(root, "current-version"))).toBe(false);
            expect(readdirSync(join(root, "releases"))).toEqual(["2.0.0"]);
        } else {
            expect(existsSync(root)).toBe(false);
        }
        expect(readFileSync(other, "utf8")).toBe("third party\n");
    }, PACK_INSTALL_TIMEOUT_MS);

    test("the packaged Codex lifecycle never mutates the real repository", () => {
        expect(afterHead).toBe(beforeHead);
        expect(afterRefs).toBe(beforeRefs);
        expect(afterStatus).toBe(beforeStatus);
    });
});
