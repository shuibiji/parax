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

let site: ReturnType<typeof releaseServer> | undefined;

/**
 * 等待本地发布服务退出
 */
async function stopSite(): Promise<void> {
    await site?.stop();
    site = undefined;
}

afterEach(stopSite);

interface Fixture {
    sandbox: string;
    env: LifecycleEnvironment;
    fakeBin: string;
    calls: string;
    baseUrl: string;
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
    return {sandbox, env, fakeBin, calls: requests, baseUrl: site.baseUrl, runtime};
}

/**
 * 先停止发布服务，再删除夹具目录
 * @param fx 升级夹具
 */
async function cleanup(fx: Fixture): Promise<void> {
    await stopSite();
    rmSync(fx.sandbox, {recursive: true, force: true});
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
import {mkdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {isOwnedRuntimeRoot} from ${JSON.stringify(join(ROOT, "lib/platform/host-install.ts"))};
const codex = join(process.env.HOME, ".parax", "runtimes", "codex");
const roots = [join(process.env.HOME, ".parax", "runtimes", "claude"), codex]
    .filter(root => isOwnedRuntimeRoot(root, root === codex ? "codex" : "claude"));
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
        installation: {method: process.env.PARAX_INSTALL_METHOD, baseUrl: process.env.FAKE_REPAIR_CASE === "wrong-base-url" ? "https://other.test" : process.env.PARAX_INSTALL_SOURCE},
    }));
    mkdirSync(join(runtime, "bin"), {recursive: true});
    writeFileSync(join(runtime, "bin", "parax-browser.ts"), ${JSON.stringify(browserScript)});
    writeFileSync(join(runtime, "runtime-sentinel"), "new\\n");
}
writeFileSync(join(process.env.TMPDIR, "REPAIR_APPLIED"), process.argv.slice(2).join(" "));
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
 * 将目标包放到本地发布站点并清空安装缓存
 * @param fx 升级夹具
 */
function coldRelease(fx: Fixture): string {
    const cached = join(fx.env.HOME, ".parax/install/releases", REMOTE_VERSION);
    const archive = `parax-${REMOTE_VERSION}.tar.gz`;
    expect(run(fx, ["tar", "-czf", join(fx.sandbox, archive), "-C", cached, "."]).exitCode).toBe(0);
    rmSync(cached, {recursive: true});
    return cached;
}

/**
 * 读取本地发布服务的请求路径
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
 */
