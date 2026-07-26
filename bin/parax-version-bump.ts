#!/usr/bin/env bun
/**
 * @fileoverview /ship 的版本状态分类器 + 写入器(确定性部分)。
 *
 * 幂等分类和"VERSION + package.json 双写"是纯确定性逻辑,放进有测试的代码里,
 * 消掉 /ship 最坏的一颗雷——把已经升过号的分支再升一次。什么留给 agent 判断
 * (不在这里):升哪一级(micro/patch vs minor/major,遇功能信号要问用户)和
 * 排号撞车时的选择;选空号本身是 parax-next-version 的活。这个 CLI 只回答两件事:
 * "我现在处于什么状态"和"把这个确切的号写进去"。
 *
 * 子命令:
 *   classify --base <branch> [--version-path <p>]
 *       比对 VERSION vs origin/<base>:VERSION vs package.json.version。
 *       输出 JSON:{ state, baseVersion, currentVersion, pkgVersion, pkgExists }
 *       state ∈ FRESH | ALREADY_BUMPED | DRIFT_STALE_PKG | DRIFT_UNEXPECTED
 *       可判定状态一律 exit 0(含 DRIFT_UNEXPECTED——那是要调用方处理的真实状态);
 *       参数错 / base 解析不了才 exit 2。
 *   write --version <X.Y.Z.W> [--version-path <p>]
 *       校验 4 段格式,写 VERSION + package.json.version。半写(VERSION 落了、
 *       package.json 失败)exit 3,让调用方知道存在漂移;下次 classify 会报
 *       DRIFT_STALE_PKG,repair 能修。
 *   repair [--version-path <p>]
 *       DRIFT_STALE_PKG 的出路:把 package.json.version 同步成 VERSION 文件
 *       当前值。不升号。先校验 VERSION 格式,坏格式拒绝传播。
 *
 * 契约:classify 绝不写;write/repair 只动 VERSION 和 package.json。不动 git、
 * 不碰网络。与 parax-next-version 的"纯读者/写入者"分工互补,/ship 组合两者。
 */

