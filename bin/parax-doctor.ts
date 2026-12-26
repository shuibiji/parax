#!/usr/bin/env bun
/**
 * @fileoverview 只读诊断受管的 ParaX 安装、技能与宿主接线
 */
import {
    accessSync,
    constants,
    existsSync,
    lstatSync,
    readFileSync,
    readdirSync,
    statSync,
} from "node:fs";
import {homedir} from "node:os";
import {dirname, join, sep} from "node:path";
import {ALL_HOST_CONFIGS} from "../hosts";
import {probeBrowserChromiumDetailed} from "../lib/browser/browser-chromium.ts";
import {inspectClaudeRecovery} from "../lib/recovery/claude-recovery.ts";
import {inspectCodexHooks, isOwnedCodexSkill} from "../lib/platform/codex-hooks.ts";
import {readExternalRoutes} from "../lib/agents/routes.ts";
import {type AgentName, runtimeBinEnv} from "../lib/agents/driver.ts";
import {codexChildEnv} from "../lib/agents/codex.ts";
import {paraxStateRoot} from "../lib/config/settings.ts";
import {codexSkillsRoot, hostConfigRoot, readRoutingInstructions, routingInstructionPath} from "../lib/platform/skill-routing-files.ts";
import {
    codexPluginId,
    codexPluginPaths,
    legacyCodexPluginIdentity,
    legacyCodexRuntimeRoot,
    listCodexMarketplaces,
    listInstalledCodexPlugins,
    marketplaceMatches,
    pluginMatches,
} from "../lib/platform/codex-plugin.ts";
import {
    agyPluginRoot,
    codexHomeDir,
    type ClaudeSettings,
    type HookEntry,
    HOST_DIR,
    hostEnvironment,
    ownedClaudeHookPattern,
    isOwnedRuntimeRoot,
    hasFlatClaudeSkill,
    isLegacyParaxSkill,
    linkedSource,
    PARAX_PACKAGE_NAME,
    readRuntimeOwnership,
    pathEntryExists,
    RUNTIME_OWNERSHIP_FILE,
    runtimeRoot,
} from "../lib/platform/host-install.ts";
import {skillDirectories, templateDirectories} from "../scripts/gen-llms-txt.ts";
import {agyHooks} from "../scripts/gen-skill-docs.ts";
import {HOST_HOOKS} from "../scripts/pack-release.ts";
import {claudeRuntimePaths, externalSkillName, generatedSkillName} from "../scripts/host-docs.ts";
import type {HostConfig} from "../scripts/host-config.ts";

// 当前 ParaX 包根目录
const ROOT = join(import.meta.dir, "..");
// ParaX 技能源码目录
const SKILLS_DIR = join(ROOT, "skills");
// 必须存在于持久运行时中的包依赖
const RUNTIME_DEPENDENCIES = ["@clack/prompts", "@clack/core", "playwright", "playwright-core"] as const;
// 必须存在于持久运行时中的静态文件
const RUNTIME_FILES = ["bin/parax-upgrade.ts", "assets/pretext/pretext.js", "assets/pretext/LICENSE"] as const;
// 在各宿主的诊断范围内解析路径，单个配置错误只影响对应宿主
let CLAUDE_SKILLS_DIR: string;
let CLAUDE_PLUGIN_ROOT: string;
let CLAUDE_SETTINGS: string;
let CODEX_HOME: string;
let CODEX_SKILLS_DIR: string;
let AGY_PLUGIN_ROOT: string;

// 包元数据中参与诊断的字段
interface PackageMetadata {
    name?: unknown;
    version?: unknown;
}

// 宿主应安装的技能及其外部名称
interface ExpectedSkill {
    name: string;
    externalName: string;
}

// 单个宿主的诊断输入状态
interface HostState {
    host: HostConfig;
    root: string;
    marker: ReturnType<typeof readRuntimeOwnership>;
    rootExists: boolean;
    repairBlocked?: boolean;
    expectedSkills: ExpectedSkill[];
}

// 单条诊断结论
interface Finding {
    ok: boolean;
    text: string;
    repairable: boolean;
}

// 当前包的元数据
const packageMetadata = JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
) as PackageMetadata;
// 当前包名
let packageName = PARAX_PACKAGE_NAME;
if (typeof packageMetadata.name === "string") {
    packageName = packageMetadata.name;
}
// 当前包版本
let packageVersion = "unknown";
if (typeof packageMetadata.version === "string") {
    packageVersion = packageMetadata.version;
}
// 本次诊断收集的结论
const findings: Finding[] = [];
// 不影响核心安装健康度的可选能力提醒
const warnings: string[] = [];

/**
 * 记录一条通过的诊断结论
 *
 * @param text 诊断说明
 */
function pass(text: string): void {
    findings.push({ok: true, text, repairable: false});
}

/**
 * 记录一条失败的诊断结论
 *
 * @param text 诊断说明
 * @param repairable 是否可恢复
 */
function fail(text: string, repairable = false): void {
    findings.push({ok: false, text, repairable});
}

/**
 * 记录一条可选能力提醒
 *
 * @param text 提醒说明
 */
function warn(text: string): void {
    warnings.push(text);
}

