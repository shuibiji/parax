/**
 * @fileoverview 验证 归档安装产物可安全卸载并保留外部内容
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
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {BROWSER_EXECUTABLE} from "./helpers/install-browser-locator.ts";
import {inspectCodexHooks} from "../lib/platform/codex-hooks.ts";
import {PACK_INSTALL_TIMEOUT_MS, packFixture} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const PACKAGE_VERSION = (JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
) as {version: string}).version;
const EXTERNAL_CLAUDE_MCP = '{"mcpServers":{"repository":{"command":"/opt/repository-mcp","args":[]}}}\n';
const EXTERNAL_CODEX_MCP = '[mcp_servers.repository]\ncommand = "/opt/repository-mcp"\n';
type RunResult = {exitCode: number; stdout: string; stderr: string};

let sandbox = "";
let home = "";
let configDir = "";
let stateRoot = "";
let installedPackage = "";
let installResult: RunResult = {exitCode: -1, stdout: "", stderr: "install did not run"};
let setupResult: RunResult = {exitCode: -1, stdout: "", stderr: "setup did not run"};
let repeatSetupResult: RunResult = {exitCode: -1, stdout: "", stderr: "repeat setup did not run"};
let previewResult: RunResult = {exitCode: -1, stdout: "", stderr: "preview did not run"};
let uninstallResult: RunResult = {exitCode: -1, stdout: "", stderr: "uninstall did not run"};
let foreignSetupResult: RunResult = {exitCode: -1, stdout: "", stderr: "foreign runtime setup did not run"};
let foreignClaudeSkillResult: RunResult = {exitCode: -1, stdout: "", stderr: "foreign Claude skill setup did not run"};
let foreignPluginSetup: RunResult = {exitCode: -1, stdout: "", stderr: "foreign plugin setup did not run"};
let foreignPluginUninstall: RunResult = {exitCode: -1, stdout: "", stderr: "foreign plugin uninstall did not run"};
let foreignCodexSkillResult: RunResult = {exitCode: -1, stdout: "", stderr: "foreign Codex skill setup did not run"};
let failedSettingsUninstall: RunResult = {exitCode: -1, stdout: "", stderr: "invalid settings uninstall did not run"};
let failedRemovalUninstall: RunResult = {exitCode: -1, stdout: "", stderr: "target failure uninstall did not run"};
let bothSetupResult: RunResult = {exitCode: -1, stdout: "", stderr: "both setup did not run"};
let bothUninstallResult: RunResult = {exitCode: -1, stdout: "", stderr: "both uninstall did not run"};
let roundTripFirstSetup: RunResult = {exitCode: -1, stdout: "", stderr: "round-trip setup did not run"};
let roundTripUninstall: RunResult = {exitCode: -1, stdout: "", stderr: "round-trip uninstall did not run"};
let roundTripReinstall: RunResult = {exitCode: -1, stdout: "", stderr: "round-trip reinstall did not run"};
let foreignHome = "";
let foreignClaudeSkillHome = "";
let foreignPluginHome = "";
let foreignCodexSkillHome = "";
let failedSettingsHome = "";
let failedRemovalHome = "";
let bothHome = "";
let roundTripHome = "";
let roundTripState = "";
let previewPreservedRuntime = false;
let ownedHooksAfterRepeat = -1;
let pluginHooksAfterRepeat = -1;
let beforeHead = "";
let afterHead = "";
let beforeRefs = "";
let afterRefs = "";
let beforeStatus = "";
let afterStatus = "";

/**
 * 在隔离环境中运行命令
 * @param command 命令及参数
 * @param cwd 工作目录
 * @param env 附加环境变量
 * @param input 标准输入
 * @returns 命令结果
 */
