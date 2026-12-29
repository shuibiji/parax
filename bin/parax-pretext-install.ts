#!/usr/bin/env bun
/**
 * @fileoverview 检查并安装设计原型使用的固定 Pretext 依赖
 */

import {existsSync, readFileSync, statSync} from "node:fs";
import {createRequire} from "node:module";
import {basename, dirname, join, parse, relative, resolve, sep} from "node:path";

import {PRETEXT_VERSION} from "../lib/design/design-pretext.ts";

// 支持的包管理器
type PackageManager = "bun" | "pnpm" | "yarn" | "npm";

// 包管理器对应的锁文件
const LOCKS: Array<{manager: PackageManager; file: string}> = [
    {manager: "bun", file: "bun.lock"},
    {manager: "bun", file: "bun.lockb"},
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
        if (new Set(found.map(({manager}) => manager)).size > 1) {
            throw new Error(`multiple package-manager locks found in ${current}`);
        }
        if (found.length > 0) {
            return {manager: found[0]!.manager, lockPath: join(current, found[0]!.file)};
        }
        if (current === root) {
            break;
        }
        current = dirname(current);
    }
    return {manager: "npm", lockPath: join(packageDir, "package-lock.json")};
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
 * 核对锁条目所指工作区的包名与版本
 * @param dir 链接目标目录
 */
function linkedPretext(dir: string): boolean {
    const path = join(dir, "package.json");
    if (!existsSync(path)) {
        return false;
    }
    const target = manifest(path);
    return target.name === "@chenglou/pretext" && target.version === PRETEXT_VERSION;
}

/**
 * 核对 Bun 输出的直接依赖版本或工作区目标
 * @param entry 已选依赖条目
 * @param root 锁文件所在目录
 */
function binaryPretextEntry(entry: string, root: string): boolean {
    const prefix = "@chenglou/pretext@workspace:";
    return entry === `@chenglou/pretext@${PRETEXT_VERSION}`
        || (entry.startsWith(prefix) && linkedPretext(join(root, entry.slice(prefix.length))));
}

/**
 * 核对 Yarn 锁条目的请求版本和解析版本
 * @param lock Yarn 锁正文
 */