/**
 * 记录会让 Setup 拒绝修复当前宿主的问题
 * @param state 宿主状态
 * @param text 诊断说明
 */
function blockRepair(state: HostState, text: string): void {
    state.repairBlocked = true;
    fail(text);
}

/**
 * 列出宿主应安装的技能
 *
 * @param host 宿主配置
 * @returns 排序后的预期技能列表
 */
function expectedSkills(host: HostConfig): ExpectedSkill[] {
    const names = host.name === "claude"
        ? skillDirectories(SKILLS_DIR).filter(entry => existsSync(join(SKILLS_DIR, entry.name, "SKILL.md"))).map(entry => entry.name)
        : templateDirectories(ROOT);
    return names.map(name => ({name, externalName: host.name === "claude" ? name : generatedSkillName(name, host)}))
        .sort((left, right) => left.externalName.localeCompare(right.externalName));
}

/**
 * 返回宿主的规范技能根目录
 *
 * @param state 宿主状态
 * @returns 规范技能根目录
 */
function canonicalRoot(state: HostState): string {
    if (state.host.name === "claude") {
        return join(state.root, HOST_DIR.CLAUDE_PLUGIN, "skills");
    }
    if (state.host.name === "agy") {
        return join(AGY_PLUGIN_ROOT, "skills");
    }
    return join(state.root, HOST_DIR.CODEX_SKILLS);
}

/**
 * 返回 Claude Code 插件暴露技能的目录
 *
 * @returns Claude Code 插件技能根目录
 */
function claudeSkillsRoot(): string {
    return join(CLAUDE_PLUGIN_ROOT, "skills");
}

/**
 * 返回技能在持久运行时中的规范目录
 *
 * @param state 宿主状态
 * @param skill 预期技能
 * @returns 技能规范目录
 */
function expectedCanonical(state: HostState, skill: ExpectedSkill): string {
    return join(canonicalRoot(state), skill.externalName);
}

/**
 * 按 Setup 的降级规则核对归属标记和包版本
 * @param state 宿主状态
 * @param root 受管运行时目录
 * @param markerVersion 归属标记中的版本
 */
function inspectDowngrade(state: HostState, root: string, markerVersion: string): string | undefined {
    let installed: unknown;
    try {
        const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as PackageMetadata;
        installed = pkg.version;
        if (root === state.root && pkg.name !== PARAX_PACKAGE_NAME) {
            fail(`${state.host.displayName} runtime package.json name must be ${PARAX_PACKAGE_NAME}`, true);
        }
    } catch {
        // 缺失或损坏的清单仍可凭有效标记修复
    }
    for (const version of [markerVersion, installed]) {
        if (typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version) && Bun.semver.order(version, packageVersion) > 0) {
            blockRepair(state, `${state.host.displayName} runtime version ${version} is newer than ${packageVersion}`);
            break;
        }
    }
    return typeof installed === "string" ? installed : undefined;
}

/**
 * 检查宿主持久运行时的文件与依赖
 *
 * @param state 宿主状态
 */
function inspectRuntimeAssets(state: HostState): void {
    const assets = [
        ...state.host.runtimeRoot.globalSymlinks,
        ...RUNTIME_FILES,
        ...RUNTIME_DEPENDENCIES.map((name) => join("node_modules", name, "package.json")),
    ];
    let healthy = 0;
    for (const asset of assets) {
        const path = join(state.root, asset);
        if (!pathEntryExists(path)) {
            fail(`${state.host.displayName} runtime asset missing: ${asset}`, true);
            continue;
        }
        try {
            if (lstatSync(path).isSymbolicLink()) {
                fail(`${state.host.displayName} runtime asset is not durable: ${asset}`, true);
                continue;
            }
        } catch {
            fail(`${state.host.displayName} runtime asset unreadable: ${asset}`, true);
            continue;
        }
        healthy++;
    }
    if (healthy === assets.length) {
        pass(`${state.host.displayName} runtime assets ${healthy}/${assets.length}`);
    } else {
        fail(
            `${state.host.displayName} runtime assets ${healthy}/${assets.length}`,
            true,
        );
    }
}

/**
 * 检查当前平台实际调用的包装器和对应的 TypeScript 入口
 * @param state 宿主状态
 */
function inspectHookFiles(state: HostState): void {
    const host = state.host.name;
    const files = new Set<string>();
    for (const name of HOST_HOOKS[host]!) {
        const entry = host === "agy" && (name === "careful" || name === "freeze") ? "safety" : name;
        files.add(`hooks/${host}/${name}-hook${process.platform === "win32" ? ".cmd" : ""}`);
        files.add(`hooks/${host}/${entry}-hook.ts`);
    }
    for (const file of files) {
        const path = join(state.root, file);
        try {
            if (lstatSync(path).isFile()) {
                accessSync(path, file.endsWith("-hook") ? constants.X_OK : constants.R_OK);
                continue;
            }
        } catch {
            // 缺失和权限不足都由重新安装入口修复
        }
        fail(`${state.host.displayName} hook missing or broken: ${file}`, true);
    }
}

/**
 * 列出 Claude 宿主技能应包含的分段文件
 *
 * @param skill 预期技能
 * @returns 相对技能目录的分段文件路径
 */
