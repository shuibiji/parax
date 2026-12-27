/**
 * @fileoverview 验证 归档安装创建完整且可修复的 Claude 运行时
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    readlinkSync,
    realpathSync,
    rmSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {BROWSER_EXECUTABLE} from "./helpers/install-browser-locator.ts";
import {PACK_INSTALL_TIMEOUT_MS, packFixture, releaseServer} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const RETIRED_ASSETS = [
    "lib/retired-capability.ts",
    "skills/retired/SKILL.md",
    "claude-plugin/skills/retired/SKILL.md",
] as const;

type RunResult = {exitCode: number; stdout: string; stderr: string};
type HookEntry = {
    matcher?: string;
    hooks?: Array<{type?: string; command?: string; timeout?: number}>;
};
type ClaudeSettings = {
    theme?: string;
    hooks?: Record<string, HookEntry[]>;
};

let sandbox = "";
let home = "";
let configDir = "";
let stateRoot = "";
let installRoot = "";
let installedPackage = "";
let runtimeRoot = "";
let baseEnv: LifecycleEnvironment;
let claudeInvocationMarker = "";
let packedFiles: string[] = [];
let settingsAfterInstall = "";
let settingsAfterRepair = "";
let packResult: RunResult;
let installResult: RunResult;
let setupResult: RunResult = {exitCode: -1, stdout: "", stderr: "setup did not run"};
let collisionResult: RunResult = {exitCode: -1, stdout: "", stderr: "collision probe did not run"};
let rerunResult: RunResult = {exitCode: -1, stdout: "", stderr: "repair setup did not run"};
let browserResult: RunResult = {exitCode: -1, stdout: "", stderr: "installed browser did not run"};
let beforeHead = "";
let afterHead = "";
let beforeRefs = "";
let afterRefs = "";
let beforeStatus = "";
let afterStatus = "";

/**
 * 执行测试命令
 * @param command 命令及参数
 * @param cwd 工作目录
 * @param env 附加环境变量
 * @returns 命令结果
 */
function run(command: string[], cwd: string, env: Record<string, string> = {}): RunResult {
    const p = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: p.exitCode,
        stdout: p.stdout.toString(),
        stderr: p.stderr.toString(),
    };
}

/**
 * 在真实仓库中执行 Git 命令
 * @param args Git 参数
 * @returns 标准输出
 */
function git(...args: string[]): string {
    const r = run(["git", ...args], ROOT);
    if (r.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
    }
    return r.stdout;
}

/**
 * 组装安装夹具的隔离环境
 * @returns 隔离环境
 */
function isolatedEnv(): Record<string, string> {
    return {
        ...baseEnv,
        PATH: `${join(sandbox, "fake-bin")}:${process.env.PATH ?? ""}`,
    };
}

/**
 * 读取 Claude 设置文件
 * @returns Claude 设置
 */
