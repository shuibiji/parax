#!/usr/bin/env bun
/**
 * @fileoverview 按原安装方式升级受管的 ParaX 运行时
 */
import {cancel, intro, note, outro, spinner} from "@clack/prompts";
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

import {ALL_HOST_CONFIGS} from "../hosts";
import {withFileLock, writeFileAtomic} from "../lib/file-transaction.ts";
import {
    isOwnedRuntime,
    isParaxPackageName,
    runtimeRoot,
    type RuntimeInstallation,
} from "../lib/runtime-ownership.ts";
import type {HostConfig} from "../scripts/host-config.ts";
import {uiText} from "../lib/ui-locale.ts";

// ParaX 状态根目录
const STATE_ROOT = resolve(
    process.env["PARAX_STATE_ROOT"] ?? join(process.env.HOME ?? homedir(), ".parax"),
);
// 三段版本号的规范格式
const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
// 是否展示面向用户的交互终端界面
const HUMAN_TUI = Boolean(process.stdin.isTTY && process.stdout.isTTY);
// CLI 帮助文本
const HELP = [
    "Usage: parax upgrade",
    "",
    "Upgrade ParaX using the installation mode recorded by setup.",
    "Git sources must be clean and are updated by fast-forward only.",
].join("\n");

// 升级校验所需的包身份
interface PackageManifest {
    name: string;
    version: string;
    description: string;
}

// 可升级的持久安装方式
type ActiveInstallation = Exclude<RuntimeInstallation, {method: "package"}>;

// 已确认归属 ParaX 的宿主运行时
interface OwnedHost {
    host: HostConfig;
    root: string;
    installation: ActiveInstallation;
}

// 单个运行时的备份路径
interface RuntimeBackup {
    root: string;
    backup: string;
}

// 外部命令的简化结果
interface CommandResult {
    exitCode: number;
    stdout: string;
}

/**
 * 读取升级所需的包身份字段
 *
 * @param path package.json 路径
 * @returns 校验后的包身份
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
    if (
        !isParaxPackageName(value.name)
        || typeof value.version !== "string"
        || !VERSION_PATTERN.test(value.version)
        || typeof value.description !== "string"
        || value.description.trim() === ""
    ) {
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
 *
 * @param value 原始 installation 字段
 * @returns 可升级的安装来源，无法识别时返回 null
 */
function parseInstallation(value: unknown): ActiveInstallation | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        return null;
    }
    const installation = value as Record<string, unknown>;
    if (
        installation.method === "git"
        && typeof installation.source === "string"
        && installation.source.trim() !== ""
    ) {
        return {method: "git", source: resolve(installation.source)};
    }
    if (
        installation.method === "npm"
        && (installation.mode === "global" || installation.mode === "npx")
    ) {
        return {method: "npm", mode: installation.mode};
    }
    if (installation.method === "package") {
        return {method: "npm", mode: "global"};
    }
    return null;
}

/**
 * 读取宿主的安装来源并兼容旧 npm 所有权记录
 *
 * @param host 宿主配置
 * @returns 已确认归属的宿主，未安装时返回 null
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
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            marker = parsed as Record<string, unknown>;
        }
    } catch {
        // 旧版所有权记录缺少安装来源时采用全局 npm 安装
    }
    if (marker && !isParaxPackageName(marker.package)) {
        throw new Error(`invalid ownership marker ${markerPath}`);
    }
    const installation = parseInstallation(marker?.installation)
        ?? {method: "npm" as const, mode: "global" as const};
    return {host, root, installation};
}

/**
 * 确认所有已安装宿主采用同一种安装方式
 *
 * @param hosts 已安装宿主
 * @returns 共同的安装来源
 */
function commonInstallation(hosts: readonly OwnedHost[]): ActiveInstallation {
    const keys = hosts.map(({installation}) => {
        if (installation.method === "git") {
            return `git:${installation.source}`;
        }
        return `npm:${installation.mode}`;
    });
    if (new Set(keys).size !== 1) {
        throw new Error(`owned host installations disagree: ${keys.join(", ")}`);
    }
    return hosts[0]!.installation;
}

/**
 * 执行外部命令并收集退出码与标准输出
 *
 * @param command 命令及参数
 * @param cwd 工作目录
 * @param env 环境变量增量
 * @returns 命令退出码和标准输出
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
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString().trim(),
    };
}

/**
 * 运行必须成功的外部命令
 *
 * @param label 失败说明
 * @param argv 命令及参数
 * @param cwd 工作目录
 * @param env 环境变量增量
 * @returns 去除首尾空白后的标准输出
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
 *
 * @param left 左侧版本
 * @param right 右侧版本
 * @returns 左侧较新时为正数，较旧时为负数，相等时为零
 */
function compareVersions(left: string, right: string): number {
    const leftSegments = left.split(".").map(Number);
    const rightSegments = right.split(".").map(Number);
    for (let index = 0; index < 3; index++) {
        if (leftSegments[index]! !== rightSegments[index]!) {
            return leftSegments[index]! - rightSegments[index]!;
        }
    }
    return 0;
}

