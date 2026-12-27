/**
 * @fileoverview 验证 Doctor 只读诊断 发布归档管理的已安装运行时
 */
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    lstatSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readlinkSync,
    readdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {delimiter, join} from "node:path";
import {BROWSER_EXECUTABLE} from "./helpers/install-browser-locator.ts";
import {paraxDbPath, withParaxDb, withTransaction} from "../lib/db";
import {PACK_INSTALL_TIMEOUT_MS, packFixture} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
type Result = {exitCode: number; stdout: string; stderr: string};
type Fixture = {
    root: string;
    home: string;
    configDir: string;
    cwd: string;
    env: LifecycleEnvironment;
};
type HookEntry = {[key: string]: unknown};
type Settings = {hooks?: Record<string, HookEntry[]>; [key: string]: unknown};

let sandbox = "";
let installRoot = "";
let installedCli = "";
let packageVersion = "";
let baseEnv: LifecycleEnvironment;
let installResult: Result = {exitCode: -1, stdout: "", stderr: "install did not run"};
let inertInstallArtifacts: string[] = [];
let installedPackageScripts: Record<string, unknown> = {};
let beforeHead = "";
let beforeRefs = "";
let beforeStatus = "";

/**
 * 执行测试命令
 * @param command 命令及参数
 * @param cwd 工作目录
 * @param env 附加环境变量
 * @returns 命令结果
 */
function run(
    command: string[],
    cwd: string,
    env: Record<string, string> = {},
): Result {
    const childEnv = {...process.env, ...env};
    delete childEnv.PARAX_INSTALL_METHOD;
    delete childEnv.PARAX_INSTALL_SOURCE;
    const child = Bun.spawnSync(command, {
        cwd,
        env: childEnv,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: child.exitCode,
        stdout: child.stdout.toString(),
        stderr: child.stderr.toString(),
    };
}

/**
 * 在真实仓库中执行 Git 命令
 * @param args Git 参数
 * @returns 标准输出
 */
function git(...args: string[]): string {
    const result = run(["git", ...args], ROOT, baseEnv);
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    }
    return result.stdout;
}

/**
 * 创建隔离的安装夹具
 * @param name 夹具名称
 * @returns 安装夹具
 */
function fixture(name: string): Fixture {
    const root = join(sandbox, name);
    const home = join(root, "home");
    const configDir = join(home, ".claude");
    const cwd = join(root, "cwd");
    for (const dir of [home, configDir, cwd]) {
        mkdirSync(dir, {recursive: true});
    }
    const env = lifecycleEnvironment(root, {
        HOME: home,
        USERPROFILE: home,
        GEMINI_HOME: join(home, ".gemini"),
        PARAX_SKILLS_ROOT: "",
        CLAUDE_CONFIG_DIR: configDir,
        PARAX_STATE_ROOT: join(root, "parax-state"),
        TMPDIR: join(root, "t"),
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
    return {root, home, configDir, cwd, env};
}

/**
 * 读取夹具隔离环境
 * @param value 安装夹具
 * @returns 隔离环境
 */
function isolatedEnv(value: Fixture): LifecycleEnvironment {
    return value.env;
}

/**
 * 执行已安装的 ParaX 命令
 * @param value 安装夹具
 * @param args ParaX 参数
 * @returns 命令结果
 */
function parax(value: Fixture, ...args: string[]): Result {
    return run([installedCli, ...args], value.cwd, isolatedEnv(value));
}

/**
 * 安装指定宿主运行时
 * @param value 安装夹具
 * @param host 目标宿主
 * @returns 命令结果
 */
function setup(value: Fixture, host: "claude" | "codex" | "both" | "all"): Result {
    return parax(value, "setup", "--host", host, "--quiet");
}

/**
 * 采集目录树内容快照
 * @param root 目录根路径
 * @returns 目录快照
 */
function snapshotTree(root: string): string[] {
    if (!existsSync(root)) {
        return [];
    }
    const rows: string[] = [];
    /**
     * 递归记录目录条目
     * @param path 当前绝对路径
     * @param relative 当前相对路径
     */
    const visit = (path: string, relative: string): void => {
        const stat = lstatSync(path);
        if (stat.isSymbolicLink()) {
            rows.push(`link ${relative} -> ${readlinkSync(path)}`);
            return;
        }
        if (stat.isDirectory()) {
            rows.push(`dir ${relative}`);
            for (const entry of readdirSync(path).sort()) {
                visit(join(path, entry), relative ? join(relative, entry) : entry);
            }
            return;
        }
        rows.push(`file ${relative}\n${readFileSync(path, "utf8")}`);
    };
    visit(root, "");
    return rows;
}

/**
 * 执行 Doctor 并确认目录未被修改
 * @param value 安装夹具
 * @returns Doctor 结果
 */
function doctorWithoutWrites(value: Fixture): Result {
    const before = snapshotTree(value.root);
    const result = parax(value, "doctor");
    expect(snapshotTree(value.root), "doctor changed the installation it inspected")
        .toEqual(before);
    return result;
}

/**
 * 合并命令标准输出和错误输出
 * @param result 命令结果
 * @returns 合并输出
 */
function output(result: Result): string {
    return `${result.stdout}\n${result.stderr}`;
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), "d-"));
    installRoot = join(sandbox, "release");
    const packDir = join(sandbox, "pack");
    const installCwd = join(sandbox, "install-cwd");
    baseEnv = lifecycleEnvironment(sandbox, {
        HOME: join(sandbox, "pack-home"),
        PARAX_STATE_ROOT: join(sandbox, "pack-state"),
        PARAX_BROWSER_EXECUTABLE_PATH: BROWSER_EXECUTABLE,
    });
    for (const dir of [installRoot, packDir, installCwd]) {
        mkdirSync(dir, {recursive: true});
    }

    packageVersion = (JSON.parse(
        readFileSync(join(ROOT, "package.json"), "utf8"),
    ) as {version: string}).version;
    beforeHead = git("rev-parse", "HEAD");
    beforeRefs = git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads");
    beforeStatus = git("status", "--porcelain=v1");

    const env = baseEnv;
    const tarball = packFixture(packDir, env);
    installResult = run(["tar", "-xzf", tarball, "-C", installRoot], installCwd, env);
    inertInstallArtifacts = [
        ".parax",
        ".claude/settings.json",
        ".claude/skills",
        ".codex/skills",
    ].filter((entry) => existsSync(join(env.HOME, entry)));
    if (installResult.exitCode === 0) {
        const installedMetadata = JSON.parse(readFileSync(
            join(installRoot, "package.json"),
            "utf8",
        )) as {scripts?: Record<string, unknown>};
        installedPackageScripts = installedMetadata.scripts ?? {};
    }
    installedCli = join(installRoot, "bin", "parax.ts");
}, PACK_INSTALL_TIMEOUT_MS);

