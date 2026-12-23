#!/usr/bin/env bun
/**
 * @fileoverview 按原安装方式升级受管的 ParaX 运行时
 */
import {cancel, intro, note, outro, spinner} from "@clack/prompts";
import {randomUUID} from "node:crypto";
import {
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    renameSync,
    rmSync,
} from "node:fs";
import {homedir} from "node:os";
import {basename, dirname, join, resolve} from "node:path";

import {ALL_HOST_CONFIGS} from "../hosts";
import {codexMarketplaceRoot, legacyCodexRuntimeRoot} from "../lib/platform/codex-plugin.ts";
import {withFileLock, writeFileAtomic} from "../lib/atomic-file.ts";
import {
    agyPluginRoot,
    assertAgyPluginAvailable,
    pathEntryExists,
    readRuntimeOwnership,
    releaseBaseUrl,
    RUNTIME_OWNERSHIP_FILE,
    runtimeRoot,
    type RuntimeInstallation,
    UPDATE_STATE_FILES,
} from "../lib/platform/ownership.ts";
import {VERSION_PATTERN} from "../lib/artifacts/version-artifact.ts";
import type {HostConfig} from "../scripts/host-config.ts";

// ParaX 状态根目录
const configuredRoot = process.env["PARAX_STATE_ROOT"];
const STATE_ROOT = resolve(
    configuredRoot?.trim() ? configuredRoot : join(process.env.HOME ?? homedir(), ".parax"),
);
// Setup Repair 支持的旧 Codex 安装目录
const LEGACY_CODEX_RUNTIME_ROOT = legacyCodexRuntimeRoot();
// 是否展示面向用户的交互终端界面
const HUMAN_TUI = Boolean(process.stdin.isTTY && process.stdout.isTTY);
// CLI 帮助文本
const HELP = [
    "Usage: parax upgrade [--version <X.Y.Z>] [--base-url <url>]",
    "",
    "Upgrade ParaX using the installation mode recorded by setup.",
    "Git sources must be clean and are updated by fast-forward only.",
].join("\n");

// 升级校验所需的包身份
interface PackageManifest {
    name: string;
    version: string;
}

// 已确认归属 ParaX 的宿主运行时
interface OwnedHost {
    host: HostConfig;
    root: string;
    installation: RuntimeInstallation;
    version: string;
}

// 单个运行时的备份路径
interface RuntimeBackup {
    root: string;
    backup: string | null;
}

// 外部命令的简化结果
interface CommandResult {
    exitCode: number;
    stdout: string;
    stderr: string;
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
        value.name !== "parax-skills"
        || typeof value.version !== "string"
        || !VERSION_PATTERN.test(value.version)
    ) {
        throw new Error(`invalid ParaX package identity ${path}`);
    }
    return {
        name: value.name,
        version: value.version,
    };
}

/**
 * 读取受管宿主的安装来源和实际版本
 * @param host 宿主配置
 * @param root 待核对的安装目录
 * @param marker 已读取的归属记录
 * @returns 已确认归属的宿主，目录不存在时返回 null
 */
function ownedHost(host: HostConfig, root = runtimeRoot(host), marker = readRuntimeOwnership(root)): OwnedHost | null {
    try {
        lstatSync(root);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            return null;
        }
        throw error;
    }
    const markerPath = join(root, RUNTIME_OWNERSHIP_FILE);
    if (!marker) {
        throw new Error(`invalid or unreadable ownership marker ${markerPath}`);
    }
    const installation = marker.installation;
    if (marker.package !== "parax-skills" || marker.host !== host.name) {
        throw new Error(`invalid ownership marker ${markerPath}`);
    }
    const manifest = readManifest(join(root, "package.json"));
    return {host, root, installation, version: manifest.version};
}

/**
 * 生成比较宿主来源所用的标识
 * @param installation 受管安装记录
 */
function sourceKey(installation: RuntimeInstallation): string {
    return installation.method === "git" ? `git:${installation.source}` : `release:${installation.baseUrl}`;
}

/**
 * 确认所有已安装宿主采用同一种安装方式
 *
 * @param hosts 已安装宿主
 * @returns 共同的安装来源
 */
function commonInstallation(hosts: readonly OwnedHost[]): RuntimeInstallation {
    const keys = hosts.map(({installation}) => sourceKey(installation));
    if (new Set(keys).size !== 1) {
        throw new Error(`owned host installations disagree: ${keys.join(", ")}`);
    }
    return hosts[0]!.installation;
}

