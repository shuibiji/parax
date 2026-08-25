/**
 * @fileoverview parax 安装器：由显式 `parax setup` / `npx parax-skills setup` 调用，
 * 把 npm 包注册到目标宿主；安装 npm 包本身不改用户配置。
 *
 * 用法: bun setup.ts [--host claude|codex|both|auto] [--repair] [--quiet]
 *   无 --host:      交互选择 Claude、Codex 或两者；非交互环境必须显式传 --host。
 *   claude:         建 ~/.parax/runtime 运行时根，把全部 parax-* 技能链接到
 *                   ~/.claude/skills，并把 parax 自有 hooks 合并进 settings.json。
 *   codex:          按 codex 宿主构建 .agents/skills/parax-*，建立运行时根，再把
 *                   该宿主支持的全部技能目录链接到 ~/.codex/skills。
 *   both:           同时安装 Claude 与 Codex。
 *   auto:           探测 PATH 上已有的宿主 CLI，逐个安装；一个都没有则报错。
 *   repair:         只重建已有且能证明归 parax 所有的宿主安装。
 *
 * 机制参考：gstack 的真实 setup/relink/settings-hook，以及 vercel-labs/skills 的
 * canonical copy → agent symlink、显式宿主选择、重跑修复。parax 不复制它们的业务。
 */
import {
    copyFileSync,
    cpSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readFileSync,
    readlinkSync,
    readdirSync,
    rmSync,
    symlinkSync,
    unlinkSync,
    writeFileSync,
} from "node:fs";
import {createRequire} from "node:module";
import {dirname, join, relative, resolve, sep} from "node:path";
import {homedir} from "node:os";
import {spawnSync} from "node:child_process";
import {withFileLock, writeFileAtomic} from "./lib/file-transaction.ts";
import {
    ensureBrowserChromium,
    installBrowserChromium,
    probeBrowserChromium,
} from "./lib/browser-setup.ts";
import {
    isOwnedRuntime,
    pathEntryExists,
    readParaxPackageName,
    runtimeRoot,
    writeRuntimeOwnership,
    type RuntimeInstallation,
} from "./lib/runtime-ownership.ts";
import type {HostConfig} from "./scripts/host-config.ts";
import {ALL_HOST_CONFIGS, getHostConfig, resolveHostArg} from "./hosts/index.ts";
import {validateAllConfigs} from "./scripts/host-config.ts";
import {externalSkillName} from "./scripts/host-docs.ts";
import {
    promptForHosts,
    promptForQuestionTuning,
    type SetupHostAvailability,
    type SetupHostChoice,
} from "./lib/interactive-prompts.ts";
import {isConfigValueSet, setConfigValue} from "./bin/parax-config.ts";

const REPO_ROOT = import.meta.dirname!;
const SKILLS_DIR = join(REPO_ROOT, "skills");
const CLAUDE_HOST = getHostConfig("claude");
const CLAUDE_RUNTIME_ROOT = join(homedir(), CLAUDE_HOST.globalRoot);
const CLAUDE_SKILLS_DIR = join(
    process.env["CLAUDE_CONFIG_DIR"] ?? join(homedir(), ".claude"),
    "skills",
);
const CLAUDE_SETTINGS = join(
    process.env["CLAUDE_CONFIG_DIR"] ?? join(homedir(), ".claude"),
    "settings.json",
);
const HOOK_SOURCE = "parax-npm-setup";
const BUILD_ONLY_RUNTIME_DEPENDENCIES = new Set(["@chenglou/pretext"]);
const SETUP_USAGE = [
    "Usage: parax setup [--host claude|codex|both|auto | --repair] [--quiet]",
    "",
    "  --host <host>  install Claude Code, Codex, both, or every detected host",
    "  --repair       repair every existing parax-owned host installation",
    "  --quiet        suppress setup progress",
    "  -h, --help     show this help and exit",
].join("\n");

/**
 * 读取并核验当前安装来源
 */