afterAll(() => {
    try {
        expect(git("rev-parse", "HEAD")).toBe(beforeHead);
        expect(git("for-each-ref", "--format=%(refname):%(objectname)", "refs/heads"))
            .toBe(beforeRefs);
        expect(git("status", "--porcelain=v1")).toBe(beforeStatus);
    } finally {
        if (sandbox) {
            rmSync(sandbox, {recursive: true, force: true});
        }
    }
});

describe("release archive parax doctor", () => {
    test("the real package installs inertly and doctor reports a clean not-installed state", () => {
        expect(installResult.exitCode, output(installResult)).toBe(0);
        expect(installedPackageScripts).not.toHaveProperty("postinstall");
        expect(inertInstallArtifacts).toEqual([]);
        const value = fixture("not-installed");

        const result = doctorWithoutWrites(value);

        expect(result.exitCode, output(result)).toBe(0);
        expect(result.stdout).toContain(`parax-skills ${packageVersion}`);
        expect(result.stdout).toContain("Installed hosts: none");
        expect(result.stdout).toContain("NOT INSTALLED");
        expect(result.stdout).toContain("parax setup --host");
    });

    test("ignores dist templates and generated files during skill conflict checks", () => {
        const value = fixture("dist");
        const dist = join(installRoot, "skills/dist");
        mkdirSync(dist);
        try {
            writeFileSync(join(dist, "SKILL.md.tmpl"), "Build output");
            writeFileSync(join(dist, "SKILL.md"), "Build output");
            for (const root of [value.configDir, value.env.CODEX_HOME]) {
                mkdirSync(join(root, "skills/parax-dist"), {recursive: true});
            }
            const result = doctorWithoutWrites(value);
            expect(result.exitCode, output(result)).toBe(0);
            expect(result.stdout).toContain("NOT INSTALLED");
        } finally {
            rmSync(dist, {recursive: true});
        }
    });

    test("reports a healthy Claude installation with version, assets, skills, and hooks", () => {
        const value = fixture("healthy-claude");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);

        value.env.PATH = (process.env.PATH ?? "").split(delimiter)
            .filter(dir => dir && !Bun.which("codex", {PATH: dir})).join(delimiter);
        const result = doctorWithoutWrites(value);

        expect(result.exitCode, output(result)).toBe(0);
        expect(output(result)).toContain("Codex second voice is not installed; install the Codex CLI manually");
        expect(result.stdout).toContain("Installed hosts: claude");
        expect(result.stdout).toContain(`Claude Code runtime ${packageVersion}`);
        expect(result.stdout).toContain("runtime assets 18/18");
        expect(result.stdout).toContain("Claude Code plugin parax@skills-dir");
        expect(result.stdout).toContain("legacy flat skill registrations absent");
        expect(result.stdout).toContain("skills 29/29");
        expect(result.stdout).toContain("plugin hooks 7/7");
        expect(result.stdout).toContain("settings hook copy absent");
        expect(result.stdout).toContain("HEALTHY");
    });

    test("reports a missing upgrade entry and its missing Clack dependency", () => {
        const value = fixture("upgrade-assets");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        const runtime = join(value.home, ".parax/runtimes/claude");
        rmSync(join(runtime, "bin/parax-upgrade.ts"));
        rmSync(join(runtime, "node_modules/@clack/core"), {recursive: true});
        const result = doctorWithoutWrites(value);
        expect(result.exitCode, output(result)).toBe(1);
        expect(result.stdout).toContain("runtime asset missing: bin/parax-upgrade.ts");
        expect(result.stdout).toContain(`runtime asset missing: ${join("node_modules", "@clack/core", "package.json")}`);
        expect(result.stdout).toContain("runtime assets 16/18");
        expect(result.stdout).toContain("Repair: parax setup --repair");
    }, 30_000);

    test("reports the installed package version when the ownership marker disagrees", () => {
        const value = fixture("version-mismatch");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        const file = join(value.home, ".parax/runtimes/claude/package.json");
        writeFileSync(file, JSON.stringify({...JSON.parse(readFileSync(file, "utf8")), version: "0.9.0"}));
        const result = doctorWithoutWrites(value);
        expect(result.exitCode, output(result)).toBe(1);
        expect(result.stdout).toContain(`Claude Code runtime package.json version 0.9.0 differs from ownership marker version ${packageVersion}`);
        expect(result.stdout).not.toContain(`[ok] Claude Code runtime ${packageVersion}`);
        expect(result.stdout).toContain("Repair: parax setup --repair");
    }, 30_000);

    test("reports a healthy Codex installation and checks generated metadata", () => {
        const value = fixture("healthy-codex");
        const installed = setup(value, "codex");
        expect(installed.exitCode, output(installed)).toBe(0);

        const result = doctorWithoutWrites(value);

        expect(result.exitCode, output(result)).toBe(0);
        expect(result.stdout).toContain("Installed hosts: codex");
        expect(result.stdout).toContain(`OpenAI Codex CLI runtime ${packageVersion}`);
        expect(result.stdout).toContain("runtime assets 18/18");
        expect(result.stdout).toContain("Codex legacy recursive runtime absent");
        expect(result.stdout).toContain("Codex legacy plugin registration absent");
        expect(result.stdout).toContain("Codex unprefixed and stale skill registrations absent");
        expect(result.stdout).toContain("skills 29/29");
        expect(result.stdout).toContain("generated artifacts 29/29");
        expect(result.stdout).toContain("OpenAI Codex CLI hooks configured 9/9");
        expect(result.stdout).toContain("Codex hook trust: review the ParaX definitions in /hooks");
        expect(result.stdout).toContain("HEALTHY");
    });

    test("counts installed Codex skills separately from CLI availability and registry errors", () => {
        const value = fixture("offline-codex");
        value.env.PATH = (process.env.PATH ?? "").split(delimiter)
            .filter(dir => dir && !Bun.which("codex", {PATH: dir})).join(delimiter);
        const installed = setup(value, "codex");
        expect(installed.exitCode, output(installed)).toBe(0);
        const offline = doctorWithoutWrites(value);
        expect(offline.exitCode, output(offline)).toBe(0);
        expect(offline.stdout).toContain("Codex CLI not detected");
        expect(offline.stdout).toContain("OpenAI Codex CLI skills 29/29");
        expect(offline.stdout).not.toContain("Repair:");

        const bin = join(value.root, "bin");
        mkdirSync(bin);
        symlinkSync(process.execPath, join(bin, process.platform === "win32" ? "codex.exe" : "codex"), "file");
        value.env.PATH = `${bin}${delimiter}${value.env.PATH}`;
        const broken = doctorWithoutWrites(value);
        expect(broken.exitCode).toBe(1);
        expect(broken.stdout).toContain("Codex plugin command failed");
        expect(broken.stdout).toContain("OpenAI Codex CLI skills 29/29");
        expect(broken.stdout).not.toContain("Repair:");
    });

    if (process.platform === "linux") {
        test("setup, repair and doctor skip the Windows Codex shim on WSL", () => {
            const value = fixture("wsl-codex");
            const windows = join(value.root, "windows");
            const linux = join(value.root, "linux");
            mkdirSync(windows);
            mkdirSync(linux);
            writeFileSync(join(windows, "codex"), '#!/bin/sh\ntouch "$HOME/invoked"\nexit 9\n', {mode: 0o755});
            writeFileSync(join(linux, "wslpath"), `#!/bin/sh
case "$2" in */windows/*) printf '%s\\n' 'C:\\commands' ;; *) printf '%s\\n' "$2" ;; esac\n`, {mode: 0o755});
            writeFileSync(join(linux, "codex"), `#!/bin/sh\necho '{"marketplaces":[],"installed":[]}'\n`, {mode: 0o755});
            for (const host of ["claude", "agy"]) {
                symlinkSync(join(windows, "codex"), join(windows, host));
            }
            const path = (process.env.PATH ?? "").split(delimiter)
                .filter(dir => dir && !Bun.which("claude", {PATH: dir}) && !Bun.which("agy", {PATH: dir}));
            value.env.PATH = [windows, linux, ...path].join(delimiter);
            writeFileSync(join(value.env.CODEX_HOME, "config.toml"), "");
            const before = doctorWithoutWrites(value);
            expect(before.exitCode, output(before)).toBe(0);
            expect(before.stdout).toContain("NOT INSTALLED");
            const installed = setup(value, "all");
            expect(installed.exitCode, output(installed)).toBe(0);
            expect(installed.stdout).toContain("OpenAI Codex CLI: ready");
            const repair = parax(value, "setup", "--repair", "--quiet");
            expect(repair.exitCode, output(repair)).toBe(0);
            expect(repair.stdout).toContain("OpenAI Codex CLI: ready");
            withParaxDb(value.env.PARAX_STATE_ROOT, db => withTransaction(db, () => {
                db.run(`INSERT INTO parax_agents VALUES
                    ('a1','u','t','u','t','claude','Claude','a3',NULL,NULL,0),
                    ('a2','u','t','u','t','codex','Codex','a1',NULL,NULL,0),
                    ('a3','u','t','u','t','agy','AGY','a2',NULL,NULL,0)`);
            }));
            const checked = doctorWithoutWrites(value);
            expect(checked.exitCode, output(checked)).toBe(0);
            expect(checked.stdout).toContain("Codex legacy plugin registration absent");
            expect(checked.stdout).toContain("AGY CLI not detected");
            expect(checked.stdout).toContain("AGY second voice is not installed");
            expect(checked.stdout).toContain("Claude second voice is not installed");
            expect(existsSync(join(value.home, "invoked"))).toBe(false);
        }, 30_000);
    }

    test("reports both selected hosts as one healthy installation", () => {
        const value = fixture("healthy-both");
        const installed = setup(value, "both");
        expect(installed.exitCode, output(installed)).toBe(0);

        const result = doctorWithoutWrites(value);

        expect(result.exitCode, output(result)).toBe(0);
        expect(result.stdout).toContain("Installed hosts: claude, codex");
        expect(result.stdout).toContain("Claude Code runtime");
        expect(result.stdout).toContain("OpenAI Codex CLI runtime");
        expect(result.stdout).toContain("HEALTHY");
    });

    test("uses the selected discovery root and ignores user directories and links", () => {
        const value = fixture("custom-skills");
        const skills = join(value.root, "custom skills");
        value.env.PARAX_SKILLS_ROOT = skills;
        const installed = setup(value, "both");
        expect(installed.exitCode, output(installed)).toBe(0);
        value.env.CLAUDE_CONFIG_DIR = "";
        value.env.CODEX_HOME = "";
        mkdirSync(join(skills, "plan"));
        mkdirSync(join(skills, "parax-private"));
        symlinkSync(join(skills, "plan"), join(skills, "parax-user"), "dir");
        const healthy = doctorWithoutWrites(value);
        expect(healthy.exitCode, output(healthy)).toBe(0);
        expect(healthy.stdout).toContain("OpenAI Codex CLI skills 29/29");
        value.env.PARAX_SKILLS_ROOT = "relative";
        const invalid = doctorWithoutWrites(value);
        expect(invalid.exitCode).toBe(1);
        expect(invalid.stdout).toContain("PARAX_SKILLS_ROOT must be an absolute path");
        expect(invalid.stdout).toContain("Claude Code skills 29/29");
        expect(invalid.stdout).toContain("Google Antigravity not installed");
    }, 30_000);

    test("offers repair only for Codex skill links that setup removes", () => {
        const value = fixture("codex-link-ownership");
        const installed = setup(value, "codex");
        expect(installed.exitCode, output(installed)).toBe(0);
        const skills = join(value.env.CODEX_HOME, "skills");
        const source = join(value.home, ".parax/runtimes/codex/codex-skills/parax-plan");
        symlinkSync(source, join(skills, "plan"), "dir");
        const unprefixed = doctorWithoutWrites(value);
        expect(unprefixed.exitCode).toBe(1);
        expect(unprefixed.stdout).toContain("Codex unprefixed skill registration remains: plan");
        expect(unprefixed.stdout).not.toContain("Repair:");
        symlinkSync(source, join(skills, "parax-retired"), "dir");
        const stale = doctorWithoutWrites(value);
        expect(stale.stdout).toContain("unexpected ParaX skill registration remains: parax-retired");
        expect(stale.stdout).toContain("Repair: parax setup --repair");
        rmSync(join(skills, "parax-plan"));
        mkdirSync(join(skills, "parax-plan"));
        const conflict = doctorWithoutWrites(value);
        expect(conflict.exitCode).toBe(1);
        expect(conflict.stdout).toContain("foreign skill conflict: parax-plan");
        expect(conflict.stdout).not.toContain("Repair:");
    }, 30_000);

    test("recognizes a migratable Codex link with only the legacy runtime installed", () => {
        const value = fixture("legacy-codex");
        const skills = join(value.env.CODEX_HOME, "skills");
        const legacy = join(skills, "parax");
        mkdirSync(legacy, {recursive: true});
        writeFileSync(join(legacy, ".parax-owned.json"), JSON.stringify({
            package: "parax-skills", version: packageVersion, host: "codex",
            installation: {method: "release", baseUrl: "https://example.test/releases"},
        }));
        const source = join(value.root, "source");
        const plan = join(source, ".agents/skills/parax-plan");
        mkdirSync(plan, {recursive: true});
        writeFileSync(join(source, "package.json"), '{"name":"parax-skills"}');
        symlinkSync(plan, join(skills, "parax-plan"), "dir");
        value.env.PATH = (process.env.PATH ?? "").split(delimiter)
            .filter(dir => dir && !Bun.which("codex", {PATH: dir})).join(delimiter);
        const marketplace = join(legacy, "codex-marketplace");
        mkdirSync(marketplace);
        const blocked = doctorWithoutWrites(value);
        expect(blocked.exitCode).toBe(1);
        expect(blocked.stdout).toContain("Codex legacy recursive runtime remains");
        expect(blocked.stdout).not.toContain("Repair:");
        rmSync(marketplace, {recursive: true});
        const hooks = join(value.env.CODEX_HOME, "hooks.json");
        writeFileSync(hooks, "{broken");
        const invalid = doctorWithoutWrites(value);
        expect(invalid.exitCode).toBe(1);
        expect(invalid.stdout).toContain("invalid Codex hooks file");
        expect(invalid.stdout).not.toContain("Repair:");
        rmSync(hooks);
        const path = value.env.PATH;
        const bin = join(value.root, "bin");
        mkdirSync(bin);
        symlinkSync(process.execPath, join(bin, process.platform === "win32" ? "codex.exe" : "codex"), "file");
        value.env.PATH = `${bin}${delimiter}${path}`;
        writeFileSync(join(value.env.CODEX_HOME, "config.toml"), "");
        const unavailable = doctorWithoutWrites(value);
        expect(unavailable.exitCode).toBe(1);
        expect(unavailable.stdout).toContain("Codex plugin command failed");
        expect(unavailable.stdout).not.toContain("Repair:");
        value.env.PATH = path;
        const result = doctorWithoutWrites(value);
        expect(result.exitCode).toBe(1);
        expect(result.stdout).not.toContain("foreign skill conflict");
        expect(result.stdout).toContain("Repair: parax setup --repair");
        const repair = parax(value, "setup", "--repair", "--quiet");
        expect(repair.exitCode, output(repair)).toBe(0);
        expect(existsSync(join(skills, "parax-plan/SKILL.md"))).toBe(true);
    });

    test("checks native hook wrappers, POSIX execute permissions and companion entries for all hosts", () => {
        const value = fixture("broken-hooks");
        const installed = setup(value, "all");
        expect(installed.exitCode, output(installed)).toBe(0);
        const suffix = process.platform === "win32" ? ".cmd" : "";
        const claude = join(value.home, `.parax/runtimes/claude/hooks/claude/freeze-hook${suffix}`);
        if (process.platform === "win32") {
            rmSync(claude);
        } else {
            chmodSync(claude, 0o644);
            chmodSync(join(value.home, ".parax/runtimes/claude/hooks/claude/careful-hook"), 0o655);
        }
        rmSync(join(value.home, `.parax/runtimes/codex/hooks/codex/recovery-hook${suffix}`));
        rmSync(join(value.home, ".parax/runtimes/agy/hooks/agy/safety-hook.ts"));
        const result = doctorWithoutWrites(value);
        expect(result.exitCode, output(result)).toBe(1);
        expect(result.stdout).toContain(`hooks/claude/freeze-hook${suffix}`);
        if (process.platform !== "win32" && process.getuid?.() !== 0) {
            expect(result.stdout).toContain("hooks/claude/careful-hook");
        }
        expect(result.stdout).toContain(`hooks/codex/recovery-hook${suffix}`);
        expect(result.stdout).toContain("hooks/agy/safety-hook.ts");
        expect(result.stdout).toContain("Repair: parax setup --repair");
        const repair = parax(value, "setup", "--repair", "--quiet");
        expect(repair.exitCode, output(repair)).toBe(0);
        const fixed = doctorWithoutWrites(value);
        expect(fixed.exitCode, output(fixed)).toBe(0);
    }, 30_000);

    test("checks a shared AGY review target once without probing or writing", () => {
        const value = fixture("shared-agy");
        const installed = setup(value, "both");
        expect(installed.exitCode, output(installed)).toBe(0);
        withParaxDb(value.env.PARAX_STATE_ROOT, db => withTransaction(db, () => {
            db.run(`INSERT INTO parax_agents VALUES
                ('a1','u','t','u','t','claude','Claude','a3',NULL,NULL,0),
                ('a2','u','t','u','t','codex','Codex','a3',NULL,NULL,0),
                ('a3','u','t','u','t','agy','AGY','a1',NULL,NULL,0)`);
        }));
        const bin = join(value.home, ".local", "bin");
        mkdirSync(bin, {recursive: true});
        writeFileSync(join(bin, "agy"), '#!/bin/sh\ntouch "$HOME/invoked"\n', {mode: 0o755});
        const result = doctorWithoutWrites(value);
        expect(result.exitCode, output(result)).toBe(0);
        expect(result.stdout.match(/AGY second voice CLI detected/g)).toHaveLength(1);
        expect(result.stdout).not.toContain("Codex second voice");
        expect(result.stdout).not.toContain("Claude second voice");
    });

    test("reports a damaged routing database without writing or falling back", () => {
        const value = fixture("bad-routing");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        writeFileSync(paraxDbPath(value.env.PARAX_STATE_ROOT), "invalid database");
        const result = doctorWithoutWrites(value);
        expect(result.exitCode, output(result)).toBe(1);
        expect(result.stdout).toContain("Review routing: file is not a database");
        expect(result.stdout).not.toContain("Codex second voice");
    });

    test("finds stale version, missing assets, canonical files, metadata, links, and hooks", () => {
        const value = fixture("repairable-damage");
        const installed = setup(value, "both");
        expect(installed.exitCode, output(installed)).toBe(0);

        const claudeRuntime = join(value.home, ".parax", "runtimes", "claude");
        const codexRuntime = join(value.home, ".parax", "runtimes", "codex");
        const markerPath = join(claudeRuntime, ".parax-owned.json");
        const marker = JSON.parse(readFileSync(markerPath, "utf8")) as Record<string, unknown>;
        marker.version = "0.0.0.0";
        writeFileSync(markerPath, JSON.stringify(marker, null, 2) + "\n");
        rmSync(join(claudeRuntime, "bin"), {recursive: true, force: true});
        rmSync(join(claudeRuntime, "assets", "pretext", "pretext.js"), {force: true});
        rmSync(join(claudeRuntime, "package.json"), {force: true});
        rmSync(join(claudeRuntime, "node_modules", "playwright-core"), {recursive: true, force: true});
        rmSync(
            join(claudeRuntime, "claude-plugin", "skills", "plan", "SKILL.md"),
            {force: true},
        );
        writeFileSync(
            join(claudeRuntime, "claude-plugin", ".claude-plugin", "plugin.json"),
            '{"name":"parax","hooks":{}}\n',
        );
        const codexCanonical = join(codexRuntime, "codex-skills");
        const codexExposed = join(value.env.CODEX_HOME, "skills");
        rmSync(
            join(codexCanonical, "parax-review", "agents", "openai.yaml"),
            {force: true},
        );
        rmSync(join(codexExposed, "parax-plan"), {recursive: true, force: true});
        symlinkSync(
            join(codexCanonical, "parax-review"),
            join(codexExposed, "parax-plan"),
        );
        symlinkSync(
            join(codexCanonical, "parax-plan"),
            join(codexExposed, "plan"),
        );

        symlinkSync(
            join(claudeRuntime, "claude-skills", "parax-plan"),
            join(value.configDir, "skills", "parax-plan"),
        );

        const pluginHooksPath = join(
            claudeRuntime,
            "claude-plugin",
            "hooks",
            "hooks.json",
        );
        const pluginHooks = JSON.parse(readFileSync(pluginHooksPath, "utf8")) as {
            hooks: Record<string, HookEntry[]>;
        };
        pluginHooks.hooks.PostToolUse?.shift();
        writeFileSync(pluginHooksPath, JSON.stringify(pluginHooks, null, 2) + "\n");

        const codexHooksPath = join(value.env.CODEX_HOME, "hooks.json");
        const codexHooks = JSON.parse(readFileSync(codexHooksPath, "utf8")) as {
            hooks: Record<string, unknown[]>;
        };
        codexHooks.hooks.PreToolUse?.pop();
        writeFileSync(codexHooksPath, JSON.stringify(codexHooks, null, 2) + "\n");

        const settingsPath = join(value.configDir, "settings.json");
        const settings = existsSync(settingsPath)
            ? JSON.parse(readFileSync(settingsPath, "utf8")) as Settings
            : {};
        settings.hooks = settings.hooks ?? {};
        settings.hooks.PreToolUse = [
            ...(settings.hooks.PreToolUse ?? []),
            {hooks: [{command: `"${claudeRuntime}"/hosts/claude/hooks/recovery-hook`}]},
            {hooks: [{command: `"${claudeRuntime}-other"/hosts/claude/hooks/recovery-hook`}]},
        ];
        writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n");

        const result = doctorWithoutWrites(value);
        const text = output(result);

        expect(result.exitCode).toBe(1);
        expect(text).toContain("version 0.0.0.0");
        expect(text).toContain("runtime asset missing: bin");
        expect(text).toContain("runtime asset missing: assets/pretext/pretext.js");
        expect(text).toContain("runtime asset missing: package.json");
        expect(text).toContain("runtime asset missing: node_modules/playwright-core/package.json");
        expect(text).toContain("canonical skill missing: plan/SKILL.md");
        expect(text).toContain("plugin manifest is missing, stale, or declares duplicate hooks");
        expect(text).toContain("legacy flat skill registration remains: parax-plan");
        expect(text).toContain("generated artifact missing: parax-review/agents/openai.yaml");
        expect(text).toContain("exposed skill link is missing or stale: parax-plan");
        expect(text).toContain("Codex unprefixed skill registration remains: plan");
        expect(text).toContain("plugin hook missing or stale");
        expect(text).toContain("OpenAI Codex CLI hooks configured 8/9 (8 ParaX entries)");
        expect(text).toContain("settings contain 1 legacy ParaX hooks");
        expect(text).toContain("Repair: parax setup --repair");
        expect(text).toContain("UNHEALTHY");
    });

    test("withholds repair for foreign Claude entries but keeps it for an independent host", () => {
        const value = fixture("blocked-claude");
        const installed = setup(value, "both");
        expect(installed.exitCode, output(installed)).toBe(0);
        const skills = join(value.configDir, "skills");
        const flat = join(skills, "parax-plan");
        mkdirSync(flat);
        const legacy = doctorWithoutWrites(value);
        expect(legacy.exitCode).toBe(1);
        expect(legacy.stdout).toContain("foreign skill conflict: parax-plan");
        expect(legacy.stdout).not.toContain("Repair:");
        rmSync(flat, {recursive: true});
        const plugin = join(skills, "parax");
        rmSync(plugin);
        mkdirSync(plugin);
        const foreign = doctorWithoutWrites(value);
        expect(foreign.exitCode).toBe(1);
        expect(foreign.stdout).toContain("foreign plugin conflict: parax");
        expect(foreign.stdout).not.toContain("Repair:");
        rmSync(join(value.env.CODEX_HOME, "skills/parax-plan"));
        expect(doctorWithoutWrites(value).stdout).toContain("Repair: parax setup --repair");
        writeFileSync(join(value.env.CODEX_HOME, "hooks.json"), "{");
        const invalid = doctorWithoutWrites(value);
        expect(invalid.stdout).toContain("invalid Codex hooks file");
        expect(invalid.stdout).not.toContain("Repair:");
    }, 30_000);

    test.each([["package.json", "name"], [".parax-owned.json", "package"]] as const)("offers repair for the old package name in %s", (file, key) => {
        const value = fixture(`old-name-${file}`);
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        const path = join(value.home, ".parax/runtimes/claude", file);
        writeFileSync(path, JSON.stringify({...JSON.parse(readFileSync(path, "utf8")), [key]: "parax"}));
        const result = doctorWithoutWrites(value);
        expect(result.exitCode, output(result)).toBe(1);
        expect(result.stdout).toContain(file);
        expect(result.stdout).toContain("Repair: parax setup --repair");
        const repair = parax(value, "setup", "--repair", "--quiet");
        expect(repair.exitCode, output(repair)).toBe(0);
        expect(JSON.parse(readFileSync(path, "utf8"))[key]).toBe("parax-skills");
    }, 30_000);

    test("invalid installed Claude plugin hook structures are repairable", () => {
        const value = fixture("plugin-hooks");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        for (const hooks of [undefined, null, {Stop: {}}]) {
            writeFileSync(join(value.home, ".parax/runtimes/claude/claude-plugin/hooks/hooks.json"), JSON.stringify({hooks}));
            const result = doctorWithoutWrites(value);
            expect(result.exitCode).toBe(1);
            expect(result.stdout).toContain("Claude Code plugin hooks are missing or invalid");
            expect(result.stdout).toContain("Repair: parax setup --repair");
        }
    }, 30_000);

    test("a managed host with a relative configuration root blocks repair across hosts", () => {
        const value = fixture("invalid-roots");
        const installed = setup(value, "all");
        expect(installed.exitCode, output(installed)).toBe(0);
        rmSync(join(value.home, ".parax/runtimes/agy/bin/parax-upgrade.ts"));
        rmSync(join(value.home, ".parax/runtimes/claude/bin/parax-upgrade.ts"));
        for (const key of ["GEMINI_HOME", "CLAUDE_CONFIG_DIR", "CODEX_HOME", "PARAX_SKILLS_ROOT"]) {
            const result = doctorWithoutWrites({...value, env: {...value.env, [key]: "relative"}});
            expect(result.exitCode).toBe(1);
            expect(result.stdout).toContain("must be an absolute path");
            expect(result.stdout).toContain("runtime asset missing: bin/parax-upgrade.ts");
            expect(result.stdout).not.toContain("Repair:");
        }
    }, 30_000);

    test("withholds repair for newer versions in either the runtime package or marker", () => {
        const value = fixture("newer-runtime");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        const runtime = join(value.home, ".parax/runtimes/claude");
        rmSync(join(runtime, "bin"), {recursive: true});
        for (const name of [".parax-owned.json", "package.json"]) {
            const path = join(runtime, name);
            const before = readFileSync(path, "utf8");
            writeFileSync(path, JSON.stringify({...JSON.parse(before), version: "999.0.0"}));
            const newer = doctorWithoutWrites(value);
            expect(newer.exitCode).toBe(1);
            expect(newer.stdout).toContain("999.0.0");
            expect(newer.stdout).not.toContain("Repair:");
            writeFileSync(path, before);
        }
    });

    test("reports a package-only marker as unverified without offering repair", () => {
        const value = fixture("legacy-marker");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        writeFileSync(
            join(value.home, ".parax", "runtimes", "claude", ".parax-owned.json"),
            '{"package":"parax-skills"}\n',
        );

        const result = doctorWithoutWrites(value);

        expect(result.exitCode).toBe(1);
        expect(output(result)).toContain("unverified Claude Code runtime");
        expect(output(result)).not.toContain("Repair: parax setup --repair");
    });

    test("fails closed on an invalid marker instead of claiming a copied runtime is owned", () => {
        const value = fixture("invalid-marker");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        writeFileSync(
            join(value.home, ".parax", "runtimes", "claude", ".parax-owned.json"),
            "not json\n",
        );

        const result = doctorWithoutWrites(value);

        expect(result.exitCode).toBe(1);
        expect(output(result)).toContain("unverified Claude Code runtime");
        expect(output(result)).toContain("ownership marker is invalid");
        expect(output(result)).not.toContain("Repair: parax setup --repair");
    });

    test("reports remnants as partial after an owned runtime disappears", () => {
        const value = fixture("partial-claude");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        rmSync(join(value.home, ".parax", "runtimes", "claude"), {recursive: true, force: true});

        const result = doctorWithoutWrites(value);

        expect(result.exitCode).toBe(1);
        expect(output(result)).toContain("partial Claude Code installation");
        expect(output(result)).toContain("skill links remain without an owned runtime");
    });

    test.each([true, false])("reports orphaned Claude hooks with a malformed event first: %j", (badFirst) => {
        const value = fixture(`orphaned-hooks-${badFirst}`);
        const command = `"${join(value.home, ".parax/runtimes/claude")}"/hosts/claude/hooks/recovery-hook`;
        const owned = [{hooks: [{command}]}];
        const hooks = badFirst ? {PostToolUse: {}, PreToolUse: owned} : {PreToolUse: owned, PostToolUse: {}};
        writeFileSync(join(value.configDir, "settings.json"), JSON.stringify({hooks}));
        const result = doctorWithoutWrites(value);
        expect(result.exitCode, output(result)).toBe(1);
        expect(result.stdout).toContain("partial Claude Code installation");
        expect(result.stdout).toContain("owned hooks remain without an owned runtime");
        expect(result.stdout).not.toContain("Repair:");
    });

    test("withholds repair when a Claude hook event cannot be migrated", () => {
        const value = fixture("malformed-claude-hooks");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        rmSync(join(value.home, ".parax/runtimes/claude/claude-plugin/.claude-plugin/plugin.json"));
        for (const entries of [{}, [{hooks: "invalid"}], [{hooks: [null]}]]) {
            writeFileSync(join(value.configDir, "settings.json"), JSON.stringify({hooks: {PreToolUse: entries}}));
            const result = doctorWithoutWrites(value);
            expect(result.exitCode).toBe(1);
            expect(result.stdout).not.toContain("Repair:");
            expect(result.stdout).toContain("Claude settings contain invalid hooks");
            expect(result.stdout).toContain("plugin hooks 7/7");
        }
    }, 30_000);

    test("reports unreadable Claude settings for an installed Claude host", () => {
        const value = fixture("invalid-settings");
        const installed = setup(value, "claude");
        expect(installed.exitCode, output(installed)).toBe(0);
        writeFileSync(join(value.configDir, "settings.json"), "not json\n");
        rmSync(join(value.home, ".parax/runtimes/claude/claude-plugin/.claude-plugin/plugin.json"));

        const result = doctorWithoutWrites(value);

        expect(result.exitCode).toBe(1);
        expect(output(result)).toContain("Claude settings are invalid JSON");
        expect(output(result)).toContain("plugin hooks 7/7");
        expect(output(result)).toContain("Claude Code skills 29/29");
        expect(output(result)).not.toContain("Repair:");
    });

    test("ignores foreign same-prefix siblings but reports exact-name and runtime conflicts", () => {
        const sibling = fixture("foreign-sibling");
        mkdirSync(join(sibling.configDir, "skills", "parax-private"), {recursive: true});
        writeFileSync(
            join(sibling.configDir, "skills", "parax-private", "SKILL.md"),
            "---\nname: parax-private\n---\n",
        );
        const siblingResult = doctorWithoutWrites(sibling);
        expect(siblingResult.exitCode, output(siblingResult)).toBe(0);
        expect(output(siblingResult)).toContain("NOT INSTALLED");
        expect(output(siblingResult)).not.toContain("foreign skill conflict");

        const conflict = fixture("foreign-conflict");
        mkdirSync(join(conflict.configDir, "skills", "parax-plan"), {recursive: true});
        writeFileSync(
            join(conflict.configDir, "skills", "parax-plan", "SKILL.md"),
            "---\nname: parax-plan\n---\nforeign\n",
        );
        mkdirSync(join(conflict.home, ".parax", "runtimes", "claude"), {recursive: true});
        writeFileSync(join(conflict.home, ".parax", "runtimes", "claude", "foreign.txt"), "foreign\n");

        const conflictResult = doctorWithoutWrites(conflict);

        expect(conflictResult.exitCode).toBe(1);
        expect(output(conflictResult)).toContain("unverified Claude Code runtime");
        expect(output(conflictResult)).toContain("foreign skill conflict: parax-plan");
        expect(output(conflictResult)).not.toContain("Repair: parax setup --repair");
    });
});
