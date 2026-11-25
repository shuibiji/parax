#!/usr/bin/env bun
/**
 * @fileoverview 检查并安装设计原型使用的固定 Pretext 依赖
 */

import {existsSync, readFileSync, statSync} from "node:fs";
import {createRequire} from "node:module";
import {basename, dirname, join, parse, relative, resolve, sep} from "node:path";

import {PRETEXT_VERSION} from "../lib/pretext-contract.ts";

// 支持的包管理器
type PackageManager = "bun" | "pnpm" | "yarn" | "npm";

// 包管理器对应的锁文件
const LOCKS: Array<{manager: PackageManager; file: string}> = [
    {manager: "bun", file: "bun.lock"},
    {manager: "pnpm", file: "pnpm-lock.yaml"},
    {manager: "yarn", file: "yarn.lock"},
    {manager: "npm", file: "package-lock.json"},
];

// 安装固定 Pretext 版本的包管理器参数
const COMMANDS: Record<PackageManager, string[]> = {
    bun: ["add", "--exact", `@chenglou/pretext@${PRETEXT_VERSION}`],
    pnpm: ["add", "--save-exact", `@chenglou/pretext@${PRETEXT_VERSION}`],
    yarn: ["add", "--exact", `@chenglou/pretext@${PRETEXT_VERSION}`],
    npm: ["install", "--save-exact", `@chenglou/pretext@${PRETEXT_VERSION}`],
};

/**
 * 查找目标路径所属的包目录
 * @param from 源文件或目录路径
 * @returns 包目录和清单路径
 */
function owningPackage(from: string): {dir: string; manifestPath: string} {
    const target = resolve(from);
    if (!existsSync(target)) {
        throw new Error(`Pretext handoff path does not exist: ${target}`);
    }
    let current = statSync(target).isDirectory() ? target : dirname(target);
    const root = parse(current).root;
    while (true) {
        const manifestPath = join(current, "package.json");
        if (existsSync(manifestPath) && statSync(manifestPath).isFile()) {
            return {dir: current, manifestPath};
        }
        if (current === root) {
            break;
        }
        current = dirname(current);
    }
    throw new Error(`cannot find an owning package.json from ${target}`);
}

/**
 * 根据最近的锁文件选择包管理器
 * @param packageDir 包目录
 * @returns 包管理器和锁文件路径
 */
function packageManager(packageDir: string): {manager: PackageManager; lockPath: string} {
    let current = packageDir;
    const root = parse(current).root;
    while (true) {
        const found = LOCKS.filter(({file}) => existsSync(join(current, file)));
        if (found.length > 1) {
            throw new Error(`multiple package-manager locks found in ${current}`);
        }
        if (found.length === 1) {
            return {manager: found[0]!.manager, lockPath: join(current, found[0]!.file)};
        }
        if (current === root) {
            break;
        }
        current = dirname(current);
    }
    throw new Error(`cannot determine package manager from ${packageDir}; a lockfile is required`);
}

/**
 * 读取并校验包清单对象
 * @param path package.json 路径
 * @returns 包清单对象
 */
function manifest(path: string): Record<string, unknown> {
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch (error) {
        throw new Error(`cannot read package manifest ${path}: ${(error as Error).message}`);
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error(`invalid package manifest: ${path}`);
    }
    return parsed as Record<string, unknown>;
}

/**
 * 检查清单和锁文件中的 Pretext 版本
 * @param manifestPath 包清单路径
 * @param lockPath 锁文件路径
 * @returns 是否已固定所需版本
 */