function runtimeInstallation(): RuntimeInstallation {
    const method = process.env["PARAX_INSTALL_METHOD"];
    if (method === undefined || method === "package" || method === "npm") {
        const declaredMode = process.env["PARAX_INSTALL_MODE"];
        if (method === "npm" && declaredMode !== "global" && declaredMode !== "npx") {
            throw new Error("PARAX_INSTALL_MODE must be 'global' or 'npx' for an npm installation");
        }
        const cache = process.env["npm_config_cache"];
        const relativeToNpx = cache
            ? relative(join(resolve(cache), "_npx"), resolve(REPO_ROOT))
            : "..";
        const fromNpxCache = relativeToNpx !== ""
            && relativeToNpx !== ".."
            && !relativeToNpx.startsWith(`..${sep}`);
        const mode = declaredMode === "npx"
            || (declaredMode === undefined
                && (fromNpxCache || process.env["npm_command"] === "exec"))
            ? "npx"
            : "global";
        return {method: "npm", mode};
    }
    if (method !== "git") {
        throw new Error(`unsupported PARAX_INSTALL_METHOD '${method}'`);
    }
    const declared = process.env["PARAX_INSTALL_SOURCE"];
    if (!declared || resolve(declared) !== resolve(REPO_ROOT) || !existsSync(join(REPO_ROOT, ".git"))) {
        throw new Error("Git installation source does not match the parax checkout");
    }
    return {method: "git", source: resolve(REPO_ROOT)};
}

const INSTALLATION = runtimeInstallation();

interface HookCommand {
    type: string;
    command: string;
    timeout?: number;
}
interface HookEntry {
    _parax_source?: string;
    matcher?: string;
    hooks?: HookCommand[];
    [key: string]: unknown;
}
interface ClaudeSettings {
    hooks?: Record<string, HookEntry[]>;
    [key: string]: unknown;
}

let QUIET = false;
function log(msg: string): void {
    if (!QUIET) {
        console.log(msg);
    }
}

/** 覆盖式建链：只替换目标路径本身，不沿链接删除源。 */
function linkForce(src: string, dst: string): void {
    mkdirSync(dirname(dst), {recursive: true});
    try {
        rmSync(dst, {recursive: true, force: true});
    } catch { /* 不存在即略过 */ }
    symlinkSync(src, dst);
}

/** 覆盖式复制：运行时不能继续依赖可能被 npm 清理的 npx 缓存。 */
function copyForce(src: string, dst: string): void {
    mkdirSync(dirname(dst), {recursive: true});
    rmSync(dst, {recursive: true, force: true});
    cpSync(src, dst, {recursive: true, force: true, dereference: true});
}

/** Copy the runtime assets declared by one host into its durable root. */
function copyHostRuntimeAssets(host: HostConfig, targetRoot: string): void {
    for (const asset of host.runtimeRoot.globalSymlinks) {
        const source = join(REPO_ROOT, asset);
        if (existsSync(source)) {
            copyForce(source, join(targetRoot, asset));
        }
    }
    for (const [dir, files] of Object.entries(host.runtimeRoot.globalFiles ?? {})) {
        const targetDir = join(targetRoot, dir);
        mkdirSync(targetDir, {recursive: true});
        for (const file of files) {
            const source = join(REPO_ROOT, dir, file);
            if (existsSync(source)) {
                copyForce(source, join(targetDir, file));
            }
        }
    }
}