/**
 * 执行外部命令并收集退出码和输出
 *
 * @param argv 命令及参数
 * @param cwd 工作目录
 * @param env 环境变量增量
 * @returns 命令退出码、标准输出和错误输出
 */
function command(
    argv: string[],
    cwd: string,
    env: Readonly<Record<string, string>> = {},
): CommandResult {
    const result = Bun.spawnSync(argv, {
        cwd,
        env: {...process.env, ...env},
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
    });
    return {
        exitCode: result.exitCode,
        stdout: result.stdout.toString().trim(),
        stderr: result.stderr.toString().trim(),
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
        throw new Error(`${label} failed with exit ${result.exitCode}${result.stderr ? `: ${result.stderr}` : ""}`);
    }
    // 两种安装方式的 Repair 成功后仍可能报告模型回退
    if (env.PARAX_INSTALL_METHOD && result.stderr) {
        console.warn(result.stderr);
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
        outro(`ParaX ${localVersion} is already current (verified target: ${remoteVersion})`);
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
        const change = compareVersions(newVersion, oldVersion);
        let outcome: string;
        if (change === 0) {
            outcome = `repaired at ${newVersion}`;
        } else {
            const action = change < 0 ? "downgraded" : "upgraded";
            outcome = `${action} from ${oldVersion} to ${newVersion}`;
        }
        outro(`ParaX ${outcome} using ${source}`);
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
async function upgradeStep<T>(label: string, success: string, operation: () => T | Promise<T>): Promise<T> {
    if (!HUMAN_TUI) {
        return operation();
    }
    const progress = spinner();
    progress.start(label);
    try {
        const result = await operation();
        progress.stop(success);
        return result;
    } catch (error) {
        progress.stop(`${label} failed`);
        throw error;
    }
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
        const roots = new Set(hosts.flatMap(({host, root}) => [root, runtimeRoot(host)]));
        if (hosts.some(({host}) => host.name === "agy")) {
            assertAgyPluginAvailable();
            roots.add(agyPluginRoot());
        }
        for (const root of roots) {
            if (!existsSync(root)) {
                backups.push({root, backup: null});
                continue;
            }
            const backup = join(
                dirname(root),
                `.${basename(root)}.parax-upgrade-backup-${process.pid}-${randomUUID()}`,
            );
            backups.push({root, backup});
            cpSync(root, backup, {
                recursive: true,
                force: false,
                errorOnExist: true,
                preserveTimestamps: true,
            });
        }
        return backups;
    } catch (error) {
        discardBackups(backups);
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
        if (backup === null) {
            continue;
        }
        try {
            rmSync(backup, {recursive: true, force: true});
        } catch (error) {
            console.warn(`parax upgrade: backup retained at ${backup}: ${(error as Error).message}`);
        }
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
            if (backup !== null) {
                renameSync(backup, root);
            }
        } catch (error) {
            failures.push(`${root} (${backup === null ? "created during repair" : `backup ${backup}`}): ${(error as Error).message}`);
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
    installation: RuntimeInstallation,
): void {
    const expected = sourceKey(installation);
    for (const host of new Set(hosts.map((entry) => entry.host))) {
        const repaired = ownedHost(host);
        if (!repaired || repaired.version !== version) {
            throw new Error(`${host.name} runtime did not reach the verified version ${version}`);
        }
        if (host.name === "agy") {
            const plugin = agyPluginRoot();
            const manifest = JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8"));
            if (readRuntimeOwnership(plugin)?.host !== "agy" || manifest.name !== "parax" || manifest.version !== version) {
                throw new Error(`AGY plugin did not reach the verified version ${version}`);
            }
        }
        const key = sourceKey(repaired.installation);
        if (key !== expected) {
            throw new Error(`${host.name} runtime changed installation mode to ${key}`);
        }
    }
    for (const {host, root} of hosts) {
        if (root !== runtimeRoot(host) && existsSync(root)) {
            throw new Error(`legacy runtime was not removed: ${root}`);
        }
    }
}

/**
 * 根据换版方向维护通知与缓存
 * @param oldVersion 切换前版本
 * @param version 目标版本
 */
function recordSuccess(oldVersion: string, version: string): void {
    if (version === oldVersion) {
        return;
    }
    const cacheFile = join(STATE_ROOT, UPDATE_STATE_FILES.cache);
    withFileLock(cacheFile, "parax update state", () => {
        const marker = join(STATE_ROOT, UPDATE_STATE_FILES.marker);
        if (compareVersions(version, oldVersion) > 0) {
            writeFileAtomic(marker, `${oldVersion}\n`);
        } else {
            rmSync(marker, {force: true});
        }
        rmSync(cacheFile, {force: true});
        rmSync(join(STATE_ROOT, UPDATE_STATE_FILES.snooze), {force: true});
    });
}

/**
 * 用备份包住会改写持久运行时的升级步骤
 *
 * @param hosts 已安装宿主
 * @param action 升级与运行时更新动作
 */
async function withRuntimeRollback(hosts: readonly OwnedHost[], action: () => void | Promise<void>): Promise<RuntimeBackup[]> {
    // 升级必须迁走旧目录，缺少注销市场的命令时先停下
    if (hosts.some(({root}) => root === LEGACY_CODEX_RUNTIME_ROOT)
        && existsSync(codexMarketplaceRoot(LEGACY_CODEX_RUNTIME_ROOT)) && !Bun.which("codex")) {
        throw new Error("Install Codex CLI before upgrading so setup can remove the legacy marketplace registration.");
    }
    const backups = backupRuntimes(hosts);
    try {
        await action();
    } catch (error) {
        const unchanged = "package/source changes and other host registrations were not rolled back";
        try {
            restoreBackups(backups);
        } catch (restoreError) {
            throw new Error(`${(error as Error).message}; ${(restoreError as Error).message}; ${unchanged}`);
        }
        const restored = hosts.some(({host}) => host.name === "agy") ? "Runtime copies and the AGY plugin" : "Runtime copies";
        throw new Error(`${(error as Error).message}; only ${restored} were restored; ${unchanged}`);
    }
    return backups;
}

/**
 * 判断是否需要更新并防止降低其他宿主的版本
 * @param hosts 已安装宿主
 * @param local 最低的已安装版本
 * @param target 来源中核实的目标版本
 */
function upgradeRequired(hosts: readonly OwnedHost[], local: string, target: string): boolean {
    if (compareVersions(target, local) <= 0) {
        reportAlreadyCurrent(local, target);
        return false;
    }
    if (hosts.some((host) => compareVersions(host.version, target) > 0)) {
        throw new Error(`upgrading to ${target} would downgrade another installed Runtime`);
    }
    return true;
}

/**
 * 用新运行时检查并普通停止当前项目的旧浏览器
 * @param root 已验证的新运行时目录
 * @param version 新版本
 */
function retireOldBrowser(root: string, version: string): void {
    const cli = [process.execPath, join(root, "bin", "parax-browser.ts")];
    const env = {PARAX_STATE_ROOT: STATE_ROOT, PARAX_BROWSER_DAEMON_ONLY: "1"};
    const warning = "parax upgrade: browser check or stop was not completed: ";
    try {
        const status = JSON.parse(requireCommand("browser status", [...cli, "status"], process.cwd(), env));
        if (!status || status.ok !== true || typeof status.running !== "boolean") {
            return console.warn(`${warning}browser status is unknown`);
        }
        if (status.staleRecovered === true) {
            console.warn(
                "parax upgrade: browser registration was cleared; the original process may still be running."
                + " status/stop cannot identify it, and the next command is not proof of a version switch.",
            );
            return;
        }
        if (!status.running || status.runtimeVersion === version) {
            return;
        }
        if (typeof status.runtimeVersion !== "string" || !VERSION_PATTERN.test(status.runtimeVersion)
            || typeof status.active !== "boolean" || typeof status.stopping !== "boolean") {
            return console.warn(`${warning}browser status is unknown`);
        }
        if (status.stopping) {
            console.warn("parax upgrade: the old browser is stopping; its version switch is not yet confirmed.");
            return;
        }
        if (status.active) {
            console.warn(
                `parax upgrade: the registered browser still runs v${status.runtimeVersion};`
                + " run the ordinary browser stop command after the current work finishes.",
            );
            return;
        }
        const stopped = JSON.parse(requireCommand("browser stop", [...cli, "stop"], process.cwd(), env));
        if (!stopped || stopped.ok !== true || stopped.stopped !== true) {
            return console.warn(`${warning}browser stop did not confirm shutdown`);
        }
        console.log(`Stopped the old browser v${status.runtimeVersion}; the next browser command will start v${version}.`);
    } catch (error) {
        console.warn(`${warning}${(error as Error).message}`);
    }
}

/**
 * 安装核实后处理旧浏览器并发布本次结果
 * @param hosts 已更新的宿主
 * @param source 安装来源名称
 * @param oldVersion 升级前版本
 * @param version 已安装的新版本
 * @param backups 本次运行时备份
 */
function finishUpgrade(
    hosts: readonly OwnedHost[],
    source: string,
    oldVersion: string,
    version: string,
    backups: readonly RuntimeBackup[],
): void {
    retireOldBrowser(runtimeRoot(hosts[0]!.host), version);
    try {
        recordSuccess(oldVersion, version);
    } catch (error) {
        console.warn(`parax upgrade: installed v${version}, but upgrade notification state is incomplete: ${(error as Error).message}`);
    }
    discardBackups(backups);
    reportUpgradeSuccess(source, oldVersion, version);
}

/**
 * 从发布源下载指定文件
 * @param url 文件地址
 */
async function download(url: string): Promise<Response> {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Download failed: ${url} (HTTP ${response.status})`);
    }
    return response;
}

/**
 * 准备目标归档并修复已安装的宿主
 * @param hosts 已安装宿主
 * @param baseUrl 本次使用的发布基址
 * @param local 最低运行时版本
 * @param explicit 用户指定的目标版本
 */
async function upgradeRelease(hosts: readonly OwnedHost[], baseUrl: string, local: string, explicit?: string): Promise<void> {
    const version = explicit ?? (await (await download(`${baseUrl}/latest/download/VERSION`)).text()).trim();
    if (!explicit && !VERSION_PATTERN.test(version)) {
        throw new Error(`invalid release version: ${version}`);
    }
    if (!explicit && !upgradeRequired(hosts, local, version)) {
        return;
    }
    let install = join(homedir(), ".parax", "install");
    if (process.platform !== "win32") {
        const location = join(import.meta.dir, ".parax-install-root");
        install = existsSync(location) ? readFileSync(location, "utf8") : resolve(process.env.PARAX_INSTALL_ROOT || install);
    }
    const pointer = join(install, "current-version");
    let old = local;
    if (explicit && existsSync(pointer)) {
        old = readFileSync(pointer, "ascii").trim();
        if (!VERSION_PATTERN.test(old)) {
            throw new Error(`invalid current version at ${pointer}`);
        }
    }

    const releases = join(install, "releases");
    const target = join(releases, version);
    const cached = pathEntryExists(target);
    if (cached) {
        let matches = false;
        try {
            matches = readManifest(join(target, "package.json")).version === version;
        } catch {
            // 缺失或无效的清单也按目录冲突处理
        }
        if (!matches) {
            throw new Error(`Release conflict at ${target}: expected parax-skills ${version}.`);
        }
    }
    const backups = await withRuntimeRollback(hosts, async () => {
        if (!cached) {
            const stage = join(releases, `.staging.${version}.${process.pid}`);
            mkdirSync(releases, {recursive: true});
            mkdirSync(stage);
            try {
                const archive = join(stage, `parax-${version}.tar.gz`);
                await Bun.write(archive, await download(`${baseUrl}/download/v${version}/parax-${version}.tar.gz`));
                const tar = process.platform === "win32" && process.env.SystemRoot
                    ? join(process.env.SystemRoot, "System32", "tar.exe")
                    : "tar";
                requireCommand("release extraction", [tar, "-xzf", archive], stage);
                rmSync(archive);
                if (readManifest(join(stage, "package.json")).version !== version) {
                    throw new Error("release archive does not match the requested version");
                }
                renameSync(stage, target);
            } finally {
                rmSync(stage, {recursive: true, force: true});
            }
        }
        requireCommand(
            "host repair",
            [process.execPath, join(target, "setup.ts"), "--repair", "--quiet", ...(explicit ? ["--allow-downgrade"] : [])],
            target,
            {PARAX_INSTALL_METHOD: "release", PARAX_INSTALL_SOURCE: baseUrl},
        );
        verifyRepairedRuntimes(hosts, version, {method: "release", baseUrl});
        writeFileAtomic(pointer, `${version}\n`);
    });
    finishUpgrade(hosts, "release", old, version, backups);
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
async function upgradeGit(
    hosts: readonly OwnedHost[],
    installation: Extract<RuntimeInstallation, {method: "git"}>,
    local: PackageManifest,
): Promise<void> {
    const source = installation.source;
    if (!existsSync(join(source, ".git"))) {
        throw new Error(`verified Git source is missing: ${source}`);
    }
    readManifest(join(source, "package.json"));
    if (requireCommand("Git status", ["git", "status", "--porcelain"], source) !== "") {
        throw new Error("Git source is dirty; commit or stash the changes before upgrading");
    }
    const inspected = await upgradeStep(
        "Fetching the configured Git upstream",
        "Configured Git upstream checked",
        () => {
            const branch = requireCommand("Git branch lookup", ["git", "branch", "--show-current"], source);
            const remote = requireCommand("Git upstream lookup", ["git", "config", "--get", `branch.${branch}.remote`], source);
            const upstreamRef = requireCommand("Git upstream lookup", ["git", "config", "--get", `branch.${branch}.merge`], source);
            requireCommand("Git fetch", ["git", "fetch", "--no-tags", remote, upstreamRef], source);
            const current = requireCommand("Git HEAD lookup", ["git", "rev-parse", "HEAD"], source);
            const next = requireCommand(
                "Git fetched commit lookup",
                ["git", "rev-parse", "FETCH_HEAD"],
                source,
            );
            const ancestry = command(["git", "merge-base", "--is-ancestor", current, next], source);
            if (ancestry.exitCode !== 0) {
                throw new Error("Git source cannot be updated by fast-forward");
            }
            const nextManifest = JSON.parse(gitFile(source, next, "package.json")) as PackageManifest;
            if (
                !nextManifest || nextManifest.name !== local.name
                || typeof nextManifest.version !== "string"
                || !VERSION_PATTERN.test(nextManifest.version)
            ) {
                throw new Error("fetched Git commit is not a verified ParaX release");
            }
            return {current, next, nextManifest};
        },
    );
    const {current, next, nextManifest} = inspected;
    if (!upgradeRequired(hosts, local.version, nextManifest.version)) {
        return;
    }

    const backups = await upgradeStep(
        "Installing the verified ParaX upgrade",
        "ParaX runtime upgraded and verified",
        () => withRuntimeRollback(hosts, () => {
            if (current !== next) {
                requireCommand("Git fast-forward", ["git", "merge", "--ff-only", next], source);
            }
            requireCommand(
                "Git host repair",
                [process.execPath, join(source, "setup.ts"), "--repair", "--quiet"],
                source,
                {PARAX_INSTALL_METHOD: "git", PARAX_INSTALL_SOURCE: source},
            );
            verifyRepairedRuntimes(hosts, nextManifest.version, installation);
        }),
    );
    finishUpgrade(hosts, "git", local.version, nextManifest.version, backups);
}

/**
 * 识别当前安装并分派升级方式
 */
async function main(): Promise<void> {
    const args = process.argv.slice(2);
    if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
        process.stdout.write(`${HELP}\n`);
        return;
    }
    let version: string | undefined;
    let base: string | undefined;
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === "--version") {
            version = args[++i];
            if (!version || !VERSION_PATTERN.test(version)) {
                throw new Error("--version requires X.Y.Z");
            }
        } else if (arg === "--base-url") {
            base = releaseBaseUrl(args[++i] ?? "");
        } else {
            throw new Error(`unknown argument '${arg}'`);
        }
    }
    const hosts = ALL_HOST_CONFIGS
        .flatMap((host) => {
            const installations = [ownedHost(host)];
            if (host.name === "codex") {
                const legacy = readRuntimeOwnership(LEGACY_CODEX_RUNTIME_ROOT);
                if (legacy?.host === "codex") {
                    installations.push(ownedHost(host, LEGACY_CODEX_RUNTIME_ROOT, legacy));
                }
            }
            return installations;
        })
        .filter((host): host is OwnedHost => host !== null);
    if (hosts.length === 0) {
        throw new Error("no parax-owned host installation found; run parax setup first");
    }
    const installation = commonInstallation(hosts);
    const local: PackageManifest = {
        name: "parax-skills",
        version: hosts.reduce((lowest, host) => compareVersions(host.version, lowest) < 0 ? host.version : lowest, hosts[0]!.version),
    };
    if (HUMAN_TUI) {
        const source = installation.method === "git" ? "Git checkout" : "release archive";
        intro("Upgrade ParaX");
        note(
            `Version: ${local.version}\nSource: ${source}\nHosts: ${hosts.map(({host}) => host.displayName).join(", ")}`,
            "Current installation",
        );
    }
    if (installation.method === "git") {
        if (version) {
            throw new Error("--version is for release installs only; use git checkout <tag> && bun setup.ts --allow-downgrade");
        }
        if (base) {
            throw new Error("--base-url is for release installs only");
        }
        await upgradeGit(hosts, installation, local);
    } else {
        await upgradeRelease(hosts, base ?? installation.baseUrl, local.version, version);
    }
}

if (import.meta.main) {
    try {
        await main();
    } catch (error) {
        if (HUMAN_TUI) {
            cancel(`ParaX upgrade failed: ${(error as Error).message}`);
        } else {
            process.stderr.write(`parax upgrade failed: ${(error as Error).message}\n`);
        }
        process.exitCode = 1;
    }
}