function expectedClaudeSectionFiles(skill: ExpectedSkill): string[] {
    const sections = join(SKILLS_DIR, skill.name, "sections");
    if (!existsSync(sections)) {
        return [];
    }
    return readdirSync(sections)
        .filter((file) => file.endsWith(".md"))
        .map((file) => join("sections", file));
}

/**
 * 检查 Claude 本地插件链接和清单
 * @param state Claude 宿主状态
 */
function inspectClaudePlugin(state: HostState): void {
    const canonical = join(state.root, HOST_DIR.CLAUDE_PLUGIN);
    if (linkedSource(CLAUDE_PLUGIN_ROOT) !== canonical) {
        if (pathEntryExists(CLAUDE_PLUGIN_ROOT)) {
            blockRepair(state, "Claude Code foreign plugin conflict: parax");
        } else {
            fail("Claude Code plugin link broken: parax", true);
        }
        return;
    }
    try {
        const manifest = JSON.parse(readFileSync(
            join(CLAUDE_PLUGIN_ROOT, ".claude-plugin", "plugin.json"),
            "utf8",
        )) as Record<string, unknown>;
        if (
            manifest.name !== "parax"
            || manifest.version !== packageVersion
            || manifest.description !== "PRD-driven, gated, traceable agent workflows for Claude Code."
            || Object.hasOwn(manifest, "hooks")
        ) {
            fail("Claude Code plugin manifest is missing, stale, or declares duplicate hooks", true);
            return;
        }
    } catch {
        fail("Claude Code plugin manifest is missing or invalid", true);
        return;
    }
    pass("Claude Code plugin parax@skills-dir");
}

/**
 * 检查旧版 Codex 插件和递归运行时是否已经移除
 * @param state Codex 宿主状态
 */
function inspectLegacyCodexInstallation(state: HostState): void {
    const identity = legacyCodexPluginIdentity(packageVersion);
    const legacyRoot = legacyCodexRuntimeRoot();
    const paths = codexPluginPaths(legacyRoot, identity);
    const codexEnv = hostEnvironment("codex");
    const legacy = readRuntimeOwnership(legacyRoot);
    if (legacy?.host === "codex") {
        inspectDowngrade(state, legacyRoot, legacy.version);
        fail(`Codex legacy recursive runtime remains: ${legacyRoot}`, Boolean(codexEnv) || !existsSync(paths.marketplaceRoot));
    } else if (pathEntryExists(legacyRoot)) {
        warn(`Unmanaged directory at ${legacyRoot} was preserved`);
    } else {
        pass("Codex legacy recursive runtime absent");
    }
    if (!codexEnv) {
        warn("Codex CLI not detected; install codex manually to check legacy plugin registrations");
        return;
    }

    try {
        const marketplace = listCodexMarketplaces(ROOT, codexEnv)
            .find((row) => row.name === identity.marketplace);
        if (marketplace) {
            if (marketplaceMatches(marketplace, paths, identity)) {
                fail(`Codex legacy marketplace remains: ${identity.marketplace}`, true);
            } else {
                blockRepair(state, `Codex foreign marketplace conflict: ${identity.marketplace}`);
            }
        }
        const pluginId = codexPluginId(identity);
        const plugin = listInstalledCodexPlugins(ROOT, codexEnv, identity.marketplace)
            .find((row) => row.pluginId === pluginId);
        if (plugin) {
            if (pluginMatches(plugin, paths, identity)) {
                fail(`Codex legacy plugin remains: ${pluginId}`, true);
            } else {
                blockRepair(state, `Codex foreign plugin conflict: ${pluginId}`);
            }
        }
        if (!marketplace && !plugin) {
            pass("Codex legacy plugin registration absent");
        }
    } catch (error) {
        blockRepair(state, `Codex plugin registry cannot be inspected: ${(error as Error).message}`);
    }
}

/**
 * 检查宿主技能、链接与生成产物
 *
 * @param state 宿主状态
 */
