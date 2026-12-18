#!/usr/bin/env bun
/**
 * @fileoverview 分类并写入 Ship 使用的确定性版本状态
 */

import {execFileSync, spawnSync} from "node:child_process";
import {existsSync, readFileSync} from "node:fs";
import {dirname, join} from "node:path";

import {validateBranchName} from "../lib/branch-policy.ts";
import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {
    containedPath,
    parseVersionContent,
    parseVersionValue,
    resolveVersionArtifactPath,
} from "../lib/version-artifact.ts";

// 缺少版本文件时使用的初始版本
const DEFAULT = "0.0.0";

// 版本文件和 package.json 的相对状态
export type State = "FRESH" | "ALREADY_BUMPED" | "DRIFT_STALE_PKG" | "DRIFT_UNEXPECTED";

/**
 * 输出版本命令错误并退出
 * @param message 错误说明
 * @param code 退出码
 */
function fail(message: string, code = 2): never {
    process.stderr.write(`parax-version-bump: ${message}\n`);
    process.exit(code);
}

/**
 * 读取严格的 VERSION 文件
 * @param path VERSION 文件路径
 * @param allowMissing 是否允许文件缺失并使用初始版本
 * @returns 当前版本或初始版本
 */
function readVersionFile(path: string, allowMissing: boolean): string {
    if (!existsSync(path)) {
        if (allowMissing) {
            return DEFAULT;
        }
        throw new Error(`VERSION file not found at ${path}`);
    }
    let content: string;
    try {
        content = readFileSync(path, "utf8");
    } catch {
        throw new Error(`cannot read VERSION file at ${path}`);
    }
    const version = parseVersionContent(content);
    if (!version) {
        throw new Error(`VERSION file at ${path} must contain canonical MAJOR.MINOR.PATCH followed by LF`);
    }
    return version;
}

/**
 * 读取 package.json 的版本和存在状态
 * @param pkgPath 指定的包清单路径
 * @returns package.json 的存在状态和版本
 */
function readPkgVersion(pkgPath: string): {exists: boolean; version: string} {
    if (!existsSync(pkgPath)) {
        return {exists: false, version: ""};
    }
    let raw: string;
    try {
        raw = readFileSync(pkgPath, "utf8");
    } catch {
        throw new Error("cannot read package.json");
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        throw new Error("package.json is not valid JSON. Fix the file before re-running /ship.");
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("package.json root must be an object");
    }
    const version = (parsed as {version?: unknown}).version;
    if (version !== undefined && (typeof version !== "string" || !parseVersionValue(version))) {
        throw new Error("package.json version must be canonical MAJOR.MINOR.PATCH");
    }
    return {exists: true, version: typeof version === "string" ? version : ""};
}

/**
 * 读取所选包已有的 npm 锁文件
 * @param manifest 包清单路径
 */
function npmLocks(manifest: string) {
    return ["package-lock.json", "npm-shrinkwrap.json"].map((name) => join(dirname(manifest), name))
        .filter((path) => existsSync(path)).map((path) => {
            const lock = JSON.parse(readFileSync(path, "utf8"));
            if (!lock || typeof lock !== "object" || Array.isArray(lock) || !Object.keys(lock).length) {
                throw new Error(`${path} must contain a nonempty JSON object`);
            }
            return {path, lock};
        });
}

/**
 * 准备包清单和已有锁文件的版本，只改所属根包
 * @param manifest 包清单路径
 * @param version 新版本
 */
function packageWrites(manifest: string, version: string) {
    readPkgVersion(manifest);
    const record = JSON.parse(readFileSync(manifest, "utf8"));
    record.version = version;
    const writes = [{path: manifest, content: `${JSON.stringify(record, null, 2)}\n`}];
    for (const {path, lock} of npmLocks(manifest)) {
        lock.version = version;
        if (lock.packages?.[""]) {
            lock.packages[""].version = version;
        }
        writes.push({path, content: `${JSON.stringify(lock, null, 2)}\n`});
    }
    return writes;
}

/**
 * 读取基线分支的版本
 * @param cwd 仓库目录
 * @param base 基线分支
 * @param versionRel VERSION 相对路径
 * @returns 基线版本或初始版本
 */
function baseVersion(cwd: string, base: string, versionRel: string): string {
    const ref = [`refs/remotes/origin/${base}`, `refs/heads/${base}`].find((candidate) =>
        spawnSync("git", ["show-ref", "--verify", "--quiet", candidate], {cwd}).status === 0
    );
    if (!ref) {
        fail(`Unable to resolve base branch ${base}. Run 'git fetch origin' or verify the base branch exists.`);
    }
    let output: string;
    try {
        output = execFileSync("git", ["show", `${ref}:${versionRel}`], {cwd}).toString();
    } catch {
        // 基线没有 VERSION 时按新仓库处理
        return DEFAULT;
    }
    const version = parseVersionContent(output);
    if (!version) {
        fail(`${ref}:${versionRel} is not a canonical VERSION artifact`, 2);
    }
    return version;
}