function run(command: string[], cwd: string, env: Record<string, string> = {}, input?: string): RunResult {
    const childEnv = {...process.env, ...env};
    delete childEnv.PARAX_INSTALL_METHOD;
    delete childEnv.PARAX_INSTALL_SOURCE;
    const result = Bun.spawnSync(command, {
        cwd,
        env: childEnv,
        stdin: input === undefined ? undefined : Buffer.from(input),
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString(),
        stderr: result.stderr.toString(),
    };
}

/**
 * 切换技能目录和插件链接的删除权限
 * @param skillsDir 隔离的技能目录
 * @param deny 是否拒绝删除插件链接
 */
function setDeletionDenied(skillsDir: string, deny: boolean): void {
    if (process.platform !== "win32") {
        chmodSync(skillsDir, deny ? 0o555 : 0o755);
        return;
    }
    // Windows 可通过父目录或链接本身的权限删除目录联接
    for (const path of [skillsDir, join(skillsDir, "parax")]) {
        const permission = path === skillsDir ? "(DC)" : "D";
        const args = deny ? ["/deny", `*S-1-1-0:${permission}`] : ["/remove:d", "*S-1-1-0"];
        const result = Bun.spawnSync(["icacls", path, "/L", ...args]);
        expect(result.exitCode, result.stderr.toString()).toBe(0);
    }
}

/**
 * 在真实仓库中运行只读 Git 命令
 * @param args Git 参数
 * @returns 标准输出
 */
function git(...args: string[]): string {
    const result = run(["git", ...args], ROOT, isolatedEnv());
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    }
    return result.stdout;
}

/**
 * 构建生命周期测试的隔离环境
 * @param targetHome 目标主目录
 * @param targetState 目标状态目录
 * @returns 隔离环境变量
 */
