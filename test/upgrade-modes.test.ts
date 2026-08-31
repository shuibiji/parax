/**
 * @fileoverview 验证升级保留安装模式并在修复失败时恢复持久运行时
 */
import {describe, expect, test} from "bun:test";
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {lifecycleEnvironment, type LifecycleEnvironment} from "./helpers/lifecycle-isolation.ts";

const ROOT = join(import.meta.dir, "..");
const UPGRADE = join(ROOT, "bin", "parax-upgrade.ts");
const PACKAGE = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
    name: string;
    version: string;
    description: string;
};
const REMOTE_VERSION = "9.0.0";

type Result = {exitCode: number; stdout: string; stderr: string};
type NpmMode = "global" | "npx";

interface Fixture {
    sandbox: string;
    env: LifecycleEnvironment;
    fakeBin: string;
    calls: string;
    runtime: string;
}

/**
 * 在隔离环境执行命令
 * @param fixture 生命周期夹具
 * @param command 命令及参数
 * @param cwd 工作目录
 */
function run(fixture: Fixture, command: string[], cwd = fixture.sandbox): Result {
    const child = Bun.spawnSync(command, {
        cwd,
        env: {
            ...process.env,
            ...fixture.env,
            PATH: `${fixture.fakeBin}:${process.env.PATH ?? ""}`,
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
    const calls = join(sandbox, "calls.jsonl");
    const runtime = join(env.HOME, ".parax", "runtime");
    mkdirSync(fakeBin, {recursive: true});
    mkdirSync(runtime, {recursive: true});
    return {sandbox, env, fakeBin, calls, runtime};
}

/**
 * 写入可被生产所有权检查识别的旧运行时
 * @param fx 生命周期夹具
 * @param installation 安装来源记录
 */
function writeOldRuntime(fx: Fixture, installation: Record<string, string>): void {
    writeFileSync(join(fx.runtime, "package.json"), JSON.stringify({
        name: PACKAGE.name,
        version: PACKAGE.version,
        description: PACKAGE.description,
    }, null, 2));
    writeFileSync(join(fx.runtime, ".parax-owned.json"), JSON.stringify({
        package: PACKAGE.name,
        version: PACKAGE.version,
        host: "claude",
        installation,
    }, null, 2));
    writeFileSync(join(fx.runtime, "runtime-sentinel"), "old\n");
}

/**
 * 写入模拟新包的 repair 入口
 * @param path 脚本路径
 * @param fail 是否在改写后失败
 */
function writeRepair(path: string, fail = false): void {
    writeFileSync(path, `
import {mkdirSync, writeFileSync} from "node:fs";
import {join} from "node:path";
const runtime = join(process.env.HOME, ".parax", "runtime");
mkdirSync(runtime, {recursive: true});
writeFileSync(join(runtime, "package.json"), JSON.stringify({
    name: ${JSON.stringify(PACKAGE.name)},
    version: ${JSON.stringify(REMOTE_VERSION)},
    description: ${JSON.stringify(PACKAGE.description)},
}));
writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
    package: ${JSON.stringify(PACKAGE.name)},
    version: ${JSON.stringify(REMOTE_VERSION)},
    host: "claude",
    installation: {
        method: "npm",
        mode: process.env.PARAX_INSTALL_MODE,
    },
}));
writeFileSync(join(runtime, "runtime-sentinel"), "new\\n");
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
const manifest = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
const runtime = join(process.env.HOME, ".parax", "runtime");
mkdirSync(runtime, {recursive: true});
writeFileSync(join(runtime, "package.json"), JSON.stringify(manifest));
writeFileSync(join(runtime, ".parax-owned.json"), JSON.stringify({
    package: manifest.name,
    version: manifest.version,
    host: "claude",
    installation: {method: "git", source},
}));
writeFileSync(join(runtime, "runtime-sentinel"), "new\\n");
${fail ? "process.exit(73);" : ""}
`);
}

/**
 * 安装 npm 与 npx 命令桩
 * @param fx 生命周期夹具
 * @param mode 待验证安装模式
 * @param failRepair 是否让新包修复失败
 */
function writePackageCommands(fx: Fixture, mode: NpmMode, failRepair = false): void {
    const npmRoot = join(fx.sandbox, "npm-root");
    const packageRoot = join(npmRoot, PACKAGE.name);
    const repair = join(packageRoot, "setup.ts");
    mkdirSync(packageRoot, {recursive: true});
    writeFileSync(join(packageRoot, "package.json"), JSON.stringify({
        name: PACKAGE.name,
        version: REMOTE_VERSION,
        description: PACKAGE.description,
    }));
    writeRepair(repair, failRepair);

    const npm = join(fx.fakeBin, "npm");
    writeFileSync(npm, `#!/usr/bin/env bun
import {appendFileSync} from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(fx.calls)}, JSON.stringify({command: "npm", args}) + "\\n");
if (args[0] === "view" && args[2] === "description") console.log(${JSON.stringify(PACKAGE.description)});
else if (args[0] === "view" && args[2] === "version") console.log(${JSON.stringify(REMOTE_VERSION)});
else if (args[0] === "install" && args[1] === "--global") process.exit(0);
else if (args[0] === "root" && args[1] === "--global") console.log(${JSON.stringify(npmRoot)});
else process.exit(91);
`);
    chmodSync(npm, 0o755);

    const npx = join(fx.fakeBin, "npx");
    writeFileSync(npx, `#!/usr/bin/env bun
import {appendFileSync} from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(fx.calls)}, JSON.stringify({command: "npx", args}) + "\\n");
const child = Bun.spawnSync([process.execPath, ${JSON.stringify(repair)}, "--repair", "--quiet"], {
    env: process.env,
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
});
process.exit(child.exitCode);
`);
    chmodSync(npx, 0o755);

    if (mode === "global") {
        rmSync(npx, {force: true});
    }
}

/**
 * 读取命令桩调用记录
 * @param fx 生命周期夹具
 */
function calls(fx: Fixture): Array<{command: string; args: string[]}> {
    if (!existsSync(fx.calls)) {
        return [];
    }
    return readFileSync(fx.calls, "utf8").trim().split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as {command: string; args: string[]});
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

    const setup = join(seed, "setup");
    writeFileSync(join(seed, "package.json"), JSON.stringify({
        name: PACKAGE.name,
        version: PACKAGE.version,
        description: PACKAGE.description,
    }));
    writeFileSync(setup, `#!/bin/sh
exec bun "$(dirname "$0")/setup.ts" "$@"
`);
    writeGitRepair(join(seed, "setup.ts"));
    chmodSync(setup, 0o755);
    git(fx, seed, "add", "package.json", "setup", "setup.ts");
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

describe("installation-mode preserving upgrade", () => {
    for (const mode of ["global", "npx"] as const) {
        test(`preserves the ${mode} npm mode and repairs from the new package`, () => {
            const fx = fixture(`parax-upgrade-${mode}-`);
            try {
                writeOldRuntime(fx, {method: "npm", mode});
                writePackageCommands(fx, mode);
                mkdirSync(fx.env.PARAX_STATE_ROOT, {recursive: true});
                writeFileSync(join(fx.env.PARAX_STATE_ROOT, "last-update-check"), "stale cache\n");
                writeFileSync(join(fx.env.PARAX_STATE_ROOT, "update-snoozed"), "stale snooze\n");
                const result = run(fx, [process.execPath, UPGRADE]);
                expect(result.exitCode, `${result.stdout}\n${result.stderr}`).toBe(0);
                expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("new\n");
                expect(readFileSync(
                    join(fx.env.PARAX_STATE_ROOT, "just-upgraded-from"),
                    "utf8",
                )).toBe(`${PACKAGE.version}\n`);
                expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "last-update-check"))).toBe(false);
                expect(existsSync(join(fx.env.PARAX_STATE_ROOT, "update-snoozed"))).toBe(false);
                const marker = JSON.parse(readFileSync(join(fx.runtime, ".parax-owned.json"), "utf8"));
                expect(marker.installation).toEqual({method: "npm", mode});
                const recorded = calls(fx);
                expect(recorded.slice(0, 2)).toEqual([
                    {command: "npm", args: ["view", PACKAGE.name, "description"]},
                    {command: "npm", args: ["view", PACKAGE.name, "version"]},
                ]);
                if (mode === "global") {
                    expect(recorded).toContainEqual({
                        command: "npm",
                        args: ["install", "--global", `${PACKAGE.name}@latest`],
                    });
                    expect(recorded.some((call) => call.command === "npx")).toBe(false);
                } else {
                    expect(recorded).toContainEqual({
                        command: "npx",
                        args: ["--yes", `--package=${PACKAGE.name}@latest`, "parax", "setup", "--repair", "--quiet"],
                    });
                    expect(recorded.some((call) => call.args[0] === "install")).toBe(false);
                }
            } finally {
                rmSync(fx.sandbox, {recursive: true, force: true});
            }
        });
    }

    test("restores the old durable runtime when package repair fails", () => {
        const fx = fixture("parax-upgrade-restore-");
        try {
            writeOldRuntime(fx, {method: "npm", mode: "global"});
            writePackageCommands(fx, "global", true);
            const result = run(fx, [process.execPath, UPGRADE]);
            expect(result.exitCode).not.toBe(0);
            expect(result.stdout).not.toContain("PARAX_UPGRADE_OK");
            expect(readFileSync(join(fx.runtime, "runtime-sentinel"), "utf8")).toBe("old\n");
            expect(JSON.parse(readFileSync(join(fx.runtime, "package.json"), "utf8")).version)
                .toBe(PACKAGE.version);
        } finally {
            rmSync(fx.sandbox, {recursive: true, force: true});
        }
    });

    test("fast-forwards a clean verified Git source and repairs from it", () => {
        const fx = fixture("parax-upgrade-git-");
        try {
            const source = gitSource(fx);
            writeOldRuntime(fx, {method: "git", source: source.source});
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