function copyRuntimeDependencies(targetRoot: string): void {
    const runtimeModules = join(targetRoot, "node_modules");
    rmSync(runtimeModules, {recursive: true, force: true});
    const sourcePackage = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
        dependencies?: Record<string, string>;
        optionalDependencies?: Record<string, string>;
    };
    const queue = [
        ...Object.keys(sourcePackage.dependencies ?? {})
            .filter((name) => !BUILD_ONLY_RUNTIME_DEPENDENCIES.has(name))
            .map((name) => ({
                name,
                requester: createRequire(join(REPO_ROOT, "package.json")),
                optional: false,
            })),
        ...Object.keys(sourcePackage.optionalDependencies ?? {}).map((name) => ({
            name,
            requester: createRequire(join(REPO_ROOT, "package.json")),
            optional: true,
        })),
    ];
    const copied = new Map<string, string>();

    while (queue.length > 0) {
        const item = queue.shift()!;
        let packageJson: string;
        try {
            packageJson = item.requester.resolve(`${item.name}/package.json`);
        } catch (error) {
            if (item.optional) continue;
            throw new Error(`cannot resolve runtime dependency ${item.name}: ${(error as Error).message}`);
        }
        const packageRoot = dirname(packageJson);
        const prior = copied.get(item.name);
        if (prior) {
            if (prior !== packageRoot) {
                throw new Error(`runtime dependency ${item.name} resolves to multiple package roots`);
            }
            continue;
        }
        copied.set(item.name, packageRoot);
        const target = join(runtimeModules, item.name);
        mkdirSync(dirname(target), {recursive: true});
        cpSync(packageRoot, target, {
            recursive: true,
            force: true,
            dereference: true,
            filter: (source) => !relative(packageRoot, source).split(sep).includes("node_modules"),
        });

        const manifest = JSON.parse(readFileSync(packageJson, "utf8")) as {
            dependencies?: Record<string, string>;
            optionalDependencies?: Record<string, string>;
        };
        const requester = createRequire(packageJson);
        queue.push(
            ...Object.keys(manifest.dependencies ?? {}).map((name) => ({name, requester, optional: false})),
            ...Object.keys(manifest.optionalDependencies ?? {}).map((name) => ({name, requester, optional: true})),
        );
    }
}

function assertRuntimeAvailable(host: HostConfig): void {
    const root = runtimeRoot(host);
    if (pathEntryExists(root) && !isOwnedRuntime(host)) {
        throw new Error(
            `refusing to replace foreign ${host.name} runtime at ${root}; move it before setup`,
        );
    }
}

function installableClaudeSkills(): Array<{name: string; externalName: string}> {
    return readdirSync(SKILLS_DIR, {withFileTypes: true})
        .filter((entry) =>
            entry.isDirectory()
            && existsSync(join(SKILLS_DIR, entry.name, "SKILL.md")),
        )
        .map((entry) => ({
            name: entry.name,
            externalName: externalSkillName(entry.name),
        }));
}

function installableCodexSkills(host: HostConfig): Array<{name: string; externalName: string}> {
    const skip = new Set(["node_modules", ".git", "dist"]);
    const generation = host.generation;
    return readdirSync(SKILLS_DIR, {withFileTypes: true})
        .filter((entry) => {
            const name = entry.name;
            return entry.isDirectory()
                && !name.startsWith(".")
                && !skip.has(name)
                && existsSync(join(SKILLS_DIR, name, "SKILL.md.tmpl"))
                && (!generation.includeSkills?.length || generation.includeSkills.includes(name))
                && !generation.skipSkills?.includes(name);
        })
        .map((entry) => ({
            name: entry.name,
            externalName: externalSkillName(entry.name),
        }));
}

/** CLI 在不在 PATH 上(宿主探测)。 */
function cliOnPath(cmd: string): boolean {
    const r = spawnSync("sh", ["-c", `command -v ${cmd}`], {stdio: "ignore"});
    return r.status === 0;
}

/** 旧 setup 的技能只在源 package 确认是 parax 时才算自有；前缀本身不是所有权。 */
function isLegacyParaxSkill(skillDir: string): boolean {
    const skillMd = join(skillDir, "SKILL.md");
    try {
        if (!lstatSync(skillMd).isSymbolicLink()) {
            return false;
        }
        const source = resolve(dirname(skillMd), readlinkSync(skillMd));
        const match = source.match(/^(.*)[/\\]skills[/\\][^/\\]+[/\\]SKILL\.md$/);
        return Boolean(match && readParaxPackageName(match[1]!) !== null);
    } catch {
        return false;
    }
}

function isCurrentParaxSkill(skillDir: string): boolean {
    try {
        if (!lstatSync(skillDir).isSymbolicLink()) {
            return false;
        }
        const source = resolve(dirname(skillDir), readlinkSync(skillDir));
        const canonical = join(CLAUDE_RUNTIME_ROOT, "claude-skills");
        return isOwnedRuntime(CLAUDE_HOST)
            && (source === canonical || source.startsWith(`${canonical}/`));
    } catch {
        return false;
    }
}