/**
 * 分类 VERSION 和 package.json 的相对状态
 * @param current 当前 VERSION
 * @param base 基线 VERSION
 * @param pkgExists package.json 是否存在
 * @param pkgVersion package.json 版本
 * @returns 版本状态
 */
export function classifyState(
    current: string,
    base: string,
    pkgExists: boolean,
    pkgVersion: string,
): State {
    if (current === base) {
        // VERSION 未变化时不接受 package.json 单独漂移
        if (pkgExists && pkgVersion && pkgVersion !== current) {
            return "DRIFT_UNEXPECTED";
        }
        return "FRESH";
    }
    if (pkgExists && pkgVersion !== current) {
        return "DRIFT_STALE_PKG";
    }
    return "ALREADY_BUMPED";
}

// 版本 CLI 支持的参数形状
type VersionBumpArgs =
    | {subcommand: "classify"; base: string; versionPath?: string; manifest?: string; ignoredArgs: string[]}
    | {subcommand: "write"; version: string; versionPath?: string; manifest?: string; ignoredArgs: string[]}
    | {subcommand: "repair"; versionPath?: string; manifest?: string; ignoredArgs: string[]};

// 版本 CLI 参数解析结果
export type VersionBumpArgvParseResult =
    | {ok: true; value: VersionBumpArgs}
    | {ok: false; error: string};

/**
 * 判断模板值是否为构建占位符
 * @param value 参数值
 * @returns 是否为占位符
 */