function pinned(manifestPath: string, lockPath: string): boolean {
    const pkg = manifest(manifestPath);
    const dependencies = pkg.dependencies;
    const exact = typeof dependencies === "object" && dependencies !== null && !Array.isArray(dependencies)
        && (dependencies as Record<string, unknown>)["@chenglou/pretext"] === PRETEXT_VERSION;
    if (!exact) {
        return false;
    }
    const lock = readFileSync(lockPath, "utf8");
    if (basename(lockPath) === "package-lock.json") {
        const {packages} = JSON.parse(lock);
        const root = dirname(lockPath);
        const owner = relative(root, dirname(manifestPath)).split(sep).join("/");
        if (packages?.[owner]?.dependencies?.["@chenglou/pretext"] !== PRETEXT_VERSION) {
            return false;
        }
        // 按业务包的查找顺序读取锁条目，工作区链接使用其目标条目的版本
        for (const dir of createRequire(manifestPath).resolve.paths("@chenglou/pretext")!) {
            const key = relative(root, join(dir, "@chenglou/pretext")).split(sep).join("/");
            const entry = packages[key];
            if (entry) {
                return (entry.link ? packages[entry.resolved] : entry)?.version === PRETEXT_VERSION;
            }
        }
        return false;
    }
    return lock.includes("@chenglou/pretext") && lock.includes(PRETEXT_VERSION);
}

/**
 * 检查业务包能否导入已安装的固定版本
 * @param packageDir 业务包目录
 */
function canImportPretext(packageDir: string): boolean {
    const search = createRequire(join(packageDir, "package.json")).resolve.paths("@chenglou/pretext")!;
    const installedManifest = search.map((dir) => join(dir, "@chenglou/pretext/package.json")).find((path) => existsSync(path));
    if (!installedManifest || manifest(installedManifest).version !== PRETEXT_VERSION) {
        return false;
    }
    return Bun.spawnSync([process.execPath, "--no-install", "-e", 'await import("@chenglou/pretext")'], {
        cwd: packageDir,
        stdout: "ignore",
        stderr: "ignore",
    }).exitCode === 0;
}

/**
 * 检查目标包的包管理器和 Pretext 安装状态
 * @param from 源文件或目录路径
 * @returns 包目录包管理器和安装状态
 */
function inspect(from: string) {
    const owner = owningPackage(from);
    const selected = packageManager(owner.dir);
    const locked = pinned(owner.manifestPath, selected.lockPath);
    return {
        ...owner,
        ...selected,
        locked,
        installed: locked && canImportPretext(owner.dir),
    };
}

/**
 * 安装并验证固定版本的 Pretext
 * @param from 源文件或目录路径
 * @returns 安装结果
 */
function install(from: string) {
    const state = inspect(from);
    if (state.installed) {
        return {
            changed: false,
            installed: true,
            manager: state.manager,
            packageDir: state.dir,
            version: PRETEXT_VERSION,
        };
    }
    const beforeLock = readFileSync(state.lockPath, "utf8");
    const result = Bun.spawnSync([state.manager, ...COMMANDS[state.manager]], {
        cwd: state.dir,
        env: process.env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    if (result.exitCode !== 0) {
        throw new Error(
            `${state.manager} failed to install Pretext: ${result.stderr.toString().trim() || `exit ${result.exitCode}`}`,
        );
    }
    if (!pinned(state.manifestPath, state.lockPath)) {
        throw new Error("Pretext install did not produce the exact direct dependency and lock entry");
    }
    if (!canImportPretext(state.dir)) {
        throw new Error(`Pretext cannot be resolved from ${state.dir} after installation`);
    }
    if (!state.locked && readFileSync(state.lockPath, "utf8") === beforeLock) {
        throw new Error("Pretext install did not update the package-manager lockfile");
    }
    return {
        changed: true,
        installed: true,
        manager: state.manager,
        packageDir: state.dir,
        version: PRETEXT_VERSION,
    };
}

/**
 * 执行 Pretext 检查或安装命令
 * @returns 进程退出码
 */
function main(): number {
    const [command, from, ...rest] = process.argv.slice(2);
    if ((command !== "check" && command !== "install") || !from || rest.length > 0) {
        throw new Error("usage: parax-pretext-install.ts <check|install> <source-path>");
    }
    if (command === "check") {
        const state = inspect(from);
        process.stdout.write(`${JSON.stringify({
            installed: state.installed,
            manager: state.manager,
            packageDir: state.dir,
            version: PRETEXT_VERSION,
        })}\n`);
        return state.installed ? 0 : 3;
    }
    process.stdout.write(`${JSON.stringify(install(from))}\n`);
    return 0;
}

if (import.meta.main) {
    try {
        process.exitCode = main();
    } catch (error) {
        process.stderr.write(`${(error as Error).message}\n`);
        process.exitCode = 2;
    }
}