function removeOwnedClaudeSkills(expected = new Set<string>()): void {
    if (!existsSync(CLAUDE_SKILLS_DIR)) {
        return;
    }
    for (const entry of readdirSync(CLAUDE_SKILLS_DIR)) {
        if (!(entry === "parax" || entry.startsWith("parax-")) || expected.has(entry)) {
            continue;
        }
        const target = join(CLAUDE_SKILLS_DIR, entry);
        if (isCurrentParaxSkill(target) || isLegacyParaxSkill(target)) {
            rmSync(target, {recursive: true, force: true});
        }
    }
}

/** 只在目标不存在或确属 parax 时建链；同名外来技能不能被安装器静默覆盖。 */
function linkOwnedSkill(src: string, dst: string): void {
    if (pathEntryExists(dst) && !isCurrentParaxSkill(dst) && !isLegacyParaxSkill(dst)) {
        throw new Error(
            `refusing to replace foreign Claude skill at ${dst}; move it or choose a different install location`,
        );
    }
    linkForce(src, dst);
}

function isCurrentCodexSkill(skillDir: string, host: HostConfig): boolean {
    try {
        if (!lstatSync(skillDir).isSymbolicLink()) {
            return false;
        }
        const source = resolve(dirname(skillDir), readlinkSync(skillDir));
        const canonical = join(runtimeRoot(host), "codex-skills");
        return isOwnedRuntime(host)
            && (source === canonical || source.startsWith(`${canonical}/`));
    } catch {
        return false;
    }
}

function isLegacyCodexSkill(skillDir: string): boolean {
    try {
        if (!lstatSync(skillDir).isSymbolicLink()) {
            return false;
        }
        const source = resolve(dirname(skillDir), readlinkSync(skillDir));
        const match = source.match(/^(.*)[/\\]\.agents[/\\]skills[/\\]parax-[^/\\]+$/);
        return Boolean(match && readParaxPackageName(match[1]!) !== null);
    } catch {
        return false;
    }
}

function linkOwnedCodexSkill(src: string, dst: string, host: HostConfig): void {
    if (
        pathEntryExists(dst)
        && !isCurrentCodexSkill(dst, host)
        && !isLegacyCodexSkill(dst)
    ) {
        throw new Error(
            `refusing to replace foreign Codex skill at ${dst}; move it before setup`,
        );
    }
    linkForce(src, dst);
}

function assertSkillsAvailable(host: HostConfig): void {
    if (host.name === "claude") {
        for (const {externalName} of installableClaudeSkills()) {
            const target = join(CLAUDE_SKILLS_DIR, externalName);
            if (
                pathEntryExists(target)
                && !isCurrentParaxSkill(target)
                && !isLegacyParaxSkill(target)
            ) {
                throw new Error(
                    `refusing to replace foreign Claude skill at ${target}; move it before setup`,
                );
            }
        }
        return;
    }

    const hostSkills = resolve(runtimeRoot(host), "..");
    for (const {externalName} of installableCodexSkills(host)) {
        const target = join(hostSkills, externalName);
        if (
            pathEntryExists(target)
            && !isCurrentCodexSkill(target, host)
            && !isLegacyCodexSkill(target)
        ) {
            throw new Error(
                `refusing to replace foreign Codex skill at ${target}; move it before setup`,
            );
        }
    }
}

export function rewriteClaudeSkill(
    source: string,
    externalName: string,
    runtimeRoot = CLAUDE_RUNTIME_ROOT,
): string {
    let content = source.split("${PARAX_ROOT}").join(runtimeRoot);
    content = content.replace(/^name:\s*[^\n]+$/m, `name: ${externalName}`);
    return content;
}