function isPlaceholder(value: string): boolean {
    return /^[<{$]/.test(value) || value.includes("{{");
}

/**
 * 解析版本 CLI 参数
 *
 * 未知旗标和尾随位置参数保留在 ignoredArgs 供调用方保持兼容
 * @param argv CLI 参数
 * @param options 占位符解析选项
 * @returns 参数解析结果
 */
export function parseVersionBumpArgv(
    argv: readonly string[],
    options: {allowPlaceholders?: boolean} = {},
): VersionBumpArgvParseResult {
    const [subcommand = "", ...args] = argv;
    if (!(VERSION_BUMP_SUBCOMMANDS as readonly string[]).includes(subcommand)) {
        return {
            ok: false,
            error: `usage: parax-version-bump <${VERSION_BUMP_SUBCOMMANDS.join("|")}> [flags]`,
        };
    }
    let base: string | undefined;
    let version: string | undefined;
    let versionPath: string | undefined;
    let manifest: string | undefined;
    const ignoredArgs: string[] = [];
    for (let index = 0; index < args.length; index++) {
        const token = args[index]!;
        if (token === "--base" || token === "--version" || token === "--version-path" || token === "--manifest") {
            const value = args[index + 1];
            if (value === undefined || value.startsWith("--")) {
                return {ok: false, error: `${subcommand} requires a value after ${token}`};
            }
            index++;
            if (token === "--base" && base === undefined) {
                base = value;
            } else if (token === "--version" && version === undefined) {
                version = value;
            } else if (token === "--version-path" && versionPath === undefined) {
                versionPath = value;
            } else if (token === "--manifest" && manifest === undefined) {
                manifest = value;
            }
            continue;
        }
        ignoredArgs.push(token);
    }
    if (
        subcommand === "classify"
        && (!base || (!(options.allowPlaceholders && isPlaceholder(base)) && !validateBranchName(base).valid))
    ) {
        return {ok: false, error: "classify requires --base <branch>"};
    }
    if (subcommand === "write") {
        if (version === undefined) {
            return {ok: false, error: "write requires --version <X.Y.Z>"};
        }
        if (!(options.allowPlaceholders && isPlaceholder(version)) && !parseVersionValue(version)) {
            return {
                ok: false,
                error: `NEW_VERSION (${version}) does not match MAJOR.MINOR.PATCH. Aborting.`,
            };
        }
    }
    if (subcommand === "classify") {
        return {ok: true, value: {subcommand, base: base!, versionPath, ...(manifest === undefined ? {} : {manifest}), ignoredArgs}};
    }
    if (subcommand === "write") {
        return {ok: true, value: {subcommand, version: version!, versionPath, ...(manifest === undefined ? {} : {manifest}), ignoredArgs}};
    }
    return {ok: true, value: {subcommand: "repair", versionPath, ...(manifest === undefined ? {} : {manifest}), ignoredArgs}};
}

/**
 * 输出当前版本分类
 * @param args classify 参数
 * @param cwd 仓库目录
 */
function cmdClassify(
    args: Extract<VersionBumpArgs, {subcommand: "classify"}>,
    cwd: string,
): void {
    const artifact = resolveVersionArtifactPath(cwd, args.versionPath);
    const manifest = containedPath(cwd, args.manifest ?? "package.json", "--manifest").absolutePath;
    if (args.manifest && !existsSync(manifest)) {
        fail(`selected npm manifest not found: ${manifest}`);
    }
    const base = baseVersion(cwd, args.base, artifact.relativePath);
    let current: string;
    let pkg: {exists: boolean; version: string};
    let lockDrift = false;
    try {
        current = readVersionFile(artifact.absolutePath, true);
        pkg = readPkgVersion(manifest);
        /**
         * 判断锁文件中的版本是否偏离当前版本
         * @param value 锁文件中的版本值
         */
        const mismatches = (value: unknown) => value !== current && !(current === base && !pkg.version && value === undefined);
        lockDrift = pkg.exists && npmLocks(manifest).some(({lock}) => mismatches(lock.version)
            || (lock.packages?.[""] && mismatches(lock.packages[""].version)));
    } catch (error) {
        fail((error as Error).message, 2);
    }
    let state: State;
    if (lockDrift) {
        state = current === base ? "DRIFT_UNEXPECTED" : "DRIFT_STALE_PKG";
    } else {
        state = classifyState(current, base, pkg.exists, pkg.version);
    }
    process.stdout.write(
        JSON.stringify({
            state,
            baseVersion: base,
            currentVersion: current,
            pkgVersion: pkg.version || null,
            pkgExists: pkg.exists,
        }) + "\n",
    );
    // DRIFT_UNEXPECTED 是调用方需要处理的有效分类结果
}

/**
 * 写入指定版本
 * @param args write 参数
 * @param cwd 仓库目录
 */
function cmdWrite(
    args: Extract<VersionBumpArgs, {subcommand: "write"}>,
    cwd: string,
): void {
    const version = args.version;
    const artifact = resolveVersionArtifactPath(cwd, args.versionPath);
    const manifest = containedPath(cwd, args.manifest ?? "package.json", "--manifest").absolutePath;
    if (args.manifest && !existsSync(manifest)) {
        fail(`selected npm manifest not found: ${manifest}`);
    }
    let versionWritten = false;
    let packageJson = false;
    try {
        withFileLock(artifact.absolutePath, "parax version state", () => {
            packageJson = existsSync(manifest);
            const writes = packageJson ? packageWrites(manifest, version) : [];
            writeFileAtomic(artifact.absolutePath, `${version}\n`);
            versionWritten = true;
            for (const write of writes) {
                writeFileAtomic(write.path, write.content);
            }
        });
    } catch (error) {
        if (versionWritten) {
            fail(
                `VERSION was written; npm synchronization failed: ${(error as Error).message}`,
                3,
            );
        }
        fail(`failed to prepare or write the version artifacts: ${(error as Error).message}`, 3);
    }
    process.stdout.write(JSON.stringify({wrote: version, packageJson}) + "\n");
}

/**
 * 使用 VERSION 同步 package.json 漂移
 * @param args repair 参数
 * @param cwd 仓库目录
 */
function cmdRepair(
    args: Extract<VersionBumpArgs, {subcommand: "repair"}>,
    cwd: string,
): void {
    const artifact = resolveVersionArtifactPath(cwd, args.versionPath);
    const manifest = containedPath(cwd, args.manifest ?? "package.json", "--manifest").absolutePath;
    if (args.manifest && !existsSync(manifest)) {
        fail(`selected npm manifest not found: ${manifest}`);
    }
    if (!existsSync(manifest)) {
        fail("repair: no package.json to sync.", 2);
    }
    let current = "";
    let prepared = false;
    try {
        withFileLock(artifact.absolutePath, "parax version state", () => {
            current = readVersionFile(artifact.absolutePath, false);
            const writes = packageWrites(manifest, current);
            prepared = true;
            for (const write of writes) {
                writeFileAtomic(write.path, write.content);
            }
        });
    } catch (error) {
        if (!prepared) {
            fail((error as Error).message, 2);
        }
        fail(`drift repair failed: ${(error as Error).message}`, 3);
    }
    process.stdout.write(JSON.stringify({repaired: current}) + "\n");
}

// CLI 接受的版本子命令
export const VERSION_BUMP_SUBCOMMANDS = ["classify", "write", "repair"] as const;

if (import.meta.main) {
    const parsed = parseVersionBumpArgv(process.argv.slice(2));
    if (!parsed.ok) {
        fail(parsed.error, 2);
    }
    const top = spawnSync("git", ["rev-parse", "--show-toplevel"], {encoding: "utf8"});
    const cwd = top.status === 0 ? top.stdout.replace(/\n$/, "") : process.cwd();
    try {
        switch (parsed.value.subcommand) {
            case "classify":
                cmdClassify(parsed.value, cwd);
                break;
            case "write":
                cmdWrite(parsed.value, cwd);
                break;
            case "repair":
                cmdRepair(parsed.value, cwd);
                break;
        }
    } catch (error) {
        fail((error as Error).message);
    }
}