function readSettings(): ClaudeSettings {
    return JSON.parse(readFileSync(join(configDir, "settings.json"), "utf8")) as ClaudeSettings;
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "pri-"));
    home = join(sandbox, "home");
    configDir = join(home, ".claude");
    stateRoot = join(sandbox, "state");
    installRoot = join(sandbox, "release");
    runtimeRoot = join(home, ".parax", "runtimes", "claude");
    claudeInvocationMarker = join(sandbox, "claude-was-invoked");
    const packDir = join(sandbox, "pack");
    const installCwd = join(sandbox, "install-cwd");
    const fakeBin = join(sandbox, "fake-bin");
    baseEnv = lifecycleEnvironment(sandbox, {
        HOME: home,
        CLAUDE_CONFIG_DIR: configDir,
        PARAX_STATE_ROOT: stateRoot,
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
    for (const dir of [home, configDir, stateRoot, installRoot, packDir, installCwd, fakeBin]) {
        mkdirSync(dir, {recursive: true});
    }

    const claudeStub = join(fakeBin, "claude");
    writeFileSync(claudeStub, `#!/bin/sh\nprintf invoked > ${JSON.stringify(claudeInvocationMarker)}\nexit 97\n`);
    chmodSync(claudeStub, 0o755);

    const settings: ClaudeSettings = {
        theme: "dark",
        hooks: {
            PreToolUse: [
                {
                    matcher: "Bash",
                    hooks: [{type: "command", command: "/opt/company/pre-tool", timeout: 9}],
                },
                {
                    matcher: "Write|Edit",
                    hooks: [{
                        type: "command",
                        command: `"${runtimeRoot}"/hosts/claude/hooks/freeze-hook`,
                        timeout: 5,
                    }],
                },
            ],
            Stop: [{hooks: [{type: "command", command: "/opt/company/stop"}]}],
        },
    };
    writeFileSync(join(configDir, "settings.json"), JSON.stringify(settings, null, 2) + "\n");

    const personalSkills = join(configDir, "skills");
    const currentFlat = join(runtimeRoot, "claude-skills", "parax-review");
    mkdirSync(currentFlat, {recursive: true});
    mkdirSync(personalSkills, {recursive: true});
    writeFileSync(join(currentFlat, "SKILL.md"), "---\nname: review\n---\n");
    writeFileSync(join(runtimeRoot, ".parax-owned.json"), JSON.stringify({
        package: "parax-skills",
        version: "0.9.0",
        host: "claude",
        installation: {method: "release", baseUrl: "https://example.test/releases"},
    }, null, 2) + "\n");
    symlinkSync(currentFlat, join(personalSkills, "parax-review"));

    const legacyRoot = join(sandbox, "legacy-parax-source");
    const legacySource = join(legacyRoot, "skills");
    mkdirSync(legacyRoot, {recursive: true});
    writeFileSync(join(legacyRoot, "package.json"), '{"name":"parax"}\n');
    for (const [externalName, sourceName] of [
        ["parax-plan", "plan"],
        ["parax-parax-upgrade", "parax-upgrade"],
    ] as const) {
        const source = join(legacySource, sourceName, "SKILL.md");
        const target = join(personalSkills, externalName, "SKILL.md");
        mkdirSync(dirname(source), {recursive: true});
        mkdirSync(dirname(target), {recursive: true});
        writeFileSync(source, `---\nname: ${sourceName}\n---\n`);
        symlinkSync(source, target);
    }

    const foreignRoot = join(sandbox, "foreign-source");
    const foreignSkill = join(foreignRoot, "skills", "private", "SKILL.md");
    mkdirSync(dirname(foreignSkill), {recursive: true});
    writeFileSync(join(foreignRoot, "package.json"), '{"name":"another-package"}\n');
    writeFileSync(foreignSkill, "---\nname: private\n---\n");
    const foreignTarget = join(personalSkills, "parax-private", "SKILL.md");
    mkdirSync(dirname(foreignTarget), {recursive: true});
    symlinkSync(foreignSkill, foreignTarget);

    const companySkill = join(personalSkills, "company-plan");
    mkdirSync(companySkill, {recursive: true});
    writeFileSync(join(companySkill, "SKILL.md"), "---\nname: company-plan\n---\n");

    beforeHead = git("rev-parse", "HEAD");
    beforeRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = git("status", "--porcelain=v1");

    const tarball = packFixture(packDir, isolatedEnv());
    packResult = run(["tar", "-tzf", tarball], installCwd, isolatedEnv());
    packedFiles = packResult.stdout.trim().split("\n");
    installResult = run(["tar", "-xzf", tarball, "-C", installRoot], installCwd, isolatedEnv());
    installedPackage = installRoot;
    const installedCli = join(installRoot, "bin", "parax.ts");

    if (installResult.exitCode === 0 && existsSync(installedCli)) {
        const expectedCollision = join(personalSkills, "parax");
        mkdirSync(join(expectedCollision, ".claude-plugin"), {recursive: true});
        writeFileSync(
            join(expectedCollision, ".claude-plugin", "plugin.json"),
            '{"name":"foreign"}\n',
        );
        collisionResult = run([
            installedCli, "setup", "--host", "claude", "--quiet",
        ], installCwd, isolatedEnv());
        rmSync(expectedCollision, {recursive: true, force: true});

        setupResult = run([
            installedCli, "setup", "--host", "claude", "--quiet",
        ], installCwd, isolatedEnv());
    }

    if (setupResult.exitCode === 0) {
        settingsAfterInstall = readFileSync(join(configDir, "settings.json"), "utf8");

        // 删除运行时资产和注册项以验证修复
        rmSync(join(runtimeRoot, "bin"), {recursive: true, force: true});
        rmSync(join(runtimeRoot, "node_modules", "playwright"), {recursive: true, force: true});
        unlinkSync(join(configDir, "skills", "parax"));
        for (const relative of RETIRED_ASSETS) {
            const target = join(runtimeRoot, relative);
            mkdirSync(dirname(target), {recursive: true});
            writeFileSync(target, "retired fixture\n");
        }
        rerunResult = run([
            installedCli, "setup", "--host", "claude",
        ], installCwd, isolatedEnv());
        settingsAfterRepair = readFileSync(join(configDir, "settings.json"), "utf8");
        if (rerunResult.exitCode === 0) {
            browserResult = run([
                "bun", join(runtimeRoot, "bin", "parax-browser.ts"), "status",
            ], installCwd, {
                ...isolatedEnv(),
                PARAX_PROJECT_SLUG: "owner-repo",
            });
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

describe("release archive installation configures Claude as a local skills-dir plugin", () => {
    test("install.sh activates the actual package and a fresh launcher retains its release source", () => {
        const box = mkdtempSync(join(sandbox, "launcher-"));
        const environment = lifecycleEnvironment(box, {PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE});
        const assets = join(sandbox, "pack");
        const site = releaseServer(assets);
        try {
            const result = run(["sh", join(ROOT, "install.sh"), "--base-url", site.baseUrl + "/", "--host", "claude", "--quiet"], box, environment);
            expect(result.exitCode, result.stderr).toBe(0);
            const version = readFileSync(join(ROOT, "VERSION"), "utf8").trim();
            expect(readFileSync(join(assets, "requests"), "utf8").trim().split("\n")).toEqual(["/latest/download/VERSION", `/download/v${version}/parax-${version}.tar.gz`]);
            const launcher = join(environment.HOME, ".local/bin/parax");
            expect(run([launcher, "--version"], box, environment).stdout.trim()).toBe(version);
            const repair = run([launcher, "setup", "--repair", "--quiet"], box, environment);
            expect(repair.exitCode, repair.stderr).toBe(0);
            const marker = JSON.parse(readFileSync(join(environment.HOME, ".parax/runtimes/claude/.parax-owned.json"), "utf8"));
            expect(marker.installation).toEqual({method: "release", baseUrl: site.baseUrl});
        } finally {
            site.stop();
        }
    }, PACK_INSTALL_TIMEOUT_MS);

    test("fresh setup preserves a selected host's own release base when the mirrors differ", () => {
        const box = mkdtempSync(join(sandbox, "mirrors-"));
        const env = lifecycleEnvironment(box, {PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE});
        const cli = join(installedPackage, "bin", "parax.ts");
        for (const host of ["claude", "codex"]) {
            const first = run([process.execPath, cli, "setup", "--host", host, "--quiet"], box,
                {...env, PARAX_INSTALL_METHOD: "release", PARAX_INSTALL_SOURCE: `https://${host}.example.test`});
            expect(first.exitCode, first.stderr).toBe(0);
        }
        const select = run([process.execPath, cli, "setup", "--host", "codex", "--quiet"], box, env);
        expect(select.exitCode, select.stderr).toBe(0);
        const repaired = run([process.execPath, cli, "setup", "--repair", "--quiet"], box, env);
        expect(repaired.exitCode, repaired.stderr).toBe(0);
        for (const [host, runtime] of [["claude", ".parax/runtimes/claude"], ["codex", ".parax/runtimes/codex"]] as const) {
            const marker = JSON.parse(readFileSync(join(env.HOME, runtime, ".parax-owned.json"), "utf8"));
            expect(marker.installation).toEqual({method: "release", baseUrl: `https://${host}.example.test`});
        }
    }, PACK_INSTALL_TIMEOUT_MS);

    test("the real tarball installs inertly, then the installed production CLI succeeds without invoking Claude", () => {
        expect(packResult.exitCode, packResult.stderr).toBe(0);
        expect(installResult.exitCode, `${installResult.stdout}\n${installResult.stderr}`).toBe(0);
        expect(collisionResult.exitCode).toBe(1);
        expect(collisionResult.stderr).toContain("refusing to replace foreign Claude plugin");
        expect(setupResult.exitCode, `${setupResult.stdout}\n${setupResult.stderr}`).toBe(0);
        expect(existsSync(claudeInvocationMarker), "setup invoked `claude plugin ...`").toBe(false);
        expect(existsSync(join(installedPackage, "package.json"))).toBe(true);
        expect(realpathSync(installedPackage).startsWith(realpathSync(sandbox))).toBe(true);
        expect(realpathSync(installedPackage).startsWith(realpathSync(ROOT))).toBe(false);
    });

    test("the release archive contains browser runtime sources and no Claude plugin manifest", () => {
        for (const path of [
            "assets/pretext/pretext.js",
            "assets/pretext/LICENSE",
            "PARAX.md",
            "bin/parax-branch-guard.ts",
            "bin/parax-browser.ts",
            "bin/parax-recovery.ts",
            "bin/parax-qa-run.ts",
            "bin/parax-skill-routing.ts",
            "hooks/claude/hooks.json",
            "hooks/claude/recovery-hook",
            "hooks/claude/recovery-hook.ts",
            "lib/browser/browser-commands.ts",
            "lib/browser/browser-content-security.ts",
            "lib/browser/browser-daemon-client.ts",
            "lib/browser/browser-daemon.ts",
            "lib/browser/browser-logs.ts",
            "lib/browser/browser-manager.ts",
            "lib/browser/browser-chromium.ts",
            "lib/browser/browser-state.ts",
            "lib/browser/browser-xvfb.ts",
            "lib/recovery/claude-recovery.ts",
            "lib/services/qa.ts",
            "lib/services/qa-execution.ts",
            "lib/platform/skill-routing-rules.ts",
            "lib/platform/skill-routing-files.ts",
        ]) {
            expect(packedFiles).toContain(path);
        }
        const wrappers = packedFiles.filter((path) => path.startsWith("hooks/") && path.endsWith("-hook"));
        expect(wrappers).toHaveLength(11);
        for (const path of wrappers) {
            expect(lstatSync(join(installedPackage, path)).mode & 0o111, path).not.toBe(0);
        }
        for (const obsolete of [
            "bin/parax-artifacts.ts",
            "bin/parax-routing.ts",
            "lib/artifact-migration.ts",
            "lib/skill-routing.ts",
        ]) {
            expect(packedFiles).not.toContain(obsolete);
        }
        expect(packedFiles.some((path) => path.startsWith(".claude-plugin/"))).toBe(false);
        expect(existsSync(join(installedPackage, ".claude-plugin"))).toBe(false);
    });

    test("explicit setup creates a complete durable runtime root and repairs missing assets", () => {
        expect(rerunResult.exitCode, `${rerunResult.stdout}\n${rerunResult.stderr}`).toBe(0);
        for (const asset of ["assets", "bin", "docs", "hooks", "hosts", "lib", "scripts", "skills", "package.json", "PARAX.md"]) {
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
        expect(existsSync(join(runtimeRoot, ".parax-owned.json"))).toBe(true);
        expect(existsSync(join(runtimeRoot, "bin", "parax-skill-routing.ts"))).toBe(true);
        for (const dependency of ["@clack/prompts", "playwright", "playwright-core"]) {
            const target = join(runtimeRoot, "node_modules", dependency);
            expect(existsSync(join(target, "package.json")), `${dependency} was not copied into the durable runtime`).toBe(true);
            expect(realpathSync(target).startsWith(realpathSync(runtimeRoot))).toBe(true);
            expect(realpathSync(target).startsWith(realpathSync(installedPackage))).toBe(false);
        }
        expect(browserResult.exitCode, browserResult.stderr).toBe(0);
        expect(JSON.parse(browserResult.stdout)).toEqual({
            ok: true,
            running: false,
            slug: "owner-repo",
            available: true,
            reason: "Playwright Chromium launch verified",
        });
    });

    test("setup rerun removes retired runtime files and plugin Skills", () => {
        expect(rerunResult.exitCode, `${rerunResult.stdout}\n${rerunResult.stderr}`).toBe(0);
        for (const relative of RETIRED_ASSETS) {
            expect(existsSync(join(runtimeRoot, relative)), relative).toBe(false);
        }
    });

    test("setup points to the public config menu without asking for settings", () => {
        expect(rerunResult.stdout).toContain("Settings: parax config");
        expect(rerunResult.stdout).not.toContain("parax config defaults");
        expect(rerunResult.stdout).not.toContain("routing_declined");
    });

    test("Setup leaves routing onboarding to the Skill preamble", () => {
        expect(existsSync(join(configDir, "CLAUDE.md"))).toBe(false);
        expect(existsSync(join(sandbox, "install-cwd", "CLAUDE.md"))).toBe(false);
        expect(existsSync(join(sandbox, "install-cwd", "AGENTS.md"))).toBe(false);
        expect(setupResult.stdout).not.toContain("Automatic routing");
        expect(setupResult.stdout).not.toContain("Collaboration artifacts");
        expect(setupResult.stdout).not.toContain("Branch creation:");
        expect(setupResult.stdout).not.toContain("Automatic update checks:");
        expect(setupResult.stdout).not.toContain("Codex second-opinion reviews:");
        expect(setupResult.stdout).not.toContain("Claude API failure recovery:");
        expect(setupResult.stdout).not.toContain("Cross-project learnings");
    });

    test("installs one local Claude plugin with original Skill names", () => {
        const skillsDir = join(configDir, "skills");
        const pluginRoot = join(skillsDir, "parax");
        expect(lstatSync(pluginRoot).isSymbolicLink()).toBe(true);
        expect(resolve(dirname(pluginRoot), readlinkSync(pluginRoot)))
            .toBe(join(runtimeRoot, "claude-plugin"));
        expect(JSON.parse(readFileSync(
            join(pluginRoot, ".claude-plugin", "plugin.json"),
            "utf8",
        ))).toEqual({
            name: "parax",
            description: "PRD-driven, gated, traceable agent workflows for Claude Code.",
            version: "1.0.0",
        });

        const pluginSkills = join(pluginRoot, "skills");
        const installed = readdirSync(pluginSkills).sort();
        expect(installed).toHaveLength(29);
        expect(installed).toContain("config");
        expect(installed).toContain("plan");
        expect(installed).toContain("qa");
        expect(installed).toContain("qa-only");
        expect(installed).toContain("plan-design-review");
        expect(installed).toContain("review");
        expect(installed).toContain("upgrade");
        expect(installed).not.toContain("parax-plan");

        for (const name of installed) {
            const skillDir = join(pluginSkills, name);
            const prose = readFileSync(join(skillDir, "SKILL.md"), "utf8");
            expect(prose).toMatch(new RegExp(`^name:\\s*${name}$`, "m"));
            expect(prose).not.toContain("${PARAX_ROOT}");
            expect(readFileSync(join(runtimeRoot, "skills", name, "SKILL.md"), "utf8") === prose, name).toBe(true);
        }
        expect(readFileSync(join(runtimeRoot, "skills/review/checklist.md"), "utf8")).not.toContain("${PARAX_ROOT}");
        expect(existsSync(join(pluginSkills, "plan-eng-review", "sections", "review-sections.md")))
            .toBe(true);
        expect(existsSync(join(pluginSkills, "plan-design-review", "sections", "review-sections.md")))
            .toBe(true);
        expect(existsSync(join(pluginSkills, "qa", "sections", "repair-and-regression.md")))
            .toBe(true);
        expect(existsSync(join(pluginSkills, "qa-only", "sections", "execute-and-report.md")))
            .toBe(true);

        for (const legacy of ["parax-plan", "parax-review", "parax-implement", "parax-parax-upgrade"]) {
            expect(existsSync(join(skillsDir, legacy))).toBe(false);
        }
    });

    test("setup registers plugin-native hooks once and preserves unrelated settings hooks", () => {
        const settings = readSettings();
        const manifest = JSON.parse(readFileSync(
            join(configDir, "skills", "parax", ".claude-plugin", "plugin.json"),
            "utf8",
        )) as Record<string, unknown>;
        const pluginHooks = JSON.parse(readFileSync(
            join(configDir, "skills", "parax", "hooks", "hooks.json"),
            "utf8",
        )) as {hooks: Record<string, HookEntry[]>};
        expect(manifest).not.toHaveProperty("hooks");
        expect(settings.theme).toBe("dark");
        expect(settings.hooks?.Stop?.[0]?.hooks?.[0]?.command).toBe("/opt/company/stop");
        expect(settings.hooks?.PreToolUse?.some((entry) => entry.matcher === "Bash")).toBe(true);
        expect(Object.values(settings.hooks ?? {}).flat()
            .flatMap((entry) => entry.hooks ?? [])
            .some((hook) => hook.command?.match(/\/(?:hosts\/claude\/hooks|hooks\/claude)\//))).toBe(false);

        const pluginEntries = Object.entries(pluginHooks.hooks)
            .flatMap(([event, entries]) => entries.map((entry) => ({event, entry})));
        expect(pluginEntries).toHaveLength(7);
        expect(pluginEntries.map(({event}) => event).sort()).toEqual([
            "PostToolUse",
            "PostToolUseFailure",
            "SessionEnd",
            "Stop",
            "StopFailure",
            "UserPromptExpansion",
            "UserPromptSubmit",
        ]);
        const windows = process.platform === "win32";
        const root = windows ? runtimeRoot.replaceAll("\\", "/") : runtimeRoot;
        /**
         * 返回当前平台应登记的 Claude 插件命令
         * @param name 包装器名称
         */
        function expectedCommand(name: string): string {
            return windows ? `"${root}/hooks/claude/${name}.cmd"` : `"${root}"/hooks/claude/${name}`;
        }
        for (const event of ["PostToolUse", "PostToolUseFailure"]) {
            expect(pluginHooks.hooks[event]).toEqual([{
                matcher: "(AskUserQuestion|mcp__.*__AskUserQuestion)",
                hooks: [{type: "command", command: expectedCommand("auq-error-fallback-hook"), timeout: 5}],
            }]);
        }
        const commands = pluginEntries
            .flatMap(({entry}) => entry.hooks ?? [])
            .map((hook) => hook.command ?? "");
        expect(commands).toHaveLength(7);
        expect(commands.filter((command) => command === expectedCommand("recovery-hook")))
            .toHaveLength(5);
        expect(commands.filter((command) => command === expectedCommand("careful-hook")))
            .toHaveLength(0);
        expect(commands.filter((command) => command === expectedCommand("freeze-hook")))
            .toHaveLength(0);
        for (const command of commands) {
            expect(command).toContain(root);
            expect(command).not.toContain("PARAX_ROOT");
        }
        expect(settingsAfterRepair).toBe(settingsAfterInstall);
    });

    test("migration replaces only old parax registrations and preserves foreign skills", () => {
        const skillsDir = join(configDir, "skills");
        expect(existsSync(join(skillsDir, "parax-plan"))).toBe(false);
        expect(existsSync(join(skillsDir, "parax-parax-upgrade"))).toBe(false);
        expect(existsSync(join(skillsDir, "company-plan", "SKILL.md"))).toBe(true);
        expect(existsSync(join(skillsDir, "parax-private", "SKILL.md"))).toBe(true);
    });

    test("pack, install, and setup never mutate the real repository", () => {
        expect(afterHead).toBe(beforeHead);
        expect(afterRefs).toBe(beforeRefs);
        expect(afterStatus).toBe(beforeStatus);
    });
});