function secondRuntime(fx: Fixture, version: string): string {
    const root = join(fx.env.HOME, ".parax", "runtimes", "codex");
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
    const parent = join(fx.env.HOME, ".parax", "runtimes");
    return readdirSync(parent).filter(name => name.includes(".parax-upgrade-backup-")).map(name => join(parent, name));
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
    test.each(["missing", "foreign", "wrong version", "wrong case"])("rejects a %s manifest before downloading the release", async kind => {
        const fx = fixture("pu-conflict-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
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
            fx.env.PARAX_RELEASE_BASE_URL = fx.baseUrl;
            for (const command of [[process.execPath, UPGRADE, "--version", REMOTE_VERSION], installer]) {
                const result = run(fx, command);
                expect(result.exitCode).toBe(1);
                expect(result.stderr).toContain("Release conflict");
                expect(calls(fx)).toEqual([]);
                expect(readFileSync(join(target, "private"), "utf8")).toBe("keep");
            }
        } finally {
            await cleanup(fx);
        }
    });

    test("downloads the verified archive for an absent cache", async () => {
        const fx = fixture("parax-upgrade-release-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            prepareRelease(fx);
            const cached = coldRelease(fx);
            for (const file of ["last-update-check", "update-snoozed"]) {
                writeFileSync(join(fx.env.PARAX_STATE_ROOT, file), "old");
            }
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`PARAX_UPGRADE_OK release ${PACKAGE.version} ${REMOTE_VERSION}`);
            expect(calls(fx)).toEqual(["/latest/download/VERSION", `/download/v${REMOTE_VERSION}/parax-${REMOTE_VERSION}.tar.gz`]);
            expect(existsSync(join(cached, "package.json"))).toBe(true);
            expect(readFileSync(join(fx.env.PARAX_STATE_ROOT, "just-upgraded-from"), "utf8")).toBe(`${PACKAGE.version}\n`);
            expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "last-update-check"))).toBe(false);
            expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "update-snoozed"))).toBe(false);
            expect(readFileSync(join(fx.env.HOME, ".parax/install/current-version"), "utf8")).toBe(`${REMOTE_VERSION}\n`);
        } finally {
            await cleanup(fx);
        }
    });

    test("rejects a relative upgrade state root without changing the working directory", async () => {
        const fx = fixture("pu-relative-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            prepareRelease(fx);
            fx.env.PARAX_STATE_ROOT = "relative";
            const result = run(fx, [process.execPath, UPGRADE, "--version", REMOTE_VERSION]);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain("ParaX state root must be absolute");
            expect(existsSync(join(fx.sandbox, "relative"))).toBe(false);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
        } finally {
            await cleanup(fx);
        }
    });

    test("a whitespace state root reaches the real Claude repair and home upgrade notice", async () => {
        const fx = fixture("pu-real-repair-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl}, "0.9.0");
            packFixture(fx.sandbox, fx.env);
            fx.env.PARAX_STATE_ROOT = "   ";
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`PARAX_UPGRADE_OK release 0.9.0 ${PACKAGE.version}`);
            expect(existsSync(join(fx.runtime, "claude-plugin/skills/plan/SKILL.md"))).toBe(true);
            expect(readFileSync(join(fx.env.HOME, ".parax/just-upgraded-from"), "utf8")).toBe("0.9.0\n");
            expect(existsSync(join(fx.sandbox, "   "))).toBe(false);
        } finally {
            await cleanup(fx);
        }
    }, 30_000);

    test.each([["", false], ["   ", false], ["   ", true]] as const)("blank state root %j uses home for upgrade notices (force: %s)", async (blank, force) => {
        const fx = fixture("pu-state-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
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

            fx.env.PARAX_RELEASE_BASE_URL = fx.baseUrl;
            const check = run(fx, [process.execPath, join(ROOT, "bin", "parax-upgrade-check.ts"), ...(force ? ["--force"] : [])]);
            expect(check.exitCode, check.stderr).toBe(0);
            expect(check.stdout).toContain(`JUST_UPGRADED ${PACKAGE.version} ${PACKAGE.version}\n`);
            expect(existsSync(join(root, "just-upgraded-from"))).toBe(false);
            expect(existsSync(join(root, "last-update-check"))).toBe(true);
            expect(readFileSync(join(fx.sandbox, "last-update-check"), "utf8")).toBe("keep");
        } finally {
            await cleanup(fx);
        }
    });

    test.each([true, false])("persists the explicit release mirror with a cold cache: %s", async cold => {
        const fx = fixture("pu-mirror-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            prepareRelease(fx);
            if (cold) {
                coldRelease(fx);
            }
            fx.env.FAKE_REPAIR_WARNING = "Codex model fallback";
            const mirror = fx.baseUrl + "/mirror";
            const result = run(fx, [process.execPath, UPGRADE, "--base-url", mirror]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stderr).toContain("Codex model fallback");
            expect(JSON.parse(readFileSync(join(fx.runtime, ".parax-owned.json"), "utf8")).installation).toEqual({method: "release", baseUrl: mirror});
            const current = run(fx, [process.execPath, UPGRADE]);
            expect(current.exitCode, current.stderr).toBe(0);
            expect(current.stdout).toBe(`PARAX_ALREADY_CURRENT ${REMOTE_VERSION} ${REMOTE_VERSION}\n`);
            expect(calls(fx)).toEqual([
                "/mirror/latest/download/VERSION",
                ...(cold ? [`/mirror/download/v${REMOTE_VERSION}/parax-${REMOTE_VERSION}.tar.gz`] : []),
                "/mirror/latest/download/VERSION",
            ]);
        } finally {
            await cleanup(fx);
        }
    });

    test("an invalid release URL is rejected before checking the release", async () => {
        const fx = fixture("pu-bad-url-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            const result = run(fx, [process.execPath, UPGRADE, "--base-url", "invalid"]);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain("invalid release base URL: invalid");
            expect(calls(fx)).toEqual([]);
        } finally {
            await cleanup(fx);
        }
    });

    test("Git rejects a release base without fetching or changing the source or runtime", async () => {
        const fx = fixture("pu-git-url-");
        try {
            const {source, oldHead} = gitSource(fx);
            writeOldRuntime(fx, {method: "git", source});
            const result = run(fx, [process.execPath, UPGRADE, "--base-url", fx.baseUrl]);
            expect(result.exitCode).toBe(1);
            expect(result.stderr).toContain("--base-url is for release installs only");
            expect(existsSync(join(source, ".git/FETCH_HEAD"))).toBe(false);
            expect(git(fx, source, "rev-parse", "HEAD")).toBe(oldHead);
            expect(git(fx, source, "status", "--porcelain")).toBe("");
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
            expect(calls(fx)).toEqual([]);
        } finally {
            await cleanup(fx);
        }
    });

    test.each(["10.0.0", REMOTE_VERSION])("offline explicit repair uses the previous pointer %s for notices", async old => {
        const fx = fixture("parax-switch-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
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
            await cleanup(fx);
        }
    });

    test.each([["10.0.0", "downgraded from 10.0.0 to 9.0.0"], [REMOTE_VERSION, "repaired at 9.0.0"]])("terminal reports the switch from %s", async (old, outcome) => {
        const fx = fixture("parax-upgrade-tty-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl}, old);
            prepareRelease(fx);
            writeFileSync(join(fx.env.HOME, ".parax/install/current-version"), old + "\n");
            const result = run(fx, [process.execPath, "--preload", ttyPreload(fx), UPGRADE, "--version", REMOTE_VERSION]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`ParaX ${outcome} using release`);
            expect(JSON.parse(readFileSync(join(fx.runtime, "package.json"), "utf8")).version).toBe(REMOTE_VERSION);
            expect(readFileSync(join(fx.env.TMPDIR, "REPAIR_APPLIED"), "utf8")).toBe("--repair --quiet --allow-downgrade");
        } finally {
            await cleanup(fx);
        }
    });

    test("terminal no-op reports the installed version and lower verified target", async () => {
        const fx = fixture("parax-current-tty-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            writeFileSync(join(fx.sandbox, "VERSION"), "0.9.0\n");
            const result = run(fx, [process.execPath, "--preload", ttyPreload(fx), UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`ParaX ${PACKAGE.version} is already current (verified target: 0.9.0)`);
            expect(calls(fx)).toEqual(["/latest/download/VERSION"]);
        } finally {
            await cleanup(fx);
        }
    });

    test("restores Claude and Codex runtimes when package repair fails", async () => {
        const fx = fixture("parax-upgrade-restore-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            const codex = secondRuntime(fx, PACKAGE.version);
            prepareRelease(fx, true);
            const pointer = join(fx.env.HOME, ".parax/install/current-version");
            writeFileSync(pointer, PACKAGE.version + "\n");
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(readFileSync(pointer, "ascii")).toBe(PACKAGE.version + "\n");
            expect(result.exitCode).not.toBe(0);
            expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
            expect(readFileSync(join(fx.env.TMPDIR, "REPAIR_APPLIED"), "utf8")).toBe("--repair --quiet");
            expect(result.stderr).toContain("host repair failed with exit 73; only Runtime copies were restored");
            for (const root of [fx.runtime, codex]) {
                expect(readFileSync(join(root, "runtime-sentinel"), "utf8")).toBe("old\n");
                expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version).toBe(PACKAGE.version);
            }
            expect(backups(fx)).toEqual([]);
        } finally {
            await cleanup(fx);
        }
    });

    test.each([false, true])("fast-forwards the configured upstream with remapped tracking ref: %s", async (remap) => {
        const fx = fixture("parax-upgrade-git-");
        try {
            const source = gitSource(fx);
            if (remap) {
                git(fx, source.source, "config", "remote.origin.fetch", "+refs/heads/main:refs/remotes/origin/release");
                git(fx, source.source, "update-ref", "refs/remotes/origin/release", source.oldHead);
            }
            writeOldRuntime(fx, {method: "git", source: source.source});
            const pinned = run(fx, [process.execPath, UPGRADE, "--version", REMOTE_VERSION]);
            expect(pinned.exitCode).toBe(1);
            expect(pinned.stderr).toContain("git checkout <tag> && bun setup.ts --allow-downgrade");
            expect(existsSync(join(source.source, ".git/FETCH_HEAD"))).toBe(false);
            expect(git(fx, source.source, "rev-parse", "HEAD")).toBe(source.oldHead);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
            expect(git(fx, source.source, "rev-parse", "HEAD")).toBe(source.newHead);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("new\n");
            expect(calls(fx)).toEqual([]);
        } finally {
            await cleanup(fx);
        }
    });

    test("restores the old durable runtime when Git repair fails after a fast-forward", async () => {
        const fx = fixture("parax-upgrade-git-restore-");
        try {
            const source = gitSource(fx, true);
            writeOldRuntime(fx, {method: "git", source: source.source});
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr).toContain("Git host repair failed with exit 73; only Runtime copies were restored");
            expect(result.stderr).toContain("package/source changes and other host registrations were not rolled back");
            expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
            expect(git(fx, source.source, "rev-parse", "HEAD")).toBe(source.newHead);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
            expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "just-upgraded-from"))).toBe(false);
        } finally {
            await cleanup(fx);
        }
    });

    test("refuses a non-fast-forward Git update without changing source or Runtime", async () => {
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
            await cleanup(fx);
        }
    });

    test("repairs a stale runtime when the Git source already equals its upstream", async () => {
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
            await cleanup(fx);
        }
    });

    test("a Git target with no higher version is a source-specific no-op", async () => {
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
            await cleanup(fx);
        }
    });

    test.each([
        ["2.0.0", PACKAGE.version],
        ["0.9.0", "0.9.0"],
    ])("upgrades from the lowest installed version with Codex %s", async (version, lowest) => {
        const fx = fixture("parax-upgrade-mixed-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            const second = secondRuntime(fx, version);
            prepareRelease(fx);
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain(`PARAX_UPGRADE_OK release ${lowest} ${REMOTE_VERSION}`);
            for (const root of [fx.runtime, second]) {
                expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version).toBe(REMOTE_VERSION);
            }
            expect(readFileSync(join(fx.env.PARAX_STATE_ROOT, "just-upgraded-from"), "utf8")).toBe(`${lowest}\n`);
            expect(backups(fx)).toEqual([]);
        } finally {
            await cleanup(fx);
        }
    });

    test("refuses conflicting Claude and Codex sources before updating", async () => {
        const fx = fixture("pu-source-conflict-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            const second = secondRuntime(fx, PACKAGE.version);
            const path = join(second, ".parax-owned.json");
            const marker = JSON.parse(readFileSync(path, "utf8"));
            writeFileSync(path, JSON.stringify({...marker, installation: {method: "release", baseUrl: "https://other.test"}}));
            prepareRelease(fx);
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr).toContain("owned host installations disagree");
            expect(calls(fx)).toEqual([]);
            expect(readFileSync(join(second, "runtime-sentinel"), "utf8")).toBe("old\n");
        } finally {
            await cleanup(fx);
        }
    });

    test("does not downgrade a newer host while repairing an older host", async () => {
        const fx = fixture("parax-upgrade-no-downgrade-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            const second = secondRuntime(fx, "10.0.0");
            prepareRelease(fx);
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stderr).toContain("downgrade");
            expect(calls(fx)).toEqual(["/latest/download/VERSION"]);
            expect(JSON.parse(readFileSync(join(second, "package.json"), "utf8")).version).toBe("10.0.0");
        } finally {
            await cleanup(fx);
        }
    });

    test.each([
        ["wrong-package", "invalid ParaX package identity"],
        ["old-version", `claude runtime did not reach the verified version ${REMOTE_VERSION}`],
        ["wrong-base-url", "claude runtime changed installation mode to release:https://other.test"],
    ] as const)("restores the runtime when repair returns zero with %s", async (failure, reason) => {
        const fx = fixture("parax-upgrade-verify-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            prepareRelease(fx);
            fx.env.FAKE_REPAIR_CASE = failure;
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
            expect(readFileSync(join(fx.env.TMPDIR, "REPAIR_APPLIED"), "utf8")).toBe("--repair --quiet");
            expect(result.stderr).toContain(reason);
            expect(result.stderr).toContain("only Runtime copies were restored");
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
        } finally {
            await cleanup(fx);
        }
    });

    test("backup failure occurs before any installation starts", async () => {
        const fx = fixture("parax-upgrade-backup-failure-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            secondRuntime(fx, PACKAGE.version);
            prepareRelease(fx);
            const result = run(fx, failFilesystem(fx, "cpSync", 'String(args[0]).endsWith(sep + "runtimes" + sep + "codex")'));
            expect(existsSync(join(fx.sandbox, "FAULT_APPLIED"))).toBe(true);
            expect(result.exitCode).not.toBe(0);
            expect(existsSync(join(fx.env.TMPDIR, "REPAIR_APPLIED"))).toBe(false);
            expect(backups(fx)).toEqual([]);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
        } finally {
            await cleanup(fx);
        }
    });

    test("failed restore reports the retained backup rather than claiming recovery", async () => {
        const fx = fixture("parax-upgrade-restore-failure-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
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
            await cleanup(fx);
        }
    });

    test("notification failure warns and finishes the verified installation", async () => {
        const fx = fixture("parax-upgrade-notification-failure-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            prepareRelease(fx);
            mkdirSync(join(fx.env.PARAX_STATE_ROOT, "just-upgraded-from"));
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stderr).toContain(`installed v${REMOTE_VERSION}`);
            expect(result.stdout).toContain(`PARAX_UPGRADE_OK release ${PACKAGE.version} ${REMOTE_VERSION}`);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("new\n");
            expect(backups(fx)).toEqual([]);
        } finally {
            await cleanup(fx);
        }
    });

    test("cleanup failure after one removed backup never rolls back verified runtimes", async () => {
        const fx = fixture("parax-upgrade-cleanup-failure-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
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
            await cleanup(fx);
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
    ] as const)("handles the public browser status %j", async (status, shouldStop, warning) => {
        const fx = fixture("parax upgrade browser ' ");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            prepareRelease(fx);
            fx.env.FAKE_BROWSER_STATUS = JSON.stringify(status);
            fx.env.FAKE_BROWSER_CALLS = join(fx.sandbox, "browser.jsonl");
            fx.env.PARAX_PROJECT_SLUG = "current-project";
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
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
            await cleanup(fx);
        }
    });

    test.each([
        ["status", "browser status failed with exit 7", [["status"]]],
        ["stop", "browser stop failed with exit 7", [["status"], ["stop"]]],
        ["invalid-status", "browser status is unknown", [["status"]]],
        ["unconfirmed-stop", "browser stop did not confirm shutdown", [["status"], ["stop"]]],
    ] as const)("browser %s failure warns without reverting the installation", async (failure, warning, args) => {
        const fx = fixture("parax-upgrade-browser-failure-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            prepareRelease(fx);
            fx.env.FAKE_BROWSER_STATUS = failure === "invalid-status" ? "null" : JSON.stringify({
                ok: true, running: true, runtimeVersion: PACKAGE.version, active: false, stopping: false,
            });
            fx.env.FAKE_BROWSER_CALLS = join(fx.sandbox, "browser.jsonl");
            fx.env.FAKE_BROWSER_FAILURE = failure;
            if (failure === "unconfirmed-stop") {
                fx.env.FAKE_BROWSER_STOP = '{"ok":true,"running":false,"staleRecovered":true}';
            }
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain("PARAX_UPGRADE_OK");
            expect(result.stderr).toContain(warning);
            const events = readFileSync(fx.env.FAKE_BROWSER_CALLS, "utf8").trim().split("\n");
            expect(events.map(line => JSON.parse(line).args)).toEqual([...args]);
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("new\n");
        } finally {
            await cleanup(fx);
        }
    });

    test("a Git source without an upstream leaves source and Runtime unchanged", async () => {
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
            await cleanup(fx);
        }
    });

    test("notification cache cleanup failure warns and completes backup cleanup", async () => {
        const fx = fixture("pu-notice-cache-");
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
            prepareRelease(fx);
            mkdirSync(join(fx.env.PARAX_STATE_ROOT, "last-update-check"));
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode, result.stderr).toBe(0);
            expect(result.stdout).toContain("PARAX_UPGRADE_OK");
            expect(result.stderr).toContain("notification state is incomplete");
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("new\n");
            expect(backups(fx)).toEqual([]);
        } finally {
            await cleanup(fx);
        }
    });

    test("refuses dirty Git work without moving HEAD or changing the old runtime", async () => {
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
            await cleanup(fx);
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
    const child = Bun.spawn([process.execPath, script], {
        cwd: fx.sandbox, env: {...process.env, ...fx.env}, stdout: "pipe", stderr: "pipe",
    });
    const ready = await child.stdout.getReader().read();
    const port = Number(new TextDecoder().decode(ready.value).trim());
    expect(port).toBeGreaterThan(0);
    return {process: child, port, requests};
}

describe("upgrade through the real browser CLI", () => {
    test.each(["absent", "same-version", "idle", "busy", "stopping", "unresponsive", "stop-failed"])("handles %s through public state and HTTP", async (scenario) => {
        const fx = fixture("pu-browser-");
        let server: Awaited<ReturnType<typeof browserServer>> | undefined;
        try {
            writeOldRuntime(fx, {method: "release", baseUrl: fx.baseUrl});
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
            } else if (scenario === "stopping") {
                expect(result.stderr).toContain("the old browser is stopping");
            } else if (scenario === "idle") {
                expect(result.stdout).toContain("Stopped the old browser");
            } else if (scenario === "absent" || scenario === "same-version") {
                expect(result.stderr).toBe("");
            }
            expect(result.stdout + result.stderr).not.toContain("upgrade-fixture-control-token");
            if (scenario === "absent") {
                expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "projects"))).toBe(false);
            } else {
                expect(readdirSync(join(fx.env.PARAX_STATE_ROOT, "projects"))).toEqual(["upgrade-http"]);
            }
        } finally {
            if (server) {
                server.process.kill();
                await server.process.exited;
            }
            await cleanup(fx);
        }
    });
});