function inspectSkills(state: HostState): void {
    let healthySkills = 0;
    let healthyArtifacts = 0;
    const checksMetadata = state.host.generation.generateMetadata
        && typeof state.host.generation.metadataFormat === "string";

    for (const skill of state.expectedSkills) {
        const canonical = expectedCanonical(state, skill);
        const canonicalSkillFile = join(canonical, "SKILL.md");
        let canonicalHealthy = true;
        if (!existsSync(canonicalSkillFile)) {
            fail(
                `${state.host.displayName} canonical skill missing: ${skill.externalName}/SKILL.md`,
                true,
            );
            canonicalHealthy = false;
        } else if (state.host.name === "agy") {
            let entry: string;
            try {
                entry = readFileSync(canonicalSkillFile, "utf8");
            } catch (error) {
                fail(`AGY skill unreadable: ${skill.externalName}/SKILL.md: ${(error as Error).message}`, true);
                continue;
            }
            for (const [, part] of entry.matchAll(/\]\((references\/part-\d+\.md)\)/g)) {
                if (!existsSync(join(canonical, part!))) {
                    fail(`AGY skill part missing: ${skill.externalName}/${part}`, true);
                    canonicalHealthy = false;
                }
            }
        }

        if (state.host.name === "claude") {
            const sections = expectedClaudeSectionFiles(skill);
            for (const relative of sections) {
                if (!existsSync(join(canonical, relative))) {
                    fail(
                        `${state.host.displayName} canonical skill missing: ${skill.externalName}/${relative}`,
                        true,
                    );
                    canonicalHealthy = false;
                }
            }
            const exposed = join(claudeSkillsRoot(), skill.externalName);
            if (!existsSync(join(exposed, "SKILL.md"))) {
                fail(
                    `${state.host.displayName} exposed skill missing: ${skill.externalName}/SKILL.md`,
                    true,
                );
                canonicalHealthy = false;
            }
            for (const relative of sections) {
                if (!existsSync(join(exposed, relative))) {
                    fail(
                        `${state.host.displayName} exposed skill missing: ${skill.externalName}/${relative}`,
                        true,
                    );
                    canonicalHealthy = false;
                }
            }
        } else if (state.host.name === "codex") {
            const exposed = join(CODEX_SKILLS_DIR, skill.externalName);
            if (linkedSource(exposed) !== canonical) {
                if (pathEntryExists(exposed) && !isOwnedCodexSkill(exposed, dirname(canonical))) {
                    blockRepair(state, `${state.host.displayName} foreign skill conflict: ${skill.externalName}`);
                    continue;
                }
                fail(
                    `${state.host.displayName} exposed skill link is missing or stale: ${skill.externalName}`,
                    true,
                );
                canonicalHealthy = false;
            }
        }

        if (canonicalHealthy) {
            healthySkills++;
        }

        if (checksMetadata) {
            const relative = join("agents", state.host.generation.metadataFormat!);
            const sourceExists = existsSync(join(canonical, relative));
            const exposedExists = state.host.name !== "codex"
                || existsSync(join(CODEX_SKILLS_DIR, skill.externalName, relative));
            if (sourceExists && exposedExists) {
                healthyArtifacts++;
            } else {
                fail(
                    `${state.host.displayName} generated artifact missing: ${skill.externalName}/${relative}`,
                    true,
                );
            }
        }
    }

    if (state.host.name === "claude") {
        const legacyRegistrations = state.expectedSkills
            .map((skill) => externalSkillName(skill.name))
            .filter((name) => hasFlatClaudeSkill(join(CLAUDE_SKILLS_DIR, name)));
        if (legacyRegistrations.length === 0) {
            pass("Claude Code legacy flat skill registrations absent");
        } else {
            const legacyRoot = join(state.root, HOST_DIR.CLAUDE_SKILLS);
            for (const name of legacyRegistrations) {
                const target = join(CLAUDE_SKILLS_DIR, name);
                if (linkedSource(target)?.startsWith(`${legacyRoot}${sep}`) || isLegacyParaxSkill(target)) {
                    fail(`Claude Code legacy flat skill registration remains: ${name}`, true);
                } else {
                    blockRepair(state, `Claude Code foreign skill conflict: ${name}`);
                }
            }
        }
    } else if (state.host.name === "codex") {
        const unprefixed = state.expectedSkills
            .filter(({name, externalName}) => name !== externalName)
            .map(({name}) => name)
            .filter(name => isOwnedCodexSkill(join(CODEX_SKILLS_DIR, name), canonicalRoot(state)));
        for (const name of unprefixed) {
            fail(`Codex unprefixed skill registration remains: ${name}`);
        }
        const expectedNames = new Set(state.expectedSkills.map(({externalName}) => externalName));
        const unexpected = existsSync(CODEX_SKILLS_DIR)
            ? readdirSync(CODEX_SKILLS_DIR)
                .filter(name => name.startsWith("parax-") && !expectedNames.has(name)
                    && isOwnedCodexSkill(join(CODEX_SKILLS_DIR, name), canonicalRoot(state)))
            : [];
        for (const name of unexpected) {
            fail(`Codex unexpected ParaX skill registration remains: ${name}`, true);
        }
        if (unprefixed.length === 0 && unexpected.length === 0) {
            pass("Codex unprefixed and stale skill registrations absent");
        }
    }

    if (healthySkills === state.expectedSkills.length) {
        pass(`${state.host.displayName} skills ${healthySkills}/${state.expectedSkills.length}`);
    } else {
        fail(
            `${state.host.displayName} skills ${healthySkills}/${state.expectedSkills.length}`,
            true,
        );
    }
    if (checksMetadata) {
        if (healthyArtifacts === state.expectedSkills.length) {
            pass(
                `${state.host.displayName} generated artifacts `
                + `${healthyArtifacts}/${state.expectedSkills.length}`,
            );
        } else {
            fail(
                `${state.host.displayName} generated artifacts `
                + `${healthyArtifacts}/${state.expectedSkills.length}`,
                true,
            );
        }
    }
}

/**
 * 构造当前运行时应安装的 Claude Code 钩子
 *
 * @param runtime Claude 宿主运行时目录
 * @returns 按事件分组的预期钩子
 */
