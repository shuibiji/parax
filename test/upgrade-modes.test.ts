/**
 * @fileoverview 验证升级保留安装模式并在修复失败时恢复持久运行时
 */
import {afterEach, describe, expect, test} from "bun:test";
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
import {delimiter, join} from "node:path";

import {writeBrowserState} from "../lib/browser/browser-state.ts";
import {isProcessAlive} from "../lib/platform/process.ts";

import {packFixture, releaseServer} from "./helpers/fixture-dirs.ts";
import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const UPGRADE = join(ROOT, "bin", "parax-upgrade.ts");
const PACKAGE = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    name: string;
    version: string;
    description: string;
};
const REMOTE_VERSION = "9.0.0";
const BROWSER_SCRIPT = `
import {appendFileSync, existsSync, readFileSync} from "node:fs";
import {join} from "node:path";
const command = process.argv[2];
if (process.env.FAKE_BROWSER_CALLS) {
    appendFileSync(process.env.FAKE_BROWSER_CALLS, JSON.stringify({
        command, args: process.argv.slice(2), cwd: process.cwd(),
        version: JSON.parse(readFileSync(join(import.meta.dir, "..", "package.json"), "utf8")).version,
        stateRoot: process.env.PARAX_STATE_ROOT,
        markerExists: existsSync(join(process.env.PARAX_STATE_ROOT, "just-upgraded-from")),
        slug: process.env.PARAX_PROJECT_SLUG ?? process.env.SLUG,
    }) + "\\n");
}
if (process.env.FAKE_BROWSER_FAILURE === command) {
    console.error("browser fixture failure");
    process.exit(7);
}
const value = command === "status"
    ? process.env.FAKE_BROWSER_STATUS ?? '{"ok":true,"running":false}'
    : process.env.FAKE_BROWSER_STOP ?? '{"ok":true,"stopped":true}';
console.log(value);
`;

type Result = {exitCode: number; stdout: string; stderr: string};

let site: ReturnType<typeof releaseServer>;
afterEach(() => site.stop());

interface Fixture {
    sandbox: string;
    env: LifecycleEnvironment;
    fakeBin: string;
    calls: string;
    runtime: string;
}

/**
 * 在隔离环境执行命令
 * @param fx 生命周期夹具
 * @param command 命令及参数
 * @param cwd 工作目录
 */