/**
 * 输出已经处于最新版本的结果
 *
 * @param localVersion 当前版本
 * @param remoteVersion 已验证的远端版本
 */
function reportAlreadyCurrent(localVersion: string, remoteVersion: string): void {
    if (HUMAN_TUI) {
        outro(uiText("upgrade.current", {version: localVersion}));
        return;
    }
    process.stdout.write(`PARAX_ALREADY_CURRENT ${localVersion} ${remoteVersion}\n`);
}

/**
 * 输出升级成功结果
 *
 * @param source 安装来源
 * @param oldVersion 升级前版本
 * @param newVersion 升级后版本
 */
function reportUpgradeSuccess(source: string, oldVersion: string, newVersion: string): void {
    if (HUMAN_TUI) {
        outro(uiText("upgrade.complete", {
            source,
            oldVersion,
            newVersion,
        }));
        return;
    }
    process.stdout.write(`PARAX_UPGRADE_OK ${source} ${oldVersion} ${newVersion}\n`);
}

/**
 * 在交互终端中展示一个同步升级步骤
 *
 * @param label 进行中的步骤说明
 * @param success 步骤成功说明
 * @param operation 实际升级操作
 * @returns 升级操作结果
 */
function upgradeStep<T>(label: string, success: string, operation: () => T): T {
    if (!HUMAN_TUI) {
        return operation();
    }
    const progress = spinner();
    progress.start(label);
    try {
        const result = operation();
        progress.stop(success);
        return result;
    } catch (error) {
        progress.stop(uiText("setup.stepFailed", {label}));
        throw error;
    }
}

/**
 * 核对 npm 远端身份并读取最新版本
 *
 * @param local 当前包身份
 * @param cwd 命令工作目录
 * @returns 经过身份校验的远端版本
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
    if (!VERSION_PATTERN.test(version)) {
        throw new Error("npm returned an invalid ParaX version");
    }
    return version;
}

/**
 * 在改写前备份所有持久运行时
 *
 * @param hosts 已安装宿主
 * @returns 已创建的运行时备份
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
 *
 * @param backups 运行时备份
 */
function discardBackups(backups: readonly RuntimeBackup[]): void {
    for (const {backup} of backups) {
        rmSync(backup, {recursive: true, force: true});
    }
}

/**
 * 在更新失败后恢复全部旧运行时
 *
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
 *
 * @param hosts 已安装宿主
 * @param version 目标版本
 * @param installation 预期安装来源
 */
function verifyRepairedRuntimes(
    hosts: readonly OwnedHost[],
    version: string,
    installation: ActiveInstallation,
): void {
    let expected: string;
    if (installation.method === "git") {
        expected = `git:${installation.source}`;
    } else {
        expected = `npm:${installation.mode}`;
    }
    for (const {host, root} of hosts) {
        const manifest = readManifest(join(root, "package.json"));
        if (manifest.version !== version) {
            throw new Error(`${host.name} runtime stayed on ${manifest.version}, expected ${version}`);
        }
        const marker = JSON.parse(readFileSync(join(root, ".parax-owned.json"), "utf8")) as {
            installation?: unknown;
        };
        const actual = parseInstallation(marker.installation);
        let key = "invalid";
        if (actual?.method === "git") {
            key = `git:${actual.source}`;
        } else if (actual?.method === "npm") {
            key = `npm:${actual.mode}`;
        }
        if (key !== expected) {
            throw new Error(`${host.name} runtime changed installation mode to ${key}`);
        }
    }
}

/**
 * 原子写入升级成功标记并清除旧检查状态
 * @param oldVersion 升级前版本
 */
function recordSuccess(oldVersion: string): void {
    if (!VERSION_PATTERN.test(oldVersion)) {
        throw new Error(`invalid previous ParaX version '${oldVersion}'`);
    }
    const cacheFile = join(STATE_ROOT, "last-update-check");
    withFileLock(cacheFile, "parax update state", () => {
        writeFileAtomic(join(STATE_ROOT, "just-upgraded-from"), `${oldVersion}\n`);
        rmSync(cacheFile, {force: true});
        rmSync(join(STATE_ROOT, "update-snoozed"), {force: true});
    });
}