function desiredClaudePluginHooks(runtime: string): Record<string, HookEntry[]> {
    const source = readFileSync(join(ROOT, "hooks", "claude", "hooks.json"), "utf8");
    return (JSON.parse(source, (_key, value) => typeof value === "string" ? claudeRuntimePaths(value, runtime) : value) as {hooks: Record<string, HookEntry[]>}).hooks;
}

/**
 * 将 JSON 值规范化为键排序后的字符串
 *
 * @param value 待规范化的值
 * @returns 规范化后的 JSON 字符串
 */
function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map(canonicalJson).join(",")}]`;
    }
    if (value && typeof value === "object") {
        const entries = Object.entries(value as Record<string, unknown>)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
        return `{${entries.join(",")}}`;
    }
    return JSON.stringify(value);
}

/**
 * 统计 Claude 设置中的旧钩子并识别会阻断迁移的配置
 * @param runtime Claude 持久运行时目录
 */
function legacyClaudeHooks(runtime: string): {count: number; error?: string} {
    if (!existsSync(CLAUDE_SETTINGS)) {
        return {count: 0};
    }
    let settings: ClaudeSettings;
    try {
        settings = JSON.parse(readFileSync(CLAUDE_SETTINGS, "utf8"));
    } catch {
        return {count: 0, error: "Claude settings are invalid JSON"};
    }
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
        return {count: 0, error: "Claude settings must contain a JSON object"};
    }
    let count = 0;
    let invalid = false;
    const command = ownedClaudeHookPattern(runtime);
    for (const entries of Object.values(settings.hooks ?? {})) {
        if (!Array.isArray(entries)) {
            invalid = true;
            continue;
        }
        for (const entry of entries) {
            const hooks = entry?.hooks ?? [];
            if (!Array.isArray(hooks)) {
                invalid = true;
                continue;
            }
            invalid ||= hooks.some(hook => hook === null);
            if (hooks.some(hook => typeof hook?.command === "string" && command.test(hook.command))) {
                count++;
            }
        }
    }
    return invalid ? {count, error: "Claude settings contain invalid hooks"} : {count};
}

/**
 * 检查 Claude Code 钩子是否与当前运行时一致
 *
 * @param state Claude 宿主状态
 */
function inspectClaudeHooks(state: HostState): void {
    const legacy = legacyClaudeHooks(state.root);
    if (legacy.error) {
        blockRepair(state, legacy.error);
    } else if (legacy.count === 0) {
        pass("Claude Code settings hook copy absent");
    } else {
        fail(`Claude settings contain ${legacy.count} legacy ParaX hooks`, true);
    }

    let actual: {event: string; entry: HookEntry}[];
    try {
        const actualHooks = (JSON.parse(readFileSync(
            join(CLAUDE_PLUGIN_ROOT, "hooks", "hooks.json"),
            "utf8",
        )) as {hooks: Record<string, HookEntry[]>}).hooks;
        actual = Object.entries(actualHooks)
            .flatMap(([event, entries]) => entries.map((entry) => ({event, entry})));
    } catch {
        fail("Claude Code plugin hooks are missing or invalid", true);
        return;
    }
    const desired = Object.entries(desiredClaudePluginHooks(state.root))
        .flatMap(([event, entries]) => entries.map((entry) => ({event, entry})));
    const actualSet = new Map<string, number>();
    for (const row of actual) {
        const key = canonicalJson(row);
        actualSet.set(key, (actualSet.get(key) ?? 0) + 1);
    }
    let matched = 0;
    for (const row of desired) {
        const key = canonicalJson(row);
        const remaining = actualSet.get(key) ?? 0;
        if (remaining > 0) {
            matched++;
            actualSet.set(key, remaining - 1);
        }
    }
    if (matched === desired.length && actual.length === desired.length) {
        pass(`Claude Code plugin hooks ${matched}/${desired.length}`);
    } else {
        fail(`Claude Code plugin hook missing or stale (${matched}/${desired.length} matched)`, true);
    }
}

/**
 * 检查 Claude API 恢复会话与进程状态
 */
function inspectClaudeRecoveryState(): void {
    const state = inspectClaudeRecovery();
    const summary = "Claude API recovery state: "
        + `${state.sessions} sessions, ${state.waiting} waiting, `
        + `${state.resuming} resuming, ${state.stale} stale, `
        + `${state.malformed} malformed`;
    if (state.stale > 0 || state.malformed > 0) {
        fail(summary);
        return;
    }
    pass(summary);
}

/**
 * 检查 Codex 用户级 Hook 是否完整且无重复
 * @param state Codex 宿主状态
 */
function inspectCodexHookConfiguration(state: HostState): void {
    const legacyRuntime = legacyCodexRuntimeRoot();
    try {
        const inspection = inspectCodexHooks(
            state.root,
            CODEX_HOME,
            [legacyRuntime],
        );
        const summary = `OpenAI Codex CLI hooks configured ${inspection.expected}/${inspection.total}`;
        if (inspection.expected === inspection.total && inspection.owned === inspection.total) {
            pass(summary);
        } else {
            fail(`${summary} (${inspection.owned} ParaX entries)`, true);
        }
        warn("Codex hook trust: review the ParaX definitions in /hooks");
    } catch (error) {
        blockRepair(state, `Codex hooks are invalid: ${(error as Error).message}`);
    }
}

/**
 * 核对 AGY 插件清单、原生钩子和路由
 * @param state AGY 宿主状态
 */
function inspectAgyPlugin(state: HostState): void {
    const plugin = AGY_PLUGIN_ROOT;
    if (hostEnvironment("agy")) {
        pass("AGY CLI available");
    } else {
        warn("AGY CLI not detected; install agy manually");
    }
    if (!isOwnedRuntimeRoot(plugin, "agy")) {
        if (pathEntryExists(plugin)) {
            blockRepair(state, `foreign AGY plugin at ${plugin}`);
        } else {
            fail(`AGY plugin missing at ${plugin}`, true);
        }
        return;
    }
    inspectSkills(state);
    try {
        const manifest = JSON.parse(readFileSync(join(plugin, "plugin.json"), "utf8"));
        if (manifest.name === "parax" && manifest.version === packageVersion) {
            pass(`AGY plugin ${plugin}`);
        } else {
            fail("AGY plugin manifest is stale", true);
        }
    } catch {
        fail("AGY plugin manifest is missing or invalid", true);
    }
    try {
        const hooks = JSON.parse(readFileSync(join(plugin, "hooks.json"), "utf8"));
        const expected = agyHooks(state.root);
        const total = Object.keys(expected).length;
        const matched = Object.entries(expected).filter(([name, entry]) =>
            canonicalJson(hooks[name]) === canonicalJson(entry)).length;
        if (matched === total && Object.keys(hooks).length === total) {
            pass(`AGY plugin hooks ${matched}/${total}`);
        } else {
            fail(`AGY plugin hooks ${matched}/${total} matched`, true);
        }
    } catch {
        fail("AGY plugin hooks are missing or invalid", true);
    }
    const path = routingInstructionPath("agy");
    try {
        const routing = readRoutingInstructions(path, "agy");
        if (routing.routing === "valid" && !routing.missing?.length) {
            pass(`AGY plugin routing ${path}`);
        } else {
            fail(`AGY plugin routing is missing or incomplete at ${path}`, true);
        }
    } catch (error) {
        fail(`AGY plugin routing unreadable at ${path}: ${(error as Error).message}`, true);
    }
}

/**
 * 检查已确认归属的宿主安装
 *
 * @param state 宿主状态
 */
function inspectOwnedHost(state: HostState): void {
    const {version: marker, package: owner} = state.marker!;
    if (owner !== PARAX_PACKAGE_NAME) {
        fail(`${state.host.displayName} ${RUNTIME_OWNERSHIP_FILE} package must be ${PARAX_PACKAGE_NAME}`, true);
    }
    const version = inspectDowngrade(state, state.root, marker);
    if (version !== marker) {
        fail(`${state.host.displayName} runtime package.json version ${version ?? "unknown"} differs from ownership marker version ${marker}`, true);
    } else if (version === packageVersion) {
        pass(`${state.host.displayName} runtime ${version}`);
    } else if (!state.repairBlocked) {
        fail(`${state.host.displayName} runtime has stale version ${version} (current ${packageVersion})`, true);
    }
    inspectRuntimeAssets(state);
    inspectHookFiles(state);
    if (state.host.name === "agy") {
        inspectAgyPlugin(state);
        return;
    }
    inspectSkills(state);
    if (state.host.name === "claude") {
        inspectClaudePlugin(state);
        inspectClaudeHooks(state);
    } else {
        inspectLegacyCodexInstallation(state);
        inspectCodexHookConfiguration(state);
    }
}

/**
 * 检查未确认归属的宿主残留与名称冲突
 *
 * @param state 宿主状态
 */
function inspectUnownedHost(state: HostState): void {
    if (state.rootExists) {
        fail(`unverified ${state.host.displayName} runtime at ${state.root}`);
        const reason = pathEntryExists(join(state.root, RUNTIME_OWNERSHIP_FILE)) ? "invalid" : "missing";
        fail(`${state.host.displayName} ownership marker is ${reason}`);
    }

    if (state.host.name === "agy") {
        const plugin = AGY_PLUGIN_ROOT;
        if (isOwnedRuntimeRoot(plugin, "agy")) {
            fail("partial Google Antigravity installation: plugin without an owned runtime");
        } else if (pathEntryExists(plugin)) {
            fail(`foreign AGY plugin at ${plugin}`);
        } else if (!state.rootExists) {
            pass(`${state.host.displayName} not installed`);
        }
        return;
    }
    let remnants = 0;
    let hookRemnants = 0;
    let conflicts = 0;
    if (state.host.name === "claude") {
        if (pathEntryExists(CLAUDE_PLUGIN_ROOT)) {
            const source = linkedSource(CLAUDE_PLUGIN_ROOT);
            if (source === join(state.root, HOST_DIR.CLAUDE_PLUGIN)) {
                remnants++;
            } else {
                conflicts++;
                fail("Claude Code foreign plugin conflict: parax");
            }
        }
        const legacyRoot = join(state.root, HOST_DIR.CLAUDE_SKILLS);
        for (const skill of state.expectedSkills) {
            const name = externalSkillName(skill.name);
            const target = join(CLAUDE_SKILLS_DIR, name);
            if (!hasFlatClaudeSkill(target)) {
                continue;
            }
            const source = linkedSource(target);
            if (source === legacyRoot || source?.startsWith(`${legacyRoot}${sep}`)) {
                remnants++;
            } else {
                conflicts++;
                fail(`${state.host.displayName} foreign skill conflict: ${name}`);
            }
        }
        hookRemnants = legacyClaudeHooks(state.root).count;
    } else {
        const legacyRuntime = legacyCodexRuntimeRoot();
        const legacy = !state.rootExists ? readRuntimeOwnership(legacyRuntime) : null;
        const migratable = legacy?.host === "codex";
        const canonicalSkillsRoot = join(state.root, HOST_DIR.CODEX_SKILLS);
        for (const skill of state.expectedSkills) {
            const target = join(CODEX_SKILLS_DIR, skill.externalName);
            if (!pathEntryExists(target)) {
                continue;
            }
            const source = linkedSource(target);
            if (isOwnedCodexSkill(target, null) || (!migratable && source === join(canonicalSkillsRoot, skill.externalName))) {
                remnants++;
            } else {
                conflicts++;
                fail(`${state.host.displayName} foreign skill conflict: ${skill.externalName}`);
            }
        }

        const identity = legacyCodexPluginIdentity(packageVersion);
        const paths = codexPluginPaths(legacyRuntime, identity);
        const codexEnv = hostEnvironment("codex");
        if (codexEnv && (state.rootExists || migratable || pathEntryExists(paths.configFile))) {
            try {
                const marketplace = listCodexMarketplaces(ROOT, codexEnv)
                    .find((row) => row.name === identity.marketplace);
                if (marketplace) {
                    if (marketplaceMatches(marketplace, paths, identity)) {
                        remnants++;
                    } else {
                        conflicts++;
                        fail(`Codex foreign marketplace conflict: ${identity.marketplace}`);
                    }
                }
                const pluginId = codexPluginId(identity);
                const plugin = listInstalledCodexPlugins(ROOT, codexEnv, identity.marketplace)
                    .find((row) => row.pluginId === pluginId);
                if (plugin) {
                    if (pluginMatches(plugin, paths, identity)) {
                        remnants++;
                    } else {
                        conflicts++;
                        fail(`Codex foreign plugin conflict: ${pluginId}`);
                    }
                }
            } catch (error) {
                if (state.rootExists || migratable) {
                    conflicts++;
                    fail(`Codex plugin registry cannot be inspected: ${(error as Error).message}`);
                } else {
                    warn(`Codex plugin registry could not be checked: ${(error as Error).message}`);
                }
            }
        } else if (!codexEnv && (state.rootExists || pathEntryExists(paths.configFile))) {
            warn("Codex CLI not detected; install codex manually to check legacy plugin registrations");
        }
        try {
            hookRemnants = inspectCodexHooks(
                state.root,
                CODEX_HOME,
                [legacyRuntime],
            ).owned;
        } catch (error) {
            if (state.rootExists || migratable) {
                conflicts++;
                fail(`Codex hooks are invalid: ${(error as Error).message}`);
            } else {
                warn(`Codex hooks could not be inspected: ${(error as Error).message}`);
            }
        }
        if (migratable) {
            inspectDowngrade(state, legacyRuntime, legacy.version);
            const canRemove = !existsSync(paths.marketplaceRoot) || Boolean(codexEnv);
            fail(`Codex legacy recursive runtime remains: ${legacyRuntime}`, conflicts === 0 && canRemove);
            return;
        }
    }

    if (!state.rootExists && (remnants > 0 || hookRemnants > 0)) {
        fail(`partial ${state.host.displayName} installation`);
        if (hookRemnants > 0) {
            fail("owned hooks remain without an owned runtime");
        }
        if (remnants > 0) {
            let message = "Codex plugin or legacy skill registrations remain without an owned runtime";
            if (state.host.name === "claude") {
                message = "skill links remain without an owned runtime";
            }
            fail(message);
        }
    }

    if (!state.rootExists && remnants === 0 && hookRemnants === 0 && conflicts === 0) {
        pass(`${state.host.displayName} not installed`);
    }
}

/**
 * 检查浏览器和可选外部评审能力
 * @param installedHosts 已安装宿主名称
 */
function inspectRuntimeCapabilities(installedHosts: readonly string[]): void {
    if (installedHosts.length === 0) {
        return;
    }

    const browser = probeBrowserChromiumDetailed(ROOT);
    if (browser.ok) {
        pass("Playwright Chromium launches successfully");
    } else {
        let details = "";
        if (browser.error) {
            details = `\n${browser.error}`;
        }
        fail(`Playwright Chromium cannot launch${details}`);
    }

    const targets = new Set<AgentName>();
    try {
        for (const {host, target} of readExternalRoutes(paraxStateRoot())) {
            if (installedHosts.includes(host)) {
                targets.add(target);
            }
        }
    } catch (error) {
        fail(`Review routing: ${(error as Error).message}`);
        return;
    }
    if (targets.has("claude")) {
        const env = hostEnvironment("claude", runtimeBinEnv());
        if (!env) {
            warn("Claude second voice is not installed; install the Claude CLI manually");
        } else if (env.ANTHROPIC_API_KEY?.trim() || env.ANTHROPIC_AUTH_TOKEN?.trim() || env.CLAUDE_CODE_OAUTH_TOKEN?.trim()) {
            pass("Claude second voice CLI and environment credentials detected");
        } else {
            pass("Claude second voice CLI detected; sign-in status not checked");
        }
    }
    if (targets.has("agy")) {
        if (hostEnvironment("agy", runtimeBinEnv())) {
            pass("AGY second voice CLI detected");
        } else {
            warn("AGY second voice is not installed; install the AGY CLI manually");
        }
    }
    if (targets.has("codex")) {
        // 版本命令会写入 Codex 临时目录，体检只查命令和登录凭据是否存在
        const env = hostEnvironment("codex", codexChildEnv());
        if (!env) {
            warn("Codex second voice is not installed; install the Codex CLI manually");
            return;
        }
        const home = codexHomeDir(homedir(), env);
        try {
            if (env.CODEX_API_KEY || statSync(join(home, "auth.json"), {throwIfNoEntry: false})?.isFile()) {
                pass("Codex second voice CLI and credentials detected");
            } else {
                warn("Codex second voice requires sign-in; run `codex login`");
            }
        } catch (error) {
            warn(`Codex sign-in status unavailable: ${(error as Error).message}`);
        }
    }
}

/**
 * 运行安装诊断并输出总结
 */
function main(): void {
    const args = process.argv.slice(2);
    if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
        process.stdout.write("Usage: parax doctor\n");
        return;
    }
    if (args.length > 0) {
        console.error(`parax doctor: unknown argument '${args[0]}'`);
        process.exit(2);
    }

    const configNames = ALL_HOST_CONFIGS.map(({name}) => name);
    if (!configNames.includes("claude") || !configNames.includes("codex") || !configNames.includes("agy")) {
        throw new Error("registered host configuration is incomplete");
    }

    const states = ALL_HOST_CONFIGS.map((host): HostState => {
        const root = runtimeRoot(host);
        const marker = readRuntimeOwnership(root);
        return {
            host,
            root,
            marker: marker?.host === host.name ? marker : null,
            rootExists: pathEntryExists(root),
            expectedSkills: expectedSkills(host),
        };
    });
    const installedHosts = states.filter(({marker}) => marker).map(({host}) => host.name);

    let installedHostList = "none";
    if (installedHosts.length > 0) {
        installedHostList = installedHosts.join(", ");
    }
    console.log(`parax doctor — ${packageName} ${packageVersion}`);
    console.log(`Installed hosts: ${installedHostList}`);
    console.log();

    let invalidRepairRoot = false;
    for (const state of states) {
        const start = findings.length;
        try {
            if (state.host.name === "claude") {
                const root = hostConfigRoot("claude");
                CLAUDE_SKILLS_DIR = join(root, "skills");
                CLAUDE_PLUGIN_ROOT = join(CLAUDE_SKILLS_DIR, "parax");
                CLAUDE_SETTINGS = join(root, "settings.json");
            } else if (state.host.name === "codex") {
                CODEX_HOME = hostConfigRoot("codex");
                CODEX_SKILLS_DIR = codexSkillsRoot(CODEX_HOME);
            } else {
                AGY_PLUGIN_ROOT = agyPluginRoot();
            }
        } catch (error) {
            if (state.marker || (state.host.name === "codex" && isOwnedRuntimeRoot(legacyCodexRuntimeRoot(), "codex"))) {
                invalidRepairRoot = true;
            }
            fail(`${state.host.displayName} inspection failed: ${(error as Error).message}`);
            continue;
        }
        try {
            if (state.marker) {
                inspectOwnedHost(state);
            } else {
                inspectUnownedHost(state);
            }
        } catch (error) {
            fail(`${state.host.displayName} inspection failed: ${(error as Error).message}`);
        }
        if (state.repairBlocked) {
            for (const finding of findings.slice(start)) {
                finding.repairable = false;
            }
        }
    }
    inspectClaudeRecoveryState();
    inspectRuntimeCapabilities(installedHosts);

    for (const finding of findings) {
        console.log(`[${finding.ok ? "ok" : "fail"}] ${finding.text}`);
    }
    for (const warning of warnings) {
        console.log(`[warn] ${warning}`);
    }
    const failures = findings.filter(({ok}) => !ok);
    if (failures.length > 0) {
        if (!invalidRepairRoot && failures.some(({repairable}) => repairable)) {
            console.log("Repair: parax setup --repair");
        }
        console.log("UNHEALTHY");
        process.exitCode = 1;
        return;
    }
    if (installedHosts.length === 0) {
        console.log("NOT INSTALLED");
        console.log("Run: parax setup --host claude|codex|agy|both|all|auto");
        return;
    }
    console.log("HEALTHY");
}

if (import.meta.main) {
    try {
        main();
    } catch (error) {
        console.error(`parax doctor failed: ${(error as Error).message}`);
        process.exit(1);
    }
}