import {existsSync, readFileSync, writeFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {join} from "node:path";

const VERSION_RE = /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/;
const DEFAULT = "0.0.0.0";

type State = "FRESH" | "ALREADY_BUMPED" | "DRIFT_STALE_PKG" | "DRIFT_UNEXPECTED";

function fail(msg: string, code = 2): never {
    process.stderr.write(`parax-version-bump: ${msg}\n`);
    process.exit(code);
}

/** VERSION 文件路径解析:--version-path 旗标 > 仓库根 .parax/version-path 钉子文件 > "VERSION"。 */
function resolveVersionPath(cwd: string, explicit?: string): string {
    if (explicit) {
        return join(cwd, explicit);
    }
    const pin = join(cwd, ".parax", "version-path");
    if (existsSync(pin)) {
        const p = readFileSync(pin, "utf8").trim();
        if (p) {
            return join(cwd, p);
        }
    }
    return join(cwd, "VERSION");
}

function readVersionFile(p: string): string {
    try {
        const v = readFileSync(p, "utf8").replace(/[\r\n\s]/g, "");
        return v || DEFAULT;
    } catch {
        return DEFAULT;
    }
}

/** package.json 的 version 与存在性(直接解析,不起子进程)。 */
function readPkgVersion(cwd: string): { exists: boolean; version: string } {
    const pkgPath = join(cwd, "package.json");
    if (!existsSync(pkgPath)) {
        return {exists: false, version: ""};
    }
    let raw: string;
    try {
        raw = readFileSync(pkgPath, "utf8");
    } catch {
        return {exists: true, version: ""};
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        fail("package.json is not valid JSON. Fix the file before re-running /ship.", 2);
    }
    const version = (parsed as { version?: unknown })?.version;
    return {exists: true, version: typeof version === "string" ? version : ""};
}

function writePkgVersion(cwd: string, version: string): void {
    const pkgPath = join(cwd, "package.json");
    const raw = readFileSync(pkgPath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    parsed.version = version;
    writeFileSync(pkgPath, JSON.stringify(parsed, null, 2) + "\n");
}

function baseVersion(cwd: string, base: string, versionRel: string): string {
    // base 引用必须真实可解析,否则整个分类都建立在空中楼阁上。
    try {
        execFileSync("git", ["rev-parse", "--verify", `origin/${base}`], {cwd, stdio: "ignore"});
    } catch {
        fail(`Unable to resolve origin/${base}. Run 'git fetch origin' or verify the base branch exists.`, 2);
    }
    try {
        const out = execFileSync("git", ["show", `origin/${base}:${versionRel}`], {cwd}).toString();
        const v = out.replace(/[\r\n\s]/g, "");
        return v || DEFAULT;
    } catch {
        // base 上没有 VERSION(新仓库 / 新文件)→ 按 0.0.0.0 处理。
        return DEFAULT;
    }
}

function classifyState(current: string, base: string, pkgExists: boolean, pkgVersion: string): State {
    if (current === base) {
        // VERSION 相对 base 没动。package.json 却不同 → 有人绕过 /ship 手改了
        // package.json,猜哪边权威都不安全。
        if (pkgExists && pkgVersion && pkgVersion !== current) {
            return "DRIFT_UNEXPECTED";
        }
        return "FRESH";
    }
    // VERSION 已经领先 base。
    if (pkgExists && pkgVersion && pkgVersion !== current) {
        return "DRIFT_STALE_PKG";
    }
    return "ALREADY_BUMPED";
}

type VersionBumpArgs =
    | {subcommand: "classify"; base: string; versionPath?: string; ignoredArgs: string[]}
    | {subcommand: "write"; version: string; versionPath?: string; ignoredArgs: string[]}
    | {subcommand: "repair"; versionPath?: string; ignoredArgs: string[]};

export type VersionBumpArgvParseResult =
    | {ok: true; value: VersionBumpArgs}
    | {ok: false; error: string};

function isPlaceholder(value: string): boolean {
    return /^[<{$]/.test(value) || value.includes("{{");
}

/** 解析版本 CLI 的完整 argv。未知旗标和尾随位置参数历史上被忽略,显式保留。 */
export function parseVersionBumpArgv(
    argv: readonly string[],
    options: {allowPlaceholders?: boolean} = {},
): VersionBumpArgvParseResult {
    const [subcommand = "", ...args] = argv;
    if (!(VERSION_BUMP_SUBCOMMANDS as readonly string[]).includes(subcommand)) {
        return {ok: false, error: `usage: parax-version-bump <${VERSION_BUMP_SUBCOMMANDS.join("|")}> [flags]`};
    }
    let base: string | undefined;
    let version: string | undefined;
    let versionPath: string | undefined;
    const ignoredArgs: string[] = [];
    for (let i = 0; i < args.length; i++) {
        const token = args[i]!;
        if (token === "--base" || token === "--version" || token === "--version-path") {
            const value = args[i + 1];
            if (value === undefined || value.startsWith("--")) {
                return {ok: false, error: `${subcommand} requires a value after ${token}`};
            }
            i++;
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
    if (subcommand === "classify" && (base === undefined || (!(options.allowPlaceholders && isPlaceholder(base)) && !base))) {
        return {ok: false, error: "classify requires --base <branch>"};
    }
    if (subcommand === "write") {
        if (version === undefined) {
            return {ok: false, error: "write requires --version <X.Y.Z.W>"};
        }
        if (!(options.allowPlaceholders && isPlaceholder(version)) && !VERSION_RE.test(version)) {
            return {ok: false, error: `NEW_VERSION (${version}) does not match MAJOR.MINOR.PATCH.MICRO. Aborting.`};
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

function cmdClassify(args: Extract<VersionBumpArgs, {subcommand: "classify"}>, cwd: string): void {
    const versionPath = resolveVersionPath(cwd, args.versionPath);
    const versionRel = args.versionPath ?? "VERSION";
    const current = readVersionFile(versionPath);
    const baseV = baseVersion(cwd, args.base, versionRel);
    const pkg = readPkgVersion(cwd);
    const state = classifyState(current, baseV, pkg.exists, pkg.version);
    process.stdout.write(
        JSON.stringify({
            state,
            baseVersion: baseV,
            currentVersion: current,
            pkgVersion: pkg.version || null,
            pkgExists: pkg.exists,
        }) + "\n",
    );
    // DRIFT_UNEXPECTED 也是判定成功:调用方要在它上面停,但分类本身没失败,exit 0。
}

function cmdWrite(args: Extract<VersionBumpArgs, {subcommand: "write"}>, cwd: string): void {
    const version = args.version;
    const versionPath = resolveVersionPath(cwd, args.versionPath);
    writeFileSync(versionPath, version + "\n");
    if (existsSync(join(cwd, "package.json"))) {
        try {
            writePkgVersion(cwd, version!);
        } catch {
            fail(
                "failed to update package.json. VERSION was written but package.json is now stale. " +
                    "Re-run — classify will report DRIFT_STALE_PKG and repair will sync it.",
                3,
            );
        }
    }
    process.stdout.write(JSON.stringify({wrote: version, packageJson: existsSync(join(cwd, "package.json"))}) + "\n");
}

function cmdRepair(args: Extract<VersionBumpArgs, {subcommand: "repair"}>, cwd: string): void {
    const versionPath = resolveVersionPath(cwd, args.versionPath);
    const current = readVersionFile(versionPath);
    if (!VERSION_RE.test(current)) {
        fail(
            `VERSION file contents (${current}) do not match MAJOR.MINOR.PATCH.MICRO. ` +
                "Refusing to propagate invalid semver into package.json. Fix VERSION, then re-run /ship.",
            2,
        );
    }
    if (!existsSync(join(cwd, "package.json"))) {
        fail("repair: no package.json to sync.", 2);
    }
    try {
        writePkgVersion(cwd, current);
    } catch {
        fail("drift repair failed — could not update package.json.", 3);
    }
    process.stdout.write(JSON.stringify({repaired: current}) + "\n");
}

// 纯逻辑导出给单元测试(无 I/O)。
/** CLI 接受的子命令。进门先按它挡一道,所以这张表就是运行时契约本身:表里删一项,
 *  那个子命令当场不能用;加一项却没写 case,或写了 case 却不在表里,都编译不过。
 *  校验 skill 散文写的调用时直接 import 它,不另抄清单。 */
export const VERSION_BUMP_SUBCOMMANDS = ["classify", "write", "repair"] as const;
type VersionBumpSubcommand = (typeof VERSION_BUMP_SUBCOMMANDS)[number];

export {classifyState, VERSION_RE, type State};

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
