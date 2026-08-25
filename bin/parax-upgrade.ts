#!/usr/bin/env bun
/**
 * @fileoverview Upgrade an owned ParaX installation without changing its installation mode.
 */
import {randomUUID} from "node:crypto";
import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, join, resolve} from "node:path";

import {ALL_HOST_CONFIGS} from "../hosts/index.ts";
import {
    isOwnedRuntime,
    isParaxPackageName,
    runtimeRoot,
    type RuntimeInstallation,
} from "../lib/runtime-ownership.ts";
import type {HostConfig} from "../scripts/host-config.ts";

const STATE_ROOT = process.env["PARAX_STATE_ROOT"] ?? join(homedir(), ".parax");
const HELP = [
    "Usage: parax upgrade",
    "",
    "Upgrade ParaX using the installation mode recorded by setup.",
    "Git sources must be clean and are updated by fast-forward only.",
].join("\n");

interface PackageManifest {
    name: string;
    version: string;
    description: string;
}

type ActiveInstallation = Exclude<RuntimeInstallation, {method: "package"}>;

interface OwnedHost {
    host: HostConfig;
    root: string;
    installation: ActiveInstallation;
}

interface RuntimeBackup {
    root: string;
    backup: string;
}

interface CommandResult {
    exitCode: number;
    stdout: string;
}

/**
 * 读取升级所需的包身份字段
 * @param path package.json 路径
 */
function readManifest(path: string): PackageManifest {
    let parsed: unknown;
    try {
        parsed = JSON.parse(readFileSync(path, "utf8")) as unknown;
    } catch {
        throw new Error(`cannot read package manifest ${path}`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(`invalid package manifest ${path}`);
    }
    const value = parsed as Partial<PackageManifest>;
    if (!isParaxPackageName(value.name)
        || typeof value.version !== "string"
        || !/^\d+\.\d+\.\d+$/.test(value.version)
        || typeof value.description !== "string"
        || value.description.trim() === "") {
        throw new Error(`invalid ParaX package identity ${path}`);
    }
    return {
        name: value.name,
        version: value.version,
        description: value.description,
    };
}

/**
 * 解析所有权记录中的安装来源
 * @param value 原始 installation 字段
 */
function parseInstallation(value: unknown): ActiveInstallation | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return null;
    }
    const installation = value as Record<string, unknown>;
    if (installation.method === "git"
        && typeof installation.source === "string"
        && installation.source.trim() !== "") {
        return {method: "git", source: resolve(installation.source)};
    }
    if (installation.method === "npm"
        && (installation.mode === "global" || installation.mode === "npx")) {
        return {method: "npm", mode: installation.mode};
    }
    if (installation.method === "package") {
        return {method: "npm", mode: "global"};
    }
    return null;
}

/**
 * 读取一个宿主的安装来源并兼容旧 npm 所有权记录
 * @param host 宿主配置
 */
function ownedHost(host: HostConfig): OwnedHost | null {
    if (!isOwnedRuntime(host)) {
        return null;
    }
    const root = runtimeRoot(host);
    const markerPath = join(root, ".parax-owned.json");
    let marker: Record<string, unknown> | null = null;
    try {
        const parsed = JSON.parse(readFileSync(markerPath, "utf8")) as unknown;
        marker = parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? parsed as Record<string, unknown>
            : null;
    } catch {}
    if (marker && !isParaxPackageName(marker.package)) {
        throw new Error(`invalid ownership marker ${markerPath}`);
    }
    const installation = parseInstallation(marker?.installation)
        ?? {method: "npm" as const, mode: "global" as const};
    return {host, root, installation};
}

/**
 * 确认所有已安装宿主来自同一种安装方式
 * @param hosts 已安装宿主
 */
function commonInstallation(hosts: readonly OwnedHost[]): ActiveInstallation {
    const keys = hosts.map(({installation}) => installation.method === "git"
        ? `git:${installation.source}`
        : `npm:${installation.mode}`);
    if (new Set(keys).size !== 1) {
        throw new Error(`owned host installations disagree: ${keys.join(", ")}`);
    }
    return hosts[0]!.installation;
}