function installClaudeSkills(): number {
    const canonicalRoot = join(CLAUDE_RUNTIME_ROOT, "claude-skills");
    mkdirSync(canonicalRoot, {recursive: true});
    mkdirSync(CLAUDE_SKILLS_DIR, {recursive: true});

    const expected = new Set<string>();
    let linked = 0;
    for (const {name, externalName} of installableClaudeSkills()) {
        expected.add(externalName);
        const canonical = join(canonicalRoot, externalName);
        rmSync(canonical, {recursive: true, force: true});
        mkdirSync(canonical, {recursive: true});
        writeFileSync(
            join(canonical, "SKILL.md"),
            rewriteClaudeSkill(readFileSync(join(SKILLS_DIR, name, "SKILL.md"), "utf8"), externalName),
            "utf8",
        );
        const sections = join(SKILLS_DIR, name, "sections");
        if (existsSync(sections)) {
            for (const file of readdirSync(sections)) {
                if (!file.endsWith(".md") || file.endsWith(".md.tmpl")) {
                    continue;
                }
                const target = join(canonical, "sections", file);
                mkdirSync(dirname(target), {recursive: true});
                writeFileSync(
                    target,
                    rewriteClaudeSkill(readFileSync(join(sections, file), "utf8"), externalName),
                    "utf8",
                );
            }
        }
        linkOwnedSkill(canonical, join(CLAUDE_SKILLS_DIR, externalName));
        linked++;
    }
    for (const entry of readdirSync(canonicalRoot)) {
        if (!expected.has(entry)) {
            rmSync(join(canonicalRoot, entry), {recursive: true, force: true});
        }
    }
    removeOwnedClaudeSkills(expected);
    return linked;
}

