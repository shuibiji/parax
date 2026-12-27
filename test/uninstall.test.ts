/**
 * @fileoverview 验证卸载只移除能够确认归 ParaX 所有的宿主内容
 */
import {afterEach, beforeEach, describe, expect, test} from "bun:test";
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {
    writeClaudeRecoverySession,
    type ClaudeRecoverySession,
} from "../lib/recovery/claude-recovery.ts";
import {
    assertLifecycleIsolation,
    lifecycleEnvironment,
    type LifecycleEnvironment,
} from "./helpers/lifecycle-isolation.ts";
import {UNINITIALIZED_DIR} from "./helpers/fixture-dirs.ts";

// 卸载命令入口
const ROOT = join(import.meta.dir, "..");
const BIN = join(ROOT, "bin", "parax-uninstall.ts");

let guardRoot = "";
let sandbox = UNINITIALIZED_DIR;
let home = "";
let configDir = "";
let stateRoot = "";
let env: LifecycleEnvironment;

beforeEach(() => {
    guardRoot = mkdtempSync(join(tmpdir(), "parax-uninstall-"));
    sandbox = join(guardRoot, "case");
    home = join(sandbox, "home");
    configDir = join(home, ".claude");
    stateRoot = join(sandbox, "parax-state");
    mkdirSync(sandbox, {recursive: true});
    env = lifecycleEnvironment(guardRoot, {
        HOME: home,
        USERPROFILE: home,
        CLAUDE_CONFIG_DIR: configDir,
        PARAX_STATE_ROOT: stateRoot,
    });
    rmSync(stateRoot, {recursive: true, force: true});
});

afterEach(() => {
    rmSync(guardRoot, {recursive: true, force: true});
});

/**
 * 在隔离环境中执行卸载命令
 * @param args 卸载参数
 * @param input 可选确认输入
 * @param targetStateRoot 状态根目录
 * @param overrides 环境变量覆盖值
 * @returns 退出码和完整输出
 */