/**
 * 执行外部命令并只返回退出码与标准输出
 * @param command 命令及参数
 * @param cwd 工作目录
 * @param env 环境变量增量
 */
function command(
    command: string[],
    cwd: string,
    env: Readonly<Record<string, string>> = {},
): CommandResult {
    const result = Bun.spawnSync(command, {
        cwd,
        env: {...process.env, ...env},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {exitCode: result.exitCode, stdout: result.stdout.toString().trim()};
}

/**
 * 运行必须成功的命令
 * @param label 失败说明
 * @param argv 命令及参数
 * @param cwd 工作目录
 * @param env 环境变量增量
 */
function requireCommand(
    label: string,
    argv: string[],
    cwd: string,
    env: Readonly<Record<string, string>> = {},
): string {
    const result = command(argv, cwd, env);
    if (result.exitCode !== 0) {
        throw new Error(`${label} failed with exit ${result.exitCode}`);
    }
    return result.stdout;
}

/**
 * 比较只含数字的三段式版本号
 * @param left 左侧版本
 * @param right 右侧版本
 */
function compareVersions(left: string, right: string): number {
    const a = left.split(".").map(Number);
    const b = right.split(".").map(Number);
    for (let index = 0; index < 3; index++) {
        if (a[index]! !== b[index]!) {
            return a[index]! - b[index]!;
        }
    }
    return 0;
}

/**
 * 核对 npm 远端身份并返回最新版本
 * @param local 当前包身份
 * @param cwd 命令工作目录
 */
function verifiedNpmVersion(local: PackageManifest, cwd: string): string {
    const description = requireCommand(
        "npm package identity check",
        ["npm", "view", local.name, "description"],
        cwd,
    );
    if (description !== local.description) {
        throw new Error("npm package identity could not be verified");
    }
    const version = requireCommand(
        "npm version check",
        ["npm", "view", local.name, "version"],
        cwd,
    );
    if (!/^\d+\.\d+\.\d+$/.test(version)) {
        throw new Error("npm returned an invalid ParaX version");
    }
    return version;
}

/**
 * 在改写前备份所有耐久运行时
 * @param hosts 已安装宿主
 */
function backupRuntimes(hosts: readonly OwnedHost[]): RuntimeBackup[] {
    const backups: RuntimeBackup[] = [];
    try {
        for (const {root} of hosts) {
            const backup = join(
                dirname(root),
                `.${basename(root)}.parax-upgrade-backup-${process.pid}-${randomUUID()}`,
            );
            cpSync(root, backup, {
                recursive: true,
                force: false,
                errorOnExist: true,
                preserveTimestamps: true,
            });
            backups.push({root, backup});
        }
        return backups;
    } catch (error) {
        for (const {backup} of backups) {
            rmSync(backup, {recursive: true, force: true});
        }
        throw new Error(`could not back up the current runtime: ${(error as Error).message}`);
    }
}

/**
 * 删除升级成功后不再需要的备份
 * @param backups 运行时备份
 */
function discardBackups(backups: readonly RuntimeBackup[]): void {
    for (const {backup} of backups) {
        rmSync(backup, {recursive: true, force: true});
    }
}

/**
 * 在更新失败后恢复全部旧运行时
 * @param backups 运行时备份
 */
function restoreBackups(backups: readonly RuntimeBackup[]): void {
    const failures: string[] = [];
    for (const {root, backup} of backups) {
        try {
            rmSync(root, {recursive: true, force: true});
            renameSync(backup, root);
        } catch (error) {
            failures.push(`${root}: ${(error as Error).message}`);
        }
    }
    if (failures.length > 0) {
        throw new Error(`runtime restore failed for ${failures.join("; ")}`);
    }
}

/**
 * 核验更新后的运行时版本和安装来源
 * @param hosts 已安装宿主
 * @param version 目标版本
 * @param installation 预期安装来源
 */
function verifyRepairedRuntimes(
    hosts: readonly OwnedHost[],
    version: string,
    installation: ActiveInstallation,
): void {
    const expected = installation.method === "git"
        ? `git:${installation.source}`
        : `npm:${installation.mode}`;
    for (const {host, root} of hosts) {
        const manifest = readManifest(join(root, "package.json"));
        if (manifest.version !== version) {
            throw new Error(`${host.name} runtime stayed on ${manifest.version}, expected ${version}`);
        }
        const marker = JSON.parse(readFileSync(join(root, ".parax-owned.json"), "utf8")) as {
            installation?: unknown;
        };
        const actual = parseInstallation(marker.installation);
        const key = actual?.method === "git"
            ? `git:${actual.source}`
            : actual?.method === "npm"
                ? `npm:${actual.mode}`
                : "invalid";
        if (key !== expected) {
            throw new Error(`${host.name} runtime changed installation mode to ${key}`);
        }
    }
}

/**
 * 写入升级成功标记并清除旧检查状态
 * @param oldVersion 升级前版本
 */
function recordSuccess(oldVersion: string): void {
    mkdirSync(STATE_ROOT, {recursive: true});
    writeFileSync(join(STATE_ROOT, "just-upgraded-from"), `${oldVersion}\n`);
    rmSync(join(STATE_ROOT, "last-update-check"), {force: true});
    rmSync(join(STATE_ROOT, "update-snoozed"), {force: true});
}

/**
 * 用备份包住会改写耐久运行时的升级步骤
 * @param hosts 已安装宿主
 * @param action 升级与运行时更新动作
 */
function withRuntimeRollback(hosts: readonly OwnedHost[], action: () => void): void {
    const backups = backupRuntimes(hosts);
    try {
        action();
        discardBackups(backups);
    } catch (error) {
        try {
            restoreBackups(backups);
        } catch (restoreError) {
            throw new Error(`${(error as Error).message}; ${(restoreError as Error).message}`);
        }
        throw new Error(`${(error as Error).message}; previous runtime restored`);
    }
}

/**
 * 按原 npm 模式升级并更新宿主
 * @param hosts 已安装宿主
 * @param installation npm 安装来源
 * @param local 当前包身份
 */
function upgradeNpm(
    hosts: readonly OwnedHost[],
    installation: Extract<RuntimeInstallation, {method: "npm"}>,
    local: PackageManifest,
): void {
    const cwd = process.cwd();
    const remoteVersion = verifiedNpmVersion(local, cwd);
    if (compareVersions(remoteVersion, local.version) <= 0) {
        process.stdout.write(`PARAX_ALREADY_CURRENT ${local.version} ${remoteVersion}\n`);
        return;
    }

    withRuntimeRollback(hosts, () => {
        if (installation.mode === "global") {
            requireCommand(
                "global npm install",
                ["npm", "install", "--global", `${local.name}@latest`],
                cwd,
            );
            const npmRoot = requireCommand("npm global root", ["npm", "root", "--global"], cwd);
            const packageRoot = join(npmRoot, local.name);
            const next = readManifest(join(packageRoot, "package.json"));
            if (next.description !== local.description || next.version !== remoteVersion) {
                throw new Error("installed npm package does not match the verified release");
            }
            requireCommand(
                "host repair",
                [process.execPath, join(packageRoot, "setup.ts"), "--repair", "--quiet"],
                cwd,
                {PARAX_INSTALL_METHOD: "npm", PARAX_INSTALL_MODE: "global"},
            );
        } else {
            requireCommand(
                "npx host repair",
                [
                    "npx", "--yes", `--package=${local.name}@latest`,
                    "parax", "setup", "--repair", "--quiet",
                ],
                cwd,
                {PARAX_INSTALL_METHOD: "npm", PARAX_INSTALL_MODE: "npx"},
            );
        }
        verifyRepairedRuntimes(hosts, remoteVersion, installation);
    });
    recordSuccess(local.version);
    process.stdout.write(
        `PARAX_UPGRADE_OK npm:${installation.mode} ${local.version} ${remoteVersion}\n`,
    );
}

/**
 * 读取 Git 仓库中的指定文件
 * @param source Git 安装源
 * @param revision 提交
 * @param path 仓库内路径
 */
function gitFile(source: string, revision: string, path: string): string {
    return requireCommand("Git release inspection", ["git", "show", `${revision}:${path}`], source);
}

/**
 * 对干净的 Git 安装源执行快进升级
 * @param hosts 已安装宿主
 * @param installation Git 安装来源
 * @param local 当前包身份
 */
function upgradeGit(
    hosts: readonly OwnedHost[],
    installation: Extract<RuntimeInstallation, {method: "git"}>,
    local: PackageManifest,
): void {
    const source = installation.source;
    if (!existsSync(join(source, ".git"))) {
        throw new Error(`verified Git source is missing: ${source}`);
    }
    const sourceManifest = readManifest(join(source, "package.json"));
    if (sourceManifest.name !== local.name || sourceManifest.description !== local.description) {
        throw new Error("Git source package identity does not match the installed runtime");
    }
    if (requireCommand("Git status", ["git", "status", "--porcelain"], source) !== "") {
        throw new Error("Git source is dirty; commit or stash the changes before upgrading");
    }
    const upstream = requireCommand(
        "Git upstream lookup",
        ["git", "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"],
        source,
    );
    const match = /^([^/]+)\/(.+)$/.exec(upstream);
    if (!match) {
        throw new Error(`unsupported Git upstream ${upstream}`);
    }
    const [, remote, branch] = match;
    requireCommand("Git fetch", ["git", "fetch", "--no-tags", remote!, branch!], source);
    const current = requireCommand("Git HEAD lookup", ["git", "rev-parse", "HEAD"], source);
    const next = requireCommand("Git fetched commit lookup", ["git", "rev-parse", "FETCH_HEAD"], source);
    if (current === next) {
        process.stdout.write(`PARAX_ALREADY_CURRENT ${local.version} ${local.version}\n`);
        return;
    }
    const ancestry = command(["git", "merge-base", "--is-ancestor", current, next], source);
    if (ancestry.exitCode !== 0) {
        throw new Error("Git source cannot be updated by fast-forward");
    }
    const nextManifest = JSON.parse(gitFile(source, next, "package.json")) as PackageManifest;
    if (!isParaxPackageName(nextManifest.name)
        || nextManifest.name !== local.name
        || nextManifest.description !== local.description
        || typeof nextManifest.version !== "string"
        || !/^\d+\.\d+\.\d+$/.test(nextManifest.version)
        || compareVersions(nextManifest.version, local.version) <= 0) {
        throw new Error("fetched Git commit is not a newer verified ParaX release");
    }

    withRuntimeRollback(hosts, () => {
        requireCommand("Git fast-forward", ["git", "merge", "--ff-only", next], source);
        requireCommand(
            "Git host repair",
            [join(source, "setup"), "--repair", "--quiet"],
            source,
        );
        verifyRepairedRuntimes(hosts, nextManifest.version, installation);
    });
    recordSuccess(local.version);
    process.stdout.write(
        `PARAX_UPGRADE_OK git ${local.version} ${nextManifest.version}\n`,
    );
}

/**
 * 识别当前安装并分派升级方式
 */
function main(): void {
    const args = process.argv.slice(2);
    if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
        process.stdout.write(`${HELP}\n`);
        return;
    }
    if (args.length > 0) {
        throw new Error(`unknown argument '${args[0]}'`);
    }
    const hosts = ALL_HOST_CONFIGS.map(ownedHost).filter((host): host is OwnedHost => host !== null);
    if (hosts.length === 0) {
        throw new Error("no parax-owned host installation found; run parax setup first");
    }
    const installation = commonInstallation(hosts);
    const local = readManifest(join(hosts[0]!.root, "package.json"));
    for (const host of hosts.slice(1)) {
        const candidate = readManifest(join(host.root, "package.json"));
        if (candidate.name !== local.name
            || candidate.version !== local.version
            || candidate.description !== local.description) {
            throw new Error("owned host runtimes disagree on package identity or version");
        }
    }
    if (installation.method === "git") {
        upgradeGit(hosts, installation, local);
    } else {
        upgradeNpm(hosts, installation, local);
    }
}

if (import.meta.main) {
    try {
        main();
    } catch (error) {
        process.stderr.write(`parax upgrade failed: ${(error as Error).message}\n`);
        process.exitCode = 1;
    }
}