function readSettings(): ClaudeSettings {
    if (!existsSync(CLAUDE_SETTINGS)) {
        return {};
    }
    const parsed = JSON.parse(readFileSync(CLAUDE_SETTINGS, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(`${CLAUDE_SETTINGS} must contain a JSON object`);
    }
    return parsed as ClaudeSettings;
}

function writeSettings(settings: ClaudeSettings): void {
    mkdirSync(dirname(CLAUDE_SETTINGS), {recursive: true});
    if (existsSync(CLAUDE_SETTINGS)) {
        copyFileSync(CLAUDE_SETTINGS, `${CLAUDE_SETTINGS}.bak`);
    }
    writeFileAtomic(CLAUDE_SETTINGS, JSON.stringify(settings, null, 2) + "\n");
}

function desiredClaudeHooks(): Record<string, HookEntry[]> {
    const source = JSON.parse(readFileSync(join(REPO_ROOT, "hooks", "hooks.json"), "utf8")) as {
        hooks: Record<string, HookEntry[]>;
    };
    const result: Record<string, HookEntry[]> = {};
    for (const [event, entries] of Object.entries(source.hooks)) {
        result[event] = entries.map((entry) => ({
            ...entry,
            _parax_source: HOOK_SOURCE,
            hooks: (entry.hooks ?? []).map((hook) => ({
                ...hook,
                command: hook.command.split("${PARAX_ROOT}").join(CLAUDE_RUNTIME_ROOT),
            })),
        }));
    }
    return result;
}

function installClaudeHooks(): void {
    withFileLock(CLAUDE_SETTINGS, "parax setup", () => {
        const settings = readSettings();
        const hooks = settings.hooks ?? {};
        for (const event of Object.keys(hooks)) {
            hooks[event] = (hooks[event] ?? []).filter((entry) => entry._parax_source !== HOOK_SOURCE);
            if (hooks[event]!.length === 0) {
                delete hooks[event];
            }
        }
        for (const [event, entries] of Object.entries(desiredClaudeHooks())) {
            hooks[event] = [...(hooks[event] ?? []), ...entries];
        }
        settings.hooks = hooks;
        writeSettings(settings);
    });
}

function installClaude(host: HostConfig): void {
    if (isOwnedRuntime(host)) {
        // 先写 ownership marker，再覆盖可能作为所有权证据的 bin 链，避免复制中途失去证明。
        writeRuntimeOwnership(host, REPO_ROOT, INSTALLATION);
    }
    mkdirSync(CLAUDE_RUNTIME_ROOT, {recursive: true});
    copyHostRuntimeAssets(host, CLAUDE_RUNTIME_ROOT);
    copyRuntimeDependencies(CLAUDE_RUNTIME_ROOT);
    const linked = installClaudeSkills();
    installClaudeHooks();
    writeRuntimeOwnership(host, REPO_ROOT, INSTALLATION);
    log(`parax: linked ${linked} Claude skills into ${CLAUDE_SKILLS_DIR}`);
    log(`  runtime root: ${CLAUDE_RUNTIME_ROOT}`);
}

/** codex 宿主：构建产物 → 运行时根 → 生成技能目录整体链接。 */
function installCodex(host: HostConfig): void {
    log(`parax: building ${host.name} skills...`);
    const build = spawnSync("bun", [join(REPO_ROOT, "scripts", "gen-skill-docs.ts")], {
        cwd: REPO_ROOT,
        env: {...process.env, PARAX_HOST: host.name},
        stdio: QUIET ? "ignore" : "inherit",
    });
    if (build.status !== 0) {
        console.error(`parax setup failed: ${host.name} build exited ${build.status}`);
        process.exit(1);
    }
    if (isOwnedRuntime(host)) {
        // 先写 ownership marker，再覆盖可能作为所有权证据的 bin 链，避免复制中途失去证明。
        writeRuntimeOwnership(host, REPO_ROOT, INSTALLATION);
    }

    const runtimeRoot = join(homedir(), host.globalRoot);
    mkdirSync(runtimeRoot, {recursive: true});
    copyHostRuntimeAssets(host, runtimeRoot);
    copyRuntimeDependencies(runtimeRoot);

    const generatedDir = join(REPO_ROOT, host.hostSubdir, "skills");
    const canonicalRoot = join(runtimeRoot, "codex-skills");
    rmSync(canonicalRoot, {recursive: true, force: true});
    mkdirSync(canonicalRoot, {recursive: true});
    const hostSkills = resolve(runtimeRoot, "..");
    const runtimeBase = host.globalRoot.split("/").pop();
    if (existsSync(hostSkills)) {
        for (const entry of readdirSync(hostSkills)) {
            const target = join(hostSkills, entry);
            if (entry.startsWith("parax-") && entry !== runtimeBase) {
                try {
                    if (
                        isCurrentCodexSkill(target, host)
                        || isLegacyCodexSkill(target)
                    ) {
                        unlinkSync(target);
                    }
                } catch { /* 略过损坏或竞争删除的链接 */ }
            }
        }
    }

    let linked = 0;
    for (const {externalName} of installableCodexSkills(host)) {
        const generated = join(generatedDir, externalName);
        if (existsSync(join(generated, "SKILL.md"))) {
            const canonical = join(canonicalRoot, externalName);
            copyForce(generated, canonical);
            linkOwnedCodexSkill(canonical, join(hostSkills, externalName), host);
            linked++;
        }
    }

    writeRuntimeOwnership(host, REPO_ROOT, INSTALLATION);
    log(`parax: linked ${linked} ${host.name} skills into ${hostSkills}/parax-*`);
    log(`  runtime root: ${runtimeRoot}`);
}

function installFor(host: HostConfig): void {
    if (host.name === "claude") {
        installClaude(host);
    } else if (host.name === "codex") {
        installCodex(host);
    } else {
        console.error(`parax setup: no installer for host '${host.name}' yet`);
        process.exit(1);
    }
}

const QUESTION_TUNING_MARKER = join(homedir(), ".parax", ".question-tuning-prompted");

/**
 * Question tuning ships off, so a user who is never told about it never finds it.
 * Setup offers it exactly once, and only where an offer is meaningful: a quiet or
 * non-terminal install has no one to answer, and a user who already answered — by
 * this prompt or by setting the key themselves — has already decided.
 */
export function shouldOfferQuestionTuning(state: {
    quiet: boolean;
    interactive: boolean;
    alreadyPrompted: boolean;
    explicitlyConfigured: boolean;
}): boolean {
    return !state.quiet
        && state.interactive
        && !state.alreadyPrompted
        && !state.explicitlyConfigured;
}

async function offerQuestionTuning(): Promise<void> {
    const offer = shouldOfferQuestionTuning({
        quiet: QUIET,
        interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
        alreadyPrompted: existsSync(QUESTION_TUNING_MARKER),
        explicitlyConfigured: isConfigValueSet("question_tuning"),
    });
    if (!offer) {
        return;
    }

    const enabled = await promptForQuestionTuning();
    if (enabled === null) {
        return;
    }
    if (enabled) {
        setConfigValue("question_tuning", "true");
    }
    // 标记在 yes/no 两种答案下都写:回答过就是回答过,再问一次是打扰。
    mkdirSync(dirname(QUESTION_TUNING_MARKER), {recursive: true});
    writeFileSync(QUESTION_TUNING_MARKER, "");
    log(enabled
        ? "  question tuning: on — review it any time with /plan-tune"
        : "  question tuning: off — enable later with parax config set question_tuning true");
}

function ensureChromiumAvailable(): void {
    ensureBrowserChromium({
        probe: () => probeBrowserChromium(REPO_ROOT),
        install: () => {
            log("parax: installing Playwright Chromium...");
            return installBrowserChromium(REPO_ROOT, QUIET);
        },
    });
}

async function installTargets(targets: readonly HostConfig[]): Promise<void> {
    for (const host of targets) {
        assertRuntimeAvailable(host);
        assertSkillsAvailable(host);
    }
    ensureChromiumAvailable();
    for (const host of targets) {
        installFor(host);
    }
    log("parax: setup complete. Safe defaults are active.");
    log("  inspect defaults: parax config defaults");
    log("  change settings: parax config");
    await offerQuestionTuning();
}

async function main(): Promise<void> {
    const argv = process.argv.slice(2);
    if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
        process.stdout.write(`${SETUP_USAGE}\n`);
        return;
    }
    if (!existsSync(SKILLS_DIR)) {
        console.error(`skills/ not found at ${SKILLS_DIR} — reinstall the parax npm package`);
        process.exit(1);
    }

    const errors = validateAllConfigs(ALL_HOST_CONFIGS);
    if (errors.length > 0) {
        for (const error of errors) {
            console.error(`host-config: ${error}`);
        }
        process.exit(1);
    }

    let hostArg: string | null = null;
    let hostWasExplicit = false;
    let repair = false;
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--host") {
            hostArg = argv[++i] ?? "";
            hostWasExplicit = true;
        } else if (arg?.startsWith("--host=")) {
            hostArg = arg.slice("--host=".length);
            hostWasExplicit = true;
        } else if (arg === "--repair") {
            repair = true;
        } else if (arg === "-q" || arg === "--quiet") {
            QUIET = true;
        } else {
            console.error(`parax setup: unknown argument '${arg}'`);
            process.exit(2);
        }
    }

    if (repair) {
        if (hostWasExplicit) {
            throw new Error("--repair cannot be combined with --host; it repairs every owned installation");
        }
        const targets = ALL_HOST_CONFIGS.filter(isOwnedRuntime);
        if (targets.length === 0) {
            throw new Error("no parax-owned host installation found; run `parax setup --host <host>` first");
        }
        await installTargets(targets);
        return;
    }

    if (hostArg === null) {
        if (!process.stdin.isTTY || !process.stdout.isTTY) {
            throw new Error(
                "interactive setup needs a terminal; pass --host claude|codex|both|auto",
            );
        }
        const detected = ALL_HOST_CONFIGS.filter((config) =>
            [config.cliCommand, ...(config.cliAliases ?? [])].some(cliOnPath),
        );
        const availability: SetupHostAvailability = {
            claude: detected.some(({name}) => name === "claude"),
            codex: detected.some(({name}) => name === "codex"),
        };
        const initialValue: SetupHostChoice = detected.length > 1
            ? "both"
            : detected[0]?.name === "codex"
                ? "codex"
                : "claude";
        const selected = await promptForHosts(initialValue, undefined, availability);
        if (selected === null) {
            return;
        }
        await installTargets(selected.map(getHostConfig));
        return;
    }

    if (hostArg === "auto") {
        const found = ALL_HOST_CONFIGS.filter((config) =>
            [config.cliCommand, ...(config.cliAliases ?? [])].some(cliOnPath),
        );
        if (found.length === 0) {
            throw new Error("--host auto found no supported host CLI; choose --host claude, codex, or both");
        }
        await installTargets(found);
        return;
    }

    if (hostArg === "both") {
        await installTargets([getHostConfig("claude"), getHostConfig("codex")]);
        return;
    }

    await installTargets([getHostConfig(resolveHostArg(hostArg))]);
}

if (import.meta.main) {
    try {
        await main();
    } catch (error) {
        console.error(`parax setup failed: ${(error as Error).message}`);
        process.exit(1);
    }
}