function isolatedEnv(targetHome = home, targetState = stateRoot): LifecycleEnvironment {
    return lifecycleEnvironment(sandbox, {
        HOME: targetHome,
        USERPROFILE: targetHome,
        LOCALAPPDATA: join(targetHome, "AppData", "Local"),
        GEMINI_HOME: join(targetHome, ".gemini"),
        PARAX_SKILLS_ROOT: "",
        PARAX_INSTALL_ROOT: "",
        PARAX_BIN_DIR: "",
        CLAUDE_CONFIG_DIR: join(targetHome, ".claude"),
        PARAX_STATE_ROOT: targetState,
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
}

/**
 * 安装完成后由卸载流程清理的宿主状态
 */
type InstallState = {
    claudeRuntime: boolean;
    codexRuntime: boolean;
    claudeSkills: string[];
    codexSkills: string[];
    codexPlugin: boolean;
    codexMarketplace: boolean;
    codexCache: boolean;
    ownedHooks: number;
    codexHooks: {owned: number; expected: number};
    state: boolean;
};

// 任何正常运行都不会产生的未测量状态
const UNMEASURED: InstallState = {
    claudeRuntime: false,
    codexRuntime: false,
    claudeSkills: [],
    codexSkills: [],
    codexPlugin: false,
    codexMarketplace: false,
    codexCache: false,
    ownedHooks: -1,
    codexHooks: {owned: -1, expected: -1},
    state: false,
};

let afterFirstSetup = UNMEASURED;
let afterFullUninstall = UNMEASURED;
let afterReinstall = UNMEASURED;

/**
 * 读取宿主 Skill 目录中的已注册名称
 * @param skillsDir Skill 目录
 * @param includeClaudePlugin 是否包含 Claude 插件目录
 * @returns 已注册 Skill 名称
 */
function registeredSkills(skillsDir: string, includeClaudePlugin = false): string[] {
    if (!existsSync(skillsDir)) {
        return [];
    }
    return readdirSync(skillsDir)
        .filter((name) => name.startsWith("parax-") || (includeClaudePlugin && name === "parax"))
        .sort();
}

/**
 * 统计 ParaX 拥有的 Hook 数量
 * @param settingsPath 设置文件路径
 * @returns Hook 数量
 */
function ownedHookCount(settingsPath: string): number {
    if (!existsSync(settingsPath)) {
        return 0;
    }
    const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
        hooks?: Record<string, Array<{hooks?: Array<{command?: string}>}>>;
    };
    return Object.values(settings.hooks ?? {}).flat()
        .filter((entry) => entry.hooks?.some(hook => hook.command?.match(/\/(?:hosts\/claude\/hooks|hooks\/claude)\//))).length;
}

/**
 * 读取 Codex 插件和市场登记状态
 * @param environment 隔离环境变量
 * @returns Codex 登记状态
 */
function readCodexRegistrations(
    environment: LifecycleEnvironment,
): {plugin: boolean; marketplace: boolean} {
    const plugins = run(["codex", "plugin", "list", "--json"], sandbox, environment);
    const marketplaces = run(
        ["codex", "plugin", "marketplace", "list", "--json"],
        sandbox,
        environment,
    );
    expect(plugins.exitCode, plugins.stderr).toBe(0);
    expect(marketplaces.exitCode, marketplaces.stderr).toBe(0);
    const installed = (JSON.parse(plugins.stdout) as {installed?: Array<{pluginId?: unknown}>})
        .installed ?? [];
    const listed = (JSON.parse(marketplaces.stdout) as {marketplaces?: Array<{name?: unknown}>})
        .marketplaces ?? [];
    return {
        plugin: installed.some((row) => row.pluginId === "parax@parax-local"),
        marketplace: listed.some((row) => row.name === "parax-local"),
    };
}

/**
 * 读取指定主目录的安装状态
 * @param targetHome 目标主目录
 * @param targetState 目标状态目录
 * @param environment 隔离环境变量
 * @returns 安装状态
 */
function readInstallState(
    targetHome: string,
    targetState: string,
    environment: LifecycleEnvironment,
): InstallState {
    const registrations = readCodexRegistrations(environment);
    const {owned, expected} = inspectCodexHooks(join(targetHome, ".parax", "runtimes", "codex"), environment.CODEX_HOME);
    return {
        claudeRuntime: existsSync(join(targetHome, ".parax", "runtimes", "claude")),
        codexRuntime: existsSync(join(targetHome, ".parax", "runtimes", "codex")),
        claudeSkills: registeredSkills(join(targetHome, ".claude", "skills"), true),
        codexSkills: registeredSkills(join(targetHome, ".codex", "skills")),
        codexPlugin: registrations.plugin,
        codexMarketplace: registrations.marketplace,
        codexCache: existsSync(join(
            targetHome,
            ".codex",
            "plugins",
            "cache",
            "parax-local",
            "parax",
            PACKAGE_VERSION,
        )),
        ownedHooks: ownedHookCount(join(targetHome, ".claude", "settings.json")),
        codexHooks: {owned, expected},
        state: existsSync(targetState),
    };
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "parax-release-uninstall-"));
    home = join(sandbox, "home");
    foreignHome = join(sandbox, "foreign-home");
    foreignClaudeSkillHome = join(sandbox, "foreign-claude-skill-home");
    foreignPluginHome = join(sandbox, "foreign-plugin-home");
    foreignCodexSkillHome = join(sandbox, "foreign-codex-skill-home");
    failedSettingsHome = join(sandbox, "failed-settings-home");
    failedRemovalHome = join(sandbox, "failed-removal-home");
    bothHome = join(sandbox, "both-home");
    roundTripHome = join(sandbox, "round-trip-home");
    // 完整卸载会删除这份独立状态目录
    roundTripState = join(sandbox, "parax-round-trip-state");
    configDir = join(home, ".claude");
    stateRoot = join(sandbox, "state");
    const installRoot = join(sandbox, "release");
    const packDir = join(sandbox, "pack");
    const cwd = join(sandbox, "cwd");
    for (const dir of [
        home, foreignHome, foreignClaudeSkillHome, foreignPluginHome, foreignCodexSkillHome,
        failedSettingsHome, failedRemovalHome, bothHome, roundTripHome,
        configDir, stateRoot, roundTripState, installRoot, packDir, cwd,
    ]) {
        mkdirSync(dir, {recursive: true});
    }
    mkdirSync(join(roundTripHome, ".codex"), {recursive: true});
    writeFileSync(join(roundTripHome, ".claude.json"), EXTERNAL_CLAUDE_MCP);
    writeFileSync(join(roundTripHome, ".codex", "config.toml"), EXTERNAL_CODEX_MCP);
    writeFileSync(join(stateRoot, "sentinel"), "keep\n");
    writeFileSync(join(roundTripState, "sentinel"), "drop\n");
    const foreignSkill = join(configDir, "skills", "parax-private");
    mkdirSync(foreignSkill, {recursive: true});
    writeFileSync(join(foreignSkill, "SKILL.md"), "foreign\n");
    const unselectedCodexRuntime = join(home, ".codex", "skills", "parax");
    mkdirSync(unselectedCodexRuntime, {recursive: true});
    writeFileSync(join(unselectedCodexRuntime, "foreign-sentinel"), "foreign\n");

    const foreignRuntime = join(foreignHome, ".parax", "runtimes", "codex");
    mkdirSync(foreignRuntime, {recursive: true});
    writeFileSync(join(foreignRuntime, "foreign-sentinel"), "foreign\n");

    for (const skill of [
        join(foreignClaudeSkillHome, ".claude", "skills", "parax-plan"),
        join(foreignCodexSkillHome, ".codex", "skills", "parax-plan"),
    ]) {
        mkdirSync(skill, {recursive: true});
        writeFileSync(join(skill, "SKILL.md"), "foreign exact-name skill\n");
    }

    for (const skill of [
        join(bothHome, ".claude", "skills", "parax-private"),
        join(bothHome, ".codex", "skills", "parax-private"),
    ]) {
        mkdirSync(skill, {recursive: true});
        writeFileSync(join(skill, "SKILL.md"), "foreign\n");
    }
    writeFileSync(join(configDir, "settings.json"), JSON.stringify({
        theme: "dark",
        hooks: {Stop: [{hooks: [{type: "command", command: "/company/stop"}]}]},
    }, null, 2) + "\n");

    beforeHead = git("rev-parse", "HEAD");
    beforeRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = git("status", "--porcelain=v1");

    const tarball = packFixture(packDir, isolatedEnv());
    installResult = run(["tar", "-xzf", tarball, "-C", installRoot], cwd, isolatedEnv());
    installedPackage = installRoot;
    const cli = join(installRoot, "bin", "parax.ts");
    if (installResult.exitCode === 0) {
        foreignSetupResult = run(
            [cli, "setup", "--host", "codex", "--quiet"],
            cwd,
            isolatedEnv(foreignHome),
        );
        foreignClaudeSkillResult = run(
            [cli, "setup", "--host", "claude", "--quiet"],
            cwd,
            isolatedEnv(foreignClaudeSkillHome),
        );
        foreignPluginSetup = run(
            [cli, "setup", "--host", "claude", "--quiet"],
            cwd,
            isolatedEnv(foreignPluginHome),
        );
        if (foreignPluginSetup.exitCode === 0) {
            const pluginRoot = join(foreignPluginHome, ".claude", "skills", "parax");
            rmSync(pluginRoot, {recursive: true, force: true});
            mkdirSync(join(pluginRoot, ".claude-plugin"), {recursive: true});
            writeFileSync(join(pluginRoot, "foreign-sentinel"), "foreign\n");
            writeFileSync(
                join(pluginRoot, ".claude-plugin", "plugin.json"),
                '{"name":"foreign"}\n',
            );
            foreignPluginUninstall = run(
                [cli, "uninstall", "--force", "--keep-state"],
                cwd,
                isolatedEnv(foreignPluginHome),
            );
        } else {
            foreignPluginUninstall = foreignPluginSetup;
        }
        foreignCodexSkillResult = run(
            [cli, "setup", "--host", "codex", "--quiet"],
            cwd,
            isolatedEnv(foreignCodexSkillHome),
        );

        const failedSettingsSetup = run(
            [cli, "setup", "--host", "claude", "--quiet"],
            cwd,
            isolatedEnv(failedSettingsHome),
        );
        if (failedSettingsSetup.exitCode === 0) {
            writeFileSync(
                join(failedSettingsHome, ".claude", "settings.json"),
                "{ invalid json\n",
            );
            failedSettingsUninstall = run(
                [cli, "uninstall", "--force", "--keep-state"],
                cwd,
                isolatedEnv(failedSettingsHome),
            );
        } else {
            failedSettingsUninstall = failedSettingsSetup;
        }

        const failedRemovalSetup = run(
            [cli, "setup", "--host", "claude", "--quiet"],
            cwd,
            isolatedEnv(failedRemovalHome),
        );
        if (failedRemovalSetup.exitCode === 0) {
            const skillsDir = join(failedRemovalHome, ".claude", "skills");
            setDeletionDenied(skillsDir, true);
            try {
                failedRemovalUninstall = run(
                    [cli, "uninstall", "--force", "--keep-state"],
                    cwd,
                    isolatedEnv(failedRemovalHome),
                );
            } finally {
                setDeletionDenied(skillsDir, false);
            }
        } else {
            failedRemovalUninstall = failedRemovalSetup;
        }

        bothSetupResult = run(
            [cli, "setup", "--host", "both", "--quiet"],
            cwd,
            isolatedEnv(bothHome),
        );
        if (bothSetupResult.exitCode === 0) {
            bothUninstallResult = run(
                [cli, "uninstall", "--force", "--keep-state"],
                cwd,
                isolatedEnv(bothHome),
            );
        }

        const roundTripEnv = isolatedEnv(roundTripHome, roundTripState);
        roundTripFirstSetup = run([cli, "setup", "--host", "both", "--quiet"], cwd, roundTripEnv);
        if (roundTripFirstSetup.exitCode === 0) {
            afterFirstSetup = readInstallState(roundTripHome, roundTripState, roundTripEnv);
            roundTripUninstall = run([cli, "uninstall", "--force"], cwd, roundTripEnv);
        }
        if (roundTripUninstall.exitCode === 0) {
            afterFullUninstall = readInstallState(roundTripHome, roundTripState, roundTripEnv);
            roundTripReinstall = run([cli, "setup", "--host", "both", "--quiet"], cwd, roundTripEnv);
        }
        if (roundTripReinstall.exitCode === 0) {
            afterReinstall = readInstallState(roundTripHome, roundTripState, roundTripEnv);
        }

        setupResult = run([cli, "setup", "--host", "claude", "--quiet"], cwd, isolatedEnv());
    }
    if (setupResult.exitCode === 0) {
        repeatSetupResult = run(
            [cli, "setup", "--host", "claude", "--quiet"],
            cwd,
            isolatedEnv(),
        );
    }
    if (repeatSetupResult.exitCode === 0) {
        const settings = JSON.parse(readFileSync(join(configDir, "settings.json"), "utf8")) as {
            hooks?: Record<string, Array<{hooks?: Array<{command?: string}>}>>;
        };
        ownedHooksAfterRepeat = Object.values(settings.hooks ?? {}).flat()
            .filter((entry) => entry.hooks?.some(hook => hook.command?.match(/\/(?:hosts\/claude\/hooks|hooks\/claude)\//))).length;
        const pluginHooks = JSON.parse(readFileSync(
            join(configDir, "skills", "parax", "hooks", "hooks.json"),
            "utf8",
        )) as {hooks?: Record<string, unknown[]>};
        pluginHooksAfterRepeat = Object.values(pluginHooks.hooks ?? {}).flat().length;
        previewResult = run([cli, "uninstall", "--keep-state"], cwd, isolatedEnv(), "n\n");
        previewPreservedRuntime = existsSync(join(home, ".parax", "runtimes", "claude"));
        uninstallResult = run([cli, "uninstall", "--force", "--keep-state"], cwd, isolatedEnv());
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

describe("release archive uninstall reverses self-managed Claude setup", () => {
    test("the installed production CLI completes setup, preview, and uninstall", () => {
        expect(installResult.exitCode, `${installResult.stdout}\n${installResult.stderr}`).toBe(0);
        expect(setupResult.exitCode, `${setupResult.stdout}\n${setupResult.stderr}`).toBe(0);
        expect(repeatSetupResult.exitCode, `${repeatSetupResult.stdout}\n${repeatSetupResult.stderr}`).toBe(0);
        expect(previewResult.exitCode, `${previewResult.stdout}\n${previewResult.stderr}`).toBe(0);
        expect(previewResult.stdout).toContain(join(home, ".parax", "runtimes", "claude"));
        expect(previewResult.stdout).toContain("Uninstall cancelled");
        expect(previewPreservedRuntime).toBe(true);
        expect(uninstallResult.exitCode, `${uninstallResult.stdout}\n${uninstallResult.stderr}`).toBe(0);
        expect(existsSync(join(installedPackage, "package.json"))).toBe(true);
    });

    test("repeated setup keeps one plugin-native hook set and no settings copy", () => {
        const desired = JSON.parse(readFileSync(join(ROOT, "hooks", "claude", "hooks.json"), "utf8")) as {
            hooks: Record<string, unknown[]>;
        };
        const desiredCount = Object.values(desired.hooks).reduce((sum, entries) => sum + entries.length, 0);
        expect(pluginHooksAfterRepeat).toBe(desiredCount);
        expect(ownedHooksAfterRepeat).toBe(0);
    });

    test("uninstall removes runtime, owned skills, and owned hooks", () => {
        expect(existsSync(join(home, ".parax", "runtimes", "claude"))).toBe(false);
        expect(existsSync(join(configDir, "skills", "parax"))).toBe(false);
        const settings = JSON.parse(readFileSync(join(configDir, "settings.json"), "utf8")) as {
            theme?: string;
            hooks?: Record<string, Array<{hooks?: Array<{command?: string}>}>>;
        };
        expect(settings.theme).toBe("dark");
        expect(settings.hooks?.Stop).toHaveLength(1);
        expect(Object.values(settings.hooks ?? {}).flat().some((entry) => entry.hooks?.some(hook => hook.command?.match(/\/(?:hosts\/claude\/hooks|hooks\/claude)\//))))
            .toBe(false);
    });

    test("--keep-state preserves state and foreign same-prefix skills", () => {
        expect(readFileSync(join(stateRoot, "sentinel"), "utf8")).toBe("keep\n");
        expect(readFileSync(join(configDir, "skills", "parax-private", "SKILL.md"), "utf8"))
            .toBe("foreign\n");
    });

    test("uninstall leaves an unselected host's foreign runtime untouched", () => {
        expect(readFileSync(
            join(home, ".codex", "skills", "parax", "foreign-sentinel"),
            "utf8",
        )).toBe("foreign\n");
    });

    test("setup refuses to claim a foreign runtime at the selected host path", () => {
        expect(foreignSetupResult.exitCode).not.toBe(0);
        expect(foreignSetupResult.stderr).toContain("foreign");
        expect(readFileSync(
            join(foreignHome, ".parax", "runtimes", "codex", "foreign-sentinel"),
            "utf8",
        )).toBe("foreign\n");
        expect(existsSync(
            join(foreignHome, ".parax", "runtimes", "codex", ".parax-owned.json"),
        )).toBe(false);
    });

    test("setup refuses an exact-name foreign Claude skill before creating a runtime", () => {
        expect(foreignClaudeSkillResult.exitCode).not.toBe(0);
        expect(foreignClaudeSkillResult.stderr).toContain("foreign legacy Claude skill");
        expect(readFileSync(
            join(foreignClaudeSkillHome, ".claude", "skills", "parax-plan", "SKILL.md"),
            "utf8",
        )).toBe("foreign exact-name skill\n");
        expect(existsSync(join(foreignClaudeSkillHome, ".parax", "runtimes", "claude"))).toBe(false);
    });

    test("uninstall preserves a foreign plugin that replaced the owned registration", () => {
        expect(foreignPluginSetup.exitCode, `${foreignPluginSetup.stdout}\n${foreignPluginSetup.stderr}`).toBe(0);
        expect(
            foreignPluginUninstall.exitCode,
            `${foreignPluginUninstall.stdout}\n${foreignPluginUninstall.stderr}`,
        ).toBe(0);
        expect(readFileSync(
            join(foreignPluginHome, ".claude", "skills", "parax", "foreign-sentinel"),
            "utf8",
        )).toBe("foreign\n");
        expect(existsSync(join(foreignPluginHome, ".parax", "runtimes", "claude"))).toBe(false);
    });

    test("setup refuses an exact-name foreign Codex skill before creating a runtime", () => {
        expect(foreignCodexSkillResult.exitCode).not.toBe(0);
        expect(foreignCodexSkillResult.stderr).toContain("foreign Codex skill");
        expect(readFileSync(
            join(foreignCodexSkillHome, ".codex", "skills", "parax-plan", "SKILL.md"),
            "utf8",
        )).toBe("foreign exact-name skill\n");
        expect(existsSync(join(foreignCodexSkillHome, ".parax", "runtimes", "codex"))).toBe(false);
    });

    test("hook update failure reports an incomplete uninstall after removing safe targets", () => {
        expect(failedSettingsUninstall.exitCode).not.toBe(0);
        expect(`${failedSettingsUninstall.stdout}\n${failedSettingsUninstall.stderr}`)
            .toContain("incomplete");
        expect(failedSettingsUninstall.stdout).not.toContain("parax uninstalled");
        expect(existsSync(join(failedSettingsHome, ".parax", "runtimes", "claude"))).toBe(false);
        expect(readFileSync(
            join(failedSettingsHome, ".claude", "settings.json"),
            "utf8",
        )).toBe("{ invalid json\n");
    });

    test("target deletion failure reports an incomplete uninstall and continues", () => {
        expect(failedRemovalUninstall.exitCode).toBe(1);
        const plugin = join(failedRemovalHome, ".claude", "skills", "parax");
        expect(failedRemovalUninstall.stderr).toContain(`could not remove ${plugin}`);
        expect(failedRemovalUninstall.stderr).toContain("incomplete: 1 operation(s) failed");
        expect(failedRemovalUninstall.stdout).not.toContain("parax uninstalled");
        expect(lstatSync(plugin).isSymbolicLink()).toBe(true);
        expect(existsSync(join(failedRemovalHome, ".parax", "runtimes", "claude"))).toBe(false);
    });

    test("both-host uninstall removes both owned runtimes but preserves foreign siblings", () => {
        expect(bothSetupResult.exitCode, `${bothSetupResult.stdout}\n${bothSetupResult.stderr}`).toBe(0);
        expect(bothUninstallResult.exitCode, `${bothUninstallResult.stdout}\n${bothUninstallResult.stderr}`).toBe(0);
        expect(existsSync(join(bothHome, ".parax", "runtimes", "claude"))).toBe(false);
        expect(existsSync(join(bothHome, ".parax", "runtimes", "codex"))).toBe(false);
        expect(existsSync(join(bothHome, ".parax", "runtimes"))).toBe(false);
        expect(existsSync(join(bothHome, ".codex", "hooks.json"))).toBe(false);
        for (const skill of [
            join(bothHome, ".claude", "skills", "parax-private", "SKILL.md"),
            join(bothHome, ".codex", "skills", "parax-private", "SKILL.md"),
        ]) {
            expect(readFileSync(skill, "utf8")).toBe("foreign\n");
        }
    });

    test("a full uninstall clears both hosts and the state root", () => {
        expect(roundTripFirstSetup.exitCode, `${roundTripFirstSetup.stdout}\n${roundTripFirstSetup.stderr}`).toBe(0);
        expect(roundTripUninstall.exitCode, `${roundTripUninstall.stdout}\n${roundTripUninstall.stderr}`).toBe(0);

        // 先确认初次安装确实创建了宿主产物
        expect(afterFirstSetup.claudeRuntime).toBe(true);
        expect(afterFirstSetup.codexRuntime).toBe(true);
        expect(afterFirstSetup.claudeSkills).toEqual(["parax"]);
        expect(afterFirstSetup.codexSkills).toHaveLength(29);
        expect(afterFirstSetup.codexSkills).toContain("parax-codex");
        expect(afterFirstSetup.codexSkills.every((name) => name.startsWith("parax-"))).toBe(true);
        expect(afterFirstSetup.codexSkills).toContain("parax-plan");
        expect(afterFirstSetup.codexSkills).toContain("parax-review");
        expect(afterFirstSetup.codexSkills).toContain("parax-ship");
        expect(afterFirstSetup.codexSkills).toContain("parax-careful");
        expect(afterFirstSetup.codexPlugin).toBe(false);
        expect(afterFirstSetup.codexMarketplace).toBe(false);
        expect(afterFirstSetup.codexCache).toBe(false);
        expect(afterFirstSetup.ownedHooks).toBe(0);
        expect(afterFirstSetup.codexHooks).toEqual({owned: 9, expected: 9});

        expect(afterFullUninstall.claudeRuntime).toBe(false);
        expect(afterFullUninstall.codexRuntime).toBe(false);
        expect(afterFullUninstall.claudeSkills).toEqual([]);
        expect(afterFullUninstall.codexSkills).toEqual([]);
        expect(afterFullUninstall.codexPlugin).toBe(false);
        expect(afterFullUninstall.codexMarketplace).toBe(false);
        expect(afterFullUninstall.codexCache).toBe(false);
        expect(afterFullUninstall.ownedHooks).toBe(0);
        expect(afterFullUninstall.codexHooks).toEqual({owned: 0, expected: 0});
        expect(afterFullUninstall.state).toBe(false);
    });

    test("install uninstall and reinstall preserve external MCP configuration", () => {
        expect(roundTripFirstSetup.exitCode).toBe(0);
        expect(roundTripUninstall.exitCode).toBe(0);
        expect(roundTripReinstall.exitCode).toBe(0);
        expect(readFileSync(join(roundTripHome, ".claude.json"), "utf8"))
            .toBe(EXTERNAL_CLAUDE_MCP);
        expect(readFileSync(join(roundTripHome, ".codex", "config.toml"), "utf8"))
            .toBe(EXTERNAL_CODEX_MCP);
    });

    test("setup after a full uninstall restores every host artifact", () => {
        expect(roundTripReinstall.exitCode, `${roundTripReinstall.stdout}\n${roundTripReinstall.stderr}`).toBe(0);
        expect(afterReinstall.claudeRuntime).toBe(true);
        expect(afterReinstall.codexRuntime).toBe(true);
        expect(afterReinstall.claudeSkills).toEqual(afterFirstSetup.claudeSkills);
        expect(afterReinstall.codexSkills).toEqual(afterFirstSetup.codexSkills);
        expect(afterReinstall.codexPlugin).toBe(afterFirstSetup.codexPlugin);
        expect(afterReinstall.codexMarketplace).toBe(afterFirstSetup.codexMarketplace);
        expect(afterReinstall.codexCache).toBe(afterFirstSetup.codexCache);
        expect(afterReinstall.ownedHooks).toBe(afterFirstSetup.ownedHooks);
        expect(afterReinstall.codexHooks).toEqual({owned: 9, expected: 9});
    });

    test("the install/setup/uninstall chain never mutates the real repository", () => {
        expect(afterHead).toBe(beforeHead);
        expect(afterRefs).toBe(beforeRefs);
        expect(afterStatus).toBe(beforeStatus);
    });
});
