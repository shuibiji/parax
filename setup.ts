/**
 * @fileoverview parax 安装器：由显式 `parax setup` / `npx parax-skills setup` 调用，
 * 把 npm 包注册到目标宿主；安装 npm 包本身不改用户配置。
 *
 * 用法: bun setup.ts [--host claude|codex|auto] [--quiet]
 *   claude(默认): 建 ~/.parax/runtime 运行时根，把 19 个 parax-* 技能链接到
 *                  ~/.claude/skills，并把 parax 自有 hooks 合并进 settings.json。
 *   codex:        按 codex 宿主构建 .agents/skills/parax-*，建立运行时根，再把
 *                  生成的技能目录整体链接到 ~/.codex/skills。
 *   auto:         探测 PATH 上已有的宿主 CLI，逐个安装；一个都没有则装 claude。
 *
 * 机制参考：gstack 的真实 setup/relink/settings-hook，以及 vercel-labs/skills 的
 * canonical copy → agent symlink、显式宿主选择、重跑修复。parax 不复制它们的业务。
 */
import {
    copyFileSync,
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
import {dirname, join, resolve} from "node:path";
import {homedir} from "node:os";
import {spawnSync} from "node:child_process";
import {withFileLock, writeFileAtomic} from "./lib/file-transaction.ts";
import type {HostConfig} from "./scripts/host-config.ts";
import {ALL_HOST_CONFIGS, getHostConfig, resolveHostArg} from "./hosts/index.ts";
import {validateAllConfigs} from "./scripts/host-config.ts";
import {externalSkillName} from "./scripts/host-docs.ts";

const REPO_ROOT = import.meta.dirname!;
const SKILLS_DIR = join(REPO_ROOT, "skills");
const CLAUDE_RUNTIME_ROOT = join(homedir(), ".parax", "runtime");
const CLAUDE_SKILLS_DIR = join(
    process.env["CLAUDE_CONFIG_DIR"] ?? join(homedir(), ".claude"),
    "skills",
);
const CLAUDE_SETTINGS = join(
    process.env["CLAUDE_CONFIG_DIR"] ?? join(homedir(), ".claude"),
    "settings.json",
);
const HOOK_SOURCE = "parax-npm-setup";
const CLAUDE_RUNTIME_ASSETS = [
    "bin", "docs", "hosts", "lib", "scripts", "skills", "package.json",
] as const;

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

/** CLI 在不在 PATH 上(宿主探测)。 */
function cliOnPath(cmd: string): boolean {
    const r = spawnSync("sh", ["-c", `command -v ${cmd}`], {stdio: "ignore"});
    return r.status === 0;
}

function readPackageName(root: string): string | null {
    try {
        const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {name?: unknown};
        return typeof pkg.name === "string" && ["parax", "parax-skills"].includes(pkg.name)
            ? pkg.name
            : null;
    } catch {
        return null;
    }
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
        return Boolean(match && readPackageName(match[1]!) !== null);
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
        return source === canonical || source.startsWith(`${canonical}/`);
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
    if (existsSync(dst) && !isCurrentParaxSkill(dst) && !isLegacyParaxSkill(dst)) {
        throw new Error(
            `refusing to replace foreign Claude skill at ${dst}; move it or choose a different install location`,
        );
    }
    linkForce(src, dst);
}

function rewriteClaudeSkill(source: string, externalName: string): string {
    let content = source.split("${PARAX_ROOT}").join(CLAUDE_RUNTIME_ROOT);
    content = content.replace(/^name:\s*[^\n]+$/m, `name: ${externalName}`);
    return content;
}

function installClaudeSkills(): number {
    const canonicalRoot = join(CLAUDE_RUNTIME_ROOT, "claude-skills");
    mkdirSync(canonicalRoot, {recursive: true});
    mkdirSync(CLAUDE_SKILLS_DIR, {recursive: true});

    const expected = new Set<string>();
    let linked = 0;
    for (const entry of readdirSync(SKILLS_DIR, {withFileTypes: true})) {
        if (!entry.isDirectory() || !existsSync(join(SKILLS_DIR, entry.name, "SKILL.md"))) {
            continue;
        }
        const externalName = externalSkillName(entry.name);
        expected.add(externalName);
        const canonical = join(canonicalRoot, externalName);
        rmSync(canonical, {recursive: true, force: true});
        mkdirSync(canonical, {recursive: true});
        writeFileSync(
            join(canonical, "SKILL.md"),
            rewriteClaudeSkill(readFileSync(join(SKILLS_DIR, entry.name, "SKILL.md"), "utf8"), externalName),
            "utf8",
        );
        const sections = join(SKILLS_DIR, entry.name, "sections");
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

function installClaude(): void {
    mkdirSync(CLAUDE_RUNTIME_ROOT, {recursive: true});
    for (const asset of CLAUDE_RUNTIME_ASSETS) {
        const source = join(REPO_ROOT, asset);
        if (existsSync(source)) {
            linkForce(source, join(CLAUDE_RUNTIME_ROOT, asset));
        }
    }
    writeFileSync(
        join(CLAUDE_RUNTIME_ROOT, ".parax-owned.json"),
        JSON.stringify({package: "parax-skills", source: REPO_ROOT}, null, 2) + "\n",
        "utf8",
    );
    const linked = installClaudeSkills();
    installClaudeHooks();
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

    const runtimeRoot = join(homedir(), host.globalRoot);
    mkdirSync(runtimeRoot, {recursive: true});
    for (const asset of host.runtimeRoot.globalSymlinks) {
        const src = join(REPO_ROOT, asset);
        if (existsSync(src)) {
            linkForce(src, join(runtimeRoot, asset));
        }
    }
    for (const [dir, files] of Object.entries(host.runtimeRoot.globalFiles ?? {})) {
        const targetDir = join(runtimeRoot, dir);
        mkdirSync(targetDir, {recursive: true});
        for (const file of files) {
            const src = join(REPO_ROOT, dir, file);
            if (existsSync(src)) {
                linkForce(src, join(targetDir, file));
            }
        }
    }

    const generatedDir = join(REPO_ROOT, host.hostSubdir, "skills");
    const hostSkills = resolve(runtimeRoot, "..");
    const runtimeBase = host.globalRoot.split("/").pop();
    if (existsSync(hostSkills)) {
        for (const entry of readdirSync(hostSkills)) {
            const target = join(hostSkills, entry);
            if (entry.startsWith("parax-") && entry !== runtimeBase) {
                try {
                    if (lstatSync(target).isSymbolicLink()) {
                        const source = resolve(dirname(target), readlinkSync(target));
                        if (source === generatedDir || source.startsWith(`${generatedDir}/`)) {
                            unlinkSync(target);
                        }
                    }
                } catch { /* 略过损坏或竞争删除的链接 */ }
            }
        }
    }

    const skip = new Set(["node_modules", ".git", "dist"]);
    const generation = host.generation;
    let linked = 0;
    for (const entry of readdirSync(SKILLS_DIR, {withFileTypes: true})) {
        const name = entry.name;
        if (!entry.isDirectory() || name.startsWith(".") || skip.has(name)) {
            continue;
        }
        if (!existsSync(join(SKILLS_DIR, name, "SKILL.md.tmpl"))) {
            continue;
        }
        if (generation.includeSkills?.length && !generation.includeSkills.includes(name)) {
            continue;
        }
        if (generation.skipSkills?.includes(name)) {
            continue;
        }
        const externalName = externalSkillName(name);
        const src = join(generatedDir, externalName);
        if (existsSync(join(src, "SKILL.md"))) {
            linkForce(src, join(hostSkills, externalName));
            linked++;
        }
    }

    log(`parax: linked ${linked} ${host.name} skills into ${hostSkills}/parax-*`);
    log(`  runtime root: ${runtimeRoot}`);
}

function installFor(host: HostConfig): void {
    if (host.name === "claude") {
        installClaude();
    } else if (host.name === "codex") {
        installCodex(host);
    } else {
        console.error(`parax setup: no installer for host '${host.name}' yet`);
        process.exit(1);
    }
}

function main(): void {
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

    let hostArg = process.env["PARAX_HOST"] ?? "claude";
    const argv = process.argv.slice(2);
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--host") {
            hostArg = argv[++i] ?? "";
        } else if (arg?.startsWith("--host=")) {
            hostArg = arg.slice("--host=".length);
        } else if (arg === "-q" || arg === "--quiet") {
            QUIET = true;
        } else {
            console.error(`parax setup: unknown argument '${arg}'`);
            process.exit(2);
        }
    }

    if (hostArg === "auto") {
        const found = ALL_HOST_CONFIGS.filter((config) =>
            [config.cliCommand, ...(config.cliAliases ?? [])].some(cliOnPath),
        );
        const targets = found.length > 0 ? found : [getHostConfig("claude")];
        for (const host of targets) {
            installFor(host);
        }
        return;
    }

    installFor(getHostConfig(resolveHostArg(hostArg)));
}

if (import.meta.main) {
    try {
        main();
    } catch (error) {
        console.error(`parax setup failed: ${(error as Error).message}`);
        process.exit(1);
    }
}