function yarnPinned(lock: string): boolean {
    return lock.split(/\r?\n(?=\S)/).some((block) => {
        const [header, ...fields] = block.split(/\r?\n/);
        const selectors = header!.replace(/:$/, "").replaceAll('"', "").split(/,\s*/);
        return selectors.some((selector) => selector === `@chenglou/pretext@${PRETEXT_VERSION}`
            || selector === `@chenglou/pretext@npm:${PRETEXT_VERSION}`)
            && fields.some((field) => /^  version:? ["']?([^"'\s]+)["']?$/.exec(field)?.[1] === PRETEXT_VERSION);
    });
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
    if (!exact || !existsSync(lockPath)) {
        return false;
    }
    const name = basename(lockPath);
    const root = dirname(lockPath);
    const owner = relative(root, dirname(manifestPath)).split(sep).join("/");
    if (name === "bun.lockb") {
        // 无名根包按根直接依赖查锁，具名包按依赖树区分工作区
        const args = pkg.name ? ["why", "@chenglou/pretext", "--depth", "1"] : ["pm", "ls"];
        const result = Bun.spawnSync([process.execPath, ...args], {cwd: root, stdout: "pipe", stderr: "pipe"});
        if (result.exitCode !== 0) {
            throw new Error(result.stderr.toString().trim() || "could not read bun.lockb");
        }
        const output = result.stdout.toString();
        if (!pkg.name) {
            return !owner && output.split(/\r?\n/).some((line) =>
                binaryPretextEntry(line.replace(/^[├└]── /, ""), root));
        }
        const requiredBy = `${pkg.name}${owner ? "@workspace" : ""} (requires ${PRETEXT_VERSION})`;
        return output.trim().split(/\r?\n\s*\n/).some((block) => {
            const [entry, ...dependents] = block.split(/\r?\n/);
            return dependents.some((line) => line.replace(/^[\s│├└─]+/, "") === requiredBy)
                && binaryPretextEntry(entry!, root);
        });
    }
    const lock = readFileSync(lockPath, "utf8");
    if (name === "package-lock.json") {
        const {packages} = JSON.parse(lock);
        if (packages?.[owner]?.dependencies?.["@chenglou/pretext"] !== PRETEXT_VERSION) {
            return false;
        }
        // 按业务包的查找顺序读取锁条目，工作区链接使用其目标条目的版本
        for (const dir of createRequire(manifestPath).resolve.paths("@chenglou/pretext")!) {
            const key = relative(root, join(dir, "@chenglou/pretext")).split(sep).join("/");
            const entry = packages[key];
            if (entry) {
                const target = entry.link ? packages[entry.resolved] : entry;
                return target?.version === PRETEXT_VERSION && (target.name === undefined || target.name === "@chenglou/pretext");
            }
        }
        return false;
    }
    if (name === "bun.lock") {
        const {workspaces, packages} = Bun.JSONC.parse(lock) as {
            workspaces: Record<string, {name?: string; version?: string; dependencies?: Record<string, string>}>;
            packages: Record<string, string[]>;
        };
        const workspace = workspaces?.[owner];
        const entry = (owner && workspace?.name ? packages?.[`${workspace.name}/@chenglou/pretext`] : undefined)
            ?? packages?.["@chenglou/pretext"];
        if (workspace?.dependencies?.["@chenglou/pretext"] !== PRETEXT_VERSION) {
            return false;
        }
        const prefix = "@chenglou/pretext@workspace:";
        if (entry?.[0]?.startsWith(prefix)) {
            const linked = workspaces[entry[0].slice(prefix.length)];
            return linked?.name === "@chenglou/pretext" && linked.version === PRETEXT_VERSION;
        }
        return entry?.[0] === `@chenglou/pretext@${PRETEXT_VERSION}`;
    }
    if (name === "pnpm-lock.yaml") {
        // 单包锁的直接依赖在顶层，工作区锁按 importer 分组
        type Importer = {specifiers?: Record<string, string>; dependencies?: Record<string, string | {specifier: string; version: string}>};
        const parsed = Bun.YAML.parse(lock) as Importer & {importers?: Record<string, Importer>; packages?: Record<string, unknown>};
        const importer = parsed.importers?.[owner || "."] ?? (owner ? undefined : parsed);
        const entry = importer?.dependencies?.["@chenglou/pretext"];
        const specifier = typeof entry === "string" ? importer?.specifiers?.["@chenglou/pretext"] : entry?.specifier;
        const version = typeof entry === "string" ? entry : entry?.version;
        if (specifier !== PRETEXT_VERSION || !version) {
            return false;
        }
        if (version.startsWith("link:")) {
            return linkedPretext(join(dirname(manifestPath), version.slice(5)));
        }
        const key = `@chenglou/pretext@${PRETEXT_VERSION}`;
        return version === PRETEXT_VERSION && [key, `/${key}`, `/@chenglou/pretext/${PRETEXT_VERSION}`]
            .some((candidate) => Object.hasOwn(parsed.packages ?? {}, candidate));
    }
    if (/^__metadata:/m.test(lock)) {
        const entries = Bun.YAML.parse(lock) as Record<string, {
            resolution?: string; version?: string; dependencies?: Record<string, string>;
        }>;
        const workspace = Object.values(entries).find((entry) => entry.resolution?.endsWith(`@workspace:${owner || "."}`));
        const spec = workspace?.dependencies?.["@chenglou/pretext"];
        return (spec === PRETEXT_VERSION || spec === `npm:${PRETEXT_VERSION}`)
            && Object.entries(entries).some(([key, entry]) => key.split(", ").includes(`@chenglou/pretext@npm:${PRETEXT_VERSION}`)
                && entry.version === PRETEXT_VERSION);
    }
    return yarnPinned(lock);
}

/**
 * 检查业务包能否导入已安装的固定版本
 * @param packageDir 业务包目录
 * @param lockPath 业务包使用的锁文件
 */
function canImportPretext(packageDir: string, lockPath: string): boolean {
    const pnp = basename(lockPath) === "yarn.lock" && existsSync(join(dirname(lockPath), ".pnp.cjs"));
    const runtime = pnp ? ["yarn", "node"] : [process.execPath, "--no-install"];
    const probe = `const pkg = require("@chenglou/pretext/package.json");
if (pkg.name !== "@chenglou/pretext" || pkg.version !== "${PRETEXT_VERSION}") {
    process.exit(1);
}
import("@chenglou/pretext").catch(() => {
    process.exitCode = 1;
});`;
    return Bun.spawnSync([...runtime, "-e", probe], {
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
        dir: owner.dir,
        manager: selected.manager,
        locked,
        installed: locked && canImportPretext(owner.dir, selected.lockPath),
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
    const final = inspect(from);
    if (!final.locked) {
        throw new Error("Pretext install did not produce the exact direct dependency and lock entry");
    }
    if (!final.installed) {
        throw new Error(`Pretext cannot be resolved from ${state.dir} after installation`);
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
 * 执行 Pretext 安装命令
 * @returns 进程退出码
 */
function main(): number {
    const [command, from, ...rest] = process.argv.slice(2);
    if (command !== "install" || !from || rest.length > 0) {
        throw new Error("usage: parax-pretext-install.ts install <source-path>");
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