function run(fx: Fixture, command: string[], cwd = fx.sandbox): Result {
    const child = Bun.spawnSync(command, {
        cwd,
        env: {
            ...fx.env,
            PATH: `${fx.fakeBin}${delimiter}${process.env.PATH ?? ""}`,
        },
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
 * 创建只写入临时根目录的升级夹具
 * @param prefix 临时目录前缀
 */
function fixture(prefix: string): Fixture {
    const sandbox = mkdtempSync(join(tmpdir(), prefix));
    const env = lifecycleEnvironment(sandbox);
    const fakeBin = join(sandbox, "fake-bin");
    const requests = join(sandbox, "requests");
    site = releaseServer(sandbox);
    const runtime = join(env.HOME, ".parax", "runtimes", "claude");
    mkdirSync(fakeBin, {recursive: true});
    mkdirSync(runtime, {recursive: true});
    return {sandbox, env, fakeBin, calls: requests, runtime};
}

/**
 * 写入可被生产所有权检查识别的旧运行时
 * @param fx 生命周期夹具
 * @param installation 安装来源记录
 * @param version 旧运行时的版本
 */
function writeOldRuntime(fx: Fixture, installation: Record<string, string>, version = PACKAGE.version): void {
    writeFileSync(join(fx.runtime, "package.json"), JSON.stringify({
        name: PACKAGE.name,
        version,
        description: PACKAGE.description,
    }, null, 2));
    writeFileSync(join(fx.runtime, ".parax-owned.json"), JSON.stringify({
        package: PACKAGE.name,
        version,
        host: "claude",
        installation,
    }, null, 2));
    writeFileSync(join(fx.runtime, "runtime-sentinel"), "old\n");
}

/**
 * 写入模拟新包的 repair 入口
 * @param path 脚本路径
 * @param fail 是否在改写后失败
 * @param browserScript 新运行时的浏览器入口
 */
function writeRepair(path: string, fail = false, browserScript = BROWSER_SCRIPT): void {
    writeFileSync(path, `
import {mkdirSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {isOwnedRuntimeRoot} from ${JSON.stringify(join(ROOT, "lib/platform/host-install.ts"))};
const codex = join(process.env.HOME, ".parax", "runtimes", "codex");
const legacy = join(process.env.HOME, ".codex", "skills", "parax");
const roots = [join(process.env.HOME, ".parax", "runtimes", "claude"), codex]
    .filter((root) => isOwnedRuntimeRoot(root) || (root === codex && isOwnedRuntimeRoot(legacy)));
for (const runtime of roots) {
    mkdirSync(runtime, {recursive: true});
    const host = runtime === codex ? "codex" : "claude";
    const version = process.env.FAKE_REPAIR_CASE === "old-version" ? ${JSON.stringify(PACKAGE.version)} : (await Bun.file(join(import.meta.dir, "package.json")).json()).version;
    writeFileSync(join(runtime, "package.json"), JSON.stringify({
        name: process.env.FAKE_REPAIR_CASE === "wrong-package" ? "another-package" : ${JSON.stringify(PACKAGE.name)},
        version,
    }));
    writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
        package: ${JSON.stringify(PACKAGE.name)}, version, host,
        installation: {method: process.env.PARAX_INSTALL_METHOD, baseUrl: process.env.FAKE_REPAIR_CASE === "wrong-mode" ? "https://other.test" : process.env.PARAX_INSTALL_SOURCE},
    }));
    mkdirSync(join(runtime, "bin"), {recursive: true});
    writeFileSync(join(runtime, "bin", "parax-browser.ts"), ${JSON.stringify(browserScript)});
    writeFileSync(join(runtime, "runtime-sentinel"), "new\\n");
}
if (isOwnedRuntimeRoot(legacy) && process.env.FAKE_REPAIR_CASE !== "retained-legacy") {
    rmSync(legacy, {recursive: true});
}
writeFileSync(join(process.env.TMPDIR, "REPAIR_APPLIED"), "applied");
if (process.env.FAKE_REPAIR_WARNING) {
    console.warn(process.env.FAKE_REPAIR_WARNING);
}
${fail ? "process.exit(73);" : ""}
`);
}

/**
 * 写入模拟 Git 源码安装的 repair 入口
 * @param path 脚本路径
 * @param fail 是否在改写后失败
 */
function writeGitRepair(path: string, fail = false): void {
    writeFileSync(path, `
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {join} from "node:path";
const source = import.meta.dir;
if (process.env.PARAX_INSTALL_METHOD !== "git" || process.env.PARAX_INSTALL_SOURCE !== source || process.argv.slice(2).join(" ") !== "--repair --quiet") {
    throw new Error("unexpected Git repair invocation");
}
const manifest = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
const runtime = join(process.env.HOME, ".parax", "runtimes", "claude");
mkdirSync(runtime, {recursive: true});
writeFileSync(join(runtime, "package.json"), JSON.stringify(manifest));
writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
    package: manifest.name,
    version: manifest.version,
    host: "claude",
    installation: {method: "git", source},
}));
writeFileSync(join(runtime, "runtime-sentinel"), "new\\n");
mkdirSync(join(runtime, "bin"), {recursive: true});
writeFileSync(join(runtime, "bin", "parax-browser.ts"), ${JSON.stringify(BROWSER_SCRIPT)});
${fail ? "process.exit(73);" : ""}
`);
}

/**
 * 准备目标版本的本地缓存和发布信息
 * @param fx 生命周期夹具
 * @param failRepair 是否让新包修复失败
 */
function prepareRelease(fx: Fixture, failRepair = false): void {
    writeFileSync(join(fx.sandbox, "VERSION"), REMOTE_VERSION);
    const packageRoot = join(fx.env.HOME, ".parax", "install", "releases", REMOTE_VERSION);
    const repair = join(packageRoot, "setup.ts");
    mkdirSync(packageRoot, {recursive: true});
    writeFileSync(join(packageRoot, "package.json"), JSON.stringify({
        name: PACKAGE.name,
        version: REMOTE_VERSION,
        description: PACKAGE.description,
    }));
    writeRepair(repair, failRepair);

}

/**
 * 读取模拟命令调用记录
 * @param fx 生命周期夹具
 */
function calls(fx: Fixture): string[] {
    if (!existsSync(fx.calls)) {
        return [];
    }
    return readFileSync(fx.calls, "utf8").trim().split("\n")
        .filter(Boolean);
}

/**
 * 在临时仓库执行 Git 命令
 * @param fx 生命周期夹具
 * @param cwd 仓库目录
 * @param args Git 参数
 */
function git(fx: Fixture, cwd: string, ...args: string[]): string {
    const result = run(fx, [
        "git",
        "-c", "user.name=parax test",
        "-c", "user.email=parax@test.invalid",
        ...args,
    ], cwd);
    if (result.exitCode !== 0) {
        throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
    }
    return result.stdout.trim();
}

/**
 * 创建带有一个待快进提交的本地 Git 安装源
 * @param fx 生命周期夹具
 * @param failRepair 是否让更新后的修复入口失败
 */
function gitSource(fx: Fixture, failRepair = false): {source: string; oldHead: string; newHead: string} {
    const remote = join(fx.sandbox, "remote.git");
    const seed = join(fx.sandbox, "seed");
    const source = join(fx.sandbox, "source");
    mkdirSync(seed, {recursive: true});
    expect(run(fx, ["git", "init", "--bare", "--initial-branch=main", remote]).exitCode).toBe(0);
    expect(run(fx, ["git", "init", "--initial-branch=main", seed]).exitCode).toBe(0);

    writeFileSync(join(seed, "package.json"), JSON.stringify({
        name: PACKAGE.name,
        version: PACKAGE.version,
        description: PACKAGE.description,
    }));
    writeGitRepair(join(seed, "setup.ts"));
    git(fx, seed, "add", "package.json", "setup.ts");
    git(fx, seed, "commit", "-m", "old release");
    git(fx, seed, "remote", "add", "origin", remote);
    git(fx, seed, "push", "-u", "origin", "main");
    expect(run(fx, ["git", "clone", "--quiet", remote, source]).exitCode).toBe(0);
    const oldHead = git(fx, source, "rev-parse", "HEAD");

    writeFileSync(join(seed, "package.json"), JSON.stringify({
        name: PACKAGE.name,
        version: REMOTE_VERSION,
        description: PACKAGE.description,
    }));
    writeGitRepair(join(seed, "setup.ts"), failRepair);
    git(fx, seed, "add", "package.json", "setup.ts");
    git(fx, seed, "commit", "-m", "new release");
    git(fx, seed, "push", "origin", "main");
    const newHead = git(fx, seed, "rev-parse", "HEAD");
    return {source, oldHead, newHead};
}

/**
 * 增加另一个受管宿主并设置其实际版本
 * @param fx 升级夹具
 * @param version 第二个宿主的版本
 * @param legacy 是否写入旧版安装目录
 */
function secondRuntime(fx: Fixture, version: string, legacy = false): string {
    const root = legacy ? join(fx.env.HOME, ".codex", "skills", "parax") : join(fx.env.HOME, ".parax", "runtimes", "codex");
    mkdirSync(root, {recursive: true});
    const marker = JSON.parse(readFileSync(join(fx.runtime, ".parax-owned.json"), "utf8"));
    writeFileSync(join(root, "package.json"), JSON.stringify({name: PACKAGE.name, version}));
    writeFileSync(join(root, ".parax-owned.json"), JSON.stringify({...marker, host: "codex", version}));
    writeFileSync(join(root, "runtime-sentinel"), "old\n");
    return root;
}

/**
 * 列出本次升级保留的备份
 * @param fx 升级夹具
 */
function backups(fx: Fixture): string[] {
    return [join(fx.env.HOME, ".parax", "runtimes"), join(fx.env.HOME, ".codex", "skills")].flatMap((parent) =>
        existsSync(parent) ? readdirSync(parent).filter((name) => name.includes(".parax-upgrade-backup-")).map((name) => join(parent, name)) : []);
}

/**
 * 在子进程中模拟指定文件操作失败
 * @param fx 升级夹具
 * @param operation 文件操作
 * @param condition 只匹配夹具路径的条件
 */
function failFilesystem(fx: Fixture, operation: "cpSync" | "rmSync" | "renameSync", condition: string): string[] {
    const preload = join(fx.sandbox, "failure-preload.ts");
    writeFileSync(preload, `
import {mock} from "bun:test";
import * as fs from "node:fs";
import {sep} from "node:path";
const original = {...fs};
mock.module("node:fs", () => ({...original,
    ${operation}: (...args) => {
        if (${condition}) {
            original.writeFileSync(${JSON.stringify(join(fx.sandbox, "FAULT_APPLIED"))}, "applied");
            throw new Error("fixture filesystem failure");
        }
        return original.${operation}(...args);
    },
}));
`);
    return [process.execPath, "--preload", preload, UPGRADE];
}

/**
 * 让升级子进程输出终端用户看到的结果
 * @param fx 升级夹具
 */
function ttyPreload(fx: Fixture): string {
    const tty = join(fx.sandbox, "tty.ts");
    writeFileSync(tty, `for (const stream of [process.stdin, process.stdout]) {
    Object.defineProperty(stream, "isTTY", {value: true});
}`);
    return tty;
}

describe("installation-mode preserving upgrade", () => {
    test.each(["missing", "foreign", "wrong version", "wrong case"])("rejects a %s manifest before downloading the release", kind => {
        const fx = fixture("pu-conflict-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            const target = join(fx.env.HOME, ".parax/install/releases", REMOTE_VERSION);
            mkdirSync(target, {recursive: true});
            writeFileSync(join(target, "private"), "keep");
            if (kind === "wrong case") {
                writeFileSync(join(target, "package.json"), JSON.stringify({Name: PACKAGE.name, Version: REMOTE_VERSION}));
            } else if (kind !== "missing") {
                writeFileSync(join(target, "package.json"), JSON.stringify(kind === "foreign"
                    ? {name: "other", version: REMOTE_VERSION} : PACKAGE));
            }
            const installer = process.platform === "win32"
                ? ["powershell.exe", "-File", join(ROOT, "install.ps1"), "-TargetHost", "claude", "-Version", REMOTE_VERSION]
                : ["sh", join(ROOT, "install.sh"), "--host", "claude", "--version", REMOTE_VERSION];
            fx.env.USERPROFILE = fx.env.HOME;
            fx.env.LOCALAPPDATA = join(fx.env.HOME, "Local");
            fx.env.PARAX_RELEASE_BASE_URL = site.baseUrl;
            for (const command of [[process.execPath, UPGRADE, "--version", REMOTE_VERSION], installer]) {
                const result = run(fx, command);
                expect(result.exitCode).toBe(1);
                expect(result.stderr).toContain("Release conflict");
                expect(calls(fx)).toEqual([]);
                expect(readFileSync(join(target, "private"), "utf8")).toBe("keep");
            }
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("downloads the verified archive for an absent cache", () => {
        const fx = fixture("parax-upgrade-release-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx);
            const cached = join(fx.env.HOME, ".parax/install/releases", REMOTE_VERSION);
            const archive = `parax-${REMOTE_VERSION}.tar.gz`;
            expect(run(fx, ["tar", "-czf", join(fx.sandbox, archive), "-C", cached, "."]).exitCode).toBe(0);
            rmSync(cached, {recursive: true});
            for (const file of ["last-update-check", "update-snoozed"]) {
                writeFileSync(join(fx.env.PARAX_STATE_ROOT, file), "old");
            }
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`PARAX_UPGRADE_OK release ${PACKAGE.version} ${REMOTE_VERSION}`);
            expect(calls(fx)).toEqual(["/latest/download/VERSION", `/download/v${REMOTE_VERSION}/${archive}`]);
            expect(existsSync(join(cached, "package.json"))).toBe(true);
            expect(readFileSync(join(fx.env.PARAX_STATE_ROOT, "just-upgraded-from"), "utf8")).toBe(`${PACKAGE.version}\n`);
            expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "last-update-check"))).toBe(false);
            expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "update-snoozed"))).toBe(false);
            expect(readFileSync(join(fx.env.HOME, ".parax/install/current-version"), "utf8")).toBe(`${REMOTE_VERSION}\n`);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("rejects a relative upgrade state root without changing the working directory", () => {
        const fx = fixture("pu-relative-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx);
            fx.env.PARAX_STATE_ROOT = "relative";
            const result = run(fx, [process.execPath, UPGRADE, "--version", REMOTE_VERSION]);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain("ParaX state root must be absolute");
            expect(existsSync(join(fx.sandbox, "relative"))).toBe(false);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    if (process.platform === "linux") {
        test("a Windows Codex shim cannot remove the legacy marketplace during upgrade", () => {
            const fx = fixture("pu-wsl-");
            try {
                writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
                prepareRelease(fx);
                const legacy = secondRuntime(fx, "0.9.0", true);
                mkdirSync(join(legacy, "codex-marketplace"));
                writeFileSync(join(fx.fakeBin, "wslpath"), "#!/bin/sh\nprintf '%s\\n' 'C:\\commands'\n", {mode: 0o755});
                symlinkSync(process.execPath, join(fx.fakeBin, "codex"));
                const result = Bun.spawnSync([process.execPath, UPGRADE, "--version", REMOTE_VERSION], {
                    cwd: fx.sandbox, env: {...fx.env, PATH: fx.fakeBin},
                });
                expect(result.exitCode).toBe(1);
                expect(result.stderr.toString()).toContain("Install Codex CLI before upgrading");
                expect(existsSync(join(legacy, "codex-marketplace"))).toBe(true);
            } finally {
                rmSync(fx.sandbox, {recursive: true, force: true});
            }
        });
    }

    test("a whitespace state root reaches the real Claude repair and home upgrade notice", () => {
        const fx = fixture("pu-real-repair-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl}, "0.9.0");
            packFixture(fx.sandbox, fx.env);
            fx.env.PARAX_STATE_ROOT = "   ";
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`PARAX_UPGRADE_OK release 0.9.0 ${PACKAGE.version}`);
            expect(existsSync(join(fx.runtime, "claude-plugin/skills/plan/SKILL.md"))).toBe(true);
            expect(readFileSync(join(fx.env.HOME, ".parax/just-upgraded-from"), "utf8")).toBe("0.9.0\n");
            expect(existsSync(join(fx.sandbox, "   "))).toBe(false);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    }, 30_000);

    test.each([["", false], ["   ", false], ["   ", true]] as const)("blank state root %j uses home for upgrade notices (force: %s)", (blank, force) => {
        const fx = fixture("pu-state-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx);
            fx.env.PARAX_STATE_ROOT = blank;
            fx.env.FAKE_BROWSER_CALLS = join(fx.sandbox, "browser.jsonl");
            fx.env.FAKE_BROWSER_STATUS = JSON.stringify({ok: true, running: true, runtimeVersion: PACKAGE.version, active: false, stopping: false});
            const root = join(fx.env.HOME, ".parax");
            writeFileSync(join(root, "last-update-check"), "old");
            writeFileSync(join(fx.sandbox, "last-update-check"), "keep");
            const result = run(fx, [process.execPath, UPGRADE, "--version", REMOTE_VERSION]);
            expect(result.exitCode, result.stderr).toBe(0);
            const events = readFileSync(fx.env.FAKE_BROWSER_CALLS, "utf8").trim().split("\n").map(line => JSON.parse(line));
            expect(events.map(event => [event.command, event.stateRoot])).toEqual([["status", root], ["stop", root]]);
            expect(existsSync(join(fx.sandbox, blank, "just-upgraded-from"))).toBe(false);
            expect(readFileSync(join(fx.sandbox, "last-update-check"), "utf8")).toBe("keep");
            expect(readFileSync(join(root, "just-upgraded-from"), "utf8")).toBe(`${PACKAGE.version}\n`);
            expect(existsSync(join(root, "last-update-check"))).toBe(false);

            fx.env.PARAX_RELEASE_BASE_URL = site.baseUrl;
            const check = run(fx, [process.execPath, join(ROOT, "bin", "parax-upgrade-check.ts"), ...(force ? ["--force"] : [])]);
            expect(check.exitCode, check.stderr).toBe(0);
            expect(check.stdout).toContain(`JUST_UPGRADED ${PACKAGE.version} ${PACKAGE.version}\n`);
            expect(existsSync(join(root, "just-upgraded-from"))).toBe(false);
            expect(existsSync(join(root, "last-update-check"))).toBe(true);
            expect(readFileSync(join(fx.sandbox, "last-update-check"), "utf8")).toBe("keep");
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("a release source switch persists the mirror used by Repair and subsequent upgrades", () => {
        const fx = fixture("pu-mirror-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx);
            fx.env.FAKE_REPAIR_WARNING = "Codex model fallback";
            const mirror = site.baseUrl + "/mirror";
            const result = run(fx, [process.execPath, UPGRADE, "--base-url", mirror]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stderr).toContain("Codex model fallback");
            expect(JSON.parse(readFileSync(join(fx.runtime, ".parax-owned.json"), "utf8")).installation).toEqual({method: "release", baseUrl: mirror});
            expect(run(fx, [process.execPath, UPGRADE]).stdout).toBe(`PARAX_ALREADY_CURRENT ${REMOTE_VERSION} ${REMOTE_VERSION}\n`);
            expect(calls(fx)).toEqual(["/mirror/latest/download/VERSION", "/mirror/latest/download/VERSION"]);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("an invalid release URL is rejected before checking the release", () => {
        const fx = fixture("pu-bad-url-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            const result = run(fx, [process.execPath, UPGRADE, "--base-url", "invalid"]);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain("invalid release base URL: invalid");
            expect(calls(fx)).toEqual([]);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("Git rejects a release base without fetching or changing the source or runtime", () => {
        const fx = fixture("pu-git-url-");
        try {
            const {source, oldHead} = gitSource(fx);
            writeOldRuntime(fx, {method: "git", source});
            const result = run(fx, [process.execPath, UPGRADE, "--base-url", site.baseUrl]);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain("--base-url is for release installs only");
            expect(existsSync(join(source, ".git/FETCH_HEAD"))).toBe(false);
            expect(git(fx, source, "rev-parse", "HEAD")).toBe(oldHead);
            expect(git(fx, source, "status", "--porcelain")).toBe("");
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
            expect(calls(fx)).toEqual([]);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test.each(["10.0.0", REMOTE_VERSION])("offline explicit repair uses the previous pointer %s for notices", old => {
        const fx = fixture("parax-switch-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx);
            const pointer = join(fx.env.HOME, ".parax/install/current-version");
            writeFileSync(pointer, old + "\n");
            const files = ["just-upgraded-from", "last-update-check", "update-snoozed"].map(name => join(fx.env.PARAX_STATE_ROOT, name));
            for (const file of files) {
                writeFileSync(file, "prior");
            }
            const result = run(fx, [process.execPath, UPGRADE, "--version", REMOTE_VERSION]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`PARAX_UPGRADE_OK release ${old} ${REMOTE_VERSION}`);
            expect(calls(fx)).toEqual([]);
            for (const file of files) {
                if (old === REMOTE_VERSION) {
                    expect(readFileSync(file, "utf8")).toBe("prior");
                } else {
                    expect(existsSync(file)).toBe(false);
                }
            }
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test.each([["10.0.0", "downgraded from 10.0.0 to 9.0.0"], [REMOTE_VERSION, "repaired at 9.0.0"]])("terminal reports the switch from %s", (old, outcome) => {
        const fx = fixture("parax-upgrade-tty-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx);
            writeFileSync(join(fx.env.HOME, ".parax/install/current-version"), old + "\n");
            const result = run(fx, [process.execPath, "--preload", ttyPreload(fx), UPGRADE, "--version", REMOTE_VERSION]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`ParaX ${outcome} using release`);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("terminal no-op reports the installed version and lower verified target", () => {
        const fx = fixture("parax-current-tty-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            writeFileSync(join(fx.sandbox, "VERSION"), "0.9.0\n");
            const result = run(fx, [process.execPath, "--preload", ttyPreload(fx), UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`ParaX ${PACKAGE.version} is already current (verified target: 0.9.0)`);
            expect(calls(fx)).toEqual(["/latest/download/VERSION"]);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("restores the old durable runtime when package repair fails", () => {
        const fx = fixture("parax-upgrade-restore-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx, true);
            const pointer = join(fx.env.HOME, ".parax/install/current-version");
            writeFileSync(pointer, PACKAGE.version + "\n");
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(readFileSync(pointer, "ascii")).toBe(PACKAGE.version + "\n");
            expect(result.exitCode).not.toBe(0);
            expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
            expect(JSON.parse(readFileSync(join(fx.runtime, "package.json"), "utf8")).version)
                .toBe(PACKAGE.version);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test.each([false, true])("fast-forwards the configured upstream with remapped tracking ref: %s", (remap) => {
        const fx = fixture("parax-upgrade-git-");
        try {
            const source = gitSource(fx);
            if (remap) {
                git(fx, source.source, "config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/release");
                git(fx, source.source, "update-ref", "refs/remotes/origin/release", source.oldHead);
            }
            writeOldRuntime(fx, {method: "git", source: source.source});
            expect(run(fx, [process.execPath, UPGRADE, "--version", REMOTE_VERSION]).stderr).toContain("git checkout <tag> && bun setup.ts --allow-downgrade");
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
            expect(git(fx, source.source, "rev-parse", "HEAD")).toBe(source.newHead);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("new\n");
            expect(calls(fx)).toEqual([]);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("restores the old durable runtime when Git repair fails after a fast-forward", () => {
        const fx = fixture("parax-upgrade-git-restore-");
        try {
            const source = gitSource(fx, true);
            writeOldRuntime(fx, {method: "git", source: source.source});
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
            expect(git(fx, source.source, "rev-parse", "HEAD")).toBe(source.newHead);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
            expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "just-upgraded-from"))).toBe(false);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("refuses a non-fast-forward Git update without changing source or Runtime", () => {
        const fx = fixture("parax-upgrade-git-diverged-");
        try {
            const source = gitSource(fx);
            writeOldRuntime(fx, {method: "git", source: source.source});
            writeFileSync(join(source.source, "local-commit.txt"), "local\n");
            git(fx, source.source, "add", "local-commit.txt");
            git(fx, source.source, "commit", "-m", "local commit");
            const localHead = git(fx, source.source, "rev-parse", "HEAD");
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr).toContain("fast-forward");
            expect(git(fx, source.source, "rev-parse", "HEAD")).toBe(localHead);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("repairs a stale runtime when the Git source already equals its upstream", () => {
        const fx = fixture("parax-upgrade-current-source-");
        try {
            const source = gitSource(fx);
            git(fx, source.source, "pull", "--ff-only");
            writeOldRuntime(fx, {method: "git", source: source.source});
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`PARAX_UPGRADE_OK git ${PACKAGE.version} ${REMOTE_VERSION}`);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("new\n");
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("a Git target with no higher version is a source-specific no-op", () => {
        const fx = fixture("parax-upgrade-git-same-version-");
        try {
            const source = gitSource(fx);
            writeOldRuntime(fx, {method: "git", source: source.source});
            writeFileSync(join(fx.runtime, "package.json"), JSON.stringify({name: PACKAGE.name, version: REMOTE_VERSION}));
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`PARAX_ALREADY_CURRENT ${REMOTE_VERSION} ${REMOTE_VERSION}`);
            expect(git(fx, source.source, "rev-parse", "HEAD")).toBe(source.oldHead);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("repairs unequal host versions from the recorded release", () => {
        const fx = fixture("parax-upgrade-mixed-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            const second = secondRuntime(fx, "2.0.0");
            prepareRelease(fx);
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            for (const root of [fx.runtime, second]) {
                expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version).toBe(REMOTE_VERSION);
            }
            expect(readFileSync(join(fx.env.PARAX_STATE_ROOT, "just-upgraded-from"), "utf8")).toBe(`${PACKAGE.version}\n`);
            expect(backups(fx)).toEqual([]);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test.each(["legacy-only", "claude-and-legacy", "current-and-legacy"] as const)("upgrades %s Codex directories from release", (layout) => {
        const fx = fixture("pu-legacy-upgrade-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            const legacy = secondRuntime(fx, "0.9.0", true);
            const current = join(fx.env.HOME, ".parax", "runtimes", "codex");
            if (layout === "current-and-legacy") {
                secondRuntime(fx, PACKAGE.version);
            }
            if (layout !== "claude-and-legacy") {
                rmSync(fx.runtime, {recursive: true});
            }
            prepareRelease(fx);
            fx.env.FAKE_BROWSER_CALLS = join(fx.sandbox, "browser.jsonl");
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`PARAX_UPGRADE_OK release 0.9.0 ${REMOTE_VERSION}`);
            expect(existsSync(legacy)).toBe(false);
            expect(JSON.parse(readFileSync(join(current, "package.json"), "utf8")).version).toBe(REMOTE_VERSION);
            expect(JSON.parse(readFileSync(join(current, ".parax-owned.json"), "utf8")).installation).toEqual({method: "release", baseUrl: site.baseUrl});
            expect(readFileSync(join(fx.env.PARAX_STATE_ROOT, "just-upgraded-from"), "utf8")).toBe("0.9.0\n");
            expect(JSON.parse(readFileSync(fx.env.FAKE_BROWSER_CALLS, "utf8").trim()).version).toBe(REMOTE_VERSION);
            expect(backups(fx)).toEqual([]);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("leaves an unowned legacy Codex directory alone while upgrading the current host", () => {
        const fx = fixture("pu-unowned-legacy-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            const legacy = join(fx.env.HOME, ".codex", "skills", "parax");
            mkdirSync(legacy, {recursive: true});
            writeFileSync(join(legacy, "keep.txt"), "unowned\n");
            prepareRelease(fx);
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain("PARAX_UPGRADE_OK");
            expect(readFileSync(join(legacy, "keep.txt"), "utf8")).toBe("unowned\n");
            expect(existsSync(join(fx.env.HOME, ".parax", "runtimes", "codex"))).toBe(false);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test.each(["claude", "codex"])("refuses conflicting legacy Codex and current %s sources before updating", (host) => {
        const fx = fixture("pu-legacy-conflict-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            const legacy = secondRuntime(fx, PACKAGE.version, true);
            if (host === "codex") {
                secondRuntime(fx, PACKAGE.version);
                rmSync(fx.runtime, {recursive: true});
            }
            const path = join(legacy, ".parax-owned.json");
            const marker = JSON.parse(readFileSync(path, "utf8"));
            writeFileSync(path, JSON.stringify({...marker, installation: {method: "release", baseUrl: "https://other.test"}}));
            prepareRelease(fx);
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr).toContain("owned host installations disagree");
            expect(calls(fx)).toEqual([]);
            expect(readFileSync(join(legacy, "runtime-sentinel"), "utf8")).toBe("old\n");
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test.each([
        ["legacy-only", "repair-failed"],
        ["claude-and-legacy", "repair-failed"],
        ["current-and-legacy", "repair-failed"],
        ["legacy-only", "old-version"],
        ["legacy-only", "retained-legacy"],
    ] as const)("restores %s directories after %s", (layout, failure) => {
        const fx = fixture("pu-legacy-restore-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            const legacy = secondRuntime(fx, "0.9.0", true);
            const current = join(fx.env.HOME, ".parax", "runtimes", "codex");
            if (layout === "current-and-legacy") {
                secondRuntime(fx, PACKAGE.version);
            }
            if (layout !== "claude-and-legacy") {
                rmSync(fx.runtime, {recursive: true});
            }
            prepareRelease(fx, failure === "repair-failed");
            fx.env.FAKE_REPAIR_CASE = failure;
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(existsSync(join(fx.env.TMPDIR, "REPAIR_APPLIED"))).toBe(true);
            expect(result.exitCode).not.toBe(0);
            expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
            expect(result.stderr).toContain("only Runtime");
            expect(readFileSync(join(legacy, "runtime-sentinel"), "utf8")).toBe("old\n");
            expect(JSON.parse(readFileSync(join(legacy, "package.json"), "utf8")).version).toBe("0.9.0");
            expect(existsSync(current)).toBe(layout === "current-and-legacy");
            if (layout === "current-and-legacy") {
                expect(readFileSync(join(current, "runtime-sentinel"), "utf8")).toBe("old\n");
            }
            if (layout === "claude-and-legacy") {
                expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
            }
            expect(backups(fx)).toEqual([]);

            if (failure === "retained-legacy") {
                // 重试时旧市场仍需注销，缺少 CLI 应在再次修复前停下
                mkdirSync(join(legacy, "codex-marketplace"));
                const retry = Bun.spawnSync([process.execPath, UPGRADE, "--version", REMOTE_VERSION], {
                    cwd: fx.sandbox,
                    env: {...fx.env, PATH: fx.fakeBin, TMPDIR: fx.sandbox},
                });
                expect(retry.exitCode).toBe(1);
                expect(retry.stderr.toString()).toContain("Install Codex CLI before upgrading");
                expect(existsSync(join(fx.sandbox, "REPAIR_APPLIED"))).toBe(false);
                expect(existsSync(join(legacy, "codex-marketplace"))).toBe(true);
                expect(existsSync(current)).toBe(false);
            }
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("does not downgrade a newer host while repairing an older host", () => {
        const fx = fixture("parax-upgrade-no-downgrade-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            const second = secondRuntime(fx, "10.0.0");
            prepareRelease(fx);
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr).toContain("downgrade");
            expect(calls(fx)).toEqual(["/latest/download/VERSION"]);
            expect(JSON.parse(readFileSync(join(second, "package.json"), "utf8")).version).toBe("10.0.0");
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test.each(["wrong-package", "old-version", "wrong-mode"])("restores the runtime when repair returns zero with %s", (failure) => {
        const fx = fixture("parax-upgrade-verify-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx);
            fx.env.FAKE_REPAIR_CASE = failure;
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
            expect(result.stderr).toContain("only Runtime");
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("backup failure occurs before any installation starts", () => {
        const fx = fixture("parax-upgrade-backup-failure-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            secondRuntime(fx, PACKAGE.version);
            prepareRelease(fx);
            const result = run(fx, failFilesystem(fx, "cpSync", 'String(args[0]).endsWith(sep + "runtimes" + sep + "codex")'));
            expect(existsSync(join(fx.sandbox, "FAULT_APPLIED"))).toBe(true);
            expect(result.exitCode).not.toBe(0);
            expect(existsSync(join(fx.env.TMPDIR, "REPAIR_APPLIED"))).toBe(false);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("failed restore reports the retained backup rather than claiming recovery", () => {
        const fx = fixture("parax-upgrade-restore-failure-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx, true);
            const result = run(fx, failFilesystem(fx, "renameSync", 'String(args[0]).includes(".parax-upgrade-backup-")'));
            expect(existsSync(join(fx.sandbox, "FAULT_APPLIED"))).toBe(true);
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr).toContain("runtime restore failed");
            expect(result.stderr).toContain("package/source changes and other host registrations were not rolled back");
            expect(result.stderr).toContain(backups(fx)[0]!);
            expect(readFileSync(join(backups(fx)[0]!, "runtime-sentinel"), "utf8")).toBe("old\n");
            expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("notification failure warns and finishes the verified installation", () => {
        const fx = fixture("parax-upgrade-notification-failure-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx);
            mkdirSync(join(fx.env.PARAX_STATE_ROOT, "just-upgraded-from"));
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stderr).toContain(`installed v${REMOTE_VERSION}`);
            expect(result.stdout).toContain(`PARAX_UPGRADE_OK release ${PACKAGE.version} ${REMOTE_VERSION}`);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("new\n");
            expect(backups(fx)).toEqual([]);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("cleanup failure after one removed backup never rolls back verified runtimes", () => {
        const fx = fixture("parax-upgrade-cleanup-failure-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            const second = secondRuntime(fx, PACKAGE.version);
            prepareRelease(fx);
            const result = run(fx, failFilesystem(fx, "rmSync", 'String(args[0]).includes(sep + "runtimes" + sep + ".codex.parax-upgrade-backup-")'));
            expect(existsSync(join(fx.sandbox, "FAULT_APPLIED"))).toBe(true);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain("PARAX_UPGRADE_OK");
            for (const root of [fx.runtime, second]) {
                expect(readFileSync(join(root, "runtime-sentinel"), "utf8")).toBe("new\n");
            }
            expect(backups(fx)).toHaveLength(1);
            expect(result.stderr).toContain(backups(fx)[0]!);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test.each([
        [{ok: true, running: false}, false, ""],
        [{ok: true, running: true, runtimeVersion: REMOTE_VERSION, active: false, stopping: false}, false, ""],
        [{ok: true, running: true, runtimeVersion: "10.0.0", active: false, stopping: false}, true, ""],
        [{ok: true, running: false, staleRecovered: true}, false, "registration was cleared"],
        [{ok: true, running: true, runtimeVersion: PACKAGE.version, active: false, stopping: false}, true, ""],
        [{ok: true, running: true, runtimeVersion: PACKAGE.version, active: true, stopping: false}, false, "after the current work finishes"],
        [{ok: true, running: true, runtimeVersion: PACKAGE.version, active: false, stopping: true}, false, "stopping"],
        [{ok: true, running: true}, false, "unknown"],
    ] as const)("handles the public browser status %j", (status, shouldStop, warning) => {
        const fx = fixture("parax upgrade browser ' ");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx);
            fx.env.FAKE_BROWSER_STATUS = JSON.stringify(status);
            fx.env.FAKE_BROWSER_CALLS = join(fx.sandbox, "browser.jsonl");
            fx.env.PARAX_PROJECT_SLUG = "current-project";
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(existsSync(fx.env.FAKE_BROWSER_CALLS)).toBe(true);
            const events = readFileSync(fx.env.FAKE_BROWSER_CALLS, "utf8").trim().split("\n").map((line) => JSON.parse(line));
            expect(events.map((event) => event.args)).toEqual(shouldStop ? [["status"], ["stop"]] : [["status"]]);
            for (const event of events) {
                expect(event).toMatchObject({cwd: fx.sandbox, version: REMOTE_VERSION, markerExists: false, slug: "current-project"});
            }
            if (warning) {
                expect(result.stderr).toContain(warning);
            }
            if ("staleRecovered" in status) {
                expect(result.stderr).not.toContain("after the current work finishes");
            }
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test.each(["status", "stop", "invalid-status", "unconfirmed-stop"])("browser %s failure warns without reverting the installation", (failure) => {
        const fx = fixture("parax-upgrade-browser-failure-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx);
            fx.env.FAKE_BROWSER_STATUS = failure === "invalid-status" ? "null" : JSON.stringify({
                ok: true, running: true, runtimeVersion: PACKAGE.version, active: false, stopping: false,
            });
            fx.env.FAKE_BROWSER_FAILURE = failure;
            if (failure === "unconfirmed-stop") {
                fx.env.FAKE_BROWSER_STOP = '{"ok":true,"running":false,"staleRecovered":true}';
            }
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain("PARAX_UPGRADE_OK");
            expect(result.stderr).toContain("browser");
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("new\n");
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("a Git source without an upstream leaves source and Runtime unchanged", () => {
        const fx = fixture("pu-no-upstream-");
        try {
            const source = gitSource(fx);
            git(fx, source.source, "branch", "--unset-upstream");
            writeOldRuntime(fx, {method: "git", source: source.source});
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr).toContain("Git upstream lookup failed");
            expect(git(fx, source.source, "rev-parse", "HEAD")).toBe(source.oldHead);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("notification cache cleanup failure warns and completes backup cleanup", () => {
        const fx = fixture("pu-notice-cache-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx);
            mkdirSync(join(fx.env.PARAX_STATE_ROOT, "last-update-check"));
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain("PARAX_UPGRADE_OK");
            expect(result.stderr).toContain("notification state is incomplete");
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("new\n");
            expect(backups(fx)).toEqual([]);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("refuses dirty Git work without moving HEAD or changing the old runtime", () => {
        const fx = fixture("parax-upgrade-git-dirty-");
        try {
            const source = gitSource(fx);
            writeOldRuntime(fx, {method: "git", source: source.source});
            writeFileSync(join(source.source, "local-note.txt"), "keep\n");
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr).toContain("dirty");
            expect(git(fx, source.source, "rev-parse", "HEAD")).toBe(source.oldHead);
            expect(readFileSync(join(source.source, "local-note.txt"), "utf8")).toBe("keep\n");
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });
});

/**
 * 启动只响应健康检查和停止请求的本地测试进程
 * @param fx 升级夹具
 * @param scenario 浏览器场景
 */
async function browserServer(fx: Fixture, scenario: string) {
    const script = join(fx.sandbox, "parax-browser-daemon-fixture.ts");
    const requests = join(fx.sandbox, "http.jsonl");
    writeFileSync(script, `
/**
 * @fileoverview 提供升级测试使用的本地浏览器 HTTP 响应
 */
import {appendFileSync} from "node:fs";
const scenario = ${JSON.stringify(scenario)};
const server = Bun.serve({hostname: "127.0.0.1", port: 0, async fetch(request) {
    const path = new URL(request.url).pathname;
    const body = request.method === "POST" ? await request.json() : null;
    appendFileSync(${JSON.stringify(requests)}, JSON.stringify({path, body}) + "\\n");
    if (path === "/health") {
        if (scenario === "unresponsive") {
            return Response.json({error: "unavailable"}, {status: 503});
        }
        return Response.json({ok: true, runtimeVersion: scenario === "same-version" ? ${JSON.stringify(REMOTE_VERSION)} : ${JSON.stringify(PACKAGE.version)}, active: scenario === "busy", stopping: scenario === "stopping"});
    }
    if (path === "/stop") {
        if (scenario === "stop-failed") {
            return Response.json({error: "fixture stop rejected"}, {status: 409});
        }
        setTimeout(() => { server.stop(true); process.exit(0); }, 30);
        return Response.json({ok: true});
    }
    return Response.json({error: "unexpected request"}, {status: 404});
}});
console.log(server.port);
`);
    const process = Bun.spawn([Bun.which("bun")!, script], {
        cwd: fx.sandbox, env: {...globalThis.process.env, ...fx.env}, stdout: "pipe", stderr: "pipe",
    });
    const ready = await process.stdout.getReader().read();
    const port = Number(new TextDecoder().decode(ready.value).trim());
    expect(port).toBeGreaterThan(0);
    return {process, port, requests};
}

describe("upgrade through the real browser CLI", () => {
    test.each(["absent", "same-version", "idle", "busy", "stopping", "unresponsive", "stop-failed"])("handles %s through public state and HTTP", async (scenario) => {
        const fx = fixture("pu-browser-");
        let server: Awaited<ReturnType<typeof browserServer>> | undefined;
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: site.baseUrl});
            prepareRelease(fx);
            writeRepair(join(fx.env.HOME, ".parax/install/releases", REMOTE_VERSION, "setup.ts"), false, readFileSync(join(ROOT, "bin", "parax-browser.ts"), "utf8"));
            mkdirSync(join(fx.runtime, "bin"), {recursive: true});
            cpSync(join(ROOT, "lib"), join(fx.runtime, "lib"), {recursive: true});
            const probe = join(fx.sandbox, "chromium-launched");
            if (scenario === "absent") {
                const playwright = join(fx.runtime, "node_modules", "playwright");
                mkdirSync(playwright, {recursive: true});
                writeFileSync(join(playwright, "index.js"), `
exports.request = {};
exports.chromium = {executablePath: () => "", launch() {
    require("node:fs").writeFileSync(${JSON.stringify(probe)}, "launched");
    return {close() {}};
}};`);
            } else {
                symlinkSync(join(ROOT, "node_modules"), join(fx.runtime, "node_modules"), process.platform === "win32" ? "junction" : "dir");
            }
            fx.env.PARAX_PROJECT_SLUG = "upgrade-http";
            const stateFile = join(fx.env.PARAX_STATE_ROOT, "projects", "upgrade-http", "browser", "daemon.json");
            if (scenario !== "absent") {
                server = await browserServer(fx, scenario);
                writeBrowserState(stateFile, {
                    version: 1, slug: "upgrade-http", pid: server.process.pid, port: server.port,
                    startedAt: new Date().toISOString(), runtimeVersion: PACKAGE.version,
                    commandMarker: "parax-browser-daemon", controlToken: "upgrade-fixture-control-token",
                });
            }
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain("PARAX_UPGRADE_OK");
            expect(result.stderr).not.toContain("Cannot find");
            expect(existsSync(probe)).toBe(false);
            const requests = server ? readFileSync(server.requests, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
            const stops = requests.filter((request) => request.path === "/stop");
            expect(stops).toEqual(["idle", "stop-failed"].includes(scenario) ? [{path: "/stop", body: {force: false}}] : []);
            if (server) {
                expect(requests.some((request) => request.path === "/health")).toBe(true);
                expect(isProcessAlive(server.process.pid)).toBe(scenario !== "idle");
            }
            expect(existsSync(stateFile)).toBe(["same-version", "busy", "stopping", "unresponsive", "stop-failed"].includes(scenario));
            if (scenario === "unresponsive") {
                expect(result.stderr).toContain("browser check or stop was not completed");
                expect(result.stderr).not.toContain("after the current work finishes");
            } else if (scenario === "stop-failed") {
                expect(result.stderr).toContain("fixture stop rejected");
            } else if (scenario === "busy") {
                expect(result.stderr).toContain("after the current work finishes");
            } else if (scenario === "idle") {
                expect(result.stdout).toContain("Stopped the old browser");
            } else if (scenario === "absent" || scenario === "same-version") {
                expect(result.stderr).toBe("");
            }
            expect(result.stdout + result.stderr).not.toContain("upgrade-fixture-control-token");
            expect(readdirSync(join(fx.env.PARAX_STATE_ROOT, "projects"))).toEqual(["upgrade-http"]);
        } finally {
            if (server) {
                server.process.kill();
                await server.process.exited;
            }
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });
});