function run(
    args: string[] = [],
    input?: string,
    targetStateRoot = stateRoot,
    overrides: Record<string, string> = {},
) {
    const childEnv = {...env, PARAX_STATE_ROOT: targetStateRoot, ...overrides};
    assertLifecycleIsolation(guardRoot, {...childEnv, PARAX_STATE_ROOT: childEnv.PARAX_STATE_ROOT || join(childEnv.HOME, ".parax")});
    const result = Bun.spawnSync([process.execPath, BIN, ...args], {
        cwd: ROOT,
        env: {PATH: process.env.PATH, ...childEnv},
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
 * 创建目录并建立符号链接
 * @param source 链接来源目录
 * @param target 链接目标路径
 */
function symlinkDirectory(source: string, target: string): void {
    mkdirSync(source, {recursive: true});
    mkdirSync(dirname(target), {recursive: true});
    symlinkSync(source, target);
}

/**
 * 写入一个隔离的 Claude 恢复会话
 * @param overrides 待覆盖的恢复字段
 * @returns 恢复状态文件路径
 */
function writeRecoveryState(
    overrides: Partial<ClaudeRecoverySession> = {},
): string {
    const sessionId = overrides.sessionId ?? "88888888-8888-4888-8888-888888888888";
    writeClaudeRecoverySession({
        version: 1,
        sessionId,
        skill: "review",
        cwd: sandbox,
        transcriptPath: join(sandbox, "transcript.jsonl"),
        permissionMode: "default",
        status: "failed",
        failures: 1,
        lastError: "server_error",
        updatedAt: new Date().toISOString(),
        worker: null,
        ...overrides,
    }, env);
    return join(stateRoot, "claude-recovery", "sessions", `${sessionId}.json`);
}

/**
 * 创建包含自有和外部内容的宿主布局
 * @returns 所有需要核对的路径
 */
function createLayout() {
    const runtime = join(home, ".parax", "runtimes", "claude");
    const canonical = join(runtime, "claude-skills", "parax-review");
    const claudeOwned = join(configDir, "skills", "parax-review");
    const claudeForeign = join(configDir, "skills", "parax-private");
    const claudeOther = join(configDir, "skills", "company-plan");
    symlinkDirectory(canonical, claudeOwned);
    mkdirSync(claudeForeign, {recursive: true});
    writeFileSync(join(claudeForeign, "SKILL.md"), "foreign\n");
    mkdirSync(claudeOther, {recursive: true});
    writeFileSync(join(claudeOther, "SKILL.md"), "company\n");
    writeFileSync(
        join(runtime, ".parax-owned.json"),
        `${JSON.stringify({
            package: "parax-skills",
            version: "1.0.0",
            host: "claude",
            installation: {method: "release", baseUrl: "https://example.test/releases"},
        })}\n`,
    );

    const codexRuntime = join(home, ".parax", "runtimes", "codex");
    const codexCanonical = join(codexRuntime, "codex-skills", "parax-ship");
    const codexSkill = join(home, ".codex", "skills", "parax-ship");
    const codexForeign = join(home, ".codex", "skills", "parax-private");
    symlinkDirectory(codexCanonical, codexSkill);
    mkdirSync(codexForeign, {recursive: true});
    writeFileSync(join(codexForeign, "SKILL.md"), "foreign\n");
    writeFileSync(
        join(codexRuntime, ".parax-owned.json"),
        `${JSON.stringify({
            package: "parax-skills",
            version: "1.0.0",
            host: "codex",
            installation: {method: "release", baseUrl: "https://example.test/releases"},
        })}\n`,
    );
    const codexHooks = join(env.CODEX_HOME, "hooks.json");
    const codexHookCommand = JSON.stringify(join(
        codexRuntime,
        "hosts",
        "codex",
        "hooks",
        "safety-hook",
    ));
    writeFileSync(codexHooks, JSON.stringify({
        description: "keep",
        hooks: {
            PreToolUse: [
                {matcher: "Bash", hooks: [{type: "command", command: "/company/hook"}]},
                {matcher: "Bash", hooks: [{type: "command", command: codexHookCommand}]},
                {matcher: "apply_patch", hooks: [{type: "command", command: codexHookCommand}]},
            ],
            SessionEnd: [{hooks: [{type: "command", command: codexHookCommand}]}],
        },
    }, null, 2) + "\n", {mode: 0o600});

    mkdirSync(stateRoot, {recursive: true});
    writeFileSync(join(stateRoot, "sentinel"), "state\n");

    mkdirSync(configDir, {recursive: true});
    writeFileSync(join(configDir, "settings.json"), JSON.stringify({
        theme: "dark",
        hooks: {
            PreToolUse: [
                {matcher: "Write|Edit", hooks: [{command: `"${runtime}"/hosts/claude/hooks/freeze-hook`}]},
                {matcher: "Bash", hooks: [{type: "command", command: "/company/hook"}]},
            ],
            Stop: [{hooks: [{type: "command", command: "/company/stop"}]}],
        },
    }, null, 2) + "\n", {mode: 0o600});

    return {
        runtime,
        claudeOwned,
        claudeForeign,
        claudeOther,
        codexRuntime,
        codexSkill,
        codexForeign,
        codexHooks,
        state: stateRoot,
        settings: join(configDir, "settings.json"),
    };
}

describe("parax-uninstall", () => {
    test.each([[false, true], [true, true], [true, false], [false, false]])("release cleanup with keep-state %s and owned launcher %s", (keep, owned) => {
        const install = join(home, ".parax", "install");
        const bin = process.platform === "win32" ? join(home, "Local", "parax", "bin") : join(home, ".local", "bin");
        const launcher = join(bin, process.platform === "win32" ? "parax.cmd" : "parax");
        mkdirSync(install, {recursive: true});
        mkdirSync(bin, {recursive: true});
        mkdirSync(stateRoot, {recursive: true});
        writeFileSync(join(stateRoot, "plan"), "keep");
        const managed = process.platform === "win32" ? "@rem parax-managed-launcher\r\n" : "#!/bin/sh\n# parax-managed-launcher\n";
        writeFileSync(launcher, owned ? managed : "third party\n");
        const result = run(["--force", ...(keep ? ["--keep-state"] : [])], undefined, stateRoot, {LOCALAPPDATA: join(home, "Local")});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain(install);
        expect(existsSync(install)).toBe(false);
        expect(existsSync(launcher)).toBe(!owned);
        expect(existsSync(join(stateRoot, "plan"))).toBe(keep);
    });

    if (process.platform !== "win32") {
        test("uninstalls a managed release through a symlinked parent", () => {
            const alias = join(home, "alias");
            symlinkDirectory(join(home, "storage"), alias);
            const install = join(alias, "Para X");
            const release = join(install, "releases/1.0.0");
            mkdirSync(join(release, "bin"), {recursive: true});
            writeFileSync(join(release, "package.json"), '{"name":"parax-skills","version":"1.0.0"}');
            writeFileSync(join(install, "current-version"), "1.0.0\n");
            for (const dir of ["lib", "scripts", "hosts", "node_modules"]) {
                symlinkSync(join(ROOT, dir), join(release, dir));
            }
            const entry = join(release, "bin/parax-uninstall.ts");
            copyFileSync(BIN, entry);
            const result = Bun.spawnSync([process.execPath, entry, "--force", "--keep-state"], {
                env: {...env, PARAX_INSTALL_ROOT: install, PATH: process.env.PATH},
            });
            expect(result.exitCode, result.stderr.toString()).toBe(0);
            expect(existsSync(install)).toBe(false);
            expect(existsSync(alias)).toBe(true);
        });
    }

    test("removes only owned versions from a mixed default install inside the state root", () => {
        const state = join(home, ".parax");
        const install = join(state, "install");
        const releases = join(install, "releases");
        for (const version of ["1.0.0", "2.0.0"]) {
            const dir = join(releases, version);
            mkdirSync(dir, {recursive: true});
            writeFileSync(join(dir, "package.json"), JSON.stringify({name: "parax-skills", version: "1.0.0"}));
        }
        writeFileSync(join(install, "current-version"), "1.0.0\n");
        writeFileSync(join(install, "private"), "keep");
        const {runtime} = createLayout();
        const result = run(["--force"], undefined, state);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain(`Remove if empty: ${dirname(runtime)}`);
        expect(result.stdout.split("\n").map(line => line.trim())).not.toContain(`Remove if empty: ${state}`);
        expect(readdirSync(releases)).toEqual(["2.0.0"]);
        expect(existsSync(join(install, "current-version"))).toBe(false);
        expect(readFileSync(join(install, "private"), "utf8")).toBe("keep");
    });

    test("keeps state while removing owned releases from a shared install root", () => {
        const install = join(home, ".parax", "install");
        const release = join(install, "releases", "1.0.0");
        mkdirSync(release, {recursive: true});
        writeFileSync(join(release, "package.json"), '{"name":"parax-skills","version":"1.0.0"}');
        writeFileSync(join(install, "current-version"), "1.0.0\n");
        writeFileSync(join(install, "parax.db"), "state");
        const result = run(["--force", "--keep-state"], undefined, install);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(existsSync(release)).toBe(false);
        expect(existsSync(join(install, "current-version"))).toBe(false);
        expect(readFileSync(join(install, "parax.db"), "utf8")).toBe("state");
    });

    test("preserves user files in the default install tree when another install root is active", () => {
        const state = join(home, ".parax");
        const install = join(state, "install");
        mkdirSync(install, {recursive: true});
        writeFileSync(join(install, "private"), "keep");
        writeFileSync(join(state, "parax.db"), "state");
        const result = run(["--force"], undefined, state, {PARAX_INSTALL_ROOT: join(home, "custom")});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(readFileSync(join(install, "private"), "utf8")).toBe("keep");
        expect(existsSync(join(state, "parax.db"))).toBe(false);
    });

    test("default state cleanup preserves foreign runtimes, backups and user files", () => {
        const {runtime, codexRuntime} = createLayout();
        const parent = dirname(runtime);
        const backup = join(parent, ".claude.parax-upgrade-backup-retained");
        mkdirSync(backup);
        writeFileSync(join(backup, "sentinel"), "backup");
        writeFileSync(join(parent, "private"), "keep");
        copyFileSync(join(runtime, ".parax-owned.json"), join(codexRuntime, ".parax-owned.json"));
        const db = join(home, ".parax", "parax.db");
        writeFileSync(db, "state");

        const result = run(["--force"], undefined, "");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(existsSync(runtime)).toBe(false);
        expect(existsSync(db)).toBe(false);
        expect(existsSync(join(codexRuntime, ".parax-owned.json"))).toBe(true);
        expect(readFileSync(join(backup, "sentinel"), "utf8")).toBe("backup");
        expect(readFileSync(join(parent, "private"), "utf8")).toBe("keep");
    });

    test("hook removal alone does not preview cleanup of untouched state", () => {
        const {runtime, codexRuntime} = createLayout();
        rmSync(join(runtime, ".parax-owned.json"));
        rmSync(join(codexRuntime, ".parax-owned.json"));
        const preview = run([], "n\n", "");
        expect(preview.exitCode, preview.stderr).toBe(0);
        expect(preview.stdout).toContain("4 ParaX-managed host hook entries");
        expect(preview.stdout).not.toContain("Remove if empty:");
    });

    test("full uninstall removes the empty runtime parent and default state after confirmation", () => {
        const {runtime, codexRuntime} = createLayout();
        const state = join(home, ".parax");
        const preview = run([], "n\n", "");
        expect(preview.exitCode, preview.stderr).toBe(0);
        expect(preview.stdout).toContain(runtime);
        expect(preview.stdout).toContain(codexRuntime);
        expect(preview.stdout).toContain(`Remove if empty: ${dirname(runtime)}`);
        expect(preview.stdout.split("\n").map(line => line.trim())).toContain(`Remove if empty: ${state}`);
        expect(existsSync(runtime)).toBe(true);
        expect(existsSync(codexRuntime)).toBe(true);
        const result = run(["--force"], undefined, "");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(existsSync(state)).toBe(false);
    });

    test("default state cleanup leaves a linked runtime parent and its target intact", () => {
        const parent = join(home, ".parax", "runtimes");
        const external = join(sandbox, "external");
        symlinkDirectory(external, parent);
        const {runtime, codexRuntime} = createLayout();
        const db = join(home, ".parax", "parax.db");
        writeFileSync(db, "state");
        const result = run(["--force"], undefined, "");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).not.toContain(runtime);
        expect(result.stdout).not.toContain(codexRuntime);
        expect(existsSync(db)).toBe(false);
        expect(existsSync(parent)).toBe(true);
        expect(readdirSync(external).sort()).toEqual(["claude", "codex"]);
    });

    test("an empty state root removes the default database", () => {
        const state = join(home, ".parax");
        mkdirSync(state, {recursive: true});
        writeFileSync(join(state, "parax.db"), "state");
        const result = run(["--force"], undefined, "");
        expect(result.exitCode, result.stderr).toBe(0);
        expect(existsSync(join(state, "parax.db"))).toBe(false);
    });

    test("cleaning state leaves an absent Codex home untouched", () => {
        mkdirSync(stateRoot);
        rmSync(env.CODEX_HOME, {recursive: true});
        const result = run(["--force"]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(existsSync(stateRoot)).toBe(false);
        expect(existsSync(env.CODEX_HOME)).toBe(false);
    });

    test.each([false, true])("cleans only known state files in a shared skills root (linked: %s)", linked => {
        mkdirSync(stateRoot);
        for (const file of ["design-daemon.log", "design-daemon.log.1", "parax.db", "parax.db-wal", "parax.db-shm", "private"]) {
            writeFileSync(join(stateRoot, file), "log");
        }
        const skills = linked ? join(home, "skills") : stateRoot;
        if (linked) {
            symlinkDirectory(stateRoot, skills);
        }
        const result = run(["--force"], undefined, stateRoot, {PARAX_SKILLS_ROOT: skills});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(readdirSync(stateRoot)).toEqual(["private"]);
    });

    test.each([false, true])("uninstall without Codex requires a CLI only for a legacy marketplace: %s", (marketplace) => {
        const legacy = join(env.CODEX_HOME, "skills", "parax");
        mkdirSync(legacy, {recursive: true});
        writeFileSync(join(legacy, ".parax-owned.json"), JSON.stringify({
            package: "parax-skills", version: "1.0.0", host: "codex",
            installation: {method: "release", baseUrl: "https://example.test/releases"},
        }));
        if (marketplace) {
            mkdirSync(join(legacy, "codex-marketplace"));
        }
        const result = run(["--force"], undefined, stateRoot, {PATH: sandbox});
        expect(result.exitCode, result.stderr).toBe(marketplace ? 1 : 0);
        expect(result.stdout.includes("Codex plugin registration parax@parax-local")).toBe(marketplace);
        expect(existsSync(legacy)).toBe(marketplace);
        if (marketplace) {
            expect(result.stderr).toContain("could not remove Codex plugin");
        }
    });

    if (process.platform === "linux") {
        test("uninstall uses the native Codex CLI after a Windows shim on WSL", () => {
            const legacy = join(env.CODEX_HOME, "skills/parax");
            mkdirSync(join(legacy, "codex-marketplace"), {recursive: true});
            writeFileSync(join(legacy, ".parax-owned.json"), JSON.stringify({
                package: "parax-skills", version: "1.0.0", host: "codex",
                installation: {method: "release", baseUrl: "https://example.test/releases"},
            }));
            const native = join(sandbox, "native");
            mkdirSync(native);
            writeFileSync(join(sandbox, "wslpath"), `#!/bin/sh
case "$2" in */native/*) echo "$2" ;; *) printf '%s\\n' 'C:\\commands' ;; esac\n`, {mode: 0o755});
            writeFileSync(join(sandbox, "codex"), '#!/bin/sh\necho invoked > "$HOME/shim"\nexit 9\n', {mode: 0o755});
            writeFileSync(join(native, "codex"), `#!/bin/sh\necho '{"marketplaces":[],"installed":[]}'\n`, {mode: 0o755});
            const blocked = run(["--force"], undefined, stateRoot, {PATH: sandbox});
            expect(blocked.exitCode).toBe(1);
            expect(blocked.stderr).toContain("could not remove Codex plugin");
            expect(existsSync(legacy)).toBe(true);
            const result = run(["--force"], undefined, stateRoot, {PATH: `${sandbox}:${native}`});
            expect(result.exitCode, result.stderr).toBe(0);
            expect(existsSync(join(home, "shim"))).toBe(false);
            expect(existsSync(legacy)).toBe(false);
        });
    }

    test("protects a recorded Git source inside state before removing runtimes", () => {
        const {runtime} = createLayout();
        const source = join(stateRoot, "checkout");
        mkdirSync(source);
        writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
            package: "parax-skills", version: "1.0.0", host: "claude", installation: {method: "git", source},
        }));
        const result = run(["--force"]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("unsafe PARAX_STATE_ROOT");
        expect(existsSync(source)).toBe(true);
        expect(existsSync(runtime)).toBe(true);
    });

    test("clean isolated HOME and state root report nothing to remove", () => {
        const result = run(["--force"]);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("Nothing to remove");
    });

    test("keeps English output under a Chinese locale and the retired language override", () => {
        const result = run(
            ["--force"],
            undefined,
            stateRoot,
            {LC_ALL: "zh_CN.UTF-8", PARAX_LANG: "zh-CN"},
        );
        expect(result.exitCode).toBe(0);
        expect(result.stdout.trim()).toBe("Nothing to remove — ParaX is not installed.");
    });

    test("without confirmation previews owned artifacts and removes nothing", () => {
        const paths = createLayout();
        const result = run([], "n\n");
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain(paths.runtime);
        expect(result.stdout).toContain(paths.claudeOwned);
        expect(result.stdout).toContain("4 ParaX-managed host hook entries");
        expect(result.stdout).toContain("Uninstall cancelled");
        for (const path of Object.values(paths)) {
            expect(existsSync(path)).toBe(true);
        }
    });

    test("previews and removes only the owned legacy skill links and empty directories", () => {
        const mixed = join(configDir, "skills/parax");
        const pure = join(configDir, "skills/parax-review");
        const foreign = join(configDir, "skills/parax-plan");
        const personal = join(sandbox, "personal");
        for (const dir of [mixed, pure, personal]) {
            mkdirSync(dir, {recursive: true});
            symlinkSync(join(ROOT, "skills/plan/SKILL.md"), join(dir, "SKILL.md"), "file");
        }
        writeFileSync(join(mixed, "local.txt"), "personal");
        symlinkSync(personal, foreign, "junction");
        const result = run(["--force", "--keep-state"]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(readFileSync(join(mixed, "local.txt"), "utf8")).toBe("personal");
        expect(existsSync(join(mixed, "SKILL.md"))).toBe(false);
        expect(existsSync(pure)).toBe(false);
        expect(existsSync(join(personal, "SKILL.md"))).toBe(true);
        expect(existsSync(join(foreign, "SKILL.md"))).toBe(true);
        const lines = result.stdout.split("\n").map(line => line.trim());
        expect(lines).toContain(join(mixed, "SKILL.md"));
        expect(lines).not.toContain(mixed);
        expect(lines).toContain(join(pure, "SKILL.md"));
        expect(lines).toContain(pure);
        expect(result.stdout).not.toContain(foreign);
    });

    test("counts managed commands and keeps third-party hooks in the same matcher", () => {
        const settings = join(configDir, "settings.json");
        const runtime = join(home, ".parax", "runtimes", "claude");
        const foreign = {type: "command", command: "/company/hook", timeout: 3};
        const neighbor = {command: `"${runtime}-custom"/hosts/claude/hooks/company-hook`};
        const hooks = [
            neighbor,
            null,
            {command: `"${runtime}"/hosts/claude/hooks/freeze-hook`},
            foreign,
            {command: `"${runtime}"/hosts/claude/hooks/careful-hook`},
        ];
        const events = {Stop: {company: "keep"}, Interrupt: null, SessionEnd: []};
        writeFileSync(settings, JSON.stringify({hooks: {...events, PreToolUse: [{matcher: "Bash", hooks}]}}));

        const result = run(["--force"]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(result.stdout).toContain("2 ParaX-managed host hook entries");
        expect(result.stdout).toContain("Removed: 2 owned entries");
        expect(JSON.parse(readFileSync(settings, "utf8"))).toEqual({
            hooks: {...events, PreToolUse: [{matcher: "Bash", hooks: [neighbor, null, foreign]}]},
        });
    });

    test("--force removes only owned runtime, links, hooks, and state", () => {
        const paths = createLayout();
        const result = run(["--force"]);
        expect(result.exitCode, result.stderr).toBe(0);
        for (const path of [paths.runtime, paths.claudeOwned, paths.codexRuntime, paths.codexSkill, dirname(paths.runtime), paths.state]) {
            expect(existsSync(path), `${path} survived`).toBe(false);
        }
        for (const path of [paths.claudeForeign, paths.claudeOther, paths.codexForeign]) {
            expect(existsSync(path), `${path} was foreign`).toBe(true);
        }
        const settings = JSON.parse(readFileSync(paths.settings, "utf8")) as {
            theme?: string;
            hooks?: Record<string, Array<{matcher?: string}>>;
        };
        expect(settings.theme).toBe("dark");
        expect(settings.hooks?.PreToolUse?.some((entry) => entry.matcher === "Bash")).toBe(true);
        expect(settings.hooks?.Stop).toHaveLength(1);
        expect(Object.values(settings.hooks ?? {}).flat().some((entry) => entry.matcher === "Write|Edit"))
            .toBe(false);

        const codexConfig = JSON.parse(readFileSync(paths.codexHooks, "utf8")) as {
            description?: string;
            hooks?: Record<string, Array<{
                matcher?: string;
                hooks?: Array<{command?: string}>;
            }>>;
        };
        expect(codexConfig.description).toBe("keep");
        expect(codexConfig.hooks?.PreToolUse).toHaveLength(1);
        expect(codexConfig.hooks?.PreToolUse?.[0]?.matcher).toBe("Bash");
        expect(codexConfig.hooks?.PreToolUse?.[0]?.hooks?.[0]?.command).toBe("/company/hook");
        expect(codexConfig.hooks?.SessionEnd).toBeUndefined();

        if (process.platform !== "win32") {
            for (const file of [paths.settings, paths.codexHooks]) {
                expect(statSync(file).mode & 0o777).toBe(0o600);
            }
        }

        const repeated = run(["--force"]);
        expect(repeated.exitCode, repeated.stderr).toBe(0);
        expect(repeated.stdout).toContain("Nothing to remove");
    });

    test("preserves malformed Codex Hooks while removing other owned targets", () => {
        const paths = createLayout();
        writeFileSync(paths.codexHooks, "{broken\n");

        const result = run(["--force"]);

        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("invalid Codex hooks file");
        expect(readFileSync(paths.codexHooks, "utf8")).toBe("{broken\n");
        expect(existsSync(paths.runtime)).toBe(false);
        expect(existsSync(paths.codexRuntime)).toBe(false);
    });

    test("full uninstall keeps third-party skills inside the state tree", () => {
        const paths = createLayout();
        const skills = join(stateRoot, "skills");
        symlinkDirectory(join(paths.codexRuntime, "codex-skills", "parax-ship"), join(skills, "parax-ship"));
        mkdirSync(join(skills, "parax-private"));
        const result = run(["--force"], undefined, stateRoot, {PARAX_SKILLS_ROOT: skills});
        expect(result.exitCode, result.stderr).toBe(0);
        expect(existsSync(join(stateRoot, "sentinel"))).toBe(false);
        expect(readdirSync(skills)).toEqual(["parax-private"]);
    });

    test.each(["CLAUDE_CONFIG_DIR", "CODEX_HOME", "GEMINI_HOME"])("protects %s linked into state", key => {
        const link = join(home, "config-link");
        symlinkDirectory(join(stateRoot, "config"), link);
        writeFileSync(join(link, "user"), "keep");
        const result = run(["--force"], undefined, stateRoot, {[key]: link});
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("unsafe PARAX_STATE_ROOT");
        expect(run(["--force", "--keep-state"], undefined, stateRoot, {[key]: link}).exitCode).toBe(0);
        expect(readFileSync(join(link, "user"), "utf8")).toBe("keep");
    });

    test.each([
        ["", false], [".", true], ["share", true],
    ] as const)("preserves data behind a state link (skills path: %s)", (skills, keepLink) => {
        const state = join(home, ".parax");
        const local = join(home, ".local");
        symlinkDirectory(local, state);
        const bin = process.platform === "win32" ? join(local, "parax", "bin") : join(local, "bin");
        mkdirSync(bin, {recursive: true});
        mkdirSync(join(local, "share"));
        writeFileSync(join(local, "share", "private"), "keep");
        const result = run(["--force"], undefined, state, {
            LOCALAPPDATA: local,
            PARAX_SKILLS_ROOT: skills ? join(state, skills) : "",
        });
        expect(result.exitCode, result.stderr).toBe(0);
        expect(readFileSync(join(local, "share", "private"), "utf8")).toBe("keep");
        expect(existsSync(bin)).toBe(true);
        expect(existsSync(state)).toBe(keepLink);
    });

    test("refuses to delete a state directory containing the active Codex home", () => {
        const paths = createLayout();
        const codex = join(stateRoot, "custom codex");
        mkdirSync(codex);
        const result = run(["--force"], undefined, stateRoot, {CODEX_HOME: codex});
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("unsafe PARAX_STATE_ROOT");
        expect(existsSync(codex)).toBe(true);
        expect(existsSync(paths.runtime)).toBe(true);
    });

    test("rejects a state root that contains HOME before deleting anything", () => {
        const paths = createLayout();
        const result = run(["--force"], undefined, sandbox);
        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("unsafe PARAX_STATE_ROOT");
        for (const path of [paths.runtime, paths.claudeOwned, paths.state, paths.settings]) {
            expect(existsSync(path), `${path} was touched before state-root rejection`).toBe(true);
        }
    });

    test("--keep-state still removes runtime while preserving PARAX_STATE_ROOT data", () => {
        const paths = createLayout();
        const result = run(["--force", "--keep-state"]);
        expect(result.exitCode, result.stderr).toBe(0);
        expect(existsSync(paths.runtime)).toBe(false);
        expect(existsSync(paths.claudeOwned)).toBe(false);
        expect(existsSync(dirname(paths.runtime))).toBe(false);
        expect(readFileSync(join(paths.state, "sentinel"), "utf8")).toBe("state\n");
    });

    test("--keep-state removes idle recovery data but preserves other state", () => {
        const paths = createLayout();
        const recoveryFile = writeRecoveryState();

        const result = run(["--force", "--keep-state"]);

        expect(result.exitCode, result.stderr).toBe(0);
        expect(existsSync(recoveryFile)).toBe(false);
        expect(existsSync(join(stateRoot, "claude-recovery"))).toBe(false);
        expect(readFileSync(join(paths.state, "sentinel"), "utf8")).toBe("state\n");
    });

    test("malformed recovery state blocks removal before owned files are touched", () => {
        const paths = createLayout();
        const sessions = join(stateRoot, "claude-recovery", "sessions");
        const malformed = join(sessions, "99999999-9999-4999-8999-999999999999.json");
        mkdirSync(sessions, {recursive: true});
        writeFileSync(malformed, "{broken\n");

        const result = run(["--force", "--keep-state"]);

        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("state is malformed");
        expect(existsSync(paths.runtime)).toBe(true);
        expect(readFileSync(malformed, "utf8")).toBe("{broken\n");
    });

    test("an unverified recovery process is preserved and blocks removal", () => {
        const paths = createLayout();
        const recoveryFile = writeRecoveryState({
            status: "resuming",
            worker: {
                pid: process.pid,
                token: "foreign-worker-token-123456",
                startedAt: new Date().toISOString(),
            },
        });

        const result = run(["--force", "--keep-state"]);

        expect(result.exitCode).not.toBe(0);
        expect(result.stderr).toContain("unverified process");
        expect(existsSync(paths.runtime)).toBe(true);
        expect(existsSync(recoveryFile)).toBe(true);
    });

    test("importing the uninstaller ignores the caller arguments and environment", () => {
        const result = Bun.spawnSync([process.execPath, "-e", `
            process.argv.push("--unrelated");
            await import(process.argv[1]);
            console.log("imported");
        `, BIN], {cwd: sandbox, env: {...env, PARAX_STATE_ROOT: "relative"}});
        expect(result.exitCode, result.stderr.toString()).toBe(0);
        expect(result.stdout.toString()).toBe("imported\n");
    });

    test.each([
        [["--host"], "--host requires a value"],
        [["--host", "claude"], '--host only supports agy (got "claude")'],
        [["--host", "agy", "--host", "codex"], '--host only supports agy (got "codex")'],
        [["--host", "agy", "--host", "agy"], "--host may only be specified once"],
    ] as const)("rejects invalid host arguments %j before removal", (args, message) => {
        const paths = createLayout();
        const result = run([...args, "--force"]);
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toContain(message);
        expect(existsSync(paths.runtime)).toBe(true);
    });

    test("an unknown argument is rejected before anything is touched", () => {
        const paths = createLayout();
        const result = run(["--bogus"]);
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toContain('unknown argument "--bogus"');
        expect(existsSync(paths.runtime)).toBe(true);
        expect(existsSync(paths.claudeOwned)).toBe(true);
    });

    test("--help prints the explicit uninstall CLI form and deletes nothing", () => {
        const paths = createLayout();
        const result = run(["--help"]);
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("Usage: parax uninstall");
        expect(result.stdout).toContain("--keep-state");
        expect(existsSync(paths.runtime)).toBe(true);
    });
});
