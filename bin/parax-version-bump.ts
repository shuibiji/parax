#!/usr/bin/env bun
/**
 * @fileoverview 分类并写入 Ship 使用的确定性版本状态
 */

import {execFileSync} from "node:child_process";
import {existsSync, readFileSync} from "node:fs";
import {join} from "node:path";

import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {
    parseVersionContent,
    parseVersionValue,
    resolveVersionArtifactPath,
    VERSION_PATTERN,
    type VersionArtifactPath,
} from "../lib/version-artifact.ts";

// 三段式版本格式
export const VERSION_RE = VERSION_PATTERN;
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
 * 解析 VERSION 文件路径
 * @param cwd 仓库目录
 * @param explicit 显式相对路径
 * @returns VERSION 文件路径
 */
function resolveVersionPath(cwd: string, explicit?: string): VersionArtifactPath {
    try {
        return resolveVersionArtifactPath(cwd, explicit);
    } catch (error) {
        fail((error as Error).message, 2);
    }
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
 * @param cwd 仓库目录
 * @returns package.json 的存在状态和版本
 */
function readPkgVersion(cwd: string): {exists: boolean; version: string} {
    const pkgPath = join(cwd, "package.json");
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
 * 生成更新版本后的 package.json 正文
 * @param cwd 仓库目录
 * @param version 新版本
 * @returns package.json 路径和规范正文
 */
function packageVersionWrite(
    cwd: string,
    version: string,
): {path: string; content: string} {
    const pkgPath = join(cwd, "package.json");
    const raw = readFileSync(pkgPath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("package.json root must be an object");
    }
    const record = parsed as Record<string, unknown>;
    record.version = version;
    return {path: pkgPath, content: `${JSON.stringify(record, null, 2)}\n`};
}

/**
 * 读取基线分支的版本
 * @param cwd 仓库目录
 * @param base 基线分支
 * @param versionRel VERSION 相对路径
 * @returns 基线版本或初始版本
 */
function baseVersion(cwd: string, base: string, versionRel: string): string {
    // 基线引用必须可解析才能进行版本分类
    try {
        execFileSync("git", ["rev-parse", "--verify", `origin/${base}`], {cwd, stdio: "ignore"});
    } catch {
        fail(`Unable to resolve origin/${base}. Run 'git fetch origin' or verify the base branch exists.`, 2);
    }
    let output: string;
    try {
        output = execFileSync("git", ["show", `origin/${base}:${versionRel}`], {cwd}).toString();
    } catch {
        // 基线没有 VERSION 时按新仓库处理
        return DEFAULT;
    }
    const version = parseVersionContent(output);
    if (!version) {
        fail(`origin/${base}:${versionRel} is not a canonical VERSION artifact`, 2);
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
    if (pkgExists && pkgVersion && pkgVersion !== current) {
        return "DRIFT_STALE_PKG";
    }
    return "ALREADY_BUMPED";
}

// 版本 CLI 支持的参数形状
type VersionBumpArgs =
    | {subcommand: "classify"; base: string; versionPath?: string; ignoredArgs: string[]}
    | {subcommand: "write"; version: string; versionPath?: string; ignoredArgs: string[]}
    | {subcommand: "repair"; versionPath?: string; ignoredArgs: string[]};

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
    const ignoredArgs: string[] = [];
    for (let index = 0; index < args.length; index++) {
        const token = args[index]!;
        if (token === "--base" || token === "--version" || token === "--version-path") {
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
            }
            continue;
        }
        ignoredArgs.push(token);
    }
    if (
        subcommand === "classify"
        && (base === undefined || (!(options.allowPlaceholders && isPlaceholder(base)) && !base))
    ) {
        return {ok: false, error: "classify requires --base <branch>"};
    }
    if (subcommand === "write") {
        if (version === undefined) {
            return {ok: false, error: "write requires --version <X.Y.Z>"};
        }
        if (!(options.allowPlaceholders && isPlaceholder(version)) && !VERSION_RE.test(version)) {
            return {
                ok: false,
                error: `NEW_VERSION (${version}) does not match MAJOR.MINOR.PATCH. Aborting.`,
            };
        }
    }
    if (subcommand === "classify") {
        return {ok: true, value: {subcommand, base: base!, versionPath, ignoredArgs}};
    }
    if (subcommand === "write") {
        return {ok: true, value: {subcommand, version: version!, versionPath, ignoredArgs}};
    }
    return {ok: true, value: {subcommand: "repair", versionPath, ignoredArgs}};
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
    const artifact = resolveVersionPath(cwd, args.versionPath);
    const base = baseVersion(cwd, args.base, artifact.relativePath);
    let current: string;
    let pkg: {exists: boolean; version: string};
    try {
        ({current, pkg} = withFileLock(artifact.absolutePath, "parax version state", () => ({
            current: readVersionFile(artifact.absolutePath, true),
            pkg: readPkgVersion(cwd),
        })));
    } catch (error) {
        fail((error as Error).message, 2);
    }
    const state = classifyState(current, base, pkg.exists, pkg.version);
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
    const artifact = resolveVersionPath(cwd, args.versionPath);
    let versionWritten = false;
    let packageJson = false;
    try {
        withFileLock(artifact.absolutePath, "parax version state", () => {
            packageJson = existsSync(join(cwd, "package.json"));
            const packageWrite = packageJson
                ? packageVersionWrite(cwd, version)
                : null;
            writeFileAtomic(artifact.absolutePath, `${version}\n`);
            versionWritten = true;
            if (packageWrite) {
                writeFileAtomic(packageWrite.path, packageWrite.content);
            }
        });
    } catch {
        if (versionWritten) {
            fail(
                "failed to update package.json. VERSION was written but package.json is now stale. "
                    + "Re-run — classify will report DRIFT_STALE_PKG and repair will sync it.",
                3,
            );
        }
        fail("failed to prepare or write the version artifacts", 3);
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
    const artifact = resolveVersionPath(cwd, args.versionPath);
    if (!existsSync(join(cwd, "package.json"))) {
        fail("repair: no package.json to sync.", 2);
    }
    let current = "";
    let prepared = false;
    try {
        withFileLock(artifact.absolutePath, "parax version state", () => {
            current = readVersionFile(artifact.absolutePath, false);
            const packageWrite = packageVersionWrite(cwd, current);
            prepared = true;
            writeFileAtomic(packageWrite.path, packageWrite.content);
        });
    } catch (error) {
        if (!prepared) {
            fail((error as Error).message, 2);
        }
        fail("drift repair failed — could not update package.json.", 3);
    }
    process.stdout.write(JSON.stringify({repaired: current}) + "\n");
}

// CLI 接受的版本子命令
export const VERSION_BUMP_SUBCOMMANDS = ["classify", "write", "repair"] as const;
// 版本子命令
type VersionBumpSubcommand = (typeof VERSION_BUMP_SUBCOMMANDS)[number];

if (import.meta.main) {
    const cwd = process.cwd();
    const parsed = parseVersionBumpArgv(process.argv.slice(2));
    if (!parsed.ok) {
        fail(parsed.error, 2);
    }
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
}