/**
 * 用备份包住会改写持久运行时的升级步骤
 *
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
 *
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
    const remoteVersion = upgradeStep(
        uiText("upgrade.checkingNpm"),
        uiText("upgrade.npmChecked"),
        () => verifiedNpmVersion(local, cwd),
    );
    if (compareVersions(remoteVersion, local.version) <= 0) {
        reportAlreadyCurrent(local.version, remoteVersion);
        return;
    }

    upgradeStep(
        uiText("upgrade.installing"),
        uiText("upgrade.installed"),
        () => withRuntimeRollback(hosts, () => {
            if (installation.mode === "global") {
                requireCommand(
                    "global npm install",
                    ["npm", "install", "--global", `${local.name}@latest`],
                    cwd,
                );
                const npmRoot = requireCommand(
                    "npm global root",
                    ["npm", "root", "--global"],
                    cwd,
                );
                const packageRoot = join(npmRoot, local.name);
                const next = readManifest(join(packageRoot, "package.json"));
                if (next.description !== local.description || next.version !== remoteVersion) {
                    throw new Error("installed npm package does not match the verified release");
                }
                requireCommand(
                    "host repair",
                    [process.execPath, join(packageRoot, "setup.ts"), "--repair", "--quiet"],
                    cwd,
                    {
                        PARAX_INSTALL_METHOD: "npm",
                        PARAX_INSTALL_MODE: "global",
                    },
                );
            } else {
                requireCommand(
                    "npx host repair",
                    [
                        "npx",
                        "--yes",
                        `--package=${local.name}@latest`,
                        "parax",
                        "setup",
                        "--repair",
                        "--quiet",
                    ],
                    cwd,
                    {
                        PARAX_INSTALL_METHOD: "npm",
                        PARAX_INSTALL_MODE: "npx",
                    },
                );
            }
            verifyRepairedRuntimes(hosts, remoteVersion, installation);
        }),
    );
    recordSuccess(local.version);
    reportUpgradeSuccess(`npm:${installation.mode}`, local.version, remoteVersion);
}

/**
 * 读取 Git 仓库中的指定文件
 *
 * @param source Git 安装源
 * @param revision 提交
 * @param path 仓库内路径
 * @returns 指定提交中的文件内容
 */
function gitFile(source: string, revision: string, path: string): string {
    return requireCommand("Git release inspection", ["git", "show", `${revision}:${path}`], source);
}

/**
 * 对干净的 Git 安装源执行快进升级
 *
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
    const inspected = upgradeStep(
        uiText("upgrade.checkingGit"),
        uiText("upgrade.gitChecked"),
        () => {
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
            const next = requireCommand(
                "Git fetched commit lookup",
                ["git", "rev-parse", "FETCH_HEAD"],
                source,
            );
            if (current === next) {
                return {current, next, nextManifest: null};
            }
            const ancestry = command(["git", "merge-base", "--is-ancestor", current, next], source);
            if (ancestry.exitCode !== 0) {
                throw new Error("Git source cannot be updated by fast-forward");
            }
            const nextManifest = JSON.parse(gitFile(source, next, "package.json")) as PackageManifest;
            if (
                !isParaxPackageName(nextManifest.name)
                || nextManifest.name !== local.name
                || nextManifest.description !== local.description
                || typeof nextManifest.version !== "string"
                || !VERSION_PATTERN.test(nextManifest.version)
                || compareVersions(nextManifest.version, local.version) <= 0
            ) {
                throw new Error("fetched Git commit is not a newer verified ParaX release");
            }
            return {current, next, nextManifest};
        },
    );
    if (inspected.nextManifest === null) {
        reportAlreadyCurrent(local.version, local.version);
        return;
    }
    const {next, nextManifest} = inspected;

    upgradeStep(
        uiText("upgrade.installing"),
        uiText("upgrade.installed"),
        () => withRuntimeRollback(hosts, () => {
            requireCommand("Git fast-forward", ["git", "merge", "--ff-only", next], source);
            requireCommand(
                "Git host repair",
                [join(source, "setup"), "--repair", "--quiet"],
                source,
            );
            verifyRepairedRuntimes(hosts, nextManifest.version, installation);
        }),
    );
    recordSuccess(local.version);
    reportUpgradeSuccess("git", local.version, nextManifest.version);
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
    const hosts = ALL_HOST_CONFIGS
        .map(ownedHost)
        .filter((host): host is OwnedHost => host !== null);
    if (hosts.length === 0) {
        throw new Error("no parax-owned host installation found; run parax setup first");
    }
    const installation = commonInstallation(hosts);
    const local = readManifest(join(hosts[0]!.root, "package.json"));
    for (const host of hosts.slice(1)) {
        const candidate = readManifest(join(host.root, "package.json"));
        if (
            candidate.name !== local.name
            || candidate.version !== local.version
            || candidate.description !== local.description
        ) {
            throw new Error("owned host runtimes disagree on package identity or version");
        }
    }
    if (HUMAN_TUI) {
        let source: string;
        if (installation.method === "git") {
            source = uiText("upgrade.source.git");
        } else if (installation.mode === "global") {
            source = uiText("upgrade.source.npmGlobal");
        } else {
            source = uiText("upgrade.source.npx");
        }
        intro(uiText("upgrade.title"));
        note(uiText("upgrade.status", {
            version: local.version,
            source,
            hosts: hosts.map(({host}) => host.displayName).join(", "),
        }), uiText("upgrade.currentInstallation"));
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
        if (HUMAN_TUI) {
            cancel(uiText("upgrade.failed", {error: (error as Error).message}));
        } else {
            process.stderr.write(`parax upgrade failed: ${(error as Error).message}\n`);
        }
        process.exitCode = 1;
    }
}
